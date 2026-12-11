/**
 * Tests for `@/core/utils/utils` (re-export shim over `@/lib/utils`).
 * Covers: generateSecureId, cn, formatNumber, formatRelativeTime,
 * truncateText, debounce, throttle.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  generateSecureId,
  cn,
  formatNumber,
  formatRelativeTime,
  truncateText,
  debounce,
  throttle,
} from '../utils'

describe('generateSecureId', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns ID of requested length without prefix', () => {
    const id = generateSecureId()
    expect(id).toHaveLength(9)
    expect(id).toMatch(/^[0-9a-z]+$/)
  })

  it('prepends prefix with underscore', () => {
    const id = generateSecureId('user', 9)
    expect(id).toMatch(/^user_[0-9a-z]+$/)
    expect(id).toHaveLength('user_'.length + 9)
  })

  it('honours custom length', () => {
    expect(generateSecureId(undefined, 16)).toHaveLength(16)
    expect(generateSecureId('x', 4)).toHaveLength(2 + 4)
  })

  it('generates unique ids', () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateSecureId()))
    expect(ids.size).toBe(100)
  })

  it('falls back to Math.random when crypto is unavailable', () => {
    vi.stubGlobal('crypto', undefined)
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.987654321)
    const id = generateSecureId('fb', 9)
    expect(id).toMatch(/^fb_[0-9a-z]+$/)
    expect(spy).toHaveBeenCalled()
  })
})

describe('cn', () => {
  it('merges simple classes', () => {
    expect(cn('px-2', 'py-1')).toBe('px-2 py-1')
  })

  it('resolves Tailwind conflicts keeping the last class', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4')
    expect(cn('text-red-500', 'text-blue-500')).toBe('text-blue-500')
  })

  it('handles conditional / falsy inputs', () => {
    expect(cn('base', false && 'hidden', undefined, null, 'on')).toBe('base on')
  })

  it('handles arrays and objects', () => {
    expect(cn(['a', 'b'], { c: true, d: false })).toBe('a b c')
  })

  it('returns empty string for no inputs', () => {
    expect(cn()).toBe('')
  })
})

describe('formatNumber', () => {
  it('inserts thousands separators', () => {
    expect(formatNumber(1234567)).toBe('1,234,567')
    expect(formatNumber(1000)).toBe('1,000')
  })

  it('leaves small numbers unchanged', () => {
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(100)).toBe('100')
    expect(formatNumber(999)).toBe('999')
  })

  it('handles decimals', () => {
    expect(formatNumber(1234567.89)).toBe('1,234,567.89')
  })

  it('handles negatives', () => {
    expect(formatNumber(-1234567)).toBe('-1,234,567')
  })
})

describe('formatRelativeTime', () => {
  const NOW = new Date('2026-12-10T12:00:00Z')

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => vi.useRealTimers())

  const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60_000)

  it('returns "just now" for <60s', () => {
    expect(formatRelativeTime(new Date(NOW.getTime() - 30_000))).toBe('just now')
    expect(formatRelativeTime(NOW)).toBe('just now')
  })

  it('formats minutes with singular/plural', () => {
    expect(formatRelativeTime(minutesAgo(1))).toBe('1 minute ago')
    expect(formatRelativeTime(minutesAgo(5))).toBe('5 minutes ago')
    expect(formatRelativeTime(minutesAgo(59))).toBe('59 minutes ago')
  })

  it('formats hours', () => {
    expect(formatRelativeTime(minutesAgo(60))).toBe('1 hour ago')
    expect(formatRelativeTime(minutesAgo(120))).toBe('2 hours ago')
    expect(formatRelativeTime(minutesAgo(23 * 60))).toBe('23 hours ago')
  })

  it('formats days up to 6', () => {
    expect(formatRelativeTime(minutesAgo(24 * 60))).toBe('1 day ago')
    expect(formatRelativeTime(minutesAgo(3 * 24 * 60))).toBe('3 days ago')
    expect(formatRelativeTime(minutesAgo(6 * 24 * 60))).toBe('6 days ago')
  })

  it('falls back to locale date string for >=7 days', () => {
    const old = minutesAgo(7 * 24 * 60)
    expect(formatRelativeTime(old)).toBe(old.toLocaleDateString())
  })
})

describe('truncateText', () => {
  it('returns text unchanged when within limit', () => {
    expect(truncateText('hello', 10)).toBe('hello')
    expect(truncateText('hello', 5)).toBe('hello')
    expect(truncateText('', 5)).toBe('')
  })

  it('truncates and appends ellipsis when over limit', () => {
    expect(truncateText('This is a long text', 10)).toBe('This is a...')
  })

  it('trims trailing space before ellipsis', () => {
    expect(truncateText('hello world', 6)).toBe('hello...')
  })
})

describe('debounce', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('delays invocation until delay elapses', () => {
    const fn = vi.fn()
    const debounced = debounce(fn, 300)
    debounced()
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(299)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('only invokes once with last args on rapid calls', () => {
    const fn = vi.fn()
    const debounced = debounce(fn, 200)
    debounced('a' as never)
    vi.advanceTimersByTime(100)
    debounced('b' as never)
    vi.advanceTimersByTime(100)
    debounced('c' as never)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('c')
  })
})

describe('throttle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T12:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('invokes immediately on first call', () => {
    const fn = vi.fn()
    const throttled = throttle(fn, 1000)
    throttled()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('drops calls within the throttle window', () => {
    const fn = vi.fn()
    const throttled = throttle(fn, 1000)
    throttled()
    vi.advanceTimersByTime(500)
    throttled()
    throttled()
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(500)
    throttled()
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('passes arguments through', () => {
    const fn = vi.fn()
    const throttled = throttle(fn, 100)
    throttled('x' as never, 42 as never)
    expect(fn).toHaveBeenCalledWith('x', 42)
  })
})
