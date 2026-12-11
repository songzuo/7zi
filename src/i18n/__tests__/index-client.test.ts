/**
 * @fileoverview Tests for src/i18n/index.ts and src/i18n/client.ts — the public
 * barrel exports and the client-side translation wrappers.
 *
 * `next-intl` and `next-intl/server` are external boundaries and are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'

const { useTranslationsMock, useLocaleMock, getTranslationsMock } = vi.hoisted(() => ({
  useTranslationsMock: vi.fn((namespace?: string) => (key: string) =>
    namespace ? `${namespace}.${key}` : key
  ),
  useLocaleMock: vi.fn(() => 'en'),
  getTranslationsMock: vi.fn(async () => (key: string) => `S:${key}`),
}))

vi.mock('next-intl', () => ({
  useTranslations: useTranslationsMock,
  useLocale: useLocaleMock,
}))

vi.mock('next-intl/server', () => ({
  getTranslations: getTranslationsMock,
}))

import * as barrel from '../index'
import { useTranslations as clientUseTranslations, useLocale as clientUseLocale } from '../client'
import { locales, defaultLocale } from '../config'
import type { Locale } from '../config'

beforeEach(() => {
  useTranslationsMock.mockClear()
  useLocaleMock.mockClear()
  getTranslationsMock.mockClear()
})

describe('index.ts: barrel exports', () => {
  it('re-exports the locale list', () => {
    expect(barrel.locales).toEqual([...locales])
  })

  it('re-exports the default locale', () => {
    expect(barrel.defaultLocale).toBe(defaultLocale)
  })

  it('re-exports getServerTranslations', () => {
    expect(typeof barrel.getServerTranslations).toBe('function')
  })

  it('re-exports formatDate and formatNumber', () => {
    expect(typeof barrel.formatDate).toBe('function')
    expect(typeof barrel.formatNumber).toBe('function')
  })

  it('formats through the barrel re-exports', () => {
    expect(barrel.formatNumber('en', 1234)).toBe('1,234')
    expect(barrel.formatDate('en', '2024-03-26T12:00:00Z')).toBe('March 26, 2024')
  })

  it('resolves server translations through the barrel', async () => {
    const t = await barrel.getServerTranslations('zh', 'common')
    expect(getTranslationsMock).toHaveBeenCalledWith({ locale: 'zh', namespace: 'common' })
    expect((t as (k: string) => string)('siteName')).toBe('S:siteName')
  })
})

describe('client.ts: translation wrapper', () => {
  it('delegates to next-intl useTranslations without a namespace', () => {
    const { result } = renderHook(() => clientUseTranslations())
    expect(useTranslationsMock).toHaveBeenCalledWith(undefined)
    expect(result.current('title')).toBe('title')
  })

  it('delegates to next-intl useTranslations with a namespace', () => {
    const { result } = renderHook(() => clientUseTranslations('nav'))
    expect(useTranslationsMock).toHaveBeenCalledWith('nav')
    expect(result.current('home')).toBe('nav.home')
  })
})

describe('client.ts: useLocale re-export', () => {
  it('returns the locale reported by next-intl', () => {
    useLocaleMock.mockReturnValue('ko')
    const { result } = renderHook(() => clientUseLocale())
    expect(result.current).toBe('ko')
  })

  it('is typed as the app Locale union', () => {
    const value: Locale = clientUseLocale() as Locale
    expect(locales).toContain(value)
  })
})
