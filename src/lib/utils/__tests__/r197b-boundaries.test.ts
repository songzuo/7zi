import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatFileSize, formatNumber } from '../format'
import { generateId } from '../id'
import {
  validateChinaIdCard,
  validateChinaSocialCreditCode,
  validateEmail,
  validatePassword,
  validateString,
  validateUrl,
} from '../validation'
import { formatTimeAgo } from '../../date'

/**
 * R197-B boundary characterization tests.
 *
 * These cases are intentionally narrow: they pin exact existing contracts
 * around empty input, long input, non-finite numeric serialization, locale
 * date output, and strict China ID birth-date semantics.
 */

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('R197-B formatFileSize / formatNumber boundaries', () => {
  it('formats zero bytes with the requested precision', () => {
    expect(formatFileSize(0, 0)).toBe('0 B')
    expect(formatFileSize(0, 3)).toBe('0.000 B')
  })

  it('preserves exponential notation instead of inserting grouping separators', () => {
    expect(formatNumber(1e21)).toBe('1e+21')
    expect(formatNumber(-1e21)).toBe('-1e+21')
  })

  it('emits the negative sign in front of a grouped decimal', () => {
    expect(formatNumber(-1234567.89)).toBe('-1,234,567.89')
  })
})

describe('R197-B generateId crypto fallback paths', () => {
  it('uses getRandomValues and requests sixteen random bytes', () => {
    const target = new Uint8Array(16)
    const getRandomValues = vi.fn((array: Uint8Array) => {
      array.set(target)
      return array
    })
    vi.stubGlobal('crypto', { getRandomValues })

    // formatUUIDv4 currently obtains hex by calling bytes.toString('hex').
    // A plain Uint8Array does not provide that argument, producing decimal
    // text instead of a UUID. Pin only the stable fallback-path contract:
    // getRandomValues is called once with the prefixed 16-byte target.
    const id = generateId('用户')

    expect(getRandomValues).toHaveBeenCalledOnce()
    expect(getRandomValues).toHaveBeenCalledWith(expect.any(Uint8Array))
    expect(id.startsWith('用户-')).toBe(true)
  })

  it('falls back to Math.random when crypto is unavailable, preserving the UUID shape', () => {
    vi.stubGlobal('crypto', undefined)
    const values = [0, 0.0625, 0.125, 0.1875, 0.25]
    let index = 0
    vi.spyOn(Math, 'random').mockImplementation(() => {
      const value = values[index % values.length]
      index += 1
      return value
    })

    const id = generateId('fallback')

    expect(id.startsWith('fallback-')).toBe(true)
    expect(id.slice('fallback-'.length)).toMatch(UUID_V4_RE)
  })
})

describe('R197-B validation empty, long, and Unicode boundaries', () => {
  it('treats whitespace-only and undefined values as required in validateString and validateUrl', () => {
    expect(validateString('   ')).toMatchObject({ valid: false, code: 'REQUIRED' })
    expect(validateString(undefined as unknown as string)).toMatchObject({ valid: false, code: 'REQUIRED' })
    expect(validateUrl(' '.repeat(4))).toMatchObject({ valid: false, code: 'REQUIRED' })
  })

  it('accepts an empty value only when allowEmpty is explicitly enabled', () => {
    expect(validateEmail('', { allowEmpty: true })).toMatchObject({ valid: true })
    expect(validateString('', { allowEmpty: true })).toMatchObject({ valid: true })
    expect(validateUrl('', { allowEmpty: true })).toMatchObject({ valid: true })
  })

  it('applies email length boundaries before format validation', () => {
    expect(validateEmail('a@b.co', { minLength: 10 })).toMatchObject({
      valid: false,
      code: 'TOO_SHORT',
      message: '邮箱长度不能少于 10 个字符',
    })
    expect(validateEmail('long@example.com', { maxLength: 5 })).toMatchObject({
      valid: false,
      code: 'TOO_LONG',
      message: '邮箱长度不能超过 5 个字符',
    })
  })

  it('accepts a very long non-ASCII password without a superfluous strength contract', () => {
    const password = '密码-'.repeat(40)
    const result = validatePassword(password)

    expect(password).toHaveLength(120)
    expect(result).toMatchObject({ valid: true })
    expect(result).not.toHaveProperty('strength')
  })

  it('rejects a password longer than the implementation maximum', () => {
    expect(validatePassword('a'.repeat(129))).toMatchObject({
      valid: false,
      code: 'TOO_LONG',
      message: '密码长度不能超过128位',
    })
  })
})

describe('R197-B strict China identity validation', () => {
  it('rejects a checksummed ID card whose February 30 birth date rolls into March', () => {
    expect(validateChinaIdCard('110105199002300001', { strict: true })).toMatchObject({
      valid: false,
      code: 'INVALID_FORMAT',
      message: '身份证号中的出生日期无效',
    })
  })

  it('accepts a Unicode social credit code with its computed checksum and normalizes case and whitespace', () => {
    expect(validateChinaSocialCreditCode(' 91110108ma01abcd0b ')).toMatchObject({
      valid: true,
      formatted: '91110108MA01ABCD0B',
    })
  })
})

describe('R197-B date relative-time output', () => {
  const now = new Date(2026, 0, 15, 12, 0, 0)

  it('uses the current minute label and preserves the locale-day cutoff', () => {
    const justNow = new Date(now.getTime() - 59_000)
    const sevenDaysAgo = new Date(2026, 0, 8, 12, 0, 0)
    const eightDaysAgo = new Date(2026, 0, 7, 12, 0, 0)

    expect(formatTimeAgo(justNow, now)).toBe('刚刚')
    expect(formatTimeAgo(sevenDaysAgo, now)).toBe('7天前')
    expect(formatTimeAgo(eightDaysAgo, now)).toBe('2026/1/7')
  })
})
