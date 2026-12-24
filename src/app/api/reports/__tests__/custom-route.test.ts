/**
 * T1012 — POST /api/reports/custom 路由测试
 *
 * 契约来源：src/app/api/reports/custom/route.ts + src/lib/ai/reports/types.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'unauthorized',
  generateCustom: vi.fn(),
}))

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: vi.fn(async () => {
    if (boundary.authMode === 'unauthorized') {
      return {
        ok: false as const,
        response: Response.json(
          { success: false, error: 'Missing or invalid Authorization header' },
          { status: 401 },
        ),
      }
    }
    return { ok: true as const, user: { userId: 'u1' } }
  }),
}))

vi.mock('@/lib/ai/reports', () => ({
  reportGenerator: {
    getTemplates: vi.fn(() => []),
    getSupportedTemplateTypes: vi.fn(() => []),
    generate: vi.fn(),
    generateCustom: boundary.generateCustom,
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { POST as POST_CUSTOM } from '../custom/route'

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/reports/custom', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const validBody = () => ({
  title: '季度运营报表',
  description: '用于复盘',
  sections: ['overview', 'trend'],
  timeRange: 'quarter',
})

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.generateCustom.mockResolvedValue({ id: 'rep-custom-1', title: '季度运营报表', sections: [] })
})

describe('POST /api/reports/custom', () => {
  it('鉴权失败 -> 401，不进入业务逻辑', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST_CUSTOM(mkPost(validBody()))
    expect(res.status).toBe(401)
    const body = (await res.json()) as { success: boolean; error: string }
    expect(body.success).toBe(false)
    expect(boundary.generateCustom).not.toHaveBeenCalled()
  })

  it('正常路径 -> 200，返回 report 与 timestamp', async () => {
    const res = await POST_CUSTOM(mkPost(validBody()))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      success: boolean
      data: { report: { id: string }; timestamp: string }
      timestamp: string
    }
    expect(body.success).toBe(true)
    expect(body.data.report.id).toBe('rep-custom-1')
    expect(typeof body.data.timestamp).toBe('string')
    expect(typeof body.timestamp).toBe('string')
  })

  it('参数原样透传给 generateCustom', async () => {
    await POST_CUSTOM(
      mkPost({
        ...validBody(),
        language: 'zh-CN',
        tone: 'formal',
        filters: { team: 'a' },
        customRange: { start: '2026-01-01', end: '2026-03-31' },
      }),
    )
    expect(boundary.generateCustom).toHaveBeenCalledTimes(1)
    expect(boundary.generateCustom).toHaveBeenCalledWith({
      title: '季度运营报表',
      description: '用于复盘',
      sections: ['overview', 'trend'],
      timeRange: 'quarter',
      customRange: { start: '2026-01-01', end: '2026-03-31' },
      filters: { team: 'a' },
      language: 'zh-CN',
      tone: 'formal',
    })
  })

  it('缺 title -> 400，message 指出 title', async () => {
    const res = await POST_CUSTOM(mkPost({ ...validBody(), title: undefined }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { success: boolean; error: { type: string; message: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('title is required')
    expect(boundary.generateCustom).not.toHaveBeenCalled()
  })

  it('title 为空字符串 -> 400（falsy 判定）', async () => {
    const res = await POST_CUSTOM(mkPost({ ...validBody(), title: '' }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { message: string } }
    expect(body.error.message).toBe('title is required')
  })

  it('缺 timeRange -> 400', async () => {
    const res = await POST_CUSTOM(mkPost({ ...validBody(), timeRange: undefined }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { message: string } }
    expect(body.error.message).toBe('timeRange is required')
  })

  it('sections 为空数组 -> 400', async () => {
    const res = await POST_CUSTOM(mkPost({ ...validBody(), sections: [] }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { message: string } }
    expect(body.error.message).toBe('sections must be a non-empty array')
  })

  it('sections 不是数组 -> 400', async () => {
    const res = await POST_CUSTOM(mkPost({ ...validBody(), sections: 'overview' }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { message: string } }
    expect(body.error.message).toBe('sections must be a non-empty array')
  })

  it('非法 JSON -> 400（R320-B Q1 修复：不再兜底成 500）', async () => {
    const res = await POST_CUSTOM(mkPost('{not-json'))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { success: boolean; error: { type: string; message: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('Invalid JSON body')
  })

  it('body 为 null -> 400（R320-B Q2 修复：不再因读取 title 抛 TypeError 而 500）', async () => {
    const res = await POST_CUSTOM(mkPost(null))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { success: boolean; error: { type: string; message: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('Request body must be a JSON object')
  })

  it('生成器抛异常 -> 500 标准错误信封', async () => {
    boundary.generateCustom.mockRejectedValue(new Error('generator boom'))
    const res = await POST_CUSTOM(mkPost(validBody()))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { success: boolean; error: { type: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })

  it('生成器抛非 Error 值 -> 500 仍返回标准结构', async () => {
    boundary.generateCustom.mockRejectedValue('plain failure')
    const res = await POST_CUSTOM(mkPost(validBody()))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: { type: string } }
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })

  it('title 超长（100k）-> 200 原样透传（当前无长度限制）', async () => {
    const longTitle = '标'.repeat(100000)
    const res = await POST_CUSTOM(mkPost({ ...validBody(), title: longTitle }))
    expect(res.status).toBe(200)
    expect(boundary.generateCustom).toHaveBeenCalledWith(
      expect.objectContaining({ title: longTitle }),
    )
  })

  it('非法 language / tone 枚举值 -> 200 原样透传（无枚举白名单校验）', async () => {
    const res = await POST_CUSTOM(
      mkPost({ ...validBody(), language: 'xx-XX', tone: 'shouty' }),
    )
    expect(res.status).toBe(200)
    expect(boundary.generateCustom).toHaveBeenCalledWith(
      expect.objectContaining({ language: 'xx-XX', tone: 'shouty' }),
    )
  })
})
