/**
 * Auth API Route
 *
 * 认证相关 API 端点，包含安全验证、审计日志和速率限制
 */

import { NextRequest } from 'next/server'
import {
  loginSchema,
  registerSchema,
  passwordResetSchema,
  createValidationErrorResponse,
  validateAndSanitizeBody,
} from '@/lib/validation-schemas'
import { AuditLogger } from '@/lib/audit/logger'
import { AuditEventType } from '@/lib/audit/types'
import { getClientIP } from '@/lib/rate-limit/limiter'
import { withRateLimit, RATE_LIMIT_PRESETS } from '@/lib/api-rate-limit'
import { createErrorResponse, createSuccessResponse } from '@/lib/api/error-handler'
import { withCSRF } from '@/lib/middleware/csrf'
import { readJsonBody } from '@/app/api/_lib/read-json-body'

/**
 * POST /api/auth/login - 用户登录
 *
 * 速率限制：5 请求/分钟
 * 注意：登录端点不需要 CSRF 保护（因为还没有会话）
 */
export const POST = withRateLimit(RATE_LIMIT_PRESETS.strict, async (request: NextRequest) => {
  const ipAddress = getClientIP(request)
  const userAgent = request.headers.get('user-agent') || undefined

  try {
    // 解析并验证请求体
    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return createErrorResponse(
        new Error(
          parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
        ),
        400
      )
    }
    const body = parsed.data

    // 使用 nosql 清理类型（假设使用 MongoDB）
    const validationResult = await validateAndSanitizeBody(body, loginSchema, 'nosql')

    if (!validationResult.success) {
      return createValidationErrorResponse(validationResult.errors)
    }

    const { username, password: _password } = validationResult.data

    // 🔒 SECURITY FIX (2026-04-23):
    // Authentication not yet implemented - return 501 to prevent bypass
    // In production, implement proper authentication:
    // 1. Query database for user by username/email
    // 2. Use bcrypt.compare() to verify password hash
    // 3. Return 401 if user not found or password doesn't match
    console.error('[Auth] Login attempted but authentication system not configured')

    // Log failed attempt for security audit
    await AuditLogger.logAuthEvent(AuditEventType.LOGIN_FAILED, {
      username,
      ipAddress,
      userAgent,
      success: false,
      error: 'Authentication not configured',
    })

    return createErrorResponse(new Error('Authentication system not yet configured'), 501)
  } catch (error) {
    // 记录 API 错误
    await AuditLogger.logApiAccess({
      ipAddress,
      path: '/api/auth/login',
      method: 'POST',
      success: false,
      error: error instanceof Error ? error.message : String(error),
    })

    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
})

/**
 * POST /api/auth/register - 用户注册
 *
 * 速率限制：5 请求/分钟
 * 需要 CSRF 保护
 */
export const PUT = withRateLimit(
  RATE_LIMIT_PRESETS.strict,
  withCSRF(async (request: NextRequest) => {
    const ipAddress = getClientIP(request)

    try {
      // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
      const parsed = await readJsonBody<Record<string, unknown>>(request)
      if (!parsed.ok) {
        return createErrorResponse(
          new Error(
            parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
          ),
          400
        )
      }
      const body = parsed.data

      // 使用 nosql 清理类型
      const validationResult = await validateAndSanitizeBody(body, registerSchema, 'nosql')

      if (!validationResult.success) {
        return createValidationErrorResponse(validationResult.errors)
      }

      const { username: _username, email: _email, password: _password } = validationResult.data

      // 🔒 SECURITY FIX (2026-04-23):
      // Registration not yet implemented - return 501
      console.error('[Auth] Registration attempted but system not configured')

      await AuditLogger.logApiAccess({
        ipAddress,
        path: '/api/auth/register',
        method: 'PUT',
        success: false,
        error: 'Registration not configured',
      })

      return createErrorResponse(new Error('Registration system not yet configured'), 501)
    } catch (error) {
      await AuditLogger.logApiAccess({
        ipAddress,
        path: '/api/auth/register',
        method: 'PUT',
        success: false,
        error: error instanceof Error ? error.message : String(error),
      })

      return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
    }
  })
)

/**
 * POST /api/auth/reset-password - 重置密码
 *
 * 速率限制：5 请求/分钟
 */
export const PATCH = withRateLimit(RATE_LIMIT_PRESETS.strict, async (request: NextRequest) => {
  const ipAddress = getClientIP(request)

  try {
    // R323-C：非法 JSON / null / 数组 body 属于客户端输入错误，返回 400 而非 500。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return createErrorResponse(
        new Error(
          parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body'
        ),
        400
      )
    }
    const body = parsed.data

    const validationResult = await validateAndSanitizeBody(body, passwordResetSchema, 'nosql')

    if (!validationResult.success) {
      return createValidationErrorResponse(validationResult.errors)
    }

    const { token: _token, password: _password } = validationResult.data

    // 🔒 SECURITY FIX (2026-04-23):
    // Password reset not yet implemented - return 501
    console.error('[Auth] Password reset attempted but system not configured')

    return createErrorResponse(new Error('Password reset system not yet configured'), 501)
  } catch (error) {
    await AuditLogger.logApiAccess({
      ipAddress,
      path: '/api/auth/reset-password',
      method: 'PATCH',
      success: false,
      error: error instanceof Error ? error.message : String(error),
    })

    return createErrorResponse(error instanceof Error ? error : new Error(String(error)))
  }
})

/**
 * 登出处理器（无服务端会话状态，直接返回成功）
 *
 * 前端 auth-store 的 logout() 是 fire-and-forget：
 * 调用本端点失败也只忽略错误、本地清状态，
 * 因此这里不做鉴权校验，只保证请求有明确的成功响应面。
 */
async function handleLogout(request: NextRequest) {
  const ipAddress = getClientIP(request)
  try {
    await AuditLogger.logApiAccess({
      ipAddress,
      path: '/api/auth/logout',
      method: 'POST',
      success: true,
    })
  } catch {
    // 审计日志失败不应阻断登出
  }
  return createSuccessResponse({ message: 'Logged out successfully' })
}

export const LOGOUT = withRateLimit(RATE_LIMIT_PRESETS.strict, handleLogout)
