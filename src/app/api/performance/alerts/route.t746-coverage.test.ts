/** T746 — performance/alerts: 状态流转真跑内存存储；仅 mock logger 边界。 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), debug: vi.fn(), warn: vi.fn() } }))
// R312-A：alerts 路由已接入 requireBearerAuth()（src/app/api/performance/alerts/route.ts:154,218,290,331），
// 不 mock 会被 401 拦掉，永远走不到被测分支。按仓内既有范式
// （src/app/api/import/__tests__/import.routes.test.ts:29）mock 成通过态。
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })) }))
import { GET, POST, PUT, DELETE, alertRules, activeAlerts } from './route'

const req = (u: string, init?: any) => new NextRequest(u, init)
const post = (b: any) => req('http://localhost/api/performance/alerts', { method: 'POST', body: JSON.stringify(b) } as any)

beforeEach(() => {
  // 复位模块级内存状态（activeAlerts 导出引用数组，length=0 清空；alertRules 恢复长度由用例容忍增量）
  activeAlerts.length = 0
  // 清理本文件用例创建的 rule-* 规则，保留种子 10 条
  for (let i = alertRules.length - 1; i >= 0; i--) if (alertRules[i].id.startsWith('rule-')) alertRules.splice(i, 1)
})

function seedAlert(over: any = {}) {
  activeAlerts.push({ id: 'a1', ruleId: 'lcp-poor', metric: 'LCP', severity: 'critical', value: 5000, threshold: 4000, timestamp: 1000, acknowledged: false, ...over } as any)
}

describe('T746 performance/alerts GET', () => {
  it('empty store: rules seed present, summary zeroes, shape exact', async () => {
    const j = await (await GET(req('http://localhost/api/performance/alerts'))).json()
    expect(j.success).toBe(true)
    expect(j.data.rules).toHaveLength(10)
    expect(j.data.rules[0]).toMatchObject({ id: 'lcp-poor', metric: 'LCP', condition: 'gt', threshold: 4000, severity: 'critical' })
    expect(j.data.summary).toEqual({ total: 0, unacknowledged: 0, bySeverity: { low: 0, medium: 0, high: 0, critical: 0 }, byMetric: { LCP: 0, FID: 0, CLS: 0, INP: 0, TTFB: 0 } })
    expect(j.data.alerts).toEqual([])
  })

  it('summary counts unacknowledged by severity/metric; acknowledged excluded from by* but counted in total', async () => {
    seedAlert(); seedAlert({ id: 'a2', metric: 'FID', severity: 'low', timestamp: 2000 })
    seedAlert({ id: 'a3', metric: 'LCP', severity: 'high', timestamp: 3000, acknowledged: true })
    const j = await (await GET(req('http://localhost/api/performance/alerts'))).json()
    expect(j.data.summary.total).toBe(3); expect(j.data.summary.unacknowledged).toBe(2)
    expect(j.data.summary.bySeverity).toEqual({ low: 1, medium: 0, high: 0, critical: 1 })
    expect(j.data.summary.byMetric.LCP).toBe(1); expect(j.data.summary.byMetric.FID).toBe(1)
    // 默认隐藏已确认，排序新→旧
    expect(j.data.alerts.map((a: any) => a.id)).toEqual(['a2', 'a1'])
  })

  it('showAcknowledged=true includes acknowledged; severity & metric filters combine', async () => {
    seedAlert(); seedAlert({ id: 'a2', severity: 'high', metric: 'CLS', timestamp: 2000 }); seedAlert({ id: 'a3', severity: 'high', metric: 'CLS', timestamp: 3000, acknowledged: true })
    const j = await (await GET(req('http://localhost/api/performance/alerts?showAcknowledged=true&severity=high&metric=CLS'))).json()
    expect(j.data.alerts.map((a: any) => a.id)).toEqual(['a3', 'a2'])
    const j2 = await (await GET(req('http://localhost/api/performance/alerts?severity=critical'))).json()
    expect(j2.data.alerts.map((a: any) => a.id)).toEqual(['a1'])
  })

  it('limit truncates after sort; unknown severity yields empty list', async () => {
    seedAlert({ id: 'a1', timestamp: 1 }); seedAlert({ id: 'a2', timestamp: 2 }); seedAlert({ id: 'a3', timestamp: 3 })
    const j = await (await GET(req('http://localhost/api/performance/alerts?limit=2'))).json()
    expect(j.data.alerts.map((a: any) => a.id)).toEqual(['a3', 'a2'])
    const j2 = await (await GET(req('http://localhost/api/performance/alerts?severity=bogus'))).json()
    expect(j2.data.alerts).toEqual([])
  })

  it('showAcknowledged=false (explicit) still hides acknowledged', async () => {
    seedAlert({ acknowledged: true })
    const j = await (await GET(req('http://localhost/api/performance/alerts?showAcknowledged=false'))).json()
    expect(j.data.alerts).toEqual([]); expect(j.data.summary.total).toBe(1)
  })
})

describe('T746 performance/alerts POST/PUT/DELETE', () => {
  it('create-rule defaults severity=medium channels=[console] enabled=true; id prefix rule-', async () => {
    const res = await POST(post({ action: 'create-rule', rule: { name: 'X', metric: 'LCP', condition: 'gt', threshold: 123 } }))
    const j = await res.json()
    expect(res.status).toBe(200); expect(j.data.rule).toMatchObject({ name: 'X', severity: 'medium', notificationChannels: ['console'], enabled: true, threshold: 123 })
    expect(j.data.rule.id).toMatch(/^rule-/)
    expect(alertRules.some(r => r.id === j.data.rule.id)).toBe(true)
  })

  it('create-rule preserves explicit enabled=false/severity/channels; threshold 0 rejected (!threshold)', async () => {
    const j = await (await POST(post({ action: 'create-rule', rule: { name: 'Y', metric: 'CLS', condition: 'lt', threshold: 0.5, enabled: false, severity: 'low', notificationChannels: ['email'] } }))).json()
    expect(j.data.rule).toMatchObject({ enabled: false, severity: 'low', notificationChannels: ['email'] })
    const bad = await POST(post({ action: 'create-rule', rule: { name: 'Z', metric: 'CLS', condition: 'lt', threshold: 0 } }))
    expect(bad.status).toBe(400)
  })

  it('create-rule missing each required field -> 400', async () => {
    for (const rule of [{ metric: 'LCP', condition: 'gt', threshold: 1 }, { name: 'n', condition: 'gt', threshold: 1 }, { name: 'n', metric: 'LCP', threshold: 1 }, { name: 'n', metric: 'LCP', condition: 'gt' }, null]) {
      const res = await POST(post({ action: 'create-rule', rule }))
      expect(res.status).toBe(400)
    }
  })

  it('acknowledge flips acknowledged=true and persists (hidden by default GET)', async () => {
    seedAlert()
    const j = await (await POST(post({ action: 'acknowledge', alertId: 'a1' }))).json()
    expect(j.data.alert.acknowledged).toBe(true)
    const g = await (await GET(req('http://localhost/api/performance/alerts'))).json()
    expect(g.data.alerts).toEqual([])
  })

  it('acknowledge missing id -> 400; unknown id -> 404', async () => {
    expect((await POST(post({ action: 'acknowledge' }))).status).toBe(400)
    expect((await POST(post({ action: 'acknowledge', alertId: 'nope' }))).status).toBe(404)
  })

  it('invalid/missing action -> 400', async () => {
    expect((await POST(post({ action: 'bogus' }))).status).toBe(400)
    expect((await POST(post({}))).status).toBe(400)
  })

  it('POST malformed JSON -> 400 (R329-A 新契约)', async () => {
    const res = await POST(req('http://localhost/api/performance/alerts', { method: 'POST', body: '{bad' } as any))
    expect(res.status).toBe(400)
  })

  it('PUT updates fields but cannot change id; returns updated rule', async () => {
    const j = await (await PUT(req('http://localhost/api/performance/alerts', { method: 'PUT', body: JSON.stringify({ ruleId: 'lcp-poor', updates: { threshold: 9999, id: 'hacked', enabled: false } }) } as any))).json()
    expect(j.data.rule).toMatchObject({ id: 'lcp-poor', threshold: 9999, enabled: false })
    expect(alertRules.find(r => r.id === 'lcp-poor')?.threshold).toBe(9999)
    // restore seed for other tests
    const r = alertRules.find(x => x.id === 'lcp-poor')!; r.threshold = 4000; r.enabled = true
  })

  it('PUT missing ruleId/updates -> 400; unknown rule -> 404', async () => {
    expect((await PUT(req('http://x', { method: 'PUT', body: JSON.stringify({ updates: {} }) } as any))).status).toBe(400)
    expect((await PUT(req('http://x', { method: 'PUT', body: JSON.stringify({ ruleId: 'nope', updates: { threshold: 1 } }) } as any))).status).toBe(404)
  })

  it('PUT malformed JSON -> 400 (R329-A 新契约)', async () => {
    const res = await PUT(req('http://x', { method: 'PUT', body: 'xx' } as any))
    expect(res.status).toBe(400)
  })

  it('DELETE ruleId deletes seed rule; subsequent DELETE same id -> 404', async () => {
    const j = await (await DELETE(req('http://localhost/api/performance/alerts?ruleId=ttfb-needs-improvement'))).json()
    expect(j.data.deleted.id).toBe('ttfb-needs-improvement')
    expect((await DELETE(req('http://localhost/api/performance/alerts?ruleId=ttfb-needs-improvement'))).status).toBe(404)
  })

  it('DELETE clearAcknowledged removes only acknowledged, reports counts', async () => {
    seedAlert(); seedAlert({ id: 'a2', acknowledged: true }); seedAlert({ id: 'a3', acknowledged: true })
    const j = await (await DELETE(req('http://localhost/api/performance/alerts?clearAcknowledged=true'))).json()
    expect(j.data).toMatchObject({ deleted: 2, remaining: 1 })
    expect(activeAlerts.map(a => a.id)).toEqual(['a1'])
  })

  it('DELETE without params -> 400; clearAcknowledged=false -> 400', async () => {
    expect((await DELETE(req('http://localhost/api/performance/alerts'))).status).toBe(400)
    expect((await DELETE(req('http://localhost/api/performance/alerts?clearAcknowledged=false'))).status).toBe(400)
  })

  it('status flow: create alert -> acknowledge -> clearAcknowledged end-to-end via handlers', async () => {
    seedAlert({ id: 'flow1' })
    await POST(post({ action: 'acknowledge', alertId: 'flow1' }))
    const j = await (await DELETE(req('http://localhost/api/performance/alerts?clearAcknowledged=true'))).json()
    expect(j.data.deleted).toBe(1); expect(activeAlerts).toHaveLength(0)
  })
})

// R312-A：鉴权拒绝分支（requireBearerAuth 返回 401）——原先不可达，现在有机器校验。
describe('T746 performance/alerts 鉴权拒绝分支', () => {
  const rejectAuth = async () => {
    const { requireBearerAuth } = await import('@/lib/auth/require-bearer')
    vi.mocked(requireBearerAuth).mockResolvedValueOnce({
      ok: false,
      response: Response.json({ success: false, error: 'Missing or invalid Authorization header' }, { status: 401 }),
    })
  }

  it('GET 401：不返回 alerts/rules/summary', async () => {
    await rejectAuth()
    const res = await GET(req('http://localhost/api/performance/alerts'))
    expect(res.status).toBe(401)
    const j = await res.json()
    expect(j.success).toBe(false)
    expect(j.data).toBeUndefined()
  })

  it('POST 401：不创建任何规则、内存状态不变', async () => {
    const before = alertRules.length
    await rejectAuth()
    const res = await POST(post({ action: 'create-rule', rule: { name: 'X', metric: 'LCP', condition: 'gt', threshold: 123 } }))
    expect(res.status).toBe(401)
    expect(alertRules).toHaveLength(before)
  })

  it('PUT 401：不更新任何规则', async () => {
    const before = alertRules.find(r => r.id === 'lcp-poor')?.threshold
    await rejectAuth()
    const res = await PUT(req('http://localhost/api/performance/alerts', { method: 'PUT', body: JSON.stringify({ ruleId: 'lcp-poor', updates: { threshold: 9999 } }) } as any))
    expect(res.status).toBe(401)
    expect(alertRules.find(r => r.id === 'lcp-poor')?.threshold).toBe(before)
  })

  it('DELETE 401：不删除任何规则/告警', async () => {
    const beforeRules = alertRules.length
    await rejectAuth()
    const res = await DELETE(req('http://localhost/api/performance/alerts?ruleId=ttfb-needs-improvement'))
    expect(res.status).toBe(401)
    expect(alertRules).toHaveLength(beforeRules)
  })
})
