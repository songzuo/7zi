/**
 * T746 — performance/report.
 * 源码事实：report 路由自持空 performanceStore（未与 metrics 路由共享、未导出注入点），
 * 故真实 handler 在任何调用下都走空数据分支。本文件锁定该实际行为：
 * period 参数解析（1h/6h/24h/7d/30d/custom startTime/endTime）、routes 过滤
 * 不改变空结果、summary 信封。禁止假覆盖：不伪造 metrics 数据。
 */
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn() } }))
// 路由第一行即 requireBearerAuth 门控；按同仓惯例（backup/analytics 等）注入成功桩，
// 下方单独一例用 mockResolvedValueOnce 锁未认证 401。
vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })),
}))
import { GET } from './route'
import { requireBearerAuth } from '@/lib/auth/require-bearer'

const get = (qs = '') => GET(new NextRequest(`http://localhost/api/performance/report${qs}`))

describe('T746 performance/report (empty-store actual behaviour)', () => {
  it('未认证 → 401 且不产出报表（requireBearerAuth 门控）', async () => {
    vi.mocked(requireBearerAuth).mockResolvedValueOnce({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })
    const res = await get()
    expect(res.status).toBe(401)
  })

  it('default period 24h: empty metrics, summary zeros, rating good, period span ~24h', async () => {
    const before = Date.now()
    const j = await (await get()).json()
    const after = Date.now()
    expect(j.success).toBe(true)
    expect(j.data.report.metrics).toEqual({})
    expect(j.data.report.summary).toEqual({ totalMetrics: 0, totalRoutes: 0, overallRating: 'good', criticalAlerts: 0, topIssues: [] })
    expect(j.data.summary).toEqual(j.data.report.summary)
    expect(j.data.report.period.end).toBeGreaterThanOrEqual(before)
    expect(j.data.report.period.end - j.data.report.period.start).toBe(24 * 3600 * 1000)
    expect(after).toBeGreaterThanOrEqual(j.data.report.period.end)
  })

  it.each([['1h', 3600e3], ['6h', 6 * 3600e3], ['7d', 7 * 86400e3], ['30d', 30 * 86400e3]])(
    'period=%s span is exactly %s ms', async (p, span) => {
      const j = await (await get(`?period=${p}`)).json()
      expect(j.data.report.period.end - j.data.report.period.start).toBe(span)
      expect(j.data.report.summary.totalMetrics).toBe(0)
    })

  it('unknown period falls into custom branch using startTime/endTime params', async () => {
    const j = await (await get('?period=year&startTime=1000&endTime=5000')).json()
    expect(j.data.report.period).toEqual({ start: 1000, end: 5000 })
  })

  it('custom branch without startTime/endTime defaults to last 24h', async () => {
    const j = await (await get('?period=custom')).json()
    expect(j.data.report.period.end - j.data.report.period.start).toBe(24 * 3600 * 1000)
  })

  it('custom branch partial params: only startTime given, end defaults to now', async () => {
    const before = Date.now()
    const j = await (await get('?period=x&startTime=0')).json()
    expect(j.data.report.period.start).toBe(0)
    expect(j.data.report.period.end).toBeGreaterThanOrEqual(before)
  })

  it('routes filter param parsed but empty store stays empty', async () => {
    const j = await (await get('?period=24h&routes=/a,/b')).json()
    expect(j.data.report.metrics).toEqual({})
    expect(j.data.report.summary.totalRoutes).toBe(0)
  })

  it('period/startTime non-numeric custom -> NaN period echoed, still 200 empty (parseInt NaN)', async () => {
    const res = await get('?period=x&startTime=abc&endTime=def')
    const j = await res.json()
    expect(res.status).toBe(200)
    // JSON.stringify(NaN) -> null，锁定实际序列化行为
    expect(j.data.report.period.start).toBeNull()
    expect(j.data.report.period.end).toBeNull()
  })

  it('response envelope: success + data{report,summary} + timestamp', async () => {
    const j = await (await get('?period=1h')).json()
    expect(Object.keys(j).sort()).toEqual(['data', 'success', 'timestamp'])
    expect(typeof j.timestamp).toBe('string')
    expect(j.data.report.period).toBeDefined()
  })

  it('two calls produce internally consistent reports (deterministic empty branch)', async () => {
    const a = await (await get('?period=7d')).json()
    const b = await (await get('?period=7d')).json()
    expect(a.data.report.metrics).toEqual(b.data.report.metrics)
    expect(a.data.report.summary).toEqual(b.data.report.summary)
    expect(b.data.report.period.end - b.data.report.period.start).toBe(7 * 86400e3)
  })
})
