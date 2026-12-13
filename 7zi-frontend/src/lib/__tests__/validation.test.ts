import { describe, it, expect } from 'vitest'
import {
  matchesPattern,
  isInRange,
  containsPatterns,
  isValidDate,
  isValidEmail,
  isValidUrl,
  isValidPhoneNumber,
  isStrongPassword,
  isValidUsername,
  isValidFileExtension,
  isValidJson,
  isValidUuid,
  isValidIPv4,
  isValidHexColor,
  isValidRegex,
} from '../validation'

describe('Validation Utility Functions', () => {
  describe('matchesPattern', () => {
    it('should match email pattern', () => {
      expect(matchesPattern('test@example.com', 'email')).toBe(true)
    })

    it('should match phone pattern', () => {
      expect(matchesPattern('13812345678', 'phoneCN')).toBe(true)
    })

    it('should match username pattern', () => {
      expect(matchesPattern('user_name1', 'username')).toBe(true)
      expect(matchesPattern('user-name', 'username')).toBe(false)
    })

    it('should match UUID pattern', () => {
      expect(matchesPattern('123e4567-e89b-12d3-a456-426655440000', 'uuid')).toBe(true)
    })

    it('should match IP pattern', () => {
      expect(matchesPattern('192.168.1.1', 'ipv4')).toBe(true)
    })

    it('should match hex color', () => {
      expect(matchesPattern('#ff0000', 'hexColor')).toBe(true)
    })

    it('should not match invalid patterns', () => {
      expect(matchesPattern('invalid-email', 'email')).toBe(false)
      expect(matchesPattern('not-a-phone', 'phoneCN')).toBe(false)
      expect(matchesPattern('invalid-uuid', 'uuid')).toBe(false)
    })
  })

  describe('isInRange', () => {
    it('should check number range', () => {
      expect(isInRange(5, 1, 10)).toBe(true)
      expect(isInRange(0, 1, 10)).toBe(false)
      expect(isInRange(10, 1, 10)).toBe(true)
      expect(isInRange(11, 1, 10)).toBe(false)
    })

    it('should check string length range', () => {
      expect(isInRange('hello', 1, 5)).toBe(true)
      expect(isInRange('hello', 1, 4)).toBe(false)
      expect(isInRange('a', 1, 1)).toBe(true)
    })
  })

  describe('containsPatterns', () => {
    it('should count matching patterns', () => {
      expect(containsPatterns('Hello123!@#', [/Hello/, /123/, /!@#/], 3)).toBe(true)
      expect(containsPatterns('Hello', [/Hello/, /123/, /!@#/], 3)).toBe(false)
    })

    it('should work with regex patterns', () => {
      expect(containsPatterns('Hello123', [/Hello/, /123/], 2)).toBe(true)
      expect(containsPatterns('Hello', [/Hello/, /123/], 2)).toBe(false)
    })

    it('should handle requiredCount parameter', () => {
      expect(containsPatterns('Hello123', [/Hello/, /123/, /!@#/], 2)).toBe(true)
      expect(containsPatterns('Hello', [/Hello/, /123/, /!@#/], 2)).toBe(false)
    })
  })

  describe('isValidDate', () => {
    it('should validate ISO date strings', () => {
      expect(isValidDate('2024-01-01')).toBe(true)
      expect(isValidDate('2024/01/01')).toBe(true)
      expect(isValidDate('2024-01-01T00:00:00')).toBe(true)
    })

    it('should reject invalid dates', () => {
      // JavaScript Date rolls Feb 30 over to March 1, so this is treated as invalid
      expect(isValidDate('2024-02-30')).toBe(false)
      expect(isValidDate('not-a-date')).toBe(false)
      expect(isValidDate(null)).toBe(false)
      expect(isValidDate(undefined)).toBe(false)
    })

    it('should handle Date objects', () => {
      const validDate = new Date('2024-01-01')
      expect(isValidDate(validDate)).toBe(true)
      expect(isValidDate(new Date(NaN))).toBe(false)
    })
  })

  describe('isValidEmail', () => {
    it('should validate valid emails', () => {
      expect(isValidEmail('test@example.com')).toBe(true)
      expect(isValidEmail('user@example.co.uk')).toBe(true)
      expect(isValidEmail('simple@localhost')).toBe(false) // Regex requires a dot in domain
    })

    it('should reject invalid emails', () => {
      expect(isValidEmail('')).toBe(false)
      expect(isValidEmail('invalid-email')).toBe(false)
      expect(isValidEmail('missing@domain')).toBe(false)
      expect(isValidEmail('@domain.com')).toBe(false)
    })
  })

  describe('isValidUrl', () => {
    it('should validate valid URLs', () => {
      expect(isValidUrl('http://example.com')).toBe(true)
      expect(isValidUrl('https://example.com/path')).toBe(true)
      expect(isValidUrl('https://sub.domain.com')).toBe(true)
    })

    it('should reject invalid URLs', () => {
      expect(isValidUrl('http://')).toBe(false)
      expect(isValidUrl('https://')).toBe(false)
      expect(isValidUrl('example.com')).toBe(false)
      expect(isValidUrl('not-a-url')).toBe(false)
    })
  })

  describe('isValidPhoneNumber', () => {
    it('should validate Chinese phone numbers', () => {
      expect(isValidPhoneNumber('13812345678')).toBe(true)
      expect(isValidPhoneNumber('13912345678')).toBe(true)
      expect(isValidPhoneNumber('15012345678')).toBe(true)
    })

    it('should reject invalid phone numbers', () => {
      expect(isValidPhoneNumber('123456789')).toBe(false)
      expect(isValidPhoneNumber('138123456789')).toBe(false)
      expect(isValidPhoneNumber('123-456-7890')).toBe(false)
      expect(isValidPhoneNumber('123456789012')).toBe(false)
    })
  })

  describe('isStrongPassword', () => {
    it('should validate strong passwords', () => {
      expect(isStrongPassword('Password123')).toBe(true)
      expect(isStrongPassword('Strong123!@#')).toBe(true)
    })

    it('should reject weak passwords', () => {
      expect(isStrongPassword('short1')).toBe(false)
      expect(isStrongPassword('password')).toBe(false)
      expect(isStrongPassword('12345678')).toBe(false)
      expect(isStrongPassword('')).toBe(false)
    })
  })

  describe('isValidUsername', () => {
    it('should validate valid usernames', () => {
      expect(isValidUsername('user123')).toBe(true)
      expect(isValidUsername('user_name')).toBe(true)
      expect(isValidUsername('a'.repeat(20))).toBe(true)
    })

    it('should reject invalid usernames', () => {
      expect(isValidUsername('')).toBe(false)
      expect(isValidUsername('user-name')).toBe(false)
      expect(isValidUsername('user name')).toBe(false)
      expect(isValidUsername('user'.repeat(21))).toBe(false)
    })
  })

  describe('isValidFileExtension', () => {
    it('should validate file extensions', () => {
      expect(isValidFileExtension('file.txt', ['txt', 'pdf'])).toBe(true)
      expect(isValidFileExtension('file.jpg', ['txt', 'pdf'])).toBe(false)
      expect(isValidFileExtension('file.pdf', ['txt', 'pdf'])).toBe(true)
    })

    it('should be case-insensitive', () => {
      expect(isValidFileExtension('FILE.TXT', ['txt'])).toBe(true)
    })
  })

  describe('isValidJson', () => {
    it('should validate valid JSON', () => {
      expect(isValidJson('{"key": "value"}')).toBe(true)
      expect(isValidJson('"string"')).toBe(true)
      expect(isValidJson('123')).toBe(true)
    })

    it('should reject invalid JSON', () => {
      // @ts-ignore testing invalid type
      expect(isValidJson({ key: 'value' })).toBe(false)
      expect(isValidJson('not-a-json')).toBe(false)
    })
  })

  describe('isValidUuid', () => {
    it('should validate UUID format', () => {
      expect(isValidUuid('123e4567-e89b-12d3-a456-426655440000')).toBe(true)
    })

    it('should reject invalid UUIDs', () => {
      expect(isValidUuid('123e4567-e89b-12d3-a456-42665544000')).toBe(false)
      expect(isValidUuid('123e4567-e89b-12d3-a456-4266554400000')).toBe(false)
      expect(isValidUuid('not-a-uuid')).toBe(false)
      expect(isValidUuid('')).toBe(false)
    })
  })

  describe('isValidIPv4', () => {
    it('should validate IPv4 addresses', () => {
      expect(isValidIPv4('192.168.1.1')).toBe(true)
      expect(isValidIPv4('10.0.0.1')).toBe(true)
      expect(isValidIPv4('172.16.254.3')).toBe(true)
    })

    it('should reject invalid IPv4 addresses', () => {
      expect(isValidIPv4('256.1.1.1')).toBe(false)
      expect(isValidIPv4('192.168.1')).toBe(false)
      expect(isValidIPv4('192.168.1.1.1')).toBe(false)
      expect(isValidIPv4('192.168.1.-1')).toBe(false)
    })
  })

  describe('isValidHexColor', () => {
    it('should validate hex color codes', () => {
      expect(isValidHexColor('#ff0000')).toBe(true)
      expect(isValidHexColor('#00ff00')).toBe(true)
      expect(isValidHexColor('#000000')).toBe(true)
      expect(isValidHexColor('#f06911')).toBe(true)
    })

    it('should reject invalid hex colors', () => {
      expect(isValidHexColor('ff0000')).toBe(false)
      expect(isValidHexColor('#ff0000g')).toBe(false)
      expect(isValidHexColor('#ff000')).toBe(false)
      expect(isValidHexColor('')).toBe(false)
    })
  })

  describe('isValidRegex', () => {
    it('should validate regex patterns', () => {
      expect(isValidRegex('abc')).toBe(true)
      expect(isValidRegex('\\d+')).toBe(true)
      expect(isValidRegex('^[a-z]+$')).toBe(true)
    })

    it('should reject invalid regex patterns', () => {
      expect(isValidRegex('')).toBe(false)
      expect(isValidRegex('[')).toBe(false)
      expect(isValidRegex('(')).toBe(false)
      expect(isValidRegex('*')).toBe(false)
    })
  })
})
