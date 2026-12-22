/**
 * @fileoverview /api/v1/feedback (GET) 反馈统计摘要 —— 端点层固化测试 (R308-B)
 *
 * 覆盖 `src/app/api/v1/feedback/route.ts`：
 * - 200 正常返回：`success: true` + `data.summary`
 * - summary 字段完整性：total / by_type(7) / by_status(5) / by_priority(4)
 *   / average_rating / rating_distribution(1-5) / recent_trend(7 天，按日期升序)
 * - 空表场景：total 0、计数全 0、无评分 average_rating 0、recent_trend 仍为 7 个补 0 点
 * - DB 抛错 → 500，错误信封与 createErrorResponse 一致
 * - 鉴权：路由本体**不做**鉴权（由 `src/proxy.ts` 全局兜底），此处固化「路由不拦截、
 *   也不查用户」这一事实，避免后续误加鉴权或漏加。
 *
 * 只桩外部边界：`@/lib/db/index` 的 `getDatabaseAsync`（返回可控 queryRows）
 * 与 `@/lib/api/api-logger`；错误信封走**真实** `@/lib/api/error-handler`，
 * 以验证真实响应结构（success:false / error.type / error.message）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  queryRows: vi.fn(),
  getDatabaseAsync: vi.fn(),
}))

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: h.getDatabaseAsync,
}))

vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({
    requestId: 'test-request-id',
    method: 'GET',
    url: '/api/v1/feedback',
    timestamp: new Date().toISOString(),
  })),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))

import { GET } from '../route'

/** 路由的大聚合查询返回行（列名与 SQL 别名严格一致） */
function aggregateRow(overrides: Record<string, unknown> = {}) {
  return {
    total: 10,
    avg_rating: 4.26,
    type_general: 1,
    type_bug: 2,
    type_feature: 3,
    type_suggestion: 4,
    type_complaint: 5,
    type_compliment: 6,
    type_other: 7,
    status_pending: 1,
    status_reviewed: 2,
    status_approved: 3,
    status_rejected: 4,
    status_resolved: 5,
    priority_low: 1,
    priority_medium: 2,
    priority_high: 3,
    priority_urgent: 4,
    rating_1: 1,
    rating_2: 2,
    rating_3: 3,
    rating_4: 4,
    rating_5: 5,
    ...overrides,
  }
}

/** 空表：SQLite 的 SUM() 在无匹配行时返回 NULL（COUNT(*) 返回 0） */
function emptyAggregateRow() {
  const row: Record<string, unknown> = { total: 0, avg_rating: null }
  for (const key of [
    'type_general', 'type_bug', 'type_feature', 'type_suggestion', 'type_complaint',
    'type_compliment', 'type_other',
    'status_pending', 'status_reviewed', 'status_approved', 'status_rejected', 'status_resolved',
    'priority_low', 'priority_medium', 'priority_high', 'priority_urgent',
    'rating_1', 'rating_2', 'rating_3', 'rating_4', 'rating_5',
  ]) {
    row[key] = null
  }
  return row
}

/** 路由用 UTC 计算 7 天窗口（与 SQL DATE(created_at) 的 UTC 口径一致） */
function utcDateOffset(daysAgo: number): string {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return d.toISOString().split('T')[0]
}

/** 默认：聚合查询 + 趋势查询（两条 SQL 形态不同，按内容分派） */
function defaultQueryRows(agg = aggregateRow(), trend: unknown[] = []) {
  return (sql: string) => {
    if (sql.includes('DATE(created_at)')) return trend
    return [agg]
  }
}

function makeRequest(): NextRequest {
  return new NextRequest('http://localhost/api/v1/feedback', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getDatabaseAsync.mockResolvedValue({ queryRows: h.queryRows })
  h.queryRows.mockImplementation(defaultQueryRows())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('/api/v1/feedback GET — 反馈统计摘要', () => {
  it('返回 200，且响应体含 success:true 与 data.summary', async () => {
    const res = await GET(makeRequest())

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data).toBeDefined()
    expect(body.data.summary).toBeDefined()
    expect(body.data.summary.total).toBe(10)
  })

  it('summary 字段完整：total / by_type(7) / by_status(5) / by_priority(4) / rating_distribution(1-5)', async () => {
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(typeof summary.total).toBe('number')

    expect(Object.keys(summary.by_type).sort()).toEqual(
      ['bug', 'complaint', 'compliment', 'feature', 'general', 'other', 'suggestion'].sort()
    )
    expect(summary.by_type.general).toBe(1)
    expect(summary.by_type.other).toBe(7)

    expect(Object.keys(summary.by_status).sort()).toEqual(
      ['approved', 'pending', 'rejected', 'resolved', 'reviewed'].sort()
    )
    expect(summary.by_status.pending).toBe(1)
    expect(summary.by_status.resolved).toBe(5)

    expect(Object.keys(summary.by_priority).sort()).toEqual(
      ['high', 'low', 'medium', 'urgent'].sort()
    )
    expect(summary.by_priority.low).toBe(1)
    expect(summary.by_priority.urgent).toBe(4)

    expect(Object.keys(summary.rating_distribution).sort()).toEqual(['1', '2', '3', '4', '5'])
    expect(summary.rating_distribution[1]).toBe(1)
    expect(summary.rating_distribution[5]).toBe(5)
  })

  it('by_type / by_status / by_priority 的键与 @/types/feedback 枚举完全一致', async () => {
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    const { FeedbackType, FeedbackStatus, FeedbackPriority } = await import('@/types/feedback')

    expect(Object.keys(summary.by_type).sort()).toEqual(
      Object.values(FeedbackType).sort()
    )
    expect(Object.keys(summary.by_status).sort()).toEqual(
      Object.values(FeedbackStatus).sort()
    )
    expect(Object.keys(summary.by_priority).sort()).toEqual(
      Object.values(FeedbackPriority).sort()
    )
  })

  it('average_rating 取自 AVG(rating) 并保留 1 位小数（4.26 → 4.3）', async () => {
    h.queryRows.mockImplementation(defaultQueryRows(aggregateRow({ avg_rating: 4.26 })))
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.average_rating).toBe(4.3)
  })

  it('avg_rating 为 NULL 时 average_rating 为 0', async () => {
    h.queryRows.mockImplementation(defaultQueryRows(aggregateRow({ avg_rating: null })))
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.average_rating).toBe(0)
  })

  it('recent_trend 长度固定为 7，且按日期升序排列', async () => {
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(Array.isArray(summary.recent_trend)).toBe(true)
    expect(summary.recent_trend).toHaveLength(7)

    const dates = summary.recent_trend.map((p: { date: string }) => p.date)
    expect(dates).toEqual([...dates].sort())
    expect(dates[0]).toBe(utcDateOffset(6))
    expect(dates[6]).toBe(utcDateOffset(0))
    // 连续 7 天，无缺口
    expect(new Set(dates).size).toBe(7)
    summary.recent_trend.forEach((p: { count: number }) => {
      expect(typeof p.count).toBe('number')
    })
  })

  it('recent_trend 把趋势 SQL 返回的每日计数填入对应日期', async () => {
    const today = utcDateOffset(0)
    const threeDaysAgo = utcDateOffset(3)
    h.queryRows.mockImplementation(
      defaultQueryRows(aggregateRow(), [
        { date: today, count: 9 },
        { date: threeDaysAgo, count: 4 },
      ])
    )

    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    const byDate = Object.fromEntries(
      summary.recent_trend.map((p: { date: string; count: number }) => [p.date, p.count])
    )
    expect(byDate[today]).toBe(9)
    expect(byDate[threeDaysAgo]).toBe(4)
    expect(byDate[utcDateOffset(5)]).toBe(0)
  })

  it('趋势查询 SQL 按 DATE(created_at) 分组，并使用 7 天窗口', async () => {
    await GET(makeRequest())

    const trendCall = h.queryRows.mock.calls.find(([sql]) =>
      String(sql).includes('DATE(created_at)')
    )
    expect(trendCall).toBeDefined()
    expect(String(trendCall![0])).toMatch(/GROUP BY DATE\(created_at\)/)
    expect(String(trendCall![0])).toMatch(/LIMIT 7/)
  })

  it('空表场景：total 0、计数全 0、average_rating 0、recent_trend 仍为 7 个补 0 的点', async () => {
    const zeros = emptyAggregateRow()
    for (const key of Object.keys(zeros)) {
      if (key !== 'total' && key !== 'avg_rating') zeros[key] = 0
    }
    h.queryRows.mockImplementation(defaultQueryRows(zeros, []))

    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.total).toBe(0)
    expect(summary.average_rating).toBe(0)

    for (const value of Object.values(summary.by_type)) expect(value).toBe(0)
    for (const value of Object.values(summary.by_status)) expect(value).toBe(0)
    for (const value of Object.values(summary.by_priority)) expect(value).toBe(0)
    for (const value of Object.values(summary.rating_distribution)) expect(value).toBe(0)

    expect(summary.recent_trend).toHaveLength(7)
    summary.recent_trend.forEach((p: { count: number }) => expect(p.count).toBe(0))
  })

  it('【已知缺陷】真实 SQLite 空表时 SUM() 返回 NULL，路由未做 0 兜底 → 计数字段为 null', async () => {
    // SQLite: SUM(CASE ...) 在无行时返回 NULL；路由直接透传，未 Number() 兜底。
    // 本测试固化「当前实现行为」，作为修复前的对照基线。
    h.queryRows.mockImplementation(defaultQueryRows(emptyAggregateRow(), []))

    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.total).toBe(0)
    expect(summary.average_rating).toBe(0)
    expect(summary.by_type.general).toBeNull()
    expect(summary.by_status.pending).toBeNull()
    expect(summary.by_priority.low).toBeNull()
    expect(summary.rating_distribution[1]).toBeNull()
    expect(summary.recent_trend).toHaveLength(7)
  })

  it('DB 抛错 → 500，错误信封与 createErrorResponse 一致（success:false / error.type / error.message）', async () => {
    h.queryRows.mockImplementation(() => {
      throw new Error('database is locked')
    })

    const res = await GET(makeRequest())

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toBeDefined()
    expect(body.error.type).toBe('INTERNAL_ERROR')
    expect(body.error.message).toBe('database is locked')
    expect(body.error.timestamp).toBeTruthy()
  })

  it('DB 连接失败（getDatabaseAsync reject）→ 500 错误信封', async () => {
    h.getDatabaseAsync.mockRejectedValue(new Error('db connect failed'))

    const res = await GET(makeRequest())

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('db connect failed')
  })

  it('鉴权：路由本体不做鉴权（由 src/proxy.ts 全局兜底），故无 Authorization 头也返回 200', async () => {
    const res = await GET(makeRequest())

    expect(res.status).toBe(200)
    // 路由不读取 Authorization / cookie，也不调用任何鉴权中间件
    const body = await res.json()
    expect(body.success).toBe(true)
  })

  it('不向客户端泄露 SQL 或内部堆栈', async () => {
    h.queryRows.mockImplementation(() => {
      throw new Error('SQLITE_ERROR: no such table: feedbacks')
    })

    const res = await GET(makeRequest())
    const raw = JSON.stringify(await res.json())

    expect(raw).not.toContain('SELECT')
    expect(raw).not.toContain('FROM feedbacks')
  })
})
