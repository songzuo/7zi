/**
 * T843 — src/lib/utils/breakpoints.ts
 *
 * Source read surface (verified by reading the full source):
 *  - BREAKPOINTS constant (sm/md/lg/xl/2xl), `as const`
 *  - isBelowBreakpoint(): typeof window check + window.innerWidth < BREAKPOINTS[bp]
 *  - isAtLeastBreakpoint(): typeof window check + window.innerWidth >= BREAKPOINTS[bp]
 *  - getCurrentBreakpoint(): typeof window check (SSR -> 'md'), then cascaded >= checks
 *    2xl -> xl -> lg -> md, else 'sm' (widths below md, even 0, return 'sm' — quirk locked)
 * No matchMedia / innerHeight / addEventListener usage in source, so the only
 * stub point is window.innerWidth (+ stubbing global window to undefined for SSR paths).
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  BREAKPOINTS,
  isBelowBreakpoint,
  isAtLeastBreakpoint,
  getCurrentBreakpoint,
  type BreakpointKey,
} from '../breakpoints'

const KEYS: BreakpointKey[] = ['sm', 'md', 'lg', 'xl', '2xl']

function setWidth(w: number) {
  Object.defineProperty(window, 'innerWidth', {
    value: w,
    configurable: true,
    writable: true,
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  // restore a sane jsdom innerWidth (1024 is jsdom default)
  setWidth(1024)
})

describe('T843 BREAKPOINTS constant', () => {
  it('has exact Tailwind-aligned values', () => {
    expect(BREAKPOINTS).toEqual({ sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536 })
  })

  it('has exactly 5 keys', () => {
    expect(Object.keys(BREAKPOINTS)).toHaveLength(5)
  })

  it('keys are sm, md, lg, xl, 2xl in declaration order', () => {
    expect(Object.keys(BREAKPOINTS)).toEqual(['sm', 'md', 'lg', 'xl', '2xl'])
  })

  it.each(KEYS)('BREAKPOINTS.%s matches expected px', (k) => {
    const expected: Record<BreakpointKey, number> = {
      sm: 640, md: 768, lg: 1024, xl: 1280, '2xl': 1536,
    }
    expect(BREAKPOINTS[k]).toBe(expected[k])
  })

  it('values are strictly increasing', () => {
    const vals = KEYS.map((k) => BREAKPOINTS[k])
    for (let i = 1; i < vals.length; i++) expect(vals[i]).toBeGreaterThan(vals[i - 1])
  })

  it('all values are positive integers', () => {
    for (const v of Object.values(BREAKPOINTS)) {
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThan(0)
    }
  })
})

describe('T843 isBelowBreakpoint / isAtLeastBreakpoint boundaries', () => {
  it.each(KEYS)('width = bp-1: %s is below=true, atLeast=false', (k) => {
    setWidth(BREAKPOINTS[k] - 1)
    expect(isBelowBreakpoint(k)).toBe(true)
    expect(isAtLeastBreakpoint(k)).toBe(false)
  })

  it.each(KEYS)('width = bp exactly: %s is below=false, atLeast=true (>= semantics)', (k) => {
    setWidth(BREAKPOINTS[k])
    expect(isBelowBreakpoint(k)).toBe(false)
    expect(isAtLeastBreakpoint(k)).toBe(true)
  })

  it.each(KEYS)('width = bp+1: %s is below=false, atLeast=true', (k) => {
    setWidth(BREAKPOINTS[k] + 1)
    expect(isBelowBreakpoint(k)).toBe(false)
    expect(isAtLeastBreakpoint(k)).toBe(true)
  })

  it.each([0, 1, 320, 639])('tiny width %i: below sm/md true, atLeast sm/md false', (w) => {
    setWidth(w)
    expect(isBelowBreakpoint('sm')).toBe(true)
    expect(isBelowBreakpoint('md')).toBe(true)
    expect(isAtLeastBreakpoint('sm')).toBe(false)
    expect(isAtLeastBreakpoint('md')).toBe(false)
  })

  it.each([1536, 1920, 3840, 100000])('huge width %i: below 2xl false, atLeast 2xl true', (w) => {
    setWidth(w)
    expect(isBelowBreakpoint('2xl')).toBe(false)
    expect(isAtLeastBreakpoint('2xl')).toBe(true)
    expect(isAtLeastBreakpoint('sm')).toBe(true)
  })

  it.each(KEYS)('complementarity at exact bp-%s: exactly one of below/atLeast is true', (k) => {
    setWidth(BREAKPOINTS[k])
    expect(isBelowBreakpoint(k) !== isAtLeastBreakpoint(k)).toBe(true)
    setWidth(BREAKPOINTS[k] - 1)
    expect(isBelowBreakpoint(k) !== isAtLeastBreakpoint(k)).toBe(true)
  })

  it('fractional width 767.9 is below md, 768.0 is atLeast md', () => {
    setWidth(767.9)
    expect(isBelowBreakpoint('md')).toBe(true)
    expect(isAtLeastBreakpoint('md')).toBe(false)
    setWidth(768.0)
    expect(isBelowBreakpoint('md')).toBe(false)
    expect(isAtLeastBreakpoint('md')).toBe(true)
  })

  it('reads innerWidth live on each call (no caching)', () => {
    setWidth(500)
    expect(isBelowBreakpoint('md')).toBe(true)
    setWidth(900)
    expect(isBelowBreakpoint('md')).toBe(false)
    setWidth(500)
    expect(getCurrentBreakpoint()).toBe('sm')
    setWidth(900)
    expect(getCurrentBreakpoint()).toBe('md')
  })
})

describe('T843 getCurrentBreakpoint cascade', () => {
  const cases: Array<[number, BreakpointKey]> = [
    [0, 'sm'], [1, 'sm'], [320, 'sm'], [639, 'sm'], [640, 'sm'], [767, 'sm'],
    [768, 'md'], [1023, 'md'],
    [1024, 'lg'], [1279, 'lg'],
    [1280, 'xl'], [1535, 'xl'],
    [1536, '2xl'], [1920, '2xl'], [3840, '2xl'], [99999, '2xl'],
  ]
  it.each(cases)('width %i -> %s', (w, expected) => {
    setWidth(w)
    expect(getCurrentBreakpoint()).toBe(expected)
  })

  it('quirk: widths below 640/sm also return sm (no xs tier exists)', () => {
    setWidth(0)
    expect(getCurrentBreakpoint()).toBe('sm')
    setWidth(200)
    expect(getCurrentBreakpoint()).toBe('sm')
  })

  it('consistency: getCurrentBreakpoint==k implies atLeast(k) true (except sm fallback below 640)', () => {
    for (const w of [768, 1024, 1280, 1536, 2560]) {
      setWidth(w)
      const cur = getCurrentBreakpoint()
      expect(isAtLeastBreakpoint(cur)).toBe(true)
      if (cur !== 'sm') expect(isBelowBreakpoint(cur)).toBe(false)
    }
  })
})

describe('T843 SSR (window undefined) quirks', () => {
  it('isBelowBreakpoint returns false for every key when window undefined', () => {
    vi.stubGlobal('window', undefined)
    for (const k of KEYS) expect(isBelowBreakpoint(k)).toBe(false)
  })

  it('isAtLeastBreakpoint returns false for every key when window undefined', () => {
    vi.stubGlobal('window', undefined)
    for (const k of KEYS) expect(isAtLeastBreakpoint(k)).toBe(false)
  })

  it('SSR quirk: both predicates false simultaneously (not complementary)', () => {
    vi.stubGlobal('window', undefined)
    expect(isBelowBreakpoint('md')).toBe(false)
    expect(isAtLeastBreakpoint('md')).toBe(false)
  })

  it("getCurrentBreakpoint SSR fallback is 'md'", () => {
    vi.stubGlobal('window', undefined)
    expect(getCurrentBreakpoint()).toBe('md')
  })
})

describe('T843 unknown-key runtime behaviour (TS keys bypassed)', () => {
  it('isBelowBreakpoint(unknown) is false (comparison vs undefined)', () => {
    setWidth(500)
    expect(isBelowBreakpoint('xx' as BreakpointKey)).toBe(false)
  })

  it('isAtLeastBreakpoint(unknown) is false (comparison vs undefined)', () => {
    setWidth(5000)
    expect(isAtLeastBreakpoint('xx' as BreakpointKey)).toBe(false)
  })
})
