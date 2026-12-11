/**
 * T522-performance-rootcause
 * 补充用例 —— 覆盖归因域的「建议模板全覆盖 / 严重度分级分支 / PerformanceObserver 接线」，
 * 以及 API / 数据库两侧尚未被主用例触达的建议模板与阈值分支。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { RenderingTracker } from '../rendering-tracker'
import { APITracker } from '../api-tracker'
import { DatabaseTracker } from '../database-tracker'

const NOW = 1700000000000

describe('归因域补充用例', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // ==========================================================================
  // 渲染：严重度分级与建议模板
  // ==========================================================================
  describe('RenderingTracker 严重度与建议模板', () => {
    it('LCP 极慢时严重度分被提升且仍保持 high 级别', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ lcp: 5000, longTaskCount: 0, longTaskDuration: 0 })

      const issue = tracker.analyze().criticalIssues.find(i => i.type === 'slow-lcp')!
      expect(issue).toBeDefined()
      expect(issue.severity.level).toBe('high')
      expect(issue.severity.score).toBeGreaterThan(60)
      expect(issue.severity.label).toBe('🟠 High - Should be addressed soon')
      expect(issue.impact).toContain('Latest LCP: 5000ms (threshold: 2500ms)')
    })

    it('CLP 极差时 high-cls 严重度分被提升', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ cls: 0.3, longTaskCount: 0, longTaskDuration: 0 })

      const issue = tracker.analyze().criticalIssues.find(i => i.type === 'high-cls')!
      expect(issue.severity.level).toBe('high')
      expect(issue.severity.score).toBeGreaterThan(60)
    })

    it('为 slow-lcp 生成 LCP 优化建议', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ lcp: 4000, longTaskCount: 0, longTaskDuration: 0 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'slow-lcp')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Improve Largest Contentful Paint')
      expect(rec.complexity).toBe('medium')
    })

    it('为 high-cls 生成 CLS 优化建议', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ cls: 0.3, longTaskCount: 0, longTaskDuration: 0 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'high-cls')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Reduce Cumulative Layout Shift')
      expect(rec.complexity).toBe('low')
    })

    it('为 blocking-resource 生成渲染阻塞优化建议', () => {
      const tracker = new RenderingTracker()
      tracker.trackMetrics({ longTaskCount: 6, longTaskDuration: 400 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'blocking-resource')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Eliminate Render-Blocking Resources')
    })

    it('TBT 刚过阈值时 JavaScript 瓶颈为 high 严重度', () => {
      const tracker = new RenderingTracker()
      tracker.trackLongTask(400, NOW) // TBT = 350ms，刚过 300ms 阈值

      const js = tracker.analyze().bottlenecks.find(b => b.type === 'javascript')!
      expect(js).toBeDefined()
      expect(js.severity.level).toBe('high')
      expect(js.description).toBe('JavaScript execution is blocking the main thread')
    })

    it('CLS 轻微偏移不产生布局瓶颈', () => {
      const tracker = new RenderingTracker()
      tracker.trackLayoutShift(0.02)

      expect(tracker.analyze().bottlenecks.find(b => b.type === 'layout')).toBeUndefined()
    })

    it('窗口内累积 CLS 触发布局瓶颈并给出严重度', () => {
      const tracker = new RenderingTracker()
      tracker.trackLayoutShift(0.15)

      const layout = tracker.analyze().bottlenecks.find(b => b.type === 'layout')!
      expect(layout.severity.level).toBe('high')
    })
  })

  // ==========================================================================
  // 渲染：PerformanceObserver 接线（浏览器 API 属外部边界）
  // ==========================================================================
  describe('RenderingTracker PerformanceObserver 接线', () => {
    it('浏览器不支持 PerformanceObserver 时不抛异常', () => {
      const original = (window as any).PerformanceObserver
      delete (window as any).PerformanceObserver
      try {
        expect(() => new RenderingTracker()).not.toThrow()
      } finally {
        if (original) (window as any).PerformanceObserver = original
      }
    })

    it('PerformanceObserver 回调把长任务写入历史', () => {
      const observers: Array<{ cb: (list: any) => void; types: string[] }> = []
      const Original = (window as any).PerformanceObserver
      ;(window as any).PerformanceObserver = class {
        constructor(cb: (list: any) => void) {
          observers.push({ cb, types: [] })
        }
        observe(opts: { entryTypes: string[] }) {
          observers[observers.length - 1].types = opts.entryTypes
        }
        disconnect() {}
      }

      try {
        const tracker = new RenderingTracker()
        expect(observers.length).toBeGreaterThan(0)

        const longTaskObserver = observers.find(o => o.types.includes('longtask'))!
        longTaskObserver.cb({
          getEntries: () => [
            { duration: 200, startTime: 10, attribution: [{ name: 'heavy-render' }] },
            { duration: 10, startTime: 20 },
          ],
        })

        const tasks = tracker.getLongTasks()
        expect(tasks).toHaveLength(1)
        expect(tasks[0].duration).toBe(200)
        expect(tasks[0].attribution).toBe('heavy-render')
      } finally {
        if (Original) (window as any).PerformanceObserver = Original
        else delete (window as any).PerformanceObserver
      }
    })

    it('PerformanceObserver 回调忽略有输入的布局偏移', () => {
      const observers: Array<{ cb: (list: any) => void; types: string[] }> = []
      const Original = (window as any).PerformanceObserver
      ;(window as any).PerformanceObserver = class {
        constructor(cb: (list: any) => void) {
          observers.push({ cb, types: [] })
        }
        observe(opts: { entryTypes: string[] }) {
          observers[observers.length - 1].types = opts.entryTypes
        }
        disconnect() {}
      }

      try {
        const tracker = new RenderingTracker()
        const lsObserver = observers.find(o => o.types.includes('layout-shift'))!
        lsObserver.cb({
          getEntries: () => [
            { value: 0.2, hadRecentInput: true, sources: [] },
            { value: 0.05, hadRecentInput: false, sources: [{ node: { nodeName: 'DIV' } }] },
          ],
        })

        const shifts = tracker.getLayoutShifts()
        expect(shifts).toHaveLength(1)
        expect(shifts[0].value).toBe(0.05)
      } finally {
        if (Original) (window as any).PerformanceObserver = Original
        else delete (window as any).PerformanceObserver
      }
    })
  })

  // ==========================================================================
  // API：剩余建议模板与严重度分支
  // ==========================================================================
  describe('APITracker 建议模板与严重度', () => {
    const base = { endpoint: '/api/x', method: 'GET' as const, duration: 100, statusCode: 200 }

    it('为 timeout 生成超时治理建议', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, duration: 35000 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'timeout')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Address Request Timeouts')
    })

    it('超时次数超过 5 次时严重度分被追加提升', () => {
      const tracker = new APITracker()
      for (let i = 0; i < 6; i++) {
        tracker.trackRequest({ ...base, duration: 35000 })
      }

      const issue = tracker.analyze().criticalIssues.find(i => i.type === 'timeout')!
      expect(issue.severity.level).toBe('high')
      expect(issue.severity.score).toBeGreaterThanOrEqual(60)
    })

    it('为 client-error 生成参数校验建议', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, statusCode: 404 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'client-error')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Fix Client Errors')
    })

    it('为 rate-limit 生成限流策略建议', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, statusCode: 429 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'rate-limit')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Address Rate Limiting')
    })

    it('为 connection-error 生成连通性排查建议', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, duration: 0 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'connection-error')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Fix Connection Errors')
    })

    it('为 large-payload 生成压缩/分页建议', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, responseSize: 2 * 1024 * 1024 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'large-payload')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Optimize Payload Size')
    })

    it('为 caching-miss 生成缓存建议', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, cacheStatus: 'miss' })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'caching-miss')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Implement Caching')
    })

    it('平均响应耗时超过 5s 时严重度分被追加提升', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base, duration: 6000 })
      tracker.trackRequest({ ...base, duration: 6000, statusCode: 500 })

      const issue = tracker.analyze().criticalIssues.find(i => i.type === 'server-error')!
      expect(issue.severity.level).toBe('critical')
      expect(issue.severity.score).toBeGreaterThanOrEqual(80)
    })

    it('无 payload / responseSize 时平均响应体大小为 0', () => {
      const tracker = new APITracker()
      tracker.trackRequest({ ...base })

      expect(tracker.analyze().requestStatistics.averagePayloadSize).toBe(0)
    })
  })

  // ==========================================================================
  // 数据库：剩余建议模板与阈值分支
  // ==========================================================================
  describe('DatabaseTracker 建议模板与阈值分支', () => {
    const base = { query: 'SELECT id FROM users', duration: 50, operation: 'SELECT' as const, table: 'users' }

    it('为 full-scan 生成加索引建议', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({
        ...base,
        executionPlan: { scanType: 'full', scanCount: 1, filterCost: 0.1, estimatedRows: 10 },
      })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'full-scan')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Add Index to Avoid Full Scans')
    })

    it('为 missing-index 生成索引分析建议', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({
        ...base,
        query: 'SELECT * FROM users WHERE id = ?',
        duration: 300,
      })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'missing-index')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Add Missing Indexes')
    })

    it('为 n-plus-1 生成批处理建议', () => {
      const tracker = new DatabaseTracker()
      for (let i = 0; i < 4; i++) {
        tracker.trackQuery({ ...base, query: 'SELECT * FROM orders WHERE o = ?' })
      }

      const rec = tracker.analyze().recommendations.find(r => r.type === 'n-plus-1')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Fix N+1 Query Pattern')
    })

    it('为 large-result 生成分页建议', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...base, rowCount: 50000 })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'large-result')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Optimize Large Result Sets')
    })

    it('为 inefficient-where 生成 WHERE 优化建议', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...base, query: 'SELECT * FROM users WHERE UPPER(name) = ?' })

      const rec = tracker.analyze().recommendations.find(r => r.type === 'inefficient-where')!
      expect(rec).toBeDefined()
      expect(rec.title).toBe('Optimize WHERE Clauses')
    })

    it('WHERE 中含 OR 且耗时 > 100ms 时判定为低效 WHERE', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...base,
        query: 'SELECT * FROM users WHERE a = ? OR b = ?',
        duration: 200,
      })

      expect(q.issues).toContain('inefficient-where')
    })

    it('WHERE 中含 OR 但耗时 <= 100ms 时不判定低效 WHERE', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...base,
        query: 'SELECT * FROM users WHERE a = ? OR b = ?',
        duration: 100,
      })

      expect(q.issues).not.toContain('inefficient-where')
    })

    it('分析结果按严重度降序排列建议', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...base, duration: 3000 })
      tracker.trackQuery({
        ...base,
        query: 'SELECT * FROM users WHERE id = ?',
        duration: 300,
      })

      const recs = tracker.analyze().recommendations
      const scores = recs.map(r => r.severity.score)
      expect(scores).toEqual([...scores].sort((a, b) => b - a))
    })
  })
})
