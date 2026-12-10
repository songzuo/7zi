/**
 * T657 新增覆盖：SSE utils 边界 + SSEStreamManager 客户端生命周期/心跳/清理
 * 只 mock 外部边界：ReadableStreamDefaultController（enqueue/close sink）。
 * 被测逻辑（格式化/解析/广播计数/历史/清理）全部真实引用生产实现。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  formatSSEEvent,
  parseSSEMessage,
  isValidSSEConnection,
  getClientIP,
} from '@/lib/sse/utils'
import { SSEStreamManager } from '@/lib/sse/stream'

function makeController(overrides: Record<string, unknown> = {}) {
  return {
    enqueue: vi.fn(),
    close: vi.fn(),
    ...overrides,
  } as unknown as ReadableStreamDefaultController
}

function reqWith(headers: Record<string, string>): Request {
  return new Request('http://localhost/api/stream', { headers })
}

describe('T657 SSE utils 边界', () => {
  it('formatSSEEvent：无 eventType/eventId 时只有 data 行', () => {
    const ev = formatSSEEvent({ a: 1 })
    expect(ev).toBe('data: {"a":1}\n\n')
  })

  it('formatSSEEvent：null 与字符串 data 走 JSON.stringify', () => {
    expect(formatSSEEvent(null)).toBe('data: null\n\n')
    expect(formatSSEEvent('hi')).toBe('data: "hi"\n\n')
  })

  it('formatSSEEvent：只有 eventId 时不输出 event 行', () => {
    const ev = formatSSEEvent({ x: 2 }, undefined, '42')
    expect(ev).toContain('id: 42\n')
    expect(ev).not.toContain('event:')
  })

  it('parseSSEMessage：非 JSON data 回落为原始字符串', () => {
    const parsed = parseSSEMessage('event: tick\ndata: plain-text\n\n')
    expect(parsed?.event).toBe('tick')
    expect(parsed?.data).toBe('plain-text')
  })

  it('parseSSEMessage：无 data 行返回 null', () => {
    expect(parseSSEMessage('event: ping\nid: 7\n\n')).toBeNull()
    expect(parseSSEMessage('')).toBeNull()
  })

  it('parseSSEMessage：未知字段被忽略，仅保留 event/id/data', () => {
    const parsed = parseSSEMessage(': comment\nretry: 1000\ndata: {"ok":true}\n\n')
    expect(parsed).toEqual({ data: { ok: true } })
  })

  it('isValidSSEConnection：无 Accept 头为 false，复合 Accept 包含 text/event-stream 为 true', () => {
    expect(isValidSSEConnection(reqWith({}))).toBe(false)
    expect(
      isValidSSEConnection(reqWith({ Accept: 'text/html, text/event-stream;q=0.9' }))
    ).toBe(true)
  })

  it('getClientIP：无转发头返回 null，仅 x-real-ip 时返回之', () => {
    expect(getClientIP(reqWith({}))).toBeNull()
    expect(getClientIP(reqWith({ 'X-Real-IP': '203.0.113.9' }))).toBe('203.0.113.9')
  })

  it('getClientIP：x-forwarded-for 空白首段 trim 后取值', () => {
    expect(getClientIP(reqWith({ 'X-Forwarded-For': ' 198.51.100.2 , 10.0.0.1' }))).toBe(
      '198.51.100.2'
    )
  })
})

describe('T657 SSEStreamManager 生命周期', () => {
  let manager: SSEStreamManager

  beforeEach(() => {
    manager = new SSEStreamManager()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sendToClient：不存在的 client 返回 false 不抛错；getClient 返回 undefined', () => {
    expect(manager.sendToClient('ghost', { a: 1 })).toBe(false)
    expect(manager.getClient('ghost')).toBeUndefined()
    expect(manager.getEventHistory('ghost')).toEqual([])
  })

  it('sendToClient：controller.enqueue 抛错时移除该 client 并返回 false', () => {
    const bad = makeController({
      enqueue: vi.fn(() => {
        throw new Error('stream closed')
      }),
    })
    manager.addClient('bad-1', bad)
    expect(manager.sendToClient('bad-1', { a: 1 })).toBe(false)
    expect(manager.getClientCount()).toBe(0)
  })

  it('broadcast：坏客户端被剔除，好客户端仍收到且计数正确', () => {
    const good = makeController()
    const bad = makeController({
      enqueue: vi.fn(() => {
        throw new Error('gone')
      }),
    })
    manager.addClient('good', good)
    manager.addClient('bad', bad)

    expect(manager.broadcast({ v: 1 }, 'evt', '9')).toBe(1)
    expect(good.enqueue).toHaveBeenCalledTimes(1)
    expect(manager.getClientCount()).toBe(1)
    expect(manager.getClient('bad')).toBeUndefined()
  })

  it('sendKeepAlive：单播与广播都写入 ": keep-alive" 文本，缺失 client 不抛错', () => {
    const c1 = makeController()
    const c2 = makeController()
    manager.addClient('c1', c1)
    manager.addClient('c2', c2)

    manager.sendKeepAlive('c1')
    manager.sendKeepAlive('missing')
    manager.sendKeepAlive()

    const dec = new TextDecoder()
    expect(String(dec.decode((c1.enqueue as ReturnType<typeof vi.fn>).mock.calls[0][0]))).toContain(
      ': keep-alive'
    )
    expect(c2.enqueue).toHaveBeenCalledTimes(1)
  })

  it('removeClient：controller.close 抛错也不影响移除；重复移除不抛错', () => {
    const c = makeController({
      close: vi.fn(() => {
        throw new Error('already closed')
      }),
    })
    manager.addClient('x', c)
    expect(() => manager.removeClient('x')).not.toThrow()
    expect(() => manager.removeClient('x')).not.toThrow()
    expect(manager.getClientCount()).toBe(0)
  })

  it('cleanup：只剔除连接超过 5 分钟的 stale client，新 client 保留', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'))
    try {
      manager.addClient('old', makeController())
      vi.setSystemTime(new Date('2026-12-09T00:06:00Z'))
      manager.addClient('fresh', makeController())

      manager.cleanup()

      expect(manager.getClient('old')).toBeUndefined()
      expect(manager.getClient('fresh')).toBeDefined()
      expect(manager.getClientCount()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('clearEventHistory 清空历史；getAllClients 返回全部 client 副本数组', () => {
    manager.addClient('h1', makeController())
    manager.sendToClient('h1', { n: 1 })
    expect(manager.getEventHistory('h1')).toHaveLength(1)

    manager.clearEventHistory('h1')
    expect(manager.getEventHistory('h1')).toEqual([])
    expect(manager.getAllClients().map(c => c.id)).toEqual(['h1'])
  })
})
