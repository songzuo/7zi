/**
 * Unit tests for number-i18n.ts (T842)
 *
 * Pure-function direct tests. Formatting delegates to Intl.NumberFormat,
 * so exact-string assertions lock the behaviour of the current runtime
 * (Node ICU). See T842_报告.md for environment details.
 */
import { describe, it, expect } from 'vitest'
import {
  formatNumber,
  formatCurrency,
  formatPercent,
  formatFileSize,
  formatNumberShort,
} from '../number-i18n'

describe('formatNumber', () => {
  it('defaults to zh-CN with max 2 fraction digits', () => {
    expect(formatNumber(1234567.891)).toBe('1,234,567.89')
  })

  it('en-US grouping uses commas', () => {
    expect(formatNumber(1234567.891, 'en-US')).toBe('1,234,567.89')
  })

  it('de-DE uses dot grouping and comma decimal', () => {
    expect(formatNumber(1234.56, 'de-DE')).toBe('1.234,56')
  })

  it('en-IN uses Indian lakh grouping', () => {
    expect(formatNumber(1234567, 'en-IN')).toBe('12,34,567')
  })

  it('formats zero', () => {
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(0, 'en-US')).toBe('0')
  })

  it('formats negative numbers with leading minus', () => {
    expect(formatNumber(-1234.5, 'en-US')).toBe('-1,234.5')
  })

  it('formats NaN as "NaN"', () => {
    expect(formatNumber(NaN, 'en-US')).toBe('NaN')
  })

  it('formats Infinity as infinity symbol for en-US', () => {
    expect(formatNumber(Infinity, 'en-US')).toBe('∞')
    expect(formatNumber(-Infinity, 'en-US')).toBe('-∞')
  })

  it('formats very large numbers with full grouping', () => {
    expect(formatNumber(1e21, 'en-US')).toBe('1,000,000,000,000,000,000,000')
  })

  it('options override the default maximumFractionDigits', () => {
    expect(formatNumber(1.23456, 'en-US', { maximumFractionDigits: 3 })).toBe('1.235')
    expect(formatNumber(1.5, 'en-US', { maximumFractionDigits: 0 })).toBe('2')
  })

  it('options can set minimumFractionDigits', () => {
    expect(formatNumber(5, 'en-US', { minimumFractionDigits: 2 })).toBe('5.00')
  })

  it('options can disable grouping', () => {
    expect(formatNumber(1234567, 'en-US', { useGrouping: false })).toBe('1234567')
  })

  it('throws RangeError for an invalid locale', () => {
    expect(() => formatNumber(1, 'invalid_locale!!')).toThrow(RangeError)
  })
})

describe('formatCurrency', () => {
  it('defaults to CNY / zh-CN with 2 fraction digits', () => {
    expect(formatCurrency(1234.5)).toBe('¥1,234.50')
  })

  it('USD in en-US uses $ prefix', () => {
    expect(formatCurrency(1234.5, 'USD', 'en-US')).toBe('$1,234.50')
  })

  it('EUR in de-DE uses suffix symbol and comma decimal', () => {
    // de-DE currency format appends NBSP + "€" in this ICU build
    expect(formatCurrency(1234.5, 'EUR', 'de-DE')).toBe('1.234,50 €')
  })

  it('formats zero amount', () => {
    expect(formatCurrency(0)).toBe('¥0.00')
    expect(formatCurrency(0, 'USD', 'en-US')).toBe('$0.00')
  })

  it('formats negative amounts', () => {
    expect(formatCurrency(-9.9, 'USD', 'en-US')).toBe('-$9.90')
  })

  it('options override the currency argument (spread order quirk)', () => {
    // In formatCurrency, `...options` is spread AFTER the currency default,
    // so an explicit currency in options wins over the currency param.
    expect(formatCurrency(10, 'CNY', 'en-US', { currency: 'EUR' })).toBe('€10.00')
  })

  it('options can override fraction digits', () => {
    expect(formatCurrency(10.5, 'USD', 'en-US', { maximumFractionDigits: 0, minimumFractionDigits: 0 })).toBe('$11')
  })

  it('throws RangeError for an invalid currency code', () => {
    expect(() => formatCurrency(1, 'XXXINVALID', 'en-US')).toThrow(RangeError)
  })
})

describe('formatPercent', () => {
  it('defaults to 0 decimals, zh-CN', () => {
    expect(formatPercent(0.5)).toBe('50%')
  })

  it('formats 1 as 100%', () => {
    expect(formatPercent(1, 'en-US')).toBe('100%')
  })

  it('honours decimals argument for min and max fractions', () => {
    expect(formatPercent(0.1234, 'en-US', 2)).toBe('12.34%')
    expect(formatPercent(0.1234, 'en-US', 1)).toBe('12.3%')
  })

  it('formats zero', () => {
    expect(formatPercent(0, 'en-US')).toBe('0%')
  })

  it('formats negative values', () => {
    expect(formatPercent(-0.25, 'en-US', 1)).toBe('-25.0%')
  })

  it('formats values greater than 1', () => {
    expect(formatPercent(2.5, 'en-US')).toBe('250%')
  })

  it('formats NaN and Infinity via Intl percent', () => {
    expect(formatPercent(NaN, 'en-US')).toBe('NaN%')
    expect(formatPercent(Infinity, 'en-US')).toBe('∞%')
  })
})

describe('formatFileSize', () => {
  it('formats 0 bytes', () => {
    expect(formatFileSize(0)).toBe('0 B')
  })

  it('keeps sub-1024 values in B with grouping', () => {
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1023)).toBe('1,023 B')
    expect(formatFileSize(1023.9)).toBe('1,023.9 B')
  })

  it('promotes exactly 1024 to KB', () => {
    expect(formatFileSize(1024)).toBe('1 KB')
    expect(formatFileSize(1536)).toBe('1.5 KB')
  })

  it('locks rounding boundary: 1MiB-1 renders as "1,024 KB", not promoted', () => {
    expect(formatFileSize(1048575)).toBe('1,024 KB')
    expect(formatFileSize(1073741823)).toBe('1,024 MB')
  })

  it('promotes at each exact power-of-1024 boundary', () => {
    expect(formatFileSize(1048576)).toBe('1 MB')
    expect(formatFileSize(1073741824)).toBe('1 GB')
    expect(formatFileSize(1099511627776)).toBe('1 TB')
    expect(formatFileSize(1125899906842624)).toBe('1 PB')
  })

  it('caps the unit at PB for larger values', () => {
    expect(formatFileSize(1152921504606846976)).toBe('1,024 PB')
  })

  it('formats negative bytes as B (quirk: < threshold short-circuit)', () => {
    expect(formatFileSize(-5)).toBe('-5 B')
    expect(formatFileSize(-Infinity)).toBe('-∞ B')
  })

  it('formats NaN as "NaN B"', () => {
    expect(formatFileSize(NaN)).toBe('NaN B')
  })

  it('formats positive Infinity by looping to PB', () => {
    expect(formatFileSize(Infinity)).toBe('∞ PB')
  })

  it('respects locale decimal separator', () => {
    expect(formatFileSize(1536, 'de-DE')).toBe('1,5 KB')
    expect(formatFileSize(1536, 'en-US')).toBe('1.5 KB')
  })
})

describe('formatNumberShort', () => {
  it('formats zero and negative zero', () => {
    expect(formatNumberShort(0)).toBe('0')
    // quirk: Intl renders -0 as "-0" at 0 fraction digits
    expect(formatNumberShort(-0)).toBe('-0')
  })

  it('rounds sub-1000 values to integers without suffix', () => {
    expect(formatNumberShort(999)).toBe('999')
    expect(formatNumberShort(999.4)).toBe('999')
  })

  it('locks rounding overflow quirk: 999.6 renders "1,000" without suffix', () => {
    expect(formatNumberShort(999.6)).toBe('1,000')
  })

  it('promotes exactly 1000 to K', () => {
    expect(formatNumberShort(1000)).toBe('1K')
    expect(formatNumberShort(1500)).toBe('1.5K')
  })

  it('locks rounding quirk: 999950 renders "1,000K", not "1M"', () => {
    expect(formatNumberShort(999949)).toBe('999.9K')
    expect(formatNumberShort(999950)).toBe('1,000K')
  })

  it('promotes at exact M / B / T boundaries', () => {
    expect(formatNumberShort(1000000)).toBe('1M')
    expect(formatNumberShort(1500000)).toBe('1.5M')
    expect(formatNumberShort(1e9)).toBe('1B')
    expect(formatNumberShort(1e12)).toBe('1T')
  })

  it('caps the suffix at T for larger values', () => {
    expect(formatNumberShort(1e15)).toBe('1,000T')
  })

  it('formats negatives with a manually prepended minus', () => {
    expect(formatNumberShort(-1500)).toBe('-1.5K')
    expect(formatNumberShort(-1000000)).toBe('-1M')
  })

  it('respects locale decimal separator', () => {
    expect(formatNumberShort(1500, 'de-DE')).toBe('1,5K')
    expect(formatNumberShort(1234567, 'en-US')).toBe('1.2M')
  })

  it('formats NaN without suffix (quirk: comparisons all false)', () => {
    expect(formatNumberShort(NaN)).toBe('NaN')
  })

  it('formats Infinity with T suffix and sign', () => {
    expect(formatNumberShort(Infinity)).toBe('∞T')
    expect(formatNumberShort(-Infinity)).toBe('-∞T')
  })
})
