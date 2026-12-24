/**
 * POST /api/reports/custom — 契约测试
 *
 * 契约来源：src/app/api/reports/custom/route.ts
 *  - 必填：title / timeRange / sections（非空数组）
 *  - 成功：200 + { success: true, data: { report, timestamp } }
 *  - 鉴权失败：401 / 403（鉴权优先于参数校验）
 *  - 非法 JSON / 生成器异常：500（标准错误信封）
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockRequireBearerAuth, mockGenerateCustom } = vi.hoisted(() => ({
  mockRequireBearerAuth: vi.fn(),
  mockGenerateCustom: vi.fn(),
}))

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: mockRequireBearerAuth,
}))

vi.mock('@/lib/ai/reports', () => ({
  reportGenerator: {
    generateCustom: mockGenerateCustom,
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

import { POST } from '@/app/api/reports/custom/route'

function makeRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/reports/custom', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function authOk() {
  mockRequireBearerAuth.mockResolvedValue({
    ok: true,
    user: { id: 'user-1', role: 'admin', permissions: [] },
    response: null,
  })
}

function authFail(status: number) {
  mockRequireBearerAuth.mockResolvedValue({
    ok: false,
    user: null,
    response: new Response(JSON.stringify({ error: 'unauthorized' }), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  })
}

const VALID_BODY = {
  title: '经营分析',
  timeRange: '30d',
  sections: ['overview', 'trend'],
}

const GENERATED = {
  id: 'report-1',
  title: '经营分析',
  generatedAt: '2026-12-24T00:00:00.000Z',
  sections: [{ title: '概览', content: '内容' }],
}

describe('POST /api/reports/custom', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authOk()
    mockGenerateCustom.mockResolvedValue(GENERATED)
  })

  describe('成功路径', () => {
    it('合法 body 返回 200 且包含报表数据', async () => {
      const res = await POST(makeRequest(VALID_BODY))

      expect(res.status).toBe(200)
      expect(mockGenerateCustom).toHaveBeenCalledTimes(1)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(body.data.report).toBeDefined()
      expect(body.data.timestamp).toBeDefined()
    })

    it('合法 body 时透传请求参数给生成器', async () => {
      await POST(makeRequest(VALID_BODY))

      expect(mockGenerateCustom.mock.calls[0][0]).toMatchObject({
        title: '经营分析',
        timeRange: '30d',
        sections: ['overview', 'trend'],
      })
    })

    it('额外可选字段（description/filters/language）被透传', async () => {
      await POST(
        makeRequest({
          ...VALID_BODY,
          description: 'desc',
          filters: { region: 'cn' },
          language: 'zh',
        }),
      )

      expect(mockGenerateCustom.mock.calls[0][0]).toMatchObject({
        description: 'desc',
        filters: { region: 'cn' },
        language: 'zh',
      })
    })
  })

  describe('鉴权失败路径', () => {
    it('未认证返回 401 且不调用生成器', async () => {
      authFail(401)

      const res = await POST(makeRequest(VALID_BODY))

      expect(res.status).toBe(401)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
    })

    it('无权限返回 403 且不调用生成器', async () => {
      authFail(403)

      const res = await POST(makeRequest(VALID_BODY))

      expect(res.status).toBe(403)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
    })

    it('鉴权失败优先于参数校验（非法 body 仍返回 401）', async () => {
      authFail(401)

      const res = await POST(makeRequest({ sections: [] }))

      expect(res.status).toBe(401)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
    })
  })

  describe('参数非法 / 边界值', () => {
    it('缺 title 返回 400', async () => {
      const res = await POST(makeRequest({ timeRange: '30d', sections: ['a'] }))

      expect(res.status).toBe(400)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.error.message).toBe('title is required')
    })

    it('缺 timeRange 返回 400', async () => {
      const res = await POST(makeRequest({ title: 'x', sections: ['a'] }))

      expect(res.status).toBe(400)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.error.message).toBe('timeRange is required')
    })

    it('sections 为空数组返回 400', async () => {
      const res = await POST(makeRequest({ ...VALID_BODY, sections: [] }))

      expect(res.status).toBe(400)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.error.message).toBe('sections must be a non-empty array')
    })

    it('sections 不是数组返回 400', async () => {
      const res = await POST(makeRequest({ ...VALID_BODY, sections: 'overview' }))

      expect(res.status).toBe(400)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
    })

    it('非法 JSON 请求体返回 400（VALIDATION_ERROR，R320-B Q1 修复）', async () => {
      const res = await POST(makeRequest('{not-json'))

      expect(res.status).toBe(400)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('Invalid JSON body')
    })

    it('body 为 null 返回 400（VALIDATION_ERROR，R320-B Q2 修复）', async () => {
      const res = await POST(makeRequest('null'))

      expect(res.status).toBe(400)
      expect(mockGenerateCustom).not.toHaveBeenCalled()
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('VALIDATION_ERROR')
      expect(body.error.message).toBe('Request body must be a JSON object')
    })

    it('生成器抛错时返回 500', async () => {
      mockGenerateCustom.mockRejectedValue(new Error('boom'))

      const res = await POST(makeRequest(VALID_BODY))

      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.success).toBe(false)
    })
  })
})
