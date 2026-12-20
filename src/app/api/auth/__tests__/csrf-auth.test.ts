import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import {
  withCsrfProtection,
  validateRequestCsrf,
  generateCsrfToken,
  createCsrfErrorResponse,
} from '@/lib/middleware/csrf'

// Mock cookies
vi.mock('next/headers', () => ({
  cookies: vi.fn(),
}))

let mockCookieStore: {
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
}

function setCookieValue(value: string | undefined): void {
  mockCookieStore.get.mockImplementation((name: string) =>
    name === 'csrf_token' && value !== undefined ? { name, value } : undefined
  )
}

function makeRequest(init: { method?: string; token?: string; origin?: string; host?: string; path?: string } = {}): NextRequest {
  const headers = new Headers()
  if (init.token) headers.set('x-csrf-token', init.token)
  if (init.origin) headers.set('origin', init.origin)
  if (init.host) headers.set('host', init.host)
  return new NextRequest(`http://localhost${init.path ?? '/api/auth/login'}`, {
    method: init.method ?? 'POST',
    headers,
  })
}

const okHandler = vi.fn(async () => NextResponse.json({ success: true }))

beforeEach(() => {
  vi.clearAllMocks()
  mockCookieStore = { get: vi.fn(), set: vi.fn() }
  vi.mocked(cookies).mockImplementation(() => Promise.resolve(mockCookieStore as never))
  setCookieValue(undefined)
  okHandler.mockClear()
})

describe('Auth routes CSRF handling', () => {
  describe('CSRF exemption for /api/auth/*', () => {
    it('should exempt /api/auth/login from CSRF protection', async () => {
      const handler = withCsrfProtection(okHandler, { exemptPaths: ['/api/auth/*'] })
      const res = await handler(makeRequest({ path: '/api/auth/login', method: 'POST' }))
      expect(res.status).toBe(200)
      expect(res.headers.get('X-CSRF-Validated')).toBeNull()
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    it('should exempt /api/auth/register from CSRF protection', async () => {
      const handler = withCsrfProtection(okHandler, { exemptPaths: ['/api/auth/*'] })
      const res = await handler(makeRequest({ path: '/api/auth/register', method: 'POST' }))
      expect(res.status).toBe(200)
      expect(res.headers.get('X-CSRF-Validated')).toBeNull()
      expect(okHandler).toHaveBeenCalledTimes(1)
    })

    it('should exempt /api/auth/refresh from CSRF protection', async () => {
      const handler = withCsrfProtection(okHandler, { exemptPaths: ['/api/auth/*'] })
      const res = await handler(makeRequest({ path: '/api/auth/refresh', method: 'POST' }))
      expect(res.status).toBe(200)
      expect(res.headers.get('X-CSRF-Validated')).toBeNull()
    })

    it('should not exempt /api/user/preferences', async () => {
      const handler = withCsrfProtection(okHandler, { exemptPaths: ['/api/auth/*'] })
      const res = await handler(makeRequest({ path: '/api/user/preferences', method: 'POST' }))
      expect(res.status).toBe(403)
      expect(okHandler).not.toHaveBeenCalled()
    })
  })

  describe('CSRF token validation for auth-like routes', () => {
    it('should validate matching signed CSRF tokens', async () => {
      const token = await generateCsrfToken(true)
      setCookieValue(token)
      const handler = withCsrfProtection(okHandler, { useSignedTokens: true })
      const res = await handler(makeRequest({ method: 'POST', token }))
      expect(res.status).toBe(200)
      expect(res.headers.get('X-CSRF-Validated')).toBe('true')
    })

    it('should reject mismatched signed CSRF tokens', async () => {
      const token = await generateCsrfToken(true)
      const otherToken = await generateCsrfToken(true)
      setCookieValue(otherToken)
      const handler = withCsrfProtection(okHandler, { useSignedTokens: true })
      const res = await handler(makeRequest({ method: 'POST', token }))
      expect(res.status).toBe(403)
      expect(okHandler).not.toHaveBeenCalled()
    })

    it('should reject requests without CSRF token', async () => {
      const handler = withCsrfProtection(okHandler, { useSignedTokens: true })
      const res = await handler(makeRequest({ method: 'POST' }))
      expect(res.status).toBe(403)
      expect(okHandler).not.toHaveBeenCalled()
    })

    it('should return proper CSRF error response format', async () => {
      const handler = withCsrfProtection(okHandler, { useSignedTokens: true })
      const res = await handler(makeRequest({ method: 'POST' }))
      const body = await res.json()
      expect(res.status).toBe(403)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('CSRF_VALIDATION_FAILED')
    })
  })

  describe('validateRequestCsrf helper', () => {
    it('should return false when cookie token is missing', async () => {
      setCookieValue(undefined)
      const req = new Request('http://localhost/api/auth/login', { headers: { 'x-csrf-token': 'aabb' } })
      await expect(validateRequestCsrf(req, false)).resolves.toBe(false)
    })

    it('should return false when header token is missing', async () => {
      setCookieValue('aabb')
      const req = new Request('http://localhost/api/auth/login')
      await expect(validateRequestCsrf(req, false)).resolves.toBe(false)
    })

    it('should return true when tokens match', async () => {
      setCookieValue('aabbcc')
      const req = new Request('http://localhost/api/auth/login', { headers: { 'x-csrf-token': 'aabbcc' } })
      await expect(validateRequestCsrf(req, false)).resolves.toBe(true)
    })

    it('should return false when tokens do not match', async () => {
      setCookieValue('aabbcc')
      const req = new Request('http://localhost/api/auth/login', { headers: { 'x-csrf-token': 'ddeeff' } })
      await expect(validateRequestCsrf(req, false)).resolves.toBe(false)
    })

    it('should reject invalid signed tokens', async () => {
      setCookieValue('bad-token')
      const req = new Request('http://localhost/api/auth/login', { headers: { 'x-csrf-token': 'bad-token' } })
      await expect(validateRequestCsrf(req, true)).resolves.toBe(false)
    })

    it('should accept valid signed tokens', async () => {
      const token = await generateCsrfToken(true)
      setCookieValue(token)
      const req = new Request('http://localhost/api/auth/login', { headers: { 'x-csrf-token': token } })
      await expect(validateRequestCsrf(req, true)).resolves.toBe(true)
    })
  })

  describe('generateCsrfToken', () => {
    it('should generate signed JWT token (3 segments)', async () => {
      const token = await generateCsrfToken(true)
      expect(token.split('.')).toHaveLength(3)
    })

    it('should generate UUID when not signed', async () => {
      const token = await generateCsrfToken(false)
      expect(token).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      )
    })

    it('should generate unique tokens', async () => {
      const a = await generateCsrfToken(false)
      const b = await generateCsrfToken(false)
      expect(a).not.toBe(b)
    })
  })

  describe('createCsrfErrorResponse', () => {
    it('should return 403 with standard error format', async () => {
      const res = createCsrfErrorResponse()
      const body = await res.json()
      expect(res.status).toBe(403)
      expect(body.error.type).toBe('CSRF_VALIDATION_FAILED')
      expect(typeof body.error.timestamp).toBe('string')
    })

    it('should support custom error message', async () => {
      const res = createCsrfErrorResponse('Custom CSRF error')
      const body = await res.json()
      expect(body.error.message).toBe('Custom CSRF error')
    })
  })
})