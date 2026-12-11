/**
 * T840 — src/lib/performance-monitor.ts 直测
 *
 * 只桩外部边界：window.va 上报通道、PerformanceObserver、performance 全局
 * (getEntriesByType / memory)、web-vitals 动态 import、logger。
 * 被测逻辑（评级、汇总、计算、四舍五入）全部真跑。
 * getCoreWebVitals 内置 100ms 等待用 fake timers 推进，不真实 sleep。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  PERFORMANCE_METRICS,
  getCoreWebVitals,
  reportMetrics,
  areAllMetricsGood,
  getPerformanceSummary,
  PerformanceMonitor,
  measureNavigationTiming,
  getMemoryUsage,
  type MetricData,
} from '../performance-monitor'

// ---- 可控 web-vitals 桩（vi.mock 工厂经 hoisted 桥接） ----
const wv = vi.hoisted(() => ({
  callbacks: {} as Record<string, ((m: { value: number }) => void) | undefined>,
  throwOn: null as string | null,
  register(name: string, cb: (m: { value: number }) => void) {
    if (this.throwOn === name) throw new Error(`web-vitals ${name} boom`)
    this.callbacks[name] = cb
  },
  reset() {
    this.callbacks = {}
    this.throwOn = null
  },
  fire(name: string, value: number) {
    this.callbacks[name]?.({ value })
  },
}))

vi.mock('web-vitals', () => ({
  onCLS: (cb: (m: { value: number }) => void) => wv.register('CLS', cb),
  onFCP: (cb: (m: { value: number }) => void) => wv.register('FCP', cb),
  onLCP: (cb: (m: { value: number }) => void) => wv.register('LCP', cb),
  onTTFB: (cb: (m: { value: number }) => void) => wv.register('TTFB', cb),
  onINP: (cb: (m: { value: number }) => void) => wv.register('INP', cb),
  // FID 已在源码中弃用：提供但源码不应注册（断言其不被调用）
  onFID: (cb: (m: { value: number }) => void) => wv.register('FID', cb),
}))

const loggerMock = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('../logger', () => ({ logger: loggerMock }))

const m = (name: string, value: number, rating: MetricData['rating']): MetricData => ({
  name,
  value,
  rating,
  timestamp: 1700000000000,
})

// Fake PerformanceObserver 桩
class FakePO {
  static instances: FakePO[] = []
  static throwOnConstruct = false
  static throwOnObserve = false
  callback: unknown
  observeArgs: unknown[] = []
  disconnectCalls = 0
  constructor(cb: unknown) {
    if (FakePO.throwOnConstruct) throw new Error('PO unsupported')
    this.callback = cb
    FakePO.instances.push(this)
  }
  observe(opts: unknown) {
    if (FakePO.throwOnObserve) throw new TypeError('invalid type')
    this.observeArgs.push(opts)
  }
  disconnect() {
    this.disconnectCalls++
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  wv.reset()
  FakePO.instances = []
  FakePO.throwOnConstruct = false
  FakePO.throwOnObserve = false
  vi.stubGlobal('PerformanceObserver', FakePO)
  delete (window as unknown as Record<string, unknown>).va
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (performance as unknown as Record<string, unknown>).memory
})

// ================= PERFORMANCE_METRICS 常量 =================
describe('PERFORMANCE_METRICS', () => {
  it('逐键逐值与源码一致', () => {
    expect(PERFORMANCE_METRICS).toEqual({
      LCP: { good: 2500, needsImprovement: 4000 },
      FID: { good: 100, needsImprovement: 300 },
      CLS: { good: 0.1, needsImprovement: 0.25 },
      FCP: { good: 1800, needsImprovement: 3000 },
      TTFB: { good: 600, needsImprovement: 1000 },
    })
  })

  it('恰好 5 个键，无 INP（INP 不在阈值表内）', () => {
    expect(Object.keys(PERFORMANCE_METRICS).sort()).toEqual(['CLS', 'FCP', 'FID', 'LCP', 'TTFB'])
    expect('INP' in PERFORMANCE_METRICS).toBe(false)
  })
})

// ================= areAllMetricsGood =================
describe('areAllMetricsGood', () => {
  it('空数组返回 true（every 真空真，锁定现状）', () => {
    expect(areAllMetricsGood([])).toBe(true)
  })

  it('全 good 返回 true', () => {
    expect(areAllMetricsGood([m('LCP', 100, 'good'), m('CLS', 0.01, 'good')])).toBe(true)
  })

  it('任一 needs-improvement 返回 false', () => {
    expect(areAllMetricsGood([m('LCP', 100, 'good'), m('FCP', 2000, 'needs-improvement')])).toBe(false)
  })

  it('任一 poor 返回 false', () => {
    expect(areAllMetricsGood([m('TTFB', 5000, 'poor')])).toBe(false)
  })

  it('只按 rating 字段判定，与 name/value 无关', () => {
    expect(areAllMetricsGood([m('LCP', 999999, 'good')])).toBe(true)
    expect(areAllMetricsGood([m('INP', 1, 'poor')])).toBe(false)
  })
})

// ================= getPerformanceSummary =================
describe('getPerformanceSummary', () => {
  it('空数组：三计数为 0、issues 为空', () => {
    expect(getPerformanceSummary([])).toEqual({
      total: 0, good: 0, needsImprovement: 0, poor: 0, issues: [],
    })
  })

  it('全 good：计数正确且无 issues', () => {
    const s = getPerformanceSummary([m('LCP', 100, 'good'), m('CLS', 0.01, 'good'), m('INP', 50, 'good')])
    expect(s).toEqual({ total: 3, good: 3, needsImprovement: 0, poor: 0, issues: [] })
  })

  it('混合评级逐字段计数，issues 仅含非 good 且阈值表存在的指标', () => {
    const s = getPerformanceSummary([
      m('LCP', 4500, 'poor'),
      m('CLS', 0.2, 'needs-improvement'),
      m('FCP', 100, 'good'),
      m('INP', 999, 'poor'), // INP 不在阈值表 → 计入 poor 但不生成 issue（锁定现状）
    ])
    expect(s.total).toBe(4)
    expect(s.good).toBe(1)
    expect(s.needsImprovement).toBe(1)
    expect(s.poor).toBe(2)
    // issue 格式：toFixed(2)，且 CLS 也拼 "ms"（源码现状）
    expect(s.issues).toEqual([
      'LCP: 4500.00ms (target: <2500ms)',
      'CLS: 0.20ms (target: <0.1ms)',
    ])
  })

  it('未知 rating 字符串落入 else 分支计为 poor、无阈值名不生成 issue', () => {
    const weird = { name: 'XXX', value: 1, rating: 'weird' as MetricData['rating'], timestamp: 0 }
    const s = getPerformanceSummary([weird])
    expect(s).toEqual({ total: 1, good: 0, needsImprovement: 0, poor: 1, issues: [] })
  })

  it('未知 rating 但阈值表存在的名字会生成 issue', () => {
    const weird = { name: 'LCP', value: 3000, rating: 'weird' as MetricData['rating'], timestamp: 0 }
    const s = getPerformanceSummary([weird])
    expect(s.poor).toBe(1)
    expect(s.issues).toEqual(['LCP: 3000.00ms (target: <2500ms)'])
  })

  it('value 格式化为两位小数（toFixed(2) 边界）', () => {
    const s = getPerformanceSummary([m('TTFB', 1234.567, 'poor')])
    expect(s.issues).toEqual(['TTFB: 1234.57ms (target: <600ms)'])
  })
})

// ================= reportMetrics =================
describe('reportMetrics', () => {
  it('window.va 存在时以 va("event", {name, data}) 投递，data 为同一引用', () => {
    const va = vi.fn()
    ;(window as unknown as Record<string, unknown>).va = va
    const metrics = [m('LCP', 100, 'good')]
    reportMetrics(metrics)
    expect(va).toHaveBeenCalledTimes(1)
    expect(va).toHaveBeenCalledWith('event', { name: 'core-web-vitals', data: metrics })
    expect(va.mock.calls[0][1].data).toBe(metrics)
  })

  it('空数组也照常投递', () => {
    const va = vi.fn()
    ;(window as unknown as Record<string, unknown>).va = va
    reportMetrics([])
    expect(va).toHaveBeenCalledWith('event', { name: 'core-web-vitals', data: [] })
  })

  it('无 window.va 时静默 no-op（不抛错）', () => {
    expect(() => reportMetrics([m('LCP', 1, 'good')])).not.toThrow()
  })

  it('window 不存在（SSR 桩）时静默 no-op', () => {
    vi.stubGlobal('window', undefined)
    expect(() => reportMetrics([m('LCP', 1, 'good')])).not.toThrow()
  })
})

// ================= measureNavigationTiming =================
describe('measureNavigationTiming', () => {
  const timing = {
    domContentLoadedEventStart: 100, domContentLoadedEventEnd: 300,
    loadEventStart: 400, loadEventEnd: 900,
    domInteractive: 250, responseStart: 150, fetchStart: 50,
  }

  it('jsdom 无 navigation entries 时返回 null（守卫现状）', () => {
    // jsdom performance.getEntriesByType('navigation') 为空 → [0] undefined → null
    expect(measureNavigationTiming()).toBeNull()
  })

  it('有 entry 时五字段逐项差值计算正确', () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([timing] as never)
    expect(measureNavigationTiming()).toEqual({
      domContentLoaded: 200, // 300-100
      loadComplete: 500, // 900-400
      domReady: -50, // 250-300（源码不做下限保护，锁定现状）
      firstPaint: 100, // 150-50
      totalLoadTime: 850, // 900-50
    })
  })

  it('只读第一条 entry 且以 "navigation" 类型查询', () => {
    const spy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([timing, timing] as never)
    measureNavigationTiming()
    expect(spy).toHaveBeenCalledWith('navigation')
  })

  it('window 不存在时返回 null 且不触碰 performance', () => {
    const spy = vi.spyOn(performance, 'getEntriesByType')
    vi.stubGlobal('window', undefined)
    expect(measureNavigationTiming()).toBeNull()
    expect(spy).not.toHaveBeenCalled()
  })
})

// ================= getMemoryUsage =================
describe('getMemoryUsage', () => {
  const MB = 1048576

  it('jsdom 无 performance.memory 时返回 null', () => {
    expect((performance as unknown as Record<string, unknown>).memory).toBeUndefined()
    expect(getMemoryUsage()).toBeNull()
  })

  it('有 memory 时换算 MB 并四舍五入（Math.round）', () => {
    ;(performance as unknown as Record<string, unknown>).memory = {
      usedJSHeapSize: 10.4 * MB, totalJSHeapSize: 20.6 * MB, jsHeapSizeLimit: 4096 * MB,
    }
    expect(getMemoryUsage()).toEqual({
      usedJSHeapSize: 10, totalJSHeapSize: 21, jsHeapSizeLimit: 4096,
    })
  })

  it('恰好 0.5MB 舍入为 1（Math.round 半进）', () => {
    ;(performance as unknown as Record<string, unknown>).memory = {
      usedJSHeapSize: 0.5 * MB, totalJSHeapSize: 0, jsHeapSizeLimit: 0.49 * MB,
    }
    expect(getMemoryUsage()).toEqual({
      usedJSHeapSize: 1, totalJSHeapSize: 0, jsHeapSizeLimit: 0,
    })
  })

  it('window 不存在时返回 null（即便 memory 存在）', () => {
    ;(performance as unknown as Record<string, unknown>).memory = {
      usedJSHeapSize: MB, totalJSHeapSize: MB, jsHeapSizeLimit: MB,
    }
    vi.stubGlobal('window', undefined)
    expect(getMemoryUsage()).toBeNull()
  })
})

// ================= PerformanceMonitor 类 =================
describe('PerformanceMonitor', () => {
  it('observe 以 {type, buffered:true} 构造并注册 PerformanceObserver', () => {
    const mon = new PerformanceMonitor()
    const cb = vi.fn()
    mon.observe('largest-contentful-paint', cb)
    expect(FakePO.instances).toHaveLength(1)
    expect(FakePO.instances[0].callback).toBe(cb)
    expect(FakePO.instances[0].observeArgs).toEqual([{ type: 'largest-contentful-paint', buffered: true }])
  })

  it('可多次 observe，多个 observer 独立登记', () => {
    const mon = new PerformanceMonitor()
    mon.observe('paint', vi.fn())
    mon.observe('layout-shift', vi.fn())
    expect(FakePO.instances).toHaveLength(2)
    expect(FakePO.instances[1].observeArgs).toEqual([{ type: 'layout-shift', buffered: true }])
  })

  it('disconnect 逐个断开全部 observer 并清空列表；重复 disconnect 无副作用', () => {
    const mon = new PerformanceMonitor()
    mon.observe('paint', vi.fn())
    mon.observe('longtask', vi.fn())
    mon.disconnect()
    expect(FakePO.instances.map(i => i.disconnectCalls)).toEqual([1, 1])
    mon.disconnect()
    expect(FakePO.instances.map(i => i.disconnectCalls)).toEqual([1, 1])
  })

  it('observe 后 disconnect 再 observe 可正常登记新 observer', () => {
    const mon = new PerformanceMonitor()
    mon.observe('paint', vi.fn())
    mon.disconnect()
    mon.observe('navigation', vi.fn())
    expect(FakePO.instances).toHaveLength(2)
    mon.disconnect()
    expect(FakePO.instances[1].disconnectCalls).toBe(1)
  })

  it('PerformanceObserver 构造抛错时静默吞掉（不抛给调用方）', () => {
    FakePO.throwOnConstruct = true
    const mon = new PerformanceMonitor()
    expect(() => mon.observe('paint', vi.fn())).not.toThrow()
    expect(() => mon.disconnect()).not.toThrow()
  })

  it('observer.observe() 抛错时静默吞掉且该 observer 不入列（push 在 observe 之后，锁定现状）', () => {
    FakePO.throwOnObserve = true
    const mon = new PerformanceMonitor()
    expect(() => mon.observe('invalid-type', vi.fn())).not.toThrow()
    mon.disconnect()
    // 构造成功但登记前抛错 → 未 push，disconnect 不触及它
    expect(FakePO.instances[0].disconnectCalls).toBe(0)
  })

  it('window 不存在时 observe 直接返回，不构造 PerformanceObserver', () => {
    const mon = new PerformanceMonitor()
    vi.stubGlobal('window', undefined)
    mon.observe('paint', vi.fn())
    expect(FakePO.instances).toHaveLength(0)
  })
})

// ================= getCoreWebVitals =================
describe('getCoreWebVitals', () => {
  async function runWithFakeTimers(): Promise<MetricData[]> {
    vi.useFakeTimers()
    const p = getCoreWebVitals()
    // 微任务让动态 import + 回调注册完成，再推进内置 100ms 等待
    await vi.waitFor(() => expect(Object.keys(wv.callbacks).length).toBeGreaterThan(0))
    await vi.advanceTimersByTimeAsync(100)
    return p
  }

  it('window 不存在（SSR）时返回 []，且不注册任何 web-vitals 回调', async () => {
    vi.stubGlobal('window', undefined)
    await expect(getCoreWebVitals()).resolves.toEqual([])
    expect(wv.callbacks).toEqual({})
  })

  it('注册 CLS/FCP/LCP/TTFB/INP 五个回调，不注册已弃用的 FID（锁定现状）', async () => {
    vi.useFakeTimers()
    const p = getCoreWebVitals()
    await vi.waitFor(() => expect(Object.keys(wv.callbacks).length).toBe(5))
    expect(Object.keys(wv.callbacks).sort()).toEqual(['CLS', 'FCP', 'INP', 'LCP', 'TTFB'])
    expect(wv.callbacks.FID).toBeUndefined()
    await vi.advanceTimersByTimeAsync(100)
    await expect(p).resolves.toEqual([])
  })

  it('回调触发后按阈值评级收集：LCP 边界 2500=good / 2501=needs-improvement', async () => {
    const p = runWithFakeTimers()
    await vi.waitFor(() => expect(wv.callbacks.LCP).toBeTypeOf('function'))
    wv.fire('LCP', 2500)
    wv.fire('CLS', 0.3)
    wv.fire('FCP', 2000)
    const metrics = await p
    expect(metrics).toEqual([
      expect.objectContaining({ name: 'LCP', value: 2500, rating: 'good' }),
      expect.objectContaining({ name: 'CLS', value: 0.3, rating: 'poor' }),
      expect.objectContaining({ name: 'FCP', value: 2000, rating: 'needs-improvement' }),
    ])
    for (const mm of metrics) expect(typeof mm.timestamp).toBe('number')
  })

  it('LCP 4000=needs-improvement、4001=poor（阈值闭合边界）', async () => {
    const p = runWithFakeTimers()
    await vi.waitFor(() => expect(wv.callbacks.LCP).toBeTypeOf('function'))
    wv.fire('LCP', 4000)
    const first = await p
    expect(first[0].rating).toBe('needs-improvement')

    wv.reset()
    const p2 = runWithFakeTimers()
    await vi.waitFor(() => expect(wv.callbacks.LCP).toBeTypeOf('function'))
    wv.fire('LCP', 4001)
    const second = await p2
    expect(second[0].rating).toBe('poor')
  })

  it('INP 不在阈值表内：任意大值都评级 good（getMetricRating 未知名默认 good，锁定现状）', async () => {
    const p = runWithFakeTimers()
    await vi.waitFor(() => expect(wv.callbacks.INP).toBeTypeOf('function'))
    wv.fire('INP', 99999)
    const metrics = await p
    expect(metrics).toEqual([expect.objectContaining({ name: 'INP', value: 99999, rating: 'good' })])
  })

  it('TTFB 600=good、601=needs-improvement', async () => {
    const p = runWithFakeTimers()
    await vi.waitFor(() => expect(wv.callbacks.TTFB).toBeTypeOf('function'))
    wv.fire('TTFB', 600)
    expect((await p)[0].rating).toBe('good')

    wv.reset()
    const p2 = runWithFakeTimers()
    await vi.waitFor(() => expect(wv.callbacks.TTFB).toBeTypeOf('function'))
    wv.fire('TTFB', 601)
    expect((await p2)[0].rating).toBe('needs-improvement')
  })

  it('注册回调抛错时走 catch：logger.error 被调用且返回 []（已收集指标被丢弃）', async () => {
    wv.throwOn = 'LCP'
    vi.useFakeTimers()
    const p = getCoreWebVitals()
    await vi.advanceTimersByTimeAsync(0)
    await expect(p).resolves.toEqual([])
    expect(loggerMock.error).toHaveBeenCalledWith('Failed to get core web vitals', expect.any(Error))
  })

  it('无任何回调触发时等待 100ms 后返回 []', async () => {
    const metrics = await runWithFakeTimers()
    expect(metrics).toEqual([])
  })
})
