/**
 * T522-performance-rootcause
 * index.ts / types.ts 单元测试 —— 覆盖模块公开出口、默认配置常量与异常检测集成入口。
 */

import { describe, it, expect } from 'vitest'
import * as rca from '../index'
import { DEFAULT_CONFIG } from '../types'

describe('root-cause-analysis 模块出口', () => {
  it('导出三个核心 tracker 与分析器', () => {
    expect(rca.DatabaseTracker).toBeTypeOf('function')
    expect(rca.APITracker).toBeTypeOf('function')
    expect(rca.RenderingTracker).toBeTypeOf('function')
    expect(rca.RootCauseAnalyzer).toBeTypeOf('function')
    expect(rca.default).toBe(rca.RootCauseAnalyzer)
  })

  it('导出相关引擎与默认配置', () => {
    expect(rca.CorrelationEngine).toBeTypeOf('function')
    expect(rca.CausalityAnalyzer).toBeTypeOf('function')
    expect(rca.CallChainTracer).toBeTypeOf('function')
    expect(rca.IntelligentRCA).toBeTypeOf('function')
    expect(rca.DEFAULT_CONFIG).toBeTypeOf('object')
    expect(rca.DEFAULT_CORRELATION_CONFIG).toBeTypeOf('object')
    expect(rca.DEFAULT_CAUSALITY_CONFIG).toBeTypeOf('object')
    expect(rca.DEFAULT_CALL_CHAIN_CONFIG).toBeTypeOf('object')
  })

  it('MODULE_INFO 描述模块能力', () => {
    expect(rca.MODULE_INFO.name).toBe('Root Cause Analysis')
    expect(rca.MODULE_INFO.version).toBeTypeOf('string')
    expect(rca.MODULE_INFO.capabilities.length).toBeGreaterThan(0)
  })

  it('integrateWithAnomalyDetection 注册 anomaly 监听并返回绑定对象', () => {
    const analyzer = new rca.RootCauseAnalyzer()
    const handlers: Array<(a: rca.AnomalyDetectionEvent) => void> = []
    const detector = {
      on: (event: string, cb: (a: rca.AnomalyDetectionEvent) => void) => {
        expect(event).toBe('anomaly')
        handlers.push(cb)
      },
    }

    const result = rca.integrateWithAnomalyDetection(analyzer, detector)
    expect(result.analyzer).toBe(analyzer)
    expect(result.detector).toBe(detector)
    expect(handlers).toHaveLength(1)

    const report = handlers[0]({
      metric: 'cpu_usage',
      value: 95,
      threshold: 80,
      timestamp: Date.now(),
    })
    expect(report).toBeTypeOf('object')
    expect(report).toHaveProperty('summary')
  })
})

describe('DEFAULT_CONFIG', () => {
  it('包含 rendering / api / database / history 四段配置', () => {
    expect(DEFAULT_CONFIG).toHaveProperty('rendering')
    expect(DEFAULT_CONFIG).toHaveProperty('api')
    expect(DEFAULT_CONFIG).toHaveProperty('database')
    expect(DEFAULT_CONFIG).toHaveProperty('history')
  })

  it('渲染阈值为业界常用默认值', () => {
    expect(DEFAULT_CONFIG.rendering.lcpThreshold).toBe(2500)
    expect(DEFAULT_CONFIG.rendering.clsThreshold).toBe(0.1)
    expect(DEFAULT_CONFIG.rendering.fidThreshold).toBe(100)
    expect(DEFAULT_CONFIG.rendering.tbtThreshold).toBe(300)
    expect(DEFAULT_CONFIG.rendering.longTaskThreshold).toBe(50)
  })

  it('接口阈值为业界常用默认值', () => {
    expect(DEFAULT_CONFIG.api.slowRequestThreshold).toBe(2000)
    expect(DEFAULT_CONFIG.api.timeoutThreshold).toBe(30000)
    expect(DEFAULT_CONFIG.api.maxPayloadSize).toBe(1024 * 1024)
    expect(DEFAULT_CONFIG.api.errorRateThreshold).toBe(0.05)
  })

  it('数据库阈值为业界常用默认值', () => {
    expect(DEFAULT_CONFIG.database.slowQueryThreshold).toBe(1000)
    expect(DEFAULT_CONFIG.database.maxResultRows).toBe(10000)
    expect(DEFAULT_CONFIG.database.sensitiveDataPatterns.length).toBeGreaterThan(0)
  })

  it('历史保留策略默认 1000 条 / 30 天', () => {
    expect(DEFAULT_CONFIG.history.maxEntries).toBe(1000)
    expect(DEFAULT_CONFIG.history.retentionDays).toBe(30)
  })
})
