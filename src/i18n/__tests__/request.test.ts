/**
 * @fileoverview Tests for src/i18n/request.ts — the canonical next-intl request
 * configuration factory, including locale validation and message loading.
 *
 * `next-intl/server` is the external boundary and is mocked so the factory
 * function handed to next-intl can be invoked directly. Message JSON loading
 * is real (the actual files are imported).
 *
 * The factory is registered at module-import time, so the received argument is
 * captured into a plain array (a global `vi.clearAllMocks()` wipes mock call
 * history before every test).
 */
import { describe, it, expect, vi } from 'vitest'

const { getRequestConfigCalls } = vi.hoisted(() => ({
  getRequestConfigCalls: [] as unknown[],
}))

vi.mock('next-intl/server', () => ({
  getRequestConfig: vi.fn((factory: unknown) => {
    getRequestConfigCalls.push(factory)
    return factory
  }),
}))

import requestConfigTs from '../request.ts'
import { locales, defaultLocale } from '../config'

type RequestFactory = (args: { requestLocale: Promise<string | undefined> }) => Promise<{
  locale: string
  messages: Record<string, unknown>
}>

const factoryTs = requestConfigTs as unknown as RequestFactory

describe('request.ts: configuration wiring', () => {
  it('registers its request configuration factory exactly once at module load', () => {
    expect(getRequestConfigCalls).toHaveLength(1)
    expect(typeof getRequestConfigCalls[0]).toBe('function')
  })

  it('hands a factory that resolves to a config object', async () => {
    const result = await factoryTs({ requestLocale: Promise.resolve('zh') })
    expect(result).toHaveProperty('locale')
    expect(result).toHaveProperty('messages')
  })
})

describe('request.ts: locale resolution', () => {
  it('keeps a supported locale as-is', async () => {
    const result = await factoryTs({ requestLocale: Promise.resolve('ja') })
    expect(result.locale).toBe('ja')
  })

  it('falls back to the default locale when requestLocale is undefined', async () => {
    const result = await factoryTs({ requestLocale: Promise.resolve(undefined) })
    expect(result.locale).toBe(defaultLocale)
  })

  it('falls back to the default locale for an unsupported locale', async () => {
    const result = await factoryTs({ requestLocale: Promise.resolve('xx') })
    expect(result.locale).toBe(defaultLocale)
  })

  it('accepts every supported locale', async () => {
    for (const locale of locales) {
      const result = await factoryTs({ requestLocale: Promise.resolve(locale) })
      expect(result.locale).toBe(locale)
    }
  })
})

describe('request.ts: message loading', () => {
  it('loads the message catalogue for the resolved locale', async () => {
    const result = await factoryTs({ requestLocale: Promise.resolve('zh') })
    expect(result.messages).toHaveProperty('common')
    expect((result.messages.common as Record<string, string>).siteName).toBe('7zi Studio')
  })

  it('loads different content for different locales', async () => {
    const zh = await factoryTs({ requestLocale: Promise.resolve('zh') })
    const en = await factoryTs({ requestLocale: Promise.resolve('en') })
    expect(zh.messages).not.toEqual(en.messages)
  })

  it('loads the default catalogue when falling back', async () => {
    const fallback = await factoryTs({ requestLocale: Promise.resolve(undefined) })
    const explicit = await factoryTs({ requestLocale: Promise.resolve(defaultLocale) })
    expect(fallback.messages).toEqual(explicit.messages)
  })

  it('loads a catalogue containing every top-level namespace', async () => {
    const result = await factoryTs({ requestLocale: Promise.resolve('en') })
    for (const ns of ['common', 'nav', 'home', 'footer', 'errors']) {
      expect(result.messages).toHaveProperty(ns)
    }
  })
})
