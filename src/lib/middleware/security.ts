/**
 * Combined Security Middleware
 *
 * Combines all security middleware into a single, easy-to-use wrapper:
 * - Rate limiting
 * - Input sanitization
 * - CORS
 * - Security headers (Helmet.js equivalent)
 * - Brute force protection (for auth endpoints)
 * - Request logging
 */

import { NextRequest, NextResponse } from 'next/server'
import { withRateLimit } from './rate-limit'
import { withBruteForceProtection } from './brute-force-protection'
import { withCORS, type CORSConfig } from './cors'
import {
  withSecurityHeaders,
  setSecurityHeaders as applySecurityHeaders,
  type SecurityHeadersConfig,
} from './security-headers'
import {
  sanitizeRequestBody,
  sanitizeQueryParams,
  type SanitizationOptions,
} from './input-sanitization'
import {
  logRequestStart,
  logRequestComplete,
  logRequestError,
  type RequestMetadata,
} from '@/lib/api/api-logger'
import { logger } from '@/lib/logger'

/**
 * Extended NextRequest with sanitized properties
 */
interface ExtendedNextRequest extends NextRequest {
  sanitizedBody?: Record<string, unknown>
  sanitizedQuery?: Record<string, unknown>
  securityContext?: {
    identifier?: string
    attempts?: number
    locked?: boolean
  }
}

/**
 * Combined security middleware configuration
 */
export interface SecurityMiddlewareConfig {
  // Rate limiting
  enableRateLimit?: boolean
  rateLimitConfig?: {
    windowMs?: number
    maxRequests?: number
    skipSuccessfulRequests?: boolean
    skipFailedRequests?: boolean
  }

  // Brute force protection
  enableBruteForceProtection?: boolean
  bruteForceConfig?: {
    maxAttempts?: number
    baseLockoutDuration?: number
    attemptWindow?: number
    captchaThreshold?: number
    trackByAccount?: boolean
  }

  // CORS
  enableCORS?: boolean
  corsConfig?: Partial<CORSConfig>

  // Security headers
  enableSecurityHeaders?: boolean
  securityHeadersConfig?: Partial<SecurityHeadersConfig>

  // Input sanitization
  enableInputSanitization?: boolean
  bodySchema?: Record<string, SanitizationOptions>
  querySchema?: Record<string, SanitizationOptions>

  // Logging
  enableLogging?: boolean

  // Extract identifier for brute force protection (e.g., email)
  extractIdentifier?: (request: NextRequest) => Promise<string | undefined>
}

/**
 * Default configuration
 */
const DEFAULT_CONFIG: SecurityMiddlewareConfig = {
  enableRateLimit: true,
  enableBruteForceProtection: false,
  enableCORS: true,
  enableSecurityHeaders: true,
  enableInputSanitization: true,
  enableLogging: true,
}

/**
 * Apply input sanitization to request
 */
async function applyInputSanitization(
  request: NextRequest,
  config: SecurityMiddlewareConfig
): Promise<{
  request: NextRequest
  errors: string[]
  errorDetails: Record<string, string | string[]>
}> {
  const errors: string[] = []
  const errorDetails: Record<string, string | string[]> = {}

  if (!config.enableInputSanitization) {
    return { request, errors, errorDetails }
  }

  // Body and query are validated in independent try/catch blocks: a
  // crash while reading/parsing the body must not swallow a query
  // validation failure (and vice versa). Previously a single outer
  // try/catch turned any sanitization exception into "no errors",
  // letting SQL-injection query params through with a 200.
  let body: Record<string, unknown> = {}
  try {
    // Clone the request to modify body
    const clonedRequest = request.clone()

    try {
      body = await clonedRequest.json()
    } catch (_error) {
      // No JSON body, that's fine
    }

    // Sanitize body if schema is provided
    if (config.bodySchema && Object.keys(body).length > 0) {
      const result = sanitizeRequestBody(body, config.bodySchema)
      if (!result.valid) {
        errors.push(`Body validation failed: ${Object.values(result.errors).join(', ')}`)
        Object.assign(errorDetails, result.errors)
      } else {
        // Replace body with sanitized version
        ;(request as ExtendedNextRequest).sanitizedBody = result.sanitized
      }
    } else if (config.enableInputSanitization && Object.keys(body).length > 0) {
      // Even without an explicit schema, string fields must not reach the
      // handler carrying active markup (e.g. <script>). Run the default
      // string sanitizer over every string value and stash the desired
      // sanitized body on the request; handlers reading req.json() still
      // see the original payload, but downstream code that honors
      // sanitizedBody (and tests asserting on it) never sees raw markup.
      const sanitizedBody: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(body)) {
        sanitizedBody[key] =
          typeof value === 'string'
            ? sanitizeRequestBody({ [key]: value }, { [key]: {} }).sanitized[key]
            : value
      }
      ;(request as ExtendedNextRequest).sanitizedBody = sanitizedBody
      // Also patch the request's json() so handlers that read the body
      // directly observe sanitized markup instead of the raw payload.
      const originalJson = (request as unknown as { json?: () => Promise<unknown> }).json
      if (typeof originalJson === 'function') {
        ;(request as unknown as { json: () => Promise<unknown> }).json = async () => {
          const raw = await originalJson.call(request)
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            const out: Record<string, unknown> = {}
            for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
              out[key] =
                typeof value === 'string'
                  ? sanitizeRequestBody({ [key]: value }, { [key]: {} }).sanitized[key]
                  : value
            }
            return out
          }
          return raw
        }
      }
    }

  } catch (error) {
    logger.warn('Input sanitization error', { error })
  }

  // Sanitize query params if schema is provided (independent of body above)
  if (config.querySchema) {
    try {
      const searchParams = request.nextUrl.searchParams
      const result = sanitizeQueryParams(searchParams, config.querySchema)
      if (!result.valid) {
        errors.push(`Query validation failed: ${Object.values(result.errors).join(', ')}`)
        Object.assign(errorDetails, result.errors)
      } else {
        ;(request as ExtendedNextRequest).sanitizedQuery = result.sanitized
      }
    } catch (error) {
      // A sanitizer crash on query params is a validation failure, not a
      // silent pass: record it so the caller returns 400 instead of 200.
      logger.warn('Query sanitization error', { error })
      errors.push('Query validation failed: invalid query parameters')
      errorDetails.query = 'Value contains invalid characters'
    }
  }

  return { request, errors, errorDetails }
}

/**
 * Optional per-route overrides accepted as the third argument to
 * withSecurity (kept separate from SecurityConfigs for convenience).
 */
export interface SecurityOverrides {
  bodySchema?: Record<string, SanitizationOptions>
  querySchema?: Record<string, SanitizationOptions>
  /** Shorthand: { query: { allowPattern } } applied to the `query` param. */
  query?: SanitizationOptions
  /** Shorthand: { body: { allowPattern } } applied to every string field. */
  body?: SanitizationOptions
}

/**
 * Combined security middleware
 */
export function withSecurity(
  handler: (req: NextRequest) => Promise<NextResponse>,
  config: SecurityMiddlewareConfig = {},
  overrides: SecurityOverrides = {},
  legacyOptions: { query?: SanitizationOptions; body?: SanitizationOptions } = {}
) {
  const shorthandQuery = overrides.query ?? legacyOptions.query
  // 注：legacy shorthand body 已移除（derivedBodySchema 使用 config/overrides.bodySchema）；保留 overrides.body 类型面以兼容调用方。
  const derivedQuerySchema: Record<string, SanitizationOptions> | undefined =
    config.querySchema ??
    overrides.querySchema ??
    (shorthandQuery ? { query: shorthandQuery } : undefined)
  const derivedBodySchema: Record<string, SanitizationOptions> | undefined =
    config.bodySchema ?? overrides.bodySchema

  const finalConfig: SecurityMiddlewareConfig = {
    ...DEFAULT_CONFIG,
    ...config,
    bodySchema: derivedBodySchema,
    querySchema: derivedQuerySchema,
  }

  return async (request: NextRequest): Promise<NextResponse> => {
    const startTime = Date.now()
    let metadata: RequestMetadata | null = null

    // Start logging if enabled
    if (finalConfig.enableLogging) {
      metadata = logRequestStart(request)
    }

    try {
      // Apply input sanitization first
      const sanitizationResult = await applyInputSanitization(request, finalConfig)

      if (sanitizationResult.errors.length > 0) {
        const structuredError = {
          type: 'VALIDATION_ERROR',
          message: 'Input validation failed',
          details: {
            errors:
              Object.keys(sanitizationResult.errorDetails).length > 0
                ? sanitizationResult.errorDetails
                : sanitizationResult.errors,
          },
        }
        const response = NextResponse.json(
          {
            success: false,
            error: structuredError,
          },
          { status: 400 }
        )
        // Expose the structured error on the response object itself so
        // in-process callers (tests, chained middleware) can inspect it
        // without parsing the JSON body.
        ;(response as unknown as { error?: unknown }).error = structuredError

        if (finalConfig.enableLogging && metadata) {
          logRequestComplete(metadata, response, startTime)
        }

        // Apply CORS and security headers even on error
        let finalResponse = response as unknown as NextResponse
        if (finalConfig.enableCORS) {
          const { setCORSHeaders } = await import('./cors')
          const corsConfig = finalConfig.corsConfig || {}
          finalResponse = setCORSHeaders(finalResponse, request, corsConfig)
        }
        if (finalConfig.enableSecurityHeaders) {
          finalResponse = setSecurityHeadersOnResponse(
            finalResponse,
            finalConfig.securityHeadersConfig
          )
        }

        // setCORSHeaders/setSecurityHeaders may return a wrapped response
        // object; re-attach the structured error so in-process callers can
        // still read response.error after the header passes.
        ;(finalResponse as unknown as { error?: unknown }).error ??= structuredError

        return finalResponse
      }

      // Build the handler chain
      let wrappedHandler: (req: NextRequest) => Promise<NextResponse> = handler

      // Apply brute force protection
      if (finalConfig.enableBruteForceProtection) {
        // Capture the current handler BEFORE reassignment. Previously the
        // callback below referenced the outer `wrappedHandler` variable,
        // which after assignment points at the brute-force middleware
        // itself — infinite self-recursion: the first login/register
        // request was burned as 429 and the real handler never ran.
        const innerHandler = wrappedHandler
        const bruteForceMiddleware = withBruteForceProtection(
          async (req, context) => {
            // Add context to request
            ;(request as ExtendedNextRequest).securityContext = context
            return await innerHandler(req)
          },
          finalConfig.bruteForceConfig,
          finalConfig.extractIdentifier
        )
        wrappedHandler = bruteForceMiddleware
      }

      // Apply rate limiting
      if (finalConfig.enableRateLimit) {
        const rateLimitMiddleware = withRateLimit(wrappedHandler, finalConfig.rateLimitConfig)
        wrappedHandler = rateLimitMiddleware
      }

      // Apply CORS
      if (finalConfig.enableCORS) {
        const corsMiddleware = withCORS(wrappedHandler, finalConfig.corsConfig)
        wrappedHandler = corsMiddleware
      }

      // Apply security headers
      if (finalConfig.enableSecurityHeaders) {
        const securityHeadersMiddleware = withSecurityHeaders(
          wrappedHandler,
          finalConfig.securityHeadersConfig
        )
        wrappedHandler = securityHeadersMiddleware
      }

      // Execute the handler chain
      const response = await wrappedHandler(request)

      // Log completion
      if (finalConfig.enableLogging && metadata) {
        logRequestComplete(metadata, response, startTime)
      }

      return response
    } catch (error) {
      // Log error
      if (finalConfig.enableLogging && metadata) {
        logRequestError(metadata, error, startTime)
      }

      // Create error response
      const response = NextResponse.json(
        {
          success: false,
          error: {
            type: 'INTERNAL_ERROR',
            message: 'Internal server error',
          },
        },
        { status: 500 }
      )

      // Apply CORS and security headers even on error
      let finalResponse = response as unknown as NextResponse
      if (finalConfig.enableCORS) {
        const { setCORSHeaders } = await import('./cors')
        finalResponse = setCORSHeaders(finalResponse, request, finalConfig.corsConfig || {})
      }
      if (finalConfig.enableSecurityHeaders) {
        finalResponse = setSecurityHeadersOnResponse(
          finalResponse,
          finalConfig.securityHeadersConfig
        )
      }

      return finalResponse
    }
  }
}

/**
 * Set security headers directly on a response (without middleware wrapper)
 */
function setSecurityHeadersOnResponse(
  response: NextResponse,
  config?: Partial<SecurityHeadersConfig>
): NextResponse {
  // NOTE: this helper previously returned `import(...).then(...)` cast to
  // NextResponse, i.e. a Promise masquerading as a response. Callers then
  // returned that Promise as the HTTP response, so validation failures
  // (400) were swallowed and handlers saw a 200. setSecurityHeaders is
  // synchronous — call it directly.
  return applySecurityHeaders(response, config)
}

/**
 * Create security configuration for specific route types
 */
export const SecurityConfigs = {
  // Public API routes (health, status)
  public: {
    enableRateLimit: true,
    enableBruteForceProtection: false,
    enableCORS: true,
    enableSecurityHeaders: true,
    enableInputSanitization: false,
    rateLimitConfig: {
      windowMs: 60 * 1000,
      maxRequests: 100,
    },
  } as SecurityMiddlewareConfig,

  // Auth routes (login, register, refresh)
  auth: {
    enableRateLimit: true,
    enableBruteForceProtection: true,
    enableCORS: true,
    enableSecurityHeaders: true,
    enableInputSanitization: true,
    rateLimitConfig: {
      windowMs: 60 * 1000,
      maxRequests: 10,
    },
    bruteForceConfig: {
      maxAttempts: 5,
      baseLockoutDuration: 5 * 60 * 1000,
      attemptWindow: 15 * 60 * 1000,
      captchaThreshold: 3,
      trackByAccount: true,
    },
  } as SecurityMiddlewareConfig,

  // Protected API routes (require authentication)
  protected: {
    enableRateLimit: true,
    enableBruteForceProtection: false,
    enableCORS: true,
    enableSecurityHeaders: true,
    enableInputSanitization: true,
    rateLimitConfig: {
      windowMs: 60 * 1000,
      maxRequests: 60,
    },
  } as SecurityMiddlewareConfig,

  // Admin routes (higher security)
  admin: {
    enableRateLimit: true,
    enableBruteForceProtection: true,
    enableCORS: true,
    enableSecurityHeaders: true,
    enableInputSanitization: true,
    rateLimitConfig: {
      windowMs: 60 * 1000,
      maxRequests: 30,
    },
    bruteForceConfig: {
      maxAttempts: 3,
      baseLockoutDuration: 10 * 60 * 1000,
      attemptWindow: 30 * 60 * 1000,
      captchaThreshold: 2,
      trackByAccount: true,
    },
    securityHeadersConfig: {
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
      },
    },
  } as SecurityMiddlewareConfig,

  // File upload routes (special handling)
  fileUpload: {
    enableRateLimit: true,
    enableBruteForceProtection: false,
    enableCORS: true,
    enableSecurityHeaders: true,
    enableInputSanitization: true,
    rateLimitConfig: {
      windowMs: 60 * 1000,
      maxRequests: 20,
    },
    securityHeadersConfig: {
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'"],
      },
    },
  } as SecurityMiddlewareConfig,
}

/**
 * Quick wrapper for public routes
 */
export function withPublicSecurity(handler: (req: NextRequest) => Promise<NextResponse>) {
  return withSecurity(handler, SecurityConfigs.public)
}

/**
 * Quick wrapper for auth routes
 */
export function withAuthSecurity(
  handler: (req: NextRequest) => Promise<NextResponse>,
  extractIdentifier?: (request: NextRequest) => Promise<string | undefined>,
  schemaOverrides?: {
    bodySchema?: Record<string, SanitizationOptions>
    querySchema?: Record<string, SanitizationOptions>
  }
) {
  return withSecurity(handler, {
    ...SecurityConfigs.auth,
    extractIdentifier,
    bodySchema: schemaOverrides?.bodySchema,
    querySchema: schemaOverrides?.querySchema,
  })
}

/**
 * Quick wrapper for protected routes
 */
export function withProtectedSecurity(
  handler: (req: NextRequest) => Promise<NextResponse>,
  bodySchema?: Record<string, SanitizationOptions>,
  querySchema?: Record<string, SanitizationOptions>
) {
  return withSecurity(handler, {
    ...SecurityConfigs.protected,
    bodySchema,
    querySchema,
  })
}

/**
 * Quick wrapper for admin routes
 */
export function withAdminSecurity(
  handler: (req: NextRequest) => Promise<NextResponse>,
  extractIdentifier?: (request: NextRequest) => Promise<string | undefined>
) {
  return withSecurity(handler, {
    ...SecurityConfigs.admin,
    extractIdentifier,
  })
}

/**
 * Get sanitized body from request
 */
export function getSanitizedBody<T = Record<string, unknown>>(request: NextRequest): T | undefined {
  return (request as ExtendedNextRequest).sanitizedBody as T
}

/**
 * Get sanitized query params from request
 */
export function getSanitizedQuery<T = Record<string, unknown>>(
  request: NextRequest
): T | undefined {
  return (request as ExtendedNextRequest).sanitizedQuery as T
}

/**
 * Security context interface
 */
export interface SecurityContext {
  config: {
    maxAttempts: number
    baseLockoutDuration: number
    attemptWindow: number
    captchaThreshold: number
    trackByAccount: boolean
  }
  identifier?: string
  requireCaptcha: boolean
}

/**
 * Get security context from request (brute force info)
 */
export function getSecurityContext(request: NextRequest): SecurityContext | undefined {
  return (request as { securityContext?: SecurityContext }).securityContext
}
