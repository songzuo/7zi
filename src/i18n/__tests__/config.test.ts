/**
 * @fileoverview Tests for src/i18n/config.ts — locale list, default locale,
 * pathnames mapping and locale prefix strategy.
 *
 * No external boundary needs mocking here: config.ts is a pure data module.
 */
import { describe, it, expect } from 'vitest'

import { locales, defaultLocale, pathnames, localePrefix } from '../config'
import type { Locale } from '../config'

describe('config: locales', () => {
  it('exposes exactly the seven supported locales in order', () => {
    expect(locales).toEqual(['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de'])
    expect(locales).toHaveLength(7)
  })

  it('exposes zh as the default locale', () => {
    expect(defaultLocale).toBe('zh')
    expect(locales).toContain(defaultLocale)
  })

  it('treats the locale tuple as readonly literals', () => {
    const value: readonly Locale[] = locales
    expect(value[0]).toBe('zh')
    expect(value[value.length - 1]).toBe('de')
  })

  it('contains no duplicate locale codes', () => {
    expect(new Set(locales).size).toBe(locales.length)
  })
})

describe('config: pathnames', () => {
  // NOTE (workspace repo variant): this copy of src/i18n/config.ts defines
  // only the seven base routes (no /shop* routes) and uses localePrefix
  // 'always'. The /root/7zi-project copy adds shop routes and uses 'never'.
  const expectedRoutes = [
    '/',
    '/about',
    '/team',
    '/contact',
    '/blog',
    '/dashboard',
    '/agent-dashboard',
  ]

  it('defines every expected route key', () => {
    expect(Object.keys(pathnames).sort()).toEqual([...expectedRoutes].sort())
  })

  it('maps the root path to the root path', () => {
    expect(pathnames['/']).toBe('/')
  })

  it('maps every localized route to an identical path for all locales', () => {
    for (const route of expectedRoutes) {
      if (route === '/') continue
      const entry = pathnames[route as keyof typeof pathnames] as Record<Locale, string>
      for (const locale of locales) {
        expect(entry[locale]).toBe(route)
      }
    }
  })

  it('covers all locales for every localized route', () => {
    for (const route of expectedRoutes) {
      if (route === '/') continue
      const entry = pathnames[route as keyof typeof pathnames] as Record<Locale, string>
      expect(Object.keys(entry).sort()).toEqual([...locales].sort())
    }
  })


})

describe('config: localePrefix', () => {
  it('uses the "always" prefix strategy in this repo copy', () => {
    expect(localePrefix).toBe('always')
  })

  it('is one of the strategies supported by next-intl routing', () => {
    expect(['always', 'as-needed', 'never']).toContain(localePrefix)
  })
})
