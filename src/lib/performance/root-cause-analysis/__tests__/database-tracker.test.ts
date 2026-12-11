/**
 * T522-performance-rootcause
 * DatabaseTracker 单元测试 —— 覆盖慢查询追踪、SQL 脱敏、索引/N+1/锁等待归因与统计聚合。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { DatabaseTracker } from '../database-tracker'

const NOW = 1700000000000

const baseQuery = {
  query: 'SELECT id, name FROM users',
  duration: 50,
  operation: 'SELECT' as const,
  table: 'users',
}

describe('DatabaseTracker', () => {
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
    it('trackQuery 生成唯一 id 并记录时间戳', () => {
      const tracker = new DatabaseTracker()
      const a = tracker.trackQuery({ ...baseQuery })
      const b = tracker.trackQuery({ ...baseQuery })

      expect(a.id).toMatch(/^query-/)
      expect(b.id).not.toBe(a.id)
      expect(a.timestamp).toBe(NOW)
      expect(tracker.getHistory()).toHaveLength(2)
    })

    it('健康查询不产生任何 issue', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({ ...baseQuery })

      expect(q.issues).toEqual([])
    })

    it('trackQueries 批量追踪返回等长数组', () => {
      const tracker = new DatabaseTracker()
      const result = tracker.trackQueries([
        { ...baseQuery, table: 'a' },
        { ...baseQuery, table: 'b' },
      ])

      expect(result).toHaveLength(2)
      expect(tracker.getHistory()).toHaveLength(2)
    })

    it('analyze 对健康数据返回零慢查询与空 issue 列表', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...baseQuery, duration: 100 })
      tracker.trackQuery({ ...baseQuery, duration: 200 })

      const analysis = tracker.analyze()
      expect(analysis.slowQueries).toHaveLength(0)
      expect(analysis.criticalIssues).toHaveLength(0)
      expect(analysis.queryStatistics.totalQueries).toBe(2)
      expect(analysis.queryStatistics.averageDuration).toBe(150)
      expect(analysis.queryStatistics.slowQueriesCount).toBe(0)
    })

    it('getHistory 返回副本，外部修改不影响内部状态', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...baseQuery })

      const history = tracker.getHistory()
      history.pop()
      expect(tracker.getHistory()).toHaveLength(1)
    })

    it('clearHistory 清空查询历史', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...baseQuery, duration: 2000 })
      tracker.clearHistory()

      expect(tracker.getHistory()).toHaveLength(0)
      expect(tracker.analyze().queryStatistics.totalQueries).toBe(0)
    })

    it('analyze 统计按表分组数量与 topSlowQueries', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...baseQuery, table: 'users', duration: 100 })
      tracker.trackQuery({ ...baseQuery, table: 'users', duration: 300 })
      tracker.trackQuery({ ...baseQuery, table: 'orders', duration: 200 })

      const stats = tracker.analyze().queryStatistics
      expect(stats.queriesByTable.get('users')).toBe(2)
      expect(stats.queriesByTable.get('orders')).toBe(1)
      expect(stats.topSlowQueries[0].duration).toBe(300)
    })
  })

  // ==========================================================================
  // 边界路径
  // ==========================================================================
  describe('边界路径', () => {
    it('耗时恰好等于慢查询阈值时不标记 slow-query', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({ ...baseQuery, duration: 1000 })

      expect(q.issues).not.toContain('slow-query')
      expect(tracker.getSlowQueries()).toHaveLength(0)
    })

    it('行数恰好等于结果集上限时不标记 large-result', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({ ...baseQuery, rowCount: 10000 })

      expect(q.issues).not.toContain('large-result')
    })

    it('WHERE 列 = ? 且耗时 <= 100ms 时不判定缺少索引', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: 'SELECT * FROM users WHERE id = ?',
        duration: 100,
      })

      expect(q.issues).not.toContain('missing-index')
    })

    it('已有索引（indexUsed）时不判定缺少索引', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: 'SELECT * FROM users WHERE id = ?',
        duration: 500,
        executionPlan: {
          scanType: 'index',
          scanCount: 1,
          indexUsed: 'idx_users_id',
          filterCost: 0.1,
          estimatedRows: 10,
        },
      })

      expect(q.issues).not.toContain('missing-index')
    })

    it('历史长度超过 maxEntries 时只保留最新条目', () => {
      const tracker = new DatabaseTracker({ history: { maxEntries: 2, retentionDays: 30 } })
      tracker.trackQuery({ ...baseQuery, table: 'a' })
      tracker.trackQuery({ ...baseQuery, table: 'b' })
      tracker.trackQuery({ ...baseQuery, table: 'c' })

      expect(tracker.getHistory().map(q => q.table)).toEqual(['b', 'c'])
    })

    it('updateConfig 生效且 getConfig 返回顶层副本', () => {
      const tracker = new DatabaseTracker()
      tracker.updateConfig({
        database: { ...tracker.getConfig().database, slowQueryThreshold: 200 },
      })

      expect(tracker.getConfig().database.slowQueryThreshold).toBe(200)
      expect(tracker.getConfig()).not.toBe(tracker.getConfig())
    })

    it('updateConfig 收紧阈值后立即影响新查询的 issue 判定', () => {
      const tracker = new DatabaseTracker()
      tracker.updateConfig({
        database: { ...tracker.getConfig().database, slowQueryThreshold: 10 },
      })

      const q = tracker.trackQuery({ ...baseQuery, duration: 50 })
      expect(q.issues).toContain('slow-query')
    })

    it('不满足 N+1 数量门槛（<3 次相似查询）时不标记 n-plus-1', () => {
      const tracker = new DatabaseTracker()
      const q1 = tracker.trackQuery({ ...baseQuery, query: 'SELECT * FROM orders WHERE o = ?' })
      const q2 = tracker.trackQuery({ ...baseQuery, query: 'SELECT * FROM orders WHERE o = ?' })
      const q3 = tracker.trackQuery({ ...baseQuery, query: 'SELECT * FROM orders WHERE o = ?' })

      expect(q1.issues).not.toContain('n-plus-1')
      expect(q2.issues).not.toContain('n-plus-1')
      expect(q3.issues).not.toContain('n-plus-1')
    })

    it('WHERE 中无函数、无前导通配符、无 OR 时不判定低效 WHERE', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: 'SELECT * FROM users WHERE id = ? AND status = ?',
        duration: 20,
      })

      expect(q.issues).not.toContain('inefficient-where')
    })
  })

  // ==========================================================================
  // 异常 / 归因路径
  // ==========================================================================
  describe('异常归因', () => {
    it('慢查询标记 slow-query 并进入慢查询列表', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({ ...baseQuery, duration: 1500 })

      expect(q.issues).toContain('slow-query')
      expect(tracker.getSlowQueries()).toHaveLength(1)
    })

    it('全表扫描标记 full-scan', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        executionPlan: {
          scanType: 'full',
          scanCount: 1,
          filterCost: 0.1,
          estimatedRows: 10,
        },
      })

      expect(q.issues).toContain('full-scan')
    })

    it('结果集过大标记 large-result', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({ ...baseQuery, rowCount: 10001 })

      expect(q.issues).toContain('large-result')
    })

    it('全表扫描且预估行数大时同时判定缺少索引', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        executionPlan: {
          scanType: 'full',
          scanCount: 1,
          filterCost: 0.1,
          estimatedRows: 5000,
        },
      })

      expect(q.issues).toContain('full-scan')
      expect(q.issues).toContain('missing-index')
    })

    it('过滤代价过高时判定缺少索引', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        executionPlan: {
          scanType: 'index',
          scanCount: 1,
          filterCost: 0.9,
          estimatedRows: 10,
        },
      })

      expect(q.issues).toContain('missing-index')
    })

    it('WHERE 列 = ? 且慢查询时判定缺少索引', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: 'SELECT * FROM users WHERE id = ?',
        duration: 300,
      })

      expect(q.issues).toContain('missing-index')
    })

    it('第 4 次相同模式的查询被判定为 N+1', () => {
      const tracker = new DatabaseTracker()
      for (let i = 0; i < 3; i++) {
        tracker.trackQuery({ ...baseQuery, query: 'SELECT * FROM orders WHERE o = ?' })
      }
      const fourth = tracker.trackQuery({ ...baseQuery, query: 'SELECT * FROM orders WHERE o = ?' })

      expect(fourth.issues).toContain('n-plus-1')
    })

    it('超过 5 秒的范围扫描判定为锁等待', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        duration: 6000,
        executionPlan: {
          scanType: 'range',
          scanCount: 1,
          filterCost: 0.1,
          estimatedRows: 10,
        },
      })

      expect(q.issues).toContain('lock-wait')
      expect(q.issues).toContain('slow-query')
    })

    it('WHERE 中使用函数判定为低效 WHERE', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: 'SELECT * FROM users WHERE LOWER(name) = ?',
      })

      expect(q.issues).toContain('inefficient-where')
    })

    it('LIKE 前导通配符判定为低效 WHERE', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: "SELECT * FROM users WHERE name LIKE '%smith'",
      })

      expect(q.issues).toContain('inefficient-where')
    })

    it('SQL 中的敏感字段名被脱敏为 [REDACTED]', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: "SELECT * FROM users WHERE password = 'secret-value'",
      })

      expect(q.query).toContain('[REDACTED]')
      expect(q.query).not.toContain('secret-value')
    })

    it('SQL 字面量与数字被参数化脱敏', () => {
      const tracker = new DatabaseTracker()
      const q = tracker.trackQuery({
        ...baseQuery,
        query: "SELECT * FROM users WHERE name = 'alice' AND age = 30",
      })

      expect(q.query).not.toContain('alice')
      expect(q.query).toContain('?')
    })

    it('analyze 按严重度排序归因 issue 并给出描述与影响', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({
        ...baseQuery,
        duration: 7000,
        table: 'orders',
        executionPlan: {
          scanType: 'range',
          scanCount: 1,
          filterCost: 0.1,
          estimatedRows: 10,
        },
      })

      const analysis = tracker.analyze()
      const issue = analysis.criticalIssues.find(i => i.type === 'lock-wait')!
      expect(issue).toBeDefined()
      expect(issue.severity.level).toBe('high')
      expect(issue.description).toBe('1 queries show lock wait symptoms')
      expect(issue.table).toBe('orders')
      expect(issue.impact).toContain('7000ms')
    })

    it('analyze 为慢查询生成优化建议', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...baseQuery, duration: 2000 })

      const analysis = tracker.analyze()
      const rec = analysis.recommendations.find(r => r.type === 'slow-query')!
      expect(rec).toBeDefined()
      expect(rec.actionItems.length).toBeGreaterThan(0)
      expect(['low', 'medium', 'high']).toContain(rec.complexity)
    })

    it('analyze 统计按 issue 类型的聚合计数', () => {
      const tracker = new DatabaseTracker()
      tracker.trackQuery({ ...baseQuery, duration: 2000 })
      tracker.trackQuery({ ...baseQuery, duration: 3000 })

      const stats = tracker.analyze().queryStatistics
      expect(stats.queriesByType.get('slow-query')).toBe(2)
      expect(stats.slowQueriesCount).toBe(2)
      expect(stats.slowQueryThreshold).toBe(1000)
    })
  })
})
