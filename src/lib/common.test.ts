/**
 * Tests for src/lib/common.ts — core shared helpers with no prior dedicated coverage.
 * Covers: parseJSON fallback paths, getTimeThreshold boundaries,
 * formatDuration unit thresholds (μs/ms/s/min) and boundary values.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { getTimeThreshold, parseJSON, formatDuration } from './common'

describe('common.parseJSON', () => {
  it('parses valid JSON object/array/primitives', () => {
    expect(parseJSON('{"a":1}')).toEqual({ a: 1 })
    expect(parseJSON('[1,2,3]')).toEqual([1, 2, 3])
    expect(parseJSON('"hi"')).toBe('hi')
    expect(parseJSON('42')).toBe(42)
    expect(parseJSON('true')).toBe(true)
    expect(parseJSON('null')).toBeNull()
  })

  it('returns default null fallback on invalid JSON', () => {
    expect(parseJSON('not json')).toBeNull()
    expect(parseJSON('')).toBeNull()
    expect(parseJSON('{broken')).toBeNull()
    expect(parseJSON('undefined')).toBeNull()
  })

  it('returns custom fallback on invalid JSON, ignores it on valid', () => {
    expect(parseJSON('x', { default: true } as any)).toEqual({ default: true })
    expect(parseJSON('x', 99)).toBe(99)
    expect(parseJSON('x', 'fb')).toBe('fb')
    expect(parseJSON('{"a":1}', { default: true } as any)).toEqual({ a: 1 })
  })

  it('does not fall back for valid falsy JSON values', () => {
    expect(parseJSON('0', 99)).toBe(0)
    expect(parseJSON('false', true)).toBe(false)
    expect(parseJSON('""', 'fb')).toBe('')
  })
})

describe('common.getTimeThreshold', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-10T12:00:00.000Z')) })
  afterEach(() => vi.useRealTimers())

  it('0 minutes = now', () => {
    expect(getTimeThreshold(0)).toBe(Date.parse('2026-12-10T12:00:00.000Z'))
  })
  it('subtracts minutes correctly', () => {
    expect(getTimeThreshold(30)).toBe(Date.now() - 30 * 60 * 1000)
    expect(getTimeThreshold(1440)).toBe(Date.now() - 1440 * 60 * 1000)
  })
  it('negative minutes yields future timestamp', () => {
    expect(getTimeThreshold(-5)).toBe(Date.now() + 5 * 60 * 1000)
  })
  it('fractional minutes', () => {
    expect(getTimeThreshold(0.5)).toBe(Date.now() - 30 * 1000)
  })
})

describe('common.formatDuration', () => {
  it('non-positive -> 0μs', () => {
    expect(formatDuration(0)).toBe('0μs')
    expect(formatDuration(-100)).toBe('0μs')
  })
  it('sub-microsecond clamps to 0μs, else μs rounded', () => {
    expect(formatDuration(0.0001)).toBe('0μs') // 0.1μs < 1
    expect(formatDuration(0.5)).toBe('500μs')
    expect(formatDuration(0.999)).toBe('999μs')
  })
  it('milliseconds range with precision switch at 10', () => {
    expect(formatDuration(1)).toBe('1.00ms')
    expect(formatDuration(5)).toBe('5.00ms')
    expect(formatDuration(9.99)).toBe('9.99ms')
    expect(formatDuration(10)).toBe('10.0ms')
    expect(formatDuration(500)).toBe('500.0ms')
    expect(formatDuration(999)).toBe('999.0ms')
  })
  it('seconds range, boundary at 1000ms and 60000ms', () => {
    expect(formatDuration(1000)).toBe('1.00s')
    expect(formatDuration(1500)).toBe('1.50s')
    expect(formatDuration(9999)).toBe('10.00s') // 9.999s <10 -> 2dp, rounds to 10.00
    expect(formatDuration(10000)).toBe('10.0s')
    expect(formatDuration(59999)).toBe('60.0s')
  })
  it('minutes range (no hours rollover in impl)', () => {
    expect(formatDuration(60000)).toBe('1.0min')
    expect(formatDuration(90000)).toBe('1.5min')
    expect(formatDuration(3600000)).toBe('60.0min')
  })
})
