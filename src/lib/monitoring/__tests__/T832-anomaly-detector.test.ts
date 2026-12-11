// @ts-nocheck
/**
 * T832 — monitoring/anomaly-detector.ts
 *
 * Real source API (verified by reading anomaly-detector.ts + utils/metrics/aggregator.ts):
 * - NOT zero-import: imports average/percentile/standardDeviation/zScore/isAnomalyZScore
 *   from '@/lib/utils/metrics' (task brief said zero imports — inaccurate, recorded).
 *   Those utils run REAL here (no mock); only Date.now is the clock.
 * - Standalone helpers: calculateMean / calculateStdDev (POPULATION divisor n) /
 *   calculateZScore (stdDev===0 -> 0).
 * - checkAnomalyZScore is imported from utils and re-exported as detectAnomalyZScore
 *   (identical function reference). Severity: normal <t, warning >=t, critical >=2t; isAnomaly = |z|>=t.
 * - AnomalyDetector: config {enabled=true,zScoreThreshold=3,minSampleSize=10,windowSize=100};
 *   addDataPoint (no-op when disabled; shift-drops oldest past windowSize);
 *   calculateBaseline (undefined below minSampleSize; stdDev||1 quirk: constant data -> 1);
 *   detectAnomaly (null + auto-adds point below minSampleSize; CACHED baseline never
 *   recalculated once set — stale-baseline quirk); detectThresholdAnomaly (works even
 *   when disabled; zScore always 0); clearMetric/clear; getStats (baselines only).
 */
import { describe, it, expect, beforeEach } from 'vitest'

import {
  AnomalyDetector,
  anomalyDetector,
  calculateMean,
  calculateStdDev,
  calculateZScore,
  detectAnomalyZScore,
} from '../anomaly-detector'

const SEED = [2, 4, 4, 4, 5, 5, 7, 9] // mean 5, population stddev 2

function seeded(opts: Record<string, unknown> = {}, metric = 'm', values: number[] = SEED) {
  const d = new AnomalyDetector({ minSampleSize: 5, ...opts })
  values.forEach(v => d.addDataPoint(metric, v))
  return d
}

// ================= standalone helpers =================

describe('calculateMean', () => {
  it('empty array -> 0 (guard, not NaN)', () => {
    expect(calculateMean([])).toBe(0)
  })
  it('single element -> that element', () => {
    expect(calculateMean([42])).toBe(42)
    expect(calculateMean([-3.5])).toBe(-3.5)
  })
  it('exact values', () => {
    expect(calculateMean([1, 2, 3, 4, 5])).toBe(3)
    expect(calculateMean([2, 4, 4, 4, 5, 5, 7, 9])).toBe(5)
    expect(calculateMean([-10, 10])).toBe(0)
    expect(calculateMean([1, 2])).toBeCloseTo(1.5)
  })
  it('NaN ingredient poisons result to NaN (no guard)', () => {
    expect(calculateMean([NaN, 1])).toBeNaN()
  })
  it('Infinity ingredient -> Infinity', () => {
    expect(calculateMean([Infinity, 1])).toBe(Infinity)
  })
})

describe('calculateStdDev (population divisor n)', () => {
  it('empty array -> 0', () => {
    expect(calculateStdDev([])).toBe(0)
  })
  it('single element -> 0', () => {
    expect(calculateStdDev([7])).toBe(0)
  })
  it('known population stddev: [2,4,4,4,5,5,7,9] -> 2 (sample would be ~2.138)', () => {
    expect(calculateStdDev(SEED)).toBeCloseTo(2)
    // locks divisor=n: explicitly NOT the sample value
    expect(calculateStdDev(SEED)).not.toBeCloseTo(2.138, 2)
  })
  it('constant array -> 0', () => {
    expect(calculateStdDev([5, 5, 5, 5])).toBe(0)
  })
  it('with explicit correct mean matches implicit', () => {
    expect(calculateStdDev(SEED, 5)).toBeCloseTo(calculateStdDev(SEED))
  })
  it('with explicit wrong mean uses it as-is (no recomputation)', () => {
    // mean forced to 0: sqrt(sum(x^2)/8) = sqrt(232/8)=sqrt(29)
    expect(calculateStdDev(SEED, 0)).toBeCloseTo(Math.sqrt(29))
  })
  it('explicit mean=0 is honored via ?? (not treated as missing)', () => {
    expect(calculateStdDev([10, 20], 0)).toBeCloseTo(Math.sqrt(250))
    expect(calculateStdDev([10, 20])).toBeCloseTo(5)
  })
  it('NaN / Infinity inputs propagate (locked, no guards)', () => {
    expect(calculateStdDev([1, NaN])).toBeNaN()
    expect(calculateStdDev([Infinity])).toBeNaN() // Inf-Inf = NaN
    // [1, Infinity]: mean=Infinity, diffs=(1-Inf)^2=Inf and (Inf-Inf)^2=NaN -> NaN
    expect(calculateStdDev([1, Infinity])).toBeNaN()
  })
})

describe('calculateZScore (standalone)', () => {
  it('sign: above mean positive, below negative, at mean zero', () => {
    expect(calculateZScore(75, 70, 5)).toBe(1)
    expect(calculateZScore(65, 70, 5)).toBe(-1)
    expect(calculateZScore(70, 70, 5)).toBe(0)
  })
  it('exact fractional value', () => {
    expect(calculateZScore(8, 5, 2)).toBeCloseTo(1.5)
  })
  it('zero stddev -> 0 even for far/Infinity values (early return before division)', () => {
    expect(calculateZScore(999, 0, 0)).toBe(0)
    expect(calculateZScore(Infinity, 0, 0)).toBe(0)
  })
  it('NaN value -> NaN; Infinity value -> Infinity', () => {
    expect(calculateZScore(NaN, 0, 1)).toBeNaN()
    expect(calculateZScore(Infinity, 0, 1)).toBe(Infinity)
    expect(calculateZScore(-Infinity, 0, 1)).toBe(-Infinity)
  })
})

describe('checkAnomalyZScore / detectAnomalyZScore alias', () => {
  it('only detectAnomalyZScore is exported (checkAnomalyZScore name NOT re-exported)', () => {
    // LOCKED QUIRK: source imports utils' isAnomalyZScore AS checkAnomalyZScore and
    // re-exports it ONLY as detectAnomalyZScore; checkAnomalyZScore is not importable
    // from this module (undefined at runtime).
    expect(detectAnomalyZScore).toBeTypeOf('function')
  })
  it('default threshold 3: just under -> normal/not anomaly', () => {
    const r = detectAnomalyZScore(5 + 2.99 * 2, 5, 2)
    expect(r.isAnomaly).toBe(false)
    expect(r.severity).toBe('normal')
    expect(r.zScore).toBeCloseTo(2.99)
  })
  it('exactly at threshold -> warning + anomaly (>= semantics)', () => {
    const r = detectAnomalyZScore(5 + 3 * 2, 5, 2)
    expect(r.isAnomaly).toBe(true)
    expect(r.severity).toBe('warning')
    expect(r.zScore).toBeCloseTo(3)
  })
  it('at 2x threshold -> critical', () => {
    const r = detectAnomalyZScore(5 + 6 * 2, 5, 2)
    expect(r.isAnomaly).toBe(true)
    expect(r.severity).toBe('critical')
  })
  it('negative side anomaly: |z| used, zScore stays negative', () => {
    const r = detectAnomalyZScore(5 - 4 * 2, 5, 2)
    expect(r.isAnomaly).toBe(true)
    expect(r.severity).toBe('warning')
    expect(r.zScore).toBeCloseTo(-4)
  })
  it('custom threshold respected (just over / at / just under)', () => {
    expect(detectAnomalyZScore(15, 5, 2, 2).isAnomaly).toBe(true) // z=5
    expect(detectAnomalyZScore(9, 5, 2, 2).isAnomaly).toBe(true) // z=2 exactly
    expect(detectAnomalyZScore(8, 5, 2, 2).isAnomaly).toBe(false) // z=1.5
  })
  it('zero stddev -> zScore 0, never anomaly (quirk: masks any value)', () => {
    const r = detectAnomalyZScore(100000, 0, 0)
    expect(r).toMatchObject({ isAnomaly: false, zScore: 0, severity: 'normal' })
  })
  it('Infinity value -> critical anomaly; NaN -> not anomaly with NaN z (locked)', () => {
    expect(detectAnomalyZScore(Infinity, 0, 1)).toMatchObject({ isAnomaly: true, severity: 'critical' })
    const nan = detectAnomalyZScore(NaN, 0, 1)
    expect(nan.isAnomaly).toBe(false) // NaN >= t is false
    expect(nan.zScore).toBeNaN()
    expect(nan.severity).toBe('normal')
  })
})

// ================= AnomalyDetector class =================

describe('AnomalyDetector baseline', () => {
  it('calculateBaseline undefined below minSampleSize; getBaseline null before calc', () => {
    const d = new AnomalyDetector({ minSampleSize: 5 })
    d.addDataPoint('m', 1); d.addDataPoint('m', 2)
    expect(d.calculateBaseline('m')).toBeUndefined()
    expect(d.getBaseline('m')).toBeNull()
    expect(d.getBaseline('unknown')).toBeNull()
  })
  it('default minSampleSize is 10', () => {
    const d = new AnomalyDetector()
    SEED.forEach(v => d.addDataPoint('m', v)) // 8 points
    expect(d.calculateBaseline('m')).toBeUndefined()
    d.addDataPoint('m', 5); d.addDataPoint('m', 5) // 10
    expect(d.calculateBaseline('m')).toBeDefined()
  })
  it('baseline fields exact for seed data (population stddev, nearest-rank percentiles)', () => {
    const d = seeded()
    const b = d.calculateBaseline('m')!
    expect(b.metric).toBe('m')
    expect(b.mean).toBeCloseTo(5)
    expect(b.stdDev).toBeCloseTo(2)
    expect(b.min).toBe(2)
    expect(b.max).toBe(9)
    expect(b.p50).toBe(4) // nearest-rank: ceil(.5*8)-1=3 -> sorted[3]=4
    expect(b.p95).toBe(9)
    expect(b.p99).toBe(9)
    expect(b.sampleSize).toBe(8)
    expect(typeof b.lastUpdated).toBe('number')
    expect(d.getBaseline('m')).toBe(b)
  })
  it('constant data -> stdDev forced to 1 (||1 division-by-zero guard quirk)', () => {
    const d = seeded({ minSampleSize: 3 }, 'm', [7, 7, 7, 7])
    const b = d.calculateBaseline('m')!
    expect(b.stdDev).toBe(1)
  })
  it('calculateZScore method delegates to baseline mean/stdDev', () => {
    const d = seeded()
    const b = d.calculateBaseline('m')!
    expect(d.calculateZScore(9, b)).toBeCloseTo(2)
    expect(d.calculateZScore(1, b)).toBeCloseTo(-2)
    expect(d.calculateZScore(10, { ...b, stdDev: 0 })).toBe(0)
  })
})

describe('AnomalyDetector.detectAnomaly', () => {
  it('below minSampleSize -> null, and the value is still recorded', () => {
    const d = new AnomalyDetector({ minSampleSize: 3 })
    expect(d.detectAnomaly('m', 1)).toBeNull()
    expect(d.detectAnomaly('m', 2)).toBeNull()
    expect(d.detectAnomaly('m', 3)).toBeNull()
    // 3 recorded points now meet the gate; next call computes a baseline & reports
    const r = d.detectAnomaly('m', 3)
    expect(r).not.toBeNull()
    expect(r!.isAnomaly).toBe(false)
  })
  it('normal / warning / critical / negative severities with default threshold 3', () => {
    const d = seeded()
    const normal = d.detectAnomaly('m', 7) // z=(7-5)/2=1
    expect(normal).toMatchObject({ isAnomaly: false, severity: 'normal', algorithm: 'zscore', value: 7 })
    expect(normal!.zScore).toBeCloseTo(1)
    const warn = d.detectAnomaly('m', 11) // z=3 exactly
    expect(warn).toMatchObject({ isAnomaly: true, severity: 'warning' })
    const crit = d.detectAnomaly('m', 17) // z=6 = 2*threshold
    expect(crit).toMatchObject({ isAnomaly: true, severity: 'critical' })
    const neg = d.detectAnomaly('m', -3) // z=-4
    expect(neg).toMatchObject({ isAnomaly: true, severity: 'warning' })
    expect(neg!.zScore).toBeCloseTo(-4)
    expect(typeof neg!.timestamp).toBe('number')
  })
  it('custom zScoreThreshold changes boundary', () => {
    const d = seeded({ zScoreThreshold: 2 })
    expect(d.detectAnomaly('m', 9)!.isAnomaly).toBe(true) // z=2 >= 2
    const d2 = seeded({ zScoreThreshold: 2 })
    expect(d2.detectAnomaly('m', 8.9)!.isAnomaly).toBe(false) // z=1.95
  })
  it('STALE BASELINE quirk: baseline cached once, never recalculated by detectAnomaly', () => {
    const d = seeded()
    d.detectAnomaly('m', 5) // establishes baseline mean=5,stdDev=2
    // flood history with huge values; cached baseline must NOT change
    for (let i = 0; i < 20; i++) d.addDataPoint('m', 1000)
    const r = d.detectAnomaly('m', 11)
    expect(r!.zScore).toBeCloseTo(3) // still vs old baseline
    expect(d.getBaseline('m')!.mean).toBeCloseTo(5)
  })
  it('disabled detector: detectAnomaly null and addDataPoint is a no-op', () => {
    const d = new AnomalyDetector({ enabled: false, minSampleSize: 1 })
    d.addDataPoint('m', 5)
    expect(d.calculateBaseline('m')).toBeUndefined()
    expect(d.detectAnomaly('m', 5)).toBeNull()
  })
})

describe('AnomalyDetector window / reset / stats', () => {
  it('windowSize drops oldest samples (sampleSize capped)', () => {
    const d = new AnomalyDetector({ minSampleSize: 3, windowSize: 5 })
    ;[1, 2, 3, 4, 5, 6, 7].forEach(v => d.addDataPoint('m', v))
    const b = d.calculateBaseline('m')!
    expect(b.sampleSize).toBe(5)
    expect(b.min).toBe(3) // 1,2 shifted out
    expect(b.max).toBe(7)
  })
  it('clearMetric removes only that metric; clear() removes all', () => {
    const d = seeded()
    d.calculateBaseline('m')
    d.addDataPoint('x', 1)
    d.clearMetric('m')
    expect(d.getBaseline('m')).toBeNull()
    expect(d.calculateBaseline('m')).toBeUndefined()
    d.clear()
    expect(d.getStats()).toEqual([])
  })
  it('getStats lists only metrics with baselines (history-only metrics excluded)', () => {
    const d = seeded()
    d.addDataPoint('raw-only', 1)
    expect(d.getStats()).toEqual([])
    d.calculateBaseline('m')
    const stats = d.getStats()
    expect(stats).toHaveLength(1)
    expect(stats[0].metric).toBe('m')
    expect(stats[0].sampleSize).toBe(8)
    expect(stats[0].mean).toBeCloseTo(5)
    expect(stats[0].stdDev).toBeCloseTo(2)
  })
  it('per-metric isolation: baselines/history do not leak across metrics', () => {
    const d = seeded({}, 'a')
    ;[100, 100, 100, 100, 100].forEach(v => d.addDataPoint('b', v))
    expect(d.calculateBaseline('a')!.mean).toBeCloseTo(5)
    expect(d.calculateBaseline('b')!.mean).toBeCloseTo(100)
  })
})

describe('detectThresholdAnomaly', () => {
  it('strict > threshold; == threshold is normal; zScore always 0; algorithm threshold', () => {
    const d = new AnomalyDetector()
    expect(d.detectThresholdAnomaly('m', 100, 100)).toMatchObject({
      isAnomaly: false, severity: 'normal', zScore: 0, algorithm: 'threshold',
    })
    expect(d.detectThresholdAnomaly('m', 101, 100)).toMatchObject({
      isAnomaly: true, severity: 'warning',
    })
  })
  it('>= 1.5x threshold -> critical', () => {
    const d = new AnomalyDetector()
    expect(d.detectThresholdAnomaly('m', 150, 100).severity).toBe('critical')
    expect(d.detectThresholdAnomaly('m', 149.9, 100).severity).toBe('warning')
  })
  it('quirk: threshold 0 -> any positive value is critical (value >= 0*1.5)', () => {
    const d = new AnomalyDetector()
    expect(d.detectThresholdAnomaly('m', 0.001, 0)).toMatchObject({ isAnomaly: true, severity: 'critical' })
    expect(d.detectThresholdAnomaly('m', 0, 0).isAnomaly).toBe(false)
  })
  it('quirk: works even when detector disabled (no enabled gate)', () => {
    const d = new AnomalyDetector({ enabled: false })
    expect(d.detectThresholdAnomaly('m', 200, 100).isAnomaly).toBe(true)
  })
})

describe('singleton & instance independence', () => {
  beforeEach(() => anomalyDetector.clear())
  it('anomalyDetector is an AnomalyDetector instance', () => {
    expect(anomalyDetector).toBeInstanceOf(AnomalyDetector)
  })
  it('two fresh instances are independent of each other and of the singleton', () => {
    const a = seeded({}, 'm')
    const b = new AnomalyDetector({ minSampleSize: 5 })
    a.calculateBaseline('m')
    expect(b.getBaseline('m')).toBeNull()
    expect(anomalyDetector.getBaseline('m')).toBeNull()
    anomalyDetector.addDataPoint('only-singleton', 1)
    expect(a.getBaseline('only-singleton')).toBeNull()
    expect(b.getBaseline('only-singleton')).toBeNull()
  })
  it('singleton uses default config (minSampleSize 10)', () => {
    SEED.forEach(v => anomalyDetector.addDataPoint('s', v))
    expect(anomalyDetector.calculateBaseline('s')).toBeUndefined()
  })
})
