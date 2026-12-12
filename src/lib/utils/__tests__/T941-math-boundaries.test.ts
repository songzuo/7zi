/**
 * T941: boundary / exception-path tests for src/lib/utils/math.ts
 *
 * Complements math.test.ts (happy-path ranges). Covers the paths the
 * existing suite does not touch: non-finite inputs (NaN / ±Infinity),
 * inverted clamp bounds (min > max), degenerate mapRange input range
 * (inMin === inMax, the divide-by-zero guard), and out-of-range /
 * non-finite lerp factors. Assertions pin CURRENT behaviour (including
 * quirks) so a future semantic change fails loudly here first.
 */
import { describe, it, expect } from 'vitest'
import { clamp, mapRange, lerp } from '../math'

describe('T941 math.clamp boundaries', () => {
  it('NaN value propagates as NaN (Math.min/max semantics, no guard)', () => {
    expect(clamp(NaN, 0, 10)).toBeNaN()
  })

  it('±Infinity values saturate to the bounds', () => {
    expect(clamp(Infinity, 0, 10)).toBe(10)
    expect(clamp(-Infinity, 0, 10)).toBe(0)
  })

  it('non-finite bounds: Infinity max behaves as unbounded above', () => {
    expect(clamp(5, 0, Infinity)).toBe(5)
    expect(clamp(5, -Infinity, 10)).toBe(5)
    expect(clamp(-5, -Infinity, Infinity)).toBe(-5)
  })

  it('inverted bounds (min > max) collapse to max — pinned quirk', () => {
    // Math.min(Math.max(v, min), max): max() lifts to min, min() then cuts to max.
    expect(clamp(5, 10, 0)).toBe(0)
    expect(clamp(0, 10, 0)).toBe(0)
    expect(clamp(20, 10, 0)).toBe(0)
  })

  it('exact bound hits are inclusive', () => {
    expect(clamp(0, 0, 10)).toBe(0)
    expect(clamp(10, 0, 10)).toBe(10)
  })
})

describe('T941 math.mapRange boundaries', () => {
  it('degenerate input range (inMin === inMax) returns outMin, no Infinity/NaN', () => {
    expect(mapRange(5, 5, 5, 0, 100)).toBe(0)
    // Even a value != inMin maps to outMin (guard short-circuits).
    expect(mapRange(999, 5, 5, 42, 100)).toBe(42)
    expect(mapRange(5, 5, 5, -7, 7)).toBe(-7)
  })

  it('NaN / ±Infinity inputs propagate (no guard)', () => {
    expect(mapRange(NaN, 0, 10, 0, 100)).toBeNaN()
    expect(mapRange(Infinity, 0, 10, 0, 100)).toBe(Infinity)
    expect(mapRange(-Infinity, 0, 10, 0, 100)).toBe(-Infinity)
  })

  it('extrapolates outside the input range (no clamping)', () => {
    expect(mapRange(20, 0, 10, 0, 100)).toBe(200)
    expect(mapRange(-5, 0, 10, 0, 100)).toBe(-50)
  })

  it('zero-width output range always yields outMin (= outMax)', () => {
    expect(mapRange(5, 0, 10, 7, 7)).toBe(7)
    expect(mapRange(0, 0, 10, 7, 7)).toBe(7)
  })
})

describe('T941 math.lerp boundaries', () => {
  it('NaN in any argument propagates as NaN', () => {
    expect(lerp(NaN, 100, 0.5)).toBeNaN()
    expect(lerp(0, NaN, 0.5)).toBeNaN()
    expect(lerp(0, 100, NaN)).toBeNaN()
  })

  it('t = ±Infinity diverges unless start === end', () => {
    expect(lerp(0, 100, Infinity)).toBe(Infinity)
    expect(lerp(0, 100, -Infinity)).toBe(-Infinity)
    // 0 * Infinity = NaN even when start === end.
    expect(lerp(5, 5, Infinity)).toBeNaN()
  })

  it('±Infinity endpoints saturate per sign of t', () => {
    expect(lerp(0, Infinity, 0.5)).toBe(Infinity)
    // -Infinity + (100 - -Infinity)*0 = -Infinity + Infinity = NaN (pinned quirk).
    expect(lerp(-Infinity, 100, 0)).toBeNaN()
    expect(lerp(-Infinity, 100, 0.5)).toBeNaN()
    // Infinity + (100 - Infinity)*1 = NaN (pinned quirk).
    expect(lerp(Infinity, 100, 1)).toBeNaN()
  })

  it('t outside [0,1] extrapolates linearly (no clamping)', () => {
    expect(lerp(10, 20, 2)).toBe(30)
    expect(lerp(10, 20, -1)).toBe(0)
  })

  it('very large finite magnitudes stay finite and linear', () => {
    expect(lerp(0, 1e308, 0.5)).toBe(5e307)
  })
})
