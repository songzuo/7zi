// @ts-nocheck
/**
 * T836 — tests for src/lib/lcp-optimization.ts
 * jsdom runs document ops REAL. Stubs only:
 *  - requestIdleCallback (controllable queue; incl. missing-API fallback)
 *  - PerformanceObserver (fake class capturing callback/options)
 *  - performance.mark/measure (spied/stubbed counters; jsdom support varies)
 * load-event / link.onload triggers invoked manually. NO real sleeps.
 *
 * Quirks locked + noted:
 *  - preconnectToCDNs / optimizeFontDisplay / initLCPOptimizations have NO dedup:
 *    repeat calls duplicate links/styles/listeners.
 *  - preloadLCPImage/preloadCriticalFonts dedup via querySelector(`[href][rel][as]`),
 *    BUT jsdom HTMLLinkElement.as is a non-reflecting expando (getAttribute('as')===null),
 *    so in jsdom the dedup selector never matches source-created links -> duplicates.
 *    In real browsers `as` reflects to the attribute and dedup works. Locked both ways.
 *  - generateSrcSet preserves given order + duplicate widths verbatim; [] -> ''.
 *  - generateSizes: entry literally keyed 'default' emits bare size in place.
 *  - loadCSSAsync only flips rel preload->stylesheet in onload handler.
 *  - markLCPElement ignores its element arg entirely; measures LAST entry only.
 *  - loadJSWhenIdle fallback delay is exactly 2000ms via setTimeout.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  preloadLCPImage, preloadCriticalFonts, preconnectToCDNs, optimizeLCPImage,
  generateSrcSet, generateSizes, optimizeFontDisplay, preloadAndUseCriticalFont,
  inlineCriticalCSS, loadCSSAsync, deferNonCriticalJS, loadJSWhenIdle,
  markLCPElement, initLCPOptimizations,
} from '../lcp-optimization'

const HERO = 'https://example.com/hero.jpg'
const FONT1 = 'https://example.com/fonts/a.woff2'
const FONT2 = 'https://example.com/fonts/b.woff2'

// ---- controllable stubs ----
let ricQueue: Array<{ id: number; cb: any }>
let ricNext: number
class FakePO {
  cb: any; observe = vi.fn(); disconnect = vi.fn()
  static instances: FakePO[] = []
  constructor(cb: any) { this.cb = cb; FakePO.instances.push(this) }
  emit(entries: any[]) { this.cb({ getEntries: () => entries }) }
}
const origRIC = (window as any).requestIdleCallback
const origPO = (window as any).PerformanceObserver
const origMark = performance.mark?.bind(performance)
const origMeasure = performance.measure?.bind(performance)

function installRIC() {
  const fake = (cb: any) => { const id = ++ricNext; ricQueue.push({ id, cb }); return id }
  ;(window as any).requestIdleCallback = fake
  ;(globalThis as any).requestIdleCallback = fake
}
function removeRIC() {
  // Assign undefined (delete on jsdom window proxy is unreliable); typeof === 'undefined' then holds.
  ;(window as any).requestIdleCallback = undefined
  ;(globalThis as any).requestIdleCallback = undefined
}
function links(rel?: string) {
  const all = Array.from(document.head.querySelectorAll('link'))
  return rel ? all.filter(l => l.getAttribute('rel') === rel) : all
}
function styles() { return Array.from(document.head.querySelectorAll('style')) }
function scripts() { return Array.from(document.body.querySelectorAll('script')) }

beforeEach(() => {
  document.head.innerHTML = ''; document.body.innerHTML = ''
  ricQueue = []; ricNext = 0; FakePO.instances = []
  installRIC()
  ;(window as any).PerformanceObserver = FakePO
  ;(globalThis as any).PerformanceObserver = FakePO
  ;(performance as any).mark = vi.fn()
  ;(performance as any).measure = vi.fn()
})
afterEach(() => {
  vi.useRealTimers()
  document.head.innerHTML = ''; document.body.innerHTML = ''
  if (origRIC) { (window as any).requestIdleCallback = origRIC; (globalThis as any).requestIdleCallback = origRIC }
  else removeRIC()
  if (origPO) { (window as any).PerformanceObserver = origPO; (globalThis as any).PerformanceObserver = origPO }
  else { delete (window as any).PerformanceObserver; delete (globalThis as any).PerformanceObserver }
  if (origMark) (performance as any).mark = origMark
  if (origMeasure) (performance as any).measure = origMeasure
  vi.restoreAllMocks()
})

// ---- preloadLCPImage ----
describe('preloadLCPImage', () => {
  it('creates preload/image link with fetchpriority=high', () => {
    preloadLCPImage(HERO)
    const l = links()[0] as any
    expect(l.getAttribute('rel')).toBe('preload')
    expect(l.as).toBe('image'); expect(l.getAttribute('as')).toBeNull()
    expect(l.getAttribute('href')).toBe(HERO)
    expect(l.getAttribute('fetchpriority')).toBe('high')
  })
  it('QUIRK jsdom: repeat calls duplicate (as never reflects -> dedup selector misses)', () => {
    preloadLCPImage(HERO); preloadLCPImage(HERO); preloadLCPImage(HERO)
    expect(links()).toHaveLength(3)
  })
  it('dedup branch fires when matching link pre-exists (real-browser shape)', () => {
    const pre = document.createElement('link')
    pre.setAttribute('rel', 'preload'); pre.setAttribute('as', 'image'); pre.setAttribute('href', HERO)
    document.head.appendChild(pre)
    preloadLCPImage(HERO)
    expect(links()).toHaveLength(1)
  })
  it('adds a second link for a different src', () => {
    preloadLCPImage(HERO); preloadLCPImage('https://example.com/other.jpg')
    expect(links()).toHaveLength(2)
  })
})

// ---- preloadCriticalFonts ----
describe('preloadCriticalFonts', () => {
  it('preloads multiple fonts with font attrs', () => {
    preloadCriticalFonts([FONT1, FONT2])
    expect(links()).toHaveLength(2)
    const l = links()[0] as any
    expect(l.getAttribute('rel')).toBe('preload')
    expect(l.as).toBe('font'); expect(l.getAttribute('as')).toBeNull()
    expect(l.getAttribute('href')).toBe(FONT1)
    expect(l.getAttribute('type')).toBe('font/woff2')
    expect(l.crossOrigin).toBe('anonymous')
    expect(links()[1].getAttribute('href')).toBe(FONT2)
  })
  it('QUIRK jsdom: repeat calls duplicate (non-reflecting as defeats dedup selector)', () => {
    preloadCriticalFonts([FONT1, FONT2]); preloadCriticalFonts([FONT1, FONT2])
    expect(links()).toHaveLength(4)
  })
  it('dedup branch fires for pre-seeded attribute-shaped font links; new url still added', () => {
    const pre = document.createElement('link')
    pre.setAttribute('rel', 'preload'); pre.setAttribute('as', 'font'); pre.setAttribute('href', FONT1)
    document.head.appendChild(pre)
    preloadCriticalFonts([FONT1, FONT2])
    expect(links()).toHaveLength(2)
    expect(links()[1].getAttribute('href')).toBe(FONT2)
  })
  it('empty array adds nothing', () => {
    preloadCriticalFonts([]); expect(links()).toHaveLength(0)
  })
})

// ---- preconnectToCDNs ----
describe('preconnectToCDNs', () => {
  const DOMAINS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com',
    'https://images.unsplash.com', 'https://cdn.jsdelivr.net']
  it('emits dns-prefetch + preconnect (anonymous) per domain, 8 total', () => {
    preconnectToCDNs()
    expect(links()).toHaveLength(8)
    for (const d of DOMAINS) {
      expect(document.head.querySelector(`link[rel="dns-prefetch"][href="${d}"]`)).not.toBeNull()
      const pc = document.head.querySelector(`link[rel="preconnect"][href="${d}"]`) as any
      expect(pc).not.toBeNull(); expect(pc.crossOrigin).toBe('anonymous')
    }
    // interleaving: dns then connect per domain
    expect(links().map(l => l.getAttribute('rel'))).toEqual(
      DOMAINS.flatMap(() => ['dns-prefetch', 'preconnect']))
  })
  it('QUIRK: no dedup — repeat call doubles to 16', () => {
    preconnectToCDNs(); preconnectToCDNs()
    expect(links()).toHaveLength(16)
  })
})

// ---- optimizeLCPImage ----
describe('optimizeLCPImage', () => {
  it('priority -> eager + fetchpriority high', () => {
    expect(optimizeLCPImage({ priority: true })).toEqual({ loading: 'eager', fetchpriority: 'high' })
  })
  it('non-priority -> lazy, NO fetchpriority key', () => {
    const r = optimizeLCPImage({})
    expect(r.loading).toBe('lazy'); expect('fetchpriority' in r).toBe(false)
    expect(optimizeLCPImage({ priority: false }).loading).toBe('lazy')
  })
  it('explicit loading overrides priority-derived default', () => {
    expect(optimizeLCPImage({ priority: true, loading: 'lazy' }).loading).toBe('lazy')
    expect(optimizeLCPImage({ loading: 'auto' }).loading).toBe('auto')
  })
  it('includes width/height only when !== undefined (0 kept)', () => {
    expect(optimizeLCPImage({ width: 1920, height: 1080 })).toMatchObject({ width: 1920, height: 1080 })
    const r = optimizeLCPImage({ width: 0 })
    expect(r.width).toBe(0); expect('height' in r).toBe(false)
  })
})

// ---- generateSrcSet / generateSizes ----
describe('generateSrcSet', () => {
  it('default widths', () => {
    expect(generateSrcSet('https://x/img.jpg')).toBe(
      [640, 750, 828, 1080, 1200, 1920, 2048, 3840].map(w => `https://x/img.jpg?w=${w} ${w}w`).join(', '))
  })
  it('preserves given order (no sorting)', () => {
    expect(generateSrcSet('/i.jpg', [1920, 640])).toBe('/i.jpg?w=1920 1920w, /i.jpg?w=640 640w')
  })
  it('empty widths -> empty string', () => { expect(generateSrcSet('/i.jpg', [])).toBe('') })
  it('QUIRK: duplicate widths preserved verbatim', () => {
    expect(generateSrcSet('/i.jpg', [640, 640])).toBe('/i.jpg?w=640 640w, /i.jpg?w=640 640w')
  })
})
describe('generateSizes', () => {
  it('default breakpoints', () => {
    expect(generateSizes()).toBe('(max-width: 640px) 100vw, (max-width: 1024px) 90vw, 1200px')
  })
  it('custom: default key emits bare size in its position', () => {
    expect(generateSizes({ default: '50vw', '(min-width: 900px)': '33vw' })).toBe('50vw, (min-width: 900px) 33vw')
  })
  it('empty record -> empty string', () => { expect(generateSizes({})).toBe('') })
  it('no default key -> all entries prefixed', () => {
    expect(generateSizes({ '(max-width: 600px)': '100vw' })).toBe('(max-width: 600px) 100vw')
  })
})

// ---- font-display / critical font / inline CSS ----
describe('optimizeFontDisplay', () => {
  it('injects style with Geist Sans+Mono font-display optional', () => {
    optimizeFontDisplay()
    expect(styles()).toHaveLength(1)
    const t = styles()[0].textContent
    expect(t).toContain("@font-face"); expect(t).toContain("font-family: 'Geist Sans'")
    expect(t).toContain("font-family: 'Geist Mono'"); expect(t).toContain('font-display: optional')
  })
  it('QUIRK: no dedup — repeat adds another style', () => {
    optimizeFontDisplay(); optimizeFontDisplay()
    expect(styles()).toHaveLength(2)
  })
})
describe('preloadAndUseCriticalFont', () => {
  it('preloads font (font/woff2, anonymous) + style swap with family/url/weight', () => {
    preloadAndUseCriticalFont('https://example.com/f.woff2', 'MyFont')
    const l = links()[0] as any
    expect(l.as).toBe('font'); expect(l.getAttribute('href')).toBe('https://example.com/f.woff2')
    expect(l.getAttribute('type')).toBe('font/woff2'); expect(l.crossOrigin).toBe('anonymous')
    const t = styles()[0].textContent
    expect(t).toContain("font-family: 'MyFont'")
    expect(t).toContain("src: url('https://example.com/f.woff2') format('woff2')")
    expect(t).toContain('font-display: swap'); expect(t).toContain('font-weight: 400')
  })
})
describe('inlineCriticalCSS', () => {
  it('injects exact css text into a head style', () => {
    inlineCriticalCSS('.hero{color:red}')
    expect(styles()).toHaveLength(1); expect(styles()[0].textContent).toBe('.hero{color:red}')
  })
})

// ---- loadCSSAsync ----
describe('loadCSSAsync', () => {
  it('creates preload/style link with href', () => {
    loadCSSAsync('https://example.com/non-critical.css')
    const l = links()[0] as any
    expect(l.getAttribute('rel')).toBe('preload'); expect(l.as).toBe('style')
    expect(l.getAttribute('href')).toBe('https://example.com/non-critical.css')
  })
  it('onload flips rel to stylesheet (media-switch timing)', () => {
    loadCSSAsync('https://example.com/a.css')
    const l = links()[0] as any
    expect(l.rel).toBe('preload')
    l.onload(); // manual load trigger, no sleep
    expect(l.rel).toBe('stylesheet')
  })
})

// ---- JS loading ----
describe('deferNonCriticalJS', () => {
  it('appends script to body with src + defer', () => {
    deferNonCriticalJS('https://example.com/lazy.js')
    expect(scripts()).toHaveLength(1)
    expect(scripts()[0].getAttribute('src')).toBe('https://example.com/lazy.js')
    expect((scripts()[0] as any).defer).toBe(true)
  })
})
describe('loadJSWhenIdle', () => {
  it('schedules via requestIdleCallback; script (async) only after cb fires', () => {
    loadJSWhenIdle('https://example.com/idle.js')
    expect(scripts()).toHaveLength(0); expect(ricQueue).toHaveLength(1)
    ricQueue[0].cb({ didTimeout: false, timeRemaining: () => 50 })
    expect(scripts()).toHaveLength(1)
    expect(scripts()[0].getAttribute('src')).toBe('https://example.com/idle.js')
    expect((scripts()[0] as any).async).toBe(true)
  })
  it('missing requestIdleCallback -> setTimeout fallback at exactly 2000ms', () => {
    vi.useFakeTimers()
    removeRIC()
    document.body.innerHTML = ''
    try {
      loadJSWhenIdle('https://example.com/fallback.js')
      expect(scripts()).toHaveLength(0)
      vi.advanceTimersByTime(1999); expect(scripts()).toHaveLength(0)
      vi.advanceTimersByTime(1)
      expect(scripts()).toHaveLength(1)
      expect(scripts()[0].getAttribute('src')).toBe('https://example.com/fallback.js')
      expect((scripts()[0] as any).async).toBe(true)
    } finally { vi.useRealTimers() }
  })
  it('each call queues its own idle callback', () => {
    loadJSWhenIdle('https://example.com/1.js'); loadJSWhenIdle('https://example.com/2.js')
    expect(ricQueue).toHaveLength(2)
    ricQueue.forEach(q => q.cb({}))
    expect(scripts()).toHaveLength(2)
  })
})

// ---- markLCPElement ----
describe('markLCPElement', () => {
  it('marks lcp-element-load and observes largest-contentful-paint buffered', () => {
    markLCPElement(document.createElement('div'))
    expect((performance as any).mark).toHaveBeenCalledWith('lcp-element-load')
    expect(FakePO.instances).toHaveLength(1)
    expect(FakePO.instances[0].observe).toHaveBeenCalledWith({ type: 'largest-contentful-paint', buffered: true })
  })
  it('observer callback measures from LAST entry startTime (stringified)', () => {
    markLCPElement(document.createElement('div'))
    FakePO.instances[0].emit([{ startTime: 10 }, { startTime: 42 }])
    expect((performance as any).measure).toHaveBeenCalledWith('lcp-element-to-paint', '42')
  })
  it('empty entries -> no measure, no throw', () => {
    markLCPElement(document.createElement('div'))
    expect(() => FakePO.instances[0].emit([])).not.toThrow()
    expect((performance as any).measure).not.toHaveBeenCalled()
  })
  it('QUIRK: element arg ignored — null-ish usage still marks (no DOM mutation)', () => {
    const el = document.createElement('img'); document.body.appendChild(el)
    markLCPElement(el as any)
    expect(el.getAttributeNames()).toHaveLength(0)
    expect((performance as any).mark).toHaveBeenCalledWith('lcp-element-load')
  })
  it('no PerformanceObserver in window -> still marks, no throw', () => {
    delete (window as any).PerformanceObserver; delete (globalThis as any).PerformanceObserver
    expect(() => markLCPElement(document.createElement('div'))).not.toThrow()
    expect((performance as any).mark).toHaveBeenCalledWith('lcp-element-load')
  })
})

// ---- initLCPOptimizations ----
describe('initLCPOptimizations', () => {
  it('composition: 8 preconnect links + font-display style + init mark', () => {
    initLCPOptimizations()
    expect(links()).toHaveLength(8)
    expect(styles()).toHaveLength(1)
    expect(styles()[0].textContent).toContain('font-display: optional')
    expect((performance as any).mark).toHaveBeenCalledWith('lcp-optimizations-init')
  })
  it('window load event -> complete mark + duration measure between marks', () => {
    initLCPOptimizations()
    window.dispatchEvent(new Event('load'))
    expect((performance as any).mark).toHaveBeenCalledWith('lcp-optimizations-complete')
    expect((performance as any).measure).toHaveBeenCalledWith(
      'lcp-optimizations-duration', 'lcp-optimizations-init', 'lcp-optimizations-complete')
  })
  it('QUIRK: repeat call duplicates links/style and registers another load listener', () => {
    initLCPOptimizations(); initLCPOptimizations()
    expect(links()).toHaveLength(16); expect(styles()).toHaveLength(2)
    ;(performance as any).mark.mockClear(); (performance as any).measure.mockClear()
    window.dispatchEvent(new Event('load'))
    // both accumulated listeners (this + previous tests') may fire; at least this call's pair fires
    expect((performance as any).mark).toHaveBeenCalledWith('lcp-optimizations-complete')
    expect((performance as any).measure).toHaveBeenCalledWith(
      'lcp-optimizations-duration', 'lcp-optimizations-init', 'lcp-optimizations-complete')
  })
})
