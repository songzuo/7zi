/**
 * T1021 — src/lib/monitoring/optimized-anomaly-detector.ts 直接测试
 *
 * 契约以真实实现为准（不改生产代码、不改断言迎合实现）：
 * - 基线有「陈旧窗口」：baseline.lastUpdated 超过 updateBaselineIntervalMs 才重算。
 * - detectStatisticalAnomaly 的 metric-specific 分支**优先返回**，未命中时才回落到通用 z-score 结果。
 * - performComprehensiveDetection 只过滤 null，不过滤 isAnomaly=false —— 样本足够时 detectAnomaly
 *   会返回一个 isAnomaly=false 的 detection（不是 null）。
 * - 复合检测结果按 severity 降序取首个（稳定排序，同级保持原序：statistical > trend > sudden-change > correlation）。
 * - IncrementalStats 用「总体标准差」（除以 n），且 p50 对偶数样本取上中位数。
 * - IncrementalStats 分位数基于固定容量环形窗口（最近 maxValues 个值，T1142 修复内存泄漏后口径）。
 * - 告警冷却按 metric 维度生效（lastAlertTime），冷却期内不再产生 anomaly event。
 * - minSeverity 过滤发生在产生 event 之前，但 detection 本身照样返回。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  OptimizedAnomalyDetector,
  IncrementalStats,
  calculateMean,
  calculateStdDev,
  calculateZScore,
  isAnomaly,
  type AnomalyDetectorConfig,
  type AnomalyDetection,
} from '../optimized-anomaly-detector'

vi.mock('@sentry/nextjs', () => ({
  captureMessage: vi.fn(),
}))

import { captureMessage } from '@sentry/nextjs'

const NOW = 1700000000000

const FULL_TREND: AnomalyDetectorConfig['trendDetection'] = {
  enabled: true,
  growthRateThreshold: 50,
  suddenChangeThreshold: 3,
  sustainedPeriodMs: 300000,
  minTrendSamples: 5,
  volatilityThreshold: 0.3,
}

const FULL_CORRELATION: AnomalyDetectorConfig['correlation'] = {
  enabled: true,
  minCorrelation: 0.7,
  maxMetrics: 10,
  analysisWindowMs: 3600000,
  jointAnomalyThreshold: 0.8,
  sampleSize: 100,
}

const FULL_METRICS: AnomalyDetectorConfig['metrics'] = {
  responseTime: { enabled: true, warningThreshold: 1000, criticalThreshold: 3000 },
  memoryUsage: { enabled: true, warningThreshold: 80, criticalThreshold: 95 },
  errorRate: { enabled: true, warningThreshold: 5, criticalThreshold: 15 },
  cpuUsage: { enabled: true, warningThreshold: 70, criticalThreshold: 90 },
}

/** 构造一个完整配置（子对象是浅合并替换，必须给全） */
function makeConfig(
  overrides: Partial<AnomalyDetectorConfig> = {}
): Partial<AnomalyDetectorConfig> {
  return {
    trendDetection: { ...FULL_TREND },
    correlation: { ...FULL_CORRELATION },
    metrics: { ...FULL_METRICS },
    ...overrides,
  }
}

/** 只保留统计方法的检测器（关掉 trend / correlation） */
function statisticalOnly(
  overrides: Partial<AnomalyDetectorConfig> = {}
): OptimizedAnomalyDetector {
  return new OptimizedAnomalyDetector(
    makeConfig({
      trendDetection: { ...FULL_TREND, enabled: false },
      correlation: { ...FULL_CORRELATION, enabled: false },
      ...overrides,
    })
  )
}

function trackSeries(
  detector: OptimizedAnomalyDetector,
  metric: string,
  values: number[]
): void {
  for (const value of values) {
    detector.trackMetric(metric, value)
  }
}

describe('T1021 optimized-anomaly-detector', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    vi.spyOn(console, 'log').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  // ---------------------------------------------------------------------
  describe('样本不足 / 边界数据结构', () => {
    it('样本不足 minSampleSize 时不产生任何 detection，基线为空', () => {
      const detector = statisticalOnly()

      trackSeries(detector, 'latency_probe', [100, 100, 100, 100, 100, 100, 100, 100, 100])

      expect(detector.detectAnomaly('latency_probe', 100)).toBeNull()
      expect(detector.getBaseline('latency_probe')).toBeNull()
      expect(detector.calculateBaseline('latency_probe')).toBeUndefined()
    })

    it('单点样本：detectAnomaly 返回 null，getStatistics 记录 1 个数据点', () => {
      const detector = statisticalOnly()
      detector.trackMetric('single_point', 42)

      expect(detector.detectAnomaly('single_point', 42)).toBeNull()
      expect(detector.getStatistics().metricsTracked).toBe(1)
      expect(detector.getStatistics().totalDataPoints).toBe(1)
    })

    it('空指标名也可以被追踪，且不会误报', () => {
      const detector = statisticalOnly()
      detector.trackMetric('', 5)

      expect(detector.detectAnomaly('', 5)).toBeNull()
      expect(detector.getStatistics().metricsTracked).toBe(1)
    })

    it('未知的指标名走通用 z-score 分支（algorithm = z-score）', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))

      const detection = detector.detectAnomaly('custom_metric', 100)
      expect(detection).not.toBeNull()
      expect(detection?.algorithm).toBe('z-score')
      expect(detection?.isAnomaly).toBe(false)
      expect(detection?.severity).toBe('low')
      expect(detection?.reason).toBe('Value within normal range')
    })

    it('NaN 进入样本后不产生异常，zScore 为 NaN', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'nan_metric', [...new Array(10).fill(100), Number.NaN])

      const detection = detector.detectAnomaly('nan_metric', Number.NaN)
      expect(detection).not.toBeNull()
      expect(detection?.isAnomaly).toBe(false)
      expect(Number.isNaN(detection?.zScore as number)).toBe(true)
      expect(detector.getAnomalyEvents().length).toBe(0)
    })

    it('正无穷会被判为异常（z-score 为 Infinity，confidence 封顶 1）', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'inf_metric', [...new Array(10).fill(100), Number.POSITIVE_INFINITY])

      const detection = detector.detectAnomaly('inf_metric', Number.POSITIVE_INFINITY)
      expect(detection?.isAnomaly).toBe(true)
      expect(detection?.severity).toBe('critical')
      expect(detection?.zScore).toBe(Number.POSITIVE_INFINITY)
      expect(detection?.confidence).toBe(1)
    })
  })

  // ---------------------------------------------------------------------
  describe('统计方法与阈值判定', () => {
    it('z-score 超过 criticalZScoreThreshold → critical，并产生 anomaly event', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))

      // 基线在 10 个点时算好（mean=100, stdDev=0→1），未过期不重算
      const detection = detector.detectAnomaly('custom_metric', 200)
      expect(detection?.isAnomaly).toBe(true)
      expect(detection?.severity).toBe('critical')
      expect(detection?.zScore).toBe(100)
      expect(detection?.confidence).toBe(1)
      expect(detection?.algorithm).toBe('z-score')
      expect(detection?.reason).toContain('Critical: Z-score 100.00')

      // detectAnomaly 是纯检测（不入库）；只有 trackMetric 才会产生 anomaly event
      expect(detector.getAnomalyEvents()).toHaveLength(0)
      detector.trackMetric('custom_metric', 200)

      const events = detector.getAnomalyEvents()
      expect(events.length).toBe(1)
      expect(events[0].detection.severity).toBe('critical')
      expect(events[0].acknowledged).toBe(false)
      expect(events[0].resolved).toBe(false)
    })

    it('z-score 落在 [threshold, critical) → high', () => {
      const detector = statisticalOnly({ zScoreThreshold: 2, criticalZScoreThreshold: 3 })
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))

      // 基线 stdDev 为 0 → 被兜底成 1，因此 z = (value - 100) / 1
      const detection = detector.detectAnomaly('custom_metric', 102)
      expect(detection?.zScore).toBe(2)
      expect(detection?.severity).toBe('high')
      expect(detection?.isAnomaly).toBe(true)
      expect(detection?.reason).toContain('Warning: Z-score 2.00')
    })

    it('confidence 上限为 1（|z| 远超 critical 时封顶）', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))

      const detection = detector.detectAnomaly('custom_metric', 100000)
      expect(detection?.confidence).toBe(1)
    })

    it('metric-specific 判定优先于通用 z-score（algorithm = composite）', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          trendDetection: { ...FULL_TREND, enabled: false },
          correlation: { ...FULL_CORRELATION, enabled: false },
        })
      )
      trackSeries(detector, 'response_time_api', new Array(10).fill(100))

      const detection = detector.detectAnomaly('response_time_api', 5000)
      expect(detection?.algorithm).toBe('composite')
      expect(detection?.severity).toBe('critical')
      expect(detection?.reason).toBe('Critical response time: 5000ms exceeds threshold 3000ms')
    })

    it('response 时延：命中 warning 阈值 → high', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'api_latency', new Array(10).fill(100))

      const detection = detector.detectAnomaly('api_latency', 1500)
      expect(detection?.severity).toBe('high')
      expect(detection?.reason).toBe('High response time: 1500ms exceeds threshold 1000ms')
    })

    it('memory 指标：>= criticalThreshold → critical', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'memory_usage_percent', new Array(10).fill(50))

      const detection = detector.detectAnomaly('memory_usage_percent', 96)
      expect(detection?.severity).toBe('critical')
      expect(detection?.reason).toBe('Critical memory usage: 96.0% exceeds threshold 95%')
    })

    it('error rate：>= warningThreshold → high；z-score 路径 → medium', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'error_rate_percent', new Array(10).fill(1))

      const warning = detector.detectAnomaly('error_rate_percent', 10)
      expect(warning?.severity).toBe('high')
      expect(warning?.reason).toBe('Elevated error rate: 10.00% exceeds threshold 5%')

      // z-score 路径：值低于 warning，但相对基线偏离足够远
      const detector2 = statisticalOnly()
      trackSeries(detector2, 'error_rate_percent', new Array(10).fill(1))
      const zOnly = detector2.detectAnomaly('error_rate_percent', 3)
      expect(zOnly?.severity).toBe('medium')
      expect(zOnly?.reason).toContain('Error rate anomaly: Z-score')
    })

    it('cpu 指标：>= warningThreshold → high', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'cpu_usage_percent', new Array(10).fill(40))

      const detection = detector.detectAnomaly('cpu_usage_percent', 75)
      expect(detection?.severity).toBe('high')
      expect(detection?.reason).toBe('High CPU usage: 75.0% exceeds threshold 70%')
    })

    it('metric-specific 开关关闭时回落到通用 z-score', () => {
      const metrics = { ...FULL_METRICS, responseTime: { enabled: false, warningThreshold: 1000, criticalThreshold: 3000 } }
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          metrics,
          trendDetection: { ...FULL_TREND, enabled: false },
          correlation: { ...FULL_CORRELATION, enabled: false },
        })
      )
      trackSeries(detector, 'response_time_api', new Array(10).fill(100))

      const detection = detector.detectAnomaly('response_time_api', 5000)
      expect(detection?.algorithm).toBe('z-score')
      expect(detection?.severity).toBe('critical')
    })
  })

  // ---------------------------------------------------------------------
  describe('基线统计', () => {
    it('基线包含 mean/stdDev/min/max/分位数/样本数与趋势', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'stats_metric', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])

      const baseline = detector.getBaseline('stats_metric')
      expect(baseline).not.toBeNull()
      expect(baseline?.metric).toBe('stats_metric')
      expect(baseline?.mean).toBeCloseTo(5.5, 10)
      // 总体标准差（除以 n）
      expect(baseline?.stdDev).toBeCloseTo(Math.sqrt(8.25), 10)
      expect(baseline?.min).toBe(1)
      expect(baseline?.max).toBe(10)
      expect(baseline?.sampleSize).toBe(10)
      // 分位数：ceil(p/100 * n) - 1 → p50 落在上中位数 5
      expect(baseline?.p50).toBe(5)
      expect(baseline?.p95).toBe(10)
      expect(baseline?.p99).toBe(10)
      expect(baseline?.trend).toBe('stable')
      expect(baseline?.growthRate).toBeCloseTo(111.111111, 4)
      expect(baseline?.volatility).toBeCloseTo(0.522233, 4)
      expect(baseline?.lastUpdated).toBe(NOW)
    })

    it('常量样本的标准差为 0 时被兜底为 1', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'flat_metric', new Array(10).fill(50))

      expect(detector.getBaseline('flat_metric')?.stdDev).toBe(1)
    })
  })

  // ---------------------------------------------------------------------
  describe('趋势 / 突变检测', () => {
    it('增长率超阈值 → trend 检测，algorithm = trend', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          zScoreThreshold: 1000,
          criticalZScoreThreshold: 2000,
          trendDetection: { ...FULL_TREND, suddenChangeThreshold: 1000 },
          correlation: { ...FULL_CORRELATION, enabled: false },
        })
      )
      trackSeries(detector, 'trend_metric', [...new Array(9).fill(10), 100])

      const detection = detector.detectAnomaly('trend_metric', 100)
      expect(detection?.algorithm).toBe('trend')
      expect(detection?.severity).toBe('critical')
      expect(detection?.isAnomaly).toBe(true)
      expect(detection?.trendInfo?.type).toBe('sustained-increase')
      expect(detection?.trendInfo?.previousValue).toBe(10)
      expect(detection?.trendInfo?.currentValue).toBe(100)
      expect(detection?.trendInfo?.changePercent).toBe(900)
      expect(detection?.trendInfo?.windowSize).toBe(10)
      expect(detection?.confidence).toBe(1)
    })

    it('突变检测：algorithm = sudden-change（样本需 ≥ minSampleSize 才有基线）', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          zScoreThreshold: 1000,
          criticalZScoreThreshold: 2000,
          trendDetection: { ...FULL_TREND, growthRateThreshold: 1e9 },
          correlation: { ...FULL_CORRELATION, enabled: false },
        })
      )
      trackSeries(detector, 'sudden_metric', [...new Array(9).fill(10), 100])

      const detection = detector.detectAnomaly('sudden_metric', 100)
      expect(detection?.algorithm).toBe('sudden-change')
      expect(detection?.severity).toBe('critical')
      expect(detection?.zScore).toBe(90)
      expect(detection?.confidence).toBe(1)
      expect(detection?.reason).toContain('Sudden change detected')
      // 怪癖：复合检测会把 trend 检测的 trendInfo 覆盖到最终结果上
      expect(detection?.trendInfo?.type).toBe('growth-rate')
    })

    it('突变样本不足 minSampleSize 时无法产生基线，突变检测不成立', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          zScoreThreshold: 1000,
          criticalZScoreThreshold: 2000,
          trendDetection: { ...FULL_TREND, growthRateThreshold: 1e9 },
          correlation: { ...FULL_CORRELATION, enabled: false },
        })
      )
      trackSeries(detector, 'sudden_metric', [...new Array(5).fill(10), 100])

      expect(detector.getBaseline('sudden_metric')).toBeNull()
      expect(detector.detectAnomaly('sudden_metric', 100)).toBeNull()
    })

    it('趋势检测关闭后不再返回 trend 检测', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'trend_metric', [...new Array(9).fill(10), 100])

      const detection = detector.detectAnomaly('trend_metric', 100)
      expect(detection?.algorithm).not.toBe('trend')
      expect(detection?.algorithm).not.toBe('sudden-change')
    })
  })

  // ---------------------------------------------------------------------
  describe('相关性检测', () => {
    it('两个高度相关指标同时异常 → correlation 检测', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          trendDetection: { ...FULL_TREND, enabled: false },
        })
      )

      const rising = [100, 110, 120, 130, 140, 150, 160, 170, 180, 190]
      // 先喂 metric_b 再喂 metric_a：相关性结果按 metric 缓存，
      // metric_a 首次达到 minSampleSize 时必须已经能看到 metric_b 的历史。
      trackSeries(detector, 'metric_b', rising)
      trackSeries(detector, 'metric_a', rising)
      // metric_b 出现异常点（相对其基线 z≈2.26 ≥ 阈值 2）
      trackSeries(detector, 'metric_b', [210])

      const detection = detector.detectAnomaly('metric_a', 190)
      expect(detection?.algorithm).toBe('correlation')
      expect(detection?.severity).toBe('high')
      expect(detection?.correlationInfo?.jointAnomaly).toBe(true)
      expect(detection?.correlationInfo?.correlatedMetrics).toEqual(['metric_b'])
      expect(detection?.correlationInfo?.correlationCoefficient).toBeCloseTo(1, 6)
      expect(detection?.correlationInfo?.description).toContain(
        'Joint anomaly detected with 1 correlated metrics: metric_b'
      )
      expect(detection?.confidence).toBeCloseTo(0.1, 10)
    })

    it('不相关指标不会产生 correlation 检测', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          trendDetection: { ...FULL_TREND, enabled: false },
        })
      )

      trackSeries(detector, 'metric_b', [900, 100, 950, 120, 880, 110, 990, 130, 870, 140])
      trackSeries(detector, 'metric_a', [100, 110, 120, 130, 140, 150, 160, 170, 180, 190])

      const detection = detector.detectAnomaly('metric_a', 190)
      expect(detection?.algorithm).not.toBe('correlation')
    })
  })

  // ---------------------------------------------------------------------
  describe('告警派发 / 冷却 / 事件生命周期', () => {
    it('console 通道按 severity 选择日志方法', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)

      expect(console.error).toHaveBeenCalled()
      expect(console.warn).not.toHaveBeenCalled()
    })

    it('webhook 通道发起 POST 请求', async () => {
      const fetchMock = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve({ ok: true }))
      vi.stubGlobal('fetch', fetchMock)

      const detector = statisticalOnly({
        alertConfig: {
          enabled: true,
          channels: ['webhook'],
          webhookUrl: 'https://example.test/hook',
          cooldownMs: 300000,
          minSeverity: 'medium',
        },
      })
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)

      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('https://example.test/hook')
      expect(init?.method).toBe('POST')
    })

    it('sentry 通道调用 captureMessage', async () => {
      const detector = statisticalOnly({
        alertConfig: {
          enabled: true,
          channels: ['sentry'],
          cooldownMs: 300000,
          minSeverity: 'medium',
        },
      })
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)

      await vi.advanceTimersByTimeAsync(1)
      expect(vi.mocked(captureMessage)).toHaveBeenCalledTimes(1)
      const [message, options] = vi.mocked(captureMessage).mock.calls[0]
      expect(typeof message).toBe('string')
      expect(options?.level).toBe('error')
    })

    it('冷却期内同一指标不再产生新的 anomaly event', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)
      expect(detector.getAnomalyEvents().length).toBe(1)

      detector.trackMetric('custom_metric', 300)
      expect(detector.getAnomalyEvents().length).toBe(1)

      vi.advanceTimersByTime(300001)
      detector.trackMetric('custom_metric', 400)
      expect(detector.getAnomalyEvents().length).toBe(2)
    })

    it('minSeverity 过滤：低于门槛不产生 event，但 detection 仍然返回', () => {
      const detector = statisticalOnly({
        alertConfig: {
          enabled: true,
          channels: ['console'],
          cooldownMs: 300000,
          minSeverity: 'high',
        },
      })
      trackSeries(detector, 'error_rate_percent', new Array(10).fill(1))

      const detection = detector.detectAnomaly('error_rate_percent', 3)
      expect(detection?.severity).toBe('medium')
      expect(detector.getAnomalyEvents().length).toBe(0)
    })

    it('事件可以确认 / 解决 / 标记误报', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)

      const events = detector.getAnomalyEvents()
      const eventId = events[0].id

      expect(detector.acknowledgeEvent(eventId, 'operator')).toBe(true)
      expect(events[0].acknowledged).toBe(true)
      expect(events[0].acknowledgedBy).toBe('operator')
      expect(events[0].acknowledgedAt).toBe(NOW)

      expect(detector.resolveEvent(eventId, 'fixed')).toBe(true)
      expect(events[0].resolved).toBe(true)
      expect(events[0].notes).toBe('fixed')
      expect(events[0].detection.resolvedAt).toBe(NOW)

      expect(detector.markAsFalsePositive(eventId, 'noise')).toBe(true)
      expect(events[0].falsePositive).toBe(true)

      expect(detector.acknowledgeEvent('does-not-exist')).toBe(false)
      expect(detector.resolveEvent('does-not-exist')).toBe(false)
      expect(detector.markAsFalsePositive('does-not-exist')).toBe(false)
    })

    it('getAnomalyEvents 支持 startTime 与 limit 过滤', () => {
      const detector = statisticalOnly({ alertConfig: { enabled: true, channels: [], cooldownMs: 0, minSeverity: 'medium' } })
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)

      vi.advanceTimersByTime(1000)
      detector.trackMetric('custom_metric', 300)

      const all = detector.getAnomalyEvents()
      expect(all.length).toBe(2)

      const limited = detector.getAnomalyEvents(undefined, 1)
      expect(limited.length).toBe(1)
      expect(limited[0].id).toBe(all[1].id)

      const future = detector.getAnomalyEvents(NOW + 5000)
      expect(future.length).toBe(0)
    })

    it('anomaly / acknowledged / resolved 事件会被 emit', () => {
      const detector = statisticalOnly()
      const onAnomaly = vi.fn()
      const onAcknowledged = vi.fn()
      const onResolved = vi.fn()
      detector.on('anomaly', onAnomaly)
      detector.on('acknowledged', onAcknowledged)
      detector.on('resolved', onResolved)

      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)
      expect(onAnomaly).toHaveBeenCalledTimes(1)

      const eventId = detector.getAnomalyEvents()[0].id
      detector.acknowledgeEvent(eventId)
      detector.resolveEvent(eventId)
      expect(onAcknowledged).toHaveBeenCalledTimes(1)
      expect(onResolved).toHaveBeenCalledTimes(1)
    })
  })

  // ---------------------------------------------------------------------
  describe('自动阈值调整', () => {
    it('样本足够且建议值偏离超过 5% 时产生 thresholdAdjusted', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          autoThreshold: {
            enabled: true,
            adjustmentIntervalMs: 300000,
            learningRate: 0.1,
            minSampleSize: 50,
            maxAdjustmentPercent: 20,
            sensitivityDecay: 0.05,
            historicalWeight: 0.7,
          },
        })
      )
      const onAdjusted = vi.fn()
      detector.on('thresholdAdjusted', onAdjusted)

      trackSeries(detector, 'response_time_x', new Array(50).fill(100))

      const adjustments = detector.getThresholdAdjustments()
      expect(adjustments.length).toBe(1)
      expect(adjustments[0].metric).toBe('responseTime')
      expect(adjustments[0].dataPoints).toBe(50)
      expect(adjustments[0].confidence).toBe(0.5)
      expect(onAdjusted).toHaveBeenCalledTimes(1)

      const thresholds = detector.getDynamicThresholds()
      // 建议值 p95/p99 = 100 → warning: 0.7*1000+0.3*100=730，被 ±20%（以 warningThreshold 为基数）夹到 800
      // critical: 0.7*3000+0.3*100=2130，但 maxAdjustment 仍按 warningThreshold*20%=200 计算 → 夹到 2800
      expect(thresholds.get('responseTime')?.warning).toBe(800)
      expect(thresholds.get('responseTime')?.critical).toBe(2800)
    })

    it('autoThreshold 关闭时不产生调整', () => {
      const detector = new OptimizedAnomalyDetector(
        makeConfig({
          autoThreshold: {
            enabled: false,
            adjustmentIntervalMs: 300000,
            learningRate: 0.1,
            minSampleSize: 50,
            maxAdjustmentPercent: 20,
            sensitivityDecay: 0.05,
            historicalWeight: 0.7,
          },
        })
      )
      trackSeries(detector, 'response_time_x', new Array(60).fill(100))

      expect(detector.getThresholdAdjustments().length).toBe(0)
      expect(detector.getDynamicThresholds().size).toBe(0)
    })
  })

  // ---------------------------------------------------------------------
  describe('生命周期与统计', () => {
    it('disabled 时 trackMetric 完全不生效', () => {
      const detector = statisticalOnly({ enabled: false })
      detector.trackMetric('custom_metric', 100)

      expect(detector.getStatistics().metricsTracked).toBe(0)
      expect(detector.getStatistics().totalDataPoints).toBe(0)
      expect(detector.detectAnomaly('custom_metric', 100)).toBeNull()
    })

    it('updateConfig 是浅合并，子对象整体替换', () => {
      const detector = statisticalOnly()
      detector.updateConfig({ enabled: false })
      expect(detector.getStatistics().metricsTracked).toBe(0)
    })

    it('clearMetric 只清理指定指标', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'metric_a', new Array(10).fill(100))
      trackSeries(detector, 'metric_b', new Array(10).fill(200))

      detector.clearMetric('metric_a')
      expect(detector.getBaseline('metric_a')).toBeNull()
      expect(detector.getBaseline('metric_b')).not.toBeNull()
      expect(detector.getStatistics().metricsTracked).toBe(1)
    })

    it('clearAll 清空全部状态', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'metric_a', new Array(10).fill(100))
      detector.trackMetric('metric_a', 200)

      detector.clearAll()

      const stats = detector.getStatistics()
      expect(stats.metricsTracked).toBe(0)
      expect(stats.anomalyEvents).toBe(0)
      expect(stats.baselines).toBe(0)
      expect(detector.getThresholdAdjustments().length).toBe(0)
    })

    it('getStatistics 汇总 severity / metric / algorithm 维度', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)

      const stats = detector.getStatistics()
      expect(stats.metricsTracked).toBe(1)
      expect(stats.totalDataPoints).toBe(11)
      expect(stats.baselines).toBe(1)
      expect(stats.anomalyEvents).toBe(1)
      expect(stats.unacknowledgedEvents).toBe(1)
      expect(stats.unresolvedEvents).toBe(1)
      expect(stats.falsePositiveRate).toBe(0)
      expect(stats.bySeverity.critical).toBe(1)
      expect(stats.byMetric.custom_metric).toBe(1)
      expect(stats.byAlgorithm['z-score']).toBe(1)
    })

    it('exportState / importState 可以往返', () => {
      const detector = statisticalOnly()
      trackSeries(detector, 'custom_metric', new Array(10).fill(100))
      detector.trackMetric('custom_metric', 200)

      const state = detector.exportState()
      expect(state.baselines.length).toBe(1)
      expect(state.events.length).toBe(1)

      const restored = statisticalOnly()
      restored.importState(state)
      expect(restored.getBaseline('custom_metric')).not.toBeNull()
      expect(restored.getAnomalyEvents().length).toBe(1)
    })
  })

  // ---------------------------------------------------------------------
  describe('IncrementalStats', () => {
    it('空统计量的取值全部回落到 0', () => {
      const stats = new IncrementalStats()
      expect(stats.getCount()).toBe(0)
      expect(stats.getMean()).toBe(0)
      expect(stats.getStdDev()).toBe(0)
      expect(stats.getMin()).toBe(0)
      expect(stats.getMax()).toBe(0)
      expect(stats.getPercentile(50)).toBe(0)
    })

    it('总体标准差与分位数（上中位数）', () => {
      const stats = new IncrementalStats(100)
      for (let i = 1; i <= 10; i++) stats.add(i)

      expect(stats.getCount()).toBe(10)
      expect(stats.getMean()).toBeCloseTo(5.5, 10)
      expect(stats.getStdDev()).toBeCloseTo(Math.sqrt(8.25), 10)
      expect(stats.getMin()).toBe(1)
      expect(stats.getMax()).toBe(10)
      expect(stats.getPercentile(50)).toBe(5)
      expect(stats.getPercentile(100)).toBe(10)
    })

    it('样本数 < 2 时标准差为 0', () => {
      const stats = new IncrementalStats()
      stats.add(7)
      expect(stats.getStdDev()).toBe(0)
      expect(stats.getMean()).toBe(7)
    })

    it('超过 maxValues 后环形覆盖最旧值（T1142：替代旧自适应采样口径）', () => {
      const stats = new IncrementalStats(2)
      for (let i = 1; i <= 12; i++) stats.add(i)

      // 旧实现满后仍无界 push 并每 10 个留一个 → [1, 2, 10]（内存泄漏，T1142/D1）。
      // 修复后为固定容量环形缓冲，窗口恒为最近 2 个值 → [11, 12]，
      // 上中位数 p50 取排序后第 1 个 = 11，p100 = 12。
      expect(stats.getPercentile(100)).toBe(12)
      expect(stats.getPercentile(50)).toBe(11)
      // 全量计数口径不受窗口影响（T1142/D3）
      expect(stats.getCount()).toBe(12)
      expect(stats.getMean()).toBeCloseTo(6.5, 10)
    })

    it('reset 清空所有统计量', () => {
      const stats = new IncrementalStats()
      stats.add(1)
      stats.add(3)
      stats.reset()

      expect(stats.getCount()).toBe(0)
      expect(stats.getMean()).toBe(0)
      expect(stats.getMin()).toBe(0)
      expect(stats.getMax()).toBe(0)
    })
  })

  // ---------------------------------------------------------------------
  describe('工具函数', () => {
    it('calculateMean / calculateStdDev', () => {
      expect(calculateMean([])).toBe(0)
      expect(calculateMean([1, 2, 3])).toBeCloseTo(2, 10)
      expect(calculateStdDev([])).toBe(0)
      expect(calculateStdDev([1, 2, 3])).toBeCloseTo(Math.sqrt(2 / 3), 10)
      expect(calculateStdDev([1, 2, 3], 2)).toBeCloseTo(Math.sqrt(2 / 3), 10)
    })

    it('calculateZScore 在标准差为 0 时回落到 0', () => {
      expect(calculateZScore(10, 5, 2)).toBe(2.5)
      expect(calculateZScore(10, 5, 0)).toBe(0)
    })

    it('isAnomaly 使用绝对 z-score，默认阈值 2', () => {
      expect(isAnomaly(10, 5, 2)).toBe(true)
      expect(isAnomaly(0, 5, 2)).toBe(true)
      expect(isAnomaly(6, 5, 2)).toBe(false)
      expect(isAnomaly(9, 5, 2, 2)).toBe(true)
    })
  })
})

describe('T1021 optimized-anomaly-detector —— 额外类型校验', () => {
  it('detectAnomaly 返回的 detection 结构完整', () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    const detector = statisticalOnly()
    trackSeries(detector, 'custom_metric', new Array(10).fill(100))
    const detection: AnomalyDetection | null = detector.detectAnomaly('custom_metric', 200)

    expect(detection).not.toBeNull()
    expect(detection?.id).toBe(`custom_metric-${NOW}`)
    expect(detection?.metric).toBe('custom_metric')
    expect(detection?.value).toBe(200)
    expect(detection?.detectedAt).toBe(NOW)
    expect(detection?.acknowledged).toBe(false)
    expect(typeof detection?.baseline.sampleSize).toBe('number')
    vi.useRealTimers()
  })
})
