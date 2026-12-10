/**
 * @fileoverview password.ts primitives — T552 coverage additions.
 *
 * Real implementation only (no mocking of the code under test); crypto is
 * not stubbed, so pbkdf2 work factor/constant-time behaviour is exercised
 * for real. Complements repository.test.ts (which goes through the
 * repository re-export) by exercising direct imports and the malformed-
 * input branches task T552 explicitly requires (malformed stored hash,
 * length-mismatch digests, dummy-hash semantics).
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import crypto from 'crypto'
import {
  hashPassword,
  verifyPassword,
  verifyPasswordWithDummyHash,
  timingSafeCompareHex,
  DUMMY_PASSWORD_HASH,
  DUMMY_PASSWORD_SALT,
  PBKDF2_ITERATIONS,
  PBKDF2_KEY_LENGTH,
  PBKDF2_DIGEST,
} from '../password'

describe('password.ts: hash format & constants (real pbkdf2)', () => {
  it('produces salt:hash with 32-hex salt and 128-hex digest', () => {
    const hashed = hashPassword('Abcdef12')
    const [salt, hash] = hashed.split(':')
    expect(salt).toMatch(/^[0-9a-f]{32}$/)
    expect(hash).toMatch(/^[0-9a-f]{128}$/)
    expect(hashed).not.toContain('Abcdef12')
  })

  it('pins the production work-factor constants', () => {
    expect(PBKDF2_ITERATIONS).toBe(10000)
    expect(PBKDF2_KEY_LENGTH).toBe(64)
    expect(PBKDF2_DIGEST).toBe('sha512')
  })

  it('DUMMY_PASSWORD_HASH uses the same format/salt constants', () => {
    const [salt, hash] = DUMMY_PASSWORD_HASH.split(':')
    expect(salt).toBe(DUMMY_PASSWORD_SALT)
    expect(hash).toMatch(/^[0-9a-f]{128}$/)
  })
})

describe('password.ts: verifyPassword malformed stored hashes', () => {
  it('rejects empty stored hash', () => {
    expect(verifyPassword('anything1', '')).toBe(false)
  })

  it('rejects stored hash without separator', () => {
    expect(verifyPassword('anything1', 'no-colon-here')).toBe(false)
  })

  it('rejects stored hash with empty digest', () => {
    const salt = hashPassword('Abcdef12').split(':')[0]
    expect(verifyPassword('Abcdef12', `${salt}:`)).toBe(false)
  })

  it('rejects stored hash with non-hex digest of correct length', () => {
    const salt = hashPassword('Abcdef12').split(':')[0]
    expect(verifyPassword('Abcdef12', `${salt}:${'zz'.repeat(64)}`)).toBe(false)
  })

  it('rejects stored hash with truncated (short) digest', () => {
    const [salt, hash] = hashPassword('Abcdef12').split(':')
    expect(verifyPassword('Abcdef12', `${salt}:${hash.slice(0, 32)}`)).toBe(false)
  })

  it('still consumes one pbkdf2 derivation for malformed stored hash', () => {
    const spy = vi.spyOn(crypto, 'pbkdf2Sync')
    try {
      expect(verifyPassword('Abcdef12', 'malformed')).toBe(false)
      expect(spy).toHaveBeenCalledTimes(1)
      const call = spy.mock.calls[0]
      expect(call[2]).toBe(PBKDF2_ITERATIONS)
      expect(call[3]).toBe(PBKDF2_KEY_LENGTH)
      expect(call[4]).toBe(PBKDF2_DIGEST)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('password.ts: verifyPassword round-trip / tampering', () => {
  it('verifies a unicode password round-trip', () => {
    const pw = 'Pässwörd1🔐'
    expect(verifyPassword(pw, hashPassword(pw))).toBe(true)
  })

  it('rejects a password differing only by trailing space', () => {
    const stored = hashPassword('Abcdef12')
    expect(verifyPassword('Abcdef12 ', stored)).toBe(false)
    expect(verifyPassword('Abcdef12', stored)).toBe(true)
  })

  it('rejects a stored digest with last hex char flipped (same length)', () => {
    const [salt, hash] = hashPassword('Abcdef12').split(':')
    const flipped = hash.slice(0, -1) + (hash.endsWith('0') ? '1' : '0')
    expect(verifyPassword('Abcdef12', `${salt}:${flipped}`)).toBe(false)
  })
})

describe('password.ts: timingSafeCompareHex', () => {
  it('returns true for identical hex digests', () => {
    const h = 'ab'.repeat(64)
    expect(timingSafeCompareHex(h, h)).toBe(true)
  })

  it('returns false for same-length digests differing in one nibble', () => {
    const a = 'ab'.repeat(64)
    const b = 'ab'.repeat(63) + 'ac'
    expect(timingSafeCompareHex(a, b)).toBe(false)
  })

  it('returns false (no throw) for length mismatch', () => {
    expect(() => timingSafeCompareHex('abcd', 'ab')).not.toThrow()
    expect(timingSafeCompareHex('abcd', 'ab')).toBe(false)
  })

  it('returns false (no throw) for empty inputs', () => {
    expect(timingSafeCompareHex('', '')).toBe(false)
    expect(timingSafeCompareHex('', 'ab'.repeat(64))).toBe(false)
  })

  it('returns false (no throw) for non-hex input', () => {
    expect(() => timingSafeCompareHex('zz'.repeat(64), 'zz'.repeat(64))).not.toThrow()
    expect(timingSafeCompareHex('zz'.repeat(64), 'zz'.repeat(64))).toBe(false)
  })
})

describe('password.ts: verifyPasswordWithDummyHash', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('never returns true for arbitrary passwords', () => {
    expect(verifyPasswordWithDummyHash('Abcdef12')).toBe(false)
    expect(verifyPasswordWithDummyHash('')).toBe(false)
    expect(verifyPasswordWithDummyHash('x'.repeat(200))).toBe(false)
  })

  it('performs exactly one pbkdf2 with the production work factor against the dummy salt', () => {
    const spy = vi.spyOn(crypto, 'pbkdf2Sync')
    try {
      verifyPasswordWithDummyHash('probe')
      expect(spy).toHaveBeenCalledTimes(1)
      const [pw, salt, iterations, keylen, digest] = spy.mock.calls[0]
      expect(pw).toBe('probe')
      expect(salt).toBe(DUMMY_PASSWORD_SALT)
      expect(iterations).toBe(PBKDF2_ITERATIONS)
      expect(keylen).toBe(PBKDF2_KEY_LENGTH)
      expect(digest).toBe(PBKDF2_DIGEST)
    } finally {
      spy.mockRestore()
    }
  })

  it('real and dummy paths use identical work factor (anti-enumeration invariant)', () => {
    const stored = hashPassword('Abcdef12')
    const spy = vi.spyOn(crypto, 'pbkdf2Sync')
    try {
      spy.mockClear()
      verifyPasswordWithDummyHash('x')
      const dummyCalls = spy.mock.calls.slice()
      spy.mockClear()
      verifyPassword('x', stored)
      const realCalls = spy.mock.calls.slice()
      expect(dummyCalls.length).toBe(realCalls.length)
      expect(dummyCalls.map((c) => [c[2], c[3], c[4]])).toEqual(
        realCalls.map((c) => [c[2], c[3], c[4]]),
      )
    } finally {
      spy.mockRestore()
    }
  })
})
