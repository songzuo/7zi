/**
 * T743 — workflow/[id]/run POST/GET 真实 handler 覆盖
 *
 * 边界 mock：@/lib/workflow/engine（引擎边界，singleton workflowEngine）。
 * 信封：createSuccessResponse → { success:true, data:{...}, timestamp }；
 * createErrorResponse → { success:false, error:{ type, message, timestamp } }。
 * @/lib/api/error-handler 不 mock（信封逻辑真跑；其内部 logger 在个别路径被调，
 * 用真实 logger 即可，不影响断言）。
 *
 * params：run 路由声明为 Promise<{ id }>，传 Promise.resolve({ id })。
 *
 * 树差异（实测锁定）：workspace 树 run 在 POST/GET 入口有空 id 校验
 * （createValidationError 400）；project 树无此校验，空 id 照常建工作流并 200。
 * 本文件以 hasWsGuard 分支断言两树各自实际形状。
 *
 * 源码事实（与任务书的假设不同，如实锁定）：
 *  - POST 不查工作流是否存在、不校验 inputs/triggerType/status —— 任何 id 都
 *    注册一个内置示例工作流并创建实例；不存在 404 / 已禁用拒绝 / 重复冲突分支
 *    在源码中不存在，故本文件只断言实际行为并在报告说明，不编造。
 *  - GET 是固定内存样本（instance_1 completed / instance_2 running），按
 *    status 过滤 + limit/offset 分页 + stats 统计均为源码真跑逻辑。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'

// run 路由已接入 requireBearerAuth()；不 mock 会被 401 拦掉，永远走不到被测分支。
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))

const runSrc = existsSync(path.join(process.cwd(), 'src/app/api/workflow/[id]/run/route.ts'))
  ? require('node:fs').readFileSync(path.join(process.cwd(), 'src/app/api/workflow/[id]/run/route.ts'), 'utf8')
  : ''
const hasWsGuard = runSrc.includes('Workflow ID is required')

vi.mock('@/lib/workflow/engine', () => ({
  workflowEngine: {
    registerWorkflow: vi.fn(),
    createInstance: vi.fn(),
    executeInstance: vi.fn(),
  },
}))

import { workflowEngine } from '@/lib/workflow/engine'
import { POST, GET } from '@/app/api/workflow/[id]/run/route'

const engine: any = workflowEngine
const P = (id: string) => ({ params: Promise.resolve({ id }) })

function mkPost(url: string, body: unknown, raw?: string): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw !== undefined ? raw : JSON.stringify(body),
  })
}
const mkGet = (url: string) => new NextRequest(url, { method: 'GET' })

beforeEach(() => {
  vi.clearAllMocks()
  engine.registerWorkflow.mockReturnValue(undefined)
  engine.createInstance.mockReturnValue({
    id: 'inst_42',
    workflowId: 'wf-1',
    status: 'pending',
    metadata: { triggeredBy: 'user_1', triggerType: 'manual', startedAt: '2099-01-01T00:00:00.000Z' },
  })
  engine.executeInstance.mockResolvedValue({ id: 'inst_42', status: 'running' })
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ==================== POST 触发运行 ====================
describe('T743 workflow run POST', () => {
  it('鉴权失败 → 401 且不触碰引擎（requireBearerAuth 拒绝分支）', async () => {
    const { requireBearerAuth } = await import('@/lib/auth/require-bearer')
    vi.mocked(requireBearerAuth).mockResolvedValueOnce({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })
    const res: any = await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: {} }), P('wf-1'))
    expect(res.status).toBe(401)
    expect(engine.registerWorkflow).not.toHaveBeenCalled()
    expect(engine.createInstance).not.toHaveBeenCalled()
  })

  it('成功触发 → 200 信封 success=true，data 含 instanceId/workflowId/status/message/metadata', async () => {
    const res: any = await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: { query: 'hi' } }), P('wf-1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data).toMatchObject({
      instanceId: 'inst_42',
      workflowId: 'wf-1',
      status: 'pending',
      message: '工作流已开始运行',
    })
    expect(body.data.metadata.triggeredBy).toBe('user_1')
    expect(body.timestamp).toBeTruthy()
  })

  it('透传 inputs 与默认 triggeredBy=system / triggerType=manual 给引擎 createInstance', async () => {
    await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: { q: 1, nested: { a: [1, 2] } } }), P('wf-1'))
    expect(engine.createInstance).toHaveBeenCalledWith('wf-1', { q: 1, nested: { a: [1, 2] } }, {
      triggeredBy: 'system', triggerType: 'manual',
    })
  })

  it('userId/triggerType 显式传参时透传引擎', async () => {
    await POST(mkPost('http://localhost/api/workflow/wf-9/run', { inputs: {}, userId: 'bob', triggerType: 'api' }), P('wf-9'))
    expect(engine.createInstance).toHaveBeenCalledWith('wf-9', {}, { triggeredBy: 'bob', triggerType: 'api' })
  })

  it('registerWorkflow 收到含 id 与三节点的示例工作流（START→AGENT→END 边链完整）', async () => {
    await POST(mkPost('http://localhost/api/workflow/wf-7/run', { inputs: {} }), P('wf-7'))
    expect(engine.registerWorkflow).toHaveBeenCalledTimes(1)
    const wf = engine.registerWorkflow.mock.calls[0][0]
    expect(wf.id).toBe('wf-7')
    expect(wf.nodes.map((n: any) => n.type)).toHaveLength(3)
    expect(wf.edges).toHaveLength(2)
    expect(wf.config.timeout).toBe(3600)
    expect(wf.status).toBeTruthy()
  })

  it('executeInstance 以新建实例 id 异步触发且不阻塞响应', async () => {
    const res: any = await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: {} }), P('wf-1'))
    expect(engine.executeInstance).toHaveBeenCalledWith('inst_42')
    expect(res.status).toBe(200)
  })

  it('executeInstance 异步失败被内部 catch 吞掉（不影响已返回的 200）', async () => {
    engine.executeInstance.mockRejectedValue(new Error('节点挂了'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res: any = await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: {} }), P('wf-1'))
    expect(res.status).toBe(200)
    // 让 .catch 回调跑完
    await new Promise((r) => setTimeout(r, 0))
    expect(spy).toHaveBeenCalled()
  })

  it('不存在的工作流 id 也照常建示例流并触发（源码无 404 分支，锁定实际行为）', async () => {
    const res: any = await POST(mkPost('http://localhost/api/workflow/does-not-exist/run', { inputs: {} }), P('does-not-exist'))
    expect(res.status).toBe(200)
    expect(engine.createInstance.mock.calls[0][0]).toBe('does-not-exist')
  })

  it('inputs 缺省（body 无 inputs）→ createInstance 收到 undefined', async () => {
    await POST(mkPost('http://localhost/api/workflow/wf-1/run', {}), P('wf-1'))
    expect(engine.createInstance.mock.calls[0][1]).toBeUndefined()
  })

  it('空 workflow id → workspace 树 400 Workflow ID is required 且不触发引擎；project 树无校验 200（锁定树差异）', async () => {
    const res: any = await POST(mkPost('http://localhost/api/workflow//run', { inputs: {} }), P(''))
    if (hasWsGuard) {
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(engine.createInstance).not.toHaveBeenCalled()
    } else {
      expect(res.status).toBe(200)
      expect(engine.createInstance.mock.calls[0][0]).toBe('')
    }
  })

  it('空白 id（空格）→ workspace 树 400；project 树 200', async () => {
    const res: any = await POST(mkPost('http://localhost/api/workflow/%20/run', { inputs: {} }), P('   '))
    if (hasWsGuard) {
      expect(res.status).toBe(400)
      expect(engine.registerWorkflow).not.toHaveBeenCalled()
    } else {
      expect(res.status).toBe(200)
    }
  })

  it('非法 JSON 请求体 → 500 信封 error.type/message（request.json 抛错走外层 catch）', async () => {
    const res: any = await POST(mkPost('http://localhost/api/workflow/wf-1/run', undefined, '{bad'), P('wf-1'))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toBeTruthy()
    expect(engine.createInstance).not.toHaveBeenCalled()
  })

  it('registerWorkflow 抛错 → 500，且不创建实例', async () => {
    engine.registerWorkflow.mockImplementation(() => { throw new Error('注册失败') })
    const res: any = await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: {} }), P('wf-1'))
    expect(res.status).toBe(500)
    expect(engine.createInstance).not.toHaveBeenCalled()
  })

  it('createInstance 抛错 → 500（不触发执行）', async () => {
    engine.createInstance.mockImplementation(() => { throw new Error('建实例失败') })
    const res: any = await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: {} }), P('wf-1'))
    expect(res.status).toBe(500)
    expect(engine.executeInstance).not.toHaveBeenCalled()
    const body = await res.json()
    expect(body.success).toBe(false)
  })

  it('同一工作流重复触发 → 每次都新建实例（源码无重复冲突分支，锁定实际行为）', async () => {
    await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: {} }), P('wf-1'))
    await POST(mkPost('http://localhost/api/workflow/wf-1/run', { inputs: {} }), P('wf-1'))
    expect(engine.createInstance).toHaveBeenCalledTimes(2)
    expect(engine.executeInstance).toHaveBeenCalledTimes(2)
  })
})

// ==================== GET 运行历史 ====================
describe('T743 workflow run GET', () => {
  it('默认列表 → 200，instances=2（completed+running），stats 统计正确，total=2', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run'), P('wf-1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.instances).toHaveLength(2)
    expect(body.data.total).toBe(2)
    expect(body.data.stats).toEqual({ total: 2, success: 1, failed: 0, running: 1 })
    expect(body.data.limit).toBe(50)
    expect(body.data.offset).toBe(0)
  })

  it('instances 的 workflowId 回显请求 id，每条含 progress/nodeResults', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-xyz/run'), P('wf-xyz'))
    const body = await res.json()
    expect(body.data.instances.every((i: any) => i.workflowId === 'wf-xyz')).toBe(true)
    expect(body.data.instances[0].progress).toMatchObject({ total: 3, completed: 3, percentage: 100 })
    expect(body.data.instances[0].status).toBe('completed')
  })

  it('status=completed 过滤 → 只剩 1 条，total 同步为 1，stats 仍按全量统计', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run?status=completed'), P('wf-1'))
    const body = await res.json()
    expect(body.data.instances).toHaveLength(1)
    expect(body.data.instances[0].status).toBe('completed')
    expect(body.data.total).toBe(1)
    expect(body.data.stats.total).toBe(2)
  })

  it('status=running 过滤 → 只剩 1 条 running', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run?status=running'), P('wf-1'))
    const body = await res.json()
    expect(body.data.instances).toHaveLength(1)
    expect(body.data.instances[0].status).toBe('running')
  })

  it('status=failed 过滤 → 空列表，stats.failed=0', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run?status=failed'), P('wf-1'))
    const body = await res.json()
    expect(body.data.instances).toHaveLength(0)
    expect(body.data.total).toBe(0)
    expect(body.data.stats.failed).toBe(0)
  })

  it('limit/offset 分页：limit=1&offset=1 → 第 2 条，limit/offset 回显', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run?limit=1&offset=1'), P('wf-1'))
    const body = await res.json()
    expect(body.data.instances).toHaveLength(1)
    expect(body.data.instances[0].id).toBe('instance_2')
    expect(body.data.limit).toBe(1)
    expect(body.data.offset).toBe(1)
    expect(body.data.total).toBe(2)
  })

  it('offset 超范围 → 空列表但 total 不变', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run?offset=99'), P('wf-1'))
    const body = await res.json()
    expect(body.data.instances).toHaveLength(0)
    expect(body.data.total).toBe(2)
  })

  it('limit=0 → 空列表（slice 语义，锁定源码行为）', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run?limit=0'), P('wf-1'))
    const body = await res.json()
    expect(body.data.instances).toHaveLength(0)
    expect(body.data.limit).toBe(0)
  })

  it('未知 status 值 → 忽略该过滤并 warn（白名单回落，非空列表）', async () => {
    // T1005（2026-12-13，reports/t1005-enum-hardening-20261213.md §1 + 
    // docs/PAGINATION-GUARD-DESIGN.md §7「列表过滤端点：白名单回落默认或忽略 + warn」）：
    // run GET 的 status 按 InstanceStatus 白名单收口，非法值不再当普通字符串过滤，
    // 而是忽略过滤条件并 warn → 返回全量样本。
    // 本用例原写于 2026-12-11（早于 T1005），当时语义是「未知值过滤 → 空列表」，
    // 已被上述白名单收口取代。合法但不匹配的 status（如 failed）仍返回空列表，
    // 见同文件「status=failed 过滤 → 空列表」用例与
    // src/app/api/workflow/[id]/run/route.coverage.test.ts 的
    // 「returns an empty list when the status matches nothing」。
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const res: any = await GET(mkGet('http://localhost/api/workflow/wf-1/run?status=weird'), P('wf-1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.instances).toHaveLength(2)
    expect(body.data.total).toBe(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('空 id → workspace 树 400；project 树仍返回样本列表（锁定树差异）', async () => {
    const res: any = await GET(mkGet('http://localhost/api/workflow//run'), P(''))
    if (hasWsGuard) {
      expect(res.status).toBe(400)
    } else {
      expect(res.status).toBe(200)
      expect((await res.json()).data.instances).toHaveLength(2)
    }
  })

  it('GET 不触碰引擎（纯样本逻辑）', async () => {
    await GET(mkGet('http://localhost/api/workflow/wf-1/run'), P('wf-1'))
    expect(engine.registerWorkflow).not.toHaveBeenCalled()
    expect(engine.createInstance).not.toHaveBeenCalled()
    expect(engine.executeInstance).not.toHaveBeenCalled()
  })
})
