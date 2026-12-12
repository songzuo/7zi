/**
 * T930 — src/app/api/rca/ 域直测
 *
 * 覆盖路由：
 * - src/app/api/rca/analyze/[incidentId]/route.ts   (GET / POST)
 * - src/app/api/rca/knowledge/route.ts              (GET / POST / PUT / DELETE)
 * - src/app/api/rca/propagation/[incidentId]/route.ts (GET / POST)
 *
 * 策略：
 * - 鉴权：**不** mock require-bearer 本身，只 mock 底层的 '@/lib/auth/service'
 *   （authenticateToken）。这样 401 分支走的是生产代码（无 header / 非 Bearer /
 *   空 token / token 无效），更贴近真实。
 * - 外部依赖：mock '@/lib/performance/root-cause-analysis' 的 createIntelligentRCA，
 *   返回可控的假 RCA 实例（内存知识库），禁止真连 DB / 真发请求。
 * - Date：需要确定性 ID 时用 vi.useFakeTimers() + vi.setSystemTime()。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// ---------------------------------------------------------------------------
// 鉴权：只 mock token 校验层，require-bearer 的 401 判定走生产代码
// ---------------------------------------------------------------------------
const authState = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: authState.authenticateToken,
}))

// ---------------------------------------------------------------------------
// RCA 引擎：可控假实现
// ---------------------------------------------------------------------------
const rcaState = vi.hoisted(() => ({
  analyze: vi.fn(),
  analyzePropagationChain: vi.fn(),
  failGetAll: false,
  failAdd: false,
}))

vi.mock('@/lib/performance/root-cause-analysis', () => {
  class FakeKnowledgeBase {
    issues = new Map<string, Record<string, unknown>>()

    addKnownIssue(issue: Record<string, unknown>): void {
      if (rcaState.failAdd) throw new Error('kb add failed')
      this.issues.set(String(issue.id), issue)
    }

    getAll(): Array<Record<string, unknown>> {
      if (rcaState.failGetAll) throw new Error('kb read failed')
      return Array.from(this.issues.values())
    }

    removeById(id: string): boolean {
      return this.issues.delete(id)
    }

    clear(): void {
      this.issues.clear()
    }

    learnFromIncident(
      incident: { id: string; title: string; description: string; timestamp: number; symptoms: Array<{ name: string }>; affectedServices: string[] },
      resolution: { solution: string; outcome: string }
    ): void {
      if (resolution.outcome !== 'success') return
      this.issues.set(`issue-${incident.id}`, {
        id: `issue-${incident.id}`,
        title: incident.title,
        description: incident.description,
        rootCause: resolution.solution,
        symptoms: incident.symptoms.map(s => s.name),
        resolution: resolution.solution,
        occurrences: 1,
        lastOccurred: incident.timestamp,
        firstOccurred: incident.timestamp,
        tags: incident.affectedServices,
        affectedServices: incident.affectedServices,
        fixVerified: true,
      })
    }
  }

  return {
    createIntelligentRCA: vi.fn(() => {
      const kb = new FakeKnowledgeBase()
      return {
        getKnowledgeBase: () => kb,
        analyze: (incident: unknown) => rcaState.analyze(incident),
        analyzePropagationChain: (symptoms: unknown) =>
          rcaState.analyzePropagationChain(symptoms),
      }
    }),
  }
})

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------
interface JsonBody {
  success?: boolean
  error?: string
  count?: number
  issues?: Array<Record<string, unknown>>
  incidentId?: string
  report?: Record<string, unknown>
  propagationChain?: Record<string, unknown>
  message?: string
  id?: string
}

const FIXED_NOW = 1_700_000_000_000

function authRequest(url: string, extraHeaders?: Record<string, string>): NextRequest {
  return new NextRequest(url, {
    headers: { authorization: 'Bearer valid-token', ...extraHeaders },
  })
}

function postRequest(url: string, body?: unknown, raw?: string): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    headers: { authorization: 'Bearer valid-token', 'content-type': 'application/json' },
  })
}

async function loadAnalyzeRoute() {
  vi.resetModules()
  return import('../analyze/[incidentId]/route')
}

async function loadKnowledgeRoute() {
  vi.resetModules()
  return import('../knowledge/route')
}

async function loadPropagationRoute() {
  vi.resetModules()
  return import('../propagation/[incidentId]/route')
}

const paramsOf = (incidentId: string) => ({ params: Promise.resolve({ incidentId }) })

beforeEach(() => {
  vi.clearAllMocks()
  rcaState.failGetAll = false
  rcaState.failAdd = false
  authState.authenticateToken.mockResolvedValue({
    user: { id: 'u1', status: 'active' },
    context: { userId: 'u1', email: 'u1@example.com', role: 'user', roles: [], permissions: [] },
  })
  rcaState.analyze.mockImplementation(async (incident: unknown) => ({
    incidentId: (incident as { id: string }).id,
    timestamp: FIXED_NOW,
    analysisDuration: 1,
    rootCauses: [],
    propagationChain: { nodes: [], edges: [], rootCause: '', impactScope: [], analysisTime: 1 },
    correlations: [],
    recommendations: [],
    knowledgeBaseMatches: [],
    confidence: 0.5,
    status: 'partial',
  }))
  rcaState.analyzePropagationChain.mockImplementation((symptoms: unknown) => ({
    nodes: (symptoms as unknown[]).map((s, i) => ({ id: `n${i}`, type: 'service', name: `svc-${i}`, health: 50, isRootCause: false })),
    edges: [],
    rootCause: 'svc-0',
    impactScope: [],
    analysisTime: 1,
  }))
})

afterEach(() => {
  vi.useRealTimers()
})

// ===========================================================================
// GET/POST /api/rca/analyze/[incidentId]
// ===========================================================================
describe('T930 RCA analyze/[incidentId]', () => {
  it('GET 无 Authorization 头 -> 401', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.GET(new NextRequest('http://localhost/api/rca/analyze/sample'), paramsOf('sample'))
    expect(res.status).toBe(401)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(false)
    expect(body.error).toContain('Authorization')
  })

  it('GET 非 Bearer 方案（Basic）-> 401', async () => {
    const mod = await loadAnalyzeRoute()
    const req = new NextRequest('http://localhost/api/rca/analyze/sample', { headers: { authorization: 'Basic abc' } })
    const res = await mod.GET(req, paramsOf('sample'))
    expect(res.status).toBe(401)
    expect(authState.authenticateToken).not.toHaveBeenCalled()
  })

  it('GET Bearer 但 token 为空 -> 401', async () => {
    const mod = await loadAnalyzeRoute()
    const req = new NextRequest('http://localhost/api/rca/analyze/sample', { headers: { authorization: 'Bearer    ' } })
    const res = await mod.GET(req, paramsOf('sample'))
    expect(res.status).toBe(401)
    expect(authState.authenticateToken).not.toHaveBeenCalled()
  })

  it('GET token 校验失败（无效/过期）-> 401 且不进入分析', async () => {
    authState.authenticateToken.mockResolvedValue(null)
    const mod = await loadAnalyzeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/sample'), paramsOf('sample'))
    expect(res.status).toBe(401)
    const body = (await res.json()) as JsonBody
    expect(body.error).toContain('Invalid or expired token')
    expect(rcaState.analyze).not.toHaveBeenCalled()
  })

  it('GET sample -> 200 且返回 report 结构', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/sample'), paramsOf('sample'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(true)
    expect(body.report).toBeDefined()
    expect((body.report as { incidentId: string }).incidentId).toBe('sample')
    expect((body.report as { status: string }).status).toBe('partial')
  })

  it('GET test -> 200（另一个样例 id）', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/test'), paramsOf('test'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect((body.report as { incidentId: string }).incidentId).toBe('test')
  })

  it('GET 未知 incidentId -> 404', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/nope'), paramsOf('nope'))
    expect(res.status).toBe(404)
    const body = (await res.json()) as JsonBody
    expect(body.error).toBe('Incident not found')
    expect(rcaState.analyze).not.toHaveBeenCalled()
  })

  it('GET 路径穿越型 incidentId -> 404 且不落盘/不查库', async () => {
    const mod = await loadAnalyzeRoute()
    const evil = '../../etc/passwd'
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/x'), paramsOf(evil))
    expect(res.status).toBe(404)
    expect(rcaState.analyze).not.toHaveBeenCalled()
  })

  it('GET 超长 incidentId（10k）-> 404，不抛异常', async () => {
    const mod = await loadAnalyzeRoute()
    const long = 'a'.repeat(10_000)
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/x'), paramsOf(long))
    expect(res.status).toBe(404)
  })

  it('GET 分析引擎抛异常 -> 500', async () => {
    rcaState.analyze.mockRejectedValue(new Error('analyzer boom'))
    const mod = await loadAnalyzeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/sample'), paramsOf('sample'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as JsonBody
    expect(body.error).toBe('Failed to analyze incident')
  })

  it('GET 鉴权通过但无任何角色权限 -> 仍 200（路由无 RBAC/403 分支）', async () => {
    authState.authenticateToken.mockResolvedValue({
      user: { id: 'u2', status: 'active' },
      context: { userId: 'u2', email: 'u2@example.com', role: 'guest', roles: [], permissions: [] },
    })
    const mod = await loadAnalyzeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/analyze/sample'), paramsOf('sample'))
    expect(res.status).toBe(200)
  })

  it('POST 合法 incident -> 200 且透传给分析引擎', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/rca/analyze/sample', {
        id: 'inc-1',
        title: 'DB slow',
        timestamp: FIXED_NOW,
        symptoms: [{ name: 'latency', value: 900, threshold: 100 }],
      })
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(true)
    expect(rcaState.analyze).toHaveBeenCalledTimes(1)
    const passed = rcaState.analyze.mock.calls[0][0] as { id: string; severity: string; metrics: unknown[] }
    expect(passed.id).toBe('inc-1')
    expect(passed.severity).toBe('medium')
    expect(passed.metrics).toEqual([])
  })

  it('POST 无 Authorization -> 401', async () => {
    const mod = await loadAnalyzeRoute()
    const req = new NextRequest('http://localhost/api/rca/analyze/sample', {
      method: 'POST',
      body: JSON.stringify({ id: 'i', title: 't', timestamp: 1, symptoms: [] }),
      headers: { 'content-type': 'application/json' },
    })
    const res = await mod.POST(req)
    expect(res.status).toBe(401)
    expect(rcaState.analyze).not.toHaveBeenCalled()
  })

  it('POST 缺 id -> 400', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { title: 'x', timestamp: 1, symptoms: [] }))
    expect(res.status).toBe(400)
    expect(((await res.json()) as JsonBody).error).toBe('Invalid incident data')
  })

  it('POST symptoms 不是数组 -> 400', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { id: 'i', title: 't', timestamp: 1, symptoms: 'nope' }))
    expect(res.status).toBe(400)
    expect(rcaState.analyze).not.toHaveBeenCalled()
  })

  it('POST body 为 null / 字符串 / 数字 -> 400', async () => {
    const mod = await loadAnalyzeRoute()
    for (const payload of [null, 'str', 42]) {
      const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', payload))
      expect(res.status).toBe(400)
    }
    expect(rcaState.analyze).not.toHaveBeenCalled()
  })

  it('POST 非法 JSON -> 500（json() 抛错被 catch）', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', undefined, '{not-json'))
    expect(res.status).toBe(500)
    const body = (await res.json()) as JsonBody
    expect(body.error).toBe('Failed to analyze incident')
  })

  it('POST 引擎抛异常 -> 500', async () => {
    rcaState.analyze.mockRejectedValue(new Error('boom'))
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { id: 'i', title: 't', timestamp: 1, symptoms: [] }))
    expect(res.status).toBe(500)
  })

  it('POST 注入字符串原样保留（当前无消毒/转义）', async () => {
    const mod = await loadAnalyzeRoute()
    const payload = { id: "'; DROP TABLE incidents;--", title: '<script>alert(1)</script>', timestamp: 1, symptoms: [] }
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', payload))
    expect(res.status).toBe(200)
    const passed = rcaState.analyze.mock.calls[0][0] as { id: string; title: string }
    expect(passed.id).toBe("'; DROP TABLE incidents;--")
    expect(passed.title).toBe('<script>alert(1)</script>')
  })

  it('POST 缺 title -> 400；缺 timestamp -> 400', async () => {
    const mod = await loadAnalyzeRoute()
    const noTitle = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { id: 'i', timestamp: 1, symptoms: [] }))
    const noTs = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { id: 'i', title: 't', symptoms: [] }))
    expect(noTitle.status).toBe(400)
    expect(noTs.status).toBe(400)
  })

  it('路由未导出 PUT/DELETE（方法不允许 → 405 由框架产生）', async () => {
    const mod = await loadAnalyzeRoute()
    expect('PUT' in mod).toBe(false)
    expect('DELETE' in mod).toBe(false)
  })

  it('POST id 为数字 123 也被接受（只判空不判类型）', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { id: 123, title: 't', timestamp: 1, symptoms: [] }))
    expect(res.status).toBe(200)
    expect((rcaState.analyze.mock.calls[0][0] as { id: unknown }).id).toBe(123)
  })

  it('POST timestamp=0 被判为非法（falsy 判定）', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { id: 'i', title: 't', timestamp: 0, symptoms: [] }))
    expect(res.status).toBe(400)
  })

  it('POST severity 任意字符串都放行（无枚举白名单）', async () => {
    const mod = await loadAnalyzeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/analyze/sample', { id: 'i', title: 't', timestamp: 1, symptoms: [], severity: '__nope__' }))
    expect(res.status).toBe(200)
    expect((rcaState.analyze.mock.calls[0][0] as { severity: string }).severity).toBe('__nope__')
  })

  it('POST symptom.timestamp=0 被替换为 Date.now()（|| 兜底）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(FIXED_NOW))
    const mod = await loadAnalyzeRoute()
    await mod.POST(
      postRequest('http://localhost/api/rca/analyze/sample', {
        id: 'i',
        title: 't',
        timestamp: 1,
        symptoms: [{ name: 's', value: 5, threshold: 1, timestamp: 0 }],
      })
    )
    expect((rcaState.analyze.mock.calls[0][0] as { symptoms: Array<{ timestamp: number }> }).symptoms[0].timestamp).toBe(FIXED_NOW)
    vi.useRealTimers()
  })
})

// ===========================================================================
// GET/POST/PUT/DELETE /api/rca/knowledge
// ===========================================================================
describe('T930 RCA knowledge', () => {
  it('GET 无 Authorization -> 401', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(new NextRequest('http://localhost/api/rca/knowledge'))
    expect(res.status).toBe(401)
  })

  it('GET token 无效 -> 401', async () => {
    authState.authenticateToken.mockResolvedValue(null)
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(res.status).toBe(401)
  })

  it('GET -> 200，返回内置 3 条样例知识与 count', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(true)
    expect(body.count).toBe(3)
    expect(body.issues).toHaveLength(3)
  })

  it('GET ?q= 按标题/描述/根因模糊过滤（大小写不敏感）', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge?q=memory'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.count).toBe(1)
    expect((body.issues as Array<{ id: string }>)[0].id).toBe('known-2')
  })

  it('GET ?tags= 逗号分隔多标签过滤', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge?tags=database,orm'))
    const body = (await res.json()) as JsonBody
    expect(body.count).toBe(2)
  })

  it('GET ?service= 按受影响服务过滤（只有 known-1 含 database）', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge?service=database'))
    const body = (await res.json()) as JsonBody
    expect(body.count).toBe(1)
    expect((body.issues as Array<{ id: string }>)[0].id).toBe('known-1')
  })

  it('GET ?service= 无匹配服务 -> 200 且 count=0', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge?service=__no_svc__'))
    const body = (await res.json()) as JsonBody
    expect(res.status).toBe(200)
    expect(body.count).toBe(0)
  })

  it('GET 无匹配 -> 200 且 count=0', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge?q=__no_such_term__'))
    const body = (await res.json()) as JsonBody
    expect(res.status).toBe(200)
    expect(body.count).toBe(0)
  })

  it('GET 超长 q 参数（100k）-> 200 不崩溃', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest(`http://localhost/api/rca/knowledge?q=${'x'.repeat(100_000)}`))
    expect(res.status).toBe(200)
    expect(((await res.json()) as JsonBody).count).toBe(0)
  })

  it('GET 知识库读取异常 -> 500', async () => {
    rcaState.failGetAll = true
    const mod = await loadKnowledgeRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(res.status).toBe(500)
    expect(((await res.json()) as JsonBody).error).toBe('Failed to query knowledge base')
  })

  it('POST 缺 title/rootCause/resolution 任一 -> 400', async () => {
    const mod = await loadKnowledgeRoute()
    const base = { title: 't', rootCause: 'r', resolution: 's' }
    for (const key of ['title', 'rootCause', 'resolution'] as const) {
      const payload: Record<string, unknown> = { ...base }
      delete payload[key]
      const res = await mod.POST(postRequest('http://localhost/api/rca/knowledge', payload))
      expect(res.status).toBe(400)
      expect(((await res.json()) as JsonBody).error).toContain('Missing required fields')
    }
  })

  it('POST 合法知识 -> 200 且回显 issue，count 增加', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/rca/knowledge', {
        title: 'New issue',
        rootCause: 'why',
        resolution: 'how',
        tags: ['x'],
        affectedServices: ['svc'],
      })
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(true)
    expect(body.message).toBe('Knowledge added successfully')
    const after = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(((await after.json()) as JsonBody).count).toBe(4)
  })

  it('POST 非法 JSON -> 500', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/knowledge', undefined, 'not-json'))
    expect(res.status).toBe(500)
    expect(((await res.json()) as JsonBody).error).toBe('Failed to add knowledge')
  })

  it('POST 写入异常 -> 500', async () => {
    rcaState.failAdd = true
    const mod = await loadKnowledgeRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/knowledge', { title: 't', rootCause: 'r', resolution: 's' }))
    expect(res.status).toBe(500)
  })

  it('PUT 缺 incident 或 resolution -> 400', async () => {
    const mod = await loadKnowledgeRoute()
    const noIncident = await mod.PUT(postRequest('http://localhost/api/rca/knowledge', { resolution: { solution: 's' } }))
    const noResolution = await mod.PUT(postRequest('http://localhost/api/rca/knowledge', { incident: { id: 'i' } }))
    expect(noIncident.status).toBe(400)
    expect(noResolution.status).toBe(400)
    expect(((await noIncident.json()) as JsonBody).error).toContain('incident, resolution')
  })

  it('PUT 学习成功 -> 200 且知识库新增一条', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.PUT(
      postRequest('http://localhost/api/rca/knowledge', {
        incident: { id: 'inc-9', title: 'Learned', symptoms: [{ name: 's1' }], affectedServices: ['svc'] },
        resolution: { solution: 'restart', outcome: 'success' },
      })
    )
    expect(res.status).toBe(200)
    expect(((await res.json()) as JsonBody).message).toBe('Learned from incident successfully')
    const after = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(((await after.json()) as JsonBody).count).toBe(4)
  })

  it('PUT 学习失败（outcome 非 success）-> 200 但不入库', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.PUT(
      postRequest('http://localhost/api/rca/knowledge', {
        incident: { id: 'inc-10', title: 'Failed' },
        resolution: { solution: 'none', outcome: 'failed' },
      })
    )
    expect(res.status).toBe(200)
    const after = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(((await after.json()) as JsonBody).count).toBe(3)
  })

  it('DELETE ?id= 不存在 -> 404（响应体无 success 字段）', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.DELETE(authRequest('http://localhost/api/rca/knowledge?id=nope'))
    expect(res.status).toBe(404)
    const body = (await res.json()) as JsonBody
    expect(body.error).toBe('Knowledge base entry not found: nope')
    expect(body.success).toBeUndefined()
  })

  it('DELETE ?id= 存在 -> 200 且条目消失', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.DELETE(authRequest('http://localhost/api/rca/knowledge?id=known-1'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(true)
    expect(body.id).toBe('known-1')
    const after = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(((await after.json()) as JsonBody).count).toBe(2)
  })

  it('DELETE 无 id -> 200 清空知识库', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.DELETE(authRequest('http://localhost/api/rca/knowledge'))
    expect(res.status).toBe(200)
    expect(((await res.json()) as JsonBody).message).toBe('Knowledge base cleared')
    const after = await mod.GET(authRequest('http://localhost/api/rca/knowledge'))
    expect(((await after.json()) as JsonBody).count).toBe(0)
  })

  it('DELETE 无 Authorization -> 401', async () => {
    const mod = await loadKnowledgeRoute()
    const res = await mod.DELETE(new NextRequest('http://localhost/api/rca/knowledge'))
    expect(res.status).toBe(401)
  })

  it('knowledge 路由导出 GET/POST/PUT/DELETE，未导出 PATCH（PATCH → 405）', async () => {
    const mod = await loadKnowledgeRoute()
    expect(typeof mod.GET).toBe('function')
    expect(typeof mod.POST).toBe('function')
    expect(typeof mod.PUT).toBe('function')
    expect(typeof mod.DELETE).toBe('function')
    expect('PATCH' in mod).toBe(false)
  })
})

// ===========================================================================
// GET/POST /api/rca/propagation/[incidentId]
// ===========================================================================
describe('T930 RCA propagation/[incidentId]', () => {
  it('GET 无 Authorization -> 401', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.GET(new NextRequest('http://localhost/api/rca/propagation/inc-1'), paramsOf('inc-1'))
    expect(res.status).toBe(401)
  })

  it('GET token 无效 -> 401', async () => {
    authState.authenticateToken.mockResolvedValue(null)
    const mod = await loadPropagationRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/propagation/inc-1'), paramsOf('inc-1'))
    expect(res.status).toBe(401)
  })

  it('GET 无 symptoms 参数 -> 200 使用内置样例症状', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/propagation/inc-1'), paramsOf('inc-1'))
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(true)
    expect(body.incidentId).toBe('inc-1')
    expect(body.propagationChain).toBeDefined()
    expect(rcaState.analyzePropagationChain).toHaveBeenCalledTimes(1)
    const symptoms = rcaState.analyzePropagationChain.mock.calls[0][0] as unknown[]
    expect(symptoms).toHaveLength(4)
  })

  it('GET ?symptoms= JSON 数组 -> 200 且按传入症状分析', async () => {
    const mod = await loadPropagationRoute()
    const payload = encodeURIComponent(JSON.stringify([{ id: 's1', service: 'db', value: 10 }]))
    const res = await mod.GET(authRequest(`http://localhost/api/rca/propagation/inc-2?symptoms=${payload}`), paramsOf('inc-2'))
    expect(res.status).toBe(200)
    const symptoms = rcaState.analyzePropagationChain.mock.calls[0][0] as Array<{ id: string; service: string }>
    expect(symptoms).toHaveLength(1)
    expect(symptoms[0].id).toBe('s1')
  })

  it('GET ?symptoms= 非法 JSON -> 静默回退到样例（不报 400）', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/propagation/inc-3?symptoms=not-json'), paramsOf('inc-3'))
    expect(res.status).toBe(200)
    const symptoms = rcaState.analyzePropagationChain.mock.calls[0][0] as unknown[]
    expect(symptoms).toHaveLength(4)
  })

  it('GET ?symptoms= JSON 非数组 -> 静默回退到样例', async () => {
    const mod = await loadPropagationRoute()
    const payload = encodeURIComponent(JSON.stringify({ a: 1 }))
    const res = await mod.GET(authRequest(`http://localhost/api/rca/propagation/inc-4?symptoms=${payload}`), paramsOf('inc-4'))
    expect(res.status).toBe(200)
    const symptoms = rcaState.analyzePropagationChain.mock.calls[0][0] as unknown[]
    expect(symptoms).toHaveLength(4)
  })

  it('GET 超长 symptoms 参数（50k）-> 200 不崩溃', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.GET(
      authRequest(`http://localhost/api/rca/propagation/inc-5?symptoms=${encodeURIComponent('[' + '"x",'.repeat(10000) + '"y"')}`),
      paramsOf('inc-5')
    )
    expect(res.status).toBe(200)
  })

  it('GET 引擎抛异常 -> 500', async () => {
    rcaState.analyzePropagationChain.mockImplementation(() => {
      throw new Error('chain boom')
    })
    const mod = await loadPropagationRoute()
    const res = await mod.GET(authRequest('http://localhost/api/rca/propagation/inc-6'), paramsOf('inc-6'))
    expect(res.status).toBe(500)
    expect(((await res.json()) as JsonBody).error).toBe('Failed to analyze propagation chain')
  })

  it('GET incidentId 路径穿越 -> 原样回显且不触发外部 IO', async () => {
    const mod = await loadPropagationRoute()
    const evil = '../../secret'
    const res = await mod.GET(authRequest('http://localhost/api/rca/propagation/x'), paramsOf(evil))
    expect(res.status).toBe(200)
    expect(((await res.json()) as JsonBody).incidentId).toBe(evil)
  })

  it('POST 缺 symptoms -> 400', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/propagation/inc-1', {}))
    expect(res.status).toBe(400)
    expect(((await res.json()) as JsonBody).error).toBe('Invalid symptoms data')
  })

  it('POST symptoms 非数组 -> 400', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/propagation/inc-1', { symptoms: 'abc' }))
    expect(res.status).toBe(400)
    expect(rcaState.analyzePropagationChain).not.toHaveBeenCalled()
  })

  it('POST 合法 symptoms -> 200 且透传', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/rca/propagation/inc-1', {
        symptoms: [{ id: 's1', name: 'latency', service: 'db', value: 900, threshold: 100 }],
      })
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as JsonBody
    expect(body.success).toBe(true)
    expect(body.propagationChain).toBeDefined()
    expect(body.incidentId).toBeUndefined()
  })

  it('POST 非法 JSON -> 500', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/propagation/inc-1', undefined, '{{{'))
    expect(res.status).toBe(500)
    expect(((await res.json()) as JsonBody).error).toBe('Failed to analyze propagation chain')
  })

  it('POST 引擎抛异常 -> 500', async () => {
    rcaState.analyzePropagationChain.mockImplementation(() => {
      throw new Error('boom')
    })
    const mod = await loadPropagationRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/propagation/inc-1', { symptoms: [{ name: 'a' }] }))
    expect(res.status).toBe(500)
  })

  it('POST 注入字符串症状原样保留', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.POST(
      postRequest('http://localhost/api/rca/propagation/inc-1', {
        symptoms: [{ name: "'; DROP TABLE symptoms;--", service: "x' OR '1'='1" }],
      })
    )
    expect(res.status).toBe(200)
    const symptoms = rcaState.analyzePropagationChain.mock.calls[0][0] as Array<{ name: string; service: string }>
    expect(symptoms[0].name).toBe("'; DROP TABLE symptoms;--")
    expect(symptoms[0].service).toBe("x' OR '1'='1")
  })

  it('POST 空症状数组 -> 200（空链）', async () => {
    const mod = await loadPropagationRoute()
    const res = await mod.POST(postRequest('http://localhost/api/rca/propagation/inc-1', { symptoms: [] }))
    expect(res.status).toBe(200)
    expect(rcaState.analyzePropagationChain).toHaveBeenCalledWith([])
  })

  it('路由未导出 PUT/DELETE（方法不允许 → 405）', async () => {
    const mod = await loadPropagationRoute()
    expect('PUT' in mod).toBe(false)
    expect('DELETE' in mod).toBe(false)
  })
})
