/**
 * T931 — src/proxy.ts 直测（安全守门层）
 *
 * 覆盖点：
 * - OPTIONS 预检（204 + CORS + 安全头）
 * - i18n：locale 缺失时重定向、Accept-Language 协商、[locale] 路径注入
 *   x-locale 请求头与响应头、静态/特殊路径排除规则
 * - 安全响应头
 * - CORS 允许/拒绝来源
 * - 限流：命中限流器、429 响应与限流头
 * - 全局 API 鉴权兜底：无 token / 无效 token / 非 user 类型 token /
 *   公开白名单 / 方法级公开 / 路由自理豁免 / x-api-key 豁免 / x-debug-bypass
 *
 * 全程 mock 限流器与 JWT 校验，禁止真连 DB / Redis。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { verify } from '@/lib/auth/jwt'
import { proxy, config } from '@/proxy'

const rateState = vi.hoisted(() => ({
  calls: [] as Array<{ maxRequests: number; algorithm: string; path: string }>,
  override: null as null | {
    allowed: boolean
    remaining: number
    resetTime: number
    limit: number
    retryAfter?: number
  },
}))

vi.mock('@/lib/rate-limit', () => ({
  DistributedRateLimiter: class {
    private config: {
      windowMs: number
      maxRequests: number
      algorithm: string
      keyGenerator: (req: unknown) => string
    }

    constructor(config: {
      windowMs: number
      maxRequests: number
      algorithm: string
      keyGenerator: (req: unknown) => string
    }) {
      this.config = config
    }

    async check(req: { nextUrl?: { pathname?: string }; url?: string }) {
      rateState.calls.push({
        maxRequests: this.config.maxRequests,
        algorithm: this.config.algorithm,
        path: req?.nextUrl?.pathname ?? req?.url ?? '',
      })
      if (rateState.override) return rateState.override
      return {
        allowed: true,
        remaining: this.config.maxRequests - 1,
        resetTime: Date.now() + 60_000,
        limit: this.config.maxRequests,
      }
    }
  },
  KeyGenerators: {
    byIP: (req: unknown) => `ip:${String((req as { ip?: string })?.ip ?? 'test')}`,
  },
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

const mockVerify = vi.mocked(verify)

function userPayload(type: 'user' | 'agent') {
  return { sub: 'user-1', email: 'user@example.com', role: 'admin', type }
}

function req(url: string, init?: { method?: string; headers?: Record<string, string> }): NextRequest {
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    headers: init?.headers ?? {},
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  rateState.calls = []
  rateState.override = null
  mockVerify.mockResolvedValue({ valid: false, error: 'Invalid token' })
})

describe('proxy — OPTIONS 预检', () => {
  it('OPTIONS 返回 204 且带 CORS 与安全头', async () => {
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:3000' },
      })
    )

    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    expect(res.headers.get('Access-Control-Max-Age')).toBe('86400')
    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })

  it('OPTIONS 来源不在白名单 → 不回显 Allow-Origin，但仍带固定方法/头', async () => {
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example.com' },
      })
    )

    expect(res.status).toBe(204)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('POST')
  })
})

describe('proxy — i18n locale 注入', () => {
  it('缺少 locale 的页面路径 → 307 重定向到默认 locale', async () => {
    const res = await proxy(req('http://localhost:3000/about'))

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/zh/about')
  })

  it('Accept-Language 精确命中 → 重定向到该 locale', async () => {
    const res = await proxy(
      req('http://localhost:3000/about', { headers: { 'accept-language': 'en' } })
    )

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/en/about')
  })

  it('Accept-Language 为 en-US → 语言前缀回退匹配 en', async () => {
    const res = await proxy(
      req('http://localhost:3000/about', { headers: { 'accept-language': 'en-US,en;q=0.9' } })
    )

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/en/about')
  })

  it('Accept-Language 全不支持 → 回退默认 locale zh', async () => {
    const res = await proxy(
      req('http://localhost:3000/about', { headers: { 'accept-language': 'xx-XX,yy;q=0.8' } })
    )

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/zh/about')
  })

  it('[locale] 页面路径 → 注入 x-locale 请求头（覆盖头）并回写响应头', async () => {
    const res = await proxy(req('http://localhost:3000/ja/blog'))

    expect(res.headers.get('x-middleware-request-x-locale')).toBe('ja')
    expect(res.headers.get('x-middleware-override-headers')).toContain('x-locale')
    expect(res.headers.get('x-locale')).toBe('ja')
  })

  it('[locale] 根路径（/en）也走 locale 注入而非重定向', async () => {
    const res = await proxy(req('http://localhost:3000/en'))

    expect(res.status).toBe(200)
    expect(res.headers.get('x-locale')).toBe('en')
  })

  it('API 路径不注入 x-locale 请求头', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    const res = await proxy(
      req('http://localhost:3000/api/health', { headers: { authorization: 'Bearer t.token.value' } })
    )

    expect(res.headers.get('x-middleware-request-x-locale')).toBeNull()
  })
})

describe('proxy — 路径排除规则（不重定向）', () => {
  const excluded = [
    '/_next/static/chunk.js',
    '/_next/image',
    '/static/logo.png',
    '/favicon.ico',
    '/images/hero.jpg',
    '/manifest.webmanifest',
    '/robots.txt',
    '/sitemap.xml',
    '/offline',
    '/logo.svg',
  ]

  it.each(excluded)('排除路径 %s → 直接放行（不重定向）', async (pathname) => {
    const res = await proxy(req(`http://localhost:3000${pathname}`))

    expect(res.status).toBe(200)
    expect(res.headers.get('location')).toBeNull()
    expect(res.headers.get('x-middleware-next')).toBe('1')
  })
})

describe('proxy — 安全响应头', () => {
  it('页面响应带齐四个安全头', async () => {
    const res = await proxy(req('http://localhost:3000/en/about'))

    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('X-XSS-Protection')).toBe('1; mode=block')
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
  })
})

describe('proxy — CORS 头', () => {
  it('白名单来源 → 回显 Allow-Origin + Credentials', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { origin: 'http://localhost:3001', authorization: 'Bearer t.token.value' },
      })
    )

    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3001')
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
  })

  it('非白名单来源 → 不回显 Allow-Origin', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { origin: 'https://evil.example.com', authorization: 'Bearer t.token.value' },
      })
    )

    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
  })

  it('【安全风险锁定】白名单前缀匹配：origin 以白名单开头即被放行（含凭证）', async () => {
    // 源码用 origin.startsWith(allowed) 做前缀判定，而非严格相等。
    // 故 http://localhost:3000.evil.com 会被当作合法来源回显，
    // 且同时下发 Access-Control-Allow-Credentials: true。
    // 详见报告「越界发现 R-01」。
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { origin: 'http://localhost:3000.evil.com', authorization: 'Bearer t.token.value' },
      })
    )

    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000.evil.com')
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
  })
})

describe('proxy — 限流键生成（KeyGenerators.byIP 真实实现）', () => {
  it('【安全风险锁定】NextRequest 下 byIP 恒为 ip:unknown（取不到 x-forwarded-for）', async () => {
    // KeyGenerators.byIP 用 req.headers['x-forwarded-for']（普通对象写法）取值，
    // 而 NextRequest.headers 是 Headers 实例 → 取不到，
    // 落到 'unknown' 分支。全部请求共用同一限流键。
    const actual = await vi.importActual<typeof import('@/lib/rate-limit')>('@/lib/rate-limit')
    const request = req('http://localhost:3000/api/projects', {
      headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
    })

    expect(actual.KeyGenerators.byIP(request)).toBe('ip:unknown')
  })

  it('【安全风险锁定】不同客户端（含不同 x-forwarded-for）落到同一限流键', async () => {
    const actual = await vi.importActual<typeof import('@/lib/rate-limit')>('@/lib/rate-limit')

    const a = req('http://localhost:3000/api/x', { headers: { 'x-forwarded-for': '1.1.1.1' } })
    const b = req('http://localhost:3000/api/x', { headers: { 'x-forwarded-for': '2.2.2.2' } })

    expect(actual.KeyGenerators.byIP(a)).toBe(actual.KeyGenerators.byIP(b))
  })
})

describe('proxy — 限流', () => {
  it('API 路径命中限流器并回写限流头', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    const res = await proxy(
      req('http://localhost:3000/api/projects', { headers: { authorization: 'Bearer t.token.value' } })
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('X-RateLimit-Limit')).toBe('100')
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('99')
    expect(res.headers.get('X-RateLimit-Reset')).toBeTruthy()
    expect(rateState.calls[0].path).toBe('/api/projects')
  })

  it('/api/auth 走严格限流器（5 次/分钟）', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    await proxy(
      req('http://localhost:3000/api/auth/refresh', {
        headers: { authorization: 'Bearer t.token.value' },
      })
    )

    expect(rateState.calls[0].maxRequests).toBe(5)
    expect(rateState.calls[0].algorithm).toBe('sliding-window')
  })

  it('/api/tasks 走中等限流器（30 次/分钟）', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    await proxy(
      req('http://localhost:3000/api/tasks/list', {
        headers: { authorization: 'Bearer t.token.value' },
      })
    )

    expect(rateState.calls[0].maxRequests).toBe(30)
  })

  it('超限 → 429 且带 X-RateLimit-* 与 Retry-After，并补齐安全/CORS 头', async () => {
    rateState.override = {
      allowed: false,
      remaining: 0,
      resetTime: Date.now() + 30_000,
      limit: 100,
      retryAfter: 30,
    }

    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { origin: 'http://localhost:3000', authorization: 'Bearer t.token.value' },
      })
    )

    expect(res.status).toBe(429)
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('0')
    expect(res.headers.get('Retry-After')).toBe('30')
    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:3000')
    const body = await res.json()
    expect(body.error).toBe('Rate limit exceeded')
    expect(body.retryAfter).toBe(30)
  })

  it('非 API 路径不做限流', async () => {
    await proxy(req('http://localhost:3000/en/about'))

    expect(rateState.calls).toHaveLength(0)
  })
})

describe('proxy — 全局 API 鉴权兜底（默认拒绝）', () => {
  it('受保护 API 无 token → 401 Authentication required', async () => {
    const res = await proxy(req('http://localhost:3000/api/projects'))

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toBe('Authentication required')
  })

  it('受保护 API 无效 token → 401 Invalid or expired token', async () => {
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { authorization: 'Bearer bad.token.value' },
      })
    )

    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe('Invalid or expired token')
  })

  it('token 类型不是 user（agent）→ 401', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('agent') })
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { authorization: 'Bearer agent.token.value' },
      })
    )

    expect(res.status).toBe(401)
  })

  it('合法 user token → 放行（非 401）', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { authorization: 'Bearer good.token.value' },
      })
    )

    expect(res.status).toBe(200)
    expect(mockVerify).toHaveBeenCalledWith('good.token.value')
  })

  it('cookie auth_token 合法 → 放行', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: userPayload('user') })
    const res = await proxy(
      req('http://localhost:3000/api/projects', {
        headers: { cookie: 'auth_token=cookie.token.value' },
      })
    )

    expect(res.status).toBe(200)
    expect(mockVerify).toHaveBeenCalledWith('cookie.token.value')
  })

  it('空 cookie auth_token → 视为无凭据 → 401', async () => {
    const res = await proxy(
      req('http://localhost:3000/api/projects', { headers: { cookie: 'auth_token=' } })
    )

    expect(res.status).toBe(401)
    expect(mockVerify).not.toHaveBeenCalled()
  })
})

describe('proxy — 鉴权豁免名单', () => {
  it.each([
    '/api/health',
    '/api/health/live',
    '/api/auth/login',
    '/api/auth/register',
    '/api/csrf-token',
    '/api/contact',
  ])('公开白名单 %s → 无 token 放行', async (pathname) => {
    const res = await proxy(req(`http://localhost:3000${pathname}`))

    expect(res.status).not.toBe(401)
  })

  it('方法级公开：POST /api/web-vitals 放行，GET 被拦', async () => {
    const postRes = await proxy(req('http://localhost:3000/api/web-vitals', { method: 'POST' }))
    expect(postRes.status).not.toBe(401)

    const getRes = await proxy(req('http://localhost:3000/api/web-vitals'))
    expect(getRes.status).toBe(401)
  })

  it('路由自理前缀 /api/metrics/ → 无 token 放行', async () => {
    const res = await proxy(req('http://localhost:3000/api/metrics/prometheus'))

    expect(res.status).not.toBe(401)
    expect(mockVerify).not.toHaveBeenCalled()
  })

  it('带 x-api-key 的请求 → 视为机器凭据豁免', async () => {
    const res = await proxy(
      req('http://localhost:3000/api/projects', { headers: { 'x-api-key': 'machine-key' } })
    )

    expect(res.status).not.toBe(401)
  })

  it('非生产环境 x-debug-bypass=1 → 绕过兜底鉴权', async () => {
    const res = await proxy(
      req('http://localhost:3000/api/projects', { headers: { 'x-debug-bypass': '1' } })
    )

    expect(res.status).not.toBe(401)
  })

  it('生产环境忽略 x-debug-bypass → 仍然 401', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    try {
      const res = await proxy(
        req('http://localhost:3000/api/projects', { headers: { 'x-debug-bypass': '1' } })
      )
      expect(res.status).toBe(401)
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('proxy — 配置与边界', () => {
  it('config.matcher 存在且排除静态资源', () => {
    expect(Array.isArray(config.matcher)).toBe(true)
    expect(config.matcher[0]).toContain('_next/static')
    expect(config.matcher[0]).toContain('favicon.ico')
  })

  it('怪癖：路径以 /api 开头即走 API 分支（/api-docs 也被当成 API 受保护面）', async () => {
    const res = await proxy(req('http://localhost:3000/api-docs'))

    expect(res.status).toBe(401)
  })

  it('非常规路径（含空格与查询串）不重定向到错误 locale', async () => {
    const res = await proxy(req('http://localhost:3000/en/blog/hello%20world?q=1'))

    expect(res.status).toBe(200)
    expect(res.headers.get('x-locale')).toBe('en')
  })

  it('【怪癖锁定】不在 locales 白名单内的首段（/xx）→ 被当作缺 locale 处理，重定向到 /zh/xx/...', async () => {
    const res = await proxy(req('http://localhost:3000/xx/about'))

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/zh/xx/about')
  })

  it('【怪癖锁定】locale 段大小写敏感：/EN 不被视为 locale 前缀 → 被重定向到 /zh/EN', async () => {
    const res = await proxy(req('http://localhost:3000/EN/about'))

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/zh/EN/about')
  })

  it('【怪癖锁定】重定向时查询串被丢弃（Location 不含原 query）', async () => {
    const res = await proxy(req('http://localhost:3000/about?a=1&b=2'))

    expect(res.status).toBe(307)
    const location = res.headers.get('location') ?? ''
    expect(location).toContain('/zh/about')
    expect(location).not.toContain('a=1')
  })
})
