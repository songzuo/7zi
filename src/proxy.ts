/**
 * Next.js Proxy / Middleware
 *
 * This middleware handles:
 * - Internationalization (i18n) routing via next-intl
 * - CORS headers for API routes
 * - Security headers
 * - Request logging (development)
 * - API rate limiting
 *
 * Note: Rate limiting and detailed security features have been migrated
 * to per-route wrappers in src/lib/middleware/
 */

import { NextRequest, NextResponse } from 'next/server'
import { locales, defaultLocale, Locale } from './i18n/config'
import { DistributedRateLimiter, KeyGenerators, RateLimitResult } from './lib/rate-limit'
import { verify as verifyJwt } from './lib/auth/jwt'

// ============================================================================
// Rate Limiting Configuration
// ============================================================================

// Auth API: Strict limit (5 requests/minute)
const authRateLimiter = new DistributedRateLimiter({
  windowMs: 60000, // 1 minute
  maxRequests: 5, // 5 requests/minute
  algorithm: 'sliding-window',
  keyGenerator: KeyGenerators.byIP,
})

// Tasks API: Moderate limit (30 requests/minute)
const tasksRateLimiter = new DistributedRateLimiter({
  windowMs: 60000, // 1 minute
  maxRequests: 30, // 30 requests/minute
  algorithm: 'sliding-window',
  keyGenerator: KeyGenerators.byIP,
})

// General API: Lenient limit (100 requests/minute)
const generalRateLimiter = new DistributedRateLimiter({
  windowMs: 60000, // 1 minute
  maxRequests: 100, // 100 requests/minute
  algorithm: 'token-bucket',
  keyGenerator: KeyGenerators.byIP,
})

/**
 * Select appropriate rate limiter based on request path
 */
function selectRateLimiter(pathname: string): DistributedRateLimiter | null {
  if (pathname.startsWith('/api/auth')) {
    return authRateLimiter
  }
  if (pathname.startsWith('/api/tasks')) {
    return tasksRateLimiter
  }
  if (pathname.startsWith('/api/')) {
    return generalRateLimiter
  }
  return null // Non-API routes don't need rate limiting
}

/**
 * Apply rate limiting and set headers
 */
async function applyRateLimit(
  req: NextRequest,
  pathname: string
): Promise<{ blocked: boolean; response?: NextResponse; rateLimitResult?: RateLimitResult }> {
  const limiter = selectRateLimiter(pathname)

  if (!limiter) {
    return { blocked: false }
  }

  const result = await limiter.check(req)

  if (!result.allowed) {
    const response = NextResponse.json(
      {
        error: 'Rate limit exceeded',
        message: `Too many requests. Please try again in ${result.retryAfter || 60} seconds.`,
        retryAfter: result.retryAfter,
        resetTime: new Date(result.resetTime).toISOString(),
      },
      { status: 429 }
    )

    // Set Rate Limit headers
    response.headers.set('X-RateLimit-Limit', result.limit.toString())
    response.headers.set('X-RateLimit-Remaining', '0')
    response.headers.set('X-RateLimit-Reset', new Date(result.resetTime).toISOString())
    if (result.retryAfter) {
      response.headers.set('Retry-After', result.retryAfter.toString())
    }

    return { blocked: true, response }
  }

  // If not blocked, return the result for later header setting
  return { blocked: false, rateLimitResult: result }
}

/**
 * Add rate limit headers to response (after rate check passed)
 */
function addRateLimitHeaders(response: NextResponse, result: RateLimitResult): void {
  response.headers.set('X-RateLimit-Limit', result.limit.toString())
  response.headers.set('X-RateLimit-Remaining', result.remaining.toString())
  response.headers.set('X-RateLimit-Reset', new Date(result.resetTime).toISOString())
}

// ============================================================================
// Security & CORS Headers
// ============================================================================

/**
 * Get preferred locale from request
 */
function getLocale(request: NextRequest): Locale {
  // 1. Check pathname
  const pathname = request.nextUrl.pathname
  const pathnameIsMissingLocale = locales.every(
    locale => !pathname.startsWith(`/${locale}/`) && pathname !== `/${locale}`
  )

  if (!pathnameIsMissingLocale) {
    const locale = pathname.split('/')[1] as Locale
    return locales.includes(locale) ? locale : defaultLocale
  }

  // 2. Check Accept-Language header
  const acceptLanguage = request.headers.get('accept-language')
  if (acceptLanguage) {
    // Parse Accept-Language header and find best match
    const headerLocales = acceptLanguage
      .split(',')
      .map(lang => lang.split(';')[0].trim().toLowerCase())

    for (const headerLocale of headerLocales) {
      // Exact match
      if (locales.includes(headerLocale as Locale)) {
        return headerLocale as Locale
      }
      // Language-only match (e.g., 'en' for 'en-US')
      const langOnly = headerLocale.split('-')[0]
      if (locales.includes(langOnly as Locale)) {
        return langOnly as Locale
      }
    }
  }

  // 3. Default locale
  return defaultLocale
}

/**
 * Add security headers to response
 */
function addSecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set('X-Frame-Options', 'DENY')
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('X-XSS-Protection', '1; mode=block')
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')

  return response
}

/**
 * Add CORS headers to response
 */
function addCorsHeaders(response: NextResponse, origin: string | null): NextResponse {
  // Configure allowed origins
  const allowedOrigins = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.NEXT_PUBLIC_API_URL,
    'http://localhost:3000',
    'http://localhost:3001',
  ].filter(Boolean) as string[]

  // Allow credentials and specific origins
  if (
    origin &&
    allowedOrigins.some(
      allowed => allowed && (origin === allowed || origin.startsWith(allowed.replace(/\/$/, '')))
    )
  ) {
    response.headers.set('Access-Control-Allow-Origin', origin)
    response.headers.set('Access-Control-Allow-Credentials', 'true')
  }

  response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS')
  response.headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-CSRF-Token, X-Requested-With'
  )
  response.headers.set('Access-Control-Max-Age', '86400')

  return response
}

/**
 * Handle i18n routing
 */
function handleI18nRouting(request: NextRequest): NextResponse {
  const pathname = request.nextUrl.pathname
  const pathnameIsMissingLocale = locales.every(
    locale => !pathname.startsWith(`/${locale}/`) && pathname !== `/${locale}`
  )

  // Skip for API routes, static files, and special paths
  if (
    pathname.startsWith('/api') ||
    pathname.startsWith('/_next') ||
    pathname.startsWith('/static') ||
    pathname.startsWith('/favicon') ||
    pathname.startsWith('/images') ||
    pathname.endsWith('.ico') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.jpg') ||
    pathname.endsWith('.jpeg') ||
    pathname.endsWith('.gif') ||
    pathname.endsWith('.svg') ||
    pathname.endsWith('.webp') ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/offline'
  ) {
    return NextResponse.next()
  }

  // Redirect if locale is missing
  if (pathnameIsMissingLocale) {
    const locale = getLocale(request)
    return NextResponse.redirect(new URL(`/${locale}${pathname}`, request.url))
  }

  // Set locale header for pages to use.
  // T641: 同时注入请求头（Next.js 16 标准写法），供根 layout 经 headers() 读取渲染 <html lang>；
  // 响应头 x-locale 行为保持不变（既有下游/观测兼容）。
  const locale = pathname.split('/')[1] as Locale
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-locale', locale)
  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('x-locale', locale)
  return response
}

// ============================================================================
// Global API auth fallback (default-deny)
// ============================================================================
//
// 背景：proxy 此前只做限流/CORS/安全头，不做任何鉴权；每个路由自理，
// 漏写一个就是裸奔面。本兜底只补“路由没有自理”的缺口，语义是默认拒绝：
// - 路由级鉴权（requireBearerAuth/withUserAuth/withAdmin/checkAdminAuth/
//   withA2AAuth/tenantAuthMiddleware/METRICS_TOKEN 等）保持原样，proxy 只先
//   确认请求带了可通过 JWT 验签的用户凭据（Bearer 或 auth_token cookie），
//   细粒度权限仍由路由负责。
// - 公开端点白名单（登录/注册/探针/遥测上报/联系表单等）直接放行。
// - 非用户 JWT 凭据的合法调用方（A2A 的 X-API-Key、metrics 的 METRICS_TOKEN、
//   revalidate 的 secret、tenant 的 token cookie 等）在下表豁免，由各自路由
//   继续校验；proxy 不替它们做语义判断。
// - 本地开发若需绕过（例如联调第三方 webhook），可用 X-Debug-Bypass 显式开启，
//   但生产环境忽略该开关。

const PUBLIC_API_PATHS = new Set([
  '/api/health',
  '/api/health/live',
  '/api/health/ready',
  '/api/status',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/token',
  '/api/auth/refresh',
  '/api/auth/verify',
  '/api/v1/tenants/login',
  '/api/csrf-token',
  '/api/csp-violation',
  '/api/contact',
  '/api/sentry-test',
])

// 路由自理异构凭据 / 匿名遥测 POST：不在此做用户 JWT 兜底。
// - POST 遥测本身匿名（GET/DELETE 读面仍由路由 requireBearerAuth 守门）
// - A2A 支持 X-API-Key；metrics 支持 METRICS_TOKEN；revalidate 支持 secret；
//   tenant accept/invite/switch/transfer 由 tenantAuthMiddleware 守门（含 token cookie）
const ROUTE_MANAGED_API_PREFIXES = [
  '/api/a2a/',
  '/api/auth/verify',
  '/api/metrics/',
  '/api/revalidate',
  '/api/v1/tenants/invite',
  '/api/v1/tenants/accept',
  '/api/v1/tenants/switch',
  '/api/v1/tenants/transfer',
]

function isPublicApiPath(request: NextRequest, pathname: string): boolean {
  if (PUBLIC_API_PATHS.has(pathname)) return true
  // 遥测上报仅 POST 写面匿名公开；GET 统计摘要须走下方兜底鉴权（或路由自身鉴权）。
  return request.method === 'POST' && pathname === '/api/web-vitals'
}

function isRouteManagedApiPath(request: NextRequest, pathname: string): boolean {
  if (ROUTE_MANAGED_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return true

  // 机器凭据豁免：A2A API Key / metrics token 已由路由校验，proxy 不重复验 JWT。
  if (request.headers.get('x-api-key')) return true

  // 遥测 POST 豁免（仅写面）：与此前 per-route 门控口径一致。
  if (request.method === 'POST' && (pathname === '/api/vitals' || pathname === '/api/performance/metrics')) {
    return true
  }

  return false
}

function extractApiToken(request: NextRequest): string | null {
  const authHeader = request.headers.get('authorization')
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim()
    if (token) return token
  }
  return request.cookies.get('auth_token')?.value || request.cookies.get('token')?.value || null
}

async function applyGlobalApiAuth(request: NextRequest, pathname: string): Promise<NextResponse | null> {
  if (isPublicApiPath(request, pathname) || isRouteManagedApiPath(request, pathname)) {
    return null
  }

  // 本地联调显式绕过（生产忽略）
  if (process.env.NODE_ENV !== 'production' && request.headers.get('x-debug-bypass') === '1') {
    return null
  }

  const token = extractApiToken(request)
  if (!token) {
    return NextResponse.json(
      { success: false, error: 'Authentication required' },
      { status: 401 }
    )
  }

  const result = await verifyJwt(token)
  if (!result.valid || !result.payload || result.payload.type !== 'user') {
    return NextResponse.json(
      { success: false, error: 'Invalid or expired token' },
      { status: 401 }
    )
  }

  return null
}

/**
 * Main proxy function (middleware)
 */
export async function proxy(request: NextRequest) {
  const origin = request.headers.get('origin')
  const pathname = request.nextUrl.pathname

  // Handle OPTIONS requests (CORS preflight)
  if (request.method === 'OPTIONS') {
    const response = new NextResponse(null, { status: 204 })
    addCorsHeaders(response, origin)
    addSecurityHeaders(response)
    return response
  }

  // Apply i18n routing for non-API routes
  if (!pathname.startsWith('/api')) {
    const i18nResponse = handleI18nRouting(request)
    addSecurityHeaders(i18nResponse)
    return i18nResponse
  }

  // Apply rate limiting for API routes
  const rateLimitCheck = await applyRateLimit(request, pathname)

  if (rateLimitCheck.blocked && rateLimitCheck.response) {
    addCorsHeaders(rateLimitCheck.response, origin)
    addSecurityHeaders(rateLimitCheck.response)
    return rateLimitCheck.response
  }

  // Global auth fallback for API routes not covered by PUBLIC_API_PATHS /
  // ROUTE_MANAGED_API_PREFIXES. Per-route RBAC still runs downstream.
  const authError = await applyGlobalApiAuth(request, pathname)
  if (authError) {
    addCorsHeaders(authError, origin)
    addSecurityHeaders(authError)
    return authError
  }

  // For API routes that pass rate limiting, add headers
  const response = NextResponse.next()
  addCorsHeaders(response, origin)
  addSecurityHeaders(response)

  // Add rate limit headers if we have a result
  if (rateLimitCheck.rateLimitResult) {
    addRateLimitHeaders(response, rateLimitCheck.rateLimitResult)
  }

  return response
}

/**
 * Configure which paths the middleware runs on
 */
export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - public folder files
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
