/**
 * @fileoverview Fallback-branch tests for ID generation utilities.
 * Existing id.test.ts only exercises the modern crypto.randomUUID path.
 * These cover: (1) getRandomValues -> formatUUIDv4 manual assembly
 * (version/variant nibble fixing), (2) Math.random last-resort fallback.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { generateId, generateUUID } from '../id'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('generateId fallback branches', () => {
  it('uses getRandomValues and fixes version/variant when randomUUID is absent', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (arr: Uint8Array) => {
        arr.set(Array.from({ length: 16 }, (_, i) => i))
        return arr
      },
    })
    // bytes 0x00..0x0f; byte8=0x08 -> variant nibble '0' corrected to '8'
    expect(generateId()).toBe('00010203-0405-4607-8809-0a0b0c0d0e0f')
    expect(generateId('user')).toMatch(/^user-00010203-0405-4607-8809-0a0b0c0d0e0f$/)
  })

  it('keeps an already-valid variant nibble (0xb) from getRandomValues bytes', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (arr: Uint8Array) => {
        arr.fill(0xff)
        arr[8] = 0xb8
        return arr
      },
    })
    expect(generateId()).toBe('ffffffff-ffff-4fff-b8ff-ffffffffffff')
  })

  it('corrects an invalid variant nibble (0xf) into [89ab]', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: (arr: Uint8Array) => {
        arr.fill(0xff)
        return arr
      },
    })
    const id = generateId()
    expect(id).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
    expect(id.split('-')[3]).toMatch(/^[89ab]/)
  })

  it('falls back to Math.random template when crypto has neither API', () => {
    vi.stubGlobal('crypto', {})
    vi.spyOn(Math, 'random').mockReturnValue(0)
    // 'x' -> 0, 'y' -> (0 & 3) | 8 = 8
    expect(generateId()).toBe('00000000-0000-4000-8000-000000000000')
    expect(generateId('sess')).toBe('sess-00000000-0000-4000-8000-000000000000')
    expect(generateUUID()).toBe('00000000-0000-4000-8000-000000000000')
  })

  it('Math.random fallback still yields valid v4 shape for varied values', () => {
    vi.stubGlobal('crypto', {})
    vi.spyOn(Math, 'random').mockReturnValue(0.9999)
    const id = generateId()
    expect(id).toMatch(UUID_V4)
    expect(id).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
  })

  it('prefers randomUUID over getRandomValues when both exist', () => {
    const fixed = '123e4567-e89b-42d3-a456-426614174000'
    vi.stubGlobal('crypto', {
      randomUUID: () => fixed,
      getRandomValues: () => { throw new Error('must not be called') },
    })
    expect(generateId('x')).toBe(`x-${fixed}`)
    expect(generateUUID()).toBe(fixed)
  })
})
