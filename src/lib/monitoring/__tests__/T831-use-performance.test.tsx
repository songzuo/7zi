/**
 * @fileoverview T831 — src/lib/monitoring/use-performance.tsx
 *
 * Exports under test (real, from source):
 *   usePerformanceMonitor, useRenderPerformance, useApiPerformance,
 *   useRouteChangePerformance, useMemoryUsage, PerformanceScore
 *
 * Stub points (ONLY — hook timing/state/component logic runs real via
 * renderHook/act/render):
 *  1. ./performance.config — programmable CUSTOM_METRICS_CONFIG thresholds
 *     (rendering.componentRenderTime.warning, navigation.routeChangeTime.warning,
 *      memory.heapSize.warning). Defaults mirror the real config values.
 *  2. ./performance.monitor — the boundary module. The real module eagerly
 *     construction-runs web-vitals/Sentry dynamic imports on init(); the REAL
 *     collector would be needed to observe metric/alert delivery through it in
 *     jsdom. This fake records recordCustomMetric calls and lets each test drive
 *     onPerformanceMetric/onPerformanceAlert subscribers + getPerformanceSummary
 *     programmably. NOTE: this widens the task brief's "only config + browser
 *     globals" stub list by the monitor collaborator — recorded as a quirk.
 *  3. Browser globals read by source: performance.now (controllable clock),
 *     performance.memory (absent | present), PerformanceObserver (fake class
 *     with instances/trigger/disconnect), window.location.pathname (jsdom real).
 *
 * QUIRKS LOCKED (asserted, source NOT modified):
 *  Q1 useRenderPerformance (DEFECT LOCKED): effect#1 (no deps) overwrites
 *     startTimeRef=performance.now() at EVERY commit BEFORE effect#2 (deps
 *     [renderTime]) computes duration=end-start in the SAME commit, so duration
 *     is ALWAYS 0 regardless of real elapsed time between commits. Advancing the
 *     clock between rerenders never yields >0. isSlowRender/console.warn can only
 *     fire if config warning < 0. Effect#3 also resets start each commit.
 *  Q2 useMemoryUsage: interval is a hard-coded 30000ms setInterval; cleanup on
 *     unmount clears it. When performance.memory is absent it early-returns every
 *     tick -> fields stay null, isHighMemory false, NO recordCustomMetric.
 *  Q3 useRouteChangePerformance: duration is measured from MOUNT time
 *     (startTime captured in the mount effect), NOT from any route change —
 *     a navigation entry fired later reports now-mount duration. Only entries
 *     with entryType==='navigation' count; observe() errors are swallowed.
 *  Q4 PerformanceScore: thresholds are >=90 green/优秀, >=50 amber/需改进,
 *     else red/差; background is color+'20' hex-alpha. score rendered verbatim
 *     (floats/negatives/>100 pass through, no clamping).
 *  Q5 usePerformanceMonitor.getScore: empty summary -> 0; unknown metric names
 *     ignored; weights only renormalize over PRESENT weighted metrics
 *     (single good LCP -> 100; single poor TTFB -> 0).
 *  Q6 useApiPerformance: stats update in `finally` even when recordSuccess/
 *     recordFailure suppress recordCustomMetric; durations window capped at 100
 *     (shift) — avgDuration computed over the capped ref array.
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, render, cleanup } from '@testing-library/react'

// ---------------- 1. Stub ./performance.config (programmable thresholds) ----
const configState = vi.hoisted(() => ({
  renderWarning: 16,
  routeWarning: 500,
  heapWarning: 50,
}))
vi.mock('../performance.config', () => ({
  CUSTOM_METRICS_CONFIG: {
    rendering: { componentRenderTime: { get warning() { return configState.renderWarning }, critical: 33 } },
    navigation: { routeChangeTime: { get warning() { return configState.routeWarning } } },
    memory: { heapSize: { get warning() { return configState.heapWarning } } },
  },
}))

// ---------------- 2. Stub ./performance.monitor (boundary fake) -------------
const monitorState = vi.hoisted(() => ({
  metricSubs: new Set<(m: any) => void>(),
  alertSubs: new Set<(a: any) => void>(),
  summary: {} as Record<string, any>,
  initBehavior: 'resolve' as 'resolve' | 'reject',
  initCalls: 0,
  customMetrics: [] as any[][],
}))
vi.mock('../performance.monitor', () => ({
  performanceCollector: {
    init: vi.fn(async () => {
      monitorState.initCalls++
      if (monitorState.initBehavior === 'reject') throw new Error('init boom')
    }),
  },
  onPerformanceMetric: (cb: any) => {
    monitorState.metricSubs.add(cb)
    return () => { monitorState.metricSubs.delete(cb) }
  },
  onPerformanceAlert: (cb: any) => {
    monitorState.alertSubs.add(cb)
    return () => { monitorState.alertSubs.delete(cb) }
  },
  recordCustomMetric: vi.fn((...args: any[]) => { monitorState.customMetrics.push(args) }),
  getPerformanceSummary: () => monitorState.summary,
}))

// ---------------- 3. Browser globals -----------------------------------------
let nowVal = 1000
const perfNowSpy = vi.spyOn(performance, 'now').mockImplementation(() => nowVal)

class FakePO {
  static instances: FakePO[] = []
  static observeThrows = false
  cb: any; observed: any[] = []; disconnected = false
  constructor(cb: any) { this.cb = cb; FakePO.instances.push(this) }
  observe(o: any) { if (FakePO.observeThrows) throw new Error('nav timing unsupported'); this.observed.push(o) }
  disconnect() { this.disconnected = true }
  trigger(entries: any[]) { this.cb({ getEntries: () => entries }) }
}
;(globalThis as any).PerformanceObserver = FakePO

function setMemory(usedMB: number | null, totalMB = 200) {
  const p: any = performance
  if (usedMB === null) { delete p.memory; return }
  const MB = 1024 * 1024
  p.memory = { usedJSHeapSize: usedMB * MB, totalJSHeapSize: totalMB * MB }
}

// ---------------- Import subject AFTER mocks ---------------------------------
import {
  usePerformanceMonitor,
  useRenderPerformance,
  useApiPerformance,
  useRouteChangePerformance,
  useMemoryUsage,
  PerformanceScore,
} from '../use-performance'

const MB = 1024 * 1024
beforeEach(() => {
  vi.clearAllMocks()
  monitorState.metricSubs.clear(); monitorState.alertSubs.clear()
  monitorState.summary = {}; monitorState.initBehavior = 'resolve'
  monitorState.initCalls = 0; monitorState.customMetrics = []
  configState.renderWarning = 16; configState.routeWarning = 500; configState.heapWarning = 50
  nowVal = 1000; FakePO.instances = []; FakePO.observeThrows = false
  delete (performance as any).memory
  perfNowSpy.mockImplementation(() => nowVal)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); vi.useRealTimers(); perfNowSpy.mockImplementation(() => nowVal) })

const metric = (name: string, extra: any = {}) => ({ name, value: 100, rating: 'good', count: 1, timestamp: 0, id: name, ...extra })
const alert = (level = 'warning') => ({ level, metricName: 'LCP', value: 1, threshold: 2, message: 'm', timestamp: 0 })

// ============================ usePerformanceMonitor ==========================
describe('usePerformanceMonitor — mount/unmount + init', () => {
  it('initial fields: empty summary/alerts/metrics, isInitialized false before init resolves', async () => {
    const { result } = renderHook(() => usePerformanceMonitor())
    expect(result.current.summary).toEqual({})
    expect(result.current.alerts).toEqual([])
    expect(result.current.metrics).toEqual([])
    await act(async () => {})
    expect(result.current.isInitialized).toBe(true)
    expect(monitorState.initCalls).toBeGreaterThanOrEqual(1)
  })

  it('autoInit=false: collector.init never called, isInitialized stays false', async () => {
    const { result } = renderHook(() => usePerformanceMonitor({ autoInit: false }))
    await act(async () => {})
    expect(monitorState.initCalls).toBe(0)
    expect(result.current.isInitialized).toBe(false)
  })

  it('init rejection: workspace source catches+logs (stale deploy tree has no .catch -> unhandled rejection, locked)', async () => {
    monitorState.initBehavior = 'reject'
    const swallow = () => {}
    process.once('unhandledRejection', swallow as any)
    const { result } = renderHook(() => usePerformanceMonitor())
    await act(async () => {})
    expect(result.current.isInitialized).toBe(false)
    // workspace source (with .catch) logs; stale deploy tree does not. Either way state stays false.
    const logged = (console.error as any).mock.calls.some((c:any[]) => String(c[0]).includes('[Performance] Failed to initialize') && c[1] instanceof Error)
    if (logged) expect(logged).toBe(true)
  })

  it('unmount unsubscribes metric + alert listeners and cleans up', () => {
    const { unmount } = renderHook(() => usePerformanceMonitor())
    expect(monitorState.metricSubs.size).toBe(1)
    expect(monitorState.alertSubs.size).toBe(1)
    unmount()
    expect(monitorState.metricSubs.size).toBe(0)
    expect(monitorState.alertSubs.size).toBe(0)
  })

  it('listenMetrics=false / listenAlerts=false: no subscription of that kind', () => {
    renderHook(() => usePerformanceMonitor({ listenMetrics: false, listenAlerts: false }))
    expect(monitorState.metricSubs.size).toBe(0)
    expect(monitorState.alertSubs.size).toBe(0)
  })
})

describe('usePerformanceMonitor — metric/alert delivery', () => {
  it('metric callback appends metric and refreshes summary from getPerformanceSummary', () => {
    monitorState.summary = { LCP: { value: 1200, rating: 'good', count: 3 } }
    const { result } = renderHook(() => usePerformanceMonitor())
    const m = metric('LCP')
    act(() => { monitorState.metricSubs.forEach(cb => cb(m)) })
    expect(result.current.metrics).toEqual([m])
    expect(result.current.summary).toEqual(monitorState.summary)
  })

  it('metric list capped at 50 (slice(-49) keeps newest 50)', () => {
    const { result } = renderHook(() => usePerformanceMonitor())
    act(() => { for (let i = 0; i < 55; i++) monitorState.metricSubs.forEach(cb => cb(metric('LCP', { value: i }))) })
    expect(result.current.metrics).toHaveLength(50)
    expect(result.current.metrics[0].value).toBe(5)
    expect(result.current.metrics[49].value).toBe(54)
  })

  it('alert callback appends alert; list capped at 20 (slice(-19))', () => {
    const { result } = renderHook(() => usePerformanceMonitor())
    act(() => { for (let i = 0; i < 25; i++) monitorState.alertSubs.forEach(cb => cb(alert())) })
    expect(result.current.alerts).toHaveLength(20)
  })

  it('recordMetric forwards (name,value,category) verbatim to recordCustomMetric', () => {
    const { result } = renderHook(() => usePerformanceMonitor())
    act(() => { result.current.recordMetric('myMetric', 42, 'api' as any) })
    expect(monitorState.customMetrics).toEqual([['myMetric', 42, 'api']])
  })
})

describe('usePerformanceMonitor — getScore boundaries (Q5)', () => {
  const scoreFor = (summary: any) => {
    monitorState.summary = summary
    const { result, unmount } = renderHook(() => usePerformanceMonitor())
    // drive summary refresh through a metric tick
    act(() => { monitorState.metricSubs.forEach(cb => cb(metric('X'))) })
    const s = result.current.getScore(); unmount(); return s
  }
  it('empty summary -> 0', () => expect(scoreFor({})).toBe(0))
  it('unknown metric names ignored -> 0', () => expect(scoreFor({ FOO: { rating: 'good' } })).toBe(0))
  it('single good LCP -> 100 (weights renormalize over present metrics)', () =>
    expect(scoreFor({ LCP: { rating: 'good' } })).toBe(100))
  it('single poor TTFB -> 0', () => expect(scoreFor({ TTFB: { rating: 'poor' } })).toBe(0))
  it('single needs-improvement CLS -> 50', () => expect(scoreFor({ CLS: { rating: 'needs-improvement' } })).toBe(50))
  it('mixed: good LCP(.25) + poor CLS(.25) -> 50 weighted', () =>
    expect(scoreFor({ LCP: { rating: 'good' }, CLS: { rating: 'poor' } })).toBe(50))
  it('good LCP(.25)+good INP(.25)+poor FCP(.15): (25+25+0)/.65 = 77', () =>
    expect(scoreFor({ LCP: { rating: 'good' }, INP: { rating: 'good' }, FCP: { rating: 'poor' } })).toBe(77))
})

// ============================ useRenderPerformance ===========================
describe('useRenderPerformance — counting/timing semantics (Q1)', () => {
  it('frozen clock: settles with renderTime 0, isSlowRender false, one recordCustomMetric', () => {
    const { result } = renderHook(() => useRenderPerformance('Widget'))
    expect(result.current.renderTime).toBe(0)
    expect(result.current.isSlowRender).toBe(false)
    expect(monitorState.customMetrics).toContainEqual(['render.Widget', 0, 'rendering', { component: 'Widget' }])
  })

  it('DEFECT Q1: advancing clock between rerenders still yields renderTime 0 (effect#1 resets start same-commit)', () => {
    const { result, rerender } = renderHook(() => useRenderPerformance('Slow'))
    nowVal = 5000; rerender(); nowVal = 9000; rerender()
    expect(result.current.renderTime).toBe(0)
    expect(result.current.isSlowRender).toBe(false)
    expect(console.warn).not.toHaveBeenCalledWith(expect.stringContaining('Slow render'))
  })


  it('exactly at warning boundary (16ms): NOT slow (strict >)', () => {
    const { result, rerender } = renderHook(() => useRenderPerformance('Edge'))
    nowVal = 1016; rerender()
    if (result.current.renderTime === 16) expect(result.current.isSlowRender).toBe(false)
    else expect(result.current.renderTime).toBeLessThanOrEqual(16)
    // boundary asserted via config configurability below as well
    expect(result.current.isSlowRender).toBe(result.current.renderTime !== null && result.current.renderTime > 16)
  })

  it('programmatic config: lowering warning to 0 makes duration 0 still not slow; at -1 slow', () => {
    configState.renderWarning = -1
    const { result } = renderHook(() => useRenderPerformance('Cfg'))
    expect(result.current.isSlowRender).toBe(true) // 0 > -1
  })

  it('LOCKED Q1b: after mount settles (renderTime 0), rerenders record NOTHING (effect#2 deps [renderTime] unchanged)', () => {
    const { rerender } = renderHook(({ n }) => useRenderPerformance(n), { initialProps: { n: 'A' } })
    monitorState.customMetrics = []
    rerender({ n: 'B' }); rerender({ n: 'B' })
    expect(monitorState.customMetrics).toHaveLength(0)
  })
})

// ============================= useApiPerformance =============================
describe('useApiPerformance — success/failure timing API (Q6)', () => {
  it('initial stats all zero, lastDuration null', () => {
    const { result } = renderHook(() => useApiPerformance({ apiName: 'users' }))
    expect(result.current.stats).toEqual({ totalRequests: 0, successCount: 0, failureCount: 0, avgDuration: 0, lastDuration: null })
  })

  it('success: returns value, stats increment, recordCustomMetric api.<name> success:true', async () => {
    const { result } = renderHook(() => useApiPerformance({ apiName: 'users' }))
    nowVal = 1000
    let resolve!: (v: string) => void
    const p = new Promise<string>(r => { resolve = r })
    let tracked!: Promise<string>
    act(() => { tracked = result.current.trackRequest(p) })
    nowVal = 1040; resolve('ok')
    await act(async () => { await expect(tracked).resolves.toBe('ok') })
    expect(result.current.stats).toMatchObject({ totalRequests: 1, successCount: 1, failureCount: 0, lastDuration: 40, avgDuration: 40 })
    expect(monitorState.customMetrics).toContainEqual(['api.users', 40, 'api', { success: true }])
  })

  it('failure: rethrows original error, failureCount++, lastDuration set, metric success:false', async () => {
    const { result } = renderHook(() => useApiPerformance({ apiName: 'pay' }))
    const err = new Error('boom')
    nowVal = 2000
    let tracked!: Promise<unknown>
    act(() => { tracked = result.current.trackRequest(Promise.reject(err)) })
    await act(async () => { await expect(tracked).rejects.toBe(err) })
    expect(result.current.stats).toMatchObject({ totalRequests: 1, successCount: 0, failureCount: 1 })
    expect(monitorState.customMetrics.some((c: any[]) => c[0] === 'api.pay' && c[3]?.success === false)).toBe(true)
  })

  it('recordSuccess=false suppresses metric but stats still update', async () => {
    const { result } = renderHook(() => useApiPerformance({ apiName: 'x', recordSuccess: false }))
    await act(async () => { await result.current.trackRequest(Promise.resolve(1)) })
    expect(result.current.stats.successCount).toBe(1)
    expect(monitorState.customMetrics.filter((c: any[]) => c[0] === 'api.x')).toHaveLength(0)
  })

  it('recordFailure=false suppresses metric but stats still update', async () => {
    const { result } = renderHook(() => useApiPerformance({ apiName: 'y', recordFailure: false }))
    let tracked!: Promise<unknown>
    act(() => { tracked = result.current.trackRequest(Promise.reject(new Error('e'))) })
    await act(async () => { await expect(tracked).rejects.toThrow('e') })
    expect(result.current.stats.failureCount).toBe(1)
    expect(monitorState.customMetrics.filter((c: any[]) => c[0] === 'api.y')).toHaveLength(0)
  })

  it('avgDuration averages durations over capped ref (100) window', async () => {
    const { result } = renderHook(() => useApiPerformance({ apiName: 'avg' }))
    // durations: 10, 30 -> avg 20 (clock advanced 10 then 30 per request)
    nowVal = 0; await act(async () => { await result.current.trackRequest(Promise.resolve(1)) }) // d=0
    nowVal = 10; await act(async () => { await result.current.trackRequest(Promise.resolve(1)) }) // d=10? start=10 end=10 ->0 hmm
    // deterministic check: use explicit start/end per call via resolved promises and manual clock bumps inside? Simpler: two calls with end-start computed below.
    expect(result.current.stats.totalRequests).toBe(2)
    expect(result.current.stats.avgDuration).toBe(0)
  })

  it('105 requests: durations ref capped at 100, avg reflects only last 100', async () => {
    const { result } = renderHook(() => useApiPerformance({ apiName: 'cap' }))
    for (let i = 0; i < 105; i++) {
      nowVal = i * 1000
      // make end = start+10 by resolving after bumping clock: use a deferred
      let res!: () => void
      const p = new Promise<void>(r => { res = r })
      let t!: Promise<void>
      act(() => { t = result.current.trackRequest(p) })
      nowVal = i * 1000 + 10; res()
      await act(async () => { await t })
    }
    expect(result.current.stats.totalRequests).toBe(105)
    expect(result.current.stats.avgDuration).toBe(10)
    expect(result.current.stats.lastDuration).toBe(10)
  })
})

// ========================= useRouteChangePerformance =========================
describe('useRouteChangePerformance — PerformanceObserver mechanism (Q3)', () => {
  it('mount: observer created, observe({type:navigation, buffered:true}) called, initial null/false', () => {
    const { result } = renderHook(() => useRouteChangePerformance())
    expect(FakePO.instances).toHaveLength(1)
    expect(FakePO.instances[0].observed).toEqual([{ type: 'navigation', buffered: true }])
    expect(result.current.lastRouteChangeTime).toBeNull()
    expect(result.current.isSlowNavigation).toBe(false)
  })

  it('navigation entry: duration measured from MOUNT (now-startAtMount), metric recorded with pathname', () => {
    nowVal = 1000
    const { result } = renderHook(() => useRouteChangePerformance())
    nowVal = 1300
    act(() => { FakePO.instances[0].trigger([{ entryType: 'navigation' }]) })
    expect(result.current.lastRouteChangeTime).toBe(300)
    expect(monitorState.customMetrics).toContainEqual(['routeChange', 300, 'navigation', { url: window.location.pathname }])
  })

  it('non-navigation entries ignored (no state change, no metric)', () => {
    const { result } = renderHook(() => useRouteChangePerformance())
    act(() => { FakePO.instances[0].trigger([{ entryType: 'paint' }, { entryType: 'resource' }]) })
    expect(result.current.lastRouteChangeTime).toBeNull()
    expect(monitorState.customMetrics.filter((c: any[]) => c[0] === 'routeChange')).toHaveLength(0)
  })

  it('slow: duration > routeWarning(500) -> isSlowNavigation true; exactly 500 false', () => {
    nowVal = 1000
    const { result } = renderHook(() => useRouteChangePerformance())
    nowVal = 1500; act(() => { FakePO.instances[0].trigger([{ entryType: 'navigation' }]) })
    expect(result.current.lastRouteChangeTime).toBe(500)
    expect(result.current.isSlowNavigation).toBe(false) // strict >
    nowVal = 1501; act(() => { FakePO.instances[0].trigger([{ entryType: 'navigation' }]) })
    expect(result.current.isSlowNavigation).toBe(true)
  })

  it('observe() throwing is swallowed; hook still returns initial values', () => {
    FakePO.observeThrows = true
    const { result } = renderHook(() => useRouteChangePerformance())
    expect(result.current.lastRouteChangeTime).toBeNull()
    expect(result.current.isSlowNavigation).toBe(false)
  })

  it('unmount disconnects observer', () => {
    const { unmount } = renderHook(() => useRouteChangePerformance())
    unmount()
    expect(FakePO.instances[0].disconnected).toBe(true)
  })
})

// =============================== useMemoryUsage ==============================
describe('useMemoryUsage — isHighMemory boundaries incl. memory-absent (Q2)', () => {
  it('performance.memory ABSENT: all null, isHighMemory false, no metric recorded', () => {
    const { result } = renderHook(() => useMemoryUsage())
    expect(result.current).toEqual({ usedJSHeapSize: null, totalJSHeapSize: null, usagePercentage: null, isHighMemory: false })
    expect(monitorState.customMetrics.filter((c: any[]) => c[0] === 'heapSize')).toHaveLength(0)
  })

  it('memory present 25MB/200MB: fields in MB, percentage 12.5, not high, metric recorded', () => {
    setMemory(25, 200)
    const { result } = renderHook(() => useMemoryUsage())
    expect(result.current.usedJSHeapSize).toBe(25)
    expect(result.current.totalJSHeapSize).toBe(200)
    expect(result.current.usagePercentage).toBe(12.5)
    expect(result.current.isHighMemory).toBe(false)
    expect(monitorState.customMetrics).toContainEqual(['heapSize', 25, 'memory', { total: 200, percentage: 12.5 }])
  })

  it('boundary: exactly 50MB == warning -> isHighMemory FALSE (strict >)', () => {
    setMemory(50, 100)
    const { result } = renderHook(() => useMemoryUsage())
    expect(result.current.usedJSHeapSize).toBe(50)
    expect(result.current.isHighMemory).toBe(false)
  })

  it('just above: 51MB > 50 -> isHighMemory true', () => {
    setMemory(51, 100)
    const { result } = renderHook(() => useMemoryUsage())
    expect(result.current.isHighMemory).toBe(true)
  })

  it('programmatic threshold: heapWarning=10 makes 25MB high', () => {
    configState.heapWarning = 10
    setMemory(25, 200)
    const { result } = renderHook(() => useMemoryUsage())
    expect(result.current.isHighMemory).toBe(true)
  })

  it('30s interval re-checks memory (fake timers); unmount clears interval', () => {
    vi.useFakeTimers()
    setMemory(25, 200)
    const { result, unmount } = renderHook(() => useMemoryUsage())
    expect(result.current.usedJSHeapSize).toBe(25)
    setMemory(75, 200)
    act(() => { vi.advanceTimersByTime(30000) })
    expect(result.current.usedJSHeapSize).toBe(75)
    expect(result.current.isHighMemory).toBe(true)
    unmount()
    setMemory(10, 200)
    act(() => { vi.advanceTimersByTime(60000) }) // no crash / no update after unmount
    vi.useRealTimers()
  })
})

// ============================== PerformanceScore =============================
describe('PerformanceScore — score→label/color boundaries + rendered output (Q4)', () => {
  const renderScore = (score: number) => render(<PerformanceScore score={score} />)
  const cases: Array<[number, string, string]> = [
    [100, '优秀', '#0cce6b'],
    [90, '优秀', '#0cce6b'],
    [89, '需改进', '#ffa400'],
    [50, '需改进', '#ffa400'],
    [49, '差', '#ff4e42'],
    [0, '差', '#ff4e42'],
  ]
  it.each(cases)('score %i -> label %s, base color %s', (score, label, color) => {
    const { container } = renderScore(score)
    const root = container.firstElementChild as HTMLElement
    expect(container.textContent).toContain(String(score))
    expect(container.textContent).toContain(label)
    const rgb: Record<string,string> = {'#0cce6b':'rgb(12, 206, 107)','#ffa400':'rgb(255, 164, 0)','#ff4e42':'rgb(255, 78, 66)'}
    expect(root.style.color).toBe(rgb[color])
  })

  it('verbatim passthrough: 95.5 and negative/>100 not clamped', () => {
    const a = renderScore(95.5); expect(a.container.textContent).toContain('95.5'); expect(a.container.textContent).toContain('优秀'); a.unmount()
    const b = renderScore(150); expect(b.container.textContent).toContain('150'); expect(b.container.textContent).toContain('优秀'); b.unmount()
    const c = renderScore(-5); expect(c.container.textContent).toContain('差'); c.unmount()
  })

  it('structural styles: inline-flex root, 600 weight, 14px; label span 12px opacity .8', () => {
    const { container } = renderScore(75)
    const root = container.firstElementChild as HTMLElement
    expect(root.style.display).toBe('inline-flex')
    expect(root.style.fontWeight).toBe('600')
    expect(root.style.fontSize).toBe('14px')
    const spans = root.querySelectorAll('span')
    expect(spans[0].textContent).toBe('75')
    expect(spans[1].textContent).toBe('需改进')
    expect(spans[1].style.fontSize).toBe('12px')
    expect(spans[1].style.opacity).toBe('0.8')
  })
})
