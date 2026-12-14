/**
 * @fileoverview Behaviour tests for environment detection utilities (src/lib/utils/env.ts)
 *
 * Existing env.test.ts only asserts `typeof result === 'boolean'`. These tests pin the
 * actual branches: matchMedia wiring for the three `prefers*` helpers, UA-based
 * device classification, touch detection, and viewport fallback.
 *
 * Run: npx vitest run src/lib/utils/__tests__/env-behavior.test.ts
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  isClient,
  isServer,
  isBrowser,
  prefersReducedMotion,
  prefersDarkMode,
  prefersLightMode,
  isTouchDevice,
  getDeviceType,
  getViewportSize,
} from '../env'

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const ANDROID_TABLET_UA =
  'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
const ANDROID_PHONE_UA =
  'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36'

/** Stub window.matchMedia so `matches` is true only for the given queries. */
function mockMatchMedia(matching: string[] = []) {
  const fn = vi.fn((query: string) => ({
    matches: matching.includes(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(() => false),
  }))
  Object.defineProperty(window, 'matchMedia', { value: fn, configurable: true, writable: true })
  return fn
}

function setUA(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

function setTouch(maxTouchPoints: number, ontouchstart: boolean) {
  Object.defineProperty(window.navigator, 'maxTouchPoints', {
    value: maxTouchPoints,
    configurable: true,
  })
  if (ontouchstart) {
    Object.defineProperty(window, 'ontouchstart', { value: null, configurable: true })
  } else {
    // 删除 stub 出来的 touch 标记（window 上该属性本就可选，无需 @ts-expect-error）
    delete (window as unknown as Record<string, unknown>).ontouchstart
  }
}

describe('env behaviour (jsdom)', () => {
  beforeEach(() => {
    mockMatchMedia([])
    setUA(DESKTOP_UA)
    setTouch(0, false)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('environment flags', () => {
    it('isClient/isServer/isBrowser are true under jsdom', () => {
      expect(isClient()).toBe(true)
      expect(isServer()).toBe(false)
      expect(isBrowser()).toBe(true)
    })
  })

  describe('prefers* media queries', () => {
    it('prefersDarkMode queries exactly the dark colour-scheme and reflects matches', () => {
      const mm = mockMatchMedia(['(prefers-color-scheme: dark)'])
      expect(prefersDarkMode()).toBe(true)
      expect(mm).toHaveBeenCalledWith('(prefers-color-scheme: dark)')
      expect(prefersLightMode()).toBe(false)
    })

    it('prefersLightMode is true only when the light query matches', () => {
      mockMatchMedia(['(prefers-color-scheme: light)'])
      expect(prefersLightMode()).toBe(true)
      expect(prefersDarkMode()).toBe(false)
    })

    it('prefersReducedMotion queries the reduce query', () => {
      const mm = mockMatchMedia(['(prefers-reduced-motion: reduce)'])
      expect(prefersReducedMotion()).toBe(true)
      expect(mm).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
    })

    it('all prefers* are false when nothing matches', () => {
      mockMatchMedia([])
      expect(prefersDarkMode()).toBe(false)
      expect(prefersLightMode()).toBe(false)
      expect(prefersReducedMotion()).toBe(false)
    })
  })

  describe('isTouchDevice', () => {
    it('false for a non-touch desktop (maxTouchPoints=0, no ontouchstart)', () => {
      setTouch(0, false)
      expect(isTouchDevice()).toBe(false)
    })

    it('true when maxTouchPoints > 0 even without ontouchstart', () => {
      setTouch(5, false)
      expect(isTouchDevice()).toBe(true)
    })

    it('true when ontouchstart exists even if maxTouchPoints is 0', () => {
      setTouch(0, true)
      expect(isTouchDevice()).toBe(true)
    })
  })

  describe('getDeviceType', () => {
    it('desktop UA -> desktop', () => {
      setUA(DESKTOP_UA)
      expect(getDeviceType()).toBe('desktop')
    })

    it('iPhone UA -> mobile', () => {
      setUA(IPHONE_UA)
      expect(getDeviceType()).toBe('mobile')
    })

    it('Android phone UA (contains Mobile) -> mobile', () => {
      setUA(ANDROID_PHONE_UA)
      expect(getDeviceType()).toBe('mobile')
    })

    it('Android without Mobile token -> tablet', () => {
      setUA(ANDROID_TABLET_UA)
      expect(getDeviceType()).toBe('tablet')
    })

    it('explicit Tablet token -> tablet', () => {
      setUA('Mozilla/5.0 (Linux; Tablet; rv:100) Gecko/100 Firefox/100')
      expect(getDeviceType()).toBe('tablet')
    })
  })

  describe('getViewportSize', () => {
    it('returns window.innerWidth/innerHeight when set', () => {
      Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true })
      expect(getViewportSize()).toEqual({ width: 1440, height: 900 })
    })

    it('falls back to documentElement client size when inner size is 0', () => {
      Object.defineProperty(window, 'innerWidth', { value: 0, configurable: true })
      Object.defineProperty(window, 'innerHeight', { value: 0, configurable: true })
      Object.defineProperty(document.documentElement, 'clientWidth', {
        value: 800,
        configurable: true,
      })
      Object.defineProperty(document.documentElement, 'clientHeight', {
        value: 600,
        configurable: true,
      })
      expect(getViewportSize()).toEqual({ width: 800, height: 600 })
    })
  })
})
