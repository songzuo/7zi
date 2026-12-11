/**
 * T695 crypto coverage — 真实用例（不 mock 被测逻辑，只隔离 process.env 边界）
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  encryptApiKey,
  decryptApiKey,
  getEncryptionSecret,
  generateSecureToken,
  generateUUID,
  encryptSensitiveData,
  decryptSensitiveData,
} from './index'

const SECRET = 'test-secret-key-32-chars-long!!'
const SECRET2 = 'other-secret-key-32-chars-long!!'

let savedAgent: string | undefined
let savedJwt: string | undefined

beforeEach(() => {
  savedAgent = process.env.AGENT_ENCRYPTION_SECRET
  savedJwt = process.env.JWT_SECRET
  delete process.env.AGENT_ENCRYPTION_SECRET
  delete process.env.JWT_SECRET
})
afterEach(() => {
  if (savedAgent === undefined) delete process.env.AGENT_ENCRYPTION_SECRET
  else process.env.AGENT_ENCRYPTION_SECRET = savedAgent
  if (savedJwt === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = savedJwt
})

describe('encrypt/decrypt roundtrip edge cases', () => {
  it('empty plaintext roundtrips', () => {
    const enc = encryptApiKey('', SECRET)
    expect(decryptApiKey(enc, SECRET)).toBe('')
  })
  it('single char plaintext roundtrips', () => {
    expect(decryptApiKey(encryptApiKey('a', SECRET), SECRET)).toBe('a')
  })
  it('unicode/emoji/chinese plaintext roundtrips', () => {
    const p = '你好世界🔑 café — naïve'
    expect(decryptApiKey(encryptApiKey(p, SECRET), SECRET)).toBe(p)
  })
  it('long plaintext (10k chars) roundtrips', () => {
    const p = 'x'.repeat(10000)
    expect(decryptApiKey(encryptApiKey(p, SECRET), SECRET)).toBe(p)
  })
  it('plaintext with colons/newlines/tabs roundtrips', () => {
    const p = 'a:b:c\nd\te: f'
    const enc = encryptApiKey(p, SECRET)
    // ciphertext format has exactly one separator colon despite plaintext colons
    expect(enc.split(':')).toHaveLength(2)
    expect(decryptApiKey(enc, SECRET)).toBe(p)
  })
  it('plaintext that looks like hex roundtrips', () => {
    const p = 'deadbeefcafe0123456789abcdef'
    expect(decryptApiKey(encryptApiKey(p, SECRET), SECRET)).toBe(p)
  })
  it('plaintext with leading/trailing spaces is preserved (no trim)', () => {
    const p = '  padded  '
    expect(decryptApiKey(encryptApiKey(p, SECRET), SECRET)).toBe(p)
  })
  it('short secret roundtrips deterministically (same secret decrypts)', () => {
    const enc = encryptApiKey('hello', 's')
    expect(decryptApiKey(enc, 's')).toBe('hello')
  })
  it('long (>32) secret roundtrips', () => {
    const s = 'L'.repeat(100)
    expect(decryptApiKey(encryptApiKey('hello', s), s)).toBe('hello')
  })
  it('empty secret roundtrips if scrypt accepts it', () => {
    const enc = encryptApiKey('hello', '')
    expect(decryptApiKey(enc, '')).toBe('hello')
  })
})

describe('ciphertext format & tampering', () => {
  it('ciphertext parts are valid even-length hex', () => {
    const enc = encryptApiKey('hello world', SECRET)
    const [iv, data] = enc.split(':')
    expect(iv).toMatch(/^[0-9a-f]{32}$/)
    expect(data).toMatch(/^[0-9a-f]+$/)
    expect(data.length % 2).toBe(0)
    // AES block padded: at least one 16-byte block
    expect(data.length).toBeGreaterThanOrEqual(32)
  })
  it('uppercase hex ciphertext still decrypts (Buffer hex is case-insensitive)', () => {
    const enc = encryptApiKey('case-test', SECRET)
    expect(decryptApiKey(enc.toUpperCase(), SECRET)).toBe('case-test')
  })
  it('extra colon segment is ignored by split destructuring', () => {
    const enc = encryptApiKey('case-test', SECRET)
    expect(decryptApiKey(enc + ':extra', SECRET)).toBe('case-test')
  })
  it('decrypt empty string throws', () => {
    expect(() => decryptApiKey('', SECRET)).toThrow()
  })
  it('decrypt string without colon throws', () => {
    expect(() => decryptApiKey('abcdef0123456789', SECRET)).toThrow()
  })
  it('decrypt invalid iv (too short) throws', () => {
    expect(() => decryptApiKey('00:00112233445566778899aabbccddeeff', SECRET)).toThrow()
  })
  it('decrypt odd-length (half-byte appended) ciphertext throws deterministically', () => {
    // Regression anchor: tampering last hex char only fails via CBC padding (~255/256);
    // odd hex length makes Buffer drop the dangling nibble -> truncated block -> always throws
    const enc = encryptApiKey('tamper-anchor-plaintext-value', SECRET)
    expect(() => decryptApiKey(enc + 'F', SECRET)).toThrow()
    expect(() => decryptApiKey(enc.slice(0, -1), SECRET)).toThrow()
  })
  it('decrypt truncated ciphertext throws', () => {
    const enc = encryptApiKey('a fairly long plaintext value here', SECRET)
    const [iv, data] = enc.split(':')
    expect(() => decryptApiKey(`${iv}:${data.slice(0, 8)}`, SECRET)).toThrow()
  })
  it('decrypt with non-hex iv throws', () => {
    expect(() => decryptApiKey('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz:00112233445566778899aabbccddeeff', SECRET)).toThrow()
  })
  it('wrong secret never yields original plaintext', () => {
    const enc = encryptApiKey('sk-very-secret-value-123456', SECRET)
    let out: string | undefined
    try { out = decryptApiKey(enc, SECRET2) } catch { out = undefined }
    expect(out).not.toBe('sk-very-secret-value-123456')
  })
})

describe('getEncryptionSecret env handling', () => {
  it('exactly 32 chars returned unchanged', () => {
    process.env.AGENT_ENCRYPTION_SECRET = 'a'.repeat(32)
    expect(getEncryptionSecret()).toBe('a'.repeat(32))
  })
  it('longer than 32 chars returned unchanged (no truncation)', () => {
    const s = 'b'.repeat(64)
    process.env.AGENT_ENCRYPTION_SECRET = s
    expect(getEncryptionSecret()).toBe(s)
  })
  it('31 chars padded with single 0', () => {
    process.env.AGENT_ENCRYPTION_SECRET = 'c'.repeat(31)
    expect(getEncryptionSecret()).toBe('c'.repeat(31) + '0')
  })
  it('empty AGENT secret falls back to JWT_SECRET', () => {
    process.env.AGENT_ENCRYPTION_SECRET = ''
    process.env.JWT_SECRET = 'j'.repeat(32)
    expect(getEncryptionSecret()).toBe('j'.repeat(32))
  })
  it('both empty throws with required message', () => {
    process.env.AGENT_ENCRYPTION_SECRET = ''
    process.env.JWT_SECRET = ''
    expect(() => getEncryptionSecret()).toThrow(/AGENT_ENCRYPTION_SECRET or JWT_SECRET/)
  })
  it('JWT fallback is padded when short', () => {
    process.env.JWT_SECRET = 'jwt'
    expect(getEncryptionSecret()).toBe('jwt' + '0'.repeat(29))
  })
})

describe('generateSecureToken', () => {
  it('batch of 50 tokens are all unique', () => {
    const set = new Set(Array.from({ length: 50 }, () => generateSecureToken()))
    expect(set.size).toBe(50)
  })
  it('all tokens are lowercase hex 64 chars', () => {
    for (let i = 0; i < 10; i++) expect(generateSecureToken()).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('generateUUID (crypto re-export)', () => {
  const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  it('matches UUID v4 format', () => {
    expect(generateUUID()).toMatch(UUID_V4)
  })
  it('batch of 20 uuids unique and well-formed', () => {
    const ids = Array.from({ length: 20 }, () => generateUUID())
    expect(new Set(ids).size).toBe(20)
    ids.forEach(id => expect(id).toMatch(UUID_V4))
  })
})

describe('sensitive data with env secret', () => {
  it('throws when no secret env and none provided', () => {
    expect(() => encryptSensitiveData('x')).toThrow(/AGENT_ENCRYPTION_SECRET or JWT_SECRET/)
  })
  it('decryptSensitiveData without env/secret throws', () => {
    const enc = encryptApiKey('x', SECRET)
    expect(() => decryptSensitiveData(enc)).toThrow()
  })
  it('custom secret bypasses missing env entirely', () => {
    const enc = encryptSensitiveData('data-42', SECRET)
    expect(decryptSensitiveData(enc, SECRET)).toBe('data-42')
  })
  it('JWT_SECRET env is used by default when AGENT secret absent', () => {
    // SECRET is 31 chars -> getEncryptionSecret pads one '0'; explicit raw SECRET does NOT decrypt
    process.env.JWT_SECRET = SECRET
    const enc = encryptSensitiveData('jwt-data')
    expect(decryptSensitiveData(enc)).toBe('jwt-data')
    expect(decryptSensitiveData(enc, SECRET + '0')).toBe('jwt-data')
    expect(() => decryptSensitiveData(enc, SECRET)).toThrow()
  })
})
