/**
 * @fileoverview API Validation Schemas
 * @description Zod schemas for request parameter validation across all API routes
 */

import { z } from 'zod'
import { createValidationError } from './error-handler'
import type { NextResponse } from 'next/server'

/**
 * Common validation schemas
 */

/**
 * Email validation schema
 */
export const emailSchema = z
  .string()
  .min(1, 'Email is required')
  .max(255, 'Email is too long')
  .email('Invalid email format')

/**
 * Password validation schema
 * Requirements:
 * - At least 8 characters
 * - At least one uppercase letter
 * - At least one lowercase letter
 * - At least one number
 */
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password is too long')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')

/**
 * Boolean query-param schema.
 *
 * `z.coerce.boolean()` cannot be used for query strings: Boolean('false') is
 * true in JavaScript, so `?include_metrics=false` would enable metrics.
 * Accept only real booleans and the explicit string forms 'true'/'false'/'1'/'0'.
 */
export const booleanQuerySchema = z.preprocess(input => {
  if (typeof input !== 'string') return input
  if (input === 'true' || input === '1') return true
  if (input === 'false' || input === '0') return false
  return input // let z.boolean() reject arbitrary strings such as 'invalid'
}, z.boolean())

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})?$/

function isRealCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const d = new Date(Date.UTC(year, month - 1, day))
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day
}

/**
 * Accept a plain ISO date (`YYYY-MM-DD`) or an ISO 8601 datetime, rejecting
 * impossible calendar dates (e.g. `2024-13-45`) that `Date.parse` would roll over.
 */
export function isValidDateString(value: string): boolean {
  const dateOnly = DATE_ONLY_RE.exec(value)
  if (dateOnly) {
    return isRealCalendarDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]))
  }

  const dateTime = ISO_DATETIME_RE.exec(value)
  if (!dateTime) return false
  if (!isRealCalendarDate(Number(dateTime[1]), Number(dateTime[2]), Number(dateTime[3]))) {
    return false
  }
  const hour = Number(dateTime[4])
  const minute = Number(dateTime[5])
  const second = dateTime[6] === undefined ? 0 : Number(dateTime[6])
  return hour <= 23 && minute <= 59 && second <= 60 && !Number.isNaN(Date.parse(value))
}

export const dateStringSchema = z
  .string()
  .refine(value => isValidDateString(value), {
    message: 'Invalid date string: expected an ISO date or ISO 8601 datetime',
  })

/**
 * Default GitHub owner/repo. The environment is read at parse time (not module
 * load time) so NEXT_PUBLIC_GITHUB_OWNER / _REPO overrides and tests stubbing
 * the environment after import both take effect.
 */
export const DEFAULT_GITHUB_OWNER = 'songzhuo'
export const DEFAULT_GITHUB_REPO = 'openclaw-workspace'

export function resolveGitHubOwner(): string {
  return process.env.NEXT_PUBLIC_GITHUB_OWNER?.trim() || DEFAULT_GITHUB_OWNER
}

export function resolveGitHubRepo(): string {
  return process.env.NEXT_PUBLIC_GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO
}

const pageField = z.coerce.number().int().min(1).default(1)
const perPageField = (fallback: number) =>
  z.coerce.number().int().min(1).max(100).default(fallback)

/**
 * Pagination schema. Generic callers default to 20 items per page; the GitHub
 * query schemas below override per_page to GitHub's 30 via .extend().
 */
export const paginationSchema = z.object({
  page: pageField,
  per_page: perPageField(20),
})

// GitHub owner/repo 允许字符：owner 为登录名（字母数字与连字符），
// repo 允许字母、数字、点、下划线与连字符。排除 / ? # % 空格等路径/查询
// 结构字符，防止拼入上游 URL 时撑破 /repos/{owner}/{repo}/... 结构（#6）。
export const GITHUB_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/
export const GITHUB_REPO_RE = /^[A-Za-z0-9._-]+$/

/**
 * Owner and repository schema. Missing owner/repo fall back to the public
 * defaults resolved at parse time; explicitly empty values are still rejected.
 */
export const ownerRepoSchema = z.object({
  owner: z
    .string()
    .min(1)
    .max(100)
    .regex(GITHUB_OWNER_RE, 'owner 只允许字母、数字与连字符，且不能以连字符开头或结尾')
    .default(resolveGitHubOwner),
  repo: z
    .string()
    .min(1)
    .max(100)
    .regex(GITHUB_REPO_RE, 'repo 只允许字母、数字、点、下划线与连字符')
    .refine((value) => value !== '.' && value !== '..', { message: 'repo 不能是 . 或 ..' })
    .default(resolveGitHubRepo),
})

/**
 * GitHub API validation schemas
 */
export const githubCommitsQuerySchema = paginationSchema
  .merge(ownerRepoSchema)
  .extend({
    // GitHub list endpoints default to 30 items per page.
    per_page: perPageField(30),
    sha: z.string().optional(),
    path: z.string().optional(),
    since: dateStringSchema.optional(),
    until: dateStringSchema.optional(),
  })

export const githubIssuesQuerySchema = paginationSchema
  .merge(ownerRepoSchema)
  .extend({
    per_page: perPageField(30),
    state: z.enum(['open', 'closed', 'all']).default('all'),
    labels: z.string().optional(),
    sort: z.enum(['created', 'updated', 'comments']).default('created'),
    direction: z.enum(['asc', 'desc']).default('desc'),
    since: dateStringSchema.optional(),
  })

/**
 * Status API validation schemas
 */
export const statusQuerySchema = z.object({
  format: z.enum(['json', 'compact']).default('json'),
  include_metrics: booleanQuerySchema.default(true),
})

/**
 * Health API validation schemas
 */
export const healthQuerySchema = z.object({
  detailed: booleanQuerySchema.default(false),
  checks: z.string().optional(), // Comma-separated list of checks to run
})

/**
 * Database API validation schemas
 */
export const databaseActionSchema = z.object({
  action: z.enum(['stats', 'health', 'optimize', 'backup']),
})

/**
 * A2A JSON-RPC validation schemas
 */
export const jsonRpcVersionSchema = z.literal('2.0')

export const jsonRpcRequestSchema = z.object({
  jsonrpc: jsonRpcVersionSchema,
  method: z.string().min(1),
  params: z.unknown().optional(),
  id: z.union([z.string(), z.number()]).optional(),
})

export const jsonRpcBatchRequestSchema = z.array(jsonRpcRequestSchema).min(1)

export const jsonRpcResponseSchema = z.object({
  jsonrpc: jsonRpcVersionSchema,
  result: z.unknown().optional(),
  error: z
    .object({
      code: z.number(),
      message: z.string(),
      data: z.unknown().optional(),
    })
    .optional(),
  id: z.union([z.string(), z.number(), z.null()]),
})

/**
 * CSRF validation schemas
 */
export const csrfTokenSchema = z.object({
  csrfToken: z.string().length(64), // 32 bytes = 64 hex chars
})

/**
 * Response validation schemas
 */
export const successResponseSchema = <T>(dataSchema: z.ZodType<T>) =>
  z.object({
    success: z.literal(true),
    data: dataSchema,
    timestamp: z.iso.datetime(),
  })

export const paginatedResponseSchema = <T>(itemSchema: z.ZodType<T>) =>
  successResponseSchema(
    z.object({
      items: z.array(itemSchema),
      pagination: z.object({
        page: z.number(),
        per_page: z.number(),
        total: z.number(),
        total_pages: z.number(),
      }),
    })
  )

/**
 * Helper functions
 */

/**
 * Validate query parameters against a schema
 */
export function validateQuery<T>(
  searchParams: URLSearchParams,
  schema: z.ZodType<T>
): { success: true; data: T } | { success: false; errors: z.ZodError } {
  const params: Record<string, string | string[]> = {}

  searchParams.forEach((value, key) => {
    const existing = params[key]
    if (existing) {
      params[key] = Array.isArray(existing) ? [...existing, value] : [existing, value]
    } else {
      params[key] = value
    }
  })

  const result = schema.safeParse(params)

  if (result.success) {
    return { success: true, data: result.data }
  }

  return { success: false, errors: result.error }
}

/**
 * Validate request body against a schema
 */
export function validateBody<T>(
  body: unknown,
  schema: z.ZodType<T>
): { success: true; data: T } | { success: false; errors: z.ZodError } {
  const result = schema.safeParse(body)

  if (result.success) {
    return { success: true, data: result.data }
  }

  return { success: false, errors: result.error }
}

/**
 * Format validation errors for response
 */
export function formatValidationErrors(error: z.ZodError<unknown>): Record<string, string> {
  const errors: Record<string, string> = {}

  error.issues.forEach((err: z.ZodIssue) => {
    const path = err.path.join('.')
    errors[path] = err.message
  })

  return errors
}

/**
 * Create a typed API handler with validation
 */
export function withQueryValidation<T>(
  schema: z.ZodType<T>,
  handler: (validated: T, request: Request) => Promise<NextResponse>
) {
  return async (request: Request): Promise<NextResponse> => {
    const url = new URL(request.url)
    const validation = validateQuery(url.searchParams, schema)

    if (!validation.success) {
      const errors = formatValidationErrors(validation.errors)
      return createValidationError('Invalid query parameters', { fields: errors })
    }

    return handler(validation.data, request)
  }
}
