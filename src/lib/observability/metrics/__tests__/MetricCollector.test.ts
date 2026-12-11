/**
 * MetricCollector 单元测试（零覆盖补测）
 *
 * 覆盖：注册/注销、计数器、计时器、gauge、直方图分位、标签维度、
 *       快照与重置、容量上限裁剪、聚合查询。
 *
 * 真实引用生产实现 @/lib/observability/metrics/MetricCollector
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  MetricCollector,
  getMetricCollector,
  initMetricCollector,
} from '@/lib/observability/metrics/MetricCollector'
import { MetricType } from '@/lib/observability/types'

describe('MetricCollector —— 注册与定义管理', () => {
  let collector: MetricCollector

  beforeEach(() => {
    collector = new MetricCollector()
  })

  it('register 后 has() 为 true，getDefinitions() 返回定义', () => {
    collector.register({ name: 'req_total', type: MetricType.COUNTER, description: 'd' })
    expect(collector.has('req_total')).toBe(true)
    expect(collector.getDefinitions()).toHaveLength(1)
    expect(collector.getDefinitions()[0].name).toBe('req_total')
  })

  it('registerAll 批量注册多个指标', () => {
    collector.registerAll([
      { name: 'a', type: MetricType.COUNTER },
      { name: 'b', type: MetricType.GAUGE },
    ])
    expect(collector.getDefinitions().map(d => d.name).sort()).toEqual(['a', 'b'])
  })

  it('重复注册同名指标会覆盖并给出警告', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    collector.register({ name: 'dup', type: MetricType.COUNTER })
    collector.register({ name: 'dup', type: MetricType.GAUGE })
    expect(warn).toHaveBeenCalled()
    expect(collector.getDefinitions()).toHaveLength(1)
    expect(collector.getDefinitions()[0].type).toBe(MetricType.GAUGE)
    warn.mockRestore()
  })

  it('unregister 删除指标，返回删除结果', () => {
    collector.register({ name: 'x', type: MetricType.COUNTER })
    expect(collector.unregister('x')).toBe(true)
    expect(collector.unregister('x')).toBe(false)
    expect(collector.has('x')).toBe(false)
  })

  it('单例 initMetricCollector 每次返回新实例，getMetricCollector 懒初始化', () => {
    const a = initMetricCollector({ maxValuesPerMetric: 5 })
    const b = initMetricCollector()
    expect(a).not.toBe(b)
    expect(getMetricCollector()).toBeDefined()
  })
})

describe('MetricCollector —— 记录值', () => {
  let collector: MetricCollector

  beforeEach(() => {
    collector = new MetricCollector()
  })

  it('record 未注册指标时自动注册为 gauge', () => {
    collector.record('auto', 1)
    expect(collector.has('auto')).toBe(true)
    expect(collector.getDefinitions()[0].type).toBe(MetricType.GAUGE)
    expect(collector.getValue('auto')).toHaveLength(1)
  })

  it('increment 未注册指标时自动注册为 counter', () => {
    collector.increment('cnt')
    expect(collector.getDefinitions()[0].type).toBe(MetricType.COUNTER)
    expect(collector.getLatest('cnt')?.value).toBe(1)
  })

  it('increment 可带自定义增量与标签', () => {
    collector.increment('cnt', 5, { route: '/a' })
    const latest = collector.getLatest('cnt')
    expect(latest?.value).toBe(5)
    expect(latest?.tags).toEqual({ route: '/a' })
  })

  it('increment 作用在已注册的 gauge 上时纠正类型但保留历史值', () => {
    collector.register({ name: 'g', type: MetricType.GAUGE })
    collector.record('g', 10)
    collector.increment('g', 5)
    expect(collector.getDefinitions()[0].type).toBe(MetricType.COUNTER)
    // 历史值没有被 register() 清空
    expect(collector.getValue('g')).toHaveLength(2)
    expect(collector.getValue('g')[0].value).toBe(10)
  })

  it('gauge 作用在已注册的 counter 上时纠正类型但保留历史值', () => {
    collector.register({ name: 'c', type: MetricType.COUNTER })
    collector.record('c', 1)
    collector.gauge('c', 7)
    expect(collector.getDefinitions()[0].type).toBe(MetricType.GAUGE)
    expect(collector.getValue('c')).toHaveLength(2)
    expect(collector.getLatest('c')?.value).toBe(7)
  })

  it('observe 未注册指标时注册为 histogram 并记录观测值', () => {
    collector.observe('h', 0.5)
    expect(collector.getDefinitions()[0].type).toBe(MetricType.HISTOGRAM)
    expect(collector.getValue('h')[0].value).toBe(0.5)
  })

  it('observe 对已注册的非 histogram 指标会重建定义（历史被清空）', () => {
    collector.register({ name: 'c2', type: MetricType.COUNTER })
    collector.record('c2', 1)
    collector.observe('c2', 2)
    expect(collector.getDefinitions()[0].type).toBe(MetricType.HISTOGRAM)
    expect(collector.getValue('c2')).toHaveLength(1)
    expect(collector.getValue('c2')[0].value).toBe(2)
  })

  it('getValue / getLatest 对未注册指标返回空', () => {
    expect(collector.getValue('nope')).toEqual([])
    expect(collector.getLatest('nope')).toBeUndefined()
  })
})

describe('MetricCollector —— 计时器', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('startTimer 返回结束函数，耗时按 fake timer 计算', () => {
    const collector = new MetricCollector()
    vi.setSystemTime(1_000)
    const stop = collector.startTimer('latency')
    vi.setSystemTime(1_500)
    const duration = stop()
    expect(duration).toBe(500)
    expect(collector.getLatest('latency')?.value).toBe(500)
    expect(collector.getDefinitions()[0].type).toBe(MetricType.HISTOGRAM)
  })

  it('startTimer 携带标签时观测值带上标签', () => {
    const collector = new MetricCollector()
    vi.setSystemTime(0)
    const stop = collector.startTimer('latency', { route: '/x' })
    vi.setSystemTime(10)
    stop()
    expect(collector.getLatest('latency')?.tags).toEqual({ route: '/x' })
  })
})

describe('MetricCollector —— 标签维度', () => {
  let collector: MetricCollector

  beforeEach(() => {
    collector = new MetricCollector()
    collector.increment('hits', 1, { route: '/a', method: 'GET' })
    collector.increment('hits', 1, { route: '/b', method: 'POST' })
    collector.increment('hits', 1, { route: '/a', method: 'GET' })
  })

  it('getValue 按标签过滤', () => {
    expect(collector.getValue('hits', { route: '/a' })).toHaveLength(2)
    expect(collector.getValue('hits', { route: '/a', method: 'GET' })).toHaveLength(2)
    expect(collector.getValue('hits', { route: '/zzz' })).toHaveLength(0)
  })

  it('getLatest 支持标签过滤', () => {
    expect(collector.getLatest('hits', { route: '/b' })?.tags?.route).toBe('/b')
  })

  it('aggregate 按标签过滤后只统计命中样本', () => {
    const agg = collector.aggregate('hits', { tags: { route: '/a' } })
    expect(agg?.count).toBe(2)
    expect(agg?.sum).toBe(2)
    expect(agg?.avg).toBe(1)
    expect(agg?.tags).toEqual({ route: '/a' })
  })

  it('标签为空的样本不匹配任何过滤标签', () => {
    const c2 = new MetricCollector()
    c2.record('noTag', 1)
    expect(c2.getValue('noTag', { k: 'v' })).toHaveLength(0)
  })
})

describe('MetricCollector —— 聚合与分位', () => {
  let collector: MetricCollector

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    collector = new MetricCollector()
    for (let i = 1; i <= 10; i++) {
      collector.observe('dur', i)
      vi.setSystemTime(1_000_000 + i * 1000)
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('aggregate 返回 count/sum/min/max/avg', () => {
    const agg = collector.aggregate('dur')
    expect(agg?.count).toBe(10)
    expect(agg?.sum).toBe(55)
    expect(agg?.min).toBe(1)
    expect(agg?.max).toBe(10)
    expect(agg?.avg).toBe(5.5)
  })

  it('aggregate 返回 p50/p95/p99 分位', () => {
    const agg = collector.aggregate('dur')
    expect(agg?.p50).toBe(5)
    expect(agg?.p95).toBe(10)
    expect(agg?.p99).toBe(10)
  })

  it('aggregate 对未注册指标返回 undefined', () => {
    expect(collector.aggregate('missing')).toBeUndefined()
  })

  it('aggregate 对空结果（标签不命中）返回 undefined', () => {
    expect(collector.aggregate('dur', { tags: { x: 'y' } })).toBeUndefined()
  })

  it('aggregate 支持时间范围过滤（闭区间）', () => {
    const values = collector.getValue('dur')
    const start = values[2].timestamp
    const end = values[4].timestamp
    const agg = collector.aggregate('dur', { timeRange: { start, end } })
    expect(agg?.count).toBe(3)
  })

  it('aggregate 支持 Date 形式的时间范围', () => {
    const values = collector.getValue('dur')
    const start = new Date(values[0].timestamp)
    const end = new Date(values[1].timestamp)
    const agg = collector.aggregate('dur', { timeRange: { start, end } })
    expect(agg?.count).toBe(2)
  })

  it('query 返回全部指标的聚合结果', () => {
    collector.increment('other')
    const results = collector.query({})
    expect(results.map(r => r.name).sort()).toEqual(['dur', 'other'])
  })

  it('query 按 names 过滤', () => {
    const results = collector.query({ names: ['dur'] })
    expect(results).toHaveLength(1)
    expect(results[0].name).toBe('dur')
  })

  it('query 按 tags 过滤后无命中返回空数组', () => {
    expect(collector.query({ names: ['dur'], tags: { nope: '1' } })).toHaveLength(0)
  })
})

describe('MetricCollector —— 容量上限与重置', () => {
  it('超过 maxValuesPerMetric 时裁剪为最新值', () => {
    const collector = new MetricCollector({ maxValuesPerMetric: 3 })
    for (let i = 1; i <= 5; i++) {
      collector.record('m', i)
    }
    const values = collector.getValue('m')
    expect(values).toHaveLength(3)
    expect(values.map(v => v.value)).toEqual([3, 4, 5])
  })

  it('clear(name) 只清空指定指标的值', () => {
    const collector = new MetricCollector()
    collector.record('a', 1)
    collector.record('b', 2)
    collector.clear('a')
    expect(collector.getValue('a')).toHaveLength(0)
    expect(collector.getValue('b')).toHaveLength(1)
  })

  it('clear() 清空所有指标的值但保留定义', () => {
    const collector = new MetricCollector()
    collector.record('a', 1)
    collector.record('b', 2)
    collector.clear()
    expect(collector.getValue('a')).toHaveLength(0)
    expect(collector.getValue('b')).toHaveLength(0)
    expect(collector.getDefinitions()).toHaveLength(2)
  })

  it('clear 对未注册指标不抛错', () => {
    const collector = new MetricCollector()
    expect(() => collector.clear('nope')).not.toThrow()
  })

  it('getStats 返回注册数与采集数', () => {
    const collector = new MetricCollector()
    collector.record('a', 1)
    collector.record('a', 2)
    collector.record('b', 3)
    const stats = collector.getStats()
    expect(stats.registeredCount).toBe(2)
    expect(stats.collectedCount).toBe(3)
    expect(stats.totalSize).toBe(3)
  })
})
