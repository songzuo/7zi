/**
 * Regression tests for the T556 baseline red:
 * `csrf / session tokens > validates a session token against the right session`
 *
 * 根因（实现 bug，已修 src/lib/security/csrf.ts）：
 * generateSessionCSRFToken 发出 `${sessionId}.${nonce}.${signature}`（3 段），
 * 而 validateSessionCSRFToken 旧实现用 `const [data, signature] = token.split('.')`
 * 把 data 取成 sessionId、signature 取成 nonce —— 形状与签发端不一致，
 * 任何合法生成 token 都不可能通过校验（且 timingSafeEqual 长度不一致抛错被 catch）。
 * 修复：按 3 段解析、签名取最后一段、对 `${sessionId}.${nonce}` 重算 HMAC，
 * 并对非 hex 签名做长度守卫后 timingSafeEqual（与 validateCSRFToken 同口径）。
 *
 * 本文件只新增、不改既有 csrf.test.ts 的任何断言。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateSessionCSRFToken,
  validateSessionCSRFToken,
  generateCSRFToken,
  validateCSRFToken,
} from '../csrf'

const SECRET = 'regression-secret'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('csrf-session-regression / round-trip (baseline red)', () => {
  it('a freshly generated session token validates against its own session', () => {
    const token = generateSessionCSRFToken('sess-42', SECRET)
    expect(token.split('.')).toHaveLength(3)
    expect(validateSessionCSRFToken(token, 'sess-42', SECRET)).toBe(true)
  })

  it('every generation is unique yet still validates (nonce differs)', () => {
    const a = generateSessionCSRFToken('sess-42', SECRET)
    const b = generateSessionCSRFToken('sess-42', SECRET)
    expect(a).not.toBe(b)
    expect(validateSessionCSRFToken(a, 'sess-42', SECRET)).toBe(true)
    expect(validateSessionCSRFToken(b, 'sess-42', SECRET)).toBe(true)
  })
})

describe('csrf-session-regression / tampering', () => {
  it('rejects a token whose nonce segment was altered', () => {
    const token = generateSessionCSRFToken('sess-42', SECRET)
    const [sid, , sig] = token.split('.')
    expect(validateSessionCSRFToken(`${sid}.deadbeef.${sig}`, 'sess-42', SECRET)).toBe(false)
  })

  it('rejects a token whose signature was altered', () => {
    const token = generateSessionCSRFToken('sess-42', SECRET)
    const [sid, nonce] = token.split('.')
    expect(validateSessionCSRFToken(`${sid}.${nonce}.${'0'.repeat(64)}`, 'sess-42', SECRET)).toBe(false)
  })

  it('rejects a token validated with the wrong secret', () => {
    const token = generateSessionCSRFToken('sess-42', SECRET)
    expect(validateSessionCSRFToken(token, 'sess-42', 'other-secret')).toBe(false)
  })
})

describe('csrf-session-regression / malformed inputs', () => {
  it('rejects empty segments', () => {
    expect(validateSessionCSRFToken('..', 'sess-42', SECRET)).toBe(false)
    expect(validateSessionCSRFToken('.nonce.sig', 'sess-42', SECRET)).toBe(false)
    expect(validateSessionCSRFToken('sess-42..sig', 'sess-42', SECRET)).toBe(false)
    expect(validateSessionCSRFToken('sess-42.nonce.', 'sess-42', SECRET)).toBe(false)
  })

  it('rejects wrong segment counts', () => {
    expect(validateSessionCSRFToken('sess-42', 'sess-42', SECRET)).toBe(false)
    expect(validateSessionCSRFToken('sess-42.nonce', 'sess-42', SECRET)).toBe(false)
    expect(validateSessionCSRFToken('a.b.c.d', 'a', SECRET)).toBe(false)
  })

  it('rejects non-hex signatures without throwing', () => {
    expect(() =>
      validateSessionCSRFToken(`sess-42.nonce.${'z'.repeat(64)}`, 'sess-42', SECRET)
    ).not.toThrow()
    expect(validateSessionCSRFToken(`sess-42.nonce.${'z'.repeat(64)}`, 'sess-42', SECRET)).toBe(false)
    expect(validateSessionCSRFToken(`sess-42.nonce.short`, 'sess-42', SECRET)).toBe(false)
  })
})

describe('csrf-session-regression / session binding (security)', () => {
  it('a token minted for one session cannot be replayed for another', () => {
    const token = generateSessionCSRFToken('victim-session', SECRET)
    expect(validateSessionCSRFToken(token, 'attacker-session', SECRET)).toBe(false)
    expect(validateSessionCSRFToken(token, 'victim-session', SECRET)).toBe(true)
  })

  it('session ids containing lookalike prefixes do not collide', () => {
    const token = generateSessionCSRFToken('sess-1', SECRET)
    expect(validateSessionCSRFToken(token, 'sess-1'.slice(0, -1), SECRET)).toBe(false)
    expect(validateSessionCSRFToken(token, 'sess-12', SECRET)).toBe(false)
  })
})

describe('csrf-session-regression / validateCSRFToken length guard', () => {
  it('non-hex / short signatures return false instead of throwing', () => {
    expect(() => validateCSRFToken(`abc.${'z'.repeat(64)}`, SECRET)).not.toThrow()
    expect(validateCSRFToken(`abc.${'z'.repeat(64)}`, SECRET)).toBe(false)
    expect(validateCSRFToken('abc.deadbeef', SECRET)).toBe(false)
    expect(validateCSRFToken('abc.', SECRET)).toBe(false)
  })

  it('a real token still validates after the guard was added', () => {
    const { token } = generateCSRFToken({ secret: SECRET })
    expect(validateCSRFToken(token, SECRET)).toBe(true)
    expect(validateCSRFToken(token, 'wrong')).toBe(false)
  })
})
