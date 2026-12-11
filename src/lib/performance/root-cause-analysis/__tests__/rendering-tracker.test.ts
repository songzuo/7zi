/**
 * T522-performance-rootcause
 * RenderingTracker 单元测试 —— 覆盖渲染指标追踪、慢任务/布局偏移归因、瓶颈识别与 Web Vitals 汇总。
 *
 * 覆盖三类场景：
 *  - 正常：健康指标无 issue、CLS/TBT 计算正确
 *  - 边界：阈值恰好相等、session window 边界、历史裁剪
 *  - 异常：长任务/CLS 阈值突破导致的严重级别归因与瓶颈归因
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { RenderingTracker } from '../rendering-tracker'

const NOW = 1700000000000

describe('RenderingTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ==========================================================================
  // 正常路径
  // ==========================================================================
  describe('正常路径', () => {
    it('trackMetrics 生成唯一 id 并记录当前时间戳', () => {
      const tracker = new RenderingTracker()
      const a = tracker.trackMetrics({ longTaskCount: 0, longTaskDuration: 0 })
      const b = tracker.trackMetrics({ longTaskCount: 0, longTaskDuration: 0 })

      expect(a.id).toMatch(/^metrics-/)
      expect(b.id).not.toBe(a.id)
      expect(a.timestamp).toBe(NOW)
      expect(tracker.getHistory()).toHaveLength(2)
    })

    it('健康指标不产生任何 issue', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({
        lcp: 1200,
        cls: 0.01,
        fid: 30,
        tbt: 100,
        longTaskCount: 1,
        longTaskDuration: 60,
      })

      expect(metrics.issues).toEqual([])
    })

    it('calculateCLS 在没有布局偏移时返回 0', () => {
      const tracker = new RenderingTracker()
      expect(tracker.calculateCLS()).toBe(0)
    })

    it('calculateTBT 累加超过长任务阈值的阻塞时长', () => {
      const tracker = new RenderingTracker()
      tracker.trackLongTask(200, NOW)
      tracker.trackLongTask(100, NOW)
      tracker.trackLongTask(40, NOW) // 未超过 50ms 阈值，不计入

      expect(tracker.calculateTBT()).toBe(150 + 50)
    })

    it('analyze 对健康数据返回空 issue 与空瓶颈', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ lcp: 800, longTaskCount: 0, longTaskDuration: 0 })

      const analysis = tracker.analyze()
      expect(analysis.metrics).toHaveLength(1)
      expect(analysis.criticalIssues).toHaveLength(0)
      expect(analysis.bottlenecks).toHaveLength(0)
      expect(analysis.recommendations).toHaveLength(0)
    })

    it('getWebVitals 汇总最新指标与派生 CLS/TBT', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({
        lcp: 1500,
        fid: 40,
        fcp: 500,
        tti: 2000,
        longTaskCount: 0,
        longTaskDuration: 0,
      })
      tracker.trackLongTask(150, NOW)

      const vitals = tracker.getWebVitals()
      expect(vitals.lcp).toBe(1500)
      expect(vitals.fid).toBe(40)
      expect(vitals.fcp).toBe(500)
      expect(vitals.tti).toBe(2000)
      expect(vitals.cls).toBe(0)
      expect(vitals.tbt).toBe(100)
    })

    it('getLongTasks / getLayoutShifts 返回副本，外部修改不影响内部状态', () => {
      const tracker = new RenderingTracker()
      tracker.trackLongTask(120, NOW, 'my-script')
      tracker.trackLayoutShift(0.05, [{ node: 'DIV' }])

      const tasks = tracker.getLongTasks()
      tasks.push({ id: 'x', duration: 999, startTime: 0, timestamp: 0 })
      expect(tracker.getLongTasks()).toHaveLength(1)

      const shifts = tracker.getLayoutShifts()
      shifts.pop()
      expect(tracker.getLayoutShifts()).toHaveLength(1)
    })

    it('clearHistory 清空 metrics / 长任务 / 布局偏移', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ longTaskCount: 0, longTaskDuration: 0 })
      tracker.trackLongTask(120, NOW)
      tracker.trackLayoutShift(0.05)

      tracker.clearHistory()

      expect(tracker.getHistory()).toHaveLength(0)
      expect(tracker.getLongTasks()).toHaveLength(0)
      expect(tracker.getLayoutShifts()).toHaveLength(0)
    })
  })

  // ==========================================================================
  // 边界路径
  // ==========================================================================
  describe('边界路径', () => {
    it('指标恰好等于阈值时不触发 issue', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({
        lcp: 2500,
        cls: 0.1,
        fid: 100,
        tbt: 300,
        longTaskCount: 10,
        longTaskDuration: 300,
      })

      expect(metrics.issues).toEqual([])
    })

    it('calculateCLS 只统计 1 秒会话窗口内的布局偏移', () => {
      const tracker = new RenderingTracker()
      tracker.trackLayoutShift(0.05) // t = NOW
      vi.setSystemTime(NOW + 2000)
      tracker.trackLayoutShift(0.1) // t = NOW+2000，超出上一个会话窗口

      expect(tracker.calculateCLS()).toBeCloseTo(0.1, 5)
    })

    it('calculateCLS 在窗口内的多次偏移会累加', () => {
      const tracker = new RenderingTracker()
      tracker.trackLayoutShift(0.02)
      vi.setSystemTime(NOW + 500)
      tracker.trackLayoutShift(0.03)

      expect(tracker.calculateCLS()).toBeCloseTo(0.05, 5)
    })

    it('历史长度超过 maxEntries 时保留最新的若干条', () => {
      const tracker = new RenderingTracker({ history: { maxEntries: 3, retentionDays: 30 } })
      for (let i = 0; i < 6; i++) {
        tracker.trackMetrics({ lcp: 1000 + i, longTaskCount: 0, longTaskDuration: 0 })
      }

      const history = tracker.getHistory()
      expect(history).toHaveLength(3)
      expect(history.map(m => m.lcp)).toEqual([1003, 1004, 1005])
    })

    it('updateConfig 生效且 getConfig 返回副本', () => {
      const tracker = new RenderingTracker()
      tracker.updateConfig({ rendering: { ...tracker.getConfig().rendering, lcpThreshold: 1000 } })

      expect(tracker.getConfig().rendering.lcpThreshold).toBe(1000)

      // getConfig 返回顶层副本（修改顶层字段不影响内部状态）
      const config = tracker.getConfig()
      expect(config).not.toBe(tracker.getConfig())
    })

    it('getConfig 默认继承 DEFAULT_CONFIG 的完整配置', () => {
      const tracker = new RenderingTracker()
      const config = tracker.getConfig()
      expect(config.rendering.clsThreshold).toBe(0.1)
      expect(config.rendering.longTaskThreshold).toBe(50)
      expect(config.history.maxEntries).toBe(1000)
      expect(config.database.slowQueryThreshold).toBe(1000)
      expect(config.api.slowRequestThreshold).toBe(2000)
    })
  })

  // ==========================================================================
  // 异常 / 归因路径
  // ==========================================================================
  describe('异常归因', () => {
    it('长任务数量超过 10 时标记 long-tasks', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({ longTaskCount: 11, longTaskDuration: 900 })

      expect(metrics.issues).toContain('long-tasks')
    })

    it('CLS 超过阈值时标记 high-cls', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({ cls: 0.2, longTaskCount: 0, longTaskDuration: 0 })

      expect(metrics.issues).toContain('high-cls')
    })

    it('LCP 超过阈值时标记 slow-lcp', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({ lcp: 3000, longTaskCount: 0, longTaskDuration: 0 })

      expect(metrics.issues).toContain('slow-lcp')
    })

    it('FID 超过阈值时标记 blocking-resource', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({ fid: 200, longTaskCount: 0, longTaskDuration: 0 })

      expect(metrics.issues).toContain('blocking-resource')
    })

    it('TBT 超过阈值时标记 long-tasks', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({ tbt: 400, longTaskCount: 0, longTaskDuration: 0 })

      expect(metrics.issues).toContain('long-tasks')
    })

    it('长任务数量与总时长同时超限时标记 blocking-resource', () => {
      const tracker = new RenderingTracker()
      const metrics = tracker.trackMetrics({ longTaskCount: 6, longTaskDuration: 400 })

      expect(metrics.issues).toContain('blocking-resource')
    })

    it('analyze 按严重度降序归因 criticalIssues 并给出描述', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ cls: 0.3, longTaskCount: 0, longTaskDuration: 0 })
      tracker.trackMetrics({ longTaskCount: 12, longTaskDuration: 900 })

      const analysis = tracker.analyze()
      const types = analysis.criticalIssues.map(i => i.type)
      expect(types[0]).toBe('high-cls')
      expect(types).toContain('long-tasks')

      const clsIssue = analysis.criticalIssues.find(i => i.type === 'high-cls')!
      expect(clsIssue.severity.level).toBe('high')
      expect(clsIssue.description).toBe('CLS values exceed 0.1 threshold')
      expect(clsIssue.affectedMetrics).toHaveLength(1)
    })

    it('analyze 识别 JavaScript 阻塞瓶颈并归因到最常见长任务来源', () => {
      const tracker = new RenderingTracker()
      tracker.trackLongTask(400, NOW, 'heavy-bundle')
      tracker.trackLongTask(400, NOW, 'heavy-bundle')
      tracker.trackLongTask(400, NOW, 'other-script')

      const analysis = tracker.analyze()
      const js = analysis.bottlenecks.find(b => b.type === 'javascript')!
      expect(js).toBeDefined()
      expect(js.severity.level).toBe('critical') // TBT = 1050ms > 600
      expect(js.source).toBe('heavy-bundle')
      expect(js.contribution).toBeGreaterThan(0)
    })

    it('analyze 识别布局偏移瓶颈并归因到主要 DOM 节点', () => {
      const tracker = new RenderingTracker()
      tracker.trackLayoutShift(0.2, [{ node: 'IMG' }])
      tracker.trackLayoutShift(0.2, [{ node: 'IMG' }])
      tracker.trackLayoutShift(0.05, [{ node: 'P' }])

      const analysis = tracker.analyze()
      const layout = analysis.bottlenecks.find(b => b.type === 'layout')!
      expect(layout).toBeDefined()
      expect(layout.source).toBe('IMG')
      expect(layout.contribution).toBeGreaterThan(0)
    })

    it('analyze 识别样式计算瓶颈', () => {
      const tracker = new RenderingTracker()
      tracker.trackLongTask(150, NOW)

      const analysis = tracker.analyze()
      const styling = analysis.bottlenecks.find(b => b.type === 'styling')!
      expect(styling).toBeDefined()
      expect(styling.source).toBe('CSS recalculation')
      expect(styling.contribution).toBeGreaterThan(0)
    })

    it('analyze 为长任务问题生成可执行建议', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ longTaskCount: 12, longTaskDuration: 900 })

      const analysis = tracker.analyze()
      const rec = analysis.recommendations.find(r => r.type === 'long-tasks')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Reduce JavaScript Execution Time')
      expect(rec.actionItems.length).toBeGreaterThan(0)
      expect(rec.complexity).toBe('medium')
    })
  })
})
