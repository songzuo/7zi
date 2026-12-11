/**
 * T867 — src/lib/db/feedback.ts 单元测试
 *
 * 被测对象：src/lib/db/feedback.ts（312 行）
 *   - initializeFeedbackTables()
 *   - getFeedbackStatistics()
 *   - getRatingStatistics(filters?)
 *
 * 桩点边界：**只桩 `@/lib/db/index`（即 src/lib/db/index.ts）的 getDatabaseAsync**，
 * 返回一个可控的假 db（exec / queryRows 为 vi.fn）。
 * 被测的 SQL 组装、参数拼装、结果归约（reduce）与四舍五入逻辑全部真跑。
 *
 * logger 不做模块级 mock —— 使用真实 logger 实例，仅用 vi.spyOn 静默并断言调用，
 * 避免 Sentry / console 噪声。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { logger } from '@/lib/logger'

// ---------------------------------------------------------------------------
// 桩：可控假 db（vi.hoisted 保证在 vi.mock 工厂提升后仍可用）
// ---------------------------------------------------------------------------
const dbMock = vi.hoisted(() => ({
  exec: vi.fn(),
  queryRows: vi.fn(),
}))

vi.mock('../index', () => ({
  getDatabaseAsync: vi.fn().mockResolvedValue(dbMock),
}))

const { initializeFeedbackTables, getFeedbackStatistics, getRatingStatistics } = await import(
  '../feedback'
)

// ---------------------------------------------------------------------------
// 假 db 的 SQL 路由：按正则匹配返回预置行，未命中返回 []
// ---------------------------------------------------------------------------
interface Route {
  re: RegExp
  rows: Record<string, unknown>[]
}

let routes: Map<string, Route> = new Map()

/** 覆盖式设置路由：同 source 的正则替换，未出现的保留原有路由 */
function setRoutes(list: Array<[RegExp, Record<string, unknown>[]]>): void {
  for (const [re, rows] of list) {
    routes.set(re.source, { re, rows })
  }
}

/** 清空全部路由（用于「查询全部返回 []」的场景） */
function clearRoutes(): void {
  routes = new Map()
}

beforeEach(() => {
  vi.clearAllMocks()
  routes = new Map()
  dbMock.exec.mockReset()
  dbMock.queryRows.mockReset()
  dbMock.queryRows.mockImplementation((sql: string) => {
    for (const r of routes.values()) {
      if (r.re.test(sql)) return r.rows
    }
    return []
  })
  vi.spyOn(logger, 'info').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

/** 取出所有 exec 的第一个参数（SQL 文本） */
function execSqls(): string[] {
  return dbMock.exec.mock.calls.map((c) => String(c[0]))
}

/** 取出所有 queryRows 的第一个参数（SQL 文本） */
function querySqls(): string[] {
  return dbMock.queryRows.mock.calls.map((c) => String(c[0]))
}

// ===========================================================================
// initializeFeedbackTables
// ===========================================================================

describe('T867 initializeFeedbackTables', () => {
  it('T867-01 源码实际 exec 次数为 24（6 张表 + 18 条索引）', async () => {
    await initializeFeedbackTables()
    expect(dbMock.exec).toHaveBeenCalledTimes(24)
  })

  it('T867-02 创建 feedbacks 表（SQL 含 CREATE TABLE IF NOT EXISTS feedbacks）', async () => {
    await initializeFeedbackTables()
    expect(dbMock.exec).toHaveBeenCalledWith(expect.stringContaining('CREATE TABLE IF NOT EXISTS feedbacks'))
  })

  it('T867-03 创建 ratings 表', async () => {
    await initializeFeedbackTables()
    expect(dbMock.exec).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS ratings')
    )
  })

  it('T867-04 创建 helpful_votes 表（第 4 个 CREATE TABLE exec）', async () => {
    await initializeFeedbackTables()
    expect(dbMock.exec).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS helpful_votes')
    )
  })

  it('T867-05 创建 feedback_attachments 表', async () => {
    await initializeFeedbackTables()
    expect(dbMock.exec).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS feedback_attachments')
    )
  })

  it('T867-06 创建 spam_detection_logs 表', async () => {
    await initializeFeedbackTables()
    expect(dbMock.exec).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS spam_detection_logs')
    )
  })

  it('T867-07 创建 feedback_notifications 表', async () => {
    await initializeFeedbackTables()
    expect(dbMock.exec).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS feedback_notifications')
    )
  })

  it('T867-08 6 张表全部建好（CREATE TABLE 出现 6 次）', async () => {
    await initializeFeedbackTables()
    const creates = execSqls().filter((s) => /CREATE TABLE/i.test(s))
    expect(creates).toHaveLength(6)
  })

  it('T867-09 18 条 CREATE INDEX 语句', async () => {
    await initializeFeedbackTables()
    const indexes = execSqls().filter((s) => /CREATE INDEX/i.test(s))
    expect(indexes).toHaveLength(18)
  })

  it('T867-10 每条 exec 的第一个参数都是字符串', async () => {
    await initializeFeedbackTables()
    for (const call of dbMock.exec.mock.calls) {
      expect(typeof call[0]).toBe('string')
    }
  })

  it('T867-11 indexes 覆盖 feedbacks/ratings/helpful_votes 的关键列', async () => {
    await initializeFeedbackTables()
    const sql = execSqls().join('\n')
    expect(sql).toContain('idx_feedbacks_user_id')
    expect(sql).toContain('idx_feedbacks_status')
    expect(sql).toContain('idx_feedbacks_created_at')
    expect(sql).toContain('idx_ratings_target')
    expect(sql).toContain('idx_helpful_votes_rating_id')
    expect(sql).toContain('idx_feedback_notifications_read_at')
  })

  it('T867-12 初始化过程不发起任何 queryRows 查询', async () => {
    await initializeFeedbackTables()
    expect(dbMock.queryRows).not.toHaveBeenCalled()
  })

  it('T867-13 记录了「开始初始化」与「初始化完成」两条 info 日志', async () => {
    await initializeFeedbackTables()
    expect(logger.info).toHaveBeenCalledWith(
      'Initializing feedback tables',
      expect.objectContaining({ category: 'db' })
    )
    expect(logger.info).toHaveBeenCalledWith(
      'Feedback tables initialized successfully',
      expect.objectContaining({ category: 'db' })
    )
  })

  it('T867-14 feedbacks 表结构含 status/priority CHECK 约束与默认 pending/medium', async () => {
    await initializeFeedbackTables()
    const feedbacksSql = execSqls().find((s) => s.includes('CREATE TABLE IF NOT EXISTS feedbacks'))
    expect(feedbacksSql).toBeTruthy()
    expect(feedbacksSql).toContain("status TEXT NOT NULL DEFAULT 'pending'")
    expect(feedbacksSql).toContain("priority TEXT NOT NULL DEFAULT 'medium'")
    expect(feedbacksSql).toContain('CHECK(rating >= 1 AND rating <= 5)')
  })
})

// ===========================================================================
// getFeedbackStatistics
// ===========================================================================

describe('T867 getFeedbackStatistics', () => {
  const FEEDBACK_ROUTES: Array<[RegExp, Record<string, unknown>[]]> = [
    [/SELECT COUNT\(\*\) as count FROM feedbacks/, [{ count: 42 }]],
    [/SELECT status, COUNT\(\*\) as count FROM feedbacks GROUP BY status/, [
      { status: 'pending', count: 10 },
      { status: 'resolved', count: 32 },
    ]],
    [/SELECT type, COUNT\(\*\) as count FROM feedbacks GROUP BY type/, [
      { type: 'bug', count: 7 },
      { type: 'feature', count: 35 },
    ]],
    [/SELECT priority, COUNT\(\*\) as count FROM feedbacks GROUP BY priority/, [
      { priority: 'high', count: 12 },
      { priority: 'low', count: 30 },
    ]],
    [/SELECT AVG\(rating\) as avg FROM feedbacks/, [{ avg: 4.26 }]],
    [/SELECT rating, COUNT\(\*\) as count FROM feedbacks GROUP BY rating ORDER BY rating/, [
      { rating: 3, count: 4 },
      { rating: 5, count: 38 },
    ]],
  ]

  beforeEach(() => {
    setRoutes(FEEDBACK_ROUTES)
  })

  it('T867-15 total 取自 COUNT(*) 行', async () => {
    const stats = await getFeedbackStatistics()
    expect(stats.total).toBe(42)
  })

  it('T867-16 by_status 由 GROUP BY status 行归约', async () => {
    const stats = await getFeedbackStatistics()
    expect(stats.by_status).toEqual({ pending: 10, resolved: 32 })
  })

  it('T867-17 by_type 由 GROUP BY type 行归约', async () => {
    const stats = await getFeedbackStatistics()
    expect(stats.by_type).toEqual({ bug: 7, feature: 35 })
  })

  it('T867-18 by_priority 由 GROUP BY priority 行归约', async () => {
    const stats = await getFeedbackStatistics()
    expect(stats.by_priority).toEqual({ high: 12, low: 30 })
  })

  it('T867-19 average_rating 四舍五入到 1 位（4.26 → 4.3）', async () => {
    const stats = await getFeedbackStatistics()
    expect(stats.average_rating).toBe(4.3)
  })

  it('T867-20 average_rating 4.24 → 4.2（不足半则舍去）', async () => {
    setRoutes([[/SELECT AVG\(rating\) as avg FROM feedbacks/, [{ avg: 4.24 }]]])
    const stats = await getFeedbackStatistics()
    expect(stats.average_rating).toBe(4.2)
  })

  it('T867-21 AVG 为 null → average_rating = 0', async () => {
    setRoutes([[/SELECT AVG\(rating\) as avg FROM feedbacks/, [{ avg: null }]]])
    const stats = await getFeedbackStatistics()
    expect(stats.average_rating).toBe(0)
  })

  it('T867-22 AVG 为 0 → average_rating = 0（0 是 falsy，走兜底分支）', async () => {
    setRoutes([[/SELECT AVG\(rating\) as avg FROM feedbacks/, [{ avg: 0 }]]])
    const stats = await getFeedbackStatistics()
    expect(stats.average_rating).toBe(0)
  })

  it('T867-23 rating_distribution 恒含 1..5 五个键，缺档补 0', async () => {
    const stats = await getFeedbackStatistics()
    expect(Object.keys(stats.rating_distribution).sort()).toEqual(['1', '2', '3', '4', '5'])
    expect(stats.rating_distribution).toEqual({ 1: 0, 2: 0, 3: 4, 4: 0, 5: 38 })
  })

  it('T867-24 rating_distribution 中出现的非 1..5 档位也会被原样写入（锁定现状）', async () => {
    setRoutes([
      [/SELECT rating, COUNT\(\*\) as count FROM feedbacks GROUP BY rating ORDER BY rating/, [
        { rating: 6, count: 2 },
      ]],
    ])
    const stats = await getFeedbackStatistics()
    expect(stats.rating_distribution[6]).toBe(2)
    expect(stats.rating_distribution[1]).toBe(0)
  })

  it('T867-25 各分组查询为空时 by_status 为空对象（不报错）', async () => {
    clearRoutes()
    setRoutes([
      [/SELECT COUNT\(\*\) as count FROM feedbacks/, [{ count: 0 }]],
      [/SELECT AVG\(rating\) as avg FROM feedbacks/, [{ avg: null }]],
    ])
    const stats = await getFeedbackStatistics()
    expect(stats.by_status).toEqual({})
    expect(stats.by_type).toEqual({})
    expect(stats.by_priority).toEqual({})
  })

  it('T867-26 空表（queryRows 全部返回 []）→ totalResult 为 undefined，抛 TypeError（锁定现状）', async () => {
    clearRoutes()
    await expect(getFeedbackStatistics()).rejects.toThrow(TypeError)
  })

  it('T867-27 统计共发起 6 次 queryRows，SQL 文本互不相同', async () => {
    await getFeedbackStatistics()
    expect(dbMock.queryRows).toHaveBeenCalledTimes(6)
    const sqls = querySqls()
    expect(new Set(sqls).size).toBe(6)
    expect(sqls[0]).toBe('SELECT COUNT(*) as count FROM feedbacks')
    expect(sqls[1]).toBe('SELECT status, COUNT(*) as count FROM feedbacks GROUP BY status')
  })

  it('T867-28 getFeedbackStatistics 不传 params（queryRows 只被以 1 个参数调用）', async () => {
    await getFeedbackStatistics()
    for (const call of dbMock.queryRows.mock.calls) {
      expect(call.length).toBe(1)
    }
  })

  it('T867-29 返回对象的键集合固定为 6 个', async () => {
    const stats = await getFeedbackStatistics()
    expect(Object.keys(stats).sort()).toEqual([
      'average_rating',
      'by_priority',
      'by_status',
      'by_type',
      'rating_distribution',
      'total',
    ])
  })
})

// ===========================================================================
// getRatingStatistics
// ===========================================================================

describe('T867 getRatingStatistics', () => {
  const RATING_ROUTES: Array<[RegExp, Record<string, unknown>[]]> = [
    [/SELECT COUNT\(\*\) as count FROM ratings/, [{ count: 20 }]],
    [/SELECT AVG\(rating\) as avg FROM ratings/, [{ avg: 3.75 }]],
    [/SELECT rating, COUNT\(\*\) as count FROM ratings .*GROUP BY rating ORDER BY rating/, [
      { rating: 2, count: 3 },
      { rating: 5, count: 17 },
    ]],
    [/SELECT target_type, COUNT\(\*\) as count FROM ratings/, [
      { target_type: 'agent', count: 12 },
      { target_type: 'task', count: 8 },
    ]],
    [/is_helpful = 1/, [{ count: 2 }]],
    [/is_helpful = 0/, [{ count: 1 }]],
  ]

  beforeEach(() => {
    setRoutes(RATING_ROUTES)
  })

  it('T867-30 无 filters 时 whereClause 为空串、params 为 []', async () => {
    const stats = await getRatingStatistics()
    expect(dbMock.queryRows.mock.calls[0][0]).toBe('SELECT COUNT(*) as count FROM ratings ')
    expect(dbMock.queryRows.mock.calls[0][1]).toEqual([])
    expect(stats.total).toBe(20)
  })

  it('T867-31 无 filters 时 total/avg/distribution 三条 SQL 均以 "FROM ratings " 结尾（无 WHERE）', async () => {
    await getRatingStatistics()
    const sqls = querySqls()
    expect(sqls[0]).toContain('FROM ratings ')
    expect(sqls[1]).toContain('FROM ratings ')
    expect(sqls[2]).toContain('FROM ratings ')
    expect(sqls.slice(0, 3).every((s) => !s.includes('WHERE'))).toBe(true)
  })

  it('T867-32 只有 target_type 时 WHERE 含 1 个占位符、params 长度 1', async () => {
    await getRatingStatistics({ target_type: 'agent' })
    expect(dbMock.queryRows.mock.calls[0][0]).toBe('SELECT COUNT(*) as count FROM ratings WHERE target_type = ?')
    expect(dbMock.queryRows.mock.calls[0][1]).toEqual(['agent'])
  })

  it('T867-33 target_type + target_id 时 WHERE 含 2 个占位符、params 长度 2', async () => {
    await getRatingStatistics({ target_type: 'agent', target_id: 'a-1' })
    expect(dbMock.queryRows.mock.calls[0][0]).toBe(
      'SELECT COUNT(*) as count FROM ratings WHERE target_type = ? AND target_id = ?'
    )
    expect(dbMock.queryRows.mock.calls[0][1]).toEqual(['agent', 'a-1'])
  })

  it('T867-34 只传 target_id（无 target_type）→ 忽略该过滤条件，whereClause 为空', async () => {
    await getRatingStatistics({ target_id: 'a-1' })
    expect(dbMock.queryRows.mock.calls[0][0]).toBe('SELECT COUNT(*) as count FROM ratings ')
    expect(dbMock.queryRows.mock.calls[0][1]).toEqual([])
  })

  it('T867-35 average_rating 四舍五入到 1 位（3.75 → 3.8）', async () => {
    const stats = await getRatingStatistics()
    expect(stats.average_rating).toBe(3.8)
  })

  it('T867-36 AVG 为 null → average_rating = 0', async () => {
    setRoutes([[/SELECT AVG\(rating\) as avg FROM ratings/, [{ avg: null }]]])
    const stats = await getRatingStatistics()
    expect(stats.average_rating).toBe(0)
  })

  it('T867-37 rating_distribution 恒含 1..5 五个键', async () => {
    const stats = await getRatingStatistics()
    expect(Object.keys(stats.rating_distribution).sort()).toEqual(['1', '2', '3', '4', '5'])
    expect(stats.rating_distribution).toEqual({ 1: 0, 2: 3, 3: 0, 4: 0, 5: 17 })
  })

  it('T867-38 无 whereClause 时 by_target_type 查询使用 "WHERE true"', async () => {
    await getRatingStatistics()
    const targetSql = querySqls().find((s) => s.includes('target_type, COUNT(*)'))
    expect(targetSql).toBe(
      'SELECT target_type, COUNT(*) as count FROM ratings WHERE true GROUP BY target_type'
    )
  })

  it('T867-39 有 whereClause 时 by_target_type 查询复用同一 WHERE，且 params 透传', async () => {
    await getRatingStatistics({ target_type: 'agent', target_id: 'a-1' })
    const targetSql = querySqls().find((s) => s.includes('target_type, COUNT(*)'))
    expect(targetSql).toBe(
      'SELECT target_type, COUNT(*) as count FROM ratings WHERE target_type = ? AND target_id = ? GROUP BY target_type'
    )
    const targetCall = dbMock.queryRows.mock.calls.find((c) =>
      String(c[0]).includes('target_type, COUNT(*)')
    )
    expect(targetCall?.[1]).toEqual(['agent', 'a-1'])
  })

  it('T867-40 无 filters 时 by_target_type 查询的 params 传 undefined（非空数组）', async () => {
    await getRatingStatistics()
    const targetCall = dbMock.queryRows.mock.calls.find((c) =>
      String(c[0]).includes('target_type, COUNT(*)')
    )
    expect(targetCall?.[1]).toBeUndefined()
  })

  it('T867-41 by_target_type 归约正确', async () => {
    const stats = await getRatingStatistics()
    expect(stats.by_target_type).toEqual({ agent: 12, task: 8 })
  })

  it('T867-42 helpful_ratio = helpful/(helpful+notHelpful) 四舍五入到 2 位（2/3 → 0.67）', async () => {
    const stats = await getRatingStatistics()
    expect(stats.helpful_ratio).toBe(0.67)
  })

  it('T867-43 分母为 0 → helpful_ratio = 0', async () => {
    setRoutes([
      [/is_helpful = 1/, [{ count: 0 }]],
      [/is_helpful = 0/, [{ count: 0 }]],
    ])
    const stats = await getRatingStatistics()
    expect(stats.helpful_ratio).toBe(0)
  })

  it('T867-44 全部投 helpful → helpful_ratio = 1', async () => {
    setRoutes([
      [/is_helpful = 1/, [{ count: 5 }]],
      [/is_helpful = 0/, [{ count: 0 }]],
    ])
    const stats = await getRatingStatistics()
    expect(stats.helpful_ratio).toBe(1)
  })

  it('T867-45 helpful_ratio = 1/3 → 0.33', async () => {
    setRoutes([
      [/is_helpful = 1/, [{ count: 1 }]],
      [/is_helpful = 0/, [{ count: 2 }]],
    ])
    const stats = await getRatingStatistics()
    expect(stats.helpful_ratio).toBe(0.33)
  })

  it('T867-46 helpful 投票查询走独立的 helpful_votes 表，且不带 filters 参数', async () => {
    await getRatingStatistics({ target_type: 'agent' })
    const helpfulCall = dbMock.queryRows.mock.calls.find((c) =>
      String(c[0]).includes('FROM helpful_votes WHERE is_helpful = 1')
    )
    const notHelpfulCall = dbMock.queryRows.mock.calls.find((c) =>
      String(c[0]).includes('FROM helpful_votes WHERE is_helpful = 0')
    )
    expect(helpfulCall?.[0]).toBe('SELECT COUNT(*) as count FROM helpful_votes WHERE is_helpful = 1')
    expect(notHelpfulCall?.[0]).toBe('SELECT COUNT(*) as count FROM helpful_votes WHERE is_helpful = 0')
    expect(helpfulCall?.length).toBe(1)
    expect(notHelpfulCall?.length).toBe(1)
  })

  it('T867-47 getRatingStatistics 共发起 6 次 queryRows', async () => {
    await getRatingStatistics()
    expect(dbMock.queryRows).toHaveBeenCalledTimes(6)
  })

  // 参数化：各种 filters 组合 → 期望的 whereClause / params
  const FILTER_CASES: Array<{
    label: string
    filters?: { target_type?: string; target_id?: string }
    where: string
    params: unknown[]
  }> = [
    {
      label: '无 filters',
      filters: undefined,
      where: '',
      params: [],
    },
    {
      label: '空对象 filters',
      filters: {},
      where: '',
      params: [],
    },
    {
      label: '仅 target_type',
      filters: { target_type: 'agent' },
      where: 'WHERE target_type = ?',
      params: ['agent'],
    },
    {
      label: '仅 target_id（被忽略）',
      filters: { target_id: 'x' },
      where: '',
      params: [],
    },
    {
      label: 'target_type + target_id',
      filters: { target_type: 'task', target_id: 't-9' },
      where: 'WHERE target_type = ? AND target_id = ?',
      params: ['task', 't-9'],
    },
    {
      label: 'target_type 空串（falsy → 不过滤）',
      filters: { target_type: '' },
      where: '',
      params: [],
    },
  ]

  it.each(FILTER_CASES)('T867-P$label → whereClause/params 正确', async (c) => {
    await getRatingStatistics(c.filters)
    const call = dbMock.queryRows.mock.calls[0]
    expect(call[0]).toBe(`SELECT COUNT(*) as count FROM ratings ${c.where}`)
    expect(call[1]).toEqual(c.params)
  })

  // 参数化：average_rating 四舍五入
  it.each([
    [4.26, 4.3],
    [4.24, 4.2],
    [3.75, 3.8],
    [1, 1],
    [4.999, 5],
  ])('T867-R avg %s → %s', async (avg, expected) => {
    setRoutes([[/SELECT AVG\(rating\) as avg FROM ratings/, [{ avg }]]])
    const stats = await getRatingStatistics()
    expect(stats.average_rating).toBe(expected)
  })

  // 参数化：helpful_ratio
  it.each([
    [2, 1, 0.67],
    [1, 2, 0.33],
    [5, 0, 1],
    [0, 0, 0],
    [1, 1, 0.5],
  ])(
    'T867-H helpful=%s notHelpful=%s → ratio %s',
    async (helpful, notHelpful, expected) => {
      setRoutes([
        [/is_helpful = 1/, [{ count: helpful }]],
        [/is_helpful = 0/, [{ count: notHelpful }]],
      ])
      const stats = await getRatingStatistics()
      expect(stats.helpful_ratio).toBe(expected)
    }
  )

  it('T867-48 返回对象的键集合固定为 5 个', async () => {
    const stats = await getRatingStatistics()
    expect(Object.keys(stats).sort()).toEqual([
      'average_rating',
      'by_target_type',
      'helpful_ratio',
      'rating_distribution',
      'total',
    ])
  })
})
