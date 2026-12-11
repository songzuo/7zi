// @ts-nocheck - Test file with complex type issues
/**
 * T617 回归补测：src/lib/rate-limit/middleware-enhanced.ts
 *
 * 探查结论：该中间件此前无任何直接测试（grep 无引用），
 * 现有 rate-limit 测试只覆盖了 sliding-window/token-bucket 原语与
 * 另一套 withRateLimit（middleware.ts）。这里补齐：
 * - createRateLimitMiddleware: skip 短路、通过放行带头、超限 429 +
 *   Retry-After、onLimitReached 回调、自定义 handler、skipFailedRequests 记录失败
 * - withRateLimit: 超限不执行 handler、通过带头、skip 绕过、handler 抛错时
 *   skipFailedRequests 才记录失败且异常上抛
 * - 纯函数：setRateLimitHeaders / createRateLimitExceededResponse /
 *   createCustomRateLimitResponse / withRateLimitInfo
 * - expressRateLimitMiddleware: 通过 next()、超限 429 + Retry-After、skip
 *
 * Limiter 用真实 DistributedRateLimiter（内存滑动窗口）而非 mock，
 * 以便验证「计数 → 超限 → 拒绝」的完整契约；仅 stub 包裹层接口做记数断言。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { DistributedRateLimiter } from '../distributed-rate-limiter'
import {
  createRateLimitMiddleware,
  withRateLimit,
  expressRateLimitMiddleware,
  setRateLimitHeaders,
  createRateLimitExceededResponse,
  createCustomRateLimitResponse,
  withRateLimitInfo,
} from '../middleware-enhanced'

function makeLimiter(maxRequests = 2, windowMs = 60000) {
  return new DistributedRateLimiter({
    windowMs,
    maxRequests,
    algorithm: 'sliding-window',
    keyGenerator: () => 'test:key',
  })
}

function makeRequest(path = '/api/test') {
  return new NextRequest(`http://localhost:3000${path}`)
}

function stubLimiter(real: DistributedRateLimiter) {
  return {
    check: vi.fn((req: unknown) => real.check(req)),
    recordSuccess: vi.fn(async () => {}),
    recordFailure: vi.fn(async () => {}),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('createRateLimitMiddleware（中间件形态 NextResponse.next）', () => {
  it('skip 命中时直接放行且不查限流、不带限流头', async () => {
    const limiter = stubLimiter(makeLimiter())
    const mw = createRateLimitMiddleware({ limiter: limiter as never, skip: () => true })

    const res = await mw(makeRequest())
    expect(res.status).toBe(200)
    expect(limiter.check).not.toHaveBeenCalled()
    expect(res.headers.get('X-RateLimit-Limit')).toBeNull()
  })

  it('通过时放行并带 X-RateLimit-* 头，remaining 递减', async () => {
    const limiter = makeLimiter(2)
    const mw = createRateLimitMiddleware({ limiter })

    const r1 = await mw(makeRequest())
    expect(r1.status).toBe(200)
    expect(r1.headers.get('X-RateLimit-Limit')).toBe('2')
    expect(r1.headers.get('X-RateLimit-Remaining')).toBe('1')
    expect(r1.headers.get('X-RateLimit-Reset')).not.toBeNull()

    const r2 = await mw(makeRequest())
    expect(r2.headers.get('X-RateLimit-Remaining')).toBe('0')
  })

  it('超限时 429 + Retry-After，且触发 onLimitReached', async () => {
    const limiter = makeLimiter(1)
    const onLimitReached = vi.fn(async () => {})
    const mw = createRateLimitMiddleware({ limiter, onLimitReached })

    await mw(makeRequest())
    const res = await mw(makeRequest())

    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).not.toBeNull()
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0')
    expect(onLimitReached).toHaveBeenCalledTimes(1)

    const body = await res.json()
    expect(body.error).toBe('Rate limit exceeded')
    expect(body.retryAfter).toBeDefined()
  })

  it('自定义 handler 接管超限响应', async () => {
    const limiter = makeLimiter(1)
    const mw = createRateLimitMiddleware({
      limiter,
      handler: (_req, result) =>
        NextResponse.json({ custom: true, limit: result.limit }, { status: 429 }),
    })

    await mw(makeRequest())
    const res = await mw(makeRequest())

    expect(res.status).toBe(429)
    expect(res.headers.get('X-RateLimit-Limit')).toBe('1')
    await expect(res.json()).resolves.toMatchObject({ custom: true, limit: 1 })
  })

  it('skipFailedRequests=true 时超限额外记录失败一次', async () => {
    const limiter = stubLimiter(makeLimiter(1))
    const mw = createRateLimitMiddleware({
      limiter: limiter as never,
      skipFailedRequests: true,
    })

    await mw(makeRequest())
    await mw(makeRequest()) // 超限

    expect(limiter.recordFailure).toHaveBeenCalledTimes(1)
  })
})

describe('withRateLimit（包装 handler 形态）', () => {
  it('通过时执行 handler 并在响应上盖限流头', async () => {
    const limiter = makeLimiter(5)
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { limiter })

    const res = await wrapped(makeRequest())
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('X-RateLimit-Limit')).toBe('5')
    // check 已消耗 1 次 → remaining 4；且未开 skipSuccessfulRequests 时记录成功
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('4')
  })

  it('超限时不执行 handler（防副作用泄漏），直接 429', async () => {
    const limiter = makeLimiter(1)
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { limiter })

    await wrapped(makeRequest())
    const res = await wrapped(makeRequest())

    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).not.toBeNull()
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('skip 命中时完全 bypass：不限流、不盖头、handler 照常执行', async () => {
    const limiter = stubLimiter(makeLimiter(0))
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { limiter: limiter as never, skip: () => true })

    const res = await wrapped(makeRequest())
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(limiter.check).not.toHaveBeenCalled()
    expect(res.headers.get('X-RateLimit-Limit')).toBeNull()
  })

  it('handler 抛错：skipFailedRequests=true 时记录失败且异常上抛；未配置则不记录', async () => {
    const limiterA = stubLimiter(makeLimiter(5))
    const throwing = vi.fn(async () => {
      throw new Error('boom')
    })
    const wrappedA = withRateLimit(throwing, {
      limiter: limiterA as never,
      skipFailedRequests: true,
    })
    await expect(wrappedA(makeRequest())).rejects.toThrow('boom')
    expect(limiterA.recordFailure).toHaveBeenCalledTimes(1)

    const limiterB = stubLimiter(makeLimiter(5))
    const wrappedB = withRateLimit(throwing, { limiter: limiterB as never })
    await expect(wrappedB(makeRequest())).rejects.toThrow('boom')
    expect(limiterB.recordFailure).not.toHaveBeenCalled()
  })

  it('超限触发 onLimitReached 回调', async () => {
    const limiter = makeLimiter(1)
    const onLimitReached = vi.fn(async () => {})
    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const wrapped = withRateLimit(handler, { limiter, onLimitReached })

    await wrapped(makeRequest())
    await wrapped(makeRequest())

    expect(onLimitReached).toHaveBeenCalledTimes(1)
  })
})

describe('纯函数：headers / 响应体 / info', () => {
  const result = {
    allowed: false,
    remaining: 0,
    resetTime: Date.now() + 30000,
    limit: 10,
    retryAfter: 30,
  }

  it('setRateLimitHeaders：超限时带 Retry-After，通过时不带', () => {
    const res = NextResponse.json({})
    setRateLimitHeaders(res, result)
    expect(res.headers.get('X-RateLimit-Limit')).toBe('10')
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0')
    expect(res.headers.get('Retry-After')).toBe('30')

    const ok = NextResponse.json({})
    setRateLimitHeaders(ok, { ...result, allowed: true, remaining: 9, retryAfter: undefined })
    expect(ok.headers.get('Retry-After')).toBeNull()
  })

  it('createRateLimitExceededResponse：429 且 body 含重试秒数与重置时间', async () => {
    const res = createRateLimitExceededResponse(result)
    expect(res.status).toBe(429)
    const body = await res.json()
    expect(body.error).toBe('Rate limit exceeded')
    expect(body.message).toContain('30')
    expect(body.retryAfter).toBe(30)
    expect(body.resetTime).toBe(new Date(result.resetTime).toISOString())
  })

  it('createCustomRateLimitResponse：自定义消息与状态码', async () => {
    const handler = createCustomRateLimitResponse('slow down', 503)
    const res = handler(makeRequest(), result)
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.message).toBe('slow down')
    expect(body.retryAfter).toBe(30)
  })

  it('withRateLimitInfo 透出限流快照', () => {
    expect(withRateLimitInfo(makeRequest(), result)).toEqual({
      rateLimit: {
        limit: 10,
        remaining: 0,
        reset: result.resetTime,
        allowed: false,
      },
    })
  })
})

describe('expressRateLimitMiddleware', () => {
  function mockRes() {
    return {
      headers: new Map<string, unknown>(),
      statusCode: 0,
      body: null as unknown,
      setHeader(k: string, v: unknown) {
        this.headers.set(k, v)
      },
      status(code: number) {
        this.statusCode = code
        return this
      },
      json(d: unknown) {
        this.body = d
        return this
      },
    }
  }

  it('通过时调用 next 并写限流头', async () => {
    const limiter = makeLimiter(5)
    const mw = expressRateLimitMiddleware({ limiter })
    const res = mockRes()
    const next = vi.fn()

    await mw(makeRequest(), res, next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(res.headers.get('X-RateLimit-Limit')).toBe(5)
    expect(res.statusCode).toBe(0)
  })

  it('超限时 429 + Retry-After 且不调用 next', async () => {
    const limiter = makeLimiter(1)
    const mw = expressRateLimitMiddleware({ limiter })
    const next = vi.fn()

    await mw(makeRequest(), mockRes(), next)
    const res = mockRes()
    await mw(makeRequest(), res, next)

    expect(next).toHaveBeenCalledTimes(1) // 仅首个请求放行
    expect(res.statusCode).toBe(429)
    expect(res.headers.get('Retry-After')).toBeDefined()
    expect((res.body as { error: string }).error).toBe('Rate limit exceeded')
  })

  it('skip 命中时直接 next 且不查限流', async () => {
    const limiter = stubLimiter(makeLimiter(0))
    const mw = expressRateLimitMiddleware({ limiter: limiter as never, skip: () => true })
    const next = vi.fn()

    await mw(makeRequest(), mockRes(), next)
    expect(next).toHaveBeenCalledTimes(1)
    expect(limiter.check).not.toHaveBeenCalled()
  })
})
