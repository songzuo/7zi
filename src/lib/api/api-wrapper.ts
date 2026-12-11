/**
 * @fileoverview API Handler Wrappers
 * @description Unified wrappers for Next.js API route handlers:
 * - Request ID tracking
 * - Structured success / error logging
 * - User-friendly (localized) error messages
 * - Optional timeout + retry
 * - Enhanced error responses
 */

import { NextResponse } from 'next/server'
import { generateRequestId } from './api-logger'
import {
  logApiError,
  logApiSuccess,
  createApiContext as createLogContext,
  type ErrorLogContext,
} from './error-logger'
import {
  ApiErrorType,
  EnhancedApiError,
  createEnhancedErrorResponse,
} from './enhanced-error-handler'
import { getUserFriendlyError, type SupportedLocale } from './user-messages'
import { ErrorType } from './error-types'

/**
 * Configuration accepted by every enhanced wrapper.
 */
export interface ApiWrapperConfig {
  /** Request timeout in milliseconds. `0` disables the timeout. Default: 30000 */
  timeout?: number
  /** Retry the handler when a retryable error occurs. Default: false */
  retry?: boolean
  /** Whether success / error logging is enabled. Default: true */
  logError?: boolean
  /** Locale used for user-friendly error messages. Default: 'zh' */
  locale?: SupportedLocale
}

/**
 * Fully resolved configuration (defaults applied).
 */
export type ResolvedApiWrapperConfig = Required<ApiWrapperConfig>

/**
 * Default API wrapper configuration
 */
export const DEFAULT_API_WRAPPER_CONFIG: ResolvedApiWrapperConfig = {
  timeout: 30000,
  retry: false,
  logError: true,
  locale: 'zh',
}

/**
 * How many times a retryable failure is retried (on top of the first attempt).
 */
const MAX_RETRY_ATTEMPTS = 2

/**
 * Local development-mode probe.
 *
 * NOTE: the codebase does not export an `isDevelopment` helper from
 * `src/lib/utils/env.ts` (verified via grep), so the probe lives here.
 */
export function isDevelopment(): boolean {
  return process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'
}

/**
 * Map an {@link ApiErrorType} onto the {@link ErrorType} enum used by the
 * user-message catalogue. `NETWORK_ERROR` / `TIMEOUT` have no direct
 * counterpart and degrade to `SERVICE_UNAVAILABLE` / `INTERNAL`.
 */
function toErrorType(type: ApiErrorType | string): ErrorType {
  switch (type) {
    case ApiErrorType.VALIDATION:
      return ErrorType.VALIDATION
    case ApiErrorType.NOT_FOUND:
      return ErrorType.NOT_FOUND
    case ApiErrorType.UNAUTHORIZED:
      return ErrorType.UNAUTHORIZED
    case ApiErrorType.FORBIDDEN:
      return ErrorType.FORBIDDEN
    case ApiErrorType.RATE_LIMIT:
      return ErrorType.RATE_LIMIT
    case ApiErrorType.BAD_REQUEST:
      return ErrorType.BAD_REQUEST
    case ApiErrorType.SERVICE_UNAVAILABLE:
      return ErrorType.SERVICE_UNAVAILABLE
    case ApiErrorType.CONFLICT:
      return ErrorType.CONFLICT
    default:
      return ErrorType.INTERNAL
  }
}

/**
 * Resolve the concrete error type of an arbitrary thrown value.
 */
function resolveErrorType(error: unknown): ApiErrorType {
  if (error instanceof EnhancedApiError) {
    return error.type
  }
  if (error && typeof error === 'object' && 'type' in error) {
    const raw = (error as { type?: unknown }).type
    if (typeof raw === 'string' && raw in ApiErrorType) {
      return raw as ApiErrorType
    }
  }
  return ApiErrorType.INTERNAL
}

/**
 * Decide whether the failure is worth another attempt.
 * Timeouts are never retried (the handler may still be running).
 */
function isRetryableError(error: unknown): boolean {
  if (error instanceof EnhancedApiError) {
    return error.retryable && error.type !== ApiErrorType.TIMEOUT
  }
  if (!(error instanceof Error)) return false
  const message = error.message.toLowerCase()
  return message.includes('network') || message.includes('fetch')
}

/**
 * Normalize any thrown value into an `Error` instance.
 */
function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

/**
 * Merge the caller supplied configuration with the defaults.
 */
export function resolveApiWrapperConfig(config?: ApiWrapperConfig): ResolvedApiWrapperConfig {
  return { ...DEFAULT_API_WRAPPER_CONFIG, ...(config || {}) }
}

/**
 * Run the handler with the configured timeout applied.
 */
async function runWithTimeout(
  handler: (request: Request, config: ResolvedApiWrapperConfig) => Promise<NextResponse<unknown>>,
  request: Request,
  config: ResolvedApiWrapperConfig
): Promise<NextResponse<unknown>> {
  if (!config.timeout || config.timeout <= 0) {
    return handler(request, config)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new EnhancedApiError(
          ApiErrorType.TIMEOUT,
          `Request timed out after ${config.timeout}ms`,
          504
        )
      )
    }, config.timeout)
  })

  try {
    return await Promise.race([handler(request, config), timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Invoke the handler, retrying retryable failures when enabled.
 */
async function invokeHandler(
  handler: (request: Request, config: ResolvedApiWrapperConfig) => Promise<NextResponse<unknown>>,
  request: Request,
  config: ResolvedApiWrapperConfig
): Promise<NextResponse<unknown>> {
  let lastError: unknown
  const maxAttempts = config.retry ? MAX_RETRY_ATTEMPTS + 1 : 1

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await runWithTimeout(handler, request, config)
    } catch (error) {
      lastError = error
      if (!config.retry || !isRetryableError(error) || attempt === maxAttempts - 1) {
        throw error
      }
    }
  }

  throw lastError
}

/**
 * Build the log context for a request.
 */
function buildLogContext(
  request: Request,
  requestId: string,
  duration: number,
  extra?: Record<string, unknown>
): ErrorLogContext {
  const base = createLogContext(request, { requestId })
  return {
    ...base,
    duration,
    ...(extra || {}),
  }
}

/**
 * API Handler with Enhanced Error Handling
 *
 * This wrapper provides unified error handling for API routes with:
 * - Request ID tracking
 * - Error logging
 * - User-friendly messages (see `withEnhancedApiHandlerWithMessages`)
 * - Retry mechanism
 * - Timeout handling
 * - Enhanced error responses
 *
 * @example
 * export const GET = withApiHandler(async (request) => {
 *   // Your handler logic here
 *   return successResponse(data);
 * });
 */
export function withApiHandler(
  handler: (
    request: Request,
    config?: ApiWrapperConfig
  ) => Promise<NextResponse<unknown>>,
  config?: ApiWrapperConfig
): (request: Request) => Promise<NextResponse<unknown>> {
  return async (request: Request) => {
    const requestId = generateRequestId()
    const resolvedConfig = resolveApiWrapperConfig(config)
    const startTime = Date.now()

    try {
      const response = await invokeHandler(handler, request, resolvedConfig)

      // Log success if enabled
      if (resolvedConfig.logError) {
        logApiSuccess(buildLogContext(request, requestId, Date.now() - startTime), response.status)
      }

      return response
    } catch (error) {
      const duration = Date.now() - startTime

      // Log error if enabled
      if (resolvedConfig.logError) {
        logApiError(
          toError(error),
          buildLogContext(request, requestId, duration, {
            metadata: { requestId, errorType: resolveErrorType(error) },
          })
        )
      }

      // Enhanced error handling
      const response = await createEnhancedErrorResponse(toError(error), undefined, undefined)

      return response
    }
  }
}

/**
 * Enhanced API Handler with Retry and Timeout
 *
 * Same contract as {@link withApiHandler} but error logging is delegated to
 * the enhanced error response (no `logApiError` call).
 */
export function withEnhancedApiHandler(
  handler: (
    request: Request,
    config?: ApiWrapperConfig
  ) => Promise<NextResponse<unknown>>,
  config?: ApiWrapperConfig
): (request: Request) => Promise<NextResponse<unknown>> {
  return async (request: Request) => {
    const requestId = generateRequestId()
    const resolvedConfig = resolveApiWrapperConfig(config)
    const startTime = Date.now()

    try {
      const response = await invokeHandler(handler, request, resolvedConfig)

      // Log success if enabled
      if (resolvedConfig.logError) {
        logApiSuccess(buildLogContext(request, requestId, Date.now() - startTime), response.status)
      }

      return response
    } catch (error) {
      const duration = Date.now() - startTime

      // Enhanced error handling
      const response = await createEnhancedErrorResponse(toError(error), undefined, undefined)

      return response
    }
  }
}

/**
 * Enhanced API Handler with Error Logging and User Messages
 *
 * On failure the response body is enriched with a localized, user friendly
 * description of the error (`error.userFriendly`).
 */
export function withEnhancedApiHandlerWithMessages(
  handler: (
    request: Request,
    config?: ApiWrapperConfig
  ) => Promise<NextResponse<unknown>>,
  config?: ApiWrapperConfig
): (request: Request) => Promise<NextResponse<unknown>> {
  return async (request: Request) => {
    const requestId = generateRequestId()
    const resolvedConfig = resolveApiWrapperConfig(config)
    const startTime = Date.now()

    try {
      const response = await invokeHandler(handler, request, resolvedConfig)

      // Log success if enabled
      if (resolvedConfig.logError) {
        logApiSuccess(buildLogContext(request, requestId, Date.now() - startTime), response.status)
      }

      return response
    } catch (error) {
      const duration = Date.now() - startTime
      const errorInstance = toError(error)

      // Enhanced error handling with user messages
      const errorContext = buildLogContext(request, requestId, duration, {
        metadata: { requestId, errorType: resolveErrorType(error) },
      })

      if (resolvedConfig.logError) {
        logApiError(errorInstance, errorContext)
      }

      // Get user-friendly error messages
      const userError = await getUserFriendlyError(
        toErrorType(resolveErrorType(error)),
        resolvedConfig.locale
      )

      // Enhanced error response with user-friendly messages
      const response = await createEnhancedErrorResponse(errorInstance, undefined, undefined)

      // Add user-friendly error information to the response payload
      const body = (await response.json()) as Record<string, unknown>
      const errorBody = (body.error || {}) as Record<string, unknown>
      const enriched = {
        ...body,
        error: {
          ...errorBody,
          userFriendly: {
            message: userError.message,
            action: userError.action,
            ...(userError.help ? { help: userError.help } : {}),
          },
        },
      }

      return NextResponse.json(enriched, {
        status: response.status,
        headers: response.headers,
      })
    }
  }
}

/**
 * Simple API Handler with Basic Error Handling
 *
 * Success is passed through untouched; any exception becomes
 * `500 { error: 'Internal Server Error' }`.
 */
export function withSimpleApiHandler(
  handler: (request: Request) => Promise<NextResponse<unknown>>
): (request: Request) => Promise<NextResponse<unknown>> {
  return async (request: Request) => {
    generateRequestId()

    const startTime = Date.now()

    try {
      const response = await handler(request)
      return response
    } catch (error) {
      void startTime
      void error
      return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
    }
  }
}

/**
 * Create a standardized success API response
 */
export function createApiSuccessResponse<T>(
  data: T,
  status: number = 200,
  headers?: Record<string, string>
): NextResponse {
  return NextResponse.json(
    {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    },
    {
      status,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
    }
  )
}

/**
 * Create a standardized error API response
 */
export function createApiErrorResponse(
  error: Error | string,
  status: number = 500,
  headers?: Record<string, string>
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: typeof error === 'string' ? error : error.message,
      timestamp: new Date().toISOString(),
    },
    {
      status,
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
    }
  )
}

/**
 * Create API context from request
 */
export function createApiContext(request: Request): Record<string, unknown> {
  return {
    url: request.url,
    method: request.method,
    headers: Object.fromEntries(request.headers.entries()),
    timestamp: new Date().toISOString(),
  }
}
