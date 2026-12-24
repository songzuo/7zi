/**
 * GET /api/reports/templates — 契约测试（同级 __tests__/route.test.ts）
 *
 * 契约来源：src/app/api/reports/templates/route.ts
 *  - 成功：200 + { success: true, data: { templates, total, timestamp } }
 *  - 鉴权失败：401 / 403
 *  - 非法 type / language 查询参数：400（枚举白名单，VALIDATION_ERROR）
 *  - 合法但无匹配的过滤值：200 + 空列表
 *  - 模板读取异常：500
 *
 * 纪律：mock 一律用 vi.hoisted() 包裹，避免 vi.mock 提升导致初始化顺序错误。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockRequireBearerAuth, mockGetTemplates } = vi.hoisted(() => ({
  mockRequireBearerAuth: vi.fn(),
  mockGetTemplates: vi.fn(),
}))

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: mockRequireBearerAuth,
}))

vi.mock('@/lib/ai/reports', () => ({
  reportGenerator: {
    getTemplates: mockGetTemplates,
    getSupportedTemplateTypes: vi.fn(() => []),
    generate: vi.fn(),
    generateCustom: vi.fn(),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}))

import { GET } from '@/app/api/reports/templates/route'

function makeGet(query = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/reports/templates${query}`)
}

function authOk() {
  mockRequireBearerAuth.mockResolvedValue({
    ok: true,
    user: { userId: 'user-1', role: 'admin', permissions: [] },
    response: null,
  })
}

function authFail(status: number) {
  mockRequireBearerAuth.mockResolvedValue({
    ok: false,
    user: null,
    response: new Response(JSON.stringify({ success: false, error: 'unauthorized' }), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  })
}

const TEMPLATES = [
  {
    id: 'tpl-project-progress',
    type: 'project_progress',
    name: '项目进度报表',
    description: '跟踪项目完成情况',
    version: '1.0.0',
    supportedLanguages: ['zh-CN', 'en-US'],
    supportedTones: ['formal', 'concise'],
    variables: [
      { key: 'projectName', label: '项目名称', type: 'string', required: true, description: '名称' },
    ],
    metadata: { author: 'qa', createdAt: '2026-01-01', updatedAt: '2026-01-02', tags: ['demo'] },
  },
  {
    id: 'tpl-team-performance',
    type: 'team_performance',
    name: '团队绩效报表',
    description: '团队产出统计',
    version: '1.1.0',
    supportedLanguages: ['zh-CN'],
    supportedTones: ['formal'],
    variables: [],
    metadata: { author: 'qa', createdAt: '2026-02-01', updatedAt: '2026-02-02', tags: [] },
  },
]

describe('GET /api/reports/templates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authOk()
    mockGetTemplates.mockReturnValue(TEMPLATES)
  })

  describe('成功路径', () => {
    it('无查询参数返回 200 与全部模板', async () => {
      const res = await GET(makeGet())

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(body.data.total).toBe(2)
      expect(body.data.templates).toHaveLength(2)
      expect(body.data.timestamp).toBeDefined()
    })

    it('模板摘要包含 id/version/variables/metadata', async () => {
      const res = await GET(makeGet())

      const body = await res.json()
      const first = body.data.templates[0]
      expect(first.id).toBe('tpl-project-progress')
      expect(first.version).toBe('1.0.0')
      expect(first.variables).toHaveLength(1)
      expect(first.variables[0].key).toBe('projectName')
      expect(first.metadata.author).toBe('qa')
    })

    it('按合法 type 过滤只返回匹配模板', async () => {
      const res = await GET(makeGet('?type=project_progress'))

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.data.total).toBe(1)
      expect(body.data.templates[0].type).toBe('project_progress')
    })

    it('按合法 language 过滤只返回支持该语言的模板', async () => {
      const res = await GET(makeGet('?language=en-US'))

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.data.total).toBe(1)
      expect(body.data.templates[0].id).toBe('tpl-project-progress')
    })

    it('合法但无匹配的过滤值返回 200 与空列表', async () => {
      const res = await GET(makeGet('?type=custom'))

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.data.total).toBe(0)
      expect(body.data.templates).toEqual([])
    })
  })

  describe('鉴权失败路径', () => {
    it('未认证返回 401 且不读取模板', async () => {
      authFail(401)

      const res = await GET(makeGet())

      expect(res.status).toBe(401)
      expect(mockGetTemplates).not.toHaveBeenCalled()
    })

    it('无权限返回 403 且不读取模板', async () => {
      authFail(403)

      const res = await GET(makeGet())

      expect(res.status).toBe(403)
      expect(mockGetTemplates).not.toHaveBeenCalled()
    })

    it('鉴权失败优先于参数校验（非法 type 仍返回 401）', async () => {
      authFail(401)

      const res = await GET(makeGet('?type=bogus'))

      expect(res.status).toBe(401)
      expect(mockGetTemplates).not.toHaveBeenCalled()
    })
  })

  describe('参数非法 / 边界值', () => {
    it('非法 type 参数返回 400 并给出允许值', async () => {
      const res = await GET(makeGet('?type=bogus'))

      expect(res.status).toBe(400)
      expect(mockGetTemplates).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('Invalid type parameter')
      expect(body.error.details.allowed).toContain('project_progress')
    })

    it('非法 language 参数返回 400 并给出允许值', async () => {
      const res = await GET(makeGet('?language=xx-XX'))

      expect(res.status).toBe(400)
      expect(mockGetTemplates).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('Invalid language parameter')
      expect(body.error.details.allowed).toContain('zh-CN')
    })

    it('空字符串 type 参数返回 400（不在白名单内）', async () => {
      const res = await GET(makeGet('?type='))

      expect(res.status).toBe(400)
      expect(mockGetTemplates).not.toHaveBeenCalled()
    })

    it('type 与 language 同时非法时返回 400（type 先校验）', async () => {
      const res = await GET(makeGet('?type=bogus&language=xx-XX'))

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error.message).toBe('Invalid type parameter')
    })

    it('模板读取异常时返回 500', async () => {
      mockGetTemplates.mockImplementation(() => {
        throw new Error('boom')
      })

      const res = await GET(makeGet())

      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('INTERNAL_ERROR')
    })
  })
})
