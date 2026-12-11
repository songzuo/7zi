/**
 * React Compiler 性能测量 — 补充覆盖（performance/measurer.ts + performance/tracker.ts）
 *
 * 重点：性能采样、聚合指标、阈值判定与告警记录。时间一律使用 vitest fake timers。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  PerformanceMeasurer,
  usePerformanceTracker,
  PerformanceMetrics,
  BenchmarkResult,
} from '../performance/measurer'
import { PerformanceTracker, getPerformanceTracker } from '../performance/tracker'

function metrics(partial: Partial<PerformanceMetrics> = {}): PerformanceMetrics {
  return {
    renderCount: 10,
    avgRenderTime: 10,
    totalRenderTime: 100,
    memoryUsage: 1000,
    firstRenderTime: 12,
    updateRenderTime: 9.5,
    ...partial,
  }
}

describe('performance/measurer — 采样与聚合指标', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('measureComponent 默认执行 10 次迭代 + 3 次预热', async () => {
    const measurer = new PerformanceMeasurer()
    const fn = vi.fn()
    const result = await measurer.measureComponent('Comp', fn)
    expect(fn).toHaveBeenCalledTimes(13)
    expect(result.renderCount).toBe(10)
  })

  it('measureComponent 支持自定义迭代与预热次数', async () => {
    const measurer = new PerformanceMeasurer()
    const fn = vi.fn()
    const result = await measurer.measureComponent('Comp', fn, {
      iterations: 4,
      warmupIterations: 2,
    })
    expect(fn).toHaveBeenCalledTimes(6)
    expect(result.renderCount).toBe(4)
  })

  it('measureComponent 支持异步渲染函数', async () => {
    const measurer = new PerformanceMeasurer()
    const fn = vi.fn(async () => {})
    const result = await measurer.measureComponent('Async', fn, { iterations: 2, warmupIterations: 0 })
    expect(result.renderCount).toBe(2)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('measureComponent 的总耗时与平均耗时为非负数', async () => {
    const measurer = new PerformanceMeasurer()
    const result = await measurer.measureComponent('Comp', () => {}, {
      iterations: 3,
      warmupIterations: 0,
    })
    expect(result.totalRenderTime).toBeGreaterThanOrEqual(0)
    expect(result.avgRenderTime).toBeGreaterThanOrEqual(0)
    expect(result.firstRenderTime).toBeGreaterThanOrEqual(0)
    expect(result.updateRenderTime).toBeGreaterThanOrEqual(0)
  })

  it('measureComponent 迭代 1 次时 updateRenderTime 不为 NaN', async () => {
    const measurer = new PerformanceMeasurer()
    const result = await measurer.measureComponent('Single', () => {}, {
      iterations: 1,
      warmupIterations: 0,
    })
    expect(Number.isNaN(result.updateRenderTime)).toBe(false)
    expect(result.updateRenderTime).toBe(0)
  })
})

describe('performance/measurer — 阈值判定与建议', () => {
  const measurer = new PerformanceMeasurer()

  it('显著提升时给出 enable 建议', () => {
    const comparison = measurer.comparePerformance(
      'Comp',
      metrics({ avgRenderTime: 100, updateRenderTime: 100, memoryUsage: 10000 }),
      metrics({ avgRenderTime: 10, updateRenderTime: 10, memoryUsage: 1000 })
    )
    expect(comparison.recommendation).toBe('enable')
    expect(comparison.improvement.avgRenderTime).toBe(90)
  })

  it('基本持平时给出 keep-disabled 建议', () => {
    const comparison = measurer.comparePerformance(
      'Comp',
      metrics({ avgRenderTime: 100, updateRenderTime: 100, memoryUsage: 10000 }),
      metrics({ avgRenderTime: 100, updateRenderTime: 100, memoryUsage: 10000 })
    )
    expect(comparison.recommendation).toBe('keep-disabled')
    expect(comparison.improvement.avgRenderTime).toBe(0)
  })

  it('明显劣化时给出 investigate 建议', () => {
    const comparison = measurer.comparePerformance(
      'Comp',
      metrics({ avgRenderTime: 100, updateRenderTime: 100, memoryUsage: 10000 }),
      metrics({ avgRenderTime: 200, updateRenderTime: 200, memoryUsage: 20000 })
    )
    expect(comparison.recommendation).toBe('investigate')
    expect(comparison.improvement.avgRenderTime).toBe(-100)
  })

  it('基数为 0 时改进率为 0（无 Infinity/NaN）', () => {
    const comparison = measurer.comparePerformance(
      'Comp',
      metrics({ avgRenderTime: 0, updateRenderTime: 0, memoryUsage: 0 }),
      metrics({ avgRenderTime: 5, updateRenderTime: 5, memoryUsage: 5 })
    )
    expect(comparison.improvement.avgRenderTime).toBe(0)
    expect(comparison.improvement.memoryUsage).toBe(0)
    expect(Number.isFinite(comparison.improvement.avgRenderTime)).toBe(true)
  })

  it('comparison 保留组件名与前后指标', () => {
    const before = metrics()
    const after = metrics({ avgRenderTime: 5 })
    const comparison = measurer.comparePerformance('MyComp', before, after)
    expect(comparison.component).toBe('MyComp')
    expect(comparison.withoutCompiler).toBe(before)
    expect(comparison.withCompiler).toBe(after)
  })
})

describe('performance/measurer — 结果记录与报告', () => {
  let measurer: PerformanceMeasurer

  beforeEach(() => {
    measurer = new PerformanceMeasurer()
  })

  function bench(name: string, enabled: boolean): BenchmarkResult {
    return {
      timestamp: 0,
      componentName: name,
      metrics: metrics({ avgRenderTime: 12.345, memoryUsage: 2048 }),
      environment: { nodeVersion: 'v22', reactVersion: '19', compilerEnabled: enabled },
    }
  }

  it('recordResult 后 getHistory 返回全部结果', () => {
    measurer.recordResult(bench('A', true))
    measurer.recordResult(bench('B', false))
    expect(measurer.getHistory()).toHaveLength(2)
  })

  it('getHistory 返回副本，外部修改不影响内部状态', () => {
    measurer.recordResult(bench('A', true))
    const history = measurer.getHistory()
    history.pop()
    expect(measurer.getHistory()).toHaveLength(1)
  })

  it('generateReport 包含标题、总数与每个组件明细', () => {
    measurer.recordResult(bench('A', true))
    const report = measurer.generateReport()
    expect(report).toContain('# React Compiler Performance Report')
    expect(report).toContain('Total benchmarks: 1')
    expect(report).toContain('### A')
    expect(report).toContain('Compiler enabled: true')
    expect(report).toContain('12.35ms')
  })

  it('空结果时报告仍包含 0 计数', () => {
    const report = new PerformanceMeasurer().generateReport()
    expect(report).toContain('Total benchmarks: 0')
  })
})

describe('performance/measurer — usePerformanceTracker（SSR 降级）', () => {
  it('非浏览器环境返回空实现的 tracker', () => {
    const tracker = usePerformanceTracker('Comp')
    expect(typeof tracker.trackRender).toBe('function')
    expect(tracker.getMetrics()).toBeNull()
    expect(() => tracker.trackRender()).not.toThrow()
  })
})

describe('performance/tracker — 渲染采样与聚合指标', () => {
  let tracker: PerformanceTracker

  beforeEach(() => {
    vi.useFakeTimers()
    tracker = new PerformanceTracker()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('未 startTracking 时 recordRender 不记录任何数据', () => {
    tracker.recordRender('A', 10)
    expect(tracker.getComponentStats('A')).toBeNull()
    expect(tracker.getAllStats().totalRenders).toBe(0)
  })

  it('startTracking 后 recordRender 累积渲染次数与总耗时', () => {
    tracker.startTracking()
    tracker.recordRender('A', 10)
    tracker.recordRender('A', 30)
    const stats = tracker.getComponentStats('A')
    expect(stats?.renderCount).toBe(2)
    expect(stats?.totalRenderTime).toBe(40)
    expect(stats?.avgRenderTime).toBe(20)
  })

  it('未知组件返回 null', () => {
    tracker.startTracking()
    expect(tracker.getComponentStats('Missing')).toBeNull()
  })

  it('getAllStats 汇总多组件的渲染数与总耗时', () => {
    tracker.startTracking()
    tracker.recordRender('A', 10)
    tracker.recordRender('A', 10)
    tracker.recordRender('B', 20)
    const stats = tracker.getAllStats()
    expect(stats.totalRenders).toBe(3)
    expect(stats.avgRenderTime).toBeCloseTo(40 / 3, 5)
    expect(stats.components.size).toBe(2)
  })

  it('无数据时 getAllStats 全为 0', () => {
    const stats = tracker.getAllStats()
    expect(stats.totalRenders).toBe(0)
    expect(stats.avgRenderTime).toBe(0)
    expect(stats.totalMemory).toBe(0)
    expect(stats.components.size).toBe(0)
  })

  it('startTracking 会清空历史数据', () => {
    tracker.startTracking()
    tracker.recordRender('A', 10)
    tracker.startTracking()
    expect(tracker.getComponentStats('A')).toBeNull()
  })

  it('stopTracking 后不再记录', () => {
    tracker.startTracking()
    tracker.stopTracking()
    tracker.recordRender('A', 10)
    expect(tracker.getComponentStats('A')).toBeNull()
  })

  it('clear 清空所有快照但不影响统计方法可用性', () => {
    tracker.startTracking()
    tracker.recordRender('A', 10)
    tracker.clear()
    expect(tracker.getComponentStats('A')).toBeNull()
    expect(tracker.getAllStats().totalRenders).toBe(0)
  })
})

describe('performance/tracker — 告警记录（事件监听）', () => {
  let tracker: PerformanceTracker

  beforeEach(() => {
    vi.useFakeTimers()
    tracker = new PerformanceTracker()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('recordRender 会派发 render 事件', () => {
    const handler = vi.fn()
    tracker.addListener(handler)
    tracker.startTracking()
    tracker.recordRender('A', 15)
    expect(handler).toHaveBeenCalledTimes(1)
    const event = handler.mock.calls[0][0]
    expect(event.type).toBe('render')
    expect(event.component).toBe('A')
    expect(event.data.renderTime).toBe(15)
  })

  it('未 startTracking 时不派发事件', () => {
    const handler = vi.fn()
    tracker.addListener(handler)
    tracker.recordRender('A', 15)
    expect(handler).not.toHaveBeenCalled()
  })

  it('退订后不再收到事件', () => {
    const handler = vi.fn()
    const unsubscribe = tracker.addListener(handler)
    unsubscribe()
    tracker.startTracking()
    tracker.recordRender('A', 15)
    expect(handler).not.toHaveBeenCalled()
  })

  it('多个监听器全部收到事件', () => {
    const h1 = vi.fn()
    const h2 = vi.fn()
    tracker.addListener(h1)
    tracker.addListener(h2)
    tracker.startTracking()
    tracker.recordRender('A', 15)
    expect(h1).toHaveBeenCalledTimes(1)
    expect(h2).toHaveBeenCalledTimes(1)
  })

  it('事件带有时间戳', () => {
    const handler = vi.fn()
    tracker.addListener(handler)
    tracker.startTracking()
    tracker.recordRender('A', 15)
    expect(typeof handler.mock.calls[0][0].timestamp).toBe('number')
  })
})

describe('performance/tracker — 前后对比与导出', () => {
  let tracker: PerformanceTracker

  beforeEach(() => {
    vi.useFakeTimers()
    tracker = new PerformanceTracker()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('comparePerformance 计算改进百分比', () => {
    const before = {
      timestamp: 0,
      renderCount: 10,
      totalRenderTime: 100,
      avgRenderTime: 10,
      memoryUsage: 1000,
      component: 'A',
    }
    const after = { ...before, renderCount: 5, avgRenderTime: 5, memoryUsage: 500 }
    const comparison = tracker.comparePerformance(before, after)
    expect(comparison.component).toBe('A')
    expect(comparison.improvement.renderCount).toBe(50)
    expect(comparison.improvement.avgRenderTime).toBe(50)
    expect(comparison.improvement.memoryUsage).toBe(50)
  })

  it('comparePerformance 在基数为 0 时返回 0', () => {
    const before = {
      timestamp: 0,
      renderCount: 0,
      totalRenderTime: 0,
      avgRenderTime: 0,
      memoryUsage: 0,
      component: 'A',
    }
    const after = { ...before, renderCount: 5 }
    const comparison = tracker.comparePerformance(before, after)
    expect(comparison.improvement.renderCount).toBe(0)
    expect(comparison.improvement.avgRenderTime).toBe(0)
  })

  it('exportData 导出各组件快照与时长', () => {
    tracker.startTracking()
    tracker.recordRender('A', 10)
    tracker.recordRender('B', 20)
    const data = tracker.exportData()
    expect(Object.keys(data.components).sort()).toEqual(['A', 'B'])
    expect(data.components['A']).toHaveLength(1)
    expect(typeof data.startTime).toBe('number')
    expect(typeof data.duration).toBe('number')
  })

  it('getPerformanceTracker 返回单例', () => {
    expect(getPerformanceTracker()).toBe(getPerformanceTracker())
  })
})
