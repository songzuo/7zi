/**
 * User-Based Rate Limiting (JWT Token)
 *
 * Features:
 * - Rate limiting by authenticated user ID
 * - Different limits for different user roles
 * - Support for API key and JWT token identification
 * - Per-user quota tracking
 * - Usage statistics per user
 */

import { NextRequest } from 'next/server'
import { jwtVerify } from 'jose'
import { logger } from '@/lib/logger'

// ============================================
// Types
// ============================================

export interface UserRateLimitConfig {
  windowMs: number
  maxRequests: number
  role?: string
}

export interface UserRateLimitEntry {
  count: number
  windowStart: number
  windowMs?: number
  role?: string
  userId: string
}

// ============================================
// Constants
// ============================================

// Role-based rate limits. Each entry carries its own role so callers can
// echo the effective role back without re-deriving it from the request.
const ROLE_BASED_LIMITS: Record<string, UserRateLimitConfig> = {
  admin: { windowMs: 60 * 1000, maxRequests: 1000, role: 'admin' },
  moderator: { windowMs: 60 * 1000, maxRequests: 500, role: 'moderator' },
  user: { windowMs: 60 * 1000, maxRequests: 60, role: 'user' },
  guest: { windowMs: 60 * 1000, maxRequests: 30, role: 'guest' },
  agent: { windowMs: 60 * 1000, maxRequests: 200, role: 'agent' },
  worker: { windowMs: 60 * 1000, maxRequests: 100, role: 'worker' },
  executor: { windowMs: 60 * 1000, maxRequests: 80, role: 'executor' },
}

// In-memory store for user-based rate limiting
const userRateLimitStore = new Map<string, UserRateLimitEntry>()

// ============================================
// Utility Functions
// ============================================

/**
 * Extract user ID from JWT token
 */
export async function getUserIdFromToken(
  token: string
): Promise<{ userId: string; role?: string } | null> {
  try {
    // T620: 与 src/lib/auth/jwt.ts 对齐——无密钥时拒绝验签（返回 null 走匿名限流），
    // 禁止用硬编码 'fallback-secret' 兜底（否则攻击者可用公开密钥伪造 token 冒充任意 userId）。
    const rawSecret = process.env.JWT_SECRET || process.env.AGENT_ENCRYPTION_SECRET
    if (!rawSecret) {
      logger.warn('JWT_SECRET/AGENT_ENCRYPTION_SECRET not configured; cannot verify token')
      return null
    }
    const secret = new TextEncoder().encode(rawSecret)

    const { payload } = await jwtVerify(token, secret, {
      issuer: process.env.JWT_ISSUER || '7zi-api',
      // 对齐 src/lib/auth/jwt.ts verify() 的 audience 校验：只验 issuer
      // 不验 audience 时，为其他系统签发、aud 不符的同密钥 token 也能
      // 在这里拿到 userId 身份（跨服务复用绕过）。
      audience: process.env.JWT_AUDIENCE || '7zi-users',
    })

    // Try different payload structures
    const userId = (payload.userId || payload.sub || payload.id) as string | undefined
    const role =
      (payload as { role?: string }).role || (payload as { user?: { role?: string } }).user?.role

    if (!userId) {
      return null
    }

    return { userId, role: (role as string | undefined) || undefined }
  } catch (error) {
    logger.debug('Failed to verify JWT token', { error })
    return null
  }
}

/**
 * Extract user ID from API key header
 */
export function getUserIdFromApiKey(request: NextRequest): string | null {
  // Check for Bearer token
  const authHeader = request.headers.get('authorization')
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7)

    // Check if it's an API key format
    if (token.startsWith('sk_agent_')) {
      // For API keys, we'd need to look up the user ID
      // This is a simplified version - in production, query the database
      return token.substring(9) // Extract unique part for now
    }

    // It's a JWT, handled separately — fall through to the X-API-Key
    // check below instead of returning null here. 旧实现在此早返回 null，
    // 导致请求同时带 Bearer JWT 与 X-API-Key 时后者永远读不到，
    // getUserIdentifier 在 JWT 验签失败后也无法回退到 API Key 身份。
  }

  // Check for X-API-Key header (must be reachable even without Authorization)
  const apiKey = request.headers.get('x-api-key')
  if (apiKey) {
    return apiKey.startsWith('sk_agent_') ? apiKey.substring(9) : apiKey
  }

  return null
}

/**
 * Get user identifier from request
 * Priority: JWT token > API key > null
 */
export async function getUserIdentifier(request: NextRequest): Promise<{
  userId: string | null
  role?: string
  source: 'jwt' | 'apikey' | 'none'
}> {
  // Try JWT token first
  const authHeader = request.headers.get('authorization')
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7)

    // Check if it's an API key
    if (token.startsWith('sk_agent_')) {
      return {
        userId: getUserIdFromApiKey(request),
        source: 'apikey',
      }
    }

    // It's a JWT token
    const jwtResult = await getUserIdFromToken(token)
    if (jwtResult) {
      return {
        userId: jwtResult.userId,
        role: jwtResult.role,
        source: 'jwt',
      }
    }
  }

  // Try X-API-Key header
  const apiKey = request.headers.get('x-api-key')
  if (apiKey && apiKey.startsWith('sk_agent_')) {
    return {
      userId: getUserIdFromApiKey(request),
      source: 'apikey',
    }
  }

  // No user identifier found
  return { userId: null, source: 'none' }
}

/**
 * Get rate limit config for a user based on role
 */
export function getUserRateLimitConfig(role?: string): UserRateLimitConfig {
  if (role && ROLE_BASED_LIMITS[role]) {
    return { ...ROLE_BASED_LIMITS[role] }
  }

  // Unknown/no role falls back to the plain user quota without claiming a role.
  const fallback = ROLE_BASED_LIMITS.user
  return { windowMs: fallback.windowMs, maxRequests: fallback.maxRequests }
}

/**
 * Check user rate limit
 */
export function checkUserRateLimit(
  userId: string,
  role?: string,
  customConfig?: Partial<UserRateLimitConfig>
): {
  allowed: boolean
  remaining: number
  resetTime: number
  limit: number
} {
  const config = customConfig
    ? { ...getUserRateLimitConfig(role), ...customConfig }
    : getUserRateLimitConfig(role)
  const now = Date.now()

  // maxRequests<=0 表示不放行任何请求：首个请求也必须拒绝，且不建计数条目
  // （建了 count=1 的条目会被状态查询误报为「已有 1 次请求」）。
  if (config.maxRequests <= 0) {
    return {
      allowed: false,
      remaining: 0,
      resetTime: now + config.windowMs,
      limit: config.maxRequests,
    }
  }

  const entry = userRateLimitStore.get(userId)

  if (!entry) {
    // First request in window
    const newEntry: UserRateLimitEntry = {
      count: 1,
      windowStart: now,
      windowMs: config.windowMs,
      role,
      userId,
    }
    userRateLimitStore.set(userId, newEntry)

    return {
      allowed: true,
      remaining: config.maxRequests - 1,
      resetTime: now + config.windowMs,
      limit: config.maxRequests,
    }
  }

  // Check if window has expired
  if (now - entry.windowStart >= config.windowMs) {
    // Reset window
    entry.count = 1
    entry.windowStart = now
    entry.windowMs = config.windowMs
    entry.role = role

    return {
      allowed: true,
      remaining: config.maxRequests - 1,
      resetTime: now + config.windowMs,
      limit: config.maxRequests,
    }
  }

  // Check if limit exceeded
  if (entry.count >= config.maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      resetTime: entry.windowStart + config.windowMs,
      limit: config.maxRequests,
    }
  }

  // Increment counter
  entry.count++

  return {
    allowed: true,
    remaining: config.maxRequests - entry.count,
    resetTime: entry.windowStart + config.windowMs,
    limit: config.maxRequests,
  }
}

/**
 * Get user rate limit status
 */
export function getUserRateLimitStatus(userId: string): {
  count: number
  remaining: number
  resetTime: number | null
  role?: string
} | null {
  const entry = userRateLimitStore.get(userId)

  if (!entry) {
    return null
  }

  const now = Date.now()
  const elapsed = now - entry.windowStart

  // Expiry must use the window the entry was actually created with — a
  // custom short window (e.g. 50ms) must not be judged against the 60s
  // role default, otherwise expired entries are reported as active.
  const config = getUserRateLimitConfig(entry.role)
  const effectiveWindowMs = entry.windowMs ?? config.windowMs
  if (elapsed >= effectiveWindowMs) {
    userRateLimitStore.delete(userId)
    return null
  }

  return {
    count: entry.count,
    remaining: Math.max(0, config.maxRequests - entry.count),
    resetTime: entry.windowStart + effectiveWindowMs,
    role: entry.role,
  }
}

/**
 * Clear user rate limit
 */
export function clearUserRateLimit(userId: string): void {
  userRateLimitStore.delete(userId)
}

/**
 * Clear all user rate limits
 */
export function clearAllUserRateLimits(): void {
  userRateLimitStore.clear()
}

/**
 * Get user rate limit statistics
 */
export function getUserRateLimitStats(): {
  totalUsers: number
  totalRequests: number
  roleBreakdown: Record<string, { count: number; requests: number }>
} {
  const roleBreakdown: Record<string, { count: number; requests: number }> = {}
  let totalRequests = 0

  for (const entry of userRateLimitStore.values()) {
    const role = entry.role || 'unknown'
    if (!roleBreakdown[role]) {
      roleBreakdown[role] = { count: 0, requests: 0 }
    }

    roleBreakdown[role].count++
    roleBreakdown[role].requests += entry.count
    totalRequests += entry.count
  }

  return {
    totalUsers: userRateLimitStore.size,
    totalRequests,
    roleBreakdown,
  }
}

/**
 * Clean up expired user rate limit entries
 */
export function cleanupUserRateLimits(): void {
  const now = Date.now()
  const keysToDelete: string[] = []

  for (const [userId, entry] of userRateLimitStore.entries()) {
    const config = getUserRateLimitConfig(entry.role)
    const effectiveWindowMs = entry.windowMs ?? config.windowMs
    if (now - entry.windowStart >= effectiveWindowMs) {
      keysToDelete.push(userId)
    }
  }

  for (const key of keysToDelete) {
    userRateLimitStore.delete(key)
  }

  if (keysToDelete.length > 0) {
    logger.debug(`Cleaned up ${keysToDelete.length} user rate limit entries`)
  }
}

// ============================================
// Periodic Cleanup
// ============================================

let cleanupIntervalId: NodeJS.Timeout | null = null

export function startUserRateLimitCleanup(intervalMs: number = 5 * 60 * 1000): void {
  if (cleanupIntervalId) {
    clearInterval(cleanupIntervalId)
  }

  cleanupIntervalId = setInterval(() => {
    cleanupUserRateLimits()
  }, intervalMs)

  logger.info(`Started user rate limit cleanup (interval: ${intervalMs}ms)`)
}

export function stopUserRateLimitCleanup(): void {
  if (cleanupIntervalId) {
    clearInterval(cleanupIntervalId)
    cleanupIntervalId = null
    logger.info('Stopped user rate limit cleanup')
  }
}

// Auto-start in production
if (process.env.NODE_ENV === 'production') {
  startUserRateLimitCleanup()
}
