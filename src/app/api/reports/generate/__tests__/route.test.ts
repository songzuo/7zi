/**
 * POST/GET /api/reports/generate — 契约测试（同级 __tests__/route.test.ts）
 *
 * 契约来源：src/app/api/reports/generate/route.ts
 *  - POST 必填：timeRange
 *  - 成功：200 + { success: true, data: { report, timestamp } }
 *  - 鉴权失败：401 / 403（鉴权优先于参数校验）
 *  - 非法 JSON / body 非对象：400（R320-B Q3 修复后）
 *  - 生成器异常：500（标准错误信封）
 *
 * 纪律：mock 一律用 vi.hoisted() 包裹，避免 vi.mock 提升导致初始化顺序错误。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockRequireBearerAuth, mockGenerate, mockGetTemplates, mockGetSupportedTemplateTypes } =
  vi.hoisted(() => ({
    mockRequireBearerAuth: vi.fn(),
    mockGenerate: vi.fn(),
    mockGetTemplates: vi.fn(),
    mockGetSupportedTemplateTypes: vi.fn(),
  }))

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: mockRequireBearerAuth,
}))

vi.mock('@/lib/ai/reports', () => ({
  reportGenerator: {
    generate: mockGenerate,
    getTemplates: mockGetTemplates,
    getSupportedTemplateTypes: mockGetSupportedTemplateTypes,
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

import { GET, POST } from '@/app/api/reports/generate/route'

function makePost(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/reports/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function makeGet(query = ''): NextRequest {
  return new NextRequest(`http://localhost:3000/api/reports/generate${query}`)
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

const TEMPLATE = {
  id: 'tpl-project-progress',
  type: 'project_progress',
  name: '项目进度报表',
  description: '跟踪项目完成情况',
  supportedLanguages: ['zh-CN', 'en-US'],
  supportedTones: ['formal', 'concise'],
}

const GENERATED = {
  id: 'report-1',
  title: '项目进度报表',
  generatedAt: '2026-12-24T00:00:00.000Z',
  sections: [{ title: '概览', content: '内容' }],
}

describe('POST /api/reports/generate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authOk()
    mockGenerate.mockResolvedValue(GENERATED)
  })

  describe('成功路径', () => {
    it('合法 body 返回 200 且包含报表数据', async () => {
      const res = await POST(makePost({ timeRange: 'week', templateType: 'project_progress' }))

      expect(res.status).toBe(200)
      expect(mockGenerate).toHaveBeenCalledTimes(1)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(body.data.report.id).toBe('report-1')
      expect(body.data.timestamp).toBeDefined()
    })

    it('请求体被结构化映射为 ReportGenerateRequest（含 options 子对象）', async () => {
      await POST(
        makePost({
          templateId: 'tpl-project-progress',
          templateType: 'project_progress',
          timeRange: 'month',
          customRange: { start: '2026-01-01', end: '2026-01-31' },
          language: 'zh-CN',
          tone: 'concise',
          variables: { projectName: 'X' },
          filters: { team: 'a' },
          includeCharts: true,
          includeRawData: false,
          includeInsights: true,
          maxSections: 5,
        }),
      )

      expect(mockGenerate).toHaveBeenCalledWith({
        templateId: 'tpl-project-progress',
        templateType: 'project_progress',
        timeRange: 'month',
        customRange: { start: '2026-01-01', end: '2026-01-31' },
        language: 'zh-CN',
        tone: 'concise',
        variables: { projectName: 'X' },
        filters: { team: 'a' },
        options: {
          includeCharts: true,
          includeRawData: false,
          includeInsights: true,
          maxSections: 5,
        },
      })
    })

    it('未提供 templateId / templateType 也放行（无必填校验）', async () => {
      const res = await POST(makePost({ timeRange: 'today' }))

      expect(res.status).toBe(200)
      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({ templateId: undefined, templateType: undefined, timeRange: 'today' }),
      )
    })
  })

  describe('鉴权失败路径', () => {
    it('未认证返回 401 且不调用生成器', async () => {
      authFail(401)

      const res = await POST(makePost({ timeRange: 'week' }))

      expect(res.status).toBe(401)
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('无权限返回 403 且不调用生成器', async () => {
      authFail(403)

      const res = await POST(makePost({ timeRange: 'week' }))

      expect(res.status).toBe(403)
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('鉴权失败优先于参数校验（非法 body 仍返回 401）', async () => {
      authFail(401)

      const res = await POST(makePost('{not-json'))

      expect(res.status).toBe(401)
      expect(mockGenerate).not.toHaveBeenCalled()
    })
  })

  describe('参数非法 / 边界值', () => {
    it('缺 timeRange 返回 400', async () => {
      const res = await POST(makePost({ templateType: 'project_progress' }))

      expect(res.status).toBe(400)
      expect(mockGenerate).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('timeRange is required')
    })

    it('timeRange 为空字符串返回 400（falsy 判定）', async () => {
      const res = await POST(makePost({ timeRange: '' }))

      expect(res.status).toBe(400)
      expect(mockGenerate).not.toHaveBeenCalled()
    })

    it('非法 JSON 请求体返回 400（R320-B Q3 修复）', async () => {
      const res = await POST(makePost('{not-json'))

      expect(res.status).toBe(400)
      expect(mockGenerate).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('Invalid JSON body')
    })

    it('body 为 null 返回 400（R320-B Q3 修复）', async () => {
      const res = await POST(makePost('null'))

      expect(res.status).toBe(400)
      expect(mockGenerate).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('Request body must be a JSON object')
    })

    it('body 为数组返回 400（非对象 body）', async () => {
      const res = await POST(makePost('[1,2,3]'))

      expect(res.status).toBe(400)
      expect(mockGenerate).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('Request body must be a JSON object')
    })

    it('非法 templateType 枚举值返回 200 原样透传（当前无白名单校验）', async () => {
      const res = await POST(makePost({ timeRange: 'week', templateType: '__evil__' }))

      expect(res.status).toBe(200)
      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({ templateType: '__evil__' }),
      )
    })

    it('maxSections 越界值返回 200 原样透传（当前无上限校验）', async () => {
      const res = await POST(makePost({ timeRange: 'week', maxSections: 999999 }))

      expect(res.status).toBe(200)
      expect(mockGenerate).toHaveBeenCalledWith(
        expect.objectContaining({ options: expect.objectContaining({ maxSections: 999999 }) }),
      )
    })

    it('生成器抛错时返回 500', async () => {
      mockGenerate.mockRejectedValue(new Error('boom'))

      const res = await POST(makePost({ timeRange: 'week' }))

      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('INTERNAL_ERROR')
    })
  })
})

describe('GET /api/reports/generate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authOk()
    mockGetSupportedTemplateTypes.mockReturnValue(['project_progress', 'custom'])
    mockGetTemplates.mockReturnValue([TEMPLATE])
  })

  it('合法请求返回 200 且包含 supportedTypes/templates/options', async () => {
    const res = await GET(makeGet())

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.supportedTypes).toEqual(['project_progress', 'custom'])
    expect(body.data.templates).toHaveLength(1)
    expect(body.data.options.timeRanges).toContain('custom')
    expect(body.data.options.languages).toContain('ja-JP')
    expect(body.data.options.tones).toContain('technical')
  })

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

  it('查询参数被忽略（不做过滤也不报 400）', async () => {
    const res = await GET(makeGet('?type=bogus&language=xx-XX'))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.templates).toHaveLength(1)
  })

  it('模板列表读取异常时返回 500', async () => {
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
