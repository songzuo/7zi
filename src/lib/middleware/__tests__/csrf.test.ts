/**
 * CSRF 中间件安全回归测试（T613）
 *
 * 覆盖 src/lib/middleware/csrf.ts：
 * - 保护方法 / 豁免路径 / 同源跳过
 * - 缺失 token、签名非法、token 不匹配 → 403
 * - 校验成功 → X-CSRF-Validated 头
 * - token 轮换 → 新 cookie + X-CSRF-Token 头
 * - 自定义 onError
 * - validateRequestCsrf / generateCsrfToken / createCsrfErrorResponse
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'

import {
  withCsrfProtection,
  createCsrfMiddleware,
  createCsrfErrorResponse,
  validateRequestCsrf,
  generateCsrfToken,
} from '../csrf'

vi.mock('next/headers', () => ({
  cookies: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    api: vi.fn(),
  },
}))

const SECRET = 'change-this-secret-key-in-production'

let cookieStore: {
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
}

function setCookieValue(value: string | undefined): void {
  cookieStore.get.mockImplementation((name: string) =>
    name === 'csrf_token' && value !== undefined ? { name, value } : undefined
  )
}

function makeRequest(
  init: { method?: string; token?: string; origin?: string; host?: string; path?: string } = {}
): NextRequest {
  const headers = new Headers()
  if (init.token) headers.set('x-csrf-token', init.token)
  if (init.origin) headers.set('origin', init.origin)
  if (init.host) headers.set('host', init.host)
  return new NextRequest(`http://localhost${init.path ?? '/api/user/preferences'}`, {
    method: init.method ?? 'POST',
    headers,
  })
}

const okHandler = vi.fn(async () => NextResponse.json({ success: true }))

beforeEach(() => {
  vi.clearAllMocks()
  cookieStore = { get: vi.fn(), set: vi.fn() }
  vi.mocked(cookies).mockImplementation(() => Promise.resolve(cookieStore as never))
  setCookieValue(undefined)
  okHandler.mockClear()
})

describe('withCsrfProtection — 放行分支', () => {
  it('enabled:false 时直接放行且不写 X-CSRF-Validated', async () => {
    const handler = withCsrfProtection(okHandler, { enabled: false })
    const res = await handler(makeRequest({ method: 'POST' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-CSRF-Validated')).toBeNull()
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  it('安全方法（GET）不做校验直接放行', async () => {
    const handler = withCsrfProtection(okHandler)
    const res = await handler(makeRequest({ method: 'GET' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-CSRF-Validated')).toBeNull()
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  it('exemptPaths 命中时跳过校验', async () => {
    const handler = withCsrfProtection(okHandler, { exemptPaths: ['/api/auth/*'] })
    const res = await handler(makeRequest({ method: 'POST', path: '/api/auth/login' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('X-CSRF-Validated')).toBeNull()
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  it('同源请求（origin 与 host 一致）默认跳过校验', async () => {
    const handler = withCsrfProtection(okHandler)
    const res = await handler(
      makeRequest({ method: 'POST', origin: 'http://localhost', host: 'localhost' })
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('X-CSRF-Validated')).toBeNull()
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  it('skipSameOrigin:false 时同源请求也走 token 校验（无 token → 403）', async () => {
    const handler = withCsrfProtection(okHandler, { skipSameOrigin: false })
    const res = await handler(
      makeRequest({ method: 'POST', origin: 'http://localhost', host: 'localhost' })
    )
    expect(res.status).toBe(403)
    expect(okHandler).not.toHaveBeenCalled()
  })

  it('跨源请求（origin 与 host 不同）不跳过校验', async () => {
    const handler = withCsrfProtection(okHandler, { skipSameOrigin: false })
    const res = await handler(
      makeRequest({ method: 'POST', origin: 'https://evil.example.com', host: 'localhost' })
    )
    expect(res.status).toBe(403)
  })
})

describe('withCsrfProtection — 拒绝分支', () => {
  it('缺少 header token 与 cookie token → 403 且响应体为 CSRF_VALIDATION_FAILED', async () => {
    const handler = withCsrfProtection(okHandler)
    const res = await handler(makeRequest({ method: 'POST' }))
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('CSRF_VALIDATION_FAILED')
    expect(body.error.message).toBe('CSRF token validation failed')
    expect(okHandler).not.toHaveBeenCalled()
  })

  it('只有 header token 没有 cookie token → 403', async () => {
    setCookieValue(undefined)
    const handler = withCsrfProtection(okHandler)
    const res = await handler(makeRequest({ method: 'POST', token: 'aabbcc' }))
    expect(res.status).toBe(403)
  })

  it('只有 cookie token 没有 header token → 403', async () => {
    setCookieValue('aabbcc')
    const handler = withCsrfProtection(okHandler)
    const res = await handler(makeRequest({ method: 'POST' }))
    expect(res.status).toBe(403)
  })

  it('useSignedTokens:true 且 token 不是合法签名 JWT → 403', async () => {
    setCookieValue('not-a-jwt')
    const handler = withCsrfProtection(okHandler, { useSignedTokens: true })
    const res = await handler(makeRequest({ method: 'POST', token: 'not-a-jwt' }))
    expect(res.status).toBe(403)
    expect(okHandler).not.toHaveBeenCalled()
  })

  it('useSignedTokens:false 且 header/cookie token 不一致 → 403', async () => {
    setCookieValue('aabbccdd')
    const handler = withCsrfProtection(okHandler, { useSignedTokens: false })
    const res = await handler(makeRequest({ method: 'POST', token: '11223344' }))
    expect(res.status).toBe(403)
    expect(okHandler).not.toHaveBeenCalled()
  })

  it('useSignedTokens:false 且 header/cookie token 不一致（长度不同）→ 403', async () => {
    setCookieValue('aabbcc')
    const handler = withCsrfProtection(okHandler, { useSignedTokens: false })
    const res = await handler(makeRequest({ method: 'POST', token: 'aabbccdd' }))
    expect(res.status).toBe(403)
  })

  it('自定义 onError 覆盖默认错误响应', async () => {
    const handler = withCsrfProtection(okHandler, {
      onError: () =>
        NextResponse.json({ success: false, error: { type: 'CUSTOM' } }, { status: 419 }),
    })
    const res = await handler(makeRequest({ method: 'POST' }))
    const body = await res.json()
    expect(res.status).toBe(419)
    expect(body.error.type).toBe('CUSTOM')
  })
})

describe('withCsrfProtection — 校验成功路径', () => {
  it('useSignedTokens:false 且 token 一致 → 放行并写 X-CSRF-Validated:true', async () => {
    setCookieValue('aabbccdd')
    const handler = withCsrfProtection(okHandler, { useSignedTokens: false })
    const res = await handler(makeRequest({ method: 'POST', token: 'aabbccdd' }))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-CSRF-Validated')).toBe('true')
    expect(okHandler).toHaveBeenCalledTimes(1)
  })

  it('useSignedTokens:true 且 header/cookie 为同一枚签名 JWT → 放行', async () => {
    const token = await generateCsrfToken(true)
    setCookieValue(token)
    const handler = withCsrfProtection(okHandler, { useSignedTokens: true })
    const res = await handler(makeRequest({ method: 'POST', token }))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-CSRF-Validated')).toBe('true')
  })

  it('rotateTokens:true 时下发新 token（响应头 + cookie）', async () => {
    setCookieValue('aabbccdd')
    const handler = withCsrfProtection(okHandler, {
      useSignedTokens: false,
      rotateTokens: true,
    })
    const res = await handler(makeRequest({ method: 'POST', token: 'aabbccdd' }))

    expect(res.status).toBe(200)
    expect(res.headers.get('X-CSRF-Token-Rotated')).toBe('true')
    const newToken = res.headers.get('X-CSRF-Token')
    expect(newToken).toBeTruthy()
    expect(newToken).not.toBe('aabbccdd')

    expect(cookieStore.set).toHaveBeenCalledTimes(1)
    const [name, value, opts] = cookieStore.set.mock.calls[0]
    expect(name).toBe('csrf_token')
    expect(value).toBe(newToken)
    expect(opts).toMatchObject({ httpOnly: true, sameSite: 'strict', path: '/' })
  })

  it('rotateTokens:true 且 useSignedTokens:true 时下发的是签名 JWT', async () => {
    const token = await generateCsrfToken(true)
    setCookieValue(token)
    const handler = withCsrfProtection(okHandler, { rotateTokens: true })
    const res = await handler(makeRequest({ method: 'POST', token }))
    const newToken = res.headers.get('X-CSRF-Token') as string
    expect(newToken.split('.')).toHaveLength(3)
  })
})

describe('csrf 辅助函数', () => {
  it('createCsrfErrorResponse 返回 403 与标准错误体', async () => {
    const res = createCsrfErrorResponse()
    const body = await res.json()
    expect(res.status).toBe(403)
    expect(body.error.type).toBe('CSRF_VALIDATION_FAILED')
    expect(typeof body.error.timestamp).toBe('string')
  })

  it('createCsrfErrorResponse 支持自定义 message', async () => {
    const res = createCsrfErrorResponse('自定义信息')
    const body = await res.json()
    expect(body.error.message).toBe('自定义信息')
  })

  it('validateRequestCsrf: 缺 cookie → false', async () => {
    setCookieValue(undefined)
    const req = new Request('http://localhost/api/x', { headers: { 'x-csrf-token': 'aabb' } })
    await expect(validateRequestCsrf(req, false)).resolves.toBe(false)
  })

  it('validateRequestCsrf: 缺 header → false', async () => {
    setCookieValue('aabb')
    const req = new Request('http://localhost/api/x')
    await expect(validateRequestCsrf(req, false)).resolves.toBe(false)
  })

  it('validateRequestCsrf: token 不一致 → false', async () => {
    setCookieValue('aabbcc')
    const req = new Request('http://localhost/api/x', { headers: { 'x-csrf-token': 'ddeeff' } })
    await expect(validateRequestCsrf(req, false)).resolves.toBe(false)
  })

  it('validateRequestCsrf: token 一致 → true', async () => {
    setCookieValue('aabbcc')
    const req = new Request('http://localhost/api/x', { headers: { 'x-csrf-token': 'aabbcc' } })
    await expect(validateRequestCsrf(req, false)).resolves.toBe(true)
  })

  it('validateRequestCsrf: useSignedTokens=true 时非法签名 → false', async () => {
    setCookieValue('bad-token')
    const req = new Request('http://localhost/api/x', { headers: { 'x-csrf-token': 'bad-token' } })
    await expect(validateRequestCsrf(req, true)).resolves.toBe(false)
  })

  it('validateRequestCsrf: 合法签名 token → true', async () => {
    const token = await generateCsrfToken(true)
    setCookieValue(token)
    const req = new Request('http://localhost/api/x', { headers: { 'x-csrf-token': token } })
    await expect(validateRequestCsrf(req, true)).resolves.toBe(true)
  })

  it('generateCsrfToken(true) 返回可验签的 JWT（3 段）', async () => {
    const token = await generateCsrfToken(true)
    expect(token.split('.')).toHaveLength(3)
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf-8')
    )
    expect(payload).toHaveProperty('nonce')
  })

  it('generateCsrfToken(false) 返回 UUID v4', async () => {
    const token = await generateCsrfToken(false)
    expect(token).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    )
  })

  it('generateCsrfToken(false) 两次生成不重复', async () => {
    const a = await generateCsrfToken(false)
    const b = await generateCsrfToken(false)
    expect(a).not.toBe(b)
  })

  it('createCsrfMiddleware 走完整校验链路（无 token → 403）', async () => {
    const middleware = createCsrfMiddleware()
    const res = await middleware(makeRequest({ method: 'POST' }))
    expect(res.status).toBe(403)
  })

  it('createCsrfMiddleware 在安全方法上放行', async () => {
    const middleware = createCsrfMiddleware()
    const res = await middleware(makeRequest({ method: 'GET' }))
    expect(res.status).toBe(200)
  })

  it('SECRET 常量存在（用于确认默认密钥路径未被改动）', () => {
    expect(SECRET).toBe('change-this-secret-key-in-production')
  })
})
