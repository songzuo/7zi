/**
 * Rate Limiting Middleware for API Routes
 *
 * Features:
 * - In-memory rate limiting using sliding window
 * - LRU cache for efficient memory management
 * - Configurable limits per endpoint
 * - Support for IP-based and token-based rate limiting
 * - Automatic cleanup of expired entries
 * - Distributed rate limiting support (for future scalability)
 */

import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { getRequestHeader, safeSetHeader } from './internal-compat'

/**
 * Simple LRU Cache implementation
 */
class LRUCache<K, V> {
  private cache: Map<K, V>
  private maxSize: number

  constructor(maxSize: number) {
    this.cache = new Map()
    this.maxSize = maxSize
  }

  get(key: K): V | undefined {
    const value = this.cache.get(key)
    if (value !== undefined) {
      // Re-insert to mark as recently used
      this.cache.delete(key)
      this.cache.set(key, value)
    }
    return value
  }

  set(key: K, value: V): void {
    if (this.cache.size >= this.maxSize) {
      // Remove least recently used item (first in Map)
      const firstKey = this.cache.keys().next().value
      if (firstKey !== undefined) {
        this.cache.delete(firstKey)
      }
    }
    this.cache.set(key, value)
  }

  has(key: K): boolean {
    return this.cache.has(key)
  }

  delete(key: K): boolean {
    return this.cache.delete(key)
  }

  clear(): void {
    this.cache.clear()
  }

  get size(): number {
    return this.cache.size
  }

  keys(): IterableIterator<K> {
    return this.cache.keys()
  }

  values(): IterableIterator<V> {
    return this.cache.values()
  }

  entries(): IterableIterator<[K, V]> {
    return this.cache.entries()
  }
}

export interface RateLimitEntry {
  count: number
  windowStart: number
  windowMs?: number
}

export interface RateLimitConfig {
  windowMs: number // Time window in milliseconds
  maxRequests: number // Max requests per window
  skipSuccessfulRequests?: boolean // Don't count successful requests
  skipFailedRequests?: boolean // Don't count failed requests
}

// Default rate limit configurations
// ============================================
// Constants
// ============================================
const MAX_STORE_SIZE = 10000

const DEFAULT_LIMITS: Record<string, RateLimitConfig> = {
  // Health checks - high allowance
  '/api/health': { windowMs: 60 * 1000, maxRequests: 100 },
  '/api/health/live': { windowMs: 60 * 1000, maxRequests: 100 },
  '/api/health/ready': { windowMs: 60 * 1000, maxRequests: 100 },
  '/api/health/detailed': { windowMs: 60 * 1000, maxRequests: 50 },
  '/api/status': { windowMs: 60 * 1000, maxRequests: 100 },

  // Performance - moderate allowance
  '/api/performance/report': { windowMs: 60 * 1000, maxRequests: 20 },
  '/api/performance/clear': { windowMs: 60 * 1000, maxRequests: 10 },

  // Database operations - strict limits
  '/api/database/health': { windowMs: 60 * 1000, maxRequests: 50 },
  '/api/database/optimize': { windowMs: 60 * 1000, maxRequests: 5 },

  // Auth endpoints - moderate strict
  '/api/auth/register': { windowMs: 60 * 1000, maxRequests: 5 },
  '/api/auth/login': { windowMs: 60 * 1000, maxRequests: 10 },

  // GitHub API - moderate allowance
  '/api/github/commits': { windowMs: 60 * 1000, maxRequests: 30 },
  '/api/github/issues': { windowMs: 60 * 1000, maxRequests: 30 },

  // CSRF token - high allowance
  '/api/csrf-token': { windowMs: 60 * 1000, maxRequests: 100 },

  // A2A JSON-RPC - strict
  '/api/a2a/jsonrpc': { windowMs: 60 * 1000, maxRequests: 50 },
}

// In-memory store for rate limit tracking using LRU cache
const rateLimitStore = new LRUCache<string, RateLimitEntry>(10000)

/**
 * Generate rate limit key for a request
 */
function generateRateLimitKey(request: NextRequest, identifier?: string): string {
  // `nextUrl` 只存在于 NextRequest；普通 Request 没有这个属性。
  // withRateLimit 明确支持传入普通 Request（见下方 path 的取值方式），
  // 这里如果直接读 request.nextUrl.pathname 就会抛 TypeError，
  // 外层 CORS wrapper 会把异常吞成 403 CORS_ERROR，
  // 表现为"接口莫名 403"，排查成本极高。
  const path =
    'nextUrl' in request && request.nextUrl
      ? request.nextUrl.pathname
      : new URL((request as Request).url).pathname

  // Use provided identifier (e.g., user ID or API key) or IP
  const id = identifier || getClientIP(request)

  return `${path}:${id}`
}

/**
 * Get client IP address from request
 */
function getClientIP(request: NextRequest): string {
  // Try various headers for the real IP
  const forwardedFor = getRequestHeader(request, 'x-forwarded-for')
  const realIp = getRequestHeader(request, 'x-real-ip')

  if (forwardedFor) {
    // Get the first IP in the chain
    return forwardedFor.split(',')[0].trim()
  }

  if (realIp) {
    return realIp
  }

  // Fallback to a default identifier
  return 'unknown'
}

/**
 * Check if request should be rate limited
 */
function checkRateLimit(
  key: string,
  config: RateLimitConfig
): { allowed: boolean; remaining: number; resetTime: number } {
  const now = Date.now()
  const entry = rateLimitStore.get(key)

  // Clean up expired entries if store is too large
  if (rateLimitStore.size > MAX_STORE_SIZE) {
    cleanupExpiredEntries(now)
  }

  // maxRequests<=0 表示该窗口不放行任何请求：首个请求也必须拒绝，
  // 且不得建计数条目（否则后续 check 会误判窗口与配额）。
  if (config.maxRequests <= 0) {
    return {
      allowed: false,
      remaining: 0,
      resetTime: now + config.windowMs,
    }
  }

  if (!entry) {
    // First request in window
    const newEntry: RateLimitEntry = {
      count: 1,
      windowStart: now,
      windowMs: config.windowMs,
    }
    rateLimitStore.set(key, newEntry)

    return {
      allowed: true,
      remaining: config.maxRequests - 1,
      resetTime: now + config.windowMs,
    }
  }

  // Check if window has expired
  if (now - entry.windowStart >= config.windowMs) {
    // Reset window
    entry.count = 1
    entry.windowStart = now
    entry.windowMs = config.windowMs

    return {
      allowed: true,
      remaining: config.maxRequests - 1,
      resetTime: now + config.windowMs,
    }
  }

  // Check if limit exceeded
  if (entry.count >= config.maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      resetTime: entry.windowStart + config.windowMs,
    }
  }

  // Increment counter
  entry.count++

  return {
    allowed: true,
    remaining: config.maxRequests - entry.count,
    resetTime: entry.windowStart + config.windowMs,
  }
}

/**
 * Clean up expired entries from the store
 */
function cleanupExpiredEntries(now: number): void {
  const maxAge = 60 * 1000 // Keep entries for 1 minute max

  // Collect keys to delete
  const keysToDelete: string[] = []

  for (const [key, entry] of rateLimitStore.entries()) {
    if (now - entry.windowStart > maxAge) {
      keysToDelete.push(key)
    }
  }

  // Delete expired entries
  for (const key of keysToDelete) {
    rateLimitStore.delete(key)
  }

  logger.debug(`Cleaned up ${keysToDelete.length} expired rate limit entries`)
}

/**
 * Set rate limit headers on response
 */
function setRateLimitHeaders(
  response: NextResponse,
  remaining: number,
  resetTime: number,
  limit: number
): void {
  safeSetHeader(response, 'X-RateLimit-Limit', limit.toString())
  safeSetHeader(response, 'X-RateLimit-Remaining', remaining.toString())
  safeSetHeader(response, 'X-RateLimit-Reset', new Date(resetTime).toISOString())

  // Add Retry-After header if rate limited
  if (remaining === 0) {
    const retryAfter = Math.ceil((resetTime - Date.now()) / 1000)
    safeSetHeader(response, 'Retry-After', retryAfter.toString())
  }
}

/**
 * Rate limiting middleware wrapper
 */
export function withRateLimit(
  handler: (req: NextRequest) => Promise<NextResponse>,
  config?: Partial<RateLimitConfig>,
  identifier?: string
) {
  return async (req: NextRequest): Promise<NextResponse> => {
    // Handle both NextRequest and standard Request objects
    const path = 'nextUrl' in req ? req.nextUrl.pathname : new URL((req as Request).url).pathname

    // Get config for this path or use defaults
    const pathConfig = DEFAULT_LIMITS[path] || {
      windowMs: 60 * 1000,
      maxRequests: 60, // Default: 60 requests per minute
    }

    // Merge with provided config
    const finalConfig: RateLimitConfig = {
      ...pathConfig,
      ...config,
    }

    // Check rate limit
    const key = generateRateLimitKey(req, identifier)
    const { allowed, remaining, resetTime } = checkRateLimit(key, finalConfig)

    // Log rate limit hits
    if (!allowed) {
      logger.warn(`Rate limit exceeded for ${path}`, {
        ip: getClientIP(req),
        limit: finalConfig.maxRequests,
        window: finalConfig.windowMs,
      })
    }

    // If not allowed, return 429 error WITHOUT executing the handler.
    // 旧实现是先 await handler(req) 再判断 allowed，超限请求已经产生了
    // 业务副作用（写库/发通知等）才被替换成 429，限流形同虚设。
    if (!allowed) {
      const limited = NextResponse.json(
        {
          success: false,
          error: {
            type: 'RATE_LIMIT_EXCEEDED' as const,
            message: 'Too many requests. Please try again later.',
            details: {
              limit: finalConfig.maxRequests,
              windowMs: finalConfig.windowMs,
              resetAt: new Date(resetTime).toISOString(),
            },
          },
        },
        { status: 429 }
      )
      setRateLimitHeaders(limited, remaining, resetTime, finalConfig.maxRequests)
      return limited
    }

    // Allowed: execute handler and stamp rate-limit headers on its response
    const response = await handler(req)
    setRateLimitHeaders(response, remaining, resetTime, finalConfig.maxRequests)

    return response
  }
}

/**
 * Rate limiting middleware with skip options
 * Skips counting successful or failed requests based on config
 */
export function withSmartRateLimit(
  handler: (req: NextRequest) => Promise<NextResponse>,
  config?: Partial<RateLimitConfig>,
  identifier?: string
) {
  return async (req: NextRequest): Promise<NextResponse> => {
    // 同 generateRateLimitKey：普通 Request 没有 nextUrl
    const path =
      'nextUrl' in req && req.nextUrl
        ? req.nextUrl.pathname
        : new URL((req as Request).url).pathname

    // Get config for this path or use defaults
    const pathConfig = DEFAULT_LIMITS[path] || {
      windowMs: 60 * 1000,
      maxRequests: 60,
      skipSuccessfulRequests: false,
      skipFailedRequests: false,
    }

    // Merge with provided config
    const finalConfig: RateLimitConfig = {
      ...pathConfig,
      ...config,
    }

    const key = generateRateLimitKey(req, identifier)

    // Peek without counting: whether this request is counted can only be
    // decided after the handler outcome is known (skipSuccessfulRequests /
    // skipFailedRequests). The previous implementation counted first via
    // checkRateLimit() and then merely skipped setting headers — so skipped
    // requests still exhausted the quota, which is the opposite of the
    // documented option semantics.
    const now = Date.now()
    const existing = rateLimitStore.get(key)
    const windowActive =
      existing !== undefined && now - existing.windowStart < finalConfig.windowMs
    const alreadyCounted = windowActive ? existing.count : 0

    if (alreadyCounted >= finalConfig.maxRequests) {
      logger.warn(`Rate limit exceeded for ${path}`, {
        ip: getClientIP(req),
        limit: finalConfig.maxRequests,
        window: finalConfig.windowMs,
      })
      const resetTime = (existing?.windowStart ?? now) + finalConfig.windowMs
      const limited = NextResponse.json(
        {
          success: false,
          error: {
            type: 'RATE_LIMIT_EXCEEDED' as const,
            message: 'Too many requests. Please try again later.',
            details: {
              limit: finalConfig.maxRequests,
              windowMs: finalConfig.windowMs,
              resetAt: new Date(resetTime).toISOString(),
            },
          },
        },
        { status: 429 }
      )
      setRateLimitHeaders(limited, 0, resetTime, finalConfig.maxRequests)
      return limited
    }

    // Execute handler
    let response: NextResponse
    let isSuccess: boolean

    try {
      response = await handler(req)
      isSuccess = response.status >= 200 && response.status < 400
    } catch (_error) {
      isSuccess = false
      response = NextResponse.json(
        {
          success: false,
          error: {
            type: 'INTERNAL_ERROR' as const,
            message: 'Internal server error',
          },
        },
        { status: 500 }
      )
    }

    const shouldCount = !(
      (isSuccess && finalConfig.skipSuccessfulRequests) ||
      (!isSuccess && finalConfig.skipFailedRequests)
    )

    let counted = alreadyCounted
    let resetTime: number
    if (shouldCount) {
      const result = checkRateLimit(key, finalConfig)
      counted = finalConfig.maxRequests - result.remaining
      resetTime = result.resetTime
    } else {
      resetTime = (existing?.windowStart ?? now) + finalConfig.windowMs
    }

    setRateLimitHeaders(
      response,
      Math.max(0, finalConfig.maxRequests - counted),
      resetTime,
      finalConfig.maxRequests
    )

    return response
  }
}

/**
 * Get current rate limit status for a key
 */
export function getRateLimitStatus(key: string): {
  count: number
  remaining: number
  resetTime: number | null
} {
  const entry = rateLimitStore.get(key)

  if (!entry) {
    return {
      count: 0,
      remaining: 0,
      resetTime: null,
    }
  }

  const now = Date.now()
  const elapsed = now - entry.windowStart

  // Find the limit for this key
  const path = key.split(':')[0]
  const config = DEFAULT_LIMITS[path] || { maxRequests: 60, windowMs: 60 * 1000 }
  // 过期判定必须用条目实际的窗口，而非硬编码 60s：自定义短窗口（如 50ms）
  // 在 60s 判定下会假活 60s；自定义长窗口（120s）又会被提前误判过期，
  // 与 user-rate-limit 的同类修复保持一致。
  const effectiveWindowMs = entry.windowMs ?? config.windowMs

  if (elapsed >= effectiveWindowMs) {
    rateLimitStore.delete(key)
    return {
      count: 0,
      remaining: 0,
      resetTime: null,
    }
  }

  return {
    count: entry.count,
    remaining: Math.max(0, config.maxRequests - entry.count),
    resetTime: entry.windowStart + effectiveWindowMs,
  }
}

/**
 * Clear rate limit entry for a key
 */
export function clearRateLimit(key: string): void {
  rateLimitStore.delete(key)
}

/**
 * Clear all rate limit entries
 */
export function clearAllRateLimits(): void {
  rateLimitStore.clear()
}

/**
 * Periodic cleanup task to remove expired entries
 * Call this periodically (e.g., every 5 minutes)
 */
export function performPeriodicCleanup(): void {
  const now = Date.now()
  cleanupExpiredEntries(now)
}

/**
 * Initialize periodic cleanup
 */
let cleanupIntervalId: NodeJS.Timeout | null = null

export function startPeriodicCleanup(intervalMs: number = 5 * 60 * 1000): void {
  if (cleanupIntervalId) {
    clearInterval(cleanupIntervalId)
  }

  cleanupIntervalId = setInterval(() => {
    performPeriodicCleanup()
  }, intervalMs)

  logger.info(`Started periodic rate limit cleanup (interval: ${intervalMs}ms)`)
}

export function stopPeriodicCleanup(): void {
  if (cleanupIntervalId) {
    clearInterval(cleanupIntervalId)
    cleanupIntervalId = null
    logger.info('Stopped periodic rate limit cleanup')
  }
}

// Auto-start periodic cleanup in production
if (process.env.NODE_ENV === 'production') {
  startPeriodicCleanup()
}

/**
 * Get rate limit statistics
 */
export function getRateLimitStats(): {
  totalEntries: number
  trackedPaths: string[]
  totalRequests: number
} {
  const pathCounts = new Map<string, number>()
  let totalRequests = 0

  for (const [key, entry] of rateLimitStore.entries()) {
    const path = key.split(':')[0]
    pathCounts.set(path, (pathCounts.get(path) || 0) + entry.count)
    totalRequests += entry.count
  }

  return {
    totalEntries: rateLimitStore.size,
    trackedPaths: Array.from(pathCounts.keys()),
    totalRequests,
  }
}
