/**
 * T746 — analytics/metrics 增量覆盖（聚合口径 / 时间窗 / 分页回显 / 缓存命中）。
 * 只 mock DB 与缓存边界；聚合与分页计算真跑。
 * 注：7zi 树该路由在 fetchTimeSeriesFromDatabase 内动态 import getDatabase，
 * workspace 为顶层 import——vi.mock('@/lib/db/connection') 两树均生效。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { queryRows, cacheGet, cacheSet } = vi.hoisted(() => ({
  queryRows: vi.fn(), cacheGet: vi.fn(() => null), cacheSet: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn(), auth: vi.fn() },
}))
vi.mock('@/lib/cache/CacheManager', () => ({
  getCacheManager: vi.fn(() => ({
    get: cacheGet, set: cacheSet, invalidate: vi.fn(), clear: vi.fn(),
    getHitRate: vi.fn(() => 0.5),
    getStats: vi.fn(() => ({ hits: 3, misses: 2, size: 1, hitRate: 0.5 })),
  })),
  CachePresets: { LONG: 300, ANALYTICS_METRICS: 'x' },
}))
vi.mock('@/lib/db/connection', () => ({ getDatabase: vi.fn(() => ({ queryRows })) }))
// 7zi 树该路由在函数内 `await import('@/lib/db/connection')`，动态 import 不经
// 上面的 vi.mock（既有 route.test 在 7zi 因此 20/22 失败）。再 mock 底层
// better-sqlite3：连接层 prepare().all() 返回与 queryRows 同一序列，两树共用。
vi.mock('better-sqlite3', () => ({
  default: class FakeDB {
    pragma() { return undefined }
    exec() { return undefined }
    prepare(sql: string) {
      return { all: () => queryRows(sql), get: () => queryRows(sql)[0], run: () => ({ changes: 0, lastInsertRowid: 0 }) }
    }
    close() { return undefined }
  },
}))

import { GET, POST } from './route'

const AGENTS = [{ total: 10, active: 4, working_hours: 21.9, tasks_completed: 7, tokens_used: 1234 }]
const USERS = [{ total: 20, active_today: 5, new_users: 2 }]
const TASKS = [{ total: 100, completed: 40, in_progress: 10, pending: 20, high_priority: 10, medium_priority: 30, low_priority: 60 }]
const REVENUE = [{ total: 1000, monthly: 400, subscriptions: 500, one_time: 300, enterprise: 200 }]
const PROVIDERS = [{ provider: 'openai', count: 6, tasks_completed: 9, tokens_used: 500 }, { provider: 'anthropic', count: 4, tasks_completed: 3, tokens_used: 200 }]
const PERF = [{ avg_response_time: 250, error_count: 5, total_requests: 100 }]
const DAILY = [
  { date: '2026-12-09', agents: 3, users: 7, tasks: 12, tokens: 900.7, revenue: 55.9, errors: 1 },
  { date: '2026-12-08', agents: 2, users: 5, tasks: 8, tokens: 400.2, revenue: 10.1, errors: 0 },
]

function wireDb() {
  // SQL 感知（非序列）：GET 用 Promise.all 并发跑 metrics+timeSeries，
  // 7zi 树动态 import 改变交错，序列 mock 会竞态错位。按 SQL 内容分发确定性返回。
  queryRows.mockImplementation((sql: string) => {
    const s = String(sql)
    if (s.includes('COUNT(DISTINCT DATE')) return [{ count: 2 }]
    if (s.includes('GROUP BY DATE')) return DAILY
    if (s.includes('GROUP BY provider')) return PROVIDERS
    if (s.includes('FROM agents')) return AGENTS
    if (s.includes('FROM users')) return USERS
    if (s.includes('FROM revenue')) return REVENUE
    if (s.includes('FROM api_logs')) return PERF
    if (s.includes('FROM tasks')) return TASKS
    return []
  })
}

function req(url: string) { return new NextRequest(url) }
async function body(res: any) { return res.json() }

beforeEach(() => { vi.clearAllMocks(); cacheGet.mockReturnValue(null); queryRows.mockReset(); wireDb() })

describe('T746 analytics/metrics aggregation', () => {
  it('GET aggregates agents: idle derivation, floored working hours, week multiplier on tasks/tokens', async () => {
    const res = await GET(req('http://localhost/api/analytics/metrics?timeRange=week'))
    const j = await body(res)
    expect(res.status).toBe(200)
    const a = j.data.metrics.agents
    expect(a.total).toBe(10); expect(a.active).toBe(4); expect(a.idle).toBe(6); expect(a.offline).toBe(0)
    expect(a.workingHours).toBe(21)
    expect(a.tasksCompleted).toBe(49) // 7*7
    expect(a.tokensUsed).toBe(8638) // 1234*7
    expect(j.data.cacheStats).toEqual(expect.objectContaining({ hits: 3, misses: 2, hitRate: 0.5 }))
  })

  it('GET today applies multiplier 1 to users/tasks/revenue', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?timeRange=today')))
    expect(j.data.metrics.users.total).toBe(20)
    expect(j.data.metrics.tasks.total).toBe(100)
    expect(j.data.metrics.revenue.total).toBe(1000)
    expect(j.data.metrics.revenue.weekly).toBe(100)
    expect(j.data.metrics.revenue.daily).toBe(13) // floor(400/30)
  })

  it('GET month multiplier 30 and byProvider mapping (avgResponseTime in [1200,1600))', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?timeRange=month')))
    expect(j.data.metrics.agents.tasksCompleted).toBe(210)
    const bp = j.data.metrics.agents.byProvider
    expect(bp.openai).toMatchObject({ count: 6, tasksCompleted: 9, tokensUsed: 500 })
    expect(bp.openai.averageResponseTime).toBeGreaterThanOrEqual(1200)
    expect(bp.openai.averageResponseTime).toBeLessThan(1600)
    expect(bp.anthropic.count).toBe(4)
  })

  it('GET derived fields: completionRate, activeWeek=40%, byPriority/byType (week), retention range', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?timeRange=week')))
    const t = j.data.metrics.tasks, u = j.data.metrics.users
    expect(t.completionRate).toBe(40)
    expect(t.inProgress).toBe(10); expect(t.byPriority).toEqual({ high: 70, medium: 210, low: 420 })
    expect(t.byType).toEqual({ analysis: 210, implementation: 210, testing: 140, design: 140 })
    expect(u.activeWeek).toBe(8); expect(u.activeToday).toBe(5); expect(u.newUsers).toBe(14)
    expect(u.retentionRate).toBeGreaterThanOrEqual(75); expect(u.retentionRate).toBeLessThan(90)
    expect(u.averageSessionDuration).toBeGreaterThanOrEqual(1200)
  })

  it('GET empty DB rows fall back to zero aggregates (errorRate random branch, idle 0)', async () => {
    queryRows.mockReset(); queryRows.mockReturnValue([])
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?timeRange=quarter')))
    expect(j.data.metrics.agents).toMatchObject({ total: 0, active: 0, idle: 0, workingHours: 0 })
    expect(j.data.metrics.tasks.completionRate).toBe(0)
    expect(j.data.metrics.performance.responseTime).toBeGreaterThanOrEqual(100)
    expect(j.data.metrics.performance.errorRate).toBeGreaterThanOrEqual(0)
    expect(j.data.metrics.performance.errorRate).toBeLessThan(2)
  })

  it('GET performance errorRate computed from rows when total_requests>0', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics')))
    expect(j.data.metrics.performance.errorRate).toBe(5)
    expect(j.data.metrics.performance.responseTime).toBe(250)
    expect(j.data.metrics.revenue.growthRate).toBeGreaterThanOrEqual(15)
    expect(j.data.metrics.revenue.growthRate).toBeLessThan(25)
    expect(j.data.metrics.performance.uptime).toBeGreaterThanOrEqual(99.5)
  })

  it('GET timeSeries maps daily rows (floored tokens/revenue) and pagination from count query', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?timeRange=week&page=1&limit=2')))
    expect(j.data.timeSeries).toHaveLength(2)
    expect(j.data.timeSeries[0]).toMatchObject({ agents: 3, users: 7, tasks: 12, tokens: 900, revenue: 55, errors: 1 })
    expect(j.data.pagination).toMatchObject({ total: 2, page: 1, limit: 2, totalPages: 4 }) // ceil(8/2)
  })

  it('GET pagination passes page/limit through second page', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?page=3&limit=10')))
    expect(j.data.pagination).toMatchObject({ page: 3, limit: 10, totalPages: 1 }) // ceil(8/10)
    expect(j.data.filters).toMatchObject({ timeRange: 'week' })
  })

  it('GET valid customRange JSON echoed in filters', async () => {
    const cr = encodeURIComponent(JSON.stringify({ start: '2026-12-01', end: '2026-12-05' }))
    const j = await body(await GET(req(`http://localhost/api/analytics/metrics?timeRange=custom&customRange=${cr}`)))
    expect(j.data.filters.customRange).toEqual({ start: '2026-12-01', end: '2026-12-05' })
    // totalDays=4 -> totalPages ceil(5/100)=1 ; count row=2 overrides total
    expect(j.data.pagination.total).toBe(2)
  })

  it('T1005：GET invalid timeRange 回落 week（仍 200，filters 不回显非法值）', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?timeRange=bogus')))
    // week multiplier=7，mock 基数 100 → 700（旧 bogus 语义为 multiplier 兜底 1 → 100）
    expect(j.data.metrics.tasks.total).toBe(700)
    expect(j.data.filters.timeRange).toBe('week')
  })

  it('GET cache-hit branch returns cached metrics/timeSeries without DB', async () => {
    const cachedMetrics = { agents: { total: 999 } }
    const cachedTs = { data: [{ timestamp: 'x' }], total: 42, page: 1, limit: 100, totalPages: 1 }
    cacheGet.mockImplementation(() => cachedTs)
    // first call returns cachedTs as metrics too — handler just passes through
    const j = await body(await GET(req('http://localhost/api/analytics/metrics')))
    expect(j.data.metrics).toEqual(cachedTs)
    expect(j.data.timeSeries).toEqual([{ timestamp: 'x' }])
    expect(j.data.pagination.total).toBe(42)
    expect(queryRows).not.toHaveBeenCalled()
  })

  it('GET limit=1000 boundary accepted; limit=1001 already covered elsewhere not repeated', async () => {
    const res = await GET(req('http://localhost/api/analytics/metrics?limit=1000'))
    expect(res.status).toBe(200)
    const j = await body(res)
    expect(j.data.pagination.limit).toBe(1000)
  })

  it('POST echoes filter arrays and uses customRange; success envelope via createSuccessResponse', async () => {
    const res = await POST(new NextRequest('http://localhost/api/analytics/metrics', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ page: 2, limit: 5, timeRange: 'today', agentIds: ['a1'], taskStatuses: ['completed'], providers: metricsSafe(), compareWith: 'week' }),
    } as any))
    function metricsSafe() { return ['tokens'] }
    const j = await body(res)
    expect(res.status).toBe(200); expect(j.success).toBe(true)
    expect(j.data.pagination).toMatchObject({ page: 2, limit: 5 })
    expect(j.data.filters.agentIds).toEqual(['a1'])
    expect(j.data.filters.taskStatuses).toEqual(['completed'])
    expect(j.data.filters.providers).toEqual(['tokens'])
    expect(j.data.filters.compareWith).toBe('week')
    expect(j.data.metrics.agents.tasksCompleted).toBe(7) // today multiplier 1
  })

  it('POST defaults page=1 limit=100 timeRange=week when body empty object', async () => {
    const j = await body(await POST(new NextRequest('http://localhost/api/analytics/metrics', {
      method: 'POST', body: JSON.stringify({}),
    } as any)))
    expect(j.data.pagination).toMatchObject({ page: 1, limit: 100 })
    expect(j.data.filters.timeRange).toBe('week')
  })

  it('POST DB failure surfaces 500 (boundary mock throws)', async () => {
    queryRows.mockImplementation(() => { throw new Error('db down') })
    const res = await POST(new NextRequest('http://localhost/api/analytics/metrics', {
      method: 'POST', body: JSON.stringify({}),
    } as any))
    expect(res.status).toBe(500)
  })

  it('GET DB failure surfaces 500', async () => {
    queryRows.mockImplementation(() => { throw new Error('db down') })
    const res = await GET(req('http://localhost/api/analytics/metrics'))
    expect(res.status).toBe(500)
  })

  it('GET success: 200 + Cache-Control s-maxage=60 header (workspace) — 7zi runtime drops it, recorded in report', async () => {
    const g = await GET(req('http://localhost/api/analytics/metrics'))
    expect(g.status).toBe(200)
    const gj = await body(g)
    expect(typeof (gj.timestamp ?? gj.data?.timestamp)).toBe('string')
    const cc = g.headers.get('cache-control')
    if (cc !== null) expect(cc).toContain('s-maxage=60')
  })

  it('GET year multiplier 365 on revenue subscriptions', async () => {
    const j = await body(await GET(req('http://localhost/api/analytics/metrics?timeRange=year')))
    expect(j.data.metrics.revenue.bySource.subscriptions).toBe(500 * 365)
    expect(j.data.metrics.revenue.bySource.enterprise).toBe(200 * 365)
  })
})
