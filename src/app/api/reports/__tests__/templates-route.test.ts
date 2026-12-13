/**
 * T1012 — GET /api/reports/templates 路由测试
 *
 * 契约来源：
 * - 路由实现 src/app/api/reports/templates/route.ts
 * - 枚举白名单 src/lib/ai/reports/types.ts (ReportTemplateType / ReportLanguage)
 * - 错误信封 src/lib/api/error-handler.ts (createSuccessResponse / createValidationError)
 *
 * 策略（参照 src/app/api/v2/permissions/__tests__/assign-remove-role-route.test.ts）：
 * - vi.hoisted + vi.mock 边界对象，鉴权与报表引擎都不打真实 DB / 真实 token。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'unauthorized',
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
    getTemplates: boundary.getTemplates,
    getSupportedTemplateTypes: boundary.getSupportedTemplateTypes,
    generate: vi.fn(),
    generateCustom: vi.fn(),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { GET as GET_TEMPLATES } from '../templates/route'
import { ReportLanguage, ReportTemplateType } from '@/lib/ai/reports/types'

interface TemplateFixture {
  id: string
  type: string
  name: string
  description: string
  version: string
  supportedLanguages: string[]
  supportedTones: string[]
  variables: Array<{
    key: string
    label: string
    type: string
    required: boolean
    description: string
  }>
  metadata: Record<string, unknown>
}

function templateFixture(overrides: Partial<TemplateFixture> = {}): TemplateFixture {
  return {
    id: 'tpl-project-progress',
    type: ReportTemplateType.PROJECT_PROGRESS,
    name: '项目进度报表',
    description: '跟踪项目完成情况',
    version: '1.0.0',
    supportedLanguages: [ReportLanguage.ZH_CN, ReportLanguage.EN_US],
    supportedTones: ['formal'],
    variables: [
      { key: 'projectName', label: '项目名', type: 'string', required: true, description: '项目名称' },
    ],
    metadata: { author: 'system' },
    ...overrides,
  }
}

const mkGet = (path: string) => new NextRequest(`http://localhost${path}`)

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.getTemplates.mockReturnValue([
    templateFixture(),
    templateFixture({
      id: 'tpl-team-performance',
      type: ReportTemplateType.TEAM_PERFORMANCE,
      name: '团队绩效报表',
      supportedLanguages: [ReportLanguage.EN_US],
      supportedTones: ['formal', 'concise'],
    }),
  ])
  boundary.getSupportedTemplateTypes.mockReturnValue([
    ReportTemplateType.PROJECT_PROGRESS,
    ReportTemplateType.TEAM_PERFORMANCE,
  ])
})

describe('GET /api/reports/templates', () => {
  it('鉴权失败 -> 401，且不触碰报表引擎', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates'))
    expect(res.status).toBe(401)
    const body = (await res.json()) as { success: boolean; error: string }
    expect(body.success).toBe(false)
    expect(boundary.getTemplates).not.toHaveBeenCalled()
  })

  it('正常路径 -> 200，标准信封含 templates/total/timestamp', async () => {
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      success: boolean
      data: { templates: unknown[]; total: number; timestamp: string }
      timestamp: string
    }
    expect(body.success).toBe(true)
    expect(body.data.total).toBe(2)
    expect(Array.isArray(body.data.templates)).toBe(true)
    expect(typeof body.data.timestamp).toBe('string')
    expect(typeof body.timestamp).toBe('string')
  })

  it('模板摘要只暴露元信息（不含 sections/正文）', async () => {
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates'))
    const body = (await res.json()) as {
      data: { templates: Array<Record<string, unknown>> }
    }
    const tpl = body.data.templates[0]
    expect(tpl).toHaveProperty('id')
    expect(tpl).toHaveProperty('type')
    expect(tpl).toHaveProperty('version')
    expect(tpl).toHaveProperty('variables')
    expect(tpl).not.toHaveProperty('sections')
    expect(tpl).not.toHaveProperty('content')
  })

  it('variables 被裁剪为 key/label/type/required/description 五个字段', async () => {
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates'))
    const body = (await res.json()) as {
      data: { templates: Array<{ variables: Array<Record<string, unknown>> }> }
    }
    const vars = body.data.templates[0].variables
    expect(vars).toHaveLength(1)
    expect(Object.keys(vars[0]).sort()).toEqual(
      ['description', 'key', 'label', 'required', 'type'].sort(),
    )
  })

  it('?type= 按模板类型过滤', async () => {
    const res = await GET_TEMPLATES(
      mkGet(`/api/reports/templates?type=${ReportTemplateType.TEAM_PERFORMANCE}`),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data: { templates: Array<{ id: string }>; total: number }
    }
    expect(body.data.total).toBe(1)
    expect(body.data.templates[0].id).toBe('tpl-team-performance')
  })

  it('?language= 按语言过滤（supportedLanguages 包含判断）', async () => {
    const res = await GET_TEMPLATES(
      mkGet(`/api/reports/templates?language=${ReportLanguage.EN_US}`),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: { total: number } }
    expect(body.data.total).toBe(2)
  })

  it('?type= 与 ?language= 组合过滤', async () => {
    const res = await GET_TEMPLATES(
      mkGet(
        `/api/reports/templates?type=${ReportTemplateType.TEAM_PERFORMANCE}&language=${ReportLanguage.ZH_CN}`,
      ),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: { total: number } }
    // 团队绩效模板只支持 en-US -> 组合过滤结果为空列表，但仍是 200
    expect(body.data.total).toBe(0)
  })

  it('合法但无匹配的 ?type= -> 200 空列表（不是 400）', async () => {
    const res = await GET_TEMPLATES(
      mkGet(`/api/reports/templates?type=${ReportTemplateType.CUSTOM}`),
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { success: boolean; data: { total: number } }
    expect(body.success).toBe(true)
    expect(body.data.total).toBe(0)
  })

  it('非法 ?type= -> 400，error.type = VALIDATION_ERROR，details 带 allowed 枚举', async () => {
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates?type=not_a_type'))
    expect(res.status).toBe(400)
    const body = (await res.json()) as {
      success: boolean
      error: {
        type: string
        message: string
        details?: { allowed: string[] }
      }
    }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('Invalid type parameter')
    expect(body.error.details?.allowed).toContain(ReportTemplateType.PROJECT_PROGRESS)
  })

  it('非法 ?language= -> 400，message 指出 language', async () => {
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates?language=xx-XX'))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { type: string; message: string } }
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(body.error.message).toBe('Invalid language parameter')
  })

  it('空字符串参数（?type=）-> 400（空串不在枚举白名单内）', async () => {
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates?type='))
    expect(res.status).toBe(400)
  })

  it('超长非法 type 参数 -> 400，不崩溃', async () => {
    const res = await GET_TEMPLATES(mkGet(`/api/reports/templates?type=${'x'.repeat(5000)}`))
    expect(res.status).toBe(400)
    expect(boundary.getTemplates).not.toHaveBeenCalled()
  })

  it('报表引擎抛异常 -> 500 标准错误信封', async () => {
    boundary.getTemplates.mockImplementation(() => {
      throw new Error('engine boom')
    })
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { success: boolean; error: { type: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })

  it('报表引擎抛非 Error 值 -> 500 仍返回标准结构', async () => {
    boundary.getTemplates.mockImplementation(() => {
      throw 'plain string failure'
    })
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { success: boolean; error: { type: string } }
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })

  it('模板缺少 variables 字段 -> 500（映射时未做空值兜底）', async () => {
    boundary.getTemplates.mockReturnValue([
      { id: 'broken', type: 'custom', name: 'x', description: '', version: '1', supportedLanguages: [], supportedTones: [], metadata: {} } as unknown as TemplateFixture,
    ])
    const res = await GET_TEMPLATES(mkGet('/api/reports/templates'))
    expect(res.status).toBe(500)
  })
})
