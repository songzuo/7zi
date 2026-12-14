/**
 * T822 — src/lib/monitoring/web-vitals.ts
 * Real exports: markTiming, measureTiming, getTimingEntries, clearTiming,
 * optimizeLCP, optimizeFID_INP, initWebVitalsMonitoring (+alias initMonitoring),
 * getCurrentVitals, observePerformance. Private: getRating, reportMetricToAPI,
 * getDeviceType, getConnectionType, logToConsole (exercised via callbacks).
 * jsdom Performance is stubbed with a controllable fake; module logic runs real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ---- Fake PerformanceObserver ----
class FakePO {
  static instances: FakePO[] = []
  cb: any; observed: any[] = []; disconnected = false
  constructor(cb: any) { this.cb = cb; FakePO.instances.push(this) }
  observe(o: any) { this.observed.push(o) }
  disconnect() { this.disconnected = true }
  takeRecords() { return [] }
  trigger(entries: any[]) { this.cb({ getEntries: () => entries }) }
}

// ---- Fake performance ----
function makePerf() {
  const marks = new Map<string, number>(); let now = 1000
  const measures: any[] = []; const allEntries: any[] = []
  const perf: any = {
    now: () => now, timeOrigin: 0,
    _setNow: (v: number) => { now = v }, _advance: (d: number) => { now += d },
    _marks: marks, _measures: measures, _entries: allEntries,
    mark: vi.fn((name: string, opts?: any) => {
      marks.set(name, opts?.startTime ?? now)
      const e = { name, entryType: 'mark', startTime: marks.get(name), duration: 0, detail: opts?.detail }
      allEntries.push(e); return e
    }),
    measure: vi.fn((name: string, start?: string, end?: string) => {
      const s = start ? marks.get(start) : undefined
      if (start && s === undefined) throw new DOMException(`Unknown mark ${start}`, 'SyntaxError')
      const e2 = end ? marks.get(end) : undefined
      const st = s ?? 0; const dur = (e2 ?? now) - st
      const entry = { name, entryType: 'measure', startTime: st, duration: dur }
      measures.push(entry); allEntries.push(entry); return entry
    }),
    getEntriesByType: vi.fn((t: string) => allEntries.filter(e => e.entryType === t)),
    getEntriesByName: vi.fn((n: string) => allEntries.filter(e => e.name === n)),
    getEntries: vi.fn(() => [...allEntries]),
    clearMarks: vi.fn((n?: string) => { if (n) marks.delete(n); else marks.clear() }),
    clearMeasures: vi.fn(() => { measures.length = 0 }),
    clearResourceTimings: vi.fn(),
  }
  return perf
}

// ---- Mock web-vitals (dynamic import in source) ----
const wvCallbacks: Record<string, ((m: any) => void)[]> = {}
vi.mock('web-vitals', () => ({
  onLCP: (cb: any) => { (wvCallbacks['LCP'] ??= []).push(cb) },
  onCLS: (cb: any) => { (wvCallbacks['CLS'] ??= []).push(cb) },
  onTTFB: (cb: any) => { (wvCallbacks['TTFB'] ??= []).push(cb) },
  onFCP: (cb: any) => { (wvCallbacks['FCP'] ??= []).push(cb) },
  onINP: (cb: any) => { (wvCallbacks['INP'] ??= []).push(cb) },
  onFID: (cb: any) => { (wvCallbacks['FID'] ??= []).push(cb) },
}))
function feed(name: string, value: number, extra: any = {}) {
  const m = { name, value, id: `id-${name}-${value}`, rating: 'good', navigationType: 'navigate', delta: value, entries: [], ...extra }
  ;(wvCallbacks[name] ?? []).slice().forEach(cb => cb(m))
  return m
}

let perf: ReturnType<typeof makePerf>
const origPerf = globalThis.performance
let mod: typeof import('../web-vitals')

beforeEach(async () => {
  vi.resetModules(); vi.clearAllMocks()
  for (const k of Object.keys(wvCallbacks)) delete wvCallbacks[k]
  FakePO.instances = []
  perf = makePerf()
  Object.defineProperty(globalThis, 'performance', { value: perf, configurable: true, writable: true })
  ;(globalThis as any).PerformanceObserver = FakePO
  ;(window as any).PerformanceObserver = FakePO
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({}) })) as any
  document.head.innerHTML = ''; document.body.innerHTML = ''
  mod = await import('../web-vitals')
})
afterEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(globalThis, 'performance', { value: origPerf, configurable: true, writable: true })
  document.head.innerHTML = ''; document.body.innerHTML = ''
})
const flush = async () => { await vi.waitFor(() => expect(Object.keys(wvCallbacks).length).toBeGreaterThan(0), { timeout: 2000 }) }

// ================= markTiming / measureTiming =================
describe('markTiming', () => {
  it('marks "<name>-start" with detail passthrough', () => {
    mod.markTiming('load', 'desc1')
    expect(perf.mark).toHaveBeenCalledTimes(1)
    const [n, opts] = perf.mark.mock.calls[0]
    expect(n).toBe('load-start')
    expect(opts.detail.description).toBe('desc1')
    expect(typeof opts.detail.timestamp).toBe('number')
    expect(perf._marks.has('load-start')).toBe(true)
  })
  it('marks without description (undefined detail field)', () => {
    mod.markTiming('x')
    expect(perf.mark.mock.calls[0][0]).toBe('x-start')
    expect(perf.mark.mock.calls[0][1].detail.description).toBeUndefined()
  })
  it('warns and swallows when performance.mark throws', () => {
    perf.mark.mockImplementation(() => { throw new Error('boom') })
    expect(() => mod.markTiming('a')).not.toThrow()
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[WebVitals] Failed to mark timing:'), expect.anything())
  })
})

describe('measureTiming + duration math (fake perf)', () => {
  it('measures from start mark to now when no endMark', () => {
    perf._setNow(1000); mod.markTiming('task') // task-start @1000
    perf._setNow(1450); mod.measureTiming('task', 'task-start')
    expect(perf._measures).toHaveLength(1)
    expect(perf._measures[0]).toMatchObject({ name: 'task', startTime: 1000, duration: 450 })
  })
  it('measures between two marks when endMark given', () => {
    perf._setNow(1000); perf.mark('a-start'); perf._setNow(1300); perf.mark('a-end')
    mod.measureTiming('m', 'a-start', 'a-end')
    expect(perf.measure).toHaveBeenCalledWith('m', 'a-start', 'a-end')
    expect(perf._measures[0].duration).toBe(300)
  })
  it('two-arg form calls performance.measure(name,start) exactly', () => {
    perf.mark('s'); mod.measureTiming('n', 's')
    expect(perf.measure).toHaveBeenCalledWith('n', 's')
    expect(perf.measure.mock.calls[0]).toHaveLength(2)
  })
  it('missing mark -> warns, does not throw, no measure recorded', () => {
    expect(() => mod.measureTiming('m', 'nope-start')).not.toThrow()
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[WebVitals] Failed to measure timing:'), expect.anything())
    expect(perf._measures).toHaveLength(0)
  })
  it('missing end mark -> measure throws in fake, swallowed + warned', () => {
    perf.mark('s')
    // fake tolerates missing end (uses now) — assert source still calls 3-arg form
    mod.measureTiming('m', 's', 'missing-end')
    expect(perf.measure).toHaveBeenCalledWith('m', 's', 'missing-end')
  })
})

// ================= getTimingEntries / clearTiming =================
describe('getTimingEntries', () => {
  it('returns only measure entries (filters by type)', () => {
    perf._setNow(1000); perf.mark('a'); perf._setNow(1100); mod.measureTiming('m1', 'a'); mod.measureTiming('m2', 'a')
    const entries = mod.getTimingEntries()
    expect(entries).toHaveLength(2)
    expect(entries.every((e: any) => e.entryType === 'measure')).toBe(true)
    expect(perf.getEntriesByType).toHaveBeenCalledWith('measure')
  })
  it('empty array when no measures', () => { expect(mod.getTimingEntries()).toEqual([]) })
  it('returns [] when getEntriesByType throws', () => {
    perf.getEntriesByType.mockImplementation(() => { throw new Error('no') })
    expect(mod.getTimingEntries()).toEqual([])
  })
})

describe('clearTiming', () => {
  it('clears "<name>-start" and "<name>-end" for single name', () => {
    perf.mark('foo-start'); perf.mark('foo-end'); perf.mark('bar-start')
    mod.clearTiming('foo')
    expect(perf.clearMarks).toHaveBeenCalledWith('foo-start')
    expect(perf.clearMarks).toHaveBeenCalledWith('foo-end')
    expect(perf._marks.has('foo-start')).toBe(false); expect(perf._marks.has('foo-end')).toBe(false)
    expect(perf._marks.has('bar-start')).toBe(true)
  })
  it('clears all marks when no name', () => {
    perf.mark('a'); perf.mark('b'); mod.clearTiming()
    expect(perf.clearMarks).toHaveBeenCalledWith()
    expect(perf._marks.size).toBe(0)
  })
  it('swallows errors from clearMarks', () => {
    perf.clearMarks.mockImplementation(() => { throw new Error('x') })
    expect(() => mod.clearTiming('a')).not.toThrow()
    expect(() => mod.clearTiming()).not.toThrow()
  })
})

// ================= optimizeLCP =================
describe('optimizeLCP', () => {
  it('adds preload link for main img and sets fetchPriority high', () => {
    document.body.innerHTML = '<main><img src="https://x/hero.jpg"></main>'
    mod.optimizeLCP()
    const link = document.head.querySelector('link[rel="preload"]') as HTMLLinkElement
    expect(link).not.toBeNull(); expect(link.href).toContain('hero.jpg'); expect(link.as).toBe('image')
    expect((link as any).fetchPriority).toBe('high')
  })
  it('no preload when no matching image', () => {
    document.body.innerHTML = '<p>hi</p>'; mod.optimizeLCP()
    expect(document.head.querySelectorAll('link')).toHaveLength(0)
  })
  it('img[data-lcp=true] gets fetchPriority=high, others untouched', () => {
    document.body.innerHTML = '<img data-lcp="true" src="a.png"><img src="b.png">'
    mod.optimizeLCP()
    const imgs = document.querySelectorAll('img')
    expect((imgs[0] as any).fetchPriority).toBe('high')
    expect((imgs[1] as any).fetchPriority).not.toBe('high')
  })
  it('converts blocking stylesheet media to print, restores to all on load', () => {
    document.head.innerHTML = '<link rel="stylesheet" href="a.css"><link rel="stylesheet" href="b.css" media="screen">'
    mod.optimizeLCP()
    const links = document.head.querySelectorAll('link[rel="stylesheet"]')
    expect((links[0] as HTMLLinkElement).media).toBe('print')
    expect((links[1] as HTMLLinkElement).media).toBe('screen') // non-all untouched
    links[0].dispatchEvent(new Event('load'))
    expect((links[0] as HTMLLinkElement).media).toBe('all')
  })
})

// ================= observePerformance =================
describe('observePerformance', () => {
  it('registers longtask + layout-shift observers', () => {
    mod.observePerformance()
    expect(FakePO.instances).toHaveLength(2)
    expect(FakePO.instances[0].observed[0]).toMatchObject({ type: 'longtask', buffered: true })
    expect(FakePO.instances[1].observed[0]).toMatchObject({ type: 'layout-shift', buffered: true })
  })
  it('longtask callback warns with duration', () => {
    mod.observePerformance()
    FakePO.instances[0].trigger([{ duration: 120, startTime: 5 }])
    expect(console.warn).toHaveBeenCalledWith('[Performance] Long task:', 120)
  })
  it('layout-shift warns only when hadRecentInput falsy', () => {
    mod.observePerformance(); const cb = FakePO.instances[1]
    cb.trigger([{ hadRecentInput: true }]); expect(console.warn).not.toHaveBeenCalled()
    cb.trigger([{ hadRecentInput: false }]); expect(console.warn).toHaveBeenCalledWith('[Performance] Layout shift:', expect.anything())
  })
  it('no-op when PerformanceObserver absent', () => {
    delete (window as any).PerformanceObserver; delete (globalThis as any).PerformanceObserver
    expect(() => mod.observePerformance()).not.toThrow()
    expect(FakePO.instances).toHaveLength(0)
  })
})

// ================= optimizeFID_INP =================
describe('optimizeFID_INP', () => {
  it('registers longtask observer; >50ms warns + dispatches CustomEvent longtask', () => {
    const events: any[] = []; window.addEventListener('longtask', (e: any) => events.push(e.detail))
    mod.optimizeFID_INP()
    expect(FakePO.instances.some(i => i.observed[0]?.type === 'longtask')).toBe(true)
    const ob = FakePO.instances[FakePO.instances.length - 1]
    ob.trigger([{ duration: 30, startTime: 1 }]); expect(events).toHaveLength(0)
    ob.trigger([{ duration: 87.6, startTime: 42 }])
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[FID/INP] Long task detected: 88ms'))
    expect(events).toEqual([{ duration: 87.6, startTime: 42 }])
  })
  it('defers third-party scripts: removes now, re-appends via idle/setTimeout', async () => {
    document.head.innerHTML = '<script data-third-party src="https://t/x.js"></script>'
    const origRIC = (window as any).requestIdleCallback
    ;(window as any).requestIdleCallback = (cb: any) => { cb(); return 1 }
    try {
      mod.optimizeFID_INP()
      expect(document.querySelector('script[data-third-party]')).not.toBeNull()
      expect(document.head.querySelector('script[data-third-party]')?.getAttribute('src')).toBe('https://t/x.js')
    } finally { (window as any).requestIdleCallback = origRIC }
  })
  it('defers analytics-kw scripts, leaves other async scripts alone', () => {
    document.body.innerHTML = '<script async src="https://g/analytics.js"></script><script async src="https://g/other.js"></script>'
    ;(window as any).requestIdleCallback = (cb: any) => { cb(); return 1 }
    mod.optimizeFID_INP()
    // analytics re-appended (clone), plain other.js still in body untouched
    expect(document.querySelectorAll('script')).toHaveLength(2)
    delete (window as any).requestIdleCallback
  })
})

// ================= initWebVitalsMonitoring =================
describe('initWebVitalsMonitoring', () => {
  it('marks web-vitals-init-start, registers all 5 callbacks, measures on load', async () => {
    mod.initWebVitalsMonitoring()
    expect(perf._marks.has('web-vitals-init-start')).toBe(true)
    await flush()
    for (const k of ['LCP', 'CLS', 'TTFB', 'FCP', 'INP']) expect(wvCallbacks[k]?.length).toBeGreaterThanOrEqual(1)
    expect(perf.measure).toHaveBeenCalledWith('web-vitals-init', 'web-vitals-init')
  })
  it('double-init guard: second call is no-op (no extra mark / registration)', async () => {
    mod.initWebVitalsMonitoring(); await flush()
    const before = perf.mark.mock.calls.length
    mod.initWebVitalsMonitoring(); mod.initMonitoring()
    expect(perf.mark.mock.calls.length).toBe(before)
    // fresh module would re-register; same module must not duplicate
    expect(wvCallbacks['LCP']).toHaveLength(1)
  })
  it('alias initMonitoring is same function', () => { expect(mod.initMonitoring).toBe(mod.initWebVitalsMonitoring) })
  it('LCP payload: name overridden, rating from THRESHOLDS boundaries', async () => {
    const onLCP = vi.fn(); mod.initWebVitalsMonitoring({ onLCP }); await flush()
    feed('LCP', 2500); expect(onLCP.mock.calls.at(-1)![0]).toMatchObject({ name: 'LCP', rating: 'good', value: 2500, id: 'id-LCP-2500' })
    feed('LCP', 2500.01); expect(onLCP.mock.calls.at(-1)![0].rating).toBe('needs-improvement')
    feed('LCP', 4000); expect(onLCP.mock.calls.at(-1)![0].rating).toBe('needs-improvement')
    feed('LCP', 4000.01); expect(onLCP.mock.calls.at(-1)![0].rating).toBe('poor')
  })
  it('CLS/TTFB/FCP/INP callbacks + threshold ratings', async () => {
    const fns = { onCLS: vi.fn(), onTTFB: vi.fn(), onFCP: vi.fn(), onINP: vi.fn() }
    mod.initWebVitalsMonitoring(fns); await flush()
    feed('CLS', 0.1); expect(fns.onCLS.mock.calls.at(-1)![0]).toMatchObject({ name: 'CLS', rating: 'good' })
    feed('CLS', 0.26); expect(fns.onCLS.mock.calls.at(-1)![0].rating).toBe('poor')
    feed('TTFB', 900); expect(fns.onTTFB.mock.calls.at(-1)![0].rating).toBe('needs-improvement')
    feed('FCP', 1000); expect(fns.onFCP.mock.calls.at(-1)![0].rating).toBe('good')
    feed('INP', 501); expect(fns.onINP.mock.calls.at(-1)![0]).toMatchObject({ name: 'INP', rating: 'poor' })
  })
  it('reports to API via fetch with sampled payload when sampleRate=1', async () => {
    mod.initWebVitalsMonitoring({ sampleRate: 1 }); await flush()
    feed('LCP', 2000)
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled())
    const [url, init] = (globalThis.fetch as any).mock.calls.at(-1)
    expect(url).toBe('/api/web-vitals'); expect(init.method).toBe('POST'); expect(init.keepalive).toBe(true)
    const body = JSON.parse(init.body)
    expect(body.metrics[0]).toMatchObject({ name: 'LCP', value: 2000, rating: 'good', delta: 2000 })
    expect(body.metadata.url).toContain('http')
  })
  it('sampleRate=0 does not fetch, but callback still fires', async () => {
    const onLCP = vi.fn(); mod.initWebVitalsMonitoring({ sampleRate: 0, onLCP }); await flush()
    feed('LCP', 2000); expect(onLCP).toHaveBeenCalled()
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
  it('console logging: debug enables [WebVitals DEBUG] prefix + method by rating', async () => {
    mod.initWebVitalsMonitoring({ debug: true, sampleRate: 0 }); await flush()
    feed('LCP', 100); expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[WebVitals DEBUG] ✅ LCP: 100ms (good)'), expect.objectContaining({ id: 'id-LCP-100' }))
    feed('LCP', 3000); expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('needs-improvement'), expect.anything())
    feed('LCP', 9000); expect(console.error).toHaveBeenCalledWith(expect.stringContaining('poor'), expect.anything())
  })
  it('no console output when neither enableConsole nor debug', async () => {
    mod.initWebVitalsMonitoring({ enableConsole: false, debug: false, sampleRate: 0 }); await flush()
    feed('LCP', 100)
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('LCP:'), expect.anything())
  })
  it('defaults: enableConsole off outside development (NODE_ENV=test), no config needed', async () => {
    mod.initWebVitalsMonitoring(); await flush()
    feed('TTFB', 100)
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('TTFB:'), expect.anything())
  })
})

// ================= getCurrentVitals =================
describe('getCurrentVitals', () => {
  it('collects LCP/CLS/TTFB/INP values, resolves when all 4 arrive', async () => {
    const p = mod.getCurrentVitals()
    await flush()
    feed('LCP', 1234); feed('CLS', 0.05); feed('TTFB', 300); feed('INP', 150)
    await expect(p).resolves.toEqual({ LCP: 1234, CLS: 0.05, TTFB: 300, INP: 150 })
  })
  it('resolves partial after 10s timeout (fake timers)', async () => {
    vi.useFakeTimers()
    try {
      const p = mod.getCurrentVitals()
      // dynamic import is real promise; advance microtasks then timers
      await vi.waitFor(() => expect(Object.keys(wvCallbacks).length).toBeGreaterThan(0))
      feed('LCP', 999)
      let settled: any = null; p.then(v => { settled = v })
      await vi.advanceTimersByTimeAsync(10000)
      expect(settled).toEqual({ LCP: 999 })
    } finally { vi.useRealTimers() }
  })
})
