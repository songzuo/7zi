/**
 * Tests for src/lib/security/signature.ts
 *
 * 真实引用生产实现（零覆盖文件）；时间相关使用 vitest fake timers，
 * 外部边界（process.env）用 vi.stubEnv。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateSignature,
  generateSignatureWithTimestamp,
  validateSignature,
  validateSignatureWithTimestamp,
  signHTTPRequest,
  validateHTTPRequestSignature,
  addSignatureToHeaders,
  extractSignatureData,
  validateNextRequest,
  getSignatureSecret,
  signWithEnvSecret,
  validateWithEnvSecret,
  requiresSignatureValidation,
} from '../signature'

const SECRET = 'test-secret-value'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('signature / generateSignature', () => {
  it('is deterministic for the same payload', () => {
    const data = { method: 'post', path: '/api/x', body: 'a=1' }
    expect(generateSignature(data, SECRET)).toBe(generateSignature(data, SECRET))
  })

  it('uppercases the method in the payload', () => {
    expect(generateSignature({ method: 'post', path: '/a' }, SECRET)).toBe(
      generateSignature({ method: 'POST', path: '/a' }, SECRET)
    )
  })

  it('changes when the body changes', () => {
    expect(generateSignature({ method: 'POST', path: '/a', body: '1' }, SECRET)).not.toBe(
      generateSignature({ method: 'POST', path: '/a', body: '2' }, SECRET)
    )
  })

  it('changes when the secret changes', () => {
    expect(generateSignature({ method: 'POST', path: '/a' }, 's1')).not.toBe(
      generateSignature({ method: 'POST', path: '/a' }, 's2')
    )
  })

  it('supports different hash algorithms', () => {
    const data = { method: 'POST', path: '/a' }
    const sha256 = generateSignature(data, SECRET, 'sha256')
    const sha512 = generateSignature(data, SECRET, 'sha512')
    expect(sha256).not.toBe(sha512)
    expect(sha512.length).toBe(128)
  })

  it('includes the timestamp in the signed payload', () => {
    expect(generateSignature({ method: 'POST', path: '/a', timestamp: 1 }, SECRET)).not.toBe(
      generateSignature({ method: 'POST', path: '/a' }, SECRET)
    )
  })
})

describe('signature / generateSignatureWithTimestamp', () => {
  it('uses the current time as timestamp', () => {
    const result = generateSignatureWithTimestamp({ method: 'POST', path: '/a' }, { secret: SECRET })
    expect(result.timestamp).toBe(Date.now())
  })

  it('produces a signature matching validateSignature', () => {
    const result = generateSignatureWithTimestamp({ method: 'POST', path: '/a' }, { secret: SECRET })
    expect(
      validateSignature({ method: 'POST', path: '/a', timestamp: result.timestamp }, result.signature, SECRET)
    ).toBe(true)
  })
})

describe('signature / validateSignature', () => {
  it('accepts a correct signature', () => {
    const sig = generateSignature({ method: 'POST', path: '/a' }, SECRET)
    expect(validateSignature({ method: 'POST', path: '/a' }, sig, SECRET)).toBe(true)
  })

  it('rejects a tampered signature', () => {
    const sig = generateSignature({ method: 'POST', path: '/a' }, SECRET)
    expect(validateSignature({ method: 'POST', path: '/b' }, sig, SECRET)).toBe(false)
  })

  it('rejects a malformed signature without throwing', () => {
    expect(validateSignature({ method: 'POST', path: '/a' }, 'not-hex', SECRET)).toBe(false)
  })
})

describe('signature / validateSignatureWithTimestamp', () => {
  it('accepts a fresh request', () => {
    const result = generateSignatureWithTimestamp({ method: 'POST', path: '/a' }, { secret: SECRET })
    expect(
      validateSignatureWithTimestamp(
        { method: 'POST', path: '/a' },
        result.signature,
        result.timestamp,
        { secret: SECRET }
      )
    ).toEqual({ valid: true })
  })

  it('rejects a timestamp in the future', () => {
    const future = Date.now() + 60_000
    const sig = generateSignature({ method: 'POST', path: '/a', timestamp: future }, SECRET)
    const result = validateSignatureWithTimestamp(
      { method: 'POST', path: '/a' },
      sig,
      future,
      { secret: SECRET }
    )
    expect(result.valid).toBe(false)
    expect(result.reason).toBe('Timestamp is in the future')
  })

  it('rejects a stale request', () => {
    const old = Date.now() - 10 * 60 * 1000
    const sig = generateSignature({ method: 'POST', path: '/a', timestamp: old }, SECRET)
    const result = validateSignatureWithTimestamp(
      { method: 'POST', path: '/a' },
      sig,
      old,
      { secret: SECRET, maxAge: 60_000 }
    )
    expect(result.valid).toBe(false)
    expect(result.reason).toContain('Request too old')
  })

  it('rejects an invalid signature', () => {
    const result = validateSignatureWithTimestamp(
      { method: 'POST', path: '/a' },
      'a'.repeat(64),
      Date.now(),
      { secret: SECRET }
    )
    expect(result).toEqual({ valid: false, reason: 'Invalid signature' })
  })
})

describe('signature / signHTTPRequest + validateHTTPRequestSignature', () => {
  it('round-trips through plain record headers', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/x', { a: 1 }, { secret: SECRET })
    const result = validateHTTPRequestSignature(
      'POST',
      '/api/x',
      { a: 1 },
      { 'x-signature': signature, 'x-timestamp': String(timestamp) },
      { secret: SECRET }
    )
    expect(result.valid).toBe(true)
  })

  it('round-trips through a Headers instance', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/x', undefined, { secret: SECRET })
    const headers = new Headers()
    headers.set('X-Signature', signature)
    headers.set('X-Timestamp', String(timestamp))
    const result = validateHTTPRequestSignature('POST', '/api/x', undefined, headers, { secret: SECRET })
    expect(result.valid).toBe(true)
  })

  it('reports a missing signature header', () => {
    const result = validateHTTPRequestSignature('POST', '/api/x', undefined, {}, { secret: SECRET })
    expect(result).toEqual({ valid: false, reason: 'Missing X-Signature header' })
  })

  it('reports a missing timestamp header', () => {
    const result = validateHTTPRequestSignature(
      'POST',
      '/api/x',
      undefined,
      { 'x-signature': 'a'.repeat(64) },
      { secret: SECRET }
    )
    expect(result).toEqual({ valid: false, reason: 'Missing X-Timestamp header' })
  })

  it('reports an unparsable timestamp header', () => {
    const result = validateHTTPRequestSignature(
      'POST',
      '/api/x',
      undefined,
      { 'x-signature': 'a'.repeat(64), 'x-timestamp': 'abc' },
      { secret: SECRET }
    )
    expect(result.reason).toBe('Invalid X-Timestamp header')
  })

  it('detects body tampering', () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/x', { a: 1 }, { secret: SECRET })
    const result = validateHTTPRequestSignature(
      'POST',
      '/api/x',
      { a: 2 },
      { 'x-signature': signature, 'x-timestamp': String(timestamp) },
      { secret: SECRET }
    )
    expect(result.valid).toBe(false)
  })
})

describe('signature / addSignatureToHeaders', () => {
  it('writes both signature and timestamp headers', () => {
    const headers: Record<string, string> = {}
    addSignatureToHeaders(headers, 'POST', '/api/x', { a: 1 }, { secret: SECRET })
    expect(headers['X-Signature']).toBeTruthy()
    expect(headers['X-Timestamp']).toBe(String(Date.now()))
  })

  it('respects custom header names', () => {
    const headers: Record<string, string> = {}
    addSignatureToHeaders(
      headers,
      'POST',
      '/api/x',
      undefined,
      { secret: SECRET, headerName: 'X-Hub-Signature', timestampHeader: 'X-Hub-Timestamp' }
    )
    expect(headers['X-Hub-Signature']).toBeTruthy()
    expect(headers['X-Hub-Timestamp']).toBeTruthy()
  })
})

describe('signature / extractSignatureData', () => {
  it('extracts signature and timestamp', () => {
    const headers = new Headers({ 'X-Signature': 'abc', 'X-Timestamp': '123' })
    const result = extractSignatureData(headers)
    expect(result.signature).toBe('abc')
    expect(result.timestamp).toBe(123)
  })

  it('returns undefined when headers are absent', () => {
    const result = extractSignatureData(new Headers())
    expect(result.signature).toBeUndefined()
    expect(result.timestamp).toBeUndefined()
  })
})

describe('signature / validateNextRequest', () => {
  it('accepts a signed GET request (no body involved)', async () => {
    const { signature, timestamp } = signHTTPRequest('GET', '/api/x', undefined, { secret: SECRET })
    const request = new Request('https://example.com/api/x', {
      method: 'GET',
      headers: { 'X-Signature': signature, 'X-Timestamp': String(timestamp) },
    })
    const result = await validateNextRequest(request, SECRET)
    expect(result).toEqual({ valid: true })
  })

  it('accepts a body-signed POST (T853 fix: json() awaited)', async () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/x', { hello: 'world' }, { secret: SECRET })
    const request = new Request('https://example.com/api/x', {
      method: 'POST',
      body: JSON.stringify({ hello: 'world' }),
      headers: { 'X-Signature': signature, 'X-Timestamp': String(timestamp) },
    })
    const result = await validateNextRequest(request, SECRET)
    // T853: `body = await request.json()` — the real body now participates
    // in signature computation, so a correctly body-signed POST validates.
    expect(result).toEqual({ valid: true })
  })

  it('rejects a POST signed over {} when body is non-empty (T853 await fix)', async () => {
    const { signature, timestamp } = signHTTPRequest('POST', '/api/x', {}, { secret: SECRET })
    const request = new Request('https://example.com/api/x', {
      method: 'POST',
      body: JSON.stringify({ hello: 'world' }),
      headers: { 'X-Signature': signature, 'X-Timestamp': String(timestamp) },
    })
    const result = await validateNextRequest(request, SECRET)
    // Signature was computed over {}; real body {hello:'world'} differs →
    // must now FAIL (previously the un-awaited Promise stringified to "{}").
    expect(result.valid).toBe(false)
    expect(result.reason).toBe('Invalid signature')
  })
})

describe('signature / env secret helpers', () => {
  it('reads SIGNATURE_SECRET', () => {
    vi.stubEnv('SIGNATURE_SECRET', 'env-secret')
    expect(getSignatureSecret()).toBe('env-secret')
  })

  it('falls back to JWT_SECRET', () => {
    vi.stubEnv('SIGNATURE_SECRET', '')
    vi.stubEnv('JWT_SECRET', 'jwt-secret')
    expect(getSignatureSecret()).toBe('jwt-secret')
  })

  it('throws when no secret is configured', () => {
    vi.stubEnv('SIGNATURE_SECRET', '')
    vi.stubEnv('JWT_SECRET', '')
    expect(() => getSignatureSecret()).toThrow(/environment variable is required/)
  })

  it('signs and validates with the env secret', () => {
    vi.stubEnv('SIGNATURE_SECRET', 'env-secret')
    const { signature, timestamp } = signWithEnvSecret('POST', '/api/x', { a: 1 })
    const result = validateWithEnvSecret('POST', '/api/x', { a: 1 }, {
      'x-signature': signature,
      'x-timestamp': String(timestamp),
    })
    expect(result.valid).toBe(true)
  })
})

describe('signature / requiresSignatureValidation', () => {
  it('protects unsafe methods by default', () => {
    expect(requiresSignatureValidation('POST', '/api/x')).toBe(true)
    expect(requiresSignatureValidation('DELETE', '/api/x')).toBe(true)
    expect(requiresSignatureValidation('get', '/api/x')).toBe(false)
  })

  it('honours excludePaths', () => {
    expect(
      requiresSignatureValidation('POST', '/api/public/webhook', { excludePaths: ['/api/public'] })
    ).toBe(false)
  })

  it('honours protectedPaths', () => {
    expect(
      requiresSignatureValidation('POST', '/api/public/thing', { protectedPaths: ['/api/private'] })
    ).toBe(false)
    expect(
      requiresSignatureValidation('POST', '/api/private/thing', { protectedPaths: ['/api/private'] })
    ).toBe(true)
  })
})
