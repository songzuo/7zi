/**
 * T537 utils/metrics 聚合器测试
 * 覆盖：计数/求和/均值/中位数/分位/插值分位/标准差/方差/极值范围/聚合/Z-Score/异常检测
 */

import { describe, it, expect } from 'vitest'
import {
  sum,
  average,
  median,
  percentile,
  percentiles,
  standardDeviation,
  variance,
  minMaxRange,
  aggregate,
  zScore,
  isAnomalyZScore,
} from '../aggregator'
import MetricsAggregator from '../aggregator'

describe('T537 metrics - 求和 / 均值', () => {
  it('sum 计算总和', () => {
    expect(sum([1, 2, 3, 4, 5])).toBe(15)
  })

  it('sum 空数组返回 0', () => {
    expect(sum([])).toBe(0)
  })

  it('sum 支持负数与小数', () => {
    expect(sum([-1, 2.5, -0.5])).toBe(1)
  })

  it('average 计算均值', () => {
    expect(average([1, 2, 3, 4, 5])).toBe(3)
  })

  it('average 空数组返回 0', () => {
    expect(average([])).toBe(0)
  })

  it('average 不修改原数组', () => {
    const arr = [3, 1, 2]
    average(arr)
    expect(arr).toEqual([3, 1, 2])
  })
})

describe('T537 metrics - 中位数', () => {
  it('median 奇数个元素取中间值', () => {
    expect(median([1, 2, 3, 4, 5])).toBe(3)
  })

  it('median 偶数个元素取中间两值平均', () => {
    expect(median([1, 2, 3, 4])).toBe(2.5)
  })

  it('median 空数组返回 0', () => {
    expect(median([])).toBe(0)
  })

  it('median 不修改入参顺序', () => {
    const arr = [5, 1, 3]
    median(arr)
    expect(arr).toEqual([5, 1, 3])
  })
})

describe('T537 metrics - 分位数', () => {
  it('percentile 使用最近秩法', () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3)
    expect(percentile([1, 2, 3, 4, 5], 95)).toBe(5)
  })

  it('percentile p=0 返回最小值', () => {
    expect(percentile([1, 2, 3, 4, 5], 0)).toBe(1)
  })

  it('percentile p=100 返回最大值', () => {
    expect(percentile([1, 2, 3, 4, 5], 100)).toBe(5)
  })

  it('percentile p 超出 [0,100] 被钳制', () => {
    expect(percentile([1, 2, 3, 4, 5], -10)).toBe(1)
    expect(percentile([1, 2, 3, 4, 5], 150)).toBe(5)
  })

  it('percentile 空数组返回 0', () => {
    expect(percentile([], 50)).toBe(0)
  })

  it('percentile 插值模式返回线性插值结果', () => {
    expect(percentile([1, 2, 3, 4], 50, { interpolate: true })).toBe(2.5)
  })

  it('percentile 插值模式在整点位返回精确值', () => {
    expect(percentile([1, 2, 3, 4], 0, { interpolate: true })).toBe(1)
  })

  it('percentiles 一次返回多个分位', () => {
    const result = percentiles([1, 2, 3, 4, 5], [50, 90, 99])
    expect(result.get(50)).toBe(3)
    expect(result.get(90)).toBe(5)
    expect(result.get(99)).toBe(5)
  })

  it('percentiles 空数组时所有分位为 0', () => {
    const result = percentiles([], [50, 90])
    expect(result.get(50)).toBe(0)
    expect(result.get(90)).toBe(0)
  })

  it('percentiles 不修改入参顺序', () => {
    const arr = [3, 1, 2]
    percentiles(arr, [50])
    expect(arr).toEqual([3, 1, 2])
  })
})

describe('T537 metrics - 标准差 / 方差', () => {
  it('standardDeviation 返回总体/样本/方差/均值', () => {
    const r = standardDeviation([2, 4, 4, 4, 5, 5, 7, 9])
    expect(r.mean).toBe(5)
    expect(r.variance).toBe(4)
    expect(r.population).toBe(2)
    expect(r.sample).toBeCloseTo(2.138, 3)
  })

  it('standardDeviation 单元素样本标准差为 0', () => {
    const r = standardDeviation([5])
    expect(r.sample).toBe(0)
    expect(r.population).toBe(0)
  })

  it('standardDeviation 空数组返回全零', () => {
    expect(standardDeviation([])).toEqual({
      population: 0,
      sample: 0,
      variance: 0,
      mean: 0,
    })
  })

  it('standardDeviation 接受预计算均值', () => {
    expect(standardDeviation([2, 4], 3).mean).toBe(3)
  })

  it('variance 与 standardDeviation 的 variance 一致', () => {
    expect(variance([2, 4, 4, 4, 5, 5, 7, 9])).toBe(4)
  })

  it('variance 空数组返回 0', () => {
    expect(variance([])).toBe(0)
  })
})

describe('T537 metrics - 极值与整体聚合', () => {
  it('minMaxRange 返回最小/最大/极差', () => {
    expect(minMaxRange([1, 5, 3, 9, 2])).toEqual({ min: 1, max: 9, range: 8 })
  })

  it('minMaxRange 空数组返回全零', () => {
    expect(minMaxRange([])).toEqual({ min: 0, max: 0, range: 0 })
  })

  it('minMaxRange 单元素极差为 0', () => {
    expect(minMaxRange([7]).range).toBe(0)
  })

  it('aggregate 返回完整统计', () => {
    expect(aggregate([1, 2, 3, 4, 5])).toEqual({
      count: 5,
      sum: 15,
      min: 1,
      max: 5,
      avg: 3,
      range: 4,
    })
  })

  it('aggregate 空数组返回全零', () => {
    expect(aggregate([])).toEqual({
      count: 0,
      sum: 0,
      min: 0,
      max: 0,
      avg: 0,
      range: 0,
    })
  })

  it('aggregate 负值数组 min/max 正确', () => {
    const r = aggregate([-5, 0, 5])
    expect(r.min).toBe(-5)
    expect(r.max).toBe(5)
  })
})

describe('T537 metrics - Z-Score 与异常检测', () => {
  it('zScore 计算标准分数', () => {
    expect(zScore(75, 70, 5)).toBe(1)
    expect(zScore(65, 70, 5)).toBe(-1)
  })

  it('zScore 标准差为 0 时返回 0（防除零）', () => {
    expect(zScore(75, 70, 0)).toBe(0)
  })

  it('isAnomalyZScore 超过阈值判为异常', () => {
    // z = (100-50)/10 = 5 >= threshold(3) → 异常
    const r = isAnomalyZScore(100, 50, 10, 3)
    expect(r.isAnomaly).toBe(true)
    expect(r.zScore).toBe(5)
    expect(r.severity).toBe('warning')
  })

  it('isAnomalyZScore 达到 2 倍阈值为 critical', () => {
    // z = (110-50)/10 = 6 >= 2*3 → critical
    const r = isAnomalyZScore(110, 50, 10, 3)
    expect(r.isAnomaly).toBe(true)
    expect(r.severity).toBe('critical')
  })

  it('isAnomalyZScore 正常值不判为异常', () => {
    const r = isAnomalyZScore(52, 50, 10, 3)
    expect(r.isAnomaly).toBe(false)
    expect(r.severity).toBe('normal')
  })

  it('isAnomalyZScore 刚好触及阈值为 warning', () => {
    // z = (80-50)/10 = 3 == threshold(3) → 异常且 warning
    const r = isAnomalyZScore(80, 50, 10, 3)
    expect(r.isAnomaly).toBe(true)
    expect(r.severity).toBe('warning')
  })

  it('isAnomalyZScore 低于阈值不算异常', () => {
    // z = (70-50)/10 = 2 < 3
    const r = isAnomalyZScore(70, 50, 10, 3)
    expect(r.isAnomaly).toBe(false)
    expect(r.severity).toBe('normal')
  })
})

describe('T537 metrics - 默认导出聚合器', () => {
  it('默认导出包含全部聚合函数', () => {
    expect(typeof MetricsAggregator.sum).toBe('function')
    expect(typeof MetricsAggregator.average).toBe('function')
    expect(typeof MetricsAggregator.median).toBe('function')
    expect(typeof MetricsAggregator.percentile).toBe('function')
    expect(typeof MetricsAggregator.percentiles).toBe('function')
    expect(typeof MetricsAggregator.standardDeviation).toBe('function')
    expect(typeof MetricsAggregator.variance).toBe('function')
    expect(typeof MetricsAggregator.minMaxRange).toBe('function')
    expect(typeof MetricsAggregator.aggregate).toBe('function')
    expect(typeof MetricsAggregator.zScore).toBe('function')
    expect(typeof MetricsAggregator.isAnomalyZScore).toBe('function')
  })

  it('默认导出与具名导出行为一致', () => {
    expect(MetricsAggregator.percentile([1, 2, 3, 4, 5], 50)).toBe(
      percentile([1, 2, 3, 4, 5], 50)
    )
  })
})
