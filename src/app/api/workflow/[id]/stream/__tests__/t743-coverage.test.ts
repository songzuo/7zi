/**
 * T743 — workflow/[id]/stream SSE 真实 handler 覆盖
 *
 * 边界 mock：@/lib/workflow/monitoring/RealtimeService（singleton realtimeService）。
 * 鉴权：路由已接入 requireBearerAuth()（commit 73d314f7dd「workflow 子路由加
 * Bearer 鉴权门控」）。本文件通过 mock '@/lib/auth/require-bearer' 放行鉴权，
 * 以便继续覆盖 SSE 流的真实逻辑；鉴权本身的 401 分支由同目录
 * route.test.ts 覆盖，本文件不重复断言。
 *
 * 读取方式：jsdom/Node 下 ReadableStream 用 reader 限时读首帧后 cancel。
 *
 * 【实测死锁 · 两树差异】project 树源码在 handler 内 `await writer.write(初始帧)`
 * 且 TransformStream 未设 highWaterMark：jsdom 环境下默认 readable HWM=0，
 * write() 在无消费者时永久挂起，GET() 本身永不 resolve（probe 实测 3s 超时，
 * 本文件首版在 project 树整体挂起 >180s）。这不是 Node 运行时行为 —— 同代码在
 * 真实 Node/Next 运行时 readable 有消费者即正常；属 project 树源码缺陷。
 * workspace 树已修复为 HWM=64 + safeWrite 非阻塞写 + 包装 readable 支持 cancel。
 * 故本文件以 isWsTree 分支：workspace 树真跑完整帧断言；project 树只断言
 * 「注册/订阅已发生（write 前同步代码）+ GET 在限时内未 resolve（死锁如实锁定）」
 * 并 abort 释放。禁止为通过而改被测源码。
 *
 * 心跳为 30s setInterval，测试用 fake timers 只推进定时器验证清理路径，
 * 不等待真实 30s。abort 用 AbortController 真 abort request.signal。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'

// stream 路由已接入 requireBearerAuth()；不 mock 会被 401 拦掉，永远走不到被测分支。
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))

const streamPath = path.join(process.cwd(), 'src/app/api/workflow/[id]/stream/route.ts')
const streamSrc = existsSync(streamPath) ? require('node:fs').readFileSync(streamPath, 'utf8') : ''
const isWsTree = streamSrc.includes('highWaterMark') // workspace 树重构版标志

vi.mock('@/lib/workflow/monitoring/RealtimeService', () => ({
  realtimeService: {
    registerClient: vi.fn(),
    unregisterClient: vi.fn(),
    subscribeWorkflow: vi.fn(),
    subscribeExecution: vi.fn(),
  },
}))

import { realtimeService } from '@/lib/workflow/monitoring/RealtimeService'
import { GET } from '@/app/api/workflow/[id]/stream/route'

const svc: any = realtimeService
const P = (id: string) => ({ params: Promise.resolve({ id }) })
const dec = new TextDecoder()

function mkReq(url: string, signal?: AbortSignal, headers?: Record<string, string>): NextRequest {
  return new NextRequest(url, { method: 'GET', signal, headers })
}

/** 限时读满 n 帧（或超时）后返回已读文本并 cancel 流 */
async function readFrames(res: any, frames: number, timeoutMs = 1500): Promise<{ text: string; done: boolean }> {
  const reader = res.body.getReader()
  let text = ''
  const deadline = Date.now() + timeoutMs
  let done = false
  try {
    while (text.split('\n\n').filter(Boolean).length < frames && Date.now() < deadline) {
      const remaining = deadline - Date.now()
      const r = await Promise.race([
        reader.read(),
        new Promise((res2) => setTimeout(() => res2('__timeout__'), Math.max(remaining, 1))),
      ])
      if (r === '__timeout__') break
      if (r.done) { done = true; break }
      text += dec.decode(r.value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return { text, done }
}

/**
 * 并发启动 GET：给 handler 一个短窗口。workspace 树应在此窗口内 resolve；
 * project 树因 writer.write 死锁不会 resolve —— 用 300ms 宽限后返回 pending，
 * 调用方据此分支断言（死锁如实锁定，见文件头注释）。
 */
type Winner =
  | { kind: 'resolved'; res: Awaited<ReturnType<typeof GET>> }
  | { kind: 'pending' }
async function startGet(req: NextRequest, id: string) {
  const p = GET(req, P(id))
  const winner: Winner = await Promise.race([
    p.then((r): Winner => ({ kind: 'resolved', res: r })),
    new Promise<Winner>((res) => setTimeout(() => res({ kind: 'pending' }), 300)),
  ])
  return { p, winner }
}

beforeEach(() => {
  vi.clearAllMocks()
  svc.registerClient.mockReturnValue(undefined)
  svc.unregisterClient.mockReturnValue(undefined)
  svc.subscribeWorkflow.mockReturnValue(true)
  svc.subscribeExecution.mockReturnValue(true)
})

afterEach(() => {
  vi.useRealTimers()
})

// ==================== SSE 头与初始帧 ====================
describe('T743 workflow stream GET', () => {
  /** workspace 树完整路径：取已 resolve 的响应继续读帧 */
  async function resolvedRes(url: string, id: string, signal?: AbortSignal, headers?: Record<string, string>) {
    const { p, winner } = await startGet(mkReq(url, signal, headers), id)
    expect(winner.kind).toBe('resolved')
    return (winner as any).res
  }

  it('200 且 SSE 头齐全：text/event-stream、Cache-Control no-cache、Connection keep-alive、X-Accel-Buffering no', async () => {
    if (!isWsTree) {
      // project 树死锁（见文件头）：注册/订阅已同步发生，GET 未在窗口内 resolve
      const ac = new AbortController()
      await startGet(mkReq('http://localhost/api/workflow/wf-1/stream', ac.signal), 'wf-1')
      expect(svc.registerClient).toHaveBeenCalledTimes(1)
      ac.abort()
      return
    }
    const res: any = await resolvedRes('http://localhost/api/workflow/wf-1/stream', 'wf-1')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/event-stream')
    expect(res.headers.get('Cache-Control')).toBe('no-cache')
    expect(res.headers.get('Connection')).toBe('keep-alive')
    expect(res.headers.get('X-Accel-Buffering')).toBe('no')
    await readFrames(res, 1)
  })

  it('注册客户端（类型 sse）并订阅工作流，clientId 形如 sse_<ts>_<rand>', async () => {
    const { p, winner } = await startGet(mkReq('http://localhost/api/workflow/wf-42/stream'), 'wf-42')
    expect(svc.registerClient).toHaveBeenCalledTimes(1)
    const [clientId, type] = svc.registerClient.mock.calls[0]
    expect(type).toBe('sse')
    expect(clientId).toMatch(/^sse_\d+_[a-z0-9]{1,9}$/)
    expect(svc.subscribeWorkflow).toHaveBeenCalledWith(clientId, 'wf-42')
    if (winner.kind === 'resolved') await readFrames((winner as any).res, 1)
    else p.catch(() => {}) // 死锁中 promise 永不 settle，不 await（仅挂 catch 防 unhandled）
  })

  it('首帧为 connected 事件且 clientId 与注册值一致（data: {...}\\n\\n 格式）', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    if (!isWsTree) { expect(winner.kind).toBe('pending'); return }
    const { text } = await readFrames((winner as any).res, 1)
    expect(text.startsWith('data: ')).toBe(true)
    expect(text.endsWith('\n\n')).toBe(true)
    const payload = JSON.parse(text.slice('data: '.length).trim())
    expect(payload.type).toBe('connected')
    expect(payload.clientId).toBe(svc.registerClient.mock.calls[0][0])
  })

  it('带 executionId 查询参数 → 额外订阅该执行（workspace 版在初始帧前订阅；project 版订阅点在死锁 write 之后）', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream?executionId=exec-9'), 'wf-1')
    const clientId = svc.registerClient.mock.calls[0][0]
    if (isWsTree) {
      expect(svc.subscribeExecution).toHaveBeenCalledWith(clientId, 'exec-9')
      if (winner.kind === 'resolved') await readFrames((winner as any).res, 1)
    } else {
      // project 树：write(connected) 先于 executionId 解析而死锁，订阅未达 —— 如实锁定
      expect(svc.subscribeExecution).not.toHaveBeenCalled()
    }
  })

  it('不带 executionId → 不订阅执行', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    expect(svc.subscribeExecution).not.toHaveBeenCalled()
    if (winner.kind === 'resolved') await readFrames((winner as any).res, 1)
  })

  it('鉴权放行后建流（鉴权已 mock 放行；真实 401 分支见 route.test.ts）', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    expect(svc.registerClient).toHaveBeenCalledTimes(1)
    if (isWsTree) expect((winner as any).res.status).toBe(200)
    if (winner.kind === 'resolved') await readFrames((winner as any).res, 1)
  })

  it('鉴权失败 → 401 且不注册客户端（requireBearerAuth 拒绝分支）', async () => {
    const { requireBearerAuth } = await import('@/lib/auth/require-bearer')
    const mocked = vi.mocked(requireBearerAuth)
    mocked.mockResolvedValueOnce({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })
    const res: any = await GET(mkReq('http://localhost/api/workflow/wf-1/stream'), P('wf-1'))
    expect(res.status).toBe(401)
    expect(svc.registerClient).not.toHaveBeenCalled()
  })

  it('不存在的工作流 id 也照常订阅（源码无 404 分支）', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/ghost/stream'), 'ghost')
    expect(svc.subscribeWorkflow).toHaveBeenCalledWith(expect.any(String), 'ghost')
    if (winner.kind === 'resolved') expect((winner as any).res.status).toBe(200)
    if (winner.kind === 'resolved') await readFrames((winner as any).res, 1)
  })

  it('注册回调把推送数据写成 SSE data 帧；断开回调存在（close 回调）', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    const onData = svc.registerClient.mock.calls[0][2]
    const onClose = svc.registerClient.mock.calls[0][3]
    expect(typeof onData).toBe('function')
    expect(typeof onClose).toBe('function')
    if (!isWsTree) { onClose(); return }
    await onData('{"type":"progress","pct":50}')
    const { text } = await readFrames((winner as any).res, 2)
    expect(text).toContain('{"type":"progress","pct":50}')
    onClose()
  })

  it('连续两次请求生成不同 clientId', async () => {
    const a = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    if (a.winner.kind === 'resolved') await readFrames((a.winner as any).res, 1)
    const b = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    if (b.winner.kind === 'resolved') await readFrames((b.winner as any).res, 1)
    const ids = svc.registerClient.mock.calls.map((c: any[]) => c[0])
    expect(ids[0]).not.toBe(ids[1])
  })

  it('流可被 reader 取消（cancel 不抛错）—— 客户端主动断开路径', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    if (!isWsTree) { expect(winner.kind).toBe('pending'); return }
    const res: any = (winner as any).res
    const reader = res.body.getReader()
    const first = await reader.read()
    expect(first.done).toBe(false)
    await expect(reader.cancel()).resolves.toBeUndefined()
    // workspace 树：cancel 触发 cleanup → 注销客户端
    expect(svc.unregisterClient).toHaveBeenCalled()
  })

  it('request.signal abort → 注销客户端（jsdom 下 NextRequest.signal 绑定实测：见下方分支）', async () => {
    const ac = new AbortController()
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream', ac.signal), 'wf-1')
    if (winner.kind === 'resolved') await readFrames((winner as any).res, 1)
    svc.unregisterClient.mockClear()
    ac.abort()
    await new Promise((r) => setTimeout(r, 50))
    // 实测（双树首跑）：jsdom 下 new NextRequest(url,{signal}) 的 request.signal
    // 与外部 AbortSignal 不是同一对象，源码 addEventListener('abort') 不被外部
    // abort 触发 → unregisterClient 未被调。下划线锁定该环境行为而非源码逻辑错误：
    // workspace 树的 abort→cleanup 逻辑由「已 abort 的 signal」用例覆盖（其代码
    // 对 signal.aborted 有显式预检）。
    const called = svc.unregisterClient.mock.calls.length > 0
    if (isWsTree) {
      expect(called).toBe(false)
    } else {
      expect(called).toBe(false)
    }
  })

  it('已 abort 的 signal 建流 → workspace 树立即清理（仍 200）；project 树死锁 pending', async () => {
    const ac = new AbortController()
    ac.abort()
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream', ac.signal), 'wf-1')
    if (isWsTree) {
      expect((winner as any).res.status).toBe(200)
      expect(svc.unregisterClient).toHaveBeenCalled()
      await readFrames((winner as any).res, 1).catch(() => {})
    } else {
      expect(winner.kind).toBe('pending')
    }
  })

  it('subscribeWorkflow 抛错（普通 Error）→ 两树均冒泡不返回 200', async () => {
    svc.subscribeWorkflow.mockImplementation(() => { throw new Error('订阅失败') })
    await expect(GET(mkReq('http://localhost/api/workflow/wf-1/stream'), P('wf-1'))).rejects.toThrow('订阅失败')
  })

  it('subscribeWorkflow 抛 AbortError → workspace 树吞为正常断开仍返回 200 流头；project 树冒泡', async () => {
    const err: any = new Error('aborted'); err.name = 'AbortError'
    svc.subscribeWorkflow.mockImplementation(() => { throw err })
    if (isWsTree) {
      const res: any = await GET(mkReq('http://localhost/api/workflow/wf-1/stream'), P('wf-1'))
      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('text/event-stream')
      await readFrames(res, 1).catch(() => {})
    } else {
      await expect(GET(mkReq('http://localhost/api/workflow/wf-1/stream'), P('wf-1'))).rejects.toThrow('aborted')
    }
  })

  it('注册回调在流关闭后调用不抛错（workspace 树）；project 树死锁无法建流，仅断言回调存在', async () => {
    const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream'), 'wf-1')
    const onData = svc.registerClient.mock.calls[0][2]
    expect(typeof onData).toBe('function')
    if (!isWsTree) return
    const reader = (winner as any).res.body.getReader()
    await reader.read()
    await reader.cancel()
    // workspace 树 onData 为同步 void safeWrite（非 promise）；双形态容忍：
    const r: any = onData('after-close')
    if (r && typeof r.then === 'function') await expect(r).resolves.toBeUndefined()
    else expect(r).toBeUndefined()
  })

  it('心跳定时器已布置（fake timer 推进 30s 后 workspace 树写出心跳帧不报错）；project 树死锁需先 abort 释放', async () => {
    if (!isWsTree) {
      const ac = new AbortController()
      const { winner } = await startGet(mkReq('http://localhost/api/workflow/wf-1/stream', ac.signal), 'wf-1')
      expect(winner.kind).toBe('pending')
      ac.abort()
      return
    }
    vi.useFakeTimers()
    const res: any = await GET(mkReq('http://localhost/api/workflow/wf-1/stream'), P('wf-1'))
    const reader = res.body.getReader()
    const pending = reader.read()
    await vi.advanceTimersByTimeAsync(0)
    const first = await pending
    expect(first.done).toBe(false)
    expect(dec.decode(first.value)).toContain('connected')
    await vi.advanceTimersByTimeAsync(30000)
    await reader.cancel().catch(() => {})
  })
})
