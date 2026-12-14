/**
 * AnomalyDetection Filters Tests
 * 伪异常过滤器单元测试（R253 新增，纯函数/确定性逻辑）
 *
 * 被测模块：src/lib/performance/anomaly-detection/filters.ts
 * 说明：createCooldownFilter 内部使用 Date.now()，本套件用 vi.useFakeTimers
 * 固定时钟（每例 setSystemTime），不触网、不依赖真实浏览器。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  createCooldownFilter,
  createConfidenceFilter,
  createSeasonalFilter,
  createSystemLoadFilter,
  createTrendFilter,
  CompositeFilter,
  createDefaultFilters,
  type FilterContext,
} from '../filters'
import type { AnomalyDetection, MetricBaseline } from '../types'

const baseline: MetricBaseline = {
  metric: 'cpu-usage',
  mean: 50,
  stdDev: 10,
  min: 20,
  max: 90,
  p50: 48,
  p95: 72,
  p99: 80,
  sampleSize: 100,
  lastUpdated: 1_000_000,
}

function makeDetection(overrides: Partial<AnomalyDetection> = {}): AnomalyDetection {
  return {
    isAnomaly: true,
    severity: 'high',
    metric: 'cpu-usage',
    value: 90,
    baseline,
    confidence: 0.9,
    reason: 'test',
    detectedAt: 1_000_000,
    algorithm: 'z-score',
    ...overrides,
  }
}

function makeContext(overrides: Partial<FilterContext> = {}): FilterContext {
  return {
    recentDetections: [],
    metricHistory: [],
    timeOfDay: 3,
    dayOfWeek: 2, // 周二，非周末、非高峰（高峰基线见 createDefaultFilters）
    ...overrides,
  }
}

describe('createCooldownFilter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('无同指标近期检测时放行', () => {
    const filter = createCooldownFilter(5_000)
    expect(filter.name).toBe('cooldown')
    expect(filter.apply(makeDetection(), makeContext())).toBe(true)
  })

  it('同指标在冷却窗内被拦截', () => {
    const filter = createCooldownFilter(5_000)
    const recent = makeDetection({ detectedAt: 1_000_000 - 4_999 })
    expect(filter.apply(makeDetection(), makeContext({ recentDetections: [recent] }))).toBe(false)
  })

  it('同指标恰好在冷却边界外时放行（< cooldownMs 为窗内，边界值不算窗内）', () => {
    const filter = createCooldownFilter(5_000)
    const recent = makeDetection({ detectedAt: 1_000_000 - 5_000 })
    expect(filter.apply(makeDetection(), makeContext({ recentDetections: [recent] }))).toBe(true)
  })

  it('不同指标的近期检测不触发冷却', () => {
    const filter = createCooldownFilter(5_000)
    const recent = makeDetection({ metric: 'memory-usage', detectedAt: 1_000_000 - 100 })
    expect(filter.apply(makeDetection(), makeContext({ recentDetections: [recent] }))).toBe(true)
  })

  it('cooldownMs=0 时窗内为空，立即放行', () => {
    const filter = createCooldownFilter(0)
    const recent = makeDetection({ detectedAt: 1_000_000 })
    expect(filter.apply(makeDetection(), makeContext({ recentDetections: [recent] }))).toBe(true)
  })
})

describe('createConfidenceFilter', () => {
  it('置信度等于阈值时放行（>= 为通过）', () => {
    const filter = createConfidenceFilter(0.7)
    expect(filter.apply(makeDetection({ confidence: 0.7 }), makeContext())).toBe(true)
  })

  it('置信度高于阈值时放行', () => {
    const filter = createConfidenceFilter(0.7)
    expect(filter.apply(makeDetection({ confidence: 0.99 }), makeContext())).toBe(true)
  })

  it('置信度低于阈值时拦截（边界下方）', () => {
    const filter = createConfidenceFilter(0.7)
    expect(filter.apply(makeDetection({ confidence: 0.6999 }), makeContext())).toBe(false)
  })

  it('阈值 0 时拦截下限为 0 的置信度亦放行', () => {
    const filter = createConfidenceFilter(0)
    expect(filter.apply(makeDetection({ confidence: 0 }), makeContext())).toBe(true)
  })

  it('阈值 1 时仅完全置信放行', () => {
    const filter = createConfidenceFilter(1)
    expect(filter.apply(makeDetection({ confidence: 1 }), makeContext())).toBe(true)
    expect(filter.apply(makeDetection({ confidence: 0.999 }), makeContext())).toBe(false)
  })
})

describe('createSeasonalFilter', () => {
  it('高峰时段要求 confidence > 0.8（严格大于）', () => {
    const filter = createSeasonalFilter({ peakHours: [9, 10, 11] })
    const ctx = makeContext({ timeOfDay: 10 })
    expect(filter.apply(makeDetection({ confidence: 0.85 }), ctx)).toBe(true)
    // 0.8 恰为阈值：严格 > 不通过
    expect(filter.apply(makeDetection({ confidence: 0.8 }), ctx)).toBe(false)
  })

  it('非高峰、非周末时直接放行（低置信亦放行）', () => {
    const filter = createSeasonalFilter({ peakHours: [9, 10, 11], weekendEffect: true })
    const ctx = makeContext({ timeOfDay: 3, dayOfWeek: 2 })
    expect(filter.apply(makeDetection({ confidence: 0.1 }), ctx)).toBe(true)
  })

  it('周末效应开启时周六/周日要求 confidence > 0.75', () => {
    const filter = createSeasonalFilter({ weekendEffect: true })
    expect(
      filter.apply(makeDetection({ confidence: 0.76 }), makeContext({ dayOfWeek: 6 }))
    ).toBe(true)
    expect(
      filter.apply(makeDetection({ confidence: 0.75 }), makeContext({ dayOfWeek: 0 }))
    ).toBe(false)
  })

  it('周末效应未开启时周末直接放行', () => {
    const filter = createSeasonalFilter({ weekendEffect: false })
    const ctx = makeContext({ dayOfWeek: 6 })
    expect(filter.apply(makeDetection({ confidence: 0.1 }), ctx)).toBe(true)
  })

  it('高峰优先于周末：高峰时段用 0.8 而非周末的 0.75', () => {
    const filter = createSeasonalFilter({ peakHours: [10], weekendEffect: true })
    const ctx = makeContext({ timeOfDay: 10, dayOfWeek: 6 })
    // 0.77 满足周末阈值但不满足高峰阈值
    expect(filter.apply(makeDetection({ confidence: 0.77 }), ctx)).toBe(false)
  })

  it('空配置时恒放行', () => {
    const filter = createSeasonalFilter({})
    const ctx = makeContext({ timeOfDay: 10, dayOfWeek: 6 })
    expect(filter.apply(makeDetection({ confidence: 0 }), ctx)).toBe(true)
  })
})

describe('createSystemLoadFilter', () => {
  const filter = createSystemLoadFilter({ cpu: 80, memory: 80 })

  it('无系统负载信息时放行', () => {
    expect(filter.apply(makeDetection({ confidence: 0.1 }), makeContext())).toBe(true)
  })

  it('负载低于阈值时放行', () => {
    const ctx = makeContext({ systemLoad: { cpu: 50, memory: 50, network: 10 } })
    expect(filter.apply(makeDetection({ confidence: 0.1 }), ctx)).toBe(true)
  })

  it('负载恰等于阈值时放行（> 为触发条件）', () => {
    const ctx = makeContext({ systemLoad: { cpu: 80, memory: 80, network: 0 } })
    expect(filter.apply(makeDetection({ confidence: 0.1 }), ctx)).toBe(true)
  })

  it('CPU 越阈时要求 confidence > 0.85', () => {
    const ctx = makeContext({ systemLoad: { cpu: 81, memory: 10, network: 0 } })
    expect(filter.apply(makeDetection({ confidence: 0.86 }), ctx)).toBe(true)
    expect(filter.apply(makeDetection({ confidence: 0.85 }), ctx)).toBe(false)
  })

  it('内存越阈同样要求 confidence > 0.85（OR 触发）', () => {
    const ctx = makeContext({ systemLoad: { cpu: 10, memory: 99, network: 0 } })
    expect(filter.apply(makeDetection({ confidence: 0.5 }), ctx)).toBe(false)
  })
})

describe('createTrendFilter', () => {
  const rising = Array.from({ length: 10 }, (_, i) => ({ timestamp: i, value: 10 + i })) // +1/步
  const falling = Array.from({ length: 10 }, (_, i) => ({ timestamp: i, value: 50 - i })) // -1/步
  const flat = Array.from({ length: 10 }, (_, i) => ({ timestamp: i, value: 50 }))

  it('历史不足 windowSize 时直接放行', () => {
    const filter = createTrendFilter(10)
    const ctx = makeContext({ metricHistory: rising.slice(0, 9) })
    expect(filter.apply(makeDetection({ confidence: 0.1 }), ctx)).toBe(true)
  })

  it('上升趋势且值高于均值时要求 confidence > 0.8', () => {
    const filter = createTrendFilter(10)
    const ctx = makeContext({ metricHistory: rising })
    // detection.value=90 > baseline.mean=50
    expect(filter.apply(makeDetection({ confidence: 0.9 }), ctx)).toBe(true)
    expect(filter.apply(makeDetection({ confidence: 0.8 }), ctx)).toBe(false)
  })

  it('上升趋势但值不高于均值时放行（趋势方向不匹配）', () => {
    const filter = createTrendFilter(10)
    const ctx = makeContext({ metricHistory: rising })
    expect(filter.apply(makeDetection({ confidence: 0.1, value: 40 }), ctx)).toBe(true)
  })

  it('下降趋势且值低于均值时要求 confidence > 0.8', () => {
    const filter = createTrendFilter(10)
    const ctx = makeContext({ metricHistory: falling })
    expect(filter.apply(makeDetection({ confidence: 0.9, value: 30 }), ctx)).toBe(true)
    expect(filter.apply(makeDetection({ confidence: 0.5, value: 30 }), ctx)).toBe(false)
  })

  it('下降趋势但值不低于均值时放行', () => {
    const filter = createTrendFilter(10)
    const ctx = makeContext({ metricHistory: falling })
    expect(filter.apply(makeDetection({ confidence: 0.1, value: 60 }), ctx)).toBe(true)
  })

  it('水平趋势（trend=0）直接放行', () => {
    const filter = createTrendFilter(10)
    const ctx = makeContext({ metricHistory: flat })
    expect(filter.apply(makeDetection({ confidence: 0.1, value: 90 }), ctx)).toBe(true)
  })

  it('仅取最近 windowSize 个点计算趋势', () => {
    const filter = createTrendFilter(3)
    // 前段为陡降、末 3 点为上升；应按末 3 点（上升）判定
    const history = [
      { timestamp: 0, value: 100 },
      { timestamp: 1, value: 90 },
      { timestamp: 2, value: 80 },
      { timestamp: 3, value: 81 },
      { timestamp: 4, value: 82 },
    ]
    const ctx = makeContext({ metricHistory: history })
    // 上升趋势 + value 90 > mean 50 → 需 >0.8
    expect(filter.apply(makeDetection({ confidence: 0.5 }), ctx)).toBe(false)
  })

  it('windowSize=1 时历史长度 1 亦放行（分母为 0 不进入趋势分支）', () => {
    const filter = createTrendFilter(1)
    const ctx = makeContext({ metricHistory: [{ timestamp: 0, value: 10 }] })
    expect(filter.apply(makeDetection({ confidence: 0.1 }), ctx)).toBe(true)
  })
})

describe('CompositeFilter', () => {
  it('空组合器 apply 恒为 true（every 对空数组）', () => {
    const composite = new CompositeFilter()
    expect(composite.apply(makeDetection(), makeContext())).toBe(true)
    expect(composite.applyWithDetails(makeDetection(), makeContext())).toEqual({
      passed: true,
      failedFilters: [],
    })
  })

  it('全部通过时 passed=true 且无失败项', () => {
    const composite = new CompositeFilter()
    composite.addFilter(createConfidenceFilter(0.5))
    composite.addFilter(createConfidenceFilter(0.9))
    expect(composite.apply(makeDetection({ confidence: 0.95 }), makeContext())).toBe(true)
    expect(composite.applyWithDetails(makeDetection({ confidence: 0.95 }), makeContext())).toEqual({
      passed: true,
      failedFilters: [],
    })
  })

  it('任一失败则 apply=false，applyWithDetails 按加入顺序列出全部失败名', () => {
    const composite = new CompositeFilter()
    composite.addFilter(createConfidenceFilter(0.99)) // 失败
    composite.addFilter(createConfidenceFilter(0.1)) // 通过
    composite.addFilter(createSystemLoadFilter({ cpu: 0, memory: 0 })) // 高负载且低置信 → 失败
    const ctx = makeContext({ systemLoad: { cpu: 50, memory: 50, network: 0 } })
    const detection = makeDetection({ confidence: 0.5 })

    expect(composite.apply(detection, ctx)).toBe(false)
    expect(composite.applyWithDetails(detection, ctx)).toEqual({
      passed: false,
      failedFilters: ['confidence', 'system-load'],
    })
  })

  it('addFilter 后立即生效（无缓存）', () => {
    const composite = new CompositeFilter()
    const detection = makeDetection({ confidence: 0.5 })
    expect(composite.apply(detection, makeContext())).toBe(true)
    composite.addFilter(createConfidenceFilter(0.9))
    expect(composite.apply(detection, makeContext())).toBe(false)
  })
})

describe('createDefaultFilters', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('返回 CompositeFilter 且空上下文低置信检测被 confidence 拦截', () => {
    const composite = createDefaultFilters({ cooldownMs: 5_000, minConfidence: 0.7 })
    expect(composite).toBeInstanceOf(CompositeFilter)
    expect(composite.apply(makeDetection({ confidence: 0.5 }), makeContext())).toBe(false)
  })

  it('高峰时段由 seasonal 以 0.8 阈值拦截（confidence 0.75 在阈值下）', () => {
    const composite = createDefaultFilters({ cooldownMs: 5_000, minConfidence: 0.7 })
    const ctx = makeContext({ timeOfDay: 10, dayOfWeek: 2 })
    expect(composite.applyWithDetails(makeDetection({ confidence: 0.75 }), ctx)).toEqual({
      passed: false,
      failedFilters: ['seasonal'],
    })
  })

  it('同指标冷却窗内被 cooldown 拦截（与 confidence 同时失败时两者均列出）', () => {
    const composite = createDefaultFilters({ cooldownMs: 5_000, minConfidence: 0.7 })
    const recent = makeDetection({ confidence: 0.9, detectedAt: 999_999 })
    const ctx = makeContext({ recentDetections: [recent] })
    // confidence 与 seasonal 均通过，仅 cooldown 失败
    expect(composite.applyWithDetails(makeDetection({ confidence: 0.9 }), ctx)).toEqual({
      passed: false,
      failedFilters: ['cooldown'],
    })
  })

  it('周末低流量时 seasonal 以 0.75 拦截 0.74 置信', () => {
    const composite = createDefaultFilters({ cooldownMs: 5_000, minConfidence: 0.7 })
    const ctx = makeContext({ timeOfDay: 3, dayOfWeek: 6 })
    expect(composite.applyWithDetails(makeDetection({ confidence: 0.74 }), ctx).failedFilters).toContain(
      'seasonal'
    )
  })
})
