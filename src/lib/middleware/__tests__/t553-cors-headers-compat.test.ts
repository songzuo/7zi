import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  setCORSHeaders, handlePreflight, withCORS, createCORSConfig, validateCORSConfig, getCORSConfig,
} from '../cors'
import {
  setSecurityHeaders, withSecurityHeaders, createSecurityConfig, validateCSPConfig, getAPIRouteCSP, getCSPNonce,
} from '../security-headers'
import { getRequestHeader, ensureResponseHeaders, safeSetHeader } from '../internal-compat'
import { detectEncoding, decompressData, resetCompressionStats, getCompressionStats, getCompressionRatio, formatCompressionStats } from '../compression'
import { withRequestId, generateRequestId, getRequestId } from '../with-request-id'

function req(url = 'http://localhost/api/x', init?: RequestInit & { headers?: Record<string,string> }): NextRequest {
  return new NextRequest(url, init as never)
}

describe('T553 cors', () => {
  const cfg = createCORSConfig({ allowedOrigins: ['https://ok.example.com'], credentials: true })
  it('正常: createCORSConfig 合并默认并覆盖', () => {
    expect(cfg.allowedOrigins).toEqual(['https://ok.example.com'])
    expect(cfg.allowedMethods).toBeDefined()
  })
  it('正常: setCORSHeaders 允许origin回显+credentials头', () => {
    const r = req('http://localhost/api/x', { headers: { origin: 'https://ok.example.com' } })
    const res = setCORSHeaders(NextResponse.next(), r, cfg)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://ok.example.com')
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    expect(res.headers.get('Vary')).toBe('Origin')
  })
  it('异常: 不允许origin不回显Allow-Origin', () => {
    const r = req('http://localhost/api/x', { headers: { origin: 'https://evil.com' } })
    const res = setCORSHeaders(NextResponse.next(), r, cfg)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
  it('边界: 通配origin时回显具体origin(真实实现 isOriginAllowed(*)→原样回显)', () => {
    const r = req('http://localhost/api/x', { headers: { origin: 'https://any.com' } })
    const res = setCORSHeaders(NextResponse.next(), r, { allowedOrigins: ['*'], credentials: false })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://any.com')
  })
  it('边界: 子域通配 *.example.com 匹配子域', () => {
    const r = req('http://localhost/api/x', { headers: { origin: 'https://api.example.com' } })
    const res = setCORSHeaders(NextResponse.next(), r, { allowedOrigins: ['*.example.com'], credentials: false })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://api.example.com')
  })
  it('正常: handlePreflight OPTIONS→204 非OPTIONS→null', () => {
    expect(handlePreflight(req('http://localhost/api/x', { method: 'OPTIONS' }), cfg)?.status).toBe(204)
    expect(handlePreflight(req('http://localhost/api/x', { method: 'GET' }), cfg)).toBeNull()
  })
  it('正常: withCORS 允许origin透传handler响应', async () => {
    const h = withCORS(async () => NextResponse.json({ ok: 1 }), { allowedOrigins: ['https://ok.example.com'] })
    const res = await h(req('http://localhost/api/x', { headers: { origin: 'https://ok.example.com' } }))
    expect(res.status).toBe(200)
  })
  it('异常: withCORS 拒绝origin→403不调用handler', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: 1 }))
    const h = withCORS(handler as never, { allowedOrigins: ['https://ok.example.com'] })
    const res = await h(req('http://localhost/api/x', { headers: { origin: 'https://evil.com' } }))
    expect(res.status).toBe(403); expect(handler).not.toHaveBeenCalled()
  })
  it('异常: withCORS handler抛错→500 INTERNAL_ERROR', async () => {
    const h = withCORS(async () => { throw new Error('boom') }, { allowedOrigins: ['*'] })
    const res = await h(req('http://localhost/api/x'))
    expect(res.status).toBe(500)
  })
  it('校验: validateCORSConfig credentials+* 判invalid; 空origins判invalid; 合法判valid', () => {
    expect(validateCORSConfig({ ...cfg, allowedOrigins: ['*'], credentials: true }).valid).toBe(false)
    expect(validateCORSConfig(createCORSConfig({ allowedOrigins: [] })).valid).toBe(false)
    expect(validateCORSConfig(cfg).valid).toBe(true)
    expect(validateCORSConfig(createCORSConfig({ allowedMethods: ['FLY'] })).valid).toBe(false)
  })
  it('getCORSConfig override 合并', () => {
    expect(getCORSConfig({ allowedOrigins: ['https://a.com'] }).allowedOrigins).toEqual(['https://a.com'])
  })
})

describe('T553 security-headers', () => {
  it('正常: 默认设置 X-Frame-Options/X-Content-Type-Options/Referrer-Policy', () => {
    const res = setSecurityHeaders(NextResponse.next())
    expect(res.headers.get('X-Frame-Options')).toBeTruthy()
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.headers.get('Referrer-Policy')).toBeTruthy()
  })
  it('边界: reportOnly 时CSP写 Report-Only 头而非 CSP', () => {
    const res = setSecurityHeaders(NextResponse.next(), { contentSecurityPolicy: { defaultSrc: ["'self'"], reportOnly: true } as never })
    expect(res.headers.get('Content-Security-Policy-Report-Only')).toBeTruthy()
  })
  it('正常: withSecurityHeaders 透传并加头', async () => {
    const h = withSecurityHeaders(async () => NextResponse.json({ ok: 1 }))
    const res = await h(req())
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })
  it('异常: withSecurityHeaders handler抛错→500且仍有安全头', async () => {
    const h = withSecurityHeaders(async () => { throw new Error('x') })
    const res = await h(req())
    expect(res.status).toBe(500)
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })
  it('validateCSPConfig: unsafe-inline/unsafe-eval判invalid, 空config判valid', () => {
    expect(validateCSPConfig({ defaultSrc: ["'self'"], scriptSrc: ["'unsafe-inline'"] } as never).valid).toBe(false)
    expect(validateCSPConfig({ defaultSrc: ["'self'"], scriptSrc: ["'unsafe-eval'"] } as never).valid).toBe(false)
    expect(validateCSPConfig(undefined as never).valid).toBe(true)
    expect(validateCSPConfig({ defaultSrc: ["'self'"] } as never).valid).toBe(true)
  })
  it('getAPIRouteCSP 含 default-src self 与 script-src none', () => {
    const csp = getAPIRouteCSP()
    expect(csp).toContain("default-src 'self'"); expect(csp).toContain("script-src 'none'")
  })
  it('createSecurityConfig 深合并CSP不丢失默认defaultSrc', () => {
    const c = createSecurityConfig({ contentSecurityPolicy: { scriptSrc: ["'self'"] } as never })
    expect(c.contentSecurityPolicy?.defaultSrc).toBeDefined()
  })
  it('getCSPNonce 非空字符串且长度>0', () => { expect(getCSPNonce().length).toBeGreaterThan(0) })
})

describe('T553 internal-compat', () => {
  it('正常: Headers.get 读取', () => {
    expect(getRequestHeader({ headers: new Headers({ 'x-a': '1' }) }, 'x-a')).toBe('1')
  })
  it('边界: Map大小写不敏感', () => {
    const m = new Map([['X-Upper', 'v']])
    expect(getRequestHeader({ headers: m }, 'x-upper')).toBe('v')
  })
  it('边界: 普通对象大小写不敏感', () => {
    expect(getRequestHeader({ headers: { 'X-K': 'v2' } }, 'x-k')).toBe('v2')
  })
  it('异常: 无headers/undefined请求返回null不崩', () => {
    expect(getRequestHeader({}, 'x')).toBeNull()
    expect(getRequestHeader(undefined, 'x')).toBeNull()
    expect(getRequestHeader({ headers: { 'x-n': 123 } }, 'x-n')).toBeNull()
  })
  it('正常: ensureResponseHeaders 给空对象补 set/get/has 并可回读', () => {
    const target: Record<string, unknown> = {}
    const h = ensureResponseHeaders(target)
    h!.set('A', '1')
    expect(h!.get('A')).toBe('1'); expect(h!.has('A')).toBe(true); expect(h!.has('B')).toBe(false)
  })
  it('异常: ensureResponseHeaders 对null返回null, safeSetHeader静默不崩', () => {
    expect(ensureResponseHeaders(null)).toBeNull()
    expect(() => safeSetHeader(null, 'A', '1')).not.toThrow()
    const t: Record<string, unknown> = {}
    safeSetHeader(t, 'X-K', 'v')
    expect((t.headers as { get: (k: string) => string }).get('X-K')).toBe('v')
  })
  it('边界: 已有真实Headers时set双写不丢', () => {
    const t = { headers: new Headers() }
    const h = ensureResponseHeaders(t)
    h!.set('Y', '2')
    expect(t.headers.get('Y')).toBe('2')
  })
})

describe('T553 compression detect/stats', () => {
  beforeEach(() => resetCompressionStats())
  it('detectEncoding: br优先于gzip(null→null, 空→null)', () => {
    expect(detectEncoding('gzip, br')).toBe('br')
    expect(detectEncoding('gzip')).toBe('gzip')
    expect(detectEncoding(null)).toBeNull()
    expect(detectEncoding('deflate')).toBeNull()
    expect(detectEncoding('BR')).toBe('br')
  })
  it('stats: reset后total=0 ratio=0 format含字符串', () => {
    const s = getCompressionStats()
    expect(s.totalRequests).toBe(0)
    expect(getCompressionRatio()).toBe(0)
    expect(typeof formatCompressionStats()).toBe('string')
  })
  it('decompressData 对gzip往返', async () => {
    const { gzip } = await import('zlib')
    const { promisify } = await import('util')
    const gz = promisify(gzip)
    const orig = Buffer.from('hello t553 '.repeat(50))
    const packed = await gz(orig) as Buffer
    const out = await decompressData(packed, 'gzip')
    expect(out.toString()).toBe(orig.toString())
  })
})

describe('T553 with-request-id', () => {
  it('generateRequestId 返回UUID格式且两次不相等', () => {
    const a = generateRequestId(), b = generateRequestId()
    expect(a).toMatch(/^[0-9a-f-]{36}$/); expect(a).not.toBe(b)
  })
  it('正常: withRequestId 透传响应并注入 x-request-id 头', async () => {
    const h = withRequestId(async () => NextResponse.json({ ok: 1 }))
    const res = await h(req('http://localhost/api/x'))
    expect(res.headers.get('x-request-id')).toBeTruthy()
  })
  it('异常: handler抛错时生成500响应且带x-request-id', async () => {
    const h = withRequestId(async () => { throw new Error('boom') })
    const res = await h(req('http://localhost/api/x'))
    expect(res.status).toBe(500)
    expect(res.headers.get('x-request-id')).toBeTruthy()
  })
  it('getRequestId: 有头返回头值 无头返回 unknown', () => {
    expect(getRequestId(req('http://localhost/api/x', { headers: { 'x-request-id': 'rid-9' } }))).toBe('rid-9')
    expect(getRequestId(req('http://localhost/api/x'))).toBe('unknown')
  })
})
