/**
 * 安全响应头回归测试（T613）
 *
 * 覆盖 src/lib/middleware/security-headers.ts：
 * - CSP 默认值、reportOnly、自定义 directive、空配置不写头
 * - HSTS 仅 production / ENABLE_HSTS=true 时写入
 * - X-Frame-Options / X-XSS-Protection(含 false→'0')
 * - Permissions-Policy、其他跨源头
 * - validateCSPConfig 错误路径、getAPIRouteCSP、getCSPNonce
 * - withSecurityHeaders 异常路径仍带安全头
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

import {
  setSecurityHeaders,
  withSecurityHeaders,
  createSecurityConfig,
  validateCSPConfig,
  getCSPNonce,
  getAPIRouteCSP,
} from '../security-headers'

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    api: vi.fn(),
  },
}))

function req(url = 'http://localhost/api/x'): NextRequest {
  return new NextRequest(url)
}

function setNodeEnv(value: string): void {
  // NODE_ENV 在 TS 类型上只读，测试期需绕过赋值保护
  ;(process.env as unknown as Record<string, string | undefined>).NODE_ENV = value
}

const prevNodeEnv = process.env.NODE_ENV
const prevHsts = process.env.ENABLE_HSTS
const prevNonce = process.env.CSP_NONCE

afterEach(() => {
  setNodeEnv(prevNodeEnv as string)
  if (prevHsts === undefined) delete process.env.ENABLE_HSTS
  else process.env.ENABLE_HSTS = prevHsts
  if (prevNonce === undefined) delete process.env.CSP_NONCE
  else process.env.CSP_NONCE = prevNonce
})

describe('CSP 默认值', () => {
  it("写入默认 CSP：default-src 'self'、frame-ancestors 'none'、upgrade-insecure-requests", () => {
    delete process.env.ENABLE_HSTS
    setNodeEnv('test')
    const res = setSecurityHeaders(NextResponse.next())
    const csp = res.headers.get('Content-Security-Policy') as string
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain('upgrade-insecure-requests')
    expect(csp).toContain("object-src 'none'")
  })

  it('reportOnly 时写入 Report-Only 头而非 CSP', () => {
    // 注意：setSecurityHeaders 对 contentSecurityPolicy 做浅合并（整对象覆盖，
    // 不与默认 CSP 做深合并），故须自带 defaultSrc 才能生成 directive。
    const res = setSecurityHeaders(NextResponse.next(), {
      contentSecurityPolicy: { defaultSrc: ["'self'"], reportOnly: true },
    })
    expect(res.headers.get('Content-Security-Policy-Report-Only')).toBeTruthy()
    expect(res.headers.get('Content-Security-Policy')).toBeNull()
  })

  it('自定义 directive 覆盖（scriptSrc）', () => {
    const res = setSecurityHeaders(NextResponse.next(), {
      contentSecurityPolicy: { scriptSrc: ["'self'", 'https://cdn.example.com'] },
    })
    expect(res.headers.get('Content-Security-Policy')).toContain(
      "script-src 'self' https://cdn.example.com"
    )
  })

  it('空 CSP 配置（{}）不产生 CSP 头', () => {
    const res = setSecurityHeaders(NextResponse.next(), { contentSecurityPolicy: {} })
    expect(res.headers.get('Content-Security-Policy')).toBeNull()
  })

  it('reportUri 写入 report-uri directive', () => {
    const res = setSecurityHeaders(NextResponse.next(), {
      contentSecurityPolicy: { reportUri: 'https://reports.example.com/csp' },
    })
    expect(res.headers.get('Content-Security-Policy')).toContain(
      'report-uri https://reports.example.com/csp'
    )
  })
})

describe('HSTS 门控', () => {
  it('非 production 且无 ENABLE_HSTS → 不写 Strict-Transport-Security', () => {
    setNodeEnv('test')
    delete process.env.ENABLE_HSTS
    const res = setSecurityHeaders(NextResponse.next())
    expect(res.headers.get('Strict-Transport-Security')).toBeNull()
  })

  it('production → 写入 HSTS（max-age=63072000; includeSubDomains; preload）', () => {
    setNodeEnv('production')
    delete process.env.ENABLE_HSTS
    const res = setSecurityHeaders(NextResponse.next())
    expect(res.headers.get('Strict-Transport-Security')).toBe(
      'max-age=63072000; includeSubDomains; preload'
    )
  })

  it('ENABLE_HSTS=true → 非 production 也写入', () => {
    setNodeEnv('test')
    process.env.ENABLE_HSTS = 'true'
    const res = setSecurityHeaders(NextResponse.next())
    expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=63072000')
  })

  it('自定义 maxAge 生效且 includeSubDomains:false 时省略', () => {
    setNodeEnv('production')
    const res = setSecurityHeaders(NextResponse.next(), {
      hsts: { maxAge: 31536000, includeSubDomains: false, preload: false },
    })
    expect(res.headers.get('Strict-Transport-Security')).toBe('max-age=31536000')
  })
})

describe('其它安全头', () => {
  it('默认 X-Frame-Options=SAMEORIGIN、X-Content-Type-Options=nosniff', () => {
    const res = setSecurityHeaders(NextResponse.next())
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })

  it('frameOptions=DENY 覆盖', () => {
    const res = setSecurityHeaders(NextResponse.next(), { frameOptions: 'DENY' })
    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
  })

  it("xssProtection 默认 '1; mode=block'，false 时不写头（'0' 分支因 if 真值守卫不可达）", () => {
    expect(setSecurityHeaders(NextResponse.next()).headers.get('X-XSS-Protection')).toBe(
      '1; mode=block'
    )
    const res = setSecurityHeaders(NextResponse.next(), { xssProtection: false })
    // 实现中 `if (finalConfig.xssProtection)` 使 false 直接跳过写入，
    // 因此值映射里的 '0' 分支不可达 —— 已在 T613 报告中列为小缺陷。
    expect(res.headers.get('X-XSS-Protection')).toBeNull()
  })

  it('默认 Referrer-Policy / X-Permitted-Cross-Domain-Policies / X-Download-Options', () => {
    const res = setSecurityHeaders(NextResponse.next())
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin')
    expect(res.headers.get('X-Permitted-Cross-Domain-Policies')).toBe('none')
    expect(res.headers.get('X-Download-Options')).toBe('noopen')
  })

  it('默认 Permissions-Policy 禁用 camera/microphone', () => {
    const res = setSecurityHeaders(NextResponse.next())
    const pp = res.headers.get('Permissions-Policy') as string
    expect(pp).toContain("camera='none'")
    expect(pp).toContain("microphone='none'")
    expect(pp).toContain("geolocation='self'")
  })

  it('crossOriginOpenerPolicy / crossOriginResourcePolicy 写入', () => {
    const res = setSecurityHeaders(NextResponse.next())
    expect(res.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin')
    expect(res.headers.get('Cross-Origin-Resource-Policy')).toBe('same-site')
  })

  it('返回同一个 response 对象', () => {
    const base = NextResponse.next()
    expect(setSecurityHeaders(base)).toBe(base)
  })
})

describe('validateCSPConfig', () => {
  it('空配置（undefined）→ valid:true', () => {
    expect(validateCSPConfig(undefined).valid).toBe(true)
  })

  it("无 defaultSrc → invalid 并含明确错误", () => {
    const r = validateCSPConfig({ scriptSrc: ["'self'"] })
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('defaultSrc must be defined')
  })

  it("scriptSrc 含 'unsafe-inline' → invalid", () => {
    const r = validateCSPConfig({
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
    })
    expect(r.valid).toBe(false)
    expect(r.errors.join(' ')).toMatch(/unsafe-inline/)
  })

  it("scriptSrc 含 'unsafe-eval' → invalid", () => {
    const r = validateCSPConfig({
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-eval'"],
    })
    expect(r.valid).toBe(false)
    expect(r.errors.join(' ')).toMatch(/unsafe-eval/)
  })

  it('合法配置 valid:true', () => {
    const r = validateCSPConfig({ defaultSrc: ["'self'"], scriptSrc: ["'self'"] })
    expect(r.valid).toBe(true)
    expect(r.errors).toEqual([])
  })
})

describe('createSecurityConfig', () => {
  it('深合并：仅改 scriptSrc 时保留默认 defaultSrc', () => {
    const cfg = createSecurityConfig({
      contentSecurityPolicy: { scriptSrc: ["'self'", 'https://cdn.example.com'] },
    })
    expect(cfg.contentSecurityPolicy?.defaultSrc).toEqual(["'self'"])
    expect(cfg.contentSecurityPolicy?.scriptSrc).toEqual(["'self'", 'https://cdn.example.com'])
    expect(cfg.frameOptions).toBe('SAMEORIGIN')
  })

  it('深合并 hsts 与 permissionsPolicy', () => {
    const cfg = createSecurityConfig({
      hsts: { maxAge: 1000 },
      permissionsPolicy: { camera: ["'self'"] },
    })
    expect(cfg.hsts?.maxAge).toBe(1000)
    expect(cfg.hsts?.includeSubDomains).toBe(true)
    expect(cfg.permissionsPolicy?.camera).toEqual(["'self'"])
    expect(cfg.permissionsPolicy?.microphone).toEqual(["'none'"])
  })
})

describe('getAPIRouteCSP / getCSPNonce', () => {
  it("API 路由 CSP 禁止脚本：script-src 'none'", () => {
    const csp = getAPIRouteCSP()
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'none'")
    expect(csp).toContain("object-src 'none'")
  })

  it('CSP_NONCE 已设置时返回该值', () => {
    process.env.CSP_NONCE = 'fixed-nonce-value'
    expect(getCSPNonce()).toBe('fixed-nonce-value')
  })

  it('未设置/占位符时生成新的 16 字符 nonce', () => {
    delete process.env.CSP_NONCE
    const a = getCSPNonce()
    const b = getCSPNonce()
    expect(a.length).toBe(16)
    expect(b.length).toBe(16)
    expect(a).not.toBe(b)
  })

  it('CSP_NONCE 为占位符 {GENERATED_NONCE} 时不回显占位符', () => {
    process.env.CSP_NONCE = '{GENERATED_NONCE}'
    const nonce = getCSPNonce()
    expect(nonce).not.toBe('{GENERATED_NONCE}')
    expect(nonce.length).toBe(16)
  })
})

describe('withSecurityHeaders', () => {
  it('透传 handler 响应并追加安全头', async () => {
    const handler = withSecurityHeaders(async () => NextResponse.json({ ok: 1 }))
    const res = await handler(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })

  it('handler 抛错 → 500 INTERNAL_ERROR 且仍带安全头', async () => {
    const handler = withSecurityHeaders(async () => {
      throw new Error('boom')
    })
    const res = await handler(req())
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.error.type).toBe('INTERNAL_ERROR')
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN')
  })

  it('自定义 frameOptions 生效', async () => {
    const handler = withSecurityHeaders(async () => NextResponse.json({ ok: 1 }), {
      frameOptions: 'DENY',
    })
    const res = await handler(req())
    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
  })
})
