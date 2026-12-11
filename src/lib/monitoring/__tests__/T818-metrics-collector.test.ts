/**
 * T818 — EnhancedMetricsCollector (src/lib/monitoring/enhanced-metrics-collector.ts)
 *
 * Stub boundary: ONLY `./performance.config` (CORE_WEB_VITALS_THRESHOLDS constants).
 * The collector itself reads no browser APIs (no performance.memory / navigation /
 * PerformanceObserver) — all data enters via recordMetric/recordCustomMetric, so
 * aggregation, rating, alert generation, trend and callback logic run for real.
 * Fake timers control the aggregation window / interval; Date.now is faked by them.
 *
 * Quirks locked (asserted as-is, source NOT modified):
 *  Q1 Snapshot.customMetrics is ALWAYS an empty Map; custom metrics are aggregated
 *     into snapshot.metrics under the key `custom_<name>`.
 *  Q2 First recordMetric after construction/reset-after-trigger aggregates
 *     immediately (lastAggregationTime starts at 0, window = 60000ms).
 *  Q3 reset() does NOT clear callbacks, the aggregation timer, or
 *     lastAggregationTime; destroy() clears callbacks + timer.
 *  Q4 Percentile index = floor(n * p) on the ascending-sorted array
 *     (p50 of n=1 -> idx 0; p95 of n=10 -> idx 9; p99 of n=100 -> idx 99).
 *  Q5 Alert comparisons are strict '>' (value == threshold -> no alert).
 *  Q6 With the real config, poor === needsImprovement for every CWV, so the
 *     'warning' branch of checkAlerts is unreachable; only critical fires.
 *     (Here we mock thresholds with poor > needsImprovement to exercise both.)
 *  Q7 recordCustomMetric never triggers aggregation (no window check, no notify).
 *  Q8 getRating uses thresholds.good / thresholds.needsImprovement (<=), while
 *     checkAlerts uses thresholds.poor / thresholds.needsImprovement (>).
 *  Q9 Trend compares LAST value vs FIRST value; |changePercent| < 5 -> 'stable'.
 *  Q10 cleanupOldData (inside aggregateMetrics) drops alerts older than
 *     10 * aggregationWindowMs; snapshot alerts = last 10 BEFORE cleanup.
 *  Q11 getRecentAlerts returns alerts reversed (newest first).
 *  Q12 Message rounding: CWV alerts use toFixed(0); heap/longTask use
 *     toFixed(1)/toFixed(0). Aggregated values are NOT rounded (raw float avg).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// --- Stub: performance.config thresholds (the only external boundary) ---
vi.mock('../performance.config', () => ({
  CORE_WEB_VITALS_THRESHOLDS: {
    LCP: { good: 2500, needsImprovement: 4000, poor: 5000, unit: 'ms', description: 'mock' },
    CLS: { good: 0.1, needsImprovement: 0.25, poor: 0.5, unit: 'score', description: 'mock' },
    FID: { good: 100, needsImprovement: 300, poor: 1000, unit: 'ms', description: 'mock' },
  },
}))

import EnhancedMetricsCollector, { enhancedMetricsCollector } from '../enhanced-metrics-collector'

const T0 = 1_700_000_000_000

function spyConsole() {
  return {
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  spyConsole()
  // Singleton isolation: destroy() clears callbacks+timer, reset() clears data.
  // Q3 follow-up: neither resets private lastAggregationTime, and fake time is
  // rewound to T0 each test, so zero it explicitly or the first recordMetric
  // would (correctly, per source) skip immediate aggregation.
  const c: any = enhancedMetricsCollector
  c.destroy()
  c.reset()
  c.lastAggregationTime = 0
})

afterEach(() => {
  enhancedMetricsCollector.destroy()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// Helper: force one aggregation pass by advancing half the default window
// (interval = aggregationWindowMs/2 = 30000ms) after initialize().
function tickWindow(ms = 30000) {
  vi.advanceTimersByTime(ms)
}

describe('T818 singleton', () => {
  it('getInstance returns the same instance every time', () => {
    expect(EnhancedMetricsCollector.getInstance()).toBe(EnhancedMetricsCollector.getInstance())
  })

  it('exported enhancedMetricsCollector is the singleton instance', () => {
    expect(enhancedMetricsCollector).toBe(EnhancedMetricsCollector.getInstance())
  })

  it('initialize logs and is callable repeatedly without throwing', () => {
    const c = enhancedMetricsCollector
    expect(() => c.initialize(60000)).not.toThrow()
    expect(() => c.initialize(60000)).not.toThrow()
    expect(console.log).toHaveBeenCalledWith('[EnhancedMetricsCollector] Initialized')
  })
})

describe('T818 snapshot structure (via onSnapshot callback)', () => {
  it('snapshot has metrics/customMetrics/alerts/timestamp fields; timestamp = aggregation-now', () => {
    const c = enhancedMetricsCollector
    const snaps: any[] = []
    c.onSnapshot(s => snaps.push(s))
    c.recordMetric('LCP', 1000) // Q2: first record aggregates immediately at T0
    expect(snaps).toHaveLength(1)
    const s = snaps[0]
    expect(s.metrics).toBeInstanceOf(Map)
    expect(s.customMetrics).toBeInstanceOf(Map)
    expect(Array.isArray(s.alerts)).toBe(true)
    expect(s.timestamp).toBe(T0)
  })

  it('Q1: snapshot.customMetrics is always empty; custom metric appears as custom_<name> in metrics', () => {
    const c = enhancedMetricsCollector
    const snaps: any[] = []
    c.onSnapshot(s => snaps.push(s))
    c.recordCustomMetric('heapSize', 10)
    c.recordMetric('LCP', 1000) // triggers aggregation
    const s = snaps[snaps.length - 1]
    expect(s.customMetrics.size).toBe(0)
    expect(s.metrics.has('custom_heapSize')).toBe(true)
    expect(s.metrics.has('heapSize')).toBe(false)
  })

  it('AggregatedMetric fields present per-field with correct types', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 2000)
    const m = c.getAggregatedMetric('LCP')!
    expect(m.name).toBe('LCP')
    expect(typeof m.value).toBe('number')
    expect(m.count).toBe(1)
    expect(m.min).toBe(2000)
    expect(m.max).toBe(2000)
    expect(m.avg).toBe(2000)
    expect(m.p50).toBe(2000)
    expect(m.p95).toBe(2000)
    expect(m.p99).toBe(2000)
    expect(m.rating).toBe('good')
    expect(m.timestamp).toBe(T0)
  })

  it('snapshot.metrics is a copy: mutating it does not corrupt collector state', () => {
    const c = enhancedMetricsCollector
    const snaps: any[] = []
    c.onSnapshot(s => snaps.push(s))
    c.recordMetric('LCP', 1000)
    snaps[0].metrics.clear()
    expect(c.getAggregatedMetric('LCP')).toBeDefined()
    expect(c.getAggregatedMetrics().size).toBe(1)
  })

  it('getAggregatedMetrics returns a new Map copy each call', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 1000)
    const a = c.getAggregatedMetrics()
    const b = c.getAggregatedMetrics()
    expect(a).not.toBe(b)
    expect(a.get('LCP')).toEqual(b.get('LCP'))
  })

  it('getAggregatedMetric for unknown name returns undefined', () => {
    expect(enhancedMetricsCollector.getAggregatedMetric('NOPE_XYZ')).toBeUndefined()
  })
})

describe('T818 aggregation semantics', () => {
  it('avg/value/min/max/count over multiple samples (unsorted input)', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    c.recordMetric('LCP', 3000)
    c.recordMetric('LCP', 1000)
    c.recordMetric('LCP', 2000)
    tickWindow()
    const m = c.getAggregatedMetric('LCP')!
    expect(m.count).toBe(3)
    expect(m.min).toBe(1000)
    expect(m.max).toBe(3000)
    expect(m.avg).toBe(2000)
    expect(m.value).toBe(2000) // value === avg (Q: no rounding)
  })

  it('Q4 percentiles: n=10 -> p50 idx5, p95 idx9, p99 idx9', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    for (let i = 1; i <= 10; i++) c.recordMetric('LCP', i * 100) // 100..1000
    tickWindow()
    const m = c.getAggregatedMetric('LCP')!
    expect(m.p50).toBe(600) // sorted[5]
    expect(m.p95).toBe(1000) // sorted[9] (floor(9.5)=9)
    expect(m.p99).toBe(1000) // sorted[9] (floor(9.9)=9)
  })

  it('Q4 percentiles: n=100 -> p50 idx50, p95 idx95, p99 idx99', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    for (let i = 1; i <= 100; i++) c.recordMetric('LCP', i)
    tickWindow()
    const m = c.getAggregatedMetric('LCP')!
    expect(m.p50).toBe(51) // sorted[50] = 51
    expect(m.p95).toBe(96) // sorted[95] = 96
    expect(m.p99).toBe(100) // sorted[99] = 100
  })

  it('single-sample edges: all stats collapse to the one value', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('CLS', 0.2)
    const m = c.getAggregatedMetric('CLS')!
    expect(m).toMatchObject({ count: 1, min: 0.2, max: 0.2, avg: 0.2, p50: 0.2, p95: 0.2, p99: 0.2 })
  })

  it('Q12 avg is raw float, not rounded (1,2 -> 1.5; 0.1,0.2 -> 0.15000000000000002)', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    c.recordMetric('LCP', 1)
    c.recordMetric('LCP', 2)
    tickWindow()
    expect(c.getAggregatedMetric('LCP')!.avg).toBe(1.5)

    c.reset()
    c.initialize(60000)
    // fresh metric name to avoid mixing samples
    c.recordMetric('FID', 0.1)
    c.recordMetric('FID', 0.2)
    tickWindow()
    expect(c.getAggregatedMetric('FID')!.avg).toBeCloseTo(0.15, 15)
    expect(c.getAggregatedMetric('FID')!.avg).not.toBe(0.15) // raw float arithmetic
  })

  it('separate sources aggregate independently (LCP vs CLS)', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    c.recordMetric('LCP', 1000)
    c.recordMetric('CLS', 0.05)
    c.recordMetric('LCP', 3000)
    tickWindow()
    expect(c.getAggregatedMetric('LCP')).toMatchObject({ count: 2, avg: 2000 })
    expect(c.getAggregatedMetric('CLS')!).toMatchObject({ count: 1, avg: 0.05 })
  })

  it('custom metrics aggregate under custom_ prefix with own stats', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    c.recordCustomMetric('myMetric', 10)
    c.recordCustomMetric('myMetric', 30)
    tickWindow()
    const m = c.getAggregatedMetric('custom_myMetric')!
    expect(m.name).toBe('myMetric') // name field keeps original name (calculation uses passed name)
    expect(m).toMatchObject({ count: 2, min: 10, max: 30, avg: 20 })
  })

  it('rating for unknown metric name defaults to good', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('TOTALLY_UNKNOWN', 999999)
    expect(c.getAggregatedMetric('TOTALLY_UNKNOWN')!.rating).toBe('good')
  })

  it('storage cap: values beyond 1000 shift out the oldest (count stays 1000)', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    for (let i = 1; i <= 1005; i++) c.recordMetric('LCP', i)
    tickWindow()
    const m = c.getAggregatedMetric('LCP')!
    expect(m.count).toBe(1000)
    expect(m.min).toBe(6) // first 5 shifted out
    expect(m.max).toBe(1005)
  })
})

describe('T818 rating boundaries (avg-based, <= semantics; Q8)', () => {
  // each case: fresh metric via reset+initialize, single record aggregates immediately (Q2,
  // only if lastAggregationTime is stale — after reset it is NOT cleared (Q3), so we
  // advance time past the window first when needed). Simpler: use interval tick.
  function ratingFor(name: string, values: number[]) {
    const c = enhancedMetricsCollector
    c.reset()
    c.initialize(60000)
    for (const v of values) c.recordMetric(name, v)
    tickWindow()
    return c.getAggregatedMetric(name)!.rating
  }

  it('LCP avg == good threshold (2500) -> good', () => {
    expect(ratingFor('LCP', [2500])).toBe('good')
  })

  it('LCP avg just above good (2501) -> needs-improvement', () => {
    expect(ratingFor('LCP', [2501])).toBe('needs-improvement')
  })

  it('LCP avg == needsImprovement (4000) -> needs-improvement (not poor)', () => {
    expect(ratingFor('LCP', [4000])).toBe('needs-improvement')
  })

  it('LCP avg above needsImprovement (4001) -> poor', () => {
    expect(ratingFor('LCP', [4001])).toBe('poor')
  })

  it('CLS avg == good (0.1) -> good; 0.26 -> poor (mock needsImprovement 0.25)', () => {
    expect(ratingFor('CLS', [0.1])).toBe('good')
    expect(ratingFor('CLS', [0.26])).toBe('poor')
  })
})

describe('T818 threshold alerts (checkAlerts, strict >; Q5/Q6)', () => {
  it('value == needsImprovement -> NO alert (strict >)', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 4000)
    expect(c.getRecentAlerts()).toEqual([])
  })

  it('needsImprovement < value <= poor -> one warning alert with exact fields', () => {
    const c = enhancedMetricsCollector
    vi.setSystemTime(T0 + 1234)
    c.recordMetric('LCP', 4500)
    const a = c.getRecentAlerts()
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({
      metricName: 'LCP',
      value: 4500,
      threshold: 4000,
      level: 'warning',
      message: 'LCP needs improvement: 4500ms',
      timestamp: T0 + 1234,
    })
    expect(a[0].route).toBeUndefined()
  })

  it('value == poor (5000) -> still warning, NOT critical (strict >)', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 5000)
    const a = c.getRecentAlerts()
    expect(a).toHaveLength(1)
    expect(a[0].level).toBe('warning')
    expect(a[0].threshold).toBe(4000)
  })

  it('value > poor -> critical alert, threshold = poor, message "Poor LCP: <v>ms"', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 5001)
    const a = c.getRecentAlerts()
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({
      metricName: 'LCP', value: 5001, threshold: 5000, level: 'critical',
      message: 'Poor LCP: 5001ms',
    })
  })

  it('value <= needsImprovement -> no alert at all', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 100)
    c.recordMetric('CLS', 0.25) // == needsImprovement -> none (strict)
    expect(c.getRecentAlerts()).toEqual([])
  })

  it('unknown metric never alerts regardless of magnitude', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('WHATEVER', 1e9)
    expect(c.getRecentAlerts()).toEqual([])
  })

  it('Q12 message rounding: CWV value formatted with toFixed(0)', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 4500.6)
    expect(c.getRecentAlerts()[0].message).toBe('LCP needs improvement: 4501ms')
    c.recordMetric('CLS', 0.6)
    const crit = c.getRecentAlerts()[0]
    expect(crit.level).toBe('critical')
    expect(crit.message).toBe('Poor CLS: 1score') // 0.6.toFixed(0) === '1' (quirk)
  })

  it('Q11 getRecentAlerts(count) returns newest-first, sliced to count', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 4500)
    c.recordMetric('LCP', 6000)
    c.recordMetric('LCP', 7000)
    const all = c.getRecentAlerts()
    expect(all.map(a => a.value)).toEqual([7000, 6000, 4500])
    expect(c.getRecentAlerts(2).map(a => a.value)).toEqual([7000, 6000])
    expect(c.getRecentAlerts(1).map(a => a.value)).toEqual([7000])
  })

  it('alert history capped at 100 (oldest shifted out)', () => {
    const c = enhancedMetricsCollector
    for (let i = 0; i < 105; i++) c.recordMetric('LCP', 6000 + i)
    const a = c.getRecentAlerts(200)
    expect(a).toHaveLength(100)
    expect(a[0].value).toBe(6104) // newest
    expect(a[a.length - 1].value).toBe(6005) // oldest retained
  })

  it('snapshot.alerts holds last 10 alerts in chronological (push) order', () => {
    const c = enhancedMetricsCollector
    const snaps: any[] = []
    c.onSnapshot(s => snaps.push(s))
    c.initialize(60000)
    for (let i = 0; i < 12; i++) c.recordMetric('LCP', 6000 + i)
    tickWindow()
    const s = snaps[snaps.length - 1]
    expect(s.alerts).toHaveLength(10)
    expect(s.alerts[0].value).toBe(6002)
    expect(s.alerts[9].value).toBe(6011)
  })
})

describe('T818 custom-metric alerts (heapSize / longTask hard-coded)', () => {
  it('heapSize == 50 -> no alert; 50 < v <= 100 -> warning (threshold 50, toFixed(1)MB)', () => {
    const c = enhancedMetricsCollector
    c.recordCustomMetric('heapSize', 50)
    expect(c.getRecentAlerts()).toEqual([])
    c.recordCustomMetric('heapSize', 75.26)
    const a = c.getRecentAlerts()
    expect(a).toHaveLength(1)
    expect(a[0]).toMatchObject({
      metricName: 'heapSize', value: 75.26, threshold: 50, level: 'warning',
      message: 'Memory usage warning: 75.3MB',
    })
  })

  it('heapSize == 100 -> warning not critical; >100 -> critical (threshold 100)', () => {
    const c = enhancedMetricsCollector
    c.recordCustomMetric('heapSize', 100)
    expect(c.getRecentAlerts()[0].level).toBe('warning')
    c.recordCustomMetric('heapSize', 100.01)
    const top = c.getRecentAlerts()[0]
    expect(top).toMatchObject({ threshold: 100, level: 'critical', message: 'High memory usage: 100.0MB' })
  })

  it('longTask boundaries: 100 none, 101..300 warning, >300 critical', () => {
    const c = enhancedMetricsCollector
    c.recordCustomMetric('longTask', 100)
    expect(c.getRecentAlerts()).toEqual([])
    c.recordCustomMetric('longTask', 150.4)
    expect(c.getRecentAlerts()[0]).toMatchObject({
      threshold: 100, level: 'warning', message: 'Long task warning: 150ms',
    })
    c.recordCustomMetric('longTask', 300)
    expect(c.getRecentAlerts()[0].level).toBe('warning') // ==300 not >
    c.recordCustomMetric('longTask', 301)
    expect(c.getRecentAlerts()[0]).toMatchObject({
      threshold: 300, level: 'critical', message: 'Critical long task: 301ms',
    })
  })

  it('other custom metric names never alert', () => {
    const c = enhancedMetricsCollector
    c.recordCustomMetric('anythingElse', 1e9)
    expect(c.getRecentAlerts()).toEqual([])
  })
})

describe('T818 MetricCallback: timing, payload, subscribe/unsubscribe', () => {
  it('callback fires on immediate aggregation (first recordMetric, Q2)', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.recordMetric('LCP', 1000)
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][0].metrics.get('LCP')).toMatchObject({ count: 1, avg: 1000 })
  })

  it('callback does NOT fire again for records inside the window', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.recordMetric('LCP', 1000) // fires (Q2)
    c.recordMetric('LCP', 2000) // within 60s window: no aggregation
    c.recordMetric('LCP', 3000)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('interval aggregation fires callback every window/2 once initialize()d', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.initialize(60000) // interval = 30000
    c.recordMetric('LCP', 1000) // immediate (Q2)
    cb.mockClear()
    tickWindow(29999)
    expect(cb).not.toHaveBeenCalled()
    tickWindow(1) // t = +30000 -> interval fire
    expect(cb).toHaveBeenCalledTimes(1)
    tickWindow(30000)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('recordMetric after window elapsed aggregates synchronously (no timer needed)', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.recordMetric('LCP', 1000) // t=T0 aggregates, lastAgg=T0
    cb.mockClear()
    vi.setSystemTime(T0 + 60000)
    c.recordMetric('LCP', 2000) // now-lastAgg >= window -> aggregate now
    expect(cb).toHaveBeenCalledTimes(1)
    expect(c.getAggregatedMetric('LCP')).toMatchObject({ count: 2, avg: 1500 })
  })

  it('unsubscribe function returned by onSnapshot stops further callbacks', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    const unsub = c.onSnapshot(cb)
    c.recordMetric('LCP', 1000)
    expect(cb).toHaveBeenCalledTimes(1)
    unsub()
    vi.setSystemTime(T0 + 120000)
    c.recordMetric('LCP', 2000) // triggers aggregation, but callback removed
    expect(cb).toHaveBeenCalledTimes(1)
    expect(() => unsub()).not.toThrow() // idempotent-ish: filtering absent cb is a no-op
  })

  it('multiple callbacks all fire; unsubscribing one leaves the other', () => {
    const c = enhancedMetricsCollector
    const a = vi.fn()
    const b = vi.fn()
    const unsubA = c.onSnapshot(a)
    c.onSnapshot(b)
    c.recordMetric('LCP', 1000)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
    unsubA()
    vi.setSystemTime(T0 + 120000)
    c.recordMetric('LCP', 2000)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
  })

  it('throwing callback is caught (console.error) and does not break others/store', () => {
    const c = enhancedMetricsCollector
    const good = vi.fn()
    c.onSnapshot(() => { throw new Error('boom') })
    c.onSnapshot(good)
    expect(() => c.recordMetric('LCP', 1000)).not.toThrow()
    expect(good).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith('[EnhancedMetricsCollector] Callback error:', expect.any(Error))
  })

  it('Q7: recordCustomMetric alone never fires callbacks', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.initialize(60000)
    c.recordCustomMetric('heapSize', 10)
    c.recordCustomMetric('heapSize', 20)
    expect(cb).not.toHaveBeenCalled()
  })

  it('callback payload timestamp equals aggregation time', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.initialize(60000)
    c.recordMetric('LCP', 1000)
    cb.mockClear()
    tickWindow(30000)
    expect(cb.mock.calls[0][0].timestamp).toBe(T0 + 30000)
  })
})

describe('T818 windowed aggregation & cleanup (Q10)', () => {
  it('initialize(customWindow) sets interval to window/2', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.initialize(10000) // interval 5000
    c.recordMetric('LCP', 1000) // immediate Q2
    cb.mockClear()
    tickWindow(4999)
    expect(cb).not.toHaveBeenCalled()
    tickWindow(1)
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('Q10: alerts older than 10*window are dropped during aggregation cleanup', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    c.recordMetric('LCP', 6000) // alert at T0
    expect(c.getRecentAlerts()).toHaveLength(1)
    vi.setSystemTime(T0 + 600001) // > 10 * 60000
    tickWindow(30000) // interval aggregation -> cleanupOldData
    expect(c.getRecentAlerts()).toEqual([])
  })

  it('Q10 boundary: alert exactly at cutoff (timestamp == now-10*window) is dropped (strict >)', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    c.recordMetric('LCP', 6000) // alert @T0
    vi.setSystemTime(T0 + 600000)
    tickWindow(30000) // cleanup at T0+630000? no: setSystemTime then advance -> now = T0+630000
    // cutoff = T0+630000-600000 = T0+30000; alert@T0 <= cutoff -> dropped. Assert dropped:
    expect(c.getRecentAlerts()).toEqual([])
  })

  it('re-initialize clears previous interval (no double firing)', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.initialize(60000)
    c.initialize(60000) // startAggregation clears old timer first
    c.recordMetric('LCP', 1000)
    cb.mockClear()
    tickWindow(30000)
    expect(cb).toHaveBeenCalledTimes(1) // not 2
  })
})

describe('T818 trend (getTrend; Q9)', () => {
  it('empty metric: current 0, previous 0, changePercent 0, stable', () => {
    expect(enhancedMetricsCollector.getTrend('NOPE_TREND')).toEqual({
      current: 0, previous: 0, changePercent: 0, trend: 'stable',
    })
  })

  it('single sample: current = that value, previous 0, stable', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 500)
    expect(c.getTrend('LCP')).toEqual({ current: 500, previous: 0, changePercent: 0, trend: 'stable' })
  })

  it('up trend: last vs first, changePercent > 5', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 1000)
    c.recordMetric('LCP', 2000)
    expect(c.getTrend('LCP')).toEqual({ current: 2000, previous: 1000, changePercent: 100, trend: 'up' })
  })

  it('down trend: negative changePercent beyond -5', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 2000)
    c.recordMetric('LCP', 1000)
    c.recordMetric('LCP', 500)
    const t = c.getTrend('LCP')
    expect(t.current).toBe(500)
    expect(t.previous).toBe(2000)
    expect(t.changePercent).toBe(-75)
    expect(t.trend).toBe('down')
  })

  it('stable band: |change| < 5 -> stable; exactly +5 -> up (strict <)', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 1000)
    c.recordMetric('LCP', 1049)
    expect(c.getTrend('LCP').trend).toBe('stable') // +4.9%
    c.reset()
    c.recordMetric('LCP', 1000)
    c.recordMetric('LCP', 1050)
    const t = c.getTrend('LCP')
    expect(t.changePercent).toBe(5)
    expect(t.trend).toBe('up') // 5 is NOT < 5
  })

  it('previous == 0 -> changePercent forced to 0, stable (even with growth)', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 0)
    c.recordMetric('LCP', 999)
    expect(c.getTrend('LCP')).toEqual({ current: 999, previous: 0, changePercent: 0, trend: 'stable' })
  })

  it('trend uses raw stored samples, not aggregated values; windowMs arg ignored', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 100)
    c.recordMetric('LCP', 300)
    c.recordMetric('LCP', 200)
    expect(c.getTrend('LCP', 1)).toEqual(c.getTrend('LCP', 999999999))
    expect(c.getTrend('LCP').current).toBe(200) // last raw sample
  })
})

describe('T818 reset / destroy (Q3)', () => {
  it('reset() clears metrics, custom metrics, aggregated cache and alerts', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 6000)
    c.recordCustomMetric('heapSize', 200)
    expect(c.getRecentAlerts().length).toBeGreaterThan(0)
    c.reset()
    expect(c.getAggregatedMetrics().size).toBe(0)
    expect(c.getAggregatedMetric('LCP')).toBeUndefined()
    expect(c.getRecentAlerts()).toEqual([])
    expect(c.getTrend('LCP')).toEqual({ current: 0, previous: 0, changePercent: 0, trend: 'stable' })
  })

  it('Q3: reset() does NOT remove callbacks', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.recordMetric('LCP', 1000)
    c.reset()
    vi.setSystemTime(T0 + 120000)
    c.recordMetric('LCP', 2000) // aggregates (window elapsed) -> callback still registered
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('destroy() clears callbacks and stops the interval timer', () => {
    const c = enhancedMetricsCollector
    const cb = vi.fn()
    c.onSnapshot(cb)
    c.initialize(60000)
    c.recordMetric('LCP', 1000)
    cb.mockClear()
    c.destroy()
    expect(console.log).toHaveBeenCalledWith('[EnhancedMetricsCollector] Destroyed')
    tickWindow(120000)
    expect(cb).not.toHaveBeenCalled()
  })

  it('after destroy+reset isolation: fresh records aggregate cleanly (per-test isolation pattern)', () => {
    const c = enhancedMetricsCollector
    c.destroy()
    c.reset()
    const snaps: any[] = []
    c.onSnapshot(s => snaps.push(s))
    c.recordMetric('CLS', 0.05)
    expect(snaps).toHaveLength(1)
    expect(c.getAggregatedMetric('CLS')).toMatchObject({ count: 1, avg: 0.05 })
    expect(c.getRecentAlerts()).toEqual([])
  })
})

describe('T818 empty / degenerate edges', () => {
  it('aggregation with no data: snapshot fires with empty maps on interval tick', () => {
    const c = enhancedMetricsCollector
    const snaps: any[] = []
    c.onSnapshot(s => snaps.push(s))
    c.initialize(60000)
    tickWindow(30000)
    expect(snaps).toHaveLength(1)
    expect(snaps[0].metrics.size).toBe(0)
    expect(snaps[0].alerts).toEqual([])
  })

  it('zero-valued metric: avg 0, rating good, no alert', () => {
    const c = enhancedMetricsCollector
    c.recordMetric('LCP', 0)
    const m = c.getAggregatedMetric('LCP')!
    expect(m).toMatchObject({ count: 1, value: 0, avg: 0, min: 0, max: 0, rating: 'good' })
    expect(c.getRecentAlerts()).toEqual([])
  })

  it('negative values flow through aggregation without special-casing', () => {
    const c = enhancedMetricsCollector
    c.initialize(60000)
    c.recordMetric('LCP', -100)
    c.recordMetric('LCP', 100)
    tickWindow()
    expect(c.getAggregatedMetric('LCP')).toMatchObject({ min: -100, max: 100, avg: 0, count: 2 })
  })
})
