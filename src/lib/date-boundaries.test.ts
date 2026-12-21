/**
 * Supplemental boundary tests for src/lib/date.ts (pure functions, no I/O).
 * Complements date.test.ts: covers future timestamps, the exact
 * minute/hour/day switch points in formatTimeAgo, and isToday/isYesterday
 * with timezone-independent local dates.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { formatTimeAgo, formatDate, formatDateTime, isToday, isYesterday } from './date'

const NOW = new Date('2024-03-22T12:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms)
const MIN = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

describe('date.formatTimeAgo boundaries', () => {
  it('future timestamps fall into the "刚刚" (<1 min) bucket', () => {
    expect(formatTimeAgo(ago(-30_000), NOW)).toBe('刚刚')
    expect(formatTimeAgo(ago(-60 * MIN), NOW)).toBe('刚刚')
  })

  it('1 minute is the first minute-bucket value', () => {
    expect(formatTimeAgo(ago(MIN - 1), NOW)).toBe('刚刚')
    expect(formatTimeAgo(ago(MIN), NOW)).toBe('1分钟前')
  })

  it('switches minutes -> hours at exactly 120 minutes', () => {
    expect(formatTimeAgo(ago(119 * MIN), NOW)).toBe('119分钟前')
    expect(formatTimeAgo(ago(120 * MIN), NOW)).toBe('2小时前')
  })

  it('switches hours -> days after 24 hours', () => {
    expect(formatTimeAgo(ago(24 * HOUR), NOW)).toBe('24小时前')
    expect(formatTimeAgo(ago(25 * HOUR), NOW)).toBe('1天前')
  })

  it('7 days is the last relative bucket; 8 days falls back to a locale date', () => {
    expect(formatTimeAgo(ago(7 * DAY), NOW)).toBe('7天前')
    expect(formatTimeAgo(ago(8 * DAY), NOW)).toMatch(/\d{4}\/\d{1,2}\/\d{1,2}/)
  })

  it('accepts ISO strings as well as Date objects', () => {
    expect(formatTimeAgo(ago(5 * MIN).toISOString(), NOW)).toBe('5分钟前')
  })
})

describe('date.formatDate / formatDateTime', () => {
  it('formatDate honours explicit Intl options (UTC-pinned to avoid tz drift)', () => {
    const out = formatDate('2024-03-22T16:00:00.000Z', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
    expect(out).toContain('2024')
    expect(out).toContain('03')
    expect(out).toContain('22')
  })

  it('formatDateTime includes year and clock parts for a valid date', () => {
    const out = formatDateTime('2024-03-22T14:30:45.000Z')
    expect(out).toContain('2024')
    expect(out).toMatch(/\d{1,2}:\d{2}/)
  })

  it('invalid dates do not throw and produce a string', () => {
    expect(() => formatDate('not-a-date')).not.toThrow()
    expect(typeof formatDateTime('not-a-date')).toBe('string')
  })
})

describe('date.isToday / isYesterday', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // Local noon on 2024-03-22 — day boundaries are timezone-independent.
    vi.setSystemTime(new Date(2024, 2, 22, 12, 0, 0))
  })
  afterEach(() => vi.useRealTimers())

  it('isToday is true only for the local calendar day', () => {
    expect(isToday(new Date(2024, 2, 22, 0, 0, 0))).toBe(true)
    expect(isToday(new Date(2024, 2, 22, 23, 59, 59))).toBe(true)
    expect(isToday(new Date(2024, 2, 21, 23, 59, 59))).toBe(false)
    expect(isToday(new Date(2024, 2, 23, 0, 0, 0))).toBe(false)
  })

  it('isYesterday is true only for the previous local calendar day', () => {
    expect(isYesterday(new Date(2024, 2, 21, 12, 0, 0))).toBe(true)
    expect(isYesterday(new Date(2024, 2, 20, 12, 0, 0))).toBe(false)
    expect(isYesterday(new Date(2024, 2, 22, 12, 0, 0))).toBe(false)
  })

  it('both accept ISO date strings', () => {
    // Local midnight ISO is still 2024-03-22 in any tz offset from the fake clock.
    expect(isToday(new Date(2024, 2, 22, 9).toISOString())).toBe(true)
    expect(isYesterday(new Date(2024, 2, 21, 9).toISOString())).toBe(true)
  })
})
