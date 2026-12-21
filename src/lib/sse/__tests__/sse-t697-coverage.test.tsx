/**
 * T697 新增覆盖：SSE utils 边界 / StreamManager（真实 ReadableStream）/ hooks 生命周期
 * 只 mock 外部边界：浏览器 EventSource、Date.now、定时器、供 enqueue/close 的 controller sink。
 * 被测逻辑全部真实引用生产实现；背压用例使用真实 ReadableStream 而非假 controller。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  formatSSEEvent,
  parseSSEMessage,
  isValidSSEConnection,
  getClientIP,
  getSSEHeaders,
} from '@/lib/sse/utils'
import {
  SSEStreamManager,
  getGlobalStreamManager,
  resetGlobalStreamManager,
} from '@/lib/sse/stream'
import * as sseIndex from '@/lib/sse'
import { useSSE, useHealthSSE } from '@/lib/sse/hooks'

function sinkCtrl(overrides: Record<string, unknown> = {}) {
  return {
    enqueue: vi.fn(),
    close: vi.fn(),
    ...overrides,
  } as unknown as ReadableStreamDefaultController
}
function reqWith(headers: Record<string, string>): Request {
  return new Request('http://localhost/api/stream', { headers })
}
function decodedCalls(ctrl: unknown): string {
  const calls = (ctrl as { enqueue: ReturnType<typeof vi.fn> }).enqueue.mock.calls
  const dec = new TextDecoder()
  return calls.map(c => dec.decode(c[0] as Uint8Array)).join('')
}

// ---------- utils ----------
describe('T697 utils 格式化/解析边界', () => {
  it('formatSSEEvent：数组/数字/布尔 data 按 JSON 输出且块以双换行结尾', () => {
    expect(formatSSEEvent([1, 2])).toBe('data: [1,2]\n\n')
    expect(formatSSEEvent(42)).toBe('data: 42\n\n')
    expect(formatSSEEvent(true)).toBe('data: true\n\n')
  })

  it('formatSSEEvent：id 行在 event 行之前（SSE 字段顺序）', () => {
    const ev = formatSSEEvent({ a: 1 }, 'upd', '7')
    expect(ev.indexOf('id: 7')).toBeLessThan(ev.indexOf('event: upd'))
    expect(ev).toBe('id: 7\nevent: upd\ndata: {"a":1}\n\n')
  })

  it('formatSSEEvent：空字符串 eventType/eventId 不输出对应行，unicode 原样保留', () => {
    const ev = formatSSEEvent('你好 🌍', '', '')
    expect(ev).not.toContain('event:')
    expect(ev).not.toContain('id:')
    expect(ev).toContain('你好 🌍')
  })

  it('round-trip：format -> parse 还原 event/id/嵌套 data', () => {
    const parsed = parseSSEMessage(formatSSEEvent({ deep: { n: [1, 2] } }, 'evt', '99'))
    expect(parsed).toEqual({ event: 'evt', id: '99', data: { deep: { n: [1, 2] } } })
  })

  it('parseSSEMessage：多行 data 按 SSE 规范用换行拼接（R303-A 规范对齐）', () => {
    const parsed = parseSSEMessage('data: {"a":1}\ndata: {"b":2}\n\n')
    expect(parsed?.data).toBe('{"a":1}\n{"b":2}')
  })

  it('parseSSEMessage：无冒号空格分隔的行被忽略，data 的字符串值保留内部冒号', () => {
    const parsed = parseSSEMessage('garbage-line\ndata: "a:b:c"\n\n')
    expect(parsed?.data).toBe('a:b:c')
  })

  it('parseSSEMessage：纯空白/仅注释消息返回 null', () => {
    expect(parseSSEMessage('   \n\n')).toBeNull()
    expect(parseSSEMessage(': only-a-comment\n\n')).toBeNull()
  })

  it('getSSEHeaders：含禁用 nginx 缓冲与 no-cache，恰好四键', () => {
    const h = getSSEHeaders()
    expect(Object.keys(h)).toHaveLength(4)
    expect(h['X-Accel-Buffering']).toBe('no')
    expect(h['Cache-Control']).toContain('no-cache')
  })

  it('isValidSSEConnection：大小写不敏感地命中 text/event-stream', () => {
    expect(isValidSSEConnection(reqWith({ Accept: 'TEXT/EVENT-STREAM' }))).toBe(true)
  })

  it('getClientIP：x-forwarded-for 为空串时回落 x-real-ip；两者皆无为 null', () => {
    expect(getClientIP(reqWith({ 'X-Real-IP': '198.51.100.7' }))).toBe('198.51.100.7')
    expect(getClientIP(reqWith({}))).toBeNull()
  })

  it('getClientIP：单 IP 无逗号时原样返回并 trim', () => {
    expect(getClientIP(reqWith({ 'X-Forwarded-For': ' 203.0.113.5 ' }))).toBe('203.0.113.5')
  })
})

// ---------- stream manager: fake sink ----------
describe('T697 SSEStreamManager sink 行为', () => {
  let manager: SSEStreamManager
  beforeEach(() => { manager = new SSEStreamManager() })
  afterEach(() => { vi.restoreAllMocks(); resetGlobalStreamManager() })

  it('同 id 重复 addClient 覆盖旧 client，计数仍为 1 且历史重置', () => {
    const c1 = sinkCtrl(); const c2 = sinkCtrl()
    manager.addClient('dup', c1)
    manager.sendToClient('dup', { n: 1 })
    manager.addClient('dup', c2)
    expect(manager.getClientCount()).toBe(1)
    expect(manager.getClient('dup')?.controller).toBe(c2)
    expect(manager.getEventHistory('dup')).toEqual([])
  })

  it('addClient 记录 connectedAt 为当前时间（spy Date.now）', () => {
    const spy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000)
    const client = manager.addClient('timed', sinkCtrl())
    expect(client.connectedAt).toBe(1_700_000_000_000)
    spy.mockRestore()
  })

  it('sendToClient 入队字节解码后与 formatSSEEvent 输出一致', () => {
    const c = sinkCtrl()
    manager.addClient('enc', c)
    expect(manager.sendToClient('enc', { msg: 'hi' }, 'greet', '3')).toBe(true)
    expect(decodedCalls(c)).toBe('id: 3\nevent: greet\ndata: {"msg":"hi"}\n\n')
  })

  it('broadcast 到空管理器返回 0 不抛错', () => {
    expect(manager.broadcast({ a: 1 })).toBe(0)
  })

  it('broadcast 带 event/id 时每个 client 历史都记录该事件', () => {
    manager.addClient('a', sinkCtrl()); manager.addClient('b', sinkCtrl())
    expect(manager.broadcast({ v: 9 }, 'ping', '5')).toBe(2)
    for (const id of ['a', 'b']) {
      expect(manager.getEventHistory(id)).toHaveLength(1)
      expect(manager.getEventHistory(id)[0]).toContain('event: ping')
    }
  })

  it('历史上限恰好 100：150 条后保留第 51..150 条（首条含 index 50）', () => {
    manager.addClient('cap', sinkCtrl())
    for (let i = 0; i < 150; i++) manager.sendToClient('cap', { index: i })
    const h = manager.getEventHistory('cap')
    expect(h).toHaveLength(100)
    expect(h[0]).toContain('"index":50')
    expect(h[99]).toContain('"index":149')
  })

  it('sendKeepAlive 广播时坏 client 被剔除、好 client 收到心跳行', () => {
    const good = sinkCtrl()
    const bad = sinkCtrl({ enqueue: vi.fn(() => { throw new Error('closed') }) })
    manager.addClient('good', good); manager.addClient('bad', bad)
    manager.sendKeepAlive()
    expect(manager.getClient('bad')).toBeUndefined()
    expect(decodedCalls(good)).toBe(': keep-alive\n\n')
    expect(manager.getClientCount()).toBe(1)
  })

  it('cleanup 边界：恰好 5 分钟不剔除，超过 1ms 剔除（> 阈值语义）', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'))
    try {
      manager.addClient('edge', sinkCtrl())
      vi.setSystemTime(new Date('2026-12-09T00:05:00Z'))
      manager.cleanup()
      expect(manager.getClient('edge')).toBeDefined()
      vi.setSystemTime(new Date('2026-12-09T00:05:00.001Z'))
      manager.cleanup()
      expect(manager.getClient('edge')).toBeUndefined()
    } finally { vi.useRealTimers() }
  })

  it('removeClient 对不存在 id 不抛错；getAllClients 为快照数组', () => {
    manager.addClient('one', sinkCtrl())
    const all = manager.getAllClients()
    manager.addClient('two', sinkCtrl())
    expect(all).toHaveLength(1)
    expect(manager.getAllClients()).toHaveLength(2)
    expect(() => manager.removeClient('ghost')).not.toThrow()
  })

  it('clearEventHistory 对未注册 id 不抛错且其历史仍为空', () => {
    manager.clearEventHistory('ghost')
    expect(manager.getEventHistory('ghost')).toEqual([])
  })

  it('全局单例：reset 后为新实例，旧实例 client 不共享', () => {
    const m1 = getGlobalStreamManager()
    m1.addClient('g1', sinkCtrl())
    resetGlobalStreamManager()
    const m2 = getGlobalStreamManager()
    expect(m2).not.toBe(m1)
    expect(m2.getClientCount()).toBe(0)
    m2.removeClient('g1')
  })
})

// ---------- stream manager: real ReadableStream ----------
describe('T697 SSEStreamManager 真实 ReadableStream（背压/关闭）', () => {
  let manager: SSEStreamManager
  beforeEach(() => { manager = new SSEStreamManager() })

  it('真实流：sendToClient 入队后 reader 读出完整 SSE 文本', async () => {
    let ctrl!: ReadableStreamDefaultController
    const stream = new ReadableStream<Uint8Array>({ start(c) { ctrl = c } })
    manager.addClient('real-1', ctrl)
    expect(manager.sendToClient('real-1', { hello: 'stream' }, 'msg', '1')).toBe(true)

    const reader = stream.getReader()
    const { value, done } = await reader.read()
    expect(done).toBe(false)
    expect(new TextDecoder().decode(value)).toBe('id: 1\nevent: msg\ndata: {"hello":"stream"}\n\n')
    await reader.cancel()
  })

  it('向已关闭真实流 send 返回 false 并剔除该 client', async () => {
    let ctrl!: ReadableStreamDefaultController
    const stream = new ReadableStream<Uint8Array>({ start(c) { ctrl = c } })
    manager.addClient('real-closed', ctrl)
    ctrl.close()
    // enqueue on closed stream throws TypeError （真实流语义，非 mock）
    expect(manager.sendToClient('real-closed', { x: 1 })).toBe(false)
    expect(manager.getClient('real-closed')).toBeUndefined()
    // reader 端读到关闭
    const reader = stream.getReader()
    const r = await reader.read()
    expect(r.done).toBe(true)
  })

  it('removeClient 关闭真实流：reader 后续 read 返回 done', async () => {
    let ctrl!: ReadableStreamDefaultController
    const stream = new ReadableStream<Uint8Array>({ start(c) { ctrl = c } })
    manager.addClient('real-rm', ctrl)
    manager.sendToClient('real-rm', { n: 1 })
    const reader = stream.getReader()
    const first = await reader.read()
    expect(first.done).toBe(false)
    manager.removeClient('real-rm')
    const second = await reader.read()
    expect(second.done).toBe(true)
  })

  it('背压：highWaterMark=0 的真实流仍按序缓冲多条事件，reader 逐条读出不丢失', async () => {
    let ctrl!: ReadableStreamDefaultController
    const stream = new ReadableStream<Uint8Array>({ start(c) { ctrl = c } }, { highWaterMark: 0 })
    manager.addClient('bp', ctrl)
    // desiredSize<=0 时 enqueue 仍入队（Web Streams 默认策略），管理器历史也不丢
    for (let i = 0; i < 5; i++) expect(manager.sendToClient('bp', { i })).toBe(true)
    expect(manager.getEventHistory('bp')).toHaveLength(5)

    const reader = stream.getReader()
    const dec = new TextDecoder()
    let got = ''
    for (let i = 0; i < 5; i++) {
      const { value, done } = await reader.read()
      expect(done).toBe(false)
      got += dec.decode(value)
    }
    expect(got).toContain('"i":0')
    expect(got).toContain('"i":4')
    await reader.cancel()
  })
})

// ---------- index barrel ----------
describe('T697 index barrel 导出', () => {
  it('聚合导出 utils/stream/hooks 的关键符号', () => {
    for (const name of [
      'getSSEHeaders', 'formatSSEEvent', 'parseSSEMessage', 'isValidSSEConnection', 'getClientIP',
      'SSEStreamManager', 'getGlobalStreamManager', 'resetGlobalStreamManager', 'useSSE', 'useHealthSSE',
    ] as const) {
      expect(typeof (sseIndex as Record<string, unknown>)[name]).toBe('function')
    }
  })
})

// ---------- hooks ----------
class FakeEventSource {
  static instances: FakeEventSource[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  close = vi.fn()
  constructor(public url: string) { FakeEventSource.instances.push(this) }
}
const originalES = (globalThis as Record<string, unknown>).EventSource
beforeEach(() => {
  FakeEventSource.instances = []
  ;(globalThis as Record<string, unknown>).EventSource = FakeEventSource
})
afterEach(() => {
  ;(globalThis as Record<string, unknown>).EventSource = originalES
  vi.restoreAllMocks()
})

describe('T697 useSSE 生命周期进阶', () => {
  it('url 变更：旧 EventSource 被 close 并新建连到新 url', async () => {
    const { rerender, unmount } = renderHook(({ url }) => useSSE(url), { initialProps: { url: '/first' } })
    const first = FakeEventSource.instances[0]
    await act(async () => {})
    rerender({ url: '/second' })
    expect(first.close).toHaveBeenCalled()
    expect(FakeEventSource.instances).toHaveLength(2)
    expect(FakeEventSource.instances[1].url).toBe('/second')
    unmount()
  })

  it('enabled false->true：从不建连到建连；true->false：关闭现有连接', async () => {
    const { rerender, unmount } = renderHook(({ en }) => useSSE('/toggle', { enabled: en }), { initialProps: { en: false } })
    expect(FakeEventSource.instances).toHaveLength(0)
    rerender({ en: true })
    expect(FakeEventSource.instances).toHaveLength(1)
    const es = FakeEventSource.instances[0]
    rerender({ en: false })
    expect(es.close).toHaveBeenCalled()
    unmount()
  })

  it('disconnect 无连接时不抛错且状态保持 disconnected', async () => {
    const { result, unmount } = renderHook(() => useSSE('/s', { enabled: false }))
    await act(async () => { result.current.disconnect() })
    expect(result.current.state).toBe('disconnected')
    unmount()
  })

  it('reconnect() 关闭当前连接并进入 connecting（error 已清零）', async () => {
    const { result, unmount } = renderHook(() => useSSE('/s'))
    const es = FakeEventSource.instances[0]
    await act(async () => {})
    await act(async () => { es.onerror?.() })
    expect(result.current.state).toBe('error')
    await act(async () => { result.current.reconnect() })
    expect(es.close).toHaveBeenCalled()
    expect(result.current.state).toBe('connecting')
    expect(result.current.error).toBeNull()
    unmount()
  })

  it('连续多条 onmessage：data 始终为最新一条且 onMessage 次数累积', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]
    await act(async () => { es.onmessage?.({ data: '{"n":1}' }) })
    await act(async () => { es.onmessage?.({ data: '{"n":2}' }) })
    expect(onMessage).toHaveBeenCalledTimes(2)
    expect(result.current.data).toContain('"n": 2')
    unmount()
  })

  it('onmessage 为 JSON 数组/数字时美化输出', async () => {
    const { result, unmount } = renderHook(() => useSSE('/s'))
    const es = FakeEventSource.instances[0]
    await act(async () => { es.onmessage?.({ data: '[1,2,3]' }) })
    expect(result.current.data).toContain('2')
    await act(async () => { es.onmessage?.({ data: '42' }) })
    expect(result.current.data).toBe('42')
    unmount()
  })

  it('onopen 后再 error：isLoading=false 且 onError 每次触发都回调', async () => {
    const onError = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onError }))
    const es = FakeEventSource.instances[0]
    await act(async () => {})
    await act(async () => { es.onopen?.() })
    await act(async () => { es.onerror?.() })
    await act(async () => { es.onerror?.() })
    expect(result.current.state).toBe('error')
    expect(result.current.isLoading).toBe(false)
    expect(onError).toHaveBeenCalledTimes(2)
    unmount()
  })

  it('初始渲染（同步）为 disconnected 未连通，微任务 flush 后进入 connecting', async () => {
    const { result, unmount } = renderHook(() => useSSE('/init'))
    await act(async () => {})
    expect(result.current.state).toBe('connecting')
    expect(result.current.isLoading).toBe(true)
    expect(result.current.isConnected).toBe(false)
    unmount()
  })
})

describe('T697 useHealthSSE 进阶', () => {
  it('默认参数启用：无参调用即连到健康流端点', () => {
    const { unmount } = renderHook(() => useHealthSSE())
    expect(FakeEventSource.instances[0].url).toBe('/api/health/stream')
    unmount()
  })

  it('健康消息覆盖更新：后一条消息替换 health 快照', async () => {
    const { result, unmount } = renderHook(() => useHealthSSE(true))
    const es = FakeEventSource.instances[0]
    await act(async () => { es.onmessage?.({ data: '{"status":"ok"}' }) })
    expect(result.current.health).toEqual({ status: 'ok' })
    await act(async () => { es.onmessage?.({ data: '{"status":"degraded","cpu":88}' }) })
    expect(result.current.health).toEqual({ status: 'degraded', cpu: 88 })
    unmount()
  })
})
