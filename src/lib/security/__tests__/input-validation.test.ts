/**
 * Tests for src/lib/security/input-validation.ts
 *
 * 真实引用生产实现（零覆盖文件），只对外部边界（时间）使用 fake timers。
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  validateEmail,
  validatePassword,
  validateName,
  validateUrl,
  validatePhone,
  validateMessage,
  validateNumber,
  validateDate,
  validateFile,
} from '../input-validation'

afterEach(() => {
  vi.useRealTimers()
})

describe('input-validation / validateEmail', () => {
  it('accepts a normal address', () => {
    expect(validateEmail('user@example.com')).toEqual({ valid: true })
  })

  it('trims surrounding whitespace before validating', () => {
    expect(validateEmail('  user@example.com  ').valid).toBe(true)
  })

  it('rejects empty / missing values', () => {
    expect(validateEmail('')).toEqual({ valid: false, error: 'Email is required' })
    expect(validateEmail('   ')).toEqual({ valid: false, error: 'Email is required' })
  })

  it('rejects addresses without domain dot', () => {
    expect(validateEmail('user@example')).toEqual({ valid: false, error: 'Invalid email format' })
  })

  it('rejects control characters / null bytes', () => {
    expect(validateEmail('user@example.com\u0000').valid).toBe(false)
    expect(validateEmail('user@example.com\u0007').error).toBe('Invalid characters in email')
  })

  it('rejects over-long addresses', () => {
    const long = `${'a'.repeat(250)}@example.com`
    expect(validateEmail(long).error).toBe('Email is too long')
  })

  it('rejects injected script payloads', () => {
    expect(validateEmail('<script>x</script>@example.com').valid).toBe(false)
    expect(validateEmail('javascript:alert(1)@example.com').valid).toBe(false)
  })
})

describe('input-validation / validatePassword', () => {
  it('accepts a strong password', () => {
    const result = validatePassword('Str0ng!Passphrase')
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('reports every violation at once', () => {
    const result = validatePassword('short')
    expect(result.valid).toBe(false)
    expect(result.errors.length).toBeGreaterThan(1)
  })

  it('requires a minimum length of 8', () => {
    expect(validatePassword('Ab1!').errors).toContain('Password must be at least 8 characters')
  })

  it('rejects passwords longer than 128 characters', () => {
    const result = validatePassword(`${'aA1!'.repeat(40)}`)
    expect(result.errors).toContain('Password must be less than 128 characters')
  })

  it('requires upper, lower, digit and special characters', () => {
    expect(validatePassword('alllowercase1!').errors).toContain('Password must contain at least one uppercase letter')
    expect(validatePassword('ALLUPPERCASE1!').errors).toContain('Password must contain at least one lowercase letter')
    expect(validatePassword('NoDigitsHere!!').errors).toContain('Password must contain at least one number')
    expect(validatePassword('NoSpecials1234').errors).toContain('Password must contain at least one special character')
  })

  it('flags common weak passwords', () => {
    expect(validatePassword('password').errors).toContain('Password is too common')
    expect(validatePassword('Password1!').errors).toContain('Password is too common')
    expect(validatePassword('qwerty123').errors).toContain('Password is too common')
  })

  it('flags weak base + digits', () => {
    expect(validatePassword('password1').errors).toContain('Password is too common')
    expect(validatePassword('letmein123').errors).toContain('Password is too common')
  })

  it('does not flag a strong password that merely contains the word', () => {
    const result = validatePassword('S3cur3#Password')
    expect(result.errors).not.toContain('Password is too common')
  })

  it('rejects missing password', () => {
    expect(validatePassword('')).toEqual({ valid: false, errors: ['Password is required'] })
  })
})

describe('input-validation / validateName', () => {
  it('accepts names with spaces, hyphens and apostrophes', () => {
    expect(validateName("O'Brien").valid).toBe(true)
    expect(validateName('Anne-Marie').valid).toBe(true)
    expect(validateName('王小明').valid).toBe(true)
  })

  it('rejects short names', () => {
    expect(validateName('A').error).toBe('Name is too short')
  })

  it('rejects long names', () => {
    expect(validateName('a'.repeat(101)).error).toBe('Name is too long')
  })

  it('rejects names with invalid characters', () => {
    expect(validateName('<script>').error).toBe('Name contains invalid characters')
    expect(validateName('Bob123').error).toBe('Name contains invalid characters')
  })

  it('rejects empty names', () => {
    expect(validateName('')).toEqual({ valid: false, error: 'Name is required' })
    expect(validateName('  ')).toEqual({ valid: false, error: 'Name is required' })
  })
})

describe('input-validation / validateUrl', () => {
  it('accepts http and https URLs', () => {
    expect(validateUrl('https://example.com/path?x=1').valid).toBe(true)
    expect(validateUrl('http://example.com').valid).toBe(true)
  })

  it('rejects dangerous protocols', () => {
    expect(validateUrl('javascript:alert(1)').error).toBe('Invalid URL protocol')
    expect(validateUrl('data:text/html,<h1>x</h1>').error).toBe('Invalid URL protocol')
    expect(validateUrl('file:///etc/passwd').error).toBe('Invalid URL protocol')
  })

  it('rejects non http(s) schemes', () => {
    expect(validateUrl('ftp://example.com').error).toBe('Only HTTP and HTTPS URLs are allowed')
  })

  it('rejects malformed URLs', () => {
    expect(validateUrl('not a url').error).toBe('Invalid URL format')
  })

  it('rejects over-long URLs', () => {
    expect(validateUrl(`https://example.com/${'a'.repeat(2100)}`).error).toBe('URL is too long')
  })

  it('rejects missing URL', () => {
    expect(validateUrl('')).toEqual({ valid: false, error: 'URL is required' })
  })
})

describe('input-validation / validatePhone', () => {
  it('accepts international and local formats', () => {
    expect(validatePhone('+15551234567').valid).toBe(true)
    expect(validatePhone('13812345678').valid).toBe(true)
    expect(validatePhone('(555) 123-4567').valid).toBe(true)
  })

  it('rejects too short / too long numbers', () => {
    expect(validatePhone('123456').valid).toBe(false)
    expect(validatePhone('1234567890123456').valid).toBe(false)
  })

  it('rejects non numeric input', () => {
    expect(validatePhone('555-CALL-NOW').valid).toBe(false)
  })

  it('rejects missing phone', () => {
    expect(validatePhone('')).toEqual({ valid: false, error: 'Phone number is required' })
  })
})

describe('input-validation / validateMessage', () => {
  it('accepts a normal message', () => {
    expect(validateMessage('hello there, this is fine').valid).toBe(true)
  })

  it('rejects messages below minLength', () => {
    expect(validateMessage('short').error).toBe('Message must be at least 10 characters')
  })

  it('rejects messages above maxLength', () => {
    expect(validateMessage('a'.repeat(20), { maxLength: 10 }).error).toBe('Message must be less than 10 characters')
  })

  it('rejects spam-like shouting', () => {
    const shouty = 'THIS IS A VERY LOUD MESSAGE WITH MANY CAPITAL LETTERS'
    expect(validateMessage(shouty).error).toBe('Message contains too many capital letters')
  })

  it('rejects messages with too many links', () => {
    const links = 'see https://a.com https://b.com https://c.com https://d.com now'
    expect(validateMessage(links).error).toBe('Message contains too many links')
  })

  it('rejects missing message', () => {
    expect(validateMessage('')).toEqual({ valid: false, error: 'Message is required' })
  })
})

describe('input-validation / validateNumber', () => {
  it('coerces numeric strings', () => {
    expect(validateNumber('42')).toEqual({ valid: true, value: 42 })
  })

  it('rejects NaN values', () => {
    expect(validateNumber('abc').error).toBe('Invalid number')
  })

  it('enforces integer option', () => {
    expect(validateNumber(1.5, { integer: true }).error).toBe('Value must be an integer')
    expect(validateNumber(2, { integer: true }).valid).toBe(true)
  })

  it('enforces min and max bounds', () => {
    expect(validateNumber(5, { min: 10 }).error).toBe('Value must be at least 10')
    expect(validateNumber(50, { max: 10 }).error).toBe('Value must be at most 10')
  })

  it('treats empty values as required-missing', () => {
    expect(validateNumber('').error).toBe('Value is required')
    expect(validateNumber(null).error).toBe('Value is required')
    expect(validateNumber(undefined, { required: false })).toEqual({ valid: true, value: undefined })
  })

  it('accepts zero', () => {
    expect(validateNumber(0)).toEqual({ valid: true, value: 0 })
  })
})

describe('input-validation / validateDate', () => {
  it('parses a valid ISO date', () => {
    const result = validateDate('2026-02-28')
    expect(result.valid).toBe(true)
    expect(result.value?.toISOString()).toBe('2026-02-28T00:00:00.000Z')
  })

  it('rejects impossible calendar dates that Date would roll over', () => {
    expect(validateDate('2026-02-30').error).toBe('Invalid date format')
  })

  it('rejects unparsable dates', () => {
    expect(validateDate('not-a-date').error).toBe('Invalid date format')
  })

  it('rejects control characters', () => {
    expect(validateDate('2026-02-28\u0000').error).toBe('Invalid date format')
  })

  it('enforces minDate / maxDate bounds', () => {
    const min = new Date('2026-01-01T00:00:00.000Z')
    const max = new Date('2026-12-31T00:00:00.000Z')
    expect(validateDate('2025-06-01', { minDate: min }).error).toContain('Date must be after')
    expect(validateDate('2027-06-01', { maxDate: max }).error).toContain('Date must be before')
    expect(validateDate('2026-06-01', { minDate: min, maxDate: max }).valid).toBe(true)
  })

  it('rejects missing date', () => {
    expect(validateDate('')).toEqual({ valid: false, error: 'Date is required' })
  })
})

describe('input-validation / validateFile', () => {
  const base = { name: 'report.pdf', size: 1024, type: 'application/pdf' }

  it('accepts a valid file', () => {
    const result = validateFile(base, { allowedTypes: ['application/pdf'], allowedExtensions: ['pdf'] })
    expect(result).toEqual({ valid: true, errors: [] })
  })

  it('rejects oversized files', () => {
    const result = validateFile({ ...base, size: 20 * 1024 * 1024 })
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain('File size must be less than')
  })

  it('rejects disallowed mime types', () => {
    const result = validateFile(base, { allowedTypes: ['image/png'] })
    expect(result.errors[0]).toBe('File type application/pdf is not allowed')
  })

  it('rejects disallowed extensions', () => {
    const result = validateFile({ ...base, name: 'evil.exe' }, { allowedExtensions: ['pdf'] })
    expect(result.errors[0]).toBe('File extension .exe is not allowed')
  })

  it('rejects path traversal in file names', () => {
    const result = validateFile({ ...base, name: '../../etc/passwd' })
    expect(result.errors).toContain('File name contains invalid characters')
  })

  it('rejects missing file', () => {
    expect(validateFile(undefined as never)).toEqual({ valid: false, errors: ['File is required'] })
  })
})
