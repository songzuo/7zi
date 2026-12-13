/**
 * @fileoverview Tests for generateSecureId function
 */

import { describe, it, expect } from 'vitest'
import { generateSecureId } from '../id'

describe('generateSecureId', () => {
  describe('without prefix', () => {
    it('should return a string', () => {
      const id = generateSecureId()
      expect(typeof id).toBe('string')
    })

    it('should return random part only (no underscore)', () => {
      const id = generateSecureId()
      expect(id).not.toContain('_')
    })

    it('should have default length of 9 characters', () => {
      const id = generateSecureId()
      expect(id.length).toBe(9)
    })

    it('should generate different IDs on multiple calls', () => {
      const id1 = generateSecureId()
      const id2 = generateSecureId()
      expect(id1).not.toBe(id2)
    })

    it('should only contain base36 characters (0-9, a-z)', () => {
      const id = generateSecureId()
      expect(id).toMatch(/^[0-9a-z]+$/)
    })
  })

  describe('with prefix', () => {
    it('should return string with prefix and underscore', () => {
      const id = generateSecureId('user')
      expect(id).toMatch(/^user_[0-9a-z]+$/)
    })

    it('should handle empty prefix', () => {
      const id = generateSecureId('')
      // Empty prefix should behave like no prefix (no leading underscore)
      expect(id).not.toContain('_')
      expect(id.length).toBe(9)
    })

    it('should handle special characters in prefix', () => {
      const id = generateSecureId('test_id-123')
      expect(id).toMatch(/^test_id-123_[0-9a-z]+$/)
    })

    it('should generate different IDs with same prefix', () => {
      const id1 = generateSecureId('user')
      const id2 = generateSecureId('user')
      expect(id1).not.toBe(id2)
      // Random parts should be different
      const random1 = id1.replace('user_', '')
      const random2 = id2.replace('user_', '')
      expect(random1).not.toBe(random2)
    })
  })

  describe('custom length parameter', () => {
    it('should respect custom length', () => {
      const id = generateSecureId('test', 16)
      expect(id).toMatch(/^test_[0-9a-z]{16}$/)
    })

    it('should work with length 1', () => {
      const id = generateSecureId('x', 1)
      expect(id).toMatch(/^x_[0-9a-z]{1}$/)
    })

    it('should work with longer length', () => {
      const id = generateSecureId('x', 20)
      expect(id).toMatch(/^x_[0-9a-z]{20}$/)
    })

    it('should not include prefix/underscore in random part length', () => {
      const id = generateSecureId('prefix', 10)
      const randomPart = id.replace('prefix_', '')
      expect(randomPart.length).toBe(10)
    })
  })

  describe('return type', () => {
    it('should always return a string', () => {
      expect(typeof generateSecureId()).toBe('string')
      expect(typeof generateSecureId('test')).toBe('string')
      expect(typeof generateSecureId('test', 5)).toBe('string')
    })
  })

  describe('randomness', () => {
    it('should generate unique IDs across multiple calls', () => {
      const ids = new Set<string>()
      for (let i = 0; i < 100; i++) {
        ids.add(generateSecureId())
      }
      expect(ids.size).toBe(100)
    })

    it('should generate unique IDs with prefix across multiple calls', () => {
      const ids = new Set<string>()
      for (let i = 0; i < 100; i++) {
        ids.add(generateSecureId('session'))
      }
      expect(ids.size).toBe(100)
    })
  })

  describe('character set', () => {
    it('should only use base36 characters (lowercase a-z, 0-9)', () => {
      const id = generateSecureId()
      expect(id).toMatch(/^[0-9a-z]+$/)
    })

    it('should not contain uppercase letters', () => {
      const id = generateSecureId('test', 50)
      expect(id).toBe(id.toLowerCase())
    })
  })
})