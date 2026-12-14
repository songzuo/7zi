/**
 * Rate Limiting Middleware Tests
 */

import { NextRequest, NextResponse } from 'next/server'
import type { Mock } from 'vitest'

type RateLimitHandler = (req: NextRequest) => Promise<NextResponse>
import {
  withRateLimit,
  withSmartRateLimit,
  getRateLimitStatus,
  clearRateLimit,
  clearAllRateLimits,
  getRateLimitStats,
} from '@/lib/middleware/rate-limit'
// Mock logger
vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

// Import mocked logger
import { logger as mockedLogger } from '@/lib/logger'

describe('Rate Limiting Middleware', () => {
  let mockRequest: NextRequest
  let mockHandler: Mock<RateLimitHandler>

  beforeEach(() => {
    vi.clearAllMocks()

    mockRequest = {
      nextUrl: {
        pathname: '/api/test',
        origin: 'http://localhost:3000',
      },
      headers: new Headers(),
      method: 'GET',
    } as unknown as NextRequest

    mockHandler = vi.fn<RateLimitHandler>().mockResolvedValue(NextResponse.json({ success: true }))

    clearAllRateLimits()
  })

  afterEach(() => {
    clearAllRateLimits()
  })

  describe('withRateLimit', () => {
    it('should allow requests within limit', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 5,
      })

      for (let i = 0; i < 5; i++) {
        const response = await limitedHandler(mockRequest)
        expect(response.status).toBe(200)
      }
    })

    it('should block requests exceeding limit', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 3,
      })

      // First 3 requests should succeed
      for (let i = 0; i < 3; i++) {
        const response = await limitedHandler(mockRequest)
        expect(response.status).toBe(200)
      }

      // 4th request should be rate limited
      const response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)
    })

    it('should set rate limit headers', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 10,
      })

      const response = await limitedHandler(mockRequest)

      expect(response.headers.get('X-RateLimit-Limit')).toBe('10')
      expect(response.headers.get('X-RateLimit-Remaining')).toBe('9')
      expect(response.headers.get('X-RateLimit-Reset')).toBeDefined()
    })

    it('should set Retry-After header when rate limited', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 2,
      })

      // Use up the limit
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)

      // Get rate limited
      const response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)
      expect(response.headers.get('Retry-After')).toBeDefined()

      const retryAfter = parseInt(response.headers.get('Retry-After')!)
      expect(retryAfter).toBeGreaterThan(0)
      expect(retryAfter).toBeLessThanOrEqual(60)
    })

    it('should reset limit after window expires', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 100, // 100ms window for testing
        maxRequests: 2,
      })

      // Use up the limit
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)

      // Should be rate limited
      let response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)

      // Wait for window to expire
      await new Promise(resolve => setTimeout(resolve, 150))

      // Should be allowed again
      response = await limitedHandler(mockRequest)
      expect(response.status).toBe(200)
    })

    it('should use default limits when no config provided', async () => {
      const limitedHandler = withRateLimit(mockHandler)

      // Default should allow 60 requests per minute
      for (let i = 0; i < 60; i++) {
        const response = await limitedHandler(mockRequest)
        expect(response.status).toBe(200)
      }

      const response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)
    })

    it('should log rate limit exceeded events', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 2,
      })

      // Use up the limit
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)

      // Trigger rate limit
      await limitedHandler(mockRequest)

      expect(mockedLogger.warn).toHaveBeenCalledWith(
        'Rate limit exceeded for /api/test',
        expect.objectContaining({
          limit: 2,
          window: 60000,
        })
      )
    })

    it('should track different IPs separately', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 2,
      })

      // First IP makes 3 requests (2 allowed, 1 blocked)
      mockRequest.headers.set('x-forwarded-for', '192.168.1.1')
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)
      let response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)

      // Second IP should be allowed
      mockRequest.headers.set('x-forwarded-for', '192.168.1.2')
      response = await limitedHandler(mockRequest)
      expect(response.status).toBe(200)
    })
  })

  describe('withSmartRateLimit', () => {
    it('should skip counting successful requests when configured', async () => {
      const limitedHandler = withSmartRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 3,
        skipSuccessfulRequests: true,
      })

      // Successful requests shouldn't count
      for (let i = 0; i < 10; i++) {
        const response = await limitedHandler(mockRequest)
        expect(response.status).toBe(200)
      }
    })

    it('should skip counting failed requests when configured', async () => {
      const errorHandler = vi.fn<RateLimitHandler>().mockResolvedValue(NextResponse.json({ error: 'test' }, { status: 500 }))

      const limitedHandler = withSmartRateLimit(errorHandler, {
        windowMs: 60000,
        maxRequests: 3,
        skipFailedRequests: true,
      })

      // Failed requests shouldn't count
      for (let i = 0; i < 10; i++) {
        const response = await limitedHandler(mockRequest)
        expect(response.status).toBe(500)
      }
    })

    it('should set rate limit headers normally', async () => {
      const limitedHandler = withSmartRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 10,
      })

      const response = await limitedHandler(mockRequest)

      expect(response.headers.get('X-RateLimit-Limit')).toBe('10')
      expect(response.headers.get('X-RateLimit-Remaining')).toBeDefined()
    })
  })

  describe('getRateLimitStatus', () => {
    it('should return status for existing key', async () => {
      const key = '/api/test:192.168.1.1'

      // Make a request to populate the store
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 10,
      })
      await limitedHandler(mockRequest)

      // Note: The key format might differ, so we're testing the function interface
      const status = getRateLimitStatus(key)

      expect(status).toHaveProperty('count')
      expect(status).toHaveProperty('remaining')
      expect(status).toHaveProperty('resetTime')
      expect(typeof status.count).toBe('number')
      expect(typeof status.remaining).toBe('number')
    })

    it('should return empty status for non-existent key', () => {
      const status = getRateLimitStatus('/api/test:nonexistent')

      expect(status.count).toBe(0)
      expect(status.remaining).toBe(0)
      expect(status.resetTime).toBeNull()
    })

    it('should clear expired entries', async () => {
      const key = '/api/test:192.168.1.1'

      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 50, // Short window
        maxRequests: 5,
      })

      await limitedHandler(mockRequest)

      // Wait for window to expire
      await new Promise(resolve => setTimeout(resolve, 100))

      const status = getRateLimitStatus(key)
      expect(status.count).toBe(0)
      expect(status.resetTime).toBeNull()
    })
  })

  describe('clearRateLimit', () => {
    it('should clear specific rate limit entry', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 2,
      })

      // Use up the limit
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)

      let response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)

      // Clear the rate limit
      const ip = mockRequest.headers.get('x-forwarded-for') || 'unknown'
      const key = `${mockRequest.nextUrl.pathname}:${ip}`
      clearRateLimit(key)

      // Should be allowed again
      response = await limitedHandler(mockRequest)
      expect(response.status).toBe(200)
    })
  })

  describe('clearAllRateLimits', () => {
    it('should clear all rate limit entries', async () => {
      const limitedHandler = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 2,
      })

      // Use up the limit
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)

      let response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)

      // Clear all rate limits
      clearAllRateLimits()

      // Should be allowed again
      response = await limitedHandler(mockRequest)
      expect(response.status).toBe(200)
    })
  })

  describe('getRateLimitStats', () => {
    it('should return rate limit statistics', async () => {
      const stats = getRateLimitStats()

      expect(stats).toHaveProperty('totalEntries')
      expect(stats).toHaveProperty('trackedPaths')
      expect(stats).toHaveProperty('totalRequests')
      expect(typeof stats.totalEntries).toBe('number')
      expect(Array.isArray(stats.trackedPaths)).toBe(true)
      expect(typeof stats.totalRequests).toBe('number')
    })

    it('should track multiple paths', async () => {
      const handler1 = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 10,
      })
      const handler2 = withRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 10,
      })

      mockRequest.nextUrl.pathname = '/api/test1'
      await handler1(mockRequest)

      mockRequest.nextUrl.pathname = '/api/test2'
      await handler2(mockRequest)

      const stats = getRateLimitStats()

      expect(stats.trackedPaths.length).toBeGreaterThanOrEqual(2)
      expect(stats.totalRequests).toBeGreaterThan(0)
    })
  })

  describe('error handling', () => {
    it('should handle handler errors', async () => {
      const errorHandler = vi.fn<RateLimitHandler>().mockRejectedValue(new Error('Test error'))

      const limitedHandler = withRateLimit(errorHandler, {
        windowMs: 60000,
        maxRequests: 10,
      })

      await expect(limitedHandler(mockRequest)).rejects.toThrow('Test error')
    })

    it('should still count failed requests toward limit', async () => {
      const errorHandler = vi.fn<RateLimitHandler>().mockResolvedValue(NextResponse.json({ error: 'test' }, { status: 500 }))

      const limitedHandler = withRateLimit(errorHandler, {
        windowMs: 60000,
        maxRequests: 2,
      })

      // Failed requests should still count
      let response = await limitedHandler(mockRequest)
      expect(response.status).toBe(500)

      response = await limitedHandler(mockRequest)
      expect(response.status).toBe(500)

      // 3rd request should be rate limited
      response = await limitedHandler(mockRequest)
      expect(response.status).toBe(429)
    })
  })

  // ====================================================================
  // T617 回归补测：计数精确性 / 超限响应契约 / 绕过防护
  // ====================================================================
  describe('T617 regression: counting & over-limit contract', () => {
    it('remaining 在窗口内逐次递减，耗尽恰为 0', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 3 })
      const remainings: string[] = []
      for (let i = 0; i < 3; i++) {
        const res = await limitedHandler(mockRequest)
        expect(res.status).toBe(200)
        remainings.push(res.headers.get('X-RateLimit-Remaining')!)
      }
      expect(remainings).toEqual(['2', '1', '0'])
    })

    it('超限时 handler 不得再被执行（防副作用泄漏）', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 2 })
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)
      expect(mockHandler).toHaveBeenCalledTimes(2)

      const res = await limitedHandler(mockRequest)
      expect(res.status).toBe(429)
      // 回归：旧实现先 await handler() 再判断 allowed，超限请求仍执行了 handler
      expect(mockHandler).toHaveBeenCalledTimes(2)
    })

    it('超限响应体契约：RATE_LIMIT_EXCEEDED + limit/windowMs/resetAt', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 1 })
      await limitedHandler(mockRequest)
      const res = await limitedHandler(mockRequest)
      expect(res.status).toBe(429)
      expect(res.headers.get('X-RateLimit-Limit')).toBe('1')
      expect(res.headers.get('X-RateLimit-Remaining')).toBe('0')
      expect(res.headers.get('Retry-After')).not.toBeNull()

      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('RATE_LIMIT_EXCEEDED')
      expect(body.error.details.limit).toBe(1)
      expect(body.error.details.windowMs).toBe(60000)
      expect(typeof body.error.details.resetAt).toBe('string')
    })

    it('超限后计数不得继续增长（blocked 请求不再计入）', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 2 })
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest) // 429
      await limitedHandler(mockRequest) // 429

      const stats = getRateLimitStats()
      expect(stats.totalRequests).toBe(2)
      expect(mockHandler).toHaveBeenCalledTimes(2)
    })

    it('maxRequests=0 时首个请求即 429 且 handler 不执行', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 0 })
      const res = await limitedHandler(mockRequest)
      expect(res.status).toBe(429)
      expect(mockHandler).not.toHaveBeenCalled()
    })
  })

  describe('T617 regression: key isolation / anti-bypass', () => {
    function reqWith(path: string, headers: Record<string, string>) {
      const h = new Headers(headers)
      return {
        nextUrl: { pathname: path, origin: 'http://localhost:3000' },
        headers: h,
        method: 'GET',
      } as unknown as NextRequest
    }

    it('不同 path 计数隔离：A 路径耗尽不影响 B 路径（同 IP）', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 1 })
      const a = reqWith('/api/a', { 'x-forwarded-for': '10.0.0.1' })
      const b = reqWith('/api/b', { 'x-forwarded-for': '10.0.0.1' })
      expect((await limitedHandler(a)).status).toBe(200)
      expect((await limitedHandler(a)).status).toBe(429)
      expect((await limitedHandler(b)).status).toBe(200)
    })

    it('identifier 参数覆盖 IP：同 IP 不同 identifier 计数隔离', async () => {
      const h1 = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 1 }, 'user-1')
      const h2 = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 1 }, 'user-2')
      const req = reqWith('/api/test', { 'x-forwarded-for': '10.0.0.9' })
      expect((await h1(req)).status).toBe(200)
      expect((await h1(req)).status).toBe(429)
      expect((await h2(req)).status).toBe(200)
    })

    it('X-Forwarded-For 多跳链只取首跳 IP 作为键', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 1 })
      const chained = reqWith('/api/test', {
        'x-forwarded-for': '203.0.113.7, 70.41.3.18, 150.172.230.3',
      })
      expect((await limitedHandler(chained)).status).toBe(200)
      expect((await limitedHandler(chained)).status).toBe(429)

      // 同首跳、不同中转节点仍命中同一计数（不能靠改中转头绕过）
      const sameFirstHop = reqWith('/api/test', {
        'x-forwarded-for': '203.0.113.7, 9.9.9.9',
      })
      expect((await limitedHandler(sameFirstHop)).status).toBe(429)
    })

    it('x-real-ip 在无 XFF 时作为客户端标识', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 1 })
      const req = reqWith('/api/test', { 'x-real-ip': '198.51.100.23' })
      expect((await limitedHandler(req)).status).toBe(200)
      expect((await limitedHandler(req)).status).toBe(429)
    })

    it('普通 Request（无 nextUrl）也能按 URL pathname 限流', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 1 })
      const stdReq = new Request('http://localhost:3000/api/plain') as unknown as NextRequest
      expect((await limitedHandler(stdReq)).status).toBe(200)
      expect((await limitedHandler(stdReq)).status).toBe(429)
    })

    it('默认策略按 path 生效：/api/auth/login 默认上限 10', async () => {
      const limitedHandler = withRateLimit(mockHandler)
      const req = reqWith('/api/auth/login', { 'x-forwarded-for': '10.1.1.1' })
      for (let i = 0; i < 10; i++) {
        expect((await limitedHandler(req)).status).toBe(200)
      }
      expect((await limitedHandler(req)).status).toBe(429)
    })

    it('并发突发：同窗口并发请求中成功数恰等于上限', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 60000, maxRequests: 5 })
      const responses = await Promise.all(
        Array.from({ length: 20 }, () => limitedHandler(mockRequest))
      )
      const ok = responses.filter(r => r.status === 200).length
      const limited = responses.filter(r => r.status === 429).length
      expect(ok).toBe(5)
      expect(limited).toBe(15)
    })
  })

  describe('T617 regression: smart limit & status/cleanup', () => {
    it('smart: 429 时 handler 不执行，且被拒绝请求不消耗后续窗口配额', async () => {
      const limitedHandler = withSmartRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 2,
      })
      await limitedHandler(mockRequest)
      await limitedHandler(mockRequest)
      expect(mockHandler).toHaveBeenCalledTimes(2)

      const res = await limitedHandler(mockRequest)
      expect(res.status).toBe(429)
      expect(mockHandler).toHaveBeenCalledTimes(2)
      expect(res.headers.get('Retry-After')).not.toBeNull()
    })

    it('smart: skipSuccessfulRequests 时成功请求不耗配额，失败请求耗配额直至 429', async () => {
      const limitedHandler = withSmartRateLimit(mockHandler, {
        windowMs: 60000,
        maxRequests: 2,
        skipSuccessfulRequests: true,
      })
      const errHandler = vi
        .fn()
        .mockResolvedValue(NextResponse.json({ error: 'x' }, { status: 500 }))
      const failing = withSmartRateLimit(errHandler, {
        windowMs: 60000,
        maxRequests: 2,
        skipSuccessfulRequests: true,
      })

      // 成功请求不计数：连发 10 次仍 200
      for (let i = 0; i < 10; i++) {
        expect((await limitedHandler(mockRequest)).status).toBe(200)
      }
      // 失败请求计数：2 次后第 3 次被拒（同 key 同窗口）
      expect((await failing(mockRequest)).status).toBe(500)
      expect((await failing(mockRequest)).status).toBe(500)
      expect((await failing(mockRequest)).status).toBe(429)
    })

    it('getRateLimitStatus 对短窗口自定义配置按真实窗口判定过期', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 50, maxRequests: 5 })
      await limitedHandler(mockRequest)
      await new Promise(resolve => setTimeout(resolve, 120))
      const status = getRateLimitStatus('/api/test:unknown')
      expect(status.count).toBe(0)
      expect(status.resetTime).toBeNull()
    })

    it('自定义 windowMs 超过 60s 时 status 不得提前误判过期', async () => {
      const limitedHandler = withRateLimit(mockHandler, { windowMs: 120000, maxRequests: 5 })
      await limitedHandler(mockRequest)
      const status = getRateLimitStatus('/api/test:unknown')
      expect(status.count).toBe(1)
      expect(status.resetTime).not.toBeNull()
      expect(status.resetTime!).toBeGreaterThan(Date.now() + 60000)
    })
  })
})
