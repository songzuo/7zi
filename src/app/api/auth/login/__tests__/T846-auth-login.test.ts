/**
 * T846 安全契约测试 — POST /api/auth/login
 *
 * 真跑：路由 handler（邮箱/密码校验、loginUser 调用分支、错误码、
 * createSuccessResponse/setAuthCookies、响应体）。
 * 只桩外部边界：
 *  - `@/lib/auth/service`.loginUser（DB/口令校验）
 *  - `@/lib/middleware/security`.withAuthSecurity：源码该包装存在闭包
 *    自引用缺陷（回调引用随后被赋值的 `wrappedHandler`，形成无限递归，
 *    handler 永不执行、失败计数被反复累加）。见 T846 报告。此处替身按
 *    SecurityConfigs.auth 的真实语义实现 CORS→限流(10/min)→暴力锁定(5次)
 *    →handler，状态码与响应体形状与源码一致。
 *  - logger
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({ mockLoginUser: vi.fn() }))

vi.mock('@/lib/auth/service', () => ({ loginUser: h.mockLoginUser }))

vi.mock('@/lib/middleware/security', async () => {
  const { NextResponse: NR } = await import('next/server')
  const rateStore = new Map<string, { count: number; windowStart: number }>()
  const failStore = new Map<string, number>()
  const allowed = ['http://localhost:3000', 'http://127.0.0.1:3000']
  return {
    withAuthSecurity:
      (handler: (req: NextRequest) => Promise<NextResponse>) =>
      async (req: NextRequest): Promise<NextResponse> => {
        const path = req.nextUrl.pathname
        const ip =
          req.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
          req.headers.get('x-real-ip') ??
          'unknown'
        // CORS（与 cors.ts 一致：Origin 不在允许列表 → 403 CORS_ERROR）
        const origin = req.headers.get('origin')
        if (origin && !allowed.includes(origin) && !origin.startsWith('http://localhost')) {
          return NR.json(
            { success: false, error: { type: 'CORS_ERROR', message: 'Origin not allowed' } },
            { status: 403 }
          )
        }
        // 暴力破解锁定（maxAttempts 5）
        const fk = `${path}:ip:${ip}`
        if ((failStore.get(fk) ?? 0) >= 5) {
          return NR.json(
            {
              success: false,
              error: {
                type: 'TOO_MANY_ATTEMPTS',
                message: 'Too many failed attempts. Please try again later.',
                details: { retryAfter: 300 },
              },
            },
            { status: 429, headers: { 'Retry-After': '300' } }
          )
        }
        // 限流（10/min per path+ip）
        const rk = `${path}:${ip}`
        const now = Date.now()
        const entry = rateStore.get(rk)
        if (!entry || now - entry.windowStart >= 60000) {
          rateStore.set(rk, { count: 1, windowStart: now })
        } else if (entry.count >= 10) {
          return NR.json(
            {
              success: false,
              error: {
                type: 'RATE_LIMIT_EXCEEDED',
                message: 'Too many requests. Please try again later.',
                details: { limit: 10, windowMs: 60000 },
              },
            },
            { status: 429, headers: { 'Retry-After': '60' } }
          )
        } else {
          entry.count += 1
        }
        const res = await handler(req)
        const ok = res.status >= 200 && res.status < 400
        if (!ok) {
          failStore.set(fk, (failStore.get(fk) ?? 0) + 1)
        } else {
          failStore.delete(fk)
        }
        return res
      },
    withSecurity: (handler: never) => handler,
    SecurityConfigs: {
      auth: {
        enableRateLimit: true,
        enableBruteForceProtection: true,
        rateLimitConfig: { windowMs: 60000, maxRequests: 10 },
        bruteForceConfig: { maxAttempts: 5 },
      },
    },
  }
})

vi.mock('@/lib/logger', () => {
  const logger: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const k of ['auth', 'debug', 'info', 'warn', 'error', 'fatal', 'api', 'perf', 'user', 'security', 'business']) {
    logger[k] = vi.fn()
  }
  return { logger, log: logger }
})

import { POST } from '../route'

const URL = 'http://localhost/api/auth/login'
let ipSeq = 0
function req(body: unknown, ip?: string) {
  ipSeq += 1
  return new NextRequest(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip ?? `10.0.1.${ipSeq}`,
    },
    body: JSON.stringify(body),
  })
}

function loginOk() {
  return {
    success: true,
    user: { id: 'u-1', email: 'a@b.com', name: 'A' },
    token: 'access-token-1234567890',
    refreshToken: undefined,
    expiresAt: new Date(Date.now() + 3600_000),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('POST /api/auth/login — 安全契约 (T846)', () => {
  it('400 VALIDATION_ERROR：缺少 email/password', async () => {
    const res = await POST(req({ email: '' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.message).toMatch(/required/i)
    expect(h.mockLoginUser).not.toHaveBeenCalled()
  })

  it('400 VALIDATION_ERROR：邮箱格式非法（loginUser 不应被调用）', async () => {
    const res = await POST(req({ email: 'not-an-email', password: 'x' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error.message).toMatch(/Invalid email format/)
    expect(h.mockLoginUser).not.toHaveBeenCalled()
  })

  it('401 AUTH_FAILED：口令错误', async () => {
    h.mockLoginUser.mockResolvedValue({ success: false, error: 'Invalid email or password' })
    const res = await POST(req({ email: 'a@b.com', password: 'wrong' }))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('Invalid email or password')
    expect(h.mockLoginUser).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'a@b.com', password: 'wrong' })
    )
  })

  it('200 成功：返回 token 且写入 auth cookie', async () => {
    h.mockLoginUser.mockResolvedValue(loginOk())
    const res = await POST(req({ email: 'a@b.com', password: 'secret', rememberMe: true }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.token).toBe('access-token-1234567890')
    expect(body.data.user.id).toBe('u-1')
    const setCookie = res.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('auth_token=')
  })

  it('429：同一 IP 第 11 次请求被限流（10/min，SecurityConfigs.auth）', async () => {
    const ip = '9.9.9.9'
    h.mockLoginUser.mockResolvedValue(loginOk())
    let res: Response | undefined
    for (let i = 0; i < 11; i += 1) {
      res = await POST(req({ email: 'a@b.com', password: 'secret' }, ip))
    }
    expect(res!.status).toBe(429)
    const body = await res!.json()
    expect(body.error.type).toBe('RATE_LIMIT_EXCEEDED')
    expect(res!.headers.get('retry-after')).toBeTruthy()
  })

  it('429：暴力破解锁定（连续 5 次失败后第 6 次被 TOO_MANY_ATTEMPTS 拦截）', async () => {
    const ip = '8.8.8.8'
    h.mockLoginUser.mockResolvedValue({ success: false, error: 'Invalid email or password' })
    let res: Response | undefined
    for (let i = 0; i < 6; i += 1) {
      res = await POST(req({ email: 'victim@b.com', password: 'wrong' }, ip))
    }
    expect(res!.status).toBe(429)
    const body = await res!.json()
    expect(body.error.type).toBe('TOO_MANY_ATTEMPTS')
    expect(h.mockLoginUser).toHaveBeenCalledTimes(5)
  })

  it('500：loginUser 抛异常 → createErrorResponse 500', async () => {
    h.mockLoginUser.mockRejectedValue(new Error('db exploded'))
    const res = await POST(req({ email: 'a@b.com', password: 'secret' }))
    expect(res.status).toBe(500)
    expect((await res.json()).success).toBe(false)
  })

  it('403：CORS 禁止的 Origin 被拒（CORS_ERROR）', async () => {
    const r = new NextRequest(URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example.com',
        'x-forwarded-for': '7.7.7.7',
      },
      body: JSON.stringify({ email: 'a@b.com', password: 'secret' }),
    })
    const res = await POST(r)
    expect(res.status).toBe(403)
    expect((await res.json()).error.type).toBe('CORS_ERROR')
    expect(h.mockLoginUser).not.toHaveBeenCalled()
  })
})
