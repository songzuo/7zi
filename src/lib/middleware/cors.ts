/**
 * CORS Configuration and Middleware
 *
 * Configures Cross-Origin Resource Sharing (CORS) for API routes:
 * - Allowed origins
 * - Allowed methods
 * - Allowed headers
 * - Credentials support
 * - Preflight handling
 */

import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { getRequestHeader, safeSetHeader } from './internal-compat'

/**
 * CORS configuration
 */
export interface CORSConfig {
  // Allowed origins (use '*' for all, or array of specific origins)
  allowedOrigins: string[]

  // Allowed HTTP methods
  allowedMethods?: string[]

  // Allowed headers
  allowedHeaders?: string[]

  // Exposed headers (for browser access)
  exposedHeaders?: string[]

  // Allow credentials (cookies, authorization headers)
  credentials?: boolean

  // Max age for preflight requests (seconds)
  maxAge?: number

  // Cache preflight responses
  cachePreflight?: boolean
}

/**
 * Default CORS configuration for development
 */
const DEFAULT_DEV_CONFIG: CORSConfig = {
  allowedOrigins: ['http://localhost:3000', 'http://localhost:3001'],
  allowedMethods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'Access-Control-Request-Method',
    'Access-Control-Request-Headers',
    'X-CSRF-Token',
  ],
  exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
  credentials: true,
  maxAge: 86400, // 24 hours
  cachePreflight: true,
}

/**
 * Default CORS configuration for production
 */
const DEFAULT_PROD_CONFIG: CORSConfig = {
  allowedOrigins: process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
    : [], // Empty means no origins allowed
  allowedMethods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'Accept',
    'Origin',
    'Access-Control-Request-Method',
    'Access-Control-Request-Headers',
    'X-CSRF-Token',
  ],
  exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
  credentials: true,
  maxAge: 86400, // 24 hours
  cachePreflight: true,
}

/**
 * Get default CORS configuration based on environment
 */
function getDefaultConfig(): CORSConfig {
  return process.env.NODE_ENV === 'production' ? DEFAULT_PROD_CONFIG : DEFAULT_DEV_CONFIG
}

/**
 * Check if origin is allowed
 */
export function isOriginAllowed(origin: string | null, allowedOrigins: string[]): boolean {
  if (!origin) {
    return false
  }

  // Wildcard allows all origins
  if (allowedOrigins.includes('*')) {
    return true
  }

  // Exact match
  if (allowedOrigins.includes(origin)) {
    return true
  }

  // Check for wildcard subdomains (e.g., *.example.com). A wildcard
  // subdomain must match a real subdomain — the bare domain
  // (https://example.com) does not satisfy *.example.com.
  for (const allowedOrigin of allowedOrigins) {
    if (allowedOrigin.startsWith('*.')) {
      const domain = allowedOrigin.slice(2)
      const originDomain = origin.split('://').pop()
      if (originDomain && originDomain !== domain && originDomain.endsWith(`.${domain}`)) {
        return true
      }
    }
  }

  return false
}

/**
 * Set CORS headers on response
 */
export function setCORSHeaders(
  response: NextResponse,
  request: NextRequest,
  config: Partial<CORSConfig>
): NextResponse {
  const finalConfig: CORSConfig = {
    ...getDefaultConfig(),
    ...config,
  }
  const origin = getRequestHeader(request, 'origin')

  // Set Access-Control-Allow-Origin
  if (origin && isOriginAllowed(origin, finalConfig.allowedOrigins)) {
    safeSetHeader(response, 'Access-Control-Allow-Origin', origin)
  } else if (finalConfig.allowedOrigins.includes('*')) {
    safeSetHeader(response, 'Access-Control-Allow-Origin', '*')
  }

  // Set Access-Control-Allow-Credentials
  if (finalConfig.credentials) {
    safeSetHeader(response, 'Access-Control-Allow-Credentials', 'true')
  }

  // Set Access-Control-Allow-Methods
  safeSetHeader(response, 
    'Access-Control-Allow-Methods',
    finalConfig.allowedMethods?.join(', ') || 'GET, POST, PUT, DELETE, PATCH, OPTIONS'
  )

  // Set Access-Control-Allow-Headers
  safeSetHeader(response, 
    'Access-Control-Allow-Headers',
    finalConfig.allowedHeaders?.join(', ') || 'Content-Type, Authorization, X-Requested-With'
  )

  // Set Access-Control-Expose-Headers
  if (finalConfig.exposedHeaders && finalConfig.exposedHeaders.length > 0) {
    safeSetHeader(response, 'Access-Control-Expose-Headers', finalConfig.exposedHeaders.join(', '))
  }

  // Set Access-Control-Max-Age
  if (finalConfig.maxAge) {
    safeSetHeader(response, 'Access-Control-Max-Age', finalConfig.maxAge.toString())
  }

  // Set Vary header (important for caching)
  safeSetHeader(response, 'Vary', 'Origin')

  return response
}

/**
 * Handle preflight OPTIONS request
 */
export function handlePreflight(request: NextRequest, config: CORSConfig): NextResponse | null {
  // Only handle OPTIONS requests
  if (request.method !== 'OPTIONS') {
    return null
  }

  // Create response
  const response = new NextResponse(null, { status: 204 })

  // Set CORS headers
  setCORSHeaders(response, request, config)

  // Log preflight request
  logger.debug('CORS preflight request handled', {
    method: request.method,
    origin: getRequestHeader(request, 'origin'),
    path: request.nextUrl.pathname,
  })

  return response
}

/**
 * CORS middleware wrapper
 */
export function withCORS(
  handler: (req: NextRequest) => Promise<NextResponse>,
  config?: Partial<CORSConfig>
) {
  return async (request: NextRequest): Promise<NextResponse> => {
    const finalConfig: CORSConfig = {
      ...getDefaultConfig(),
      ...config,
    }

    // Handle preflight request
    const preflightResponse = handlePreflight(request, finalConfig)
    if (preflightResponse) {
      return preflightResponse
    }

    // Check origin for non-preflight requests
    const origin = getRequestHeader(request, 'origin')
    if (origin && !isOriginAllowed(origin, finalConfig.allowedOrigins)) {
      logger.warn('CORS blocked: Origin not allowed', {
        origin,
        path: request.nextUrl.pathname,
      })

      return NextResponse.json(
        {
          success: false,
          error: {
            type: 'CORS_ERROR',
            message: 'Origin not allowed',
          },
        },
        { status: 403 }
      )
    }

    // Execute handler
    let response: NextResponse
    try {
      response = await handler(request)
    } catch (_error) {
      response = NextResponse.json(
        {
          success: false,
          error: {
            type: 'INTERNAL_ERROR',
            message: 'Internal server error',
          },
        },
        { status: 500 }
      )
    }

    // Set CORS headers on response
    return setCORSHeaders(response, request, finalConfig)
  }
}

/**
 * Create CORS configuration for specific routes
 */
export function createCORSConfig(config: Partial<CORSConfig>): CORSConfig {
  return {
    ...getDefaultConfig(),
    ...config,
  }
}

/**
 * Validate CORS configuration
 */
export function validateCORSConfig(config: CORSConfig): { valid: boolean; errors: string[] } {
  const errors: string[] = []

  // Validate allowed origins
  if (!Array.isArray(config.allowedOrigins) || config.allowedOrigins.length === 0) {
    errors.push('allowedOrigins must be a non-empty array')
  }

  for (const origin of config.allowedOrigins) {
    if (typeof origin !== 'string' || origin.trim() === '') {
      errors.push(`Invalid origin: ${origin}`)
    }
  }

  // Validate allowed methods
  if (config.allowedMethods) {
    const validMethods = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD']
    for (const method of config.allowedMethods) {
      if (!validMethods.includes(method.toUpperCase())) {
        errors.push(`Invalid HTTP method: ${method}`)
      }
    }
  }

  // Validate credentials
  if (config.credentials && config.allowedOrigins.includes('*')) {
    errors.push('credentials cannot be true when allowedOrigins includes "*"')
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}

/**
 * Get current CORS configuration
 */
export function getCORSConfig(overrideConfig?: Partial<CORSConfig>): CORSConfig {
  const defaultConfig = getDefaultConfig()

  if (overrideConfig) {
    return {
      ...defaultConfig,
      ...overrideConfig,
    }
  }

  return defaultConfig
}
