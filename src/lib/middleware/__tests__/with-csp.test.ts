import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

import { withCSP } from '../with-csp'
import { createSecurityConfig } from '../security-headers'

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

describe('withCSP', () => {
  // Default preset
  it('default preset writes Content-Security-Policy header', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'default' })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    const csp = res.headers.get('Content-Security-Policy') as string
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("object-src 'none'")
  })

  // API preset
  it('api preset writes Content-Security-Policy header', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'api' })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    const csp = res.headers.get('Content-Security-Policy') as string
    expect(csp).toContain("script-src 'none'")
    expect(csp).toContain("style-src 'none'")
  })

  // Page preset
  it('page preset writes Content-Security-Policy header', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'page' })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    const csp = res.headers.get('Content-Security-Policy') as string
    expect(csp).toContain("script-src 'self' 'unsafe-inline'")
    expect(csp).toContain("style-src 'self' 'unsafe-inline'")
  })

  // No config falls back to default
  it('no config falls back to default CSP', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler)
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Security-Policy')).toBeDefined()
  })

  // Custom directives
  it('custom directives override presets', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, {
      preset: 'api',
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.example.com'],
      },
    })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Security-Policy')).toContain(
      "script-src 'self' https://cdn.example.com"
    )
  })

  // reportOnly mode
  it('reportOnly mode writes Content-Security-Policy-Report-Only instead of CSP', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'default', reportOnly: true })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Security-Policy-Report-Only')).toBeTruthy()
    expect(res.headers.get('Content-Security-Policy')).toBeNull()
  })

  // reportUri
  it('reportUri adds report-uri directive', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, {
      preset: 'default',
      reportUri: 'https://reports.example.com/csp',
    })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Security-Policy')).toContain(
      'report-uri https://reports.example.com/csp'
    )
  })

  // Auto nonce generation
  it('auto nonce generation adds nonce to script-src and style-src', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'default', nonce: true })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    const csp = res.headers.get('Content-Security-Policy') as string
    const nonceHeader = res.headers.get('x-csp-nonce') as string
    expect(nonceHeader.length).toBeGreaterThan(0)
    expect(res.headers.get('Content-Security-Policy')).toContain(`'nonce-${nonceHeader}'`)
  })

  // Custom nonce value
  it('custom nonce value is used when provided', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, {
      preset: 'default',
      nonce: true,
      nonceValue: 'fixed-test-nonce-value',
    })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('x-csp-nonce')).toBe('fixed-test-nonce-value')
  })

  // Handler error still applies CSP (returns 500 with CSP)
  it('handler error returns 500 with CSP applied', async () => {
    const handler = async (_req: NextRequest) => {
      throw new Error('boom')
    }
    const wrapped = withCSP(handler, { preset: 'api' })
    const res = await wrapped(req())
    expect(res.status).toBe(500)
    expect(res.headers.get('Content-Security-Policy')).toContain("script-src 'none'")
  })

  // onViolation hook called on handler error
  it('onViolation hook is called when handler throws', async () => {
    const onViolation = vi.fn()
    const handler = async (_req: NextRequest) => {
      throw new Error('violation')
    }
    const wrapped = withCSP(handler, { onViolation })
    await wrapped(req())
    expect(onViolation).toHaveBeenCalledTimes(1)
    expect(onViolation).toHaveBeenCalledWith(expect.any(Error), expect.any(NextRequest))
  })

  // Concurrent request nonce isolation
  it('concurrent requests get isolated nonces', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'default', nonce: true })

    const promises = Array.from({ length: 10 }, (_) => wrapped(req()))
    const responses = await Promise.all(promises)

    const nonces = responses.map((r) => r.headers.get('x-csp-nonce') as string)
    const uniqueNonces = new Set(nonces)
    expect(uniqueNonces.size).toBe(10)
  })

  // Response carries nonce info for templates
  it('response carries nonce info via x-csp-nonce header', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'default', nonce: true })
    const res = await wrapped(req())
    expect(res.status).toBe(200)
    const nonce = res.headers.get('x-csp-nonce')
    expect(nonce).toBeDefined()
    expect(nonce!.length).toBeGreaterThan(0)
  })

  // CSP header name correctness
  it('non-reportOnly uses Content-Security-Policy header name', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'default', reportOnly: false })
    const res = await wrapped(req())
    expect(res.headers.get('Content-Security-Policy')).toBeTruthy()
  })
})
// Additional coverage for cspPresets and nonce uniqueness
describe('withCSP additional', () => {
  it('cspPresets.default allows unsafe-inline for styles', async () => {
    const { cspPresets } = await import('../with-csp')
    expect(cspPresets.default.styleSrc).toContain("'unsafe-inline'")
  })

  it('two requests with auto nonce get different nonces', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'default', nonce: true })
    const res1 = await wrapped(req())
    const res2 = await wrapped(req())
    const nonce1 = res1.headers.get('x-csp-nonce')
    const nonce2 = res2.headers.get('x-csp-nonce')
    expect(nonce1).toBeDefined()
    expect(nonce2).toBeDefined()
    expect(nonce1).not.toBe(nonce2)
  })

  it('api preset csp from parse contains script-src none', async () => {
    const handler = async (_req: NextRequest) => NextResponse.json({ ok: true })
    const wrapped = withCSP(handler, { preset: 'api' })
    const res = await wrapped(req())
    const csp = res.headers.get('Content-Security-Policy') as string
    expect(csp).toContain("script-src 'none'")
    expect(csp).toContain("default-src 'self'")
  })
})
