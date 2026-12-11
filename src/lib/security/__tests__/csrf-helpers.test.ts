/**
 * Tests for src/lib/security/csrf-helpers.ts
 *
 * 真实引用生产实现（零覆盖文件）。
 */

import { describe, it, expect } from 'vitest'
import {
  createSecureCookie,
  parseCookies,
  timingSafeCompare,
  isValidOrigin,
  isValidReferer,
} from '../csrf-helpers'

describe('csrf-helpers / createSecureCookie', () => {
  it('applies secure defaults', () => {
    const cookie = createSecureCookie('sid', 'abc')
    expect(cookie).toContain('sid=abc')
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).toContain('Max-Age=3600')
    expect(cookie).toContain('Path=/')
  })

  it('honours overridden attributes', () => {
    const cookie = createSecureCookie('sid', 'abc', {
      httpOnly: false,
      secure: false,
      sameSite: 'Lax',
      maxAge: 60,
      path: '/app',
      domain: 'example.com',
    })
    expect(cookie).not.toContain('HttpOnly')
    expect(cookie).not.toContain('Secure')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).toContain('Max-Age=60')
    expect(cookie).toContain('Path=/app')
    expect(cookie).toContain('Domain=example.com')
  })

  it('omits Domain when not provided', () => {
    expect(createSecureCookie('a', 'b')).not.toContain('Domain=')
  })
})

describe('csrf-helpers / parseCookies', () => {
  it('parses multiple cookies', () => {
    expect(parseCookies('a=1; b=2')).toEqual({ a: '1', b: '2' })
  })

  it('trims whitespace', () => {
    expect(parseCookies('  a=1 ;  b = 2 ')).toEqual({ a: '1', b: '2' })
  })

  it('keeps = inside the value', () => {
    expect(parseCookies('token=abc==')).toEqual({ token: 'abc==' })
  })

  it('ignores malformed fragments', () => {
    expect(parseCookies('a=1; junk; b=2')).toEqual({ a: '1', b: '2' })
  })

  it('returns an empty object for an empty header', () => {
    expect(parseCookies('')).toEqual({})
  })
})

describe('csrf-helpers / timingSafeCompare', () => {
  it('returns true for equal strings', () => {
    expect(timingSafeCompare('abcdef', 'abcdef')).toBe(true)
  })

  it('returns false for different strings of equal length', () => {
    expect(timingSafeCompare('abcdef', 'abcdeg')).toBe(false)
  })

  it('returns false for different lengths', () => {
    expect(timingSafeCompare('abc', 'abcd')).toBe(false)
  })

  it('returns false for empty or missing values', () => {
    expect(timingSafeCompare('', '')).toBe(false)
    expect(timingSafeCompare(null, 'a')).toBe(false)
    expect(timingSafeCompare('a', undefined)).toBe(false)
  })
})

describe('csrf-helpers / isValidOrigin', () => {
  it('accepts a whitelisted origin', () => {
    expect(isValidOrigin('https://example.com', ['https://example.com'])).toBe(true)
  })

  it('rejects an origin that is not whitelisted', () => {
    expect(isValidOrigin('https://evil.com', ['https://example.com'])).toBe(false)
  })

  it('rejects a missing origin', () => {
    expect(isValidOrigin(null, ['https://example.com'])).toBe(false)
  })

  it('rejects prefix-lookalike origins', () => {
    expect(isValidOrigin('https://example.com.evil.com', ['https://example.com'])).toBe(false)
  })
})

describe('csrf-helpers / isValidReferer', () => {
  it('accepts a referer from a whitelisted origin', () => {
    expect(isValidReferer('https://example.com/page?x=1', ['https://example.com'])).toBe(true)
  })

  it('rejects a referer from another origin', () => {
    expect(isValidReferer('https://evil.com/page', ['https://example.com'])).toBe(false)
  })

  it('rejects malformed referers', () => {
    expect(isValidReferer('not a url', ['https://example.com'])).toBe(false)
  })

  it('rejects a missing referer', () => {
    expect(isValidReferer(null, ['https://example.com'])).toBe(false)
  })
})
