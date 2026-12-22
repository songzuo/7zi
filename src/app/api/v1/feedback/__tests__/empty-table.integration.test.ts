/**
 * @fileoverview /api/v1/feedback (GET) —— 真实 SQLite 集成层固化测试 (R308-B / R309-C)
 *
 * 与 `route.test.ts` 互补：那里用受控 mock 固化端点契约，这里用**真实的
 * better-sqlite3 内存库**（DDL 抄自 `src/lib/db/feedback.ts` 的 feedbacks 表）
 * 跑真实 SQL，验证：
 * - 空表时真实 SQLite 的 SUM() 语义（返回 NULL）→ 路由已用 COALESCE + ?? 0 兜底，
 *   计数字段为 0 而**不是** null（R309-C 修复后基线）
 * - 有数据时统计口径正确（总数 / 分类计数 / 平均分 / 每日趋势）
 * - 趋势窗口为最近 7 个自然日（UTC），而不是"最近 7 个有数据的日期"（R309-C）
 * - 路由层鉴权：无效 token → 401，有效 token → 200（R309-C）
 *
 * 只桩 `@/lib/db/index` 的 getDatabaseAsync（返回真实 sqlite 连接句柄），
 * 以及 `@/lib/auth/service` 的 authenticateToken（保留真实 requireBearerAuth 门禁）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import Database from 'better-sqlite3'

const h = vi.hoisted(() => ({
  db: null as unknown as InstanceType<typeof Database>,
  authenticateToken: vi.fn(),
}))

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: async () => ({
    queryRows: (sql: string, params?: unknown[]) => {
      const stmt = h.db.prepare(sql)
      return (params ? stmt.all(...params) : stmt.all()) as Record<string, unknown>[]
    },
  }),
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

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: h.authenticateToken,
}))

import { GET } from '../route'

const VALID_TOKEN = 'valid-token'

/** 抄自 src/lib/db/feedback.ts 的 feedbacks DDL（含 CHECK 约束） */
const DDL = `
  CREATE TABLE IF NOT EXISTS feedbacks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('general', 'bug', 'feature', 'suggestion', 'complaint', 'compliment', 'other')),
    rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    email TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'reviewed', 'approved', 'rejected', 'resolved')),
    priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low', 'medium', 'high', 'urgent')),
    helpful_count INTEGER NOT NULL DEFAULT 0,
    not_helpful_count INTEGER NOT NULL DEFAULT 0,
    admin_notes TEXT,
    admin_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    reviewed_at TEXT,
    resolved_at TEXT,
    metadata TEXT
  )
`

/** 带有效 Bearer token 的请求 */
function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost/api/v1/feedback', {
    method: 'GET',
    headers: { Authorization: `Bearer ${VALID_TOKEN}`, ...headers },
  })
}

/** 纯 UTC 的日期偏移（与路由窗口口径一致） */
function utcDateOffset(daysAgo: number): string {
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return new Date(todayUtc - daysAgo * 86400000).toISOString().split('T')[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  const db = new Database(':memory:')
  db.exec(DDL)
  h.db = db
  h.authenticateToken.mockImplementation(async (token: string) =>
    token === VALID_TOKEN ? { user: { id: 'u-1' }, context: { userId: 'u-1' } } : null
  )
})

describe('/api/v1/feedback GET — 真实 SQLite 行为', () => {
  it('空表：total 0、average_rating 0、recent_trend 7 个补 0 点', async () => {
    const res = await GET(makeRequest())
    expect(res.status).toBe(200)
    const { summary } = (await res.json()).data

    expect(summary.total).toBe(0)
    expect(summary.average_rating).toBe(0)
    expect(summary.recent_trend).toHaveLength(7)
    summary.recent_trend.forEach((p: { count: number }) => expect(p.count).toBe(0))
  })

  it('【R309-C 修复后基线】空表时 SQLite SUM() 返回 NULL，但路由已兜底 → 计数为 0 而非 null', async () => {
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    // 修复前：期望 0，实际 null（本用例即原「已确认缺陷复现」用例，已改为修复后基线）
    expect(summary.by_type.general).toBe(0)
    expect(summary.by_status.pending).toBe(0)
    expect(summary.by_priority.medium).toBe(0)
    expect(summary.rating_distribution[1]).toBe(0)

    for (const value of Object.values(summary.by_type)) {
      expect(typeof value).toBe('number')
      expect(value).not.toBeNull()
    }
    for (const value of Object.values(summary.by_status)) expect(value).toBe(0)
    for (const value of Object.values(summary.by_priority)) expect(value).toBe(0)
    for (const value of Object.values(summary.rating_distribution)) expect(value).toBe(0)
  })

  it('有数据：总数 / 分类计数 / 平均分 / 评分分布均按真实 SQL 口径计算', async () => {
    const today = utcDateOffset(0)
    const yesterday = utcDateOffset(1)
    const insert = (sql: string, ...args: unknown[]) => h.db.prepare(sql).run(...args)

    insert(
      `INSERT INTO feedbacks (id, user_id, type, rating, title, description, status, priority, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'f1', 'u1', 'bug', 5, 't', 'd', 'pending', 'high', `${today} 10:00:00`
    )
    insert(
      `INSERT INTO feedbacks (id, user_id, type, rating, title, description, status, priority, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'f2', 'u2', 'feature', 3, 't', 'd', 'resolved', 'low', `${yesterday} 09:00:00`
    )
    insert(
      `INSERT INTO feedbacks (id, user_id, type, rating, title, description, status, priority, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      'f3', 'u3', 'general', 1, 't', 'd', 'pending', 'medium', `${yesterday} 08:00:00`
    )

    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.total).toBe(3)
    expect(summary.by_type.bug).toBe(1)
    expect(summary.by_type.feature).toBe(1)
    expect(summary.by_type.general).toBe(1)
    expect(summary.by_type.complaint).toBe(0)

    expect(summary.by_status.pending).toBe(2)
    expect(summary.by_status.resolved).toBe(1)
    expect(summary.by_status.approved).toBe(0)

    expect(summary.by_priority.high).toBe(1)
    expect(summary.by_priority.low).toBe(1)
    expect(summary.by_priority.medium).toBe(1)
    expect(summary.by_priority.urgent).toBe(0)

    // AVG(5,3,1) = 3.0
    expect(summary.average_rating).toBe(3)
    expect(summary.rating_distribution[1]).toBe(1)
    expect(summary.rating_distribution[3]).toBe(1)
    expect(summary.rating_distribution[5]).toBe(1)
    expect(summary.rating_distribution[2]).toBe(0)

    const byDate = Object.fromEntries(
      summary.recent_trend.map((p: { date: string; count: number }) => [p.date, p.count])
    )
    expect(byDate[today]).toBe(1)
    expect(byDate[yesterday]).toBe(2)
  })

  it('趋势只统计最近 7 个自然日窗口内的反馈', async () => {
    const old = utcDateOffset(30)
    h.db
      .prepare(
        `INSERT INTO feedbacks (id, user_id, type, rating, title, description, status, priority, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run('old1', 'u1', 'bug', 4, 't', 'd', 'pending', 'low', `${old} 10:00:00`)

    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    expect(summary.total).toBe(1)
    const byDate = Object.fromEntries(
      summary.recent_trend.map((p: { date: string; count: number }) => [p.date, p.count])
    )
    expect(byDate[old]).toBeUndefined()
    expect(summary.recent_trend.reduce((s: number, p: { count: number }) => s + p.count, 0)).toBe(0)
  })

  it('【R309-C 新增】趋势窗口按 UTC 自然日：中间无数据的日期补 0，首尾为 6 天前/今天', async () => {
    const today = utcDateOffset(0)
    const threeDaysAgo = utcDateOffset(3)
    h.db
      .prepare(
        `INSERT INTO feedbacks (id, user_id, type, rating, title, description, status, priority, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run('n1', 'u1', 'bug', 4, 't', 'd', 'pending', 'low', `${today} 10:00:00`)

    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    const dates = summary.recent_trend.map((p: { date: string }) => p.date)
    expect(dates).toEqual([6, 5, 4, 3, 2, 1, 0].map((d) => utcDateOffset(d)))

    const byDate = Object.fromEntries(
      summary.recent_trend.map((p: { date: string; count: number }) => [p.date, p.count])
    )
    expect(byDate[today]).toBe(1)
    expect(byDate[threeDaysAgo]).toBe(0)
    expect(byDate[utcDateOffset(5)]).toBe(0)
  })

  it('【R309-C 新增】无 Authorization 头 → 401，不查询数据库', async () => {
    const res = await GET(new NextRequest('http://localhost/api/v1/feedback', { method: 'GET' }))

    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(String(body.error)).toMatch(/Authorization header/i)
  })

  it('【R309-C 新增】无效 token → 401；有效 token → 200', async () => {
    const bad = await GET(makeRequest({ Authorization: 'Bearer bad-token' }))
    expect(bad.status).toBe(401)
    expect((await bad.json()).success).toBe(false)

    const ok = await GET(makeRequest())
    expect(ok.status).toBe(200)
    expect((await ok.json()).success).toBe(true)
  })
})
