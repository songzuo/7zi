/**
 * @fileoverview /api/v1/feedback (GET) 反馈统计摘要 —— 端点层固化测试 (R308-B / R309-C)
 *
 * 覆盖 `src/app/api/v1/feedback/route.ts`：
 * - 200 正常返回：`success: true` + `data.summary`
 * - summary 字段完整性：total / by_type(7) / by_status(5) / by_priority(4)
 *   / average_rating / rating_distribution(1-5) / recent_trend(7 天，按日期升序)
 * - 空表场景：total 0、计数全 0、无评分 average_rating 0、recent_trend 仍为 7 个补 0 点
 * - DB 抛错 → 500，错误信封与 createErrorResponse 一致
 * - 鉴权（R309-C 新增）：路由层 `requireBearerAuth()` —— 无 token → 401、
 *   无效 token → 401、有效 token → 200（与 proxy 兜底构成双保险）
 * - UTC 窗口口径（R309-C 新增）：recent_trend 为最近 7 个**自然日（UTC）**
 *
 * 只桩外部边界：`@/lib/db/index` 的 `getDatabaseAsync`（返回可控 queryRows）、
 * `@/lib/api/api-logger`、以及 `@/lib/auth/service` 的 `authenticateToken`
 * （**不桩** `@/lib/auth/require-bearer` 本身，让真实鉴权门禁逻辑跑起来，
 *   否则 401 断言会退化成自证）。
 * 错误信封走**真实** `@/lib/api/error-handler`，以验证真实响应结构。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  queryRows: vi.fn(),
  getDatabaseAsync: vi.fn(),
  authenticateToken: vi.fn(),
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

// 只桩 token 校验这一层外部依赖，保留真实的 requireBearerAuth 门禁逻辑
vi.mock('@/lib/auth/service', () => ({
  authenticateToken: h.authenticateToken,
}))

import { GET } from '../route'

const VALID_TOKEN = 'valid-token'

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

/**
 * 空表：SQLite 的 SUM() 在无匹配行时返回 NULL（COUNT(*) 返回 0）。
 * 注意：路由现在用了 COALESCE(..., 0)，所以真实 SQL 不再返回 null；
 * 但这里保留 null 输入，用于验证 JS 侧的 `?? 0` 兜底（驱动/桩返回 null 时）。
 */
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

/**
 * 纯 UTC 的日期偏移（与路由的窗口口径一致）。
 * 用 Date.UTC 做数值偏移，不经过本地时区。
 */
function utcDateOffset(daysAgo: number): string {
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return new Date(todayUtc - daysAgo * 86400000).toISOString().split('T')[0]
}

/** 默认：聚合查询 + 趋势查询（两条 SQL 形态不同，按内容分派） */
function defaultQueryRows(agg = aggregateRow(), trend: unknown[] = []) {
  return (sql: string) => {
    if (sql.includes('DATE(created_at)')) return trend
    return [agg]
  }
}

/** 带有效 Bearer token 的请求 */
function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/v1/feedback', {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${VALID_TOKEN}`,
      ...headers,
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.getDatabaseAsync.mockResolvedValue({ queryRows: h.queryRows })
  h.queryRows.mockImplementation(defaultQueryRows())
  h.authenticateToken.mockImplementation(async (token: string) =>
    token === VALID_TOKEN ? { user: { id: 'u-1' }, context: { userId: 'u-1' } } : null
  )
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

  it('avg_rating 为 undefined（驱动异常）时 average_rating 为 0，不产生 NaN', async () => {
    h.queryRows.mockImplementation(defaultQueryRows(aggregateRow({ avg_rating: undefined })))
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.average_rating).toBe(0)
    expect(Number.isNaN(summary.average_rating)).toBe(false)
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

  it('recent_trend 的日期按 UTC 自然日计算（不受本地时区影响）', async () => {
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    const dates = summary.recent_trend.map((p: { date: string }) => p.date)
    const expected = [6, 5, 4, 3, 2, 1, 0].map((d) => utcDateOffset(d))
    expect(dates).toEqual(expected)
    // 每个日期都必须是合法 UTC 日（午夜 UTC）
    dates.forEach((d) => {
      expect(new Date(`${d}T00:00:00.000Z`).toISOString().split('T')[0]).toBe(d)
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

  it('趋势查询 SQL 按 DATE(created_at) 分组，并以窗口起点做 WHERE 过滤', async () => {
    await GET(makeRequest())

    const trendCall = h.queryRows.mock.calls.find(([sql]) =>
      String(sql).includes('DATE(created_at)')
    )
    expect(trendCall).toBeDefined()
    expect(String(trendCall![0])).toMatch(/GROUP BY DATE\(created_at\)/)
    expect(String(trendCall![0])).toMatch(/LIMIT 7/)
    // 窗口语义：只取最近 7 个**自然日**，而不是"最近 7 个有数据的日期"
    expect(String(trendCall![0])).toMatch(/WHERE DATE\(created_at\) >= \?/)
    expect((trendCall![1] as unknown[])[0]).toBe(utcDateOffset(6))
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

  it('【R309-C 修复】聚合列为 NULL 时一律兜底为 0（不再是 null）', async () => {
    // 修复前：SQLite 空表 SUM() → NULL，路由直接透传 → 计数字段为 null。
    // 修复后：SQL 侧 COALESCE(...,0) + JS 侧 ?? 0 双保险 → 永远为数字 0。
    h.queryRows.mockImplementation(defaultQueryRows(emptyAggregateRow(), []))

    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.total).toBe(0)
    expect(summary.average_rating).toBe(0)
    expect(summary.by_type.general).toBe(0)
    expect(summary.by_status.pending).toBe(0)
    expect(summary.by_priority.low).toBe(0)
    expect(summary.rating_distribution[1]).toBe(0)

    for (const value of Object.values(summary.by_type)) {
      expect(typeof value).toBe('number')
      expect(value).not.toBeNull()
    }
    for (const value of Object.values(summary.rating_distribution)) {
      expect(typeof value).toBe('number')
    }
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

  it('【R309-C 新增】无 Authorization 头 → 401，且不查询数据库', async () => {
    const res = await GET(
      new NextRequest('http://localhost/api/v1/feedback', { method: 'GET' })
    )

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(String(body.error)).toMatch(/Authorization header/i)
    // 鉴权失败发生在 DB 访问之前
    expect(h.getDatabaseAsync).not.toHaveBeenCalled()
    expect(h.queryRows).not.toHaveBeenCalled()
  })

  it('【R309-C 新增】非 Bearer 方案（如 Basic）→ 401', async () => {
    const res = await GET(makeRequest({ Authorization: 'Basic abc' }))

    expect(res.status).toBe(401)
    expect((await res.json()).success).toBe(false)
    expect(h.authenticateToken).not.toHaveBeenCalled()
  })

  it('【R309-C 新增】Bearer token 无效 → 401（Invalid or expired token）', async () => {
    const res = await GET(makeRequest({ Authorization: 'Bearer wrong-token' }))

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(String(body.error)).toMatch(/Invalid or expired token/i)
    expect(h.getDatabaseAsync).not.toHaveBeenCalled()
  })

  it('【R309-C 新增】有效 Bearer token → 200，且 token 已被校验', async () => {
    const res = await GET(makeRequest())

    expect(res.status).toBe(200)
    expect(h.authenticateToken).toHaveBeenCalledWith(VALID_TOKEN)
    expect((await res.json()).success).toBe(true)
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
