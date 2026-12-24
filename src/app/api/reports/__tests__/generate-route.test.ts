/**
 * T1012 — GET/POST /api/reports/generate 路由测试
 *
 * 契约来源：src/app/api/reports/generate/route.ts + src/lib/ai/reports/types.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'unauthorized',
  generate: vi.fn(),
  getTemplates: vi.fn(),
  getSupportedTemplateTypes: vi.fn(),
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
    generate: boundary.generate,
    getTemplates: boundary.getTemplates,
    getSupportedTemplateTypes: boundary.getSupportedTemplateTypes,
    generateCustom: vi.fn(),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { GET as GET_GENERATE, POST as POST_GENERATE } from '../generate/route'

const mkGet = (path: string) => new NextRequest(`http://localhost${path}`)

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/reports/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

const templateFixture = () => ({
  id: 'tpl-project-progress',
  type: 'project_progress',
  name: '项目进度报表',
  description: '跟踪项目完成情况',
  version: '1.0.0',
  supportedLanguages: ['zh-CN', 'en-US'],
  supportedTones: ['formal'],
  variables: [{ key: 'projectName', label: '项目名', type: 'string', required: true, description: 'd' }],
  metadata: { author: 'system' },
})

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.getTemplates.mockReturnValue([templateFixture()])
  boundary.getSupportedTemplateTypes.mockReturnValue(['project_progress', 'custom'])
  boundary.generate.mockResolvedValue({ id: 'rep-1', title: '生成报表', sections: [] })
})

describe('GET /api/reports/generate', () => {
  it('鉴权失败 -> 401', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET_GENERATE(mkGet('/api/reports/generate'))
    expect(res.status).toBe(401)
    const body = (await res.json()) as { success: boolean; error: string }
    expect(body.success).toBe(false)
    expect(boundary.getTemplates).not.toHaveBeenCalled()
  })

  it('正常路径 -> 200，返回 supportedTypes/templates/options', async () => {
    const res = await GET_GENERATE(mkGet('/api/reports/generate'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      success: boolean
      data: {
        supportedTypes: string[]
        templates: Array<Record<string, unknown>>
        options: {
          timeRanges: string[]
          languages: string[]
          tones: string[]
        }
      }
    }
    expect(body.success).toBe(true)
    expect(body.data.supportedTypes).toEqual(['project_progress', 'custom'])
    expect(body.data.templates).toHaveLength(1)
    expect(body.data.options.timeRanges).toContain('custom')
    expect(body.data.options.languages).toContain('ja-JP')
    expect(body.data.options.tones).toContain('technical')
  })

  it('GET 模板摘要不含 version/variables（与 templates 路由不一致，怪癖如实记录）', async () => {
    const res = await GET_GENERATE(mkGet('/api/reports/generate'))
    const body = (await res.json()) as { data: { templates: Array<Record<string, unknown>> } }
    const tpl = body.data.templates[0]
    expect(tpl).toHaveProperty('id')
    expect(tpl).toHaveProperty('supportedLanguages')
    expect(tpl).not.toHaveProperty('version')
    expect(tpl).not.toHaveProperty('variables')
  })

  it('GET 忽略 type/language 查询参数（不做过滤，也不报 400）', async () => {
    const res = await GET_GENERATE(mkGet('/api/reports/generate?type=bogus&language=xx-XX'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: { templates: unknown[] } }
    expect(body.data.templates).toHaveLength(1)
  })

  it('模板列表异常 -> 500', async () => {
    boundary.getTemplates.mockImplementation(() => {
      throw new Error('boom')
    })
    const res = await GET_GENERATE(mkGet('/api/reports/generate'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { success: boolean; error: { type: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })
})

describe('POST /api/reports/generate', () => {
  it('鉴权失败 -> 401，不调用生成器', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST_GENERATE(mkPost({ timeRange: 'week' }))
    expect(res.status).toBe(401)
    expect(boundary.generate).not.toHaveBeenCalled()
  })

  it('正常路径 -> 200，返回 report 与 timestamp', async () => {
    const res = await POST_GENERATE(mkPost({ timeRange: 'week', templateType: 'project_progress' }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      success: boolean
      data: { report: { id: string }; timestamp: string }
    }
    expect(body.success).toBe(true)
    expect(body.data.report.id).toBe('rep-1')
    expect(typeof body.data.timestamp).toBe('string')
  })

  it('请求体被结构化映射为 ReportGenerateRequest（含 options 子对象）', async () => {
    await POST_GENERATE(
      mkPost({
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
    expect(boundary.generate).toHaveBeenCalledTimes(1)
    expect(boundary.generate).toHaveBeenCalledWith({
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

  it('缺 timeRange -> 400', async () => {
    const res = await POST_GENERATE(mkPost({ templateType: 'project_progress' }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { type: string; message: string } }
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('timeRange is required')
    expect(boundary.generate).not.toHaveBeenCalled()
  })

  it('timeRange 为空字符串 -> 400（falsy 判定）', async () => {
    const res = await POST_GENERATE(mkPost({ timeRange: '' }))
    expect(res.status).toBe(400)
  })

  it('未提供 templateId / templateType 也放行（无必填校验）', async () => {
    const res = await POST_GENERATE(mkPost({ timeRange: 'today' }))
    expect(res.status).toBe(200)
    expect(boundary.generate).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: undefined, templateType: undefined }),
    )
  })

  it('非法 templateType / timeRange 枚举值 -> 200 原样透传（无白名单校验）', async () => {
    const res = await POST_GENERATE(
      mkPost({ timeRange: 'yesterday', templateType: 'not_a_type' }),
    )
    expect(res.status).toBe(200)
    expect(boundary.generate).toHaveBeenCalledWith(
      expect.objectContaining({ timeRange: 'yesterday', templateType: 'not_a_type' }),
    )
  })

  it('非法 JSON -> 400（R320-B Q3 修复：不再兜底成 500）', async () => {
    const res = await POST_GENERATE(mkPost('{oops'))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { type: string; message: string } }
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('Invalid JSON body')
  })

  it('body 为 null -> 400（R320-B Q3 修复：不再因读取 timeRange 抛 TypeError 而 500）', async () => {
    const res = await POST_GENERATE(mkPost(null))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { type: string; message: string } }
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('Request body must be a JSON object')
  })

  it('生成器抛异常 -> 500 标准错误信封', async () => {
    boundary.generate.mockRejectedValue(new Error('generator boom'))
    const res = await POST_GENERATE(mkPost({ timeRange: 'week' }))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { success: boolean; error: { type: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })

  it('生成器抛非 Error 值 -> 500 仍返回标准结构', async () => {
    boundary.generate.mockRejectedValue('plain failure')
    const res = await POST_GENERATE(mkPost({ timeRange: 'week' }))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: { type: string } }
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })

  it('maxSections 越界值 -> 200 原样透传（当前无上限校验）', async () => {
    const res = await POST_GENERATE(mkPost({ timeRange: 'week', maxSections: 999999 }))
    expect(res.status).toBe(200)
    expect(boundary.generate).toHaveBeenCalledWith(
      expect.objectContaining({ options: expect.objectContaining({ maxSections: 999999 }) }),
    )
  })
})
