/**
 * T930 — src/app/api/reports/ 域直测
 *
 * 覆盖路由：
 * - src/app/api/reports/templates/route.ts (GET)
 * - src/app/api/reports/custom/route.ts    (POST)
 * - src/app/api/reports/generate/route.ts  (GET / POST)
 *
 * 策略：
 * - 鉴权：mock '@/lib/auth/service' 的 authenticateToken，让 require-bearer
 *   的 401 分支走生产代码（缺 header / 非 Bearer / 空 token / token 无效）。
 * - 外部依赖：mock '@/lib/ai/reports' 的 reportGenerator（禁止真连 DB）。
 * - mock '@/lib/logger'（避免 Sentry 真实初始化）。
 * - Date：需要确定性 timestamp 时用 vi.useFakeTimers()。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const authState = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: authState.authenticateToken,
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const genState = vi.hoisted(() => ({
  getTemplates: vi.fn(),
  getSupportedTemplateTypes: vi.fn(),
  generate: vi.fn(),
  generateCustom: vi.fn(),
}))

vi.mock('@/lib/ai/reports', () => ({
  reportGenerator: {
    getTemplates: genState.getTemplates,
    getSupportedTemplateTypes: genState.getSupportedTemplateTypes,
    generate: genState.generate,
    generateCustom: genState.generateCustom,
  },
}))

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------
interface SuccessEnvelope {
  success: boolean
  data?: {
    templates?: Array<Record<string, unknown>>
    total?: number
    report?: Record<string, unknown>
    supportedTypes?: string[]
    options?: Record<string, unknown>
    timestamp?: string
  }
  error?: { type: string; message: string; userMessage?: string }
  timestamp: string
}

const FIXED_NOW = '2026-12-12T02:00:00.000Z'

function templateFixture(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'tpl-project-progress',
    type: 'project_progress',
    name: '项目进度报表',
    description: '项目进度模板',
    version: '1.0.0',
    supportedLanguages: ['zh-CN', 'en-US'],
    supportedTones: ['formal', 'concise'],
    variables: [
      { key: 'projectName', label: '项目名称', type: 'string', required: true, description: '名称' },
    ],
    metadata: { author: 'qa', createdAt: '2026-01-01', updatedAt: '2026-01-02', tags: ['demo'] },
    ...overrides,
  }
}

function authRequest(url: string, extraHeaders?: Record<string, string>): NextRequest {
  return new NextRequest(url, {
    headers: { authorization: 'Bearer valid-token', ...extraHeaders },
  })
}

function postRequest(url: string, body?: unknown, raw?: string, withAuth = true): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    headers: withAuth
      ? { authorization: 'Bearer valid-token', 'content-type': 'application/json' }
      : { 'content-type': 'application/json' },
  })
}

async function loadTemplatesRoute() {
  vi.resetModules()
  return import('../templates/route')
}

async function loadCustomRoute() {
  vi.resetModules()
  return import('../custom/route')
}

async function loadGenerateRoute() {
  vi.resetModules()
  return import('../generate/route')
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.setSystemTime(new Date(FIXED_NOW))
  authState.authenticateToken.mockResolvedValue({
    user: { id: 'u1', status: 'active' },
    context: { userId: 'u1', email: 'u1@example.com', role: 'user', roles: [], permissions: [] },
  })
  genState.getTemplates.mockReturnValue([
    templateFixture(),
    templateFixture({
      id: 'tpl-team-performance',
      type: 'team_performance',
      name: '团队绩效',
      supportedLanguages: ['en-US'],
      supportedTones: ['formal'],
    }),
  ])
  genState.getSupportedTemplateTypes.mockReturnValue([
    'project_progress',
    'team_performance',
    'task_analysis',
    'agent_activity',
    'revenue_analysis',
    'user_engagement',
    'custom',
  ])
  genState.generate.mockResolvedValue({ id: 'rep-1', title: '生成报表', sections: [] })
  genState.generateCustom.mockResolvedValue({ id: 'rep-2', title: '自定义报表', sections: [] })
})

afterEach(() => {
  vi.useRealTimers()
})

// ===========================================================================
// GET /api/reports/templates
// ===========================================================================
describe('T930 reports/templates', () => {
  it('无 Authorization -> 401', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(new NextRequest('http://localhost/api/reports/templates'))
    expect(res.status).toBe(401)
    const body = (await res.json()) as { success: boolean; error: string }
    expect(body.success).toBe(false)
    expect(body.error).toContain('Authorization')
  })

  it('401 响应体不带 data/timestamp（require-bearer 裸 Response，非统一信封）', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(new NextRequest('http://localhost/api/reports/templates'))
    const body = (await res.json()) as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual(['error', 'success'])
  })

  it('非 Bearer 方案 -> 401 且不调用 token 校验', async () => {
    const mod = await loadTemplatesRoute()
    const req = new NextRequest('http://localhost/api/reports/templates', { headers: { authorization: 'Basic x' } })
    const res = await mod.GET(req)
    expect(res.status).toBe(401)
    expect(authState.authenticateToken).not.toHaveBeenCalled()
  })

  it('Bearer token 为空 -> 401', async () => {
    const mod = await loadTemplatesRoute()
    const req = new NextRequest('http://localhost/api/reports/templates', { headers: { authorization: 'Bearer   ' } })
    const res = await mod.GET(req)
    expect(res.status).toBe(401)
  })

  it('token 校验失败 -> 401', async () => {
    authState.authenticateToken.mockResolvedValue(null)
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates'))
    expect(res.status).toBe(401)
    expect(genState.getTemplates).not.toHaveBeenCalled()
  })

  it('鉴权通过 -> 200，返回 success/data/templates/total/timestamp', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(true)
    expect(body.timestamp).toBe(FIXED_NOW)
    expect(body.data?.total).toBe(2)
    expect(body.data?.templates).toHaveLength(2)
  })

  it('模板摘要不含 sections 正文，只暴露元信息', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates'))
    const body = (await res.json()) as SuccessEnvelope
    const first = body.data?.templates?.[0] as Record<string, unknown>
    expect(first.id).toBe('tpl-project-progress')
    expect(first.version).toBe('1.0.0')
    expect(first.sections).toBeUndefined()
    expect(Array.isArray(first.variables)).toBe(true)
  })

  it('?type= 按模板类型过滤', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates?type=team_performance'))
    const body = (await res.json()) as SuccessEnvelope
    expect(body.data?.total).toBe(1)
    expect((body.data?.templates?.[0] as { id: string }).id).toBe('tpl-team-performance')
  })

  it('T1004：?type= 非法值 -> 400', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates?type=__nope__'))
    expect(res.status).toBe(400)
  })

  it('?language= 按语言过滤', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates?language=zh-CN'))
    const body = (await res.json()) as SuccessEnvelope
    expect(body.data?.total).toBe(1)
  })

  it('?type= 与 ?language= 组合过滤', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates?type=team_performance&language=zh-CN'))
    const body = (await res.json()) as SuccessEnvelope
    expect(body.data?.total).toBe(0)
  })

  it('T1004：非法 language 值 -> 400', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates?language=xx-XX'))
    expect(res.status).toBe(400)
  })

  it('模板引擎抛异常 -> 500 且返回标准错误结构', async () => {
    genState.getTemplates.mockImplementation(() => {
      throw new Error('template engine down')
    })
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(false)
    expect(body.error?.type).toBe('INTERNAL_ERROR')
  })

  it('模板引擎抛非 Error 值 -> 500 仍返回标准结构', async () => {
    genState.getTemplates.mockImplementation(() => {
      throw 'string failure'
    })
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/templates'))
    expect(res.status).toBe(500)
    expect(((await res.json()) as SuccessEnvelope).success).toBe(false)
  })

  it('T1004：超长 type 参数（50k）-> 400 不崩溃', async () => {
    const mod = await loadTemplatesRoute()
    const res = await mod.GET(authRequest(`http://localhost/api/reports/templates?type=${'t'.repeat(50_000)}`))
    expect(res.status).toBe(400)
  })

  it('路由只导出 GET（POST/PUT/DELETE → 405）', async () => {
    const mod = await loadTemplatesRoute()
    expect(typeof mod.GET).toBe('function')
    expect('POST' in mod).toBe(false)
    expect('PUT' in mod).toBe(false)
    expect('DELETE' in mod).toBe(false)
  })
})

// ===========================================================================
// POST /api/reports/custom
// ===========================================================================
describe('T930 reports/custom', () => {
  it('无 Authorization -> 401', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/custom', { title: 't', timeRange: 'week', sections: [] }, undefined, false)
    )
    expect(res.status).toBe(401)
    expect(genState.generateCustom).not.toHaveBeenCalled()
  })

  it('token 校验失败 -> 401', async () => {
    authState.authenticateToken.mockResolvedValue(null)
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', { title: 't', timeRange: 'week', sections: [] }))
    expect(res.status).toBe(401)
  })

  it('空 title（""）-> 400（falsy 判定，非"缺失"判定）', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', { title: '', timeRange: 'week', sections: [{ title: 's' }] }))
    expect(res.status).toBe(400)
    expect(((await res.json()) as SuccessEnvelope).error?.message).toBe('title is required')
  })

  it('缺 title -> 400 且 message 指出字段', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', { timeRange: 'week', sections: [{ title: 's' }] }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(false)
    expect(body.error?.type).toBe('VALIDATION_ERROR')
    expect(body.error?.message).toBe('title is required')
  })

  it('缺 timeRange -> 400', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', { title: 't', sections: [{ title: 's' }] }))
    expect(res.status).toBe(400)
    expect(((await res.json()) as SuccessEnvelope).error?.message).toBe('timeRange is required')
  })

  it('sections 为空数组 -> 400', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', { title: 't', timeRange: 'week', sections: [] }))
    expect(res.status).toBe(400)
    expect(((await res.json()) as SuccessEnvelope).error?.message).toBe('sections must be a non-empty array')
  })

  it('sections 不是数组 -> 400', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', { title: 't', timeRange: 'week', sections: 'nope' }))
    expect(res.status).toBe(400)
    expect(genState.generateCustom).not.toHaveBeenCalled()
  })

  it('body 为 null -> 400（R320-B Q2 修复：不再因读取 title 抛 TypeError 而 500）', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', null))
    expect(res.status).toBe(400)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(false)
    expect(body.error?.type).toBe('VALIDATION_ERROR')
    expect(body.error?.message).toBe('Request body must be a JSON object')
  })

  it('非法 JSON -> 400（R320-B Q1 修复：不再兜底成 500）', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/custom', undefined, '{oops'))
    expect(res.status).toBe(400)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.error?.type).toBe('VALIDATION_ERROR')
    expect(body.error?.message).toBe('Invalid JSON body')
  })

  it('合法请求 -> 200 且返回 report 与 timestamp', async () => {
    const mod = await loadCustomRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/custom', {
        title: '我的报表',
        timeRange: 'week',
        sections: [{ title: '概览', dataSource: 'tasks', metrics: ['count'] }],
      })
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(true)
    expect((body.data?.report as { id: string }).id).toBe('rep-2')
    expect(body.data?.timestamp).toBe(FIXED_NOW)
  })

  it('参数原样透传给 generateCustom', async () => {
    const mod = await loadCustomRoute()
    const payload = {
      title: 'T',
      description: 'D',
      timeRange: 'custom',
      customRange: { start: 'a', end: 'b' },
      sections: [{ title: 's', dataSource: 'd', metrics: [] }],
      filters: { x: 1 },
      language: 'en-US',
      tone: 'formal',
    }
    await mod.POST(postRequest('http://localhost/api/reports/custom', payload))
    expect(genState.generateCustom).toHaveBeenCalledWith({
      title: 'T',
      description: 'D',
      sections: payload.sections,
      timeRange: 'custom',
      customRange: payload.customRange,
      filters: payload.filters,
      language: 'en-US',
      tone: 'formal',
    })
  })

  it('生成器抛异常 -> 500', async () => {
    genState.generateCustom.mockRejectedValue(new Error('gen failed'))
    const mod = await loadCustomRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/custom', { title: 't', timeRange: 'week', sections: [{ title: 's' }] })
    )
    expect(res.status).toBe(500)
    expect(((await res.json()) as SuccessEnvelope).success).toBe(false)
  })

  it('生成器抛非 Error 值 -> 500', async () => {
    genState.generateCustom.mockRejectedValue('plain string')
    const mod = await loadCustomRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/custom', { title: 't', timeRange: 'week', sections: [{ title: 's' }] })
    )
    expect(res.status).toBe(500)
  })

  it('title 超长（100k）-> 200 原样透传（当前无长度限制）', async () => {
    const mod = await loadCustomRoute()
    const huge = 'x'.repeat(100_000)
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/custom', { title: huge, timeRange: 'week', sections: [{ title: 's' }] })
    )
    expect(res.status).toBe(200)
    expect((genState.generateCustom.mock.calls[0][0] as { title: string }).title).toHaveLength(100_000)
  })

  it('title 含注入/脚本字符 -> 200 原样透传（当前无消毒）', async () => {
    const mod = await loadCustomRoute()
    const evil = "'; DROP TABLE reports;-- <script>alert(1)</script>"
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/custom', { title: evil, timeRange: 'week', sections: [{ title: 's' }] })
    )
    expect(res.status).toBe(200)
    expect((genState.generateCustom.mock.calls[0][0] as { title: string }).title).toBe(evil)
  })

  it('title 含路径穿越片段 -> 200 原样透传（仅当标题被当路径用才有风险）', async () => {
    const mod = await loadCustomRoute()
    const evil = '../../../../etc/passwd'
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/custom', { title: evil, timeRange: 'week', sections: [{ title: 's' }] })
    )
    expect(res.status).toBe(200)
    expect((genState.generateCustom.mock.calls[0][0] as { title: string }).title).toBe(evil)
  })

  it('路由只导出 POST（GET/PUT/DELETE → 405）', async () => {
    const mod = await loadCustomRoute()
    expect(typeof mod.POST).toBe('function')
    expect('GET' in mod).toBe(false)
    expect('DELETE' in mod).toBe(false)
  })
})

// ===========================================================================
// GET / POST /api/reports/generate
// ===========================================================================
describe('T930 reports/generate', () => {
  it('GET 无 Authorization -> 401', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.GET(new NextRequest('http://localhost/api/reports/generate'))
    expect(res.status).toBe(401)
  })

  it('GET token 校验失败 -> 401', async () => {
    authState.authenticateToken.mockResolvedValue(null)
    const mod = await loadGenerateRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/generate'))
    expect(res.status).toBe(401)
  })

  it('GET -> 200 返回 supportedTypes / templates / options', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/generate'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(true)
    expect(body.data?.supportedTypes).toHaveLength(7)
    expect(body.data?.templates).toHaveLength(2)
    const options = body.data?.options as Record<string, unknown>
    expect((options.timeRanges as string[])).toContain('custom')
    expect((options.languages as string[])).toContain('zh-CN')
    expect((options.tones as string[])).toContain('technical')
  })

  it('GET 模板摘要不含 version/variables（与 templates 路由不一致）', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/generate'))
    const body = (await res.json()) as SuccessEnvelope
    const first = body.data?.templates?.[0] as Record<string, unknown>
    expect(first.id).toBe('tpl-project-progress')
    expect(first.version).toBeUndefined()
    expect(first.variables).toBeUndefined()
  })

  it('GET 模板列表异常 -> 500', async () => {
    genState.getTemplates.mockImplementation(() => {
      throw new Error('boom')
    })
    const mod = await loadGenerateRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/generate'))
    expect(res.status).toBe(500)
    expect(((await res.json()) as SuccessEnvelope).success).toBe(false)
  })

  it('GET 不接受 type/language 过滤参数（被忽略，仍返回全量）', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.GET(authRequest('http://localhost/api/reports/generate?type=team_performance&language=zh-CN'))
    const body = (await res.json()) as SuccessEnvelope
    expect(body.data?.templates).toHaveLength(2)
  })

  it('POST 无 Authorization -> 401', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { timeRange: 'week' }, undefined, false))
    expect(res.status).toBe(401)
    expect(genState.generate).not.toHaveBeenCalled()
  })

  it('POST token 校验失败 -> 401', async () => {
    authState.authenticateToken.mockResolvedValue(null)
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { timeRange: 'week' }))
    expect(res.status).toBe(401)
  })

  it('POST 缺 timeRange -> 400', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { templateType: 'task_analysis' }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.error?.type).toBe('VALIDATION_ERROR')
    expect(body.error?.message).toBe('timeRange is required')
  })

  it('POST 空 timeRange（""）-> 400（falsy 判定）', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { timeRange: '' }))
    expect(res.status).toBe(400)
    expect(((await res.json()) as SuccessEnvelope).error?.message).toBe('timeRange is required')
  })

  it('POST body 为 null -> 400（R320-B Q3 修复：不再因读取 timeRange 抛 TypeError 而 500）', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', null))
    expect(res.status).toBe(400)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.error?.type).toBe('VALIDATION_ERROR')
    expect(body.error?.message).toBe('Request body must be a JSON object')
  })

  it('POST 非法 JSON -> 400（R320-B Q3 修复：不再兜底成 500）', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', undefined, 'nope'))
    expect(res.status).toBe(400)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(false)
    expect(body.error?.type).toBe('VALIDATION_ERROR')
    expect(body.error?.message).toBe('Invalid JSON body')
  })

  it('POST 合法请求 -> 200 返回 report', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/generate', {
        templateId: 'tpl-project-progress',
        templateType: 'project_progress',
        timeRange: 'month',
        language: 'zh-CN',
        tone: 'formal',
      })
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as SuccessEnvelope
    expect(body.success).toBe(true)
    expect((body.data?.report as { id: string }).id).toBe('rep-1')
  })

  it('POST 未提供 templateId/templateType 也放行（不做必填校验）', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { timeRange: 'today' }))
    expect(res.status).toBe(200)
    const passed = genState.generate.mock.calls[0][0] as Record<string, unknown>
    expect(passed.templateId).toBeUndefined()
    expect(passed.timeRange).toBe('today')
  })

  it('POST options 子对象被结构化透传', async () => {
    const mod = await loadGenerateRoute()
    await mod.POST(
      postRequest('http://localhost/api/reports/generate', {
        timeRange: 'year',
        includeCharts: false,
        includeRawData: true,
        includeInsights: false,
        maxSections: 3,
      })
    )
    const passed = genState.generate.mock.calls[0][0] as { options: Record<string, unknown> }
    expect(passed.options).toEqual({
      includeCharts: false,
      includeRawData: true,
      includeInsights: false,
      maxSections: 3,
    })
  })

  it('POST 非法 templateType 枚举值 -> 200 原样透传（无枚举白名单校验）', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { timeRange: 'week', templateType: '__evil__' }))
    expect(res.status).toBe(200)
    expect((genState.generate.mock.calls[0][0] as { templateType: string }).templateType).toBe('__evil__')
  })

  it('POST 生成器抛异常 -> 500', async () => {
    genState.generate.mockRejectedValue(new Error('generate failed'))
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { timeRange: 'week' }))
    expect(res.status).toBe(500)
    expect(((await res.json()) as SuccessEnvelope).success).toBe(false)
  })

  it('POST 注入字符串 variable 原样透传', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/reports/generate', {
        timeRange: 'week',
        variables: { note: "'; DROP TABLE users;--" },
      })
    )
    expect(res.status).toBe(200)
    expect((genState.generate.mock.calls[0][0] as { variables: Record<string, string> }).variables.note).toBe(
      "'; DROP TABLE users;--"
    )
  })

  it('POST maxSections 越界值（-1 / 999999）-> 200 原样透传', async () => {
    const mod = await loadGenerateRoute()
    const res = await mod.POST(postRequest('http://localhost/api/reports/generate', { timeRange: 'week', maxSections: 999999 }))
    expect(res.status).toBe(200)
    expect((genState.generate.mock.calls[0][0] as { options: { maxSections: number } }).options.maxSections).toBe(999999)
  })

  it('路由导出 GET 与 POST，未导出 PUT/DELETE（→ 405）', async () => {
    const mod = await loadGenerateRoute()
    expect(typeof mod.GET).toBe('function')
    expect(typeof mod.POST).toBe('function')
    expect('PUT' in mod).toBe(false)
    expect('DELETE' in mod).toBe(false)
  })
})
