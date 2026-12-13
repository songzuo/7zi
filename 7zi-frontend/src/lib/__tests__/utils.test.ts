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
  it('without prefix returns default-length alphanumeric string', () => {
    const id = generateSecureId()
    expect(id).toHaveLength(9)
    expect(id).toMatch(/^[a-z0-9]+$/)
  })

  it('with prefix joins prefix and random part with underscore', () => {
    const id = generateSecureId('user')
    expect(id.startsWith('user_')).toBe(true)
    expect(id.slice('user_'.length)).toHaveLength(9)
  })

  it('honours custom length', () => {
    expect(generateSecureId(undefined, 16)).toHaveLength(16)
    const id = generateSecureId('x', 4)
    expect(id.startsWith('x_')).toBe(true)
    expect(id.slice(2)).toHaveLength(4)
  })

  it('generates distinct ids on successive calls', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateSecureId()))
    expect(ids.size).toBeGreaterThan(40)
  })
})

describe('cn', () => {
  it('merges plain classes', () => {
    expect(cn('px-2', 'py-1')).toBe('px-2 py-1')
  })

  it('drops falsy conditional classes', () => {
    const isActive = false
    expect(cn('px-2', isActive && 'bg-blue-600')).toBe('px-2')
  })

  it('tailwind-merge resolves conflicting utilities (last wins)', () => {
    expect(cn('px-2', 'px-4')).toBe('px-4')
    expect(cn('text-red-500', 'text-blue-500')).toBe('text-blue-500')
  })

  it('supports arrays and objects (clsx semantics)', () => {
    expect(cn(['a', 'b'], { c: true, d: false })).toBe('a b c')
  })

  it('empty call returns empty string', () => {
    expect(cn()).toBe('')
  })
})

describe('formatNumber', () => {
  it('adds thousands separators', () => {
    expect(formatNumber(1234567)).toBe('1,234,567')
    expect(formatNumber(1000)).toBe('1,000')
    expect(formatNumber(999)).toBe('999')
    expect(formatNumber(0)).toBe('0')
  })

  it('handles negatives and large numbers', () => {
    expect(formatNumber(-1234567)).toBe('-1,234,567')
    expect(formatNumber(123456789012)).toBe('123,456,789,012')
  })
})

describe('formatRelativeTime', () => {
  it('returns "just now" for <60s', () => {
    expect(formatRelativeTime(new Date(Date.now() - 5_000))).toBe('just now')
    expect(formatRelativeTime(new Date(Date.now()))).toBe('just now')
  })

  it('singular/plural minutes', () => {
    expect(formatRelativeTime(new Date(Date.now() - 60_000))).toBe('1 minute ago')
    expect(formatRelativeTime(new Date(Date.now() - 5 * 60_000))).toBe('5 minutes ago')
    expect(formatRelativeTime(new Date(Date.now() - 59 * 60_000))).toBe('59 minutes ago')
  })

  it('singular/plural hours', () => {
    expect(formatRelativeTime(new Date(Date.now() - 3_600_000))).toBe('1 hour ago')
    expect(formatRelativeTime(new Date(Date.now() - 3 * 3_600_000))).toBe('3 hours ago')
    expect(formatRelativeTime(new Date(Date.now() - 23 * 3_600_000))).toBe('23 hours ago')
  })

  it('singular/plural days under a week', () => {
    expect(formatRelativeTime(new Date(Date.now() - 86_400_000))).toBe('1 day ago')
    expect(formatRelativeTime(new Date(Date.now() - 3 * 86_400_000))).toBe('3 days ago')
    expect(formatRelativeTime(new Date(Date.now() - 6 * 86_400_000))).toBe('6 days ago')
  })

  it('falls back to locale date for >=7 days', () => {
    const old = new Date(Date.now() - 30 * 86_400_000)
    expect(formatRelativeTime(old)).toBe(old.toLocaleDateString())
  })
})

describe('truncateText', () => {
  it('returns text unchanged when within limit', () => {
    expect(truncateText('short', 10)).toBe('short')
    expect(truncateText('12345', 5)).toBe('12345')
    expect(truncateText('', 5)).toBe('')
  })

  it('truncates and appends ellipsis when over limit', () => {
    expect(truncateText('This is a long text', 10)).toBe('This is a...')
  })

  it('trims trailing whitespace at the cut point', () => {
    expect(truncateText('hello world', 6)).toBe('hello...')
  })
})

describe('debounce', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('delays invocation until the quiet period passes', () => {
    const fn = vi.fn()
    const debounced = debounce(fn as (...a: unknown[]) => unknown, 300)
    debounced('a')
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(299)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('a')
  })

  it('only invokes once with the latest arguments for rapid calls', () => {
    const fn = vi.fn()
    const debounced = debounce(fn as (...a: unknown[]) => unknown, 200)
    debounced('a')
    vi.advanceTimersByTime(100)
    debounced('b')
    vi.advanceTimersByTime(100)
    debounced('c')
    vi.advanceTimersByTime(200)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('c')
  })

  it('independent instances do not interfere', () => {
    const fn1 = vi.fn()
    const fn2 = vi.fn()
    const d1 = debounce(fn1 as (...a: unknown[]) => unknown, 100)
    const d2 = debounce(fn2 as (...a: unknown[]) => unknown, 100)
    d1()
    d2()
    vi.advanceTimersByTime(100)
    expect(fn1).toHaveBeenCalledTimes(1)
    expect(fn2).toHaveBeenCalledTimes(1)
  })
})

describe('throttle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('invokes immediately on first call (leading edge)', () => {
    const fn = vi.fn(() => 'ok')
    const throttled = throttle(fn as (...a: unknown[]) => unknown, 1000)
    expect(throttled()).toBe('ok')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('drops calls within the throttle window', () => {
    const fn = vi.fn()
    const throttled = throttle(fn as (...a: unknown[]) => unknown, 1000)
    throttled()
    vi.advanceTimersByTime(500)
    throttled()
    throttled()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('invokes again after the window elapses', () => {
    const fn = vi.fn()
    const throttled = throttle(fn as (...a: unknown[]) => unknown, 1000)
    throttled()
    vi.advanceTimersByTime(1000)
    throttled()
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('exact boundary (== delay) is allowed through', () => {
    const fn = vi.fn()
    const throttled = throttle(fn as (...a: unknown[]) => unknown, 500)
    throttled()
    vi.advanceTimersByTime(500)
    throttled()
    expect(fn).toHaveBeenCalledTimes(2)
  })
})
