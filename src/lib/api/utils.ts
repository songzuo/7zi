/**
 * @fileoverview API Utilities
 * @description Shared utility functions for API routes - validation, cookies, response formatting
 */

import { NextResponse } from 'next/server'

import { API_MAX_OFFSET, parseBoundedIntParam } from './pagination'

/**
 * Email validation regex
 */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Password strength requirements
 */
export interface PasswordStrengthResult {
  isValid: boolean
  errors: string[]
}

/**
 * Validate email address format
 */
export function validateEmail(email: string): boolean {
  return EMAIL_REGEX.test(email)
}

/**
 * Validate password strength
 * Requirements:
 * - At least 8 characters long
 * - Contains at least one uppercase letter
 * - Contains at least one lowercase letter
 * - Contains at least one number
 */
export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const errors: string[] = []

  if (password.length < 8) {
    errors.push('Password must be at least 8 characters long')
  }

  if (!/[A-Z]/.test(password)) {
    errors.push('Password must contain at least one uppercase letter')
  }

  if (!/[a-z]/.test(password)) {
    errors.push('Password must contain at least one lowercase letter')
  }

  if (!/[0-9]/.test(password)) {
    errors.push('Password must contain at least one number')
  }

  return {
    isValid: errors.length === 0,
    errors,
  }
}

/**
 * Set authentication cookies on a response
 *
 * @param response - The NextResponse object
 * @param token - Access token (JWT)
 * @param refreshToken - Refresh token (optional)
 * @param rememberMe - Whether to use long-lived refresh token
 */
export function setAuthCookies(
  response: NextResponse,
  token: string,
  refreshToken?: string,
  rememberMe: boolean = false
): void {
  const isProduction = process.env.NODE_ENV === 'production'

  // Set access token cookie (1 hour) - Use strict for enhanced CSRF protection
  response.cookies.set('auth_token', token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    maxAge: 3600, // 1 hour
    path: '/',
  })

  // Set refresh token cookie if provided - Use strict for sensitive token
  if (refreshToken) {
    const refreshMaxAge = rememberMe ? 86400 * 7 : 3600 * 2 // 7 days if rememberMe, else 2 hours
    response.cookies.set('refresh_token', refreshToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      maxAge: refreshMaxAge,
      path: '/',
    })
  }
}

/**
 * Clear authentication cookies from a response
 *
 * @param response - The NextResponse object
 */
export function clearAuthCookies(response: NextResponse): void {
  response.cookies.delete('auth_token')
  response.cookies.delete('refresh_token')
}

/**
 * Standard success response format
 *
 * @param data - The response data
 * @param statusCode - HTTP status code (default: 200)
 */
export function createSuccessResponse<T>(
  data: T,
  statusCode: number = 200
): NextResponse<{ success: true; data: T; timestamp: string }> {
  return NextResponse.json(
    {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    },
    { status: statusCode }
  )
}

/**
 * Create success response with pagination metadata
 *
 * @param data - The response data array
 * @param pagination - Pagination metadata
 * @param statusCode - HTTP status code (default: 200)
 */
export function createPaginatedSuccessResponse<T>(
  data: T[],
  pagination: {
    page: number
    per_page: number
    total: number
    total_pages?: number
  },
  statusCode: number = 200
): NextResponse<{
  success: true
  data: { items: T[]; pagination: typeof pagination }
  timestamp: string
}> {
  const total_pages = pagination.total_pages ?? Math.ceil(pagination.total / pagination.per_page)

  return NextResponse.json(
    {
      success: true,
      data: {
        items: data,
        pagination: { ...pagination, total_pages },
      },
      timestamp: new Date().toISOString(),
    },
    { status: statusCode }
  )
}

/** 分页默认值（当 defaultPerPage 非法时回退）。 */
const FALLBACK_DEFAULT_PER_PAGE = 20

/** 分页上限默认值（当 maxPerPage 非法时回退）。 */
const FALLBACK_MAX_PER_PAGE = 100

/**
 * Parse pagination parameters from request URL
 *
 * 统一语义基准：src/lib/api/pagination.ts（parseBoundedIntParam）。
 * - page：缺失 / 空串 / 纯空白 / 非数字 / 非有限值（NaN, ±Infinity）-> 1；
 *   否则向零截断为整数并钳制到 [1, API_MAX_OFFSET]（100_000）。
 * - per_page：缺失 / 非法 -> defaultPerPage；否则向零截断为整数并钳制到 [1, maxPerPage]。
 * - 带尾随垃圾的数字串（如 "10abc"）按非法处理（Number() 全串语义，不再是 parseInt 的前缀语义）。
 * - defaultPerPage / maxPerPage 本身非法（NaN / 非有限 / < 1）时防御性回退：
 *   defaultPerPage -> 20，maxPerPage -> 100。
 * - 返回值永远是有限数字，绝不为 NaN。
 *
 * @param url - The request URL
 * @param defaultPerPage - Default items per page (default: 20)
 * @param maxPerPage - Maximum items per page (default: 100)
 */
export function parsePaginationParams(
  url: URL,
  defaultPerPage: number = FALLBACK_DEFAULT_PER_PAGE,
  maxPerPage: number = FALLBACK_MAX_PER_PAGE
): { page: number; per_page: number } {
  const safeMaxPerPage =
    Number.isFinite(maxPerPage) && maxPerPage >= 1
      ? Math.trunc(maxPerPage)
      : FALLBACK_MAX_PER_PAGE
  const safeDefaultPerPage =
    Number.isFinite(defaultPerPage) && defaultPerPage >= 1
      ? Math.trunc(defaultPerPage)
      : FALLBACK_DEFAULT_PER_PAGE

  const page = parseBoundedIntParam(url.searchParams.get('page'), {
    defaultValue: 1,
    min: 1,
    max: API_MAX_OFFSET,
  })

  const per_page = parseBoundedIntParam(url.searchParams.get('per_page'), {
    defaultValue: Math.min(safeDefaultPerPage, safeMaxPerPage),
    min: 1,
    max: safeMaxPerPage,
  })

  return { page, per_page }
}

/**
 * Create a simple success response (no data wrapper)
 * Use sparingly - prefer createSuccessResponse for consistency
 *
 * @param statusCode - HTTP status code (default: 200)
 */
export function createSimpleSuccessResponse(
  statusCode: number = 200
): NextResponse<{ success: true; timestamp: string }> {
  return NextResponse.json(
    {
      success: true,
      timestamp: new Date().toISOString(),
    },
    { status: statusCode }
  )
}

/**
 * Create an error response
 *
 * @param error - The error object or message
 * @param statusCode - HTTP status code (default: 500)
 */
export function createErrorResponse(
  error: Error | string | Record<string, unknown>,
  statusCode: number = 500
): NextResponse<{ success: false; error: { message: string; code?: string }; timestamp: string }> {
  const message =
    typeof error === 'string' ? error : error instanceof Error ? error.message : 'Unknown error'
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : undefined

  return NextResponse.json(
    {
      success: false,
      error: {
        message,
        code,
      },
      timestamp: new Date().toISOString(),
    },
    { status: statusCode }
  )
}
