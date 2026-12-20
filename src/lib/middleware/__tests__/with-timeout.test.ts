/**
 * Request Timeout Middleware Tests
 *
 * ≥ 14 test cases covering: pass-through, 504 status, timeout header,
 * onTimeout hook, error propagation, timer cleanup, concurrency isolation,
 * custom timeoutMs, timeoutMs=0 → default, and header hygiene.
 *
 * Uses `vi.useFakeTimers()` to drive the timeout deterministically.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  withTimeout,
  DEFAULT_TIMEOUT_MS,
  TIMEOUT_HEADER,
  RequestTimeoutError,
  resolveTimeoutMs,
} from '../with-timeout'

type Handler = (req: NextRequest) => Promise<NextResponse>

function makeRequest(url = 'http://localhost/api/test'): NextRequest {
  return new NextRequest(url, { method: 'POST' })
}

/** A handler that never settles (until the timer fires). */
function makeHangingHandler(): Handler {
  return vi.fn<Handler>().mockImplementation(() => new Promise<NextResponse>(() => {}))
}

/** A handler that settles after `delayMs` (fake-timer driven). */
function makeDelayedHandler(delayMs: number, response?: NextResponse): Handler {
  return vi.fn<Handler>().mockImplementation(
    () =>
      new Promise<NextResponse>((resolve) => {
        setTimeout(() => resolve(response ?? NextResponse.json({ ok: true })), delayMs)
      })
  )
}

describe('withTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  // 1. 正常返回 → 原样透传（状态码 / body 一致）
  it('passes through the handler response unchanged', async () => {
    const handler = vi
      .fn<Handler>()
      .mockResolvedValue(NextResponse.json({ hello: 'world' }, { status: 201 }))
    const wrapped = withTimeout(handler)

    const res = await wrapped(makeRequest())

    expect(res.status).toBe(201)
    await expect(res.json()).resolves.toEqual({ hello: 'world' })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  // 2. 正常返回 → 不附加任何超时相关响应头
  it('does not add the timeout header to a successful response', async () => {
    const handler = vi.fn<Handler>().mockResolvedValue(NextResponse.json({ ok: true }))
    const wrapped = withTimeout(handler)

    const res = await wrapped(makeRequest())

    expect(res.headers.get(TIMEOUT_HEADER)).toBeNull()
  })

  // 3. 超时 → 504
  it('returns 504 when the handler does not settle in time', async () => {
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(1000)
    const res = await pending

    expect(res.status).toBe(504)
  })

  // 4. 超时 → body 为 { error: 'Request Timeout' }
  it('returns the Request Timeout body on timeout', async () => {
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(1000)
    const res = await pending

    await expect(res.json()).resolves.toEqual({ error: 'Request Timeout' })
  })

  // 5. 超时 → 带 X-Request-Timeout: true 头
  it('adds the X-Request-Timeout header on timeout', async () => {
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(1000)
    const res = await pending

    expect(res.headers.get('X-Request-Timeout')).toBe('true')
  })

  // 6. onTimeout 钩子被调用，且收到原始请求
  it('calls the onTimeout hook with the request', async () => {
    const onTimeout = vi.fn()
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 1000, onTimeout })

    const req = makeRequest('http://localhost/api/slow')
    const pending = wrapped(req)
    await vi.advanceTimersByTimeAsync(1000)
    await pending

    expect(onTimeout).toHaveBeenCalledTimes(1)
    expect(onTimeout).toHaveBeenCalledWith(req)
  })

  // 7. 未超时 → onTimeout 不被调用
  it('does not call the onTimeout hook for a fast request', async () => {
    const onTimeout = vi.fn()
    const handler = vi.fn<Handler>().mockResolvedValue(NextResponse.json({ ok: true }))
    const wrapped = withTimeout(handler, { timeoutMs: 5000, onTimeout })

    const res = await wrapped(makeRequest())

    expect(res.status).toBe(200)
    expect(onTimeout).not.toHaveBeenCalled()
  })

  // 8. handler 抛错 → 错误照常抛出，不被吞掉
  it('rethrows handler errors instead of swallowing them', async () => {
    const boom = new Error('boom')
    const handler = vi.fn<Handler>().mockRejectedValue(boom)
    const wrapped = withTimeout(handler)

    await expect(wrapped(makeRequest())).rejects.toBe(boom)
  })

  // 9. handler 同步抛错 → 也照常抛出
  it('rethrows synchronous handler errors', async () => {
    const boom = new Error('sync-boom')
    const handler = vi.fn<Handler>().mockImplementation(() => {
      throw boom
    })
    const wrapped = withTimeout(handler)

    await expect(wrapped(makeRequest())).rejects.toBe(boom)
  })

  // 10. handler 抛错 → 计时器被清理（无残留定时器）
  it('clears the timer when the handler throws', async () => {
    const handler = vi.fn<Handler>().mockRejectedValue(new Error('boom'))
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    await expect(wrapped(makeRequest())).rejects.toThrow('boom')

    // No pending timers left → the middleware did not leak a timer.
    expect(vi.getTimerCount()).toBe(0)
  })

  // 11. 正常完成 → 计时器被清理
  it('clears the timer when the handler completes normally', async () => {
    const handler = vi.fn<Handler>().mockResolvedValue(NextResponse.json({ ok: true }))
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    await wrapped(makeRequest())

    expect(vi.getTimerCount()).toBe(0)
  })

  // 12. 超时后计时器同样被清理
  it('clears the timer after a timeout response', async () => {
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(1000)
    await pending

    expect(vi.getTimerCount()).toBe(0)
  })

  // 13. 自定义 timeoutMs 生效（比默认值短）
  it('honours a custom timeoutMs', async () => {
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 50 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(49)
    // still pending → not yet timed out
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    const res = await pending
    expect(res.status).toBe(504)
  })

  // 14. 默认超时为 30000ms
  it('uses a 30s default timeout', async () => {
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler)

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    const res = await pending
    expect(res.status).toBe(504)
  })

  // 15. timeoutMs=0 → 视作默认（30s），不是立即超时
  it('treats timeoutMs=0 as the default timeout', () => {
    expect(resolveTimeoutMs(0)).toBe(DEFAULT_TIMEOUT_MS)
    expect(resolveTimeoutMs(undefined)).toBe(DEFAULT_TIMEOUT_MS)
    expect(resolveTimeoutMs(-1)).toBe(DEFAULT_TIMEOUT_MS)
    expect(resolveTimeoutMs(Number.NaN)).toBe(DEFAULT_TIMEOUT_MS)
    expect(resolveTimeoutMs(Number.POSITIVE_INFINITY)).toBe(DEFAULT_TIMEOUT_MS)
    expect(resolveTimeoutMs(1234)).toBe(1234)
  })

  // 16. timeoutMs=0 的运行时行为：不会立刻 504
  it('does not time out immediately when timeoutMs is 0', async () => {
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 0 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    const res = await pending
    expect(res.status).toBe(504)
  })

  // 17. 并发多条请求互不影响：快的先返回，慢的后超时
  it('keeps concurrent requests isolated from each other', async () => {
    const fast = vi.fn<Handler>().mockResolvedValue(NextResponse.json({ fast: true }))
    const slow = makeHangingHandler()
    const wrappedFast = withTimeout(fast, { timeoutMs: 5000 })
    const wrappedSlow = withTimeout(slow, { timeoutMs: 1000 })

    const fastPending = wrappedFast(makeRequest('http://localhost/api/fast'))
    const slowPending = wrappedSlow(makeRequest('http://localhost/api/slow'))

    await vi.advanceTimersByTimeAsync(1000)

    const fastRes = await fastPending
    const slowRes = await slowPending

    expect(fastRes.status).toBe(200)
    await expect(fastRes.json()).resolves.toEqual({ fast: true })
    expect(slowRes.status).toBe(504)
  })

  // 18. 延迟成功的 handler 在超时窗口内完成 → 正常透传
  it('lets a delayed handler complete within the timeout window', async () => {
    const handler = makeDelayedHandler(500)
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(500)
    const res = await pending

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true })
  })

  // 19. 超时后 handler 迟到的结果被丢弃（不影响已返回的 504）
  it('ignores a late handler settlement after a timeout', async () => {
    let resolveLate: ((res: NextResponse) => void) | undefined
    const handler = vi
      .fn<Handler>()
      .mockImplementation(() => new Promise<NextResponse>((resolve) => {
        resolveLate = resolve
      }))
    const wrapped = withTimeout(handler, { timeoutMs: 1000 })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(1000)
    const res = await pending
    expect(res.status).toBe(504)

    resolveLate?.(NextResponse.json({ late: true }))
    await vi.advanceTimersByTimeAsync(10)

    // The already-returned response is unaffected.
    expect(res.status).toBe(504)
  })

  // 20. onTimeout 抛错 → 不影响 504 响应
  it('still returns 504 when the onTimeout hook throws', async () => {
    const onTimeout = vi.fn(() => {
      throw new Error('hook failed')
    })
    const handler = makeHangingHandler()
    const wrapped = withTimeout(handler, { timeoutMs: 1000, onTimeout })

    const pending = wrapped(makeRequest())
    await vi.advanceTimersByTimeAsync(1000)
    const res = await pending

    expect(res.status).toBe(504)
    expect(onTimeout).toHaveBeenCalledTimes(1)
  })

  // 21. RequestTimeoutError 的基本形状
  it('exposes a RequestTimeoutError with the elapsed timeout', () => {
    const err = new RequestTimeoutError(1234)
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('RequestTimeoutError')
    expect(err.timeoutMs).toBe(1234)
  })

  // 22. 多个不同 timeoutMs 的包装器互不干扰
  it('supports different timeoutMs per wrapper', async () => {
    const a = withTimeout(makeHangingHandler(), { timeoutMs: 100 })
    const b = withTimeout(makeHangingHandler(), { timeoutMs: 900 })

    const pa = a(makeRequest())
    const pb = b(makeRequest())

    await vi.advanceTimersByTimeAsync(100)
    expect((await pa).status).toBe(504)

    await vi.advanceTimersByTimeAsync(800)
    expect((await pb).status).toBe(504)
  })
})
