/**
 * @fileoverview Boundary tests for format utilities (utils/format.ts)
 *
 * Covers gaps not exercised by format.test.ts:
 * - formatNumber: exponential notation, $-pattern separators (must stay
 *   literal via function replacer), decimals < 1, -0, NaN/Infinity passthrough
 * - formatFileSize: sub-byte values (log2 underflow locks current behaviour),
 *   invalid `decimals` propagated from Number#toFixed
 */
import { describe, it, expect } from 'vitest'
import { formatFileSize, formatNumber } from '../format'

describe('formatNumber boundaries', () => {
  it('leaves exponential notation untouched (no separators in exponent)', () => {
    expect(formatNumber(1e21)).toBe('1e+21')
    expect(formatNumber(-1e21)).toBe('-1e+21')
    expect(formatNumber(1.5e-7)).toBe('1.5e-7')
  })

  it('inserts $-pattern separators literally, not as replacement patterns', () => {
    // String.replace with a string replacement would expand $& to the match;
    // the implementation uses a function replacer so this stays literal.
    expect(formatNumber(1000000, '$&')).toBe('1$&000$&000')
    expect(formatNumber(1000000, '$$')).toBe('1$$000$$000')
  })

  it('formats values below 1 and -0 without grouping artefacts', () => {
    expect(formatNumber(0.5)).toBe('0.5')
    expect(formatNumber(-0.5)).toBe('-0.5')
    expect(formatNumber(-0)).toBe('0')
  })

  it('passes NaN / Infinity through unchanged', () => {
    expect(formatNumber(NaN)).toBe('NaN')
    expect(formatNumber(Infinity)).toBe('Infinity')
    expect(formatNumber(-Infinity)).toBe('-Infinity')
  })

  it('does not group the decimal part', () => {
    expect(formatNumber(1234567.89101112)).toBe('1,234,567.89101112')
  })
})

describe('formatFileSize boundaries', () => {
  it('formats sub-byte values in B (unit index clamped at 0)', () => {
    // Regression: previously i=-1 for 0<bytes<1, yielding '512.0 undefined'.
    expect(formatFileSize(0.5)).toBe('0.5 B')
    expect(formatFileSize(0.1)).toBe('0.1 B')
  })

  it('formats fractional bytes just below the KB threshold in B', () => {
    expect(formatFileSize(1023.9)).toBe('1023.9 B')
  })

  it('treats -0 as 0', () => {
    expect(formatFileSize(-0)).toBe('0.0 B')
  })

  it('propagates RangeError from toFixed for out-of-range decimals', () => {
    expect(() => formatFileSize(1536, -1)).toThrow(RangeError)
    expect(() => formatFileSize(1536, 101)).toThrow(RangeError)
  })

  it('ignores decimals for NaN/Infinity fast paths', () => {
    expect(formatFileSize(NaN, 3)).toBe('NaN B')
    expect(formatFileSize(Infinity, 3)).toBe('Infinity B')
  })
})
