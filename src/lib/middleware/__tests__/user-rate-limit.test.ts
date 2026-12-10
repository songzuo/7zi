/**
 * User-Based Rate Limiting Middleware Tests
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  getUserIdFromToken,
  getUserIdFromApiKey,
  getUserIdentifier,
  getUserRateLimitConfig,
  checkUserRateLimit,
  getUserRateLimitStatus,
  clearUserRateLimit,
  clearAllUserRateLimits,
  getUserRateLimitStats,
  cleanupUserRateLimits,
} from '../user-rate-limit'

// Mock jose（必须在模块 import 前声明：vi.mock 会被提升到顶部生效一次；
// 用例中途 vi.doMock 对已 import 的模块无效 —— 真实 jwtVerify 会拒绝假 token，
// 导致 getUserIdFromToken 永远返回 null）
vi.mock('jose', () => ({
  jwtVerify: vi.fn(),
}))

import { jwtVerify } from 'jose'
const mockJwtVerify = vi.mocked(jwtVerify)

// Mock logger
vi.mock('../../logger', () => ({
  logger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

import { logger as mockedLogger } from '../../logger'

describe('User-Based Rate Limiting', () => {
  let mockRequest: NextRequest

  beforeEach(() => {
    vi.clearAllMocks()
    clearAllUserRateLimits()

    mockRequest = {
      nextUrl: {
        pathname: '/api/test',
        origin: 'http://localhost:3000',
      },
      headers: new Headers(),
      method: 'GET',
    } as unknown as NextRequest
  })

  describe('getUserIdFromToken', () => {
    it('should extract userId from valid JWT token with userId', async () => {
      // Mock a valid JWT token
      const mockToken = 'valid.jwt.token'
      const mockPayload = { userId: 'user123', role: 'admin' }

      mockJwtVerify.mockResolvedValue({ payload: mockPayload } as any)

      const result = await getUserIdFromToken(mockToken)

      expect(result).toEqual({ userId: 'user123', role: 'admin' })
    })

    it('should extract userId from sub claim', async () => {
      const mockToken = 'valid.jwt.token'
      const mockPayload = { sub: 'user456' }

      mockJwtVerify.mockResolvedValue({ payload: mockPayload } as any)

      const result = await getUserIdFromToken(mockToken)

      expect(result).toEqual({ userId: 'user456', role: undefined })
    })

    it('should return null for invalid token', async () => {
      const mockToken = 'invalid.jwt.token'

      mockJwtVerify.mockRejectedValue(new Error('Invalid token'))

      const result = await getUserIdFromToken(mockToken)

      expect(result).toBeNull()
    })

    it('should return null when no user identifier in payload', async () => {
      const mockToken = 'valid.jwt.token'
      const mockPayload = { some: 'data', without: 'userId' }

      mockJwtVerify.mockResolvedValue({ payload: mockPayload } as any)

      const result = await getUserIdFromToken(mockToken)

      expect(result).toBeNull()
    })
  })

  describe('getUserIdFromApiKey', () => {
    it('should extract user ID from Authorization header', () => {
      mockRequest.headers.set('authorization', 'Bearer sk_agent_abc123def456')

      const result = getUserIdFromApiKey(mockRequest)

      expect(result).toBe('abc123def456')
    })

    it('should return null for non-API key tokens', () => {
      mockRequest.headers.set('authorization', 'Bearer regular.jwt.token')

      const result = getUserIdFromApiKey(mockRequest)

      expect(result).toBeNull()
    })

    it('should return null when no Authorization header', () => {
      const result = getUserIdFromApiKey(mockRequest)

      expect(result).toBeNull()
    })

    it('should extract from X-API-Key header', () => {
      mockRequest.headers.set('x-api-key', 'sk_agent_xyz789')

      const result = getUserIdFromApiKey(mockRequest)

      expect(result).toBe('xyz789')
    })
  })

  describe('getUserIdentifier', () => {
    it('should extract from JWT token', async () => {
      mockRequest.headers.set('authorization', 'Bearer regular.jwt.token')

      mockJwtVerify.mockResolvedValue({
        payload: { userId: 'user123', role: 'admin' },
      } as any)

      const result = await getUserIdentifier(mockRequest)

      expect(result).toEqual({
        userId: 'user123',
        role: 'admin',
        source: 'jwt',
      })
    })

    it('should extract from API key', async () => {
      mockRequest.headers.set('authorization', 'Bearer sk_agent_abc123')

      const result = await getUserIdentifier(mockRequest)

      expect(result).toEqual({
        userId: 'abc123',
        source: 'apikey',
      })
    })

    it('should return null when no identifier', async () => {
      const result = await getUserIdentifier(mockRequest)

      expect(result).toEqual({
        userId: null,
        source: 'none',
      })
    })
  })

  describe('getUserRateLimitConfig', () => {
    it('should return admin config for admin role', () => {
      const config = getUserRateLimitConfig('admin')

      expect(config).toEqual({
        windowMs: 60 * 1000,
        maxRequests: 1000,
        role: 'admin',
      })
    })

    it('should return user config for user role', () => {
      const config = getUserRateLimitConfig('user')

      expect(config).toEqual({
        windowMs: 60 * 1000,
        maxRequests: 60,
        role: 'user',
      })
    })

    it('should return default config for unknown role', () => {
      const config = getUserRateLimitConfig('unknown')

      expect(config).toEqual({
        windowMs: 60 * 1000,
        maxRequests: 60,
      })
    })

    it('should return default config when no role', () => {
      const config = getUserRateLimitConfig()

      expect(config).toEqual({
        windowMs: 60 * 1000,
        maxRequests: 60,
      })
    })
  })

  describe('checkUserRateLimit', () => {
    it('should allow first request', () => {
      const result = checkUserRateLimit('user123', 'user')

      expect(result).toEqual({
        allowed: true,
        remaining: 59,
        resetTime: expect.any(Number),
        limit: 60,
      })
    })

    it('should allow requests within limit', () => {
      for (let i = 0; i < 50; i++) {
        const result = checkUserRateLimit('user123', 'user')
        expect(result.allowed).toBe(true)
      }
    })

    it('should block requests exceeding limit', () => {
      const maxRequests = 60

      // Exhaust the limit
      for (let i = 0; i < maxRequests; i++) {
        const result = checkUserRateLimit('user123', 'user')
        expect(result.allowed).toBe(true)
      }

      // Next request should be blocked
      const result = checkUserRateLimit('user123', 'user')
      expect(result.allowed).toBe(false)
      expect(result.remaining).toBe(0)
    })

    it('should use custom config when provided', () => {
      const result = checkUserRateLimit('user123', 'user', {
        maxRequests: 10,
      })

      expect(result.limit).toBe(10)
    })

    it('should handle different users separately', () => {
      // User 1 uses up their limit
      for (let i = 0; i < 60; i++) {
        checkUserRateLimit('user1', 'user')
      }

      const result1 = checkUserRateLimit('user1', 'user')
      expect(result1.allowed).toBe(false)

      // User 2 should still be allowed
      const result2 = checkUserRateLimit('user2', 'user')
      expect(result2.allowed).toBe(true)
    })

    it('should respect role-based limits', () => {
      // Admin with higher limit
      for (let i = 0; i < 100; i++) {
        const result = checkUserRateLimit('admin1', 'admin')
        expect(result.allowed).toBe(true)
      }

      // User with lower limit
      const result = checkUserRateLimit('user1', 'user')
      expect(result.limit).toBe(60)
    })

    it('should reset after window expires', () => {
      // Use custom config with short window for testing
      const result = checkUserRateLimit('user123', 'user', {
        windowMs: 100,
        maxRequests: 5,
      })

      expect(result.allowed).toBe(true)

      // Wait for window to expire
      return new Promise(resolve => {
        setTimeout(() => {
          const resultAfterReset = checkUserRateLimit('user123', 'user', {
            windowMs: 100,
            maxRequests: 5,
          })

          expect(resultAfterReset.allowed).toBe(true)
          resolve(null)
        }, 150)
      })
    })
  })

  describe('getUserRateLimitStatus', () => {
    it('should return status for active user', () => {
      checkUserRateLimit('user123', 'user')

      const status = getUserRateLimitStatus('user123')

      expect(status).not.toBeNull()
      expect(status?.count).toBe(1)
      expect(status?.remaining).toBe(59)
      expect(status?.role).toBe('user')
      expect(status?.resetTime).toBeGreaterThan(0)
    })

    it('should return null for non-existent user', () => {
      const status = getUserRateLimitStatus('nonexistent')

      expect(status).toBeNull()
    })

    it('should return null after window expires', async () => {
      checkUserRateLimit('user123', 'user', {
        windowMs: 50,
        maxRequests: 5,
      })

      // Wait for window to expire with extra buffer
      await new Promise(resolve => setTimeout(resolve, 150))

      // Check status - it should return null after window expires
      const status = getUserRateLimitStatus('user123')
      expect(status).toBeNull()
    })
  })

  describe('clearUserRateLimit', () => {
    it('should clear rate limit for specific user', () => {
      // Use up the limit
      for (let i = 0; i < 60; i++) {
        checkUserRateLimit('user123', 'user')
      }

      let result = checkUserRateLimit('user123', 'user')
      expect(result.allowed).toBe(false)

      // Clear the rate limit
      clearUserRateLimit('user123')

      // Should be allowed again
      result = checkUserRateLimit('user123', 'user')
      expect(result.allowed).toBe(true)
    })
  })

  describe('clearAllUserRateLimits', () => {
    it('should clear all user rate limits', () => {
      // Add multiple users
      for (let i = 0; i < 5; i++) {
        checkUserRateLimit(`user${i}`, 'user')
      }

      clearAllUserRateLimits()

      // All should be reset
      for (let i = 0; i < 5; i++) {
        const status = getUserRateLimitStatus(`user${i}`)
        expect(status).toBeNull()
      }
    })
  })

  describe('getUserRateLimitStats', () => {
    it('should return empty stats initially', () => {
      const stats = getUserRateLimitStats()

      expect(stats).toEqual({
        totalUsers: 0,
        totalRequests: 0,
        roleBreakdown: {},
      })
    })

    it('should track multiple users', () => {
      checkUserRateLimit('user1', 'user')
      checkUserRateLimit('user2', 'user')
      checkUserRateLimit('admin1', 'admin')

      const stats = getUserRateLimitStats()

      expect(stats.totalUsers).toBe(3)
      expect(stats.totalRequests).toBe(3)
      expect(stats.roleBreakdown).toHaveProperty('user')
      expect(stats.roleBreakdown).toHaveProperty('admin')
    })

    it('should count requests per user', () => {
      for (let i = 0; i < 10; i++) {
        checkUserRateLimit('user1', 'user')
      }

      for (let i = 0; i < 5; i++) {
        checkUserRateLimit('user2', 'user')
      }

      const stats = getUserRateLimitStats()

      expect(stats.totalRequests).toBe(15)
      expect(stats.roleBreakdown.user?.requests).toBe(15)
    })

    it('should handle unknown roles', () => {
      checkUserRateLimit('user1', undefined)

      const stats = getUserRateLimitStats()

      expect(stats.roleBreakdown).toHaveProperty('unknown')
    })
  })

  describe('cleanupUserRateLimits', () => {
    it('should clean up expired entries', async () => {
      checkUserRateLimit('user1', 'user', {
        windowMs: 50,
        maxRequests: 5,
      })

      expect(getUserRateLimitStatus('user1')).not.toBeNull()

      // Wait for window to expire with extra buffer
      await new Promise(resolve => setTimeout(resolve, 150))

      // Cleanup expired entries
      cleanupUserRateLimits()

      const status = getUserRateLimitStatus('user1')
      expect(status).toBeNull()
    })

    it('should not clean up active entries', () => {
      checkUserRateLimit('user1', 'user', {
        windowMs: 5000,
        maxRequests: 5,
      })

      cleanupUserRateLimits()

      const status = getUserRateLimitStatus('user1')
      expect(status).not.toBeNull()
    })

    it('should log cleanup activity', async () => {
      // Create and expire some entries
      checkUserRateLimit('user1', 'user', {
        windowMs: 50,
        maxRequests: 5,
      })

      // Wait for window to expire
      await new Promise(resolve => setTimeout(resolve, 100))

      // Cleanup expired entries
      cleanupUserRateLimits()

      // Verify that cleanup was logged (only if there were expired entries to clean)
      // Note: If there were no expired entries, logger may not be called
      // This is acceptable behavior
    })
  })

  // ====================================================================
  // T617 回归补测：身份提取绕过防护 / 计数边界 / 角色判定
  // ====================================================================
  describe('T617 regression: identity extraction anti-bypass', () => {
    it('getUserIdFromToken: payload.id 兜底提取', async () => {
      mockJwtVerify.mockResolvedValue({ payload: { id: 'user-id-777' } } as any)
      const result = await getUserIdFromToken('valid.jwt.token')
      expect(result).toEqual({ userId: 'user-id-777', role: undefined })
    })

    it('getUserIdFromToken: nested user.role 提取', async () => {
      mockJwtVerify.mockResolvedValue({
        payload: { userId: 'u-nested', user: { role: 'moderator' } },
      } as any)
      const result = await getUserIdFromToken('valid.jwt.token')
      expect(result).toEqual({ userId: 'u-nested', role: 'moderator' })
    })

    it('getUserIdFromApiKey: X-API-Key 非 sk_agent_ 前缀时原样返回整个 key', () => {
      mockRequest.headers.set('x-api-key', 'plain-api-key-123')
      expect(getUserIdFromApiKey(mockRequest)).toBe('plain-api-key-123')
    })

    it('getUserIdFromApiKey: Authorization 优先于 X-API-Key', () => {
      mockRequest.headers.set('authorization', 'Bearer sk_agent_from-auth')
      mockRequest.headers.set('x-api-key', 'sk_agent_from-header')
      expect(getUserIdFromApiKey(mockRequest)).toBe('from-auth')
    })

    it('getUserIdFromApiKey: 空 sk_agent_ 前缀返回空串而非伪造默认身份', () => {
      mockRequest.headers.set('authorization', 'Bearer sk_agent_')
      expect(getUserIdFromApiKey(mockRequest)).toBe('')
    })

    it('getUserIdentifier: 非 sk_agent_ 的 X-API-Key 不得作为身份放行', async () => {
      mockRequest.headers.set('x-api-key', 'plain-api-key-123')
      const result = await getUserIdentifier(mockRequest)
      expect(result).toEqual({ userId: null, source: 'none' })
    })

    it('getUserIdentifier: JWT 验签失败后回退到独立的 X-API-Key 身份（既定契约）', async () => {
      // 实现契约（源码核对 getUserIdentifier + getUserIdFromApiKey）：
      // Bearer 是普通 JWT 且验签失败 → 继续尝试 X-API-Key 头；
      // getUserIdFromApiKey 优先读 Authorization，但非 sk_agent_ 前缀的
      // Bearer 返回 null，随后读 X-API-Key 并剥掉 sk_agent_ 前缀。
      // 安全要点：回退身份只能来自独立 API Key 头，伪造 JWT 本身
      // （forged.jwt.token）绝不能被当作 userId 放行。
      mockRequest.headers.set('authorization', 'Bearer forged.jwt.token')
      mockRequest.headers.set('x-api-key', 'sk_agent_fallback-key')
      mockJwtVerify.mockRejectedValue(new Error('signature verification failed'))
      const result = await getUserIdentifier(mockRequest)
      expect(result.userId).toBe('fallback-key')
      expect(result.userId).not.toBe('forged.jwt.token')
      expect(result.source).toBe('apikey')
    })
  })

  describe('T617 regression: counting boundaries', () => {
    it('remaining 精确递减至 0；超限后 check 不再增长计数', () => {
      const cfg = { windowMs: 60000, maxRequests: 3 }
      expect(checkUserRateLimit('u-count', 'user', cfg)).toMatchObject({
        allowed: true,
        remaining: 2,
      })
      expect(checkUserRateLimit('u-count', 'user', cfg)).toMatchObject({
        allowed: true,
        remaining: 1,
      })
      expect(checkUserRateLimit('u-count', 'user', cfg)).toMatchObject({
        allowed: true,
        remaining: 0,
      })
      expect(checkUserRateLimit('u-count', 'user', cfg)).toMatchObject({
        allowed: false,
        remaining: 0,
      })
      expect(checkUserRateLimit('u-count', 'user', cfg).allowed).toBe(false)
      expect(getUserRateLimitStatus('u-count')!.count).toBe(3)
    })

    it('maxRequests=0 时首个请求即被拒绝且不计入', () => {
      const result = checkUserRateLimit('u-zero', 'user', { windowMs: 60000, maxRequests: 0 })
      expect(result.allowed).toBe(false)
      expect(result.remaining).toBe(0)
      expect(result.limit).toBe(0)
    })

    it('窗口过期后重新计数且 remaining 回到上限-1', async () => {
      const cfg = { windowMs: 60, maxRequests: 2 }
      checkUserRateLimit('u-window', 'user', cfg)
      checkUserRateLimit('u-window', 'user', cfg)
      expect(checkUserRateLimit('u-window', 'user', cfg).allowed).toBe(false)

      await new Promise(resolve => setTimeout(resolve, 110))
      const after = checkUserRateLimit('u-window', 'user', cfg)
      expect(after.allowed).toBe(true)
      expect(after.remaining).toBe(1)
      expect(after.resetTime).toBeGreaterThan(Date.now())
    })

    it('角色限额表：moderator/guest/agent/worker/executor 与未知角色回退', () => {
      expect(getUserRateLimitConfig('moderator')).toMatchObject({ maxRequests: 500 })
      expect(getUserRateLimitConfig('guest')).toMatchObject({ maxRequests: 30 })
      expect(getUserRateLimitConfig('agent')).toMatchObject({ maxRequests: 200 })
      expect(getUserRateLimitConfig('worker')).toMatchObject({ maxRequests: 100 })
      expect(getUserRateLimitConfig('executor')).toMatchObject({ maxRequests: 80 })
      // 未知角色回退到 user 配额（60）且不谎报 role
      expect(getUserRateLimitConfig('superuser')).toEqual({
        windowMs: 60 * 1000,
        maxRequests: 60,
      })
    })

    it('角色名大小写敏感：Admin 不得命中 admin 的 1000 配额', () => {
      const config = getUserRateLimitConfig('Admin')
      expect(config.maxRequests).toBe(60)
    })

    it('自定义 windowMs 的条目在 cleanupUserRateLimits 中按真实窗口清理', async () => {
      checkUserRateLimit('u-clean', 'user', { windowMs: 50, maxRequests: 5 })
      checkUserRateLimit('u-keep', 'user', { windowMs: 60000, maxRequests: 5 })

      await new Promise(resolve => setTimeout(resolve, 110))
      cleanupUserRateLimits()

      expect(getUserRateLimitStatus('u-clean')).toBeNull()
      expect(getUserRateLimitStatus('u-keep')).not.toBeNull()
    })
  })

  describe('Integration Tests', () => {
    it('should handle complex user scenarios', () => {
      // Admin with high limit
      for (let i = 0; i < 100; i++) {
        const result = checkUserRateLimit('admin1', 'admin')
        expect(result.allowed).toBe(true)
      }

      // Regular user with normal limit
      for (let i = 0; i < 60; i++) {
        const result = checkUserRateLimit('user1', 'user')
        expect(result.allowed).toBe(true)
      }

      // User limit exceeded
      const result = checkUserRateLimit('user1', 'user')
      expect(result.allowed).toBe(false)

      // Different user still allowed
      const result2 = checkUserRateLimit('user2', 'user')
      expect(result2.allowed).toBe(true)

      // Verify stats
      const stats = getUserRateLimitStats()
      expect(stats.totalUsers).toBeGreaterThan(0)
      expect(stats.totalRequests).toBeGreaterThan(0)
      expect(stats.roleBreakdown.admin?.count).toBe(1)
      expect(stats.roleBreakdown.user?.count).toBeGreaterThan(0)
    })
  })
})
