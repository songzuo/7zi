/**
 * @fileoverview /api/v1/feedback (GET) —— 真实 SQLite 集成层固化测试 (R308-B)
 *
 * 与 `route.test.ts` 互补：那里用受控 mock 固化端点契约，这里用**真实的
 * better-sqlite3 内存库**（DDL 抄自 `src/lib/db/feedback.ts` 的 feedbacks 表）
 * 跑真实 SQL，验证：
 * - 空表时真实 SQLite 的 SUM() 语义（返回 NULL）→ 路由未兜底，计数字段为 null
 *   （**已确认的缺陷**，见 docs/reports/2026-12-22-R308-B-*.md）
 * - 有数据时统计口径正确（总数 / 分类计数 / 平均分 / 每日趋势）
 *
 * 只桩 `@/lib/db/index` 的 getDatabaseAsync，让它返回真实 sqlite 连接句柄。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import Database from 'better-sqlite3'

const h = vi.hoisted(() => ({
  db: null as unknown as InstanceType<typeof Database>,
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

import { GET } from '../route'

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

function makeRequest(): NextRequest {
  return new NextRequest('http://localhost/api/v1/feedback', { method: 'GET' })
}

function utcDateOffset(daysAgo: number): string {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return d.toISOString().split('T')[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  const db = new Database(':memory:')
  db.exec(DDL)
  h.db = db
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

  it('【已确认缺陷】空表时 SQLite SUM() 返回 NULL，路由未兜底 → by_type/by_status/by_priority/rating_distribution 为 null', async () => {
    const res = await GET(makeRequest())
    const { summary } = (await res.json()).data

    // 期望值本应是 0，但当前实现直接透传 NULL
    expect(summary.by_type.general).toBeNull()
    expect(summary.by_status.pending).toBeNull()
    expect(summary.by_priority.medium).toBeNull()
    expect(summary.rating_distribution[1]).toBeNull()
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

  it('趋势只统计最近 7 天窗口内的反馈', async () => {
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
})
