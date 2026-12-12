/**
 * T959 — 性能根因分析阈值常量锁定测试（R187-I 收尾）
 *
 * 覆盖此前无任何测试引用的三组阈值：NETWORK / MEMORY / RENDER。
 * 阈值是诊断分级的判定边界，数值变化会直接改变诊断结果，故以源码实测值锁定；
 * 另断言阈值序关系（warning < critical 等），防止误改大小方向。
 */
import { describe, it, expect } from 'vitest'
import {
  NETWORK_THRESHOLDS,
  MEMORY_THRESHOLDS,
  RENDER_THRESHOLDS,
  CORE_WEB_VITALS_THRESHOLDS,
} from '../performance-root-cause'

describe('T959 performance root-cause thresholds', () => {
  it('NETWORK_THRESHOLDS matches source values', () => {
    expect(NETWORK_THRESHOLDS).toEqual({
      dns: 100,
      tcp: 100,
      tls: 100,
      request: 200,
      response: 500,
      connection: 300,
    })
  })

  it('NETWORK_THRESHOLDS.connection equals dns+tcp+tls', () => {
    expect(NETWORK_THRESHOLDS.connection).toBe(
      NETWORK_THRESHOLDS.dns + NETWORK_THRESHOLDS.tcp + NETWORK_THRESHOLDS.tls
    )
  })

  it('MEMORY_THRESHOLDS matches source values (10MB/50MB, 0.7/0.9, 5 samples)', () => {
    expect(MEMORY_THRESHOLDS).toEqual({
      growthRateWarning: 10 * 1024 * 1024,
      growthRateCritical: 50 * 1024 * 1024,
      usageRatioWarning: 0.7,
      usageRatioCritical: 0.9,
      minSamplesForAnalysis: 5,
    })
  })

  it('MEMORY_THRESHOLDS warning < critical ordering holds', () => {
    expect(MEMORY_THRESHOLDS.growthRateWarning).toBeLessThan(MEMORY_THRESHOLDS.growthRateCritical)
    expect(MEMORY_THRESHOLDS.usageRatioWarning).toBeLessThan(MEMORY_THRESHOLDS.usageRatioCritical)
  })

  it('RENDER_THRESHOLDS matches source values', () => {
    expect(RENDER_THRESHOLDS).toEqual({
      longTask: 50,
      forcedReflow: 16,
      layoutThrashing: 10,
      largePaint: 100,
    })
  })

  it('CORE_WEB_VITALS_THRESHOLDS ordering: good <= needsImprovement = poor for every metric', () => {
    for (const metric of Object.values(CORE_WEB_VITALS_THRESHOLDS)) {
      expect(metric.good).toBeLessThanOrEqual(metric.needsImprovement)
      expect(metric.needsImprovement).toBe(metric.poor)
    }
  })

  it('CORE_WEB_VITALS_THRESHOLDS spot values (LCP/CLS/INP)', () => {
    expect(CORE_WEB_VITALS_THRESHOLDS.LCP).toEqual({ good: 2500, needsImprovement: 4000, poor: 4000 })
    expect(CORE_WEB_VITALS_THRESHOLDS.CLS).toEqual({ good: 0.1, needsImprovement: 0.25, poor: 0.25 })
    expect(CORE_WEB_VITALS_THRESHOLDS.INP).toEqual({ good: 200, needsImprovement: 500, poor: 500 })
  })
})
