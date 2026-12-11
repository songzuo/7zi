// T896 — src/lib/monitoring/root-cause/bottleneck-detector.ts 直测（R169-B）。只锁现状。
import { describe, it, expect } from 'vitest'
import {
  BottleneckDetector,
  createMockPerformanceProfile,
  bottleneckDetector,
} from '../bottleneck-detector'
import type { PerformanceProfile } from '../bottleneck-detector'

const detector = new BottleneckDetector()
const ids = (p: PerformanceProfile) => detector.analyze(p).bottlenecks.map(b => b.id)

describe('createMockPerformanceProfile', () => {
  it('默认值为优良画像: 无瓶颈, score=100', () => {
    const r = detector.analyze(createMockPerformanceProfile())
    expect(r.bottlenecks).toEqual([])
    expect(r.overallScore).toBe(100)
    expect(r.summary).toContain('No significant bottlenecks')
    expect(r.recommendations).toEqual([])
  })
  it('undefined 字段显式 0 不被当默认值覆盖( !== undefined 判定)', () => {
    const p = createMockPerformanceProfile({ requestCount: 0, totalTransferSize: 0 })
    expect(p.requestCount).toBe(0)
    expect(p.totalTransferSize).toBe(0)
  })
  it('可选增强字段默认 undefined 且不触发增强检测', () => {
    const p = createMockPerformanceProfile()
    expect(p.databaseQueries).toBeUndefined()
    expect(ids(p)).not.toContain('database-slow-queries')
  })
})

describe('网络阈值', () => {
  it('transferSize 2MB → network-large-transfer 且 impact=80', () => {
    const r = detector.analyze(createMockPerformanceProfile({ totalTransferSize: 2 * 1024 * 1024 }))
    const b = r.bottlenecks.find(x => x.id === 'network-large-transfer')
    expect(b).toBeDefined()
    expect(b!.impact).toBe(80)
    expect(b!.description).toContain('2 MB')
  })
  it('恰在阈值 1MB 不触发(严格 >)', () => {
    expect(ids(createMockPerformanceProfile({ totalTransferSize: 1024 * 1024 }))).not.toContain(
      'network-large-transfer',
    )
  })
  it('requestCount>100 与 slowRequests>5', () => {
    const list = ids(createMockPerformanceProfile({ requestCount: 150, slowRequests: 10 }))
    expect(list).toContain('network-many-requests')
    expect(list).toContain('network-slow-requests')
  })
})

describe('渲染/脚本/DOM/内存', () => {
  it('FCP>1800 / CLS>0.1 / 脚本错误>0', () => {
    const list = ids(
      createMockPerformanceProfile({
        firstContentfulPaint: 3000,
        cumulativeLayoutShift: 0.3,
        scriptErrors: 3,
      }),
    )
    expect(list).toContain('render-slow-fcp')
    expect(list).toContain('render-poor-cls')
    expect(list).toContain('script-errors')
  })
  it('LCP 严重级别: 5000ms → critical', () => {
    const r = detector.analyze(createMockPerformanceProfile({ largestContentfulPaint: 5000 }))
    const b = r.bottlenecks.find(x => x.id === 'render-slow-lcp')
    expect(b!.severity).toBe('critical')
    expect(r.criticalIssues.map(x => x.id)).toContain('render-slow-lcp')
  })
  it('DOM nodes/depth/iframe', () => {
    const list = ids(
      createMockPerformanceProfile({ domNodes: 3000, domDepth: 40, iframeCount: 2 }),
    )
    expect(list).toContain('dom-many-nodes')
    expect(list).toContain('dom-deep-nesting')
    expect(list).toContain('dom-many-iframes')
  })
  it('内存使用率 90% → critical', () => {
    const r = detector.analyze(
      createMockPerformanceProfile({ memoryUsed: 90 * 1024 * 1024, memoryLimit: 100 * 1024 * 1024 }),
    )
    expect(r.bottlenecks.find(x => x.id === 'memory-high-usage')!.severity).toBe('critical')
  })
  it('memoryUsed=0 不触发内存检测(零保护)', () => {
    expect(ids(createMockPerformanceProfile({ memoryUsed: 0 }))).not.toContain('memory-high-usage')
  })
})

describe('增强检测: 数据库/外部API/内存泄漏', () => {
  it('慢查询 5 条 → database-slow-queries, impact=75(5*15)', () => {
    const b = detector
      .analyze(createMockPerformanceProfile({ slowDatabaseQueries: 5 }))
      .bottlenecks.find(x => x.id === 'database-slow-queries')
    expect(b!.impact).toBe(75)
    expect(b!.severity).toBe('high')
  })
  it('慢查询=0 不触发', () => {
    expect(ids(createMockPerformanceProfile({ slowDatabaseQueries: 0 }))).not.toContain(
      'database-slow-queries',
    )
  })
  it('queryCount=80>50 → database-many-queries', () => {
    expect(ids(createMockPerformanceProfile({ databaseQueries: 80 }))).toContain(
      'database-many-queries',
    )
  })
  it('连接池 0.95 → database-pool-exhaustion critical', () => {
    const b = detector
      .analyze(createMockPerformanceProfile({ databaseConnectionPoolUsage: 0.95 }))
      .bottlenecks.find(x => x.id === 'database-pool-exhaustion')
    expect(b!.severity).toBe('critical')
  })
  it('外部API: 错误率 0.5 → critical; 调用数 30 → many-calls', () => {
    const list = ids(
      createMockPerformanceProfile({ externalApiErrorRate: 0.5, externalApiCalls: 30 }),
    )
    expect(list).toContain('external-api-high-error-rate')
    expect(list).toContain('external-api-many-calls')
  })
  it('慢外部调用>0 → external-api-slow', () => {
    expect(ids(createMockPerformanceProfile({ slowExternalApiCalls: 2 }))).toContain(
      'external-api-slow',
    )
  })
  it('内存增长 20MB/min → memory-leak-growth', () => {
    expect(ids(createMockPerformanceProfile({ memoryGrowthRate: 20 }))).toContain(
      'memory-leak-growth',
    )
  })
  it('长活对象 2000>1000 → memory-leak-long-lived', () => {
    expect(ids(createMockPerformanceProfile({ longLivedObjects: 2000 }))).toContain(
      'memory-leak-long-lived',
    )
  })
  it('快照持续增长 → memory-leak-pattern-continuous-growth', () => {
    const snaps = [0, 1, 2].map(i => ({
      timestamp: i * 60000,
      usedJSHeapSize: (10 + i * 3) * 1024 * 1024,
      totalJSHeapSize: 20 * 1024 * 1024,
      jsHeapSizeLimit: 100 * 1024 * 1024,
    }))
    expect(ids(createMockPerformanceProfile({ memorySnapshots: snaps }))).toContain(
      'memory-leak-pattern-continuous-growth',
    )
  })
  it('快照非单调增长不产模式(锁定现状)', () => {
    // 10MB → 15MB → 13MB: 中段上涨后回落, 非单调
    const snaps = [0, 1, 2].map(i => ({
      timestamp: i * 60000,
      usedJSHeapSize: [10, 15, 13][i] * 1024 * 1024,
      totalJSHeapSize: 20 * 1024 * 1024,
      jsHeapSizeLimit: 100 * 1024 * 1024,
    }))
    expect(ids(createMockPerformanceProfile({ memorySnapshots: snaps }))).not.toContain(
      'memory-leak-pattern-continuous-growth',
    )
  })
})

describe('排序/评分/建议不变式', () => {
  it('瓶颈按 impact 降序', () => {
    const r = detector.analyze(
      createMockPerformanceProfile({ totalTransferSize: 4 * 1024 * 1024, slowRequests: 6, scriptErrors: 1 }),
    )
    const impacts = r.bottlenecks.map(b => b.impact)
    expect(impacts).toEqual([...impacts].sort((a, b) => b - a))
    expect(r.bottlenecks.length).toBeGreaterThanOrEqual(3)
  })
  it('score clamp 到 0; 单错误 score=80(100-20)', () => {
    expect(detector.analyze(createMockPerformanceProfile({ scriptErrors: 1 })).overallScore).toBe(80)
    const heavy = detector.analyze(
      createMockPerformanceProfile({ totalTransferSize: 10 * 1024 * 1024, scriptErrors: 5, largestContentfulPaint: 9000 }),
    )
    expect(heavy.overallScore).toBe(0)
  })
  it('每瓶颈生成一条 recommendation 且按 priority 降序', () => {
    const r = detector.analyze(
      createMockPerformanceProfile({ totalTransferSize: 2 * 1024 * 1024, scriptErrors: 2 }),
    )
    expect(r.recommendations.length).toBe(r.bottlenecks.length)
    const ps = r.recommendations.map(x => x.priority)
    expect(ps).toEqual([...ps].sort((a, b) => b - a))
    for (const rec of r.recommendations) expect(rec.priority).toBeGreaterThanOrEqual(1)
  })
  it('summary 三分支文案', () => {
    expect(detector.analyze(createMockPerformanceProfile()).summary).toContain('excellent')
    expect(
      detector.analyze(createMockPerformanceProfile({ largestContentfulPaint: 9000 })).summary,
    ).toContain('critical')
    expect(
      detector.analyze(createMockPerformanceProfile({ scriptErrors: 1 })).summary,
    ).toContain('minor issues')
  })
  it('updateThresholds 浅合并: 仅替换 network 子对象, 其余保留', () => {
    const d2 = new BottleneckDetector()
    d2.updateThresholds({ network: { totalTransferSize: 500, requestCount: 100, slowRequests: 5, averageResponseTime: 500 } })
    expect(d2.getThresholds().render.lcp).toBe(2500)
    expect(ids.call(d2, createMockPerformanceProfile({ totalTransferSize: 600 }))).toEqual(
      new BottleneckDetector()
        .analyze(createMockPerformanceProfile({ totalTransferSize: 600 }))
        .bottlenecks.map(b => b.id),
    )
    expect(d2.analyze(createMockPerformanceProfile({ totalTransferSize: 600 })).bottlenecks.map(b => b.id)).toContain('network-large-transfer')
  })
  it('单例 bottleneckDetector 可用', () => {
    expect(bottleneckDetector).toBeInstanceOf(BottleneckDetector)
    expect(bottleneckDetector.analyze(createMockPerformanceProfile()).overallScore).toBe(100)
  })
})
