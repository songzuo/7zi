/**
 * Unit tests for src/lib/number-i18n.ts
 * Pure formatting helpers built on Intl.NumberFormat — no external deps.
 * Added to cover the previously untested module; no business logic changed.
 */
import { describe, it, expect } from 'vitest'
import {
  formatNumber,
  formatCurrency,
  formatPercent,
  formatFileSize,
  formatNumberShort,
} from '@/lib/number-i18n'

describe('formatNumber', () => {
  it('adds thousands separators and rounds to 2 fraction digits by default', () => {
    expect(formatNumber(1234.567, 'en-US')).toBe('1,234.57')
    expect(formatNumber(1234.567)).toBe('1,234.57') // default zh-CN locale
  })
  it('formats zero and negatives', () => {
    expect(formatNumber(0, 'en-US')).toBe('0')
    expect(formatNumber(-1234.5, 'en-US')).toBe('-1,234.5')
  })
  it('honours custom options (0 fraction digits rounds)', () => {
    expect(formatNumber(1234.567, 'en-US', { maximumFractionDigits: 0 })).toBe('1,235')
  })
})

describe('formatCurrency', () => {
  it('defaults to CNY with 2 fraction digits', () => {
    expect(formatCurrency(1234.5)).toBe('¥1,234.50')
  })
  it('formats USD in en-US', () => {
    expect(formatCurrency(1234.5, 'USD', 'en-US')).toBe('$1,234.50')
  })
  it('formats zero for other currencies/locales', () => {
    expect(formatCurrency(0, 'CNY', 'en-US')).toBe('CN¥0.00')
  })
})

describe('formatPercent', () => {
  it('formats with 0 decimals by default', () => {
    expect(formatPercent(0.1234, 'en-US')).toBe('12%')
    expect(formatPercent(1, 'en-US')).toBe('100%')
    expect(formatPercent(0, 'en-US')).toBe('0%')
  })
  it('honours decimals argument', () => {
    expect(formatPercent(0.1234, 'en-US', 2)).toBe('12.34%')
  })
})

describe('formatFileSize', () => {
  it('keeps bytes as-is below 1024', () => {
    expect(formatFileSize(0, 'en-US')).toBe('0 B')
    expect(formatFileSize(512, 'en-US')).toBe('512 B')
    expect(formatFileSize(1023, 'en-US')).toBe('1,023 B')
  })
  it('scales through KB/MB/GB/TB units', () => {
    expect(formatFileSize(1024, 'en-US')).toBe('1 KB')
    expect(formatFileSize(1536, 'en-US')).toBe('1.5 KB')
    expect(formatFileSize(1024 ** 2, 'en-US')).toBe('1 MB')
    expect(formatFileSize(1024 ** 3, 'en-US')).toBe('1 GB')
  })
  it('caps at the largest unit (PB)', () => {
    expect(formatFileSize(1024 ** 5, 'en-US')).toBe('1 PB')
    expect(formatFileSize(1024 ** 6, 'en-US')).toBe('1,024 PB')
  })
})

describe('formatNumberShort', () => {
  it('returns plain number below 1000', () => {
    expect(formatNumberShort(0, 'en-US')).toBe('0')
    expect(formatNumberShort(999, 'en-US')).toBe('999')
    expect(formatNumberShort(-999, 'en-US')).toBe('-999')
  })
  it('abbreviates K/M/B/T magnitudes', () => {
    expect(formatNumberShort(1000, 'en-US')).toBe('1K')
    expect(formatNumberShort(1500, 'en-US')).toBe('1.5K')
    expect(formatNumberShort(1_000_000, 'en-US')).toBe('1M')
    expect(formatNumberShort(2_500_000_000, 'en-US')).toBe('2.5B')
    expect(formatNumberShort(1_000_000_000_000, 'en-US')).toBe('1T')
  })
  it('preserves sign for negatives', () => {
    expect(formatNumberShort(-1500, 'en-US')).toBe('-1.5K')
    expect(formatNumberShort(-1_000_000, 'en-US')).toBe('-1M')
  })
})
