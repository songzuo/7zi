/**
 * @fileoverview Tests for src/i18n/hooks.ts — translation hooks, locale hook,
 * namespace-specific hooks and the locale/intl helper functions.
 *
 * `next-intl` is the external boundary and is mocked. The locale helper
 * functions are pure and are exercised for real.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

const { useTranslationsMock, useLocaleMock } = vi.hoisted(() => ({
  useTranslationsMock: vi.fn((namespace?: string) => (key: string) =>
    namespace ? `${namespace}.${key}` : key
  ),
  useLocaleMock: vi.fn(() => 'zh'),
}))

vi.mock('next-intl', () => ({
  useTranslations: useTranslationsMock,
  useLocale: useLocaleMock,
}))

import {
  useTranslations,
  useLocale,
  useCommonTranslations,
  useNavTranslations,
  useHomeTranslations,
  useAboutTranslations,
  useTeamTranslations,
  usePortfolioTranslations,
  useContactTranslations,
  useDashboardTranslations,
  useFooterTranslations,
  getLocaleName,
  getLocaleTag,
  isRTL,
  getTextDirection,
  formatDate,
  formatNumber,
  formatCurrency,
} from '../hooks'
import type { TranslateFunction, TranslateWithParams } from '../hooks'
import { locales } from '../config'

beforeEach(() => {
  useTranslationsMock.mockClear()
  useLocaleMock.mockClear()
  useLocaleMock.mockReturnValue('zh')
})

describe('hooks: useTranslations', () => {
  it('delegates to next-intl useTranslations without a namespace', () => {
    const { result } = renderHook(() => useTranslations())
    expect(useTranslationsMock).toHaveBeenCalledWith(undefined)
    expect(result.current('siteName')).toBe('siteName')
  })

  it('delegates to next-intl useTranslations with the given namespace', () => {
    const { result } = renderHook(() => useTranslations('common'))
    expect(useTranslationsMock).toHaveBeenCalledWith('common')
    expect(result.current('siteName')).toBe('common.siteName')
  })
})

describe('hooks: useLocale', () => {
  it('returns the locale reported by next-intl', () => {
    useLocaleMock.mockReturnValue('ja')
    const { result } = renderHook(() => useLocale())
    expect(result.current).toBe('ja')
  })

  it('delegates to next-intl useLocale', () => {
    renderHook(() => useLocale())
    expect(useLocaleMock).toHaveBeenCalled()
  })
})

describe('hooks: namespace-specific translation hooks', () => {
  const cases: Array<[string, () => TranslateFunction, string]> = [
    ['useCommonTranslations', useCommonTranslations, 'common'],
    ['useNavTranslations', useNavTranslations, 'nav'],
    ['useHomeTranslations', useHomeTranslations, 'home'],
    ['useAboutTranslations', useAboutTranslations, 'about'],
    ['useTeamTranslations', useTeamTranslations, 'team'],
    ['usePortfolioTranslations', usePortfolioTranslations, 'portfolio'],
    ['useContactTranslations', useContactTranslations, 'contact'],
    ['useDashboardTranslations', useDashboardTranslations, 'dashboard'],
    ['useFooterTranslations', useFooterTranslations, 'footer'],
  ]

  for (const [name, hook, namespace] of cases) {
    it(`${name} requests the "${namespace}" namespace`, () => {
      const { result } = renderHook(() => hook())
      expect(useTranslationsMock).toHaveBeenCalledWith(namespace)
      expect(result.current('title')).toBe(`${namespace}.title`)
    })
  }

  it('exposes nine distinct namespace hooks', () => {
    expect(cases).toHaveLength(9)
  })
})

describe('hooks: exported types', () => {
  it('type-checks the translation function and parametrized variant', () => {
    const t = ((key: string) => key) as unknown as TranslateFunction
    const tp: TranslateWithParams = (key, params) =>
      params ? `${key}:${Object.values(params).join(',')}` : key
    expect(t('a')).toBe('a')
    expect(tp('a', { n: 1 })).toBe('a:1')
  })
})

describe('helpers: getLocaleName', () => {
  it('returns the native name for every supported locale', () => {
    expect(getLocaleName('zh')).toBe('中文')
    expect(getLocaleName('en')).toBe('English')
    expect(getLocaleName('ja')).toBe('日本語')
    expect(getLocaleName('ko')).toBe('한국어')
    expect(getLocaleName('es')).toBe('Español')
    expect(getLocaleName('fr')).toBe('Français')
    expect(getLocaleName('de')).toBe('Deutsch')
  })

  it('falls back to the raw locale code for an unknown locale', () => {
    expect(getLocaleName('xx' as never)).toBe('xx')
  })
})

describe('helpers: getLocaleTag', () => {
  it('returns the BCP-47 tag for every supported locale', () => {
    expect(getLocaleTag('zh')).toBe('zh-CN')
    expect(getLocaleTag('en')).toBe('en-US')
    expect(getLocaleTag('ja')).toBe('ja-JP')
    expect(getLocaleTag('ko')).toBe('ko-KR')
    expect(getLocaleTag('es')).toBe('es-ES')
    expect(getLocaleTag('fr')).toBe('fr-FR')
    expect(getLocaleTag('de')).toBe('de-DE')
  })

  it('falls back to the raw locale code for an unknown locale', () => {
    expect(getLocaleTag('xx' as never)).toBe('xx')
  })

  it('produces tags accepted by Intl', () => {
    for (const locale of locales) {
      expect(() => new Intl.NumberFormat(getLocaleTag(locale))).not.toThrow()
    }
  })
})

describe('helpers: isRTL / getTextDirection', () => {
  it('reports every supported locale as left-to-right', () => {
    for (const locale of locales) {
      expect(isRTL(locale)).toBe(false)
    }
  })

  it('reports an unknown locale as left-to-right', () => {
    expect(isRTL('ar' as never)).toBe(false)
  })

  it('maps the RTL check onto the text direction', () => {
    expect(getTextDirection('zh')).toBe('ltr')
    expect(getTextDirection('ar' as never)).toBe('ltr')
  })
})

describe('helpers: formatDate', () => {
  const date = new Date('2024-03-26T12:00:00Z')

  it('formats a date with the locale tag and long month', () => {
    expect(formatDate(date, 'zh')).toBe('2024年3月26日')
    expect(formatDate(date, 'en')).toBe('March 26, 2024')
  })

  it('formats the same instant to locale-specific output', () => {
    expect(formatDate(date, 'ko')).toContain('2024')
    expect(formatDate(date, 'fr')).toBe('26 mars 2024')
    expect(formatDate(date, 'es')).toBe('26 de marzo de 2024')
    expect(formatDate(date, 'de')).toBe('26. März 2024')
  })

  it('renders the same calendar day for every locale', () => {
    for (const locale of locales) {
      expect(formatDate(date, locale)).toContain('26')
    }
  })
})

describe('helpers: formatNumber', () => {
  it('formats a number using the locale tag', () => {
    expect(formatNumber(1234.56, 'en')).toBe('1,234.56')
    expect(formatNumber(1234.56, 'de')).toBe('1.234,56')
  })

  it('formats zero', () => {
    expect(formatNumber(0, 'en')).toBe('0')
  })
})

describe('helpers: formatCurrency', () => {
  it('formats USD for the English locale', () => {
    expect(formatCurrency(1234.56, 'en', 'USD')).toBe('$1,234.56')
  })

  it('formats EUR for the German locale', () => {
    expect(formatCurrency(1234.56, 'de', 'EUR')).toContain('1.234,56')
  })

  it('formats JPY without decimals', () => {
    expect(formatCurrency(1234.56, 'ja', 'JPY')).toContain('1,235')
  })

  it('formats a negative amount with a minus sign', () => {
    expect(formatCurrency(-10, 'en', 'USD')).toBe('-$10.00')
  })
})
