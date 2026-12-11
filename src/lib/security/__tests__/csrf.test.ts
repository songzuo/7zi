/**
 * Tests for src/lib/security/csrf.ts
 *
 * 真实引用生产实现（零覆盖文件）；时间相关使用 vitest fake timers。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateCSRFToken,
  validateCSRFToken,
  validateCSRFTokenWithExpiry,
  generateSessionCSRFToken,
  validateSessionCSRFToken,
  getCSRFTokenFromRequest,
  setCSRFTokenInResponse,
  getCSRFSecret,
  generateCSRFFromEnv,
  validateCSFFromEnv,
  shouldProtectFromCSRF,
  hasCSRFToken,
  isTokenExpired,
  getTokenRemainingTime,
  formatTokenExpiry,
} from '../csrf'

const SECRET = 'csrf-secret'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('csrf / generateCSRFToken', () => {
  it('produces a random.token format', () => {
    const { token } = generateCSRFToken({ secret: SECRET })
    expect(token.split('.')).toHaveLength(2)
    expect(token.split('.')[0]).toHaveLength(64)
  })

  it('produces different tokens on each call', () => {
    const a = generateCSRFToken({ secret: SECRET })
    const b = generateCSRFToken({ secret: SECRET })
    expect(a.token).not.toBe(b.token)
  })

  it('sets expiresAt relative to now', () => {
    const { expiresAt } = generateCSRFToken({ secret: SECRET, expiresIn: 1000 })
    expect(expiresAt).toBe(Date.now() + 1000)
  })

  it('defaults to a 24h expiry', () => {
    const { expiresAt } = generateCSRFToken({ secret: SECRET })
    expect(expiresAt).toBe(Date.now() + 24 * 60 * 60 * 1000)
  })
})

describe('csrf / validateCSRFToken', () => {
  it('accepts a freshly generated token', () => {
    const { token } = generateCSRFToken({ secret: SECRET })
    expect(validateCSRFToken(token, SECRET)).toBe(true)
  })

  it('accepts a token generated with a salt when the same salt is supplied', () => {
    const { token } = generateCSRFToken({ secret: SECRET, salt: 'pepper' })
    expect(validateCSRFToken(token, SECRET, 'pepper')).toBe(true)
  })

  it('rejects a token validated with a different salt', () => {
    const { token } = generateCSRFToken({ secret: SECRET, salt: 'pepper' })
    expect(validateCSRFToken(token, SECRET, 'other')).toBe(false)
  })

  it('rejects a token signed with a different secret', () => {
    const { token } = generateCSRFToken({ secret: SECRET })
    expect(validateCSRFToken(token, 'other-secret')).toBe(false)
  })

  it('rejects malformed token structures', () => {
    expect(validateCSRFToken('no-dot', SECRET)).toBe(false)
    expect(validateCSRFToken('a.b.c', SECRET)).toBe(false)
    expect(validateCSRFToken('.sig', SECRET)).toBe(false)
    expect(validateCSRFToken('rand.', SECRET)).toBe(false)
    expect(validateCSRFToken('', SECRET)).toBe(false)
  })

  it('rejects a signature that is not a sha256 hex digest', () => {
    expect(validateCSRFToken(`abc.${'z'.repeat(64)}`, SECRET)).toBe(false)
  })
})

describe('csrf / validateCSRFTokenWithExpiry', () => {
  it('accepts a non-expired token', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 60_000 })
    expect(validateCSRFTokenWithExpiry(tokenData, SECRET)).toBe(true)
  })

  it('rejects an expired token', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 1_000 })
    vi.advanceTimersByTime(2_000)
    expect(validateCSRFTokenWithExpiry(tokenData, SECRET)).toBe(false)
  })
})

describe('csrf / session tokens', () => {
  it('validates a session token against the right session', () => {
    const token = generateSessionCSRFToken('sess-1', SECRET)
    expect(validateSessionCSRFToken(token, 'sess-1', SECRET)).toBe(true)
  })

  it('rejects a session token bound to a different session', () => {
    const token = generateSessionCSRFToken('sess-1', SECRET)
    expect(validateSessionCSRFToken(token, 'sess-2', SECRET)).toBe(false)
  })

  it('rejects a token with the wrong number of segments', () => {
    expect(validateSessionCSRFToken('a.b', 'sess-1', SECRET)).toBe(false)
    expect(validateSessionCSRFToken('a.b.c.d', 'sess-1', SECRET)).toBe(false)
  })

  it('rejects a token with a bad signature format', () => {
    expect(validateSessionCSRFToken(`sess-1.nonce.${'z'.repeat(64)}`, 'sess-1', SECRET)).toBe(false)
  })

  it('rejects empty inputs', () => {
    expect(validateSessionCSRFToken('', 'sess-1', SECRET)).toBe(false)
    expect(validateSessionCSRFToken('a.b.c', '', SECRET)).toBe(false)
  })
})

describe('csrf / request helpers', () => {
  it('reads the token from the x-csrf-token header', () => {
    expect(getCSRFTokenFromRequest({ 'x-csrf-token': 'abc' })).toBe('abc')
  })

  it('reads the token from a Headers instance', () => {
    const headers = new Headers({ 'x-csrf-token': 'abc' })
    expect(getCSRFTokenFromRequest(headers)).toBe('abc')
  })

  it('falls back to body fields', () => {
    expect(getCSRFTokenFromRequest({}, { csrfToken: 'fromBody' })).toBe('fromBody')
    expect(getCSRFTokenFromRequest({}, { _csrf: 'fromCsrfField' })).toBe('fromCsrfField')
  })

  it('returns undefined when no token is present', () => {
    expect(getCSRFTokenFromRequest({})).toBeUndefined()
  })

  it('writes the token into response headers', () => {
    const headers = new Headers()
    setCSRFTokenInResponse(headers, 'tok')
    expect(headers.get('X-CSRF-Token')).toBe('tok')
  })

  it('detects whether a request carries a token', () => {
    expect(hasCSRFToken({ 'x-csrf-token': 'abc' })).toBe(true)
    expect(hasCSRFToken({})).toBe(false)
  })
})

describe('csrf / env secret helpers', () => {
  it('reads CSRF_SECRET', () => {
    vi.stubEnv('CSRF_SECRET', 'env-csrf')
    expect(getCSRFSecret()).toBe('env-csrf')
  })

  it('throws when CSRF_SECRET is missing', () => {
    vi.stubEnv('CSRF_SECRET', '')
    expect(() => getCSRFSecret()).toThrow(/CSRF_SECRET environment variable is required/)
  })

  it('generates and validates from the env secret', () => {
    vi.stubEnv('CSRF_SECRET', 'env-csrf')
    const { token } = generateCSRFFromEnv()
    expect(validateCSFFromEnv(token)).toBe(true)
  })
})

describe('csrf / method protection', () => {
  it('protects unsafe methods', () => {
    expect(shouldProtectFromCSRF('POST')).toBe(true)
    expect(shouldProtectFromCSRF('delete')).toBe(true)
  })

  it('does not protect safe methods', () => {
    expect(shouldProtectFromCSRF('GET')).toBe(false)
    expect(shouldProtectFromCSRF('HEAD')).toBe(false)
    expect(shouldProtectFromCSRF('OPTIONS')).toBe(false)
  })
})

describe('csrf / token expiry utilities', () => {
  it('detects expired tokens', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 1_000 })
    expect(isTokenExpired(tokenData)).toBe(false)
    vi.advanceTimersByTime(2_000)
    expect(isTokenExpired(tokenData)).toBe(true)
  })

  it('computes remaining time', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 60_000 })
    expect(getTokenRemainingTime(tokenData)).toBe(60_000)
    vi.advanceTimersByTime(90_000)
    expect(getTokenRemainingTime(tokenData)).toBe(0)
  })

  it('formats expiry in hours and minutes', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 3 * 60 * 60 * 1000 + 30 * 60 * 1000 })
    expect(formatTokenExpiry(tokenData)).toBe('3h 30m')
  })

  it('formats expiry in minutes', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 15 * 60 * 1000 })
    expect(formatTokenExpiry(tokenData)).toBe('15m')
  })

  it('formats sub-minute expiry', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 30_000 })
    expect(formatTokenExpiry(tokenData)).toBe('< 1m')
  })

  it('formats expired tokens', () => {
    const tokenData = generateCSRFToken({ secret: SECRET, expiresIn: 1_000 })
    vi.advanceTimersByTime(5_000)
    expect(formatTokenExpiry(tokenData)).toBe('Expired')
  })
})
