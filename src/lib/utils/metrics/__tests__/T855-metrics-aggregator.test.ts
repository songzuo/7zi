/**
 * T855 metrics/aggregator boundary tests
 * Division vs T537 (aggregator.test.ts): T537 covers happy paths (basic
 * sum/avg/median/percentile/stddev/minMax/aggregate/zScore, empty arrays,
 * interpolation midpoint, default-export presence).
 * T855 focuses on uncovered boundaries: null/undefined inputs, NumericArray-like
 * objects, single-element & constant arrays, out-of-range percentile keys in
 * `percentiles` (original p preserved as Map key), interpolate extremes,
 * precomputed-mean quirks in standardDeviation/variance, default threshold,
 * stdDev=0 anomaly path, negative z-scores, custom thresholds, identity of
 * default-export members.
 */
import { describe, it, expect } from 'vitest'
import {
  sum, average, median, percentile, percentiles,
  standardDeviation, variance, minMaxRange, aggregate,
  zScore, isAnomalyZScore,
} from '../aggregator'
import MetricsAggregator from '../aggregator'

const asArray = (v: unknown) => v as number[]
const like = (arr: number[]) => {
  const o: Record<number, number> & { length: number } = { length: arr.length }
  arr.forEach((v, i) => { o[i] = v })
  return o
}

describe('T855 null/undefined inputs (falsy guard)', () => {
  it('sum/average/median null|undefined => 0', () => {
    expect(sum(asArray(null))).toBe(0)
    expect(sum(asArray(undefined))).toBe(0)
    expect(average(asArray(null))).toBe(0)
    expect(median(asArray(undefined))).toBe(0)
  })
  it('percentile null => 0 in both modes', () => {
    expect(percentile(asArray(null), 50)).toBe(0)
    expect(percentile(asArray(null), 50, { interpolate: true })).toBe(0)
  })
  it('percentiles null => every requested p maps to 0', () => {
    const m = percentiles(asArray(null), [0, 50, 100])
    expect(m.size).toBe(3)
    expect([...m.values()]).toEqual([0, 0, 0])
  })
  it('standardDeviation/variance null => zeros / 0, meanValue ignored on empty', () => {
    expect(standardDeviation(asArray(null))).toEqual({ population: 0, sample: 0, variance: 0, mean: 0 })
    // Quirk: early return ignores a supplied meanValue
    expect(standardDeviation([], 99).mean).toBe(0)
    expect(variance(asArray(undefined))).toBe(0)
  })
  it('minMaxRange/aggregate null => zero objects', () => {
    expect(minMaxRange(asArray(null))).toEqual({ min: 0, max: 0, range: 0 })
    expect(aggregate(asArray(undefined))).toEqual({ count: 0, sum: 0, min: 0, max: 0, avg: 0, range: 0 })
  })
})

describe('T855 NumericArray-like objects', () => {
  it('sum/average accept array-like', () => {
    expect(sum(like([1, 2, 3]))).toBe(6)
    expect(average(like([2, 4]))).toBe(3)
  })
  it('median/percentile accept array-like without needing a real array', () => {
    expect(median(like([3, 1, 2]))).toBe(2)
    expect(percentile(like([10, 20, 30]), 50)).toBe(20)
  })
  it('aggregate/minMaxRange accept array-like', () => {
    expect(aggregate(like([-1, 1]))).toEqual({ count: 2, sum: 0, min: -1, max: 1, avg: 0, range: 2 })
    expect(minMaxRange(like([5, 5, 5]))).toEqual({ min: 5, max: 5, range: 0 })
  })
})

describe('T855 sum/average/median boundaries', () => {
  it('single element: sum=average=median=value', () => {
    expect(sum([42])).toBe(42)
    expect(average([42])).toBe(42)
    expect(median([42])).toBe(42)
  })
  it('all-negative arrays', () => {
    expect(sum([-1, -2, -3])).toBe(-6)
    expect(average([-2, -4])).toBe(-3)
    expect(median([-3, -1, -2])).toBe(-2)
  })
  it('median two elements averages them; duplicates stable', () => {
    expect(median([10, 20])).toBe(15)
    expect(median([2, 2, 2, 2])).toBe(2)
  })
  it('median unsorted even count sorts numerically (not lexicographically)', () => {
    // numeric sort: [1,9,10,100] -> (9+10)/2=9.5 ; lexicographic would differ
    expect(median([100, 1, 10, 9])).toBe(9.5)
  })
  it('sum propagates NaN (no sanitisation)', () => {
    expect(Number.isNaN(sum([1, NaN, 2]))).toBe(true)
    expect(Number.isNaN(average([NaN]))).toBe(true)
  })
  it('average of zeros is 0, fractional mean exact', () => {
    expect(average([0, 0, 0])).toBe(0)
    expect(average([1, 2])).toBe(1.5)
  })
})

describe('T855 percentile boundaries', () => {
  const data = [10, 20, 30, 40]
  it('nearest-rank: p=25 => first quartile element', () => {
    // ceil(0.25*4)-1 = 0 -> 10
    expect(percentile(data, 25)).toBe(10)
  })
  it('nearest-rank: fractional p rounds via ceil', () => {
    // ceil(0.26*4)-1 = ceil(1.04)-1 = 1 -> 20
    expect(percentile(data, 26)).toBe(20)
  })
  it('interpolate p=100 => max, p<0 clamps to min, p>100 clamps to max', () => {
    expect(percentile(data, 100, { interpolate: true })).toBe(40)
    expect(percentile(data, -50, { interpolate: true })).toBe(10)
    expect(percentile(data, 999, { interpolate: true })).toBe(40)
  })
  it('interpolate fractional rank interpolates linearly', () => {
    // rank=0.25*3=0.75 -> 10 + 0.75*(20-10)=17.5
    expect(percentile(data, 25, { interpolate: true })).toBe(17.5)
  })
  it('interpolate:false explicitly equals nearest-rank default', () => {
    expect(percentile(data, 50, { interpolate: false })).toBe(percentile(data, 50))
    expect(percentile(data, 50, {})).toBe(20)
  })
  it('single element: any p (both modes) returns that element', () => {
    expect(percentile([7], 0)).toBe(7)
    expect(percentile([7], 99)).toBe(7)
    expect(percentile([7], 99, { interpolate: true })).toBe(7)
    expect(percentile([7], 0, { interpolate: true })).toBe(7)
  })
  it('percentile does not mutate input (both modes)', () => {
    const arr = [40, 10, 30, 20]
    percentile(arr, 75); percentile(arr, 75, { interpolate: true })
    expect(arr).toEqual([40, 10, 30, 20])
  })
  it('percentiles: out-of-range p keeps original key but clamps value', () => {
    const m = percentiles([1, 2, 3], [-10, 150])
    // Quirk: Map keys are the *unclamped* ps
    expect(m.get(-10)).toBe(1)
    expect(m.get(150)).toBe(3)
    expect(m.has(0)).toBe(false)
  })
  it('percentiles: duplicate ps collapse in Map; empty ps => empty Map', () => {
    const m = percentiles([1, 2, 3, 4, 5], [50, 50, 50])
    expect(m.size).toBe(1)
    expect(m.get(50)).toBe(3)
    expect(percentiles([1, 2, 3], []).size).toBe(0)
  })
  it('percentiles unsorted input & p=0/p=100 extremes', () => {
    const m = percentiles([5, 1, 3], [0, 100])
    expect(m.get(0)).toBe(1)
    expect(m.get(100)).toBe(5)
  })
})

describe('T855 standardDeviation/variance boundaries', () => {
  it('constant array => variance/population/sample all 0, mean=value', () => {
    const r = standardDeviation([4, 4, 4, 4])
    expect(r).toEqual({ population: 0, sample: 0, variance: 0, mean: 4 })
  })
  it('two elements: sample uses n-1', () => {
    // mean 3, sq diffs 1+1=2, var=1, pop=1, sample=sqrt(2)
    const r = standardDeviation([2, 4])
    expect(r.variance).toBe(1)
    expect(r.population).toBe(1)
    expect(r.sample).toBeCloseTo(Math.SQRT2, 12)
  })
  it('precomputed meanValue=0 is honoured (not treated as missing)', () => {
    // mean forced 0: sq diffs 4+16=20, var=10
    const r = standardDeviation([2, 4], 0)
    expect(r.mean).toBe(0)
    expect(r.variance).toBe(10)
  })
  it('wrong precomputed mean inflates variance (no validation)', () => {
    const r = standardDeviation([2, 4], 100)
    expect(r.mean).toBe(100)
    expect(r.variance).toBe(((2 - 100) ** 2 + (4 - 100) ** 2) / 2)
  })
  it('variance honours precomputed mean and matches stddev variance', () => {
    expect(variance([2, 4], 3)).toBe(1)
    expect(variance([1, 2, 3], 2)).toBe(standardDeviation([1, 2, 3]).variance)
  })
  it('single element with precomputed mean != value: pop>0 but sample stays 0', () => {
    // Quirk: sample short-circuits to 0 when n==1 even if variance > 0
    const r = standardDeviation([5], 0)
    expect(r.variance).toBe(25)
    expect(r.population).toBe(5)
    expect(r.sample).toBe(0)
  })
  it('negative values stddev', () => {
    const r = standardDeviation([-2, -4])
    expect(r.mean).toBe(-3)
    expect(r.variance).toBe(1)
  })
})

describe('T855 minMaxRange/aggregate boundaries', () => {
  it('minMaxRange all-negative and descending input', () => {
    expect(minMaxRange([-9, -3, -7])).toEqual({ min: -9, max: -3, range: 6 })
    expect(minMaxRange([9, 5, 1])).toEqual({ min: 1, max: 9, range: 8 })
  })
  it('aggregate single element: range 0, avg=value', () => {
    expect(aggregate([8])).toEqual({ count: 1, sum: 8, min: 8, max: 8, avg: 8, range: 0 })
  })
  it('aggregate all-negative / decimals', () => {
    const r = aggregate([-10, -20])
    expect(r).toEqual({ count: 2, sum: -30, min: -20, max: -10, avg: -15, range: 10 })
    expect(aggregate([0.5, 1.5]).avg).toBe(1)
  })
  it('aggregate count reflects length even with duplicates', () => {
    expect(aggregate([3, 3, 3]).count).toBe(3)
  })
})

describe('T855 zScore / isAnomalyZScore boundaries', () => {
  it('zScore at mean = 0; fractional result', () => {
    expect(zScore(70, 70, 5)).toBe(0)
    expect(zScore(72.5, 70, 5)).toBe(0.5)
  })
  it('zScore negative stdDev flips sign (no abs/guard)', () => {
    expect(zScore(75, 70, -5)).toBe(-1)
  })
  it('isAnomalyZScore default threshold is 3', () => {
    const at = isAnomalyZScore(80, 50, 10) // z=3
    expect(at.isAnomaly).toBe(true)
    expect(at.severity).toBe('warning')
    const below = isAnomalyZScore(79, 50, 10) // z=2.9
    expect(below.isAnomaly).toBe(false)
    expect(below.severity).toBe('normal')
  })
  it('isAnomalyZScore stdDev=0 => z=0, never anomaly (even far value)', () => {
    const r = isAnomalyZScore(9999, 0, 0)
    expect(r).toEqual({ isAnomaly: false, zScore: 0, severity: 'normal' })
  })
  it('negative deviation uses abs value for anomaly/severity', () => {
    const warn = isAnomalyZScore(20, 50, 10, 3) // z=-3
    expect(warn.zScore).toBe(-3)
    expect(warn.isAnomaly).toBe(true)
    expect(warn.severity).toBe('warning')
    const crit = isAnomalyZScore(-10, 50, 10, 3) // z=-6
    expect(crit.severity).toBe('critical')
  })
  it('exact 2*threshold boundary is critical; just below is warning', () => {
    expect(isAnomalyZScore(110, 50, 10, 3).severity).toBe('critical') // z=6
    expect(isAnomalyZScore(109, 50, 10, 3).severity).toBe('warning') // z=5.9
  })
  it('custom threshold scales both warning and critical bands', () => {
    // threshold 1: z=1.5 warning, z=2 critical
    expect(isAnomalyZScore(65, 50, 10, 1).severity).toBe('warning')
    expect(isAnomalyZScore(70, 50, 10, 1).severity).toBe('critical')
    expect(isAnomalyZScore(65, 50, 10, 1).isAnomaly).toBe(true)
  })
})

describe('T855 default export identity', () => {
  it('default-export members are identical references to named exports', () => {
    expect(MetricsAggregator.sum).toBe(sum)
    expect(MetricsAggregator.average).toBe(average)
    expect(MetricsAggregator.median).toBe(median)
    expect(MetricsAggregator.percentile).toBe(percentile)
    expect(MetricsAggregator.percentiles).toBe(percentiles)
    expect(MetricsAggregator.standardDeviation).toBe(standardDeviation)
    expect(MetricsAggregator.variance).toBe(variance)
    expect(MetricsAggregator.minMaxRange).toBe(minMaxRange)
    expect(MetricsAggregator.aggregate).toBe(aggregate)
    expect(MetricsAggregator.zScore).toBe(zScore)
    expect(MetricsAggregator.isAnomalyZScore).toBe(isAnomalyZScore)
  })
  it('default export has exactly the 11 known keys', () => {
    expect(Object.keys(MetricsAggregator).sort()).toEqual(
      ['aggregate', 'average', 'median', 'minMaxRange', 'percentile', 'percentiles',
       'standardDeviation', 'sum', 'variance', 'zScore', 'isAnomalyZScore'].sort()
    )
  })
})
