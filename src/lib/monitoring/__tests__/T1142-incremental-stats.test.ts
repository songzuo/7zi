/**
 * T1142 — IncrementalStats 修复专项测试
 * (D1 环形缓冲内存上限 / D2 百分位排序缓存与时间序 / D3 统计口径 / reset)
 */
import { describe, it, expect } from 'vitest'
import {
  IncrementalStats,
  calculateMean,
  calculateStdDev,
} from '../optimized-anomaly-detector'

describe('T1142 IncrementalStats 环形缓冲 (D1)', () => {
  it('写入远超 maxValues 后窗口长度永不超上限，且保留最近窗口', () => {
    const stats = new IncrementalStats(5)
    for (let i = 1; i <= 1000; i++) {
      stats.add(i)
      expect(stats.getWindowSize()).toBeLessThanOrEqual(5)
    }
    expect(stats.getCount()).toBe(1000)
    expect(stats.getWindowValues()).toEqual([996, 997, 998, 999, 1000])
    // 全量口径不受窗口截断影响
    expect(stats.getMean()).toBeCloseTo(500.5, 10)
    expect(stats.getMin()).toBe(1)
    expect(stats.getMax()).toBe(1000)
  })

  it('maxValues=0 时不保留任何窗口值，但全量统计仍正常', () => {
    const stats = new IncrementalStats(0)
    stats.add(3)
    stats.add(5)
    expect(stats.getWindowSize()).toBe(0)
    expect(stats.getPercentile(50)).toBe(0)
    expect(stats.getCount()).toBe(2)
    expect(stats.getMean()).toBe(4)
  })

  it('默认上限 1000：写入 2500 条后窗口恰为最近 1000 条', () => {
    const stats = new IncrementalStats()
    for (let i = 1; i <= 2500; i++) stats.add(i)
    expect(stats.getWindowSize()).toBe(1000)
    expect(stats.getWindowValues()[0]).toBe(1501)
    expect(stats.getWindowValues()[999]).toBe(2500)
  })
})

describe('T1142 IncrementalStats 百分位缓存与时间序 (D2)', () => {
  it('多次调用 getPercentile 结果稳定，且不改变窗口时间序', () => {
    const stats = new IncrementalStats(10)
    for (const v of [5, 1, 9, 3, 7]) stats.add(v)

    const first = [stats.getPercentile(50), stats.getPercentile(90), stats.getPercentile(100)]
    const second = [stats.getPercentile(50), stats.getPercentile(90), stats.getPercentile(100)]
    expect(second).toEqual(first)
    expect(first).toEqual([5, 9, 9])
    // 旧实现会就地 sort 打乱插入序；修复后时间序保持原样
    expect(stats.getWindowValues()).toEqual([5, 1, 9, 3, 7])
  })

  it('写入后排序缓存失效，百分位反映新窗口', () => {
    const stats = new IncrementalStats(3)
    stats.add(1)
    stats.add(2)
    stats.add(3)
    expect(stats.getPercentile(100)).toBe(3)

    stats.add(100) // 窗口变 [2,3,100]
    expect(stats.getPercentile(100)).toBe(100)
    expect(stats.getPercentile(50)).toBe(3)
    expect(stats.getWindowValues()).toEqual([2, 3, 100])
  })
})

describe('T1142 IncrementalStats reset (D3)', () => {
  it('reset 后窗口/排序缓存/全量统计全部归零', () => {
    const stats = new IncrementalStats(3)
    for (let i = 1; i <= 10; i++) stats.add(i)
    expect(stats.getPercentile(50)).toBe(9) // 先填充排序缓存

    stats.reset()
    expect(stats.getCount()).toBe(0)
    expect(stats.getMean()).toBe(0)
    expect(stats.getStdDev()).toBe(0)
    expect(stats.getMin()).toBe(0)
    expect(stats.getMax()).toBe(0)
    expect(stats.getPercentile(50)).toBe(0)
    expect(stats.getWindowSize()).toBe(0)
    expect(stats.getWindowValues()).toEqual([])

    // reset 后可重新累积，旧缓存不得污染
    stats.add(42)
    expect(stats.getCount()).toBe(1)
    expect(stats.getMean()).toBe(42)
    expect(stats.getPercentile(100)).toBe(42)
    expect(stats.getWindowValues()).toEqual([42])
  })
})

describe('T1142 IncrementalStats 方差口径对齐 (D3)', () => {
  it('getMean/getStdDev（总体方差，除以 n）与模块导出 calculateMean/calculateStdDev 一致', () => {
    const values = [2, 4, 4, 4, 5, 5, 7, 9]
    const stats = new IncrementalStats(100)
    values.forEach((v) => stats.add(v))

    expect(stats.getMean()).toBeCloseTo(calculateMean(values), 10)
    expect(stats.getStdDev()).toBeCloseTo(calculateStdDev(values), 10)
    expect(stats.getStdDev()).toBeCloseTo(2, 10) // 总体标准差（非样本方差 2.138…）
  })

  it('窗口截断后全量口径仍与导出函数对全量序列的结果一致，百分位仅用窗口', () => {
    const stats = new IncrementalStats(2)
    const values = [1, 2, 3, 4, 5, 6]
    values.forEach((v) => stats.add(v))

    expect(stats.getMean()).toBeCloseTo(calculateMean(values), 10)
    expect(stats.getStdDev()).toBeCloseTo(calculateStdDev(values), 10)
    // 百分位基于最近窗口 [5,6]，与全量序列的 p50(3) 不同——口径差异已在类注释声明
    expect(stats.getPercentile(50)).toBe(5)
    expect(stats.getPercentile(100)).toBe(6)
  })
})
