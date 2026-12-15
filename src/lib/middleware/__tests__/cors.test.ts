/**
 * CORS 中间件安全回归测试（T613）
 *
 * 覆盖 src/lib/middleware/cors.ts，重点为：
 * - origin 白名单匹配（含子域通配、裸域名不匹配、'*' 与凭证组合）
 * - 预检请求返回头集与状态码
 * - 被拒 origin → 403、CORS 凭证头
 * - 配置校验错误路径
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

import {
  isOriginAllowed,
  setCORSHeaders,
  handlePreflight,
  withCORS,
  createCORSConfig,
  validateCORSConfig,
  getCORSConfig,
} from '../cors'

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    api: vi.fn(),
  },
}))

function req(
  url = 'http://localhost/api/x',
  init: RequestInit & { headers?: Record<string, string> } = {}
): NextRequest {
  return new NextRequest(url, init as never)
}

function setNodeEnv(value: string): void {
  // NODE_ENV 在 TS 类型上只读，测试期需绕过赋值保护
  ;(process.env as unknown as Record<string, string | undefined>).NODE_ENV = value
}

const LEGIT = 'https://app.example.com'

describe('isOriginAllowed', () => {
  it('exact match 命中同源', () => {
    expect(isOriginAllowed(LEGIT, ['https://app.example.com'])).toBe(true)
  })

  it('null / 空 origin 一律不匹配', () => {
    expect(isOriginAllowed(null, ['https://app.example.com'])).toBe(false)
    expect(isOriginAllowed('', ['*'])).toBe(false)
  })

  it('空白名单时不匹配任何 origin', () => {
    expect(isOriginAllowed(LEGIT, [])).toBe(false)
  })

  it("'*' 通配放行任意 origin", () => {
    expect(isOriginAllowed('https://evil.example.com', ['*'])).toBe(true)
  })

  it('子域通配 *.example.com 匹配子域', () => {
    expect(isOriginAllowed('https://api.example.com', ['*.example.com'])).toBe(true)
  })

  it('子域通配 *.example.com 不匹配裸域名', () => {
    expect(isOriginAllowed('https://example.com', ['*.example.com'])).toBe(false)
  })

  it('子域通配不匹配后缀欺骗（fakeexample.com）', () => {
    expect(isOriginAllowed('https://fakeexample.com', ['*.example.com'])).toBe(false)
  })

  it('子域通配不匹配多级后缀欺骗（api.example.com.evil.com）', () => {
    expect(isOriginAllowed('https://api.example.com.evil.com', ['*.example.com'])).toBe(false)
  })

  it('精确 origin 不因端口差异匹配', () => {
    expect(isOriginAllowed('http://localhost:3001', ['http://localhost:3000'])).toBe(false)
  })
})

describe('setCORSHeaders', () => {
  const cfg = createCORSConfig({ allowedOrigins: [LEGIT], credentials: true })

  it('白名单 origin 被回显，且 credentials=true', () => {
    const r = req('http://localhost/api/x', { headers: { origin: LEGIT } })
    const res = setCORSHeaders(NextResponse.next(), r, cfg)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(LEGIT)
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
    expect(res.headers.get('Vary')).toBe('Origin')
  })

  it('始终写入 Allow-Methods（默认全集）', () => {
    const r = req('http://localhost/api/x', { headers: { origin: LEGIT } })
    const res = setCORSHeaders(NextResponse.next(), r, cfg)
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('OPTIONS')
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('PATCH')
  })

  it('始终写入 Allow-Headers 且含 Authorization', () => {
    const r = req('http://localhost/api/x', { headers: { origin: LEGIT } })
    const res = setCORSHeaders(NextResponse.next(), r, cfg)
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('X-CSRF-Token')
  })

  it('写入 Expose-Headers 与 Max-Age', () => {
    const r = req('http://localhost/api/x', { headers: { origin: LEGIT } })
    const res = setCORSHeaders(NextResponse.next(), r, cfg)
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain('X-RateLimit-Limit')
    expect(res.headers.get('Access-Control-Max-Age')).toBe('86400')
  })

  it('自定义 allowedMethods 生效', () => {
    const r = req('http://localhost/api/x', { headers: { origin: LEGIT } })
    const res = setCORSHeaders(NextResponse.next(), r, {
      allowedOrigins: [LEGIT],
      allowedMethods: ['GET', 'POST'],
    })
    expect(res.headers.get('Access-Control-Allow-Methods')).toBe('GET, POST')
  })

  it('credentials=false 时不写 Allow-Credentials', () => {
    const r = req('http://localhost/api/x', { headers: { origin: LEGIT } })
    const res = setCORSHeaders(NextResponse.next(), r, {
      allowedOrigins: [LEGIT],
      credentials: false,
    })
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBeNull()
  })

  it('非白名单 origin 不被回显（无 Access-Control-Allow-Origin）', () => {
    const r = req('http://localhost/api/x', { headers: { origin: 'https://evil.example.com' } })
    const res = setCORSHeaders(NextResponse.next(), r, cfg)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it("无 origin 头且配置 '*' 时写入通配", () => {
    const r = req('http://localhost/api/x')
    const res = setCORSHeaders(NextResponse.next(), r, {
      allowedOrigins: ['*'],
      credentials: false,
    })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
  })
})

// R275：生产环境禁止回退到通配 origin
describe('生产环境通配 origin 收紧（R275）', () => {
  const prevEnv = process.env.NODE_ENV
  const prevOrigins = process.env.ALLOWED_ORIGINS

  afterEach(() => {
    setNodeEnv(prevEnv as string)
    if (prevOrigins === undefined) {
      delete process.env.ALLOWED_ORIGINS
    } else {
      process.env.ALLOWED_ORIGINS = prevOrigins
    }
  })

  it('生产 + credentials:true + 通配 origin → 不输出 "*"', () => {
    setNodeEnv('production')
    process.env.ALLOWED_ORIGINS = 'https://app.example.com'
    const r = req('http://localhost/api/x', { headers: { origin: 'https://evil.example.com' } })
    const res = setCORSHeaders(NextResponse.next(), r, {
      allowedOrigins: ['*'],
      credentials: true,
    })
    expect(res.headers.get('Access-Control-Allow-Origin')).not.toBe('*')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect(res.headers.get('Access-Control-Allow-Credentials')).toBe('true')
  })

  it('生产 + credentials:true + 通配 origin + 白名单命中 → 回显白名单来源', () => {
    setNodeEnv('production')
    process.env.ALLOWED_ORIGINS = 'https://app.example.com'
    const r = req('http://localhost/api/x', { headers: { origin: 'https://app.example.com' } })
    const res = setCORSHeaders(NextResponse.next(), r, {
      allowedOrigins: ['*'],
      credentials: true,
    })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://app.example.com')
  })

  it('生产 + credentials:false + 通配 origin → 仍不输出通配（生产一律禁止）', () => {
    setNodeEnv('production')
    process.env.ALLOWED_ORIGINS = ''
    const r = req('http://localhost/api/x')
    const res = setCORSHeaders(NextResponse.next(), r, {
      allowedOrigins: ['*'],
      credentials: false,
    })
    expect(res.headers.get('Access-Control-Allow-Origin')).not.toBe('*')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('开发环境保留通配行为（仅开发）', () => {
    setNodeEnv('development')
    process.env.ALLOWED_ORIGINS = ''
    const r = req('http://localhost/api/x')
    const res = setCORSHeaders(NextResponse.next(), r, {
      allowedOrigins: ['*'],
      credentials: false,
    })
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
  })
})

describe('handlePreflight', () => {
  const cfg = createCORSConfig({ allowedOrigins: [LEGIT], credentials: true })

  it('OPTIONS 请求返回 204 且带 CORS 头', () => {
    const r = req('http://localhost/api/x', {
      method: 'OPTIONS',
      headers: { origin: LEGIT },
    })
    const res = handlePreflight(r, cfg)
    expect(res?.status).toBe(204)
    expect(res?.headers.get('Access-Control-Allow-Origin')).toBe(LEGIT)
    expect(res?.headers.get('Access-Control-Allow-Methods')).toBeTruthy()
  })

  it('非 OPTIONS 请求返回 null', () => {
    const r = req('http://localhost/api/x', { method: 'GET', headers: { origin: LEGIT } })
    expect(handlePreflight(r, cfg)).toBeNull()
  })
})

describe('withCORS', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('白名单 origin 透传 handler 结果并带 CORS 头', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: 1 }))
    const h = withCORS(handler as never, { allowedOrigins: [LEGIT] })
    const res = await h(req('http://localhost/api/x', { headers: { origin: LEGIT } }))
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(LEGIT)
  })

  it('非白名单 origin → 403 CORS_ERROR 且 handler 不执行', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: 1 }))
    const h = withCORS(handler as never, { allowedOrigins: [LEGIT] })
    const res = await h(req('http://localhost/api/x', { headers: { origin: 'https://evil.com' } }))
    const body = await res.json()
    expect(res.status).toBe(403)
    expect(body.error.type).toBe('CORS_ERROR')
    expect(handler).not.toHaveBeenCalled()
  })

  it('无 origin 头（同源/非浏览器请求）放行 handler', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: 1 }))
    const h = withCORS(handler as never, { allowedOrigins: [LEGIT] })
    const res = await h(req('http://localhost/api/x'))
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
  })

  it('handler 抛错 → 500 INTERNAL_ERROR 仍带 CORS 头', async () => {
    const h = withCORS(
      (async () => {
        throw new Error('boom')
      }) as never,
      { allowedOrigins: [LEGIT] }
    )
    const res = await h(req('http://localhost/api/x', { headers: { origin: LEGIT } }))
    const body = await res.json()
    expect(res.status).toBe(500)
    expect(body.error.type).toBe('INTERNAL_ERROR')
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(LEGIT)
  })

  it('预检请求短路 handler，返回 204', async () => {
    const handler = vi.fn(async () => NextResponse.json({ ok: 1 }))
    const h = withCORS(handler as never, { allowedOrigins: [LEGIT] })
    const res = await h(
      req('http://localhost/api/x', { method: 'OPTIONS', headers: { origin: LEGIT } })
    )
    expect(res.status).toBe(204)
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('validateCORSConfig', () => {
  it('合法配置 valid:true', () => {
    const cfg = createCORSConfig({ allowedOrigins: [LEGIT], credentials: true })
    const result = validateCORSConfig(cfg)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it("allowedOrigins 含 '*' 且 credentials:true → invalid", () => {
    const result = validateCORSConfig({
      allowedOrigins: ['*'],
      credentials: true,
    })
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toMatch(/credentials/)
  })

  it('allowedOrigins 为空 → invalid', () => {
    const result = validateCORSConfig({ allowedOrigins: [] })
    expect(result.valid).toBe(false)
  })

  it('allowedOrigins 含空白项 → invalid', () => {
    const result = validateCORSConfig({ allowedOrigins: [''] })
    expect(result.valid).toBe(false)
    expect(result.errors.some(e => e.includes('Invalid origin'))).toBe(true)
  })

  it('非法 HTTP method → invalid', () => {
    const cfg = createCORSConfig({ allowedOrigins: [LEGIT], allowedMethods: ['FLY'] })
    const result = validateCORSConfig(cfg)
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toMatch(/Invalid HTTP method/)
  })

  it('method 大小写不敏感（get 合法）', () => {
    const cfg = createCORSConfig({ allowedOrigins: [LEGIT], allowedMethods: ['get'] })
    expect(validateCORSConfig(cfg).valid).toBe(true)
  })
})

describe('getCORSConfig / 生产环境 ALLOWED_ORIGINS', () => {
  const prevEnv = process.env.NODE_ENV
  const prevOrigins = process.env.ALLOWED_ORIGINS

  afterEach(() => {
    setNodeEnv(prevEnv as string)
    if (prevOrigins === undefined) {
      delete process.env.ALLOWED_ORIGINS
    } else {
      process.env.ALLOWED_ORIGINS = prevOrigins
    }
    vi.resetModules()
  })

  it('非 production 时默认放行 localhost:3000/3001', () => {
    setNodeEnv('test')
    const cfg = getCORSConfig()
    expect(cfg.allowedOrigins).toContain('http://localhost:3000')
    expect(cfg.allowedOrigins).toContain('http://localhost:3001')
  })

  // DEFAULT_PROD_CONFIG.allowedOrigins 在模块加载期由环境变量一次性求值，
  // 因此必须用 resetModules + 动态 import 在干净模块状态下验证。
  it('production 且未设置 ALLOWED_ORIGINS → 默认空白名单', async () => {
    setNodeEnv('production')
    delete process.env.ALLOWED_ORIGINS
    vi.resetModules()
    const fresh = await import('../cors')
    expect(fresh.getCORSConfig().allowedOrigins).toEqual([])
  })

  it('production 读取 ALLOWED_ORIGINS 逗号分隔并 trim', async () => {
    setNodeEnv('production')
    process.env.ALLOWED_ORIGINS = 'https://a.example.com, https://b.example.com'
    vi.resetModules()
    const fresh = await import('../cors')
    expect(fresh.getCORSConfig().allowedOrigins).toEqual([
      'https://a.example.com',
      'https://b.example.com',
    ])
  })

  it('override 合并优先于默认', () => {
    const cfg = getCORSConfig({ allowedOrigins: ['https://only.example.com'] })
    expect(cfg.allowedOrigins).toEqual(['https://only.example.com'])
    expect(cfg.credentials).toBe(true)
  })
})
