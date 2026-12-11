/**
 * @fileoverview Tests for src/i18n/utils.ts — server-side translation helper
 * plus Intl-backed date/number formatting.
 *
 * The only external boundary is `next-intl/server` (getTranslations), which is
 * mocked. The Intl formatting itself is exercised for real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { getTranslationsMock } = vi.hoisted(() => ({
  getTranslationsMock: vi.fn(async (_opts: unknown) => (key: string) => `T:${key}`),
}))

vi.mock('next-intl/server', () => ({
  getTranslations: getTranslationsMock,
}))

import { getServerTranslations, formatDate, formatNumber } from '../utils'
import { locales } from '../config'

beforeEach(() => {
  getTranslationsMock.mockClear()
})

describe('utils: getServerTranslations', () => {
  it('delegates to next-intl getTranslations with the given locale', async () => {
    await getServerTranslations('zh')
    expect(getTranslationsMock).toHaveBeenCalledWith({ locale: 'zh', namespace: undefined })
  })

  it('forwards the namespace when one is provided', async () => {
    await getServerTranslations('en', 'common')
    expect(getTranslationsMock).toHaveBeenCalledWith({ locale: 'en', namespace: 'common' })
  })

  it('returns the translation function produced by next-intl', async () => {
    const t = await getServerTranslations('ja', 'nav')
    expect(typeof t).toBe('function')
    expect((t as (k: string) => string)('home')).toBe('T:home')
  })

  it('awaits the async factory before returning', async () => {
    const result = await getServerTranslations('de')
    expect(result).toBeTypeOf('function')
  })

  it('can be called for every supported locale', async () => {
    for (const locale of locales) {
      await getServerTranslations(locale)
      expect(getTranslationsMock).toHaveBeenCalledWith({ locale, namespace: undefined })
    }
  })
})

describe('utils: formatDate', () => {
  const date = new Date('2024-03-26T12:00:00Z')

  it('formats a Date with year, long month and day', () => {
    expect(formatDate('zh', date)).toBe('2024年3月26日')
  })

  it('formats an ISO string input by parsing it first', () => {
    expect(formatDate('zh', '2024-03-26T12:00:00Z')).toBe(formatDate('zh', date))
  })

  it('formats using the English locale', () => {
    expect(formatDate('en', date)).toBe('March 26, 2024')
  })

  it('formats using the German locale', () => {
    expect(formatDate('de', date)).toBe('26. März 2024')
  })

  it('lets caller options override the defaults', () => {
    const value = formatDate('en', date, { year: '2-digit', month: 'short' })
    expect(value).toBe('Mar 26, 24')
  })

  it('can produce a month-only format', () => {
    const value = formatDate('en', date, { year: undefined, month: 'short', day: undefined })
    expect(value).toBe('Mar')
  })
})

describe('utils: formatNumber', () => {
  it('formats an integer with the given locale', () => {
    expect(formatNumber('en', 1234)).toBe('1,234')
  })

  it('formats a decimal with the given locale', () => {
    expect(formatNumber('en', 1234.56)).toBe('1,234.56')
  })

  it('uses the locale-specific decimal separators for German', () => {
    expect(formatNumber('de', 1234.56)).toBe('1.234,56')
  })

  it('formats zero without surprises', () => {
    expect(formatNumber('en', 0)).toBe('0')
  })

  it('forwards Intl options such as currency style', () => {
    expect(formatNumber('en', 1234.56, { style: 'currency', currency: 'USD' })).toBe('$1,234.56')
  })

  it('supports the percent style', () => {
    expect(formatNumber('en', 0.25, { style: 'percent' })).toBe('25%')
  })
})
