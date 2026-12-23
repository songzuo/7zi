/**
 * R317-A — GET /api/auth/audit-logs 契约测试
 *
 * 实现要点（以 src/app/api/auth/audit-logs/route.ts 为准）：
 * - 鉴权：Authorization 必须以 'Bearer ' 开头 → 否则 401 { error: 'Authorization required' }；
 *   verify() 失败 → 401 { error: 'Invalid token' }。
 * - 管理员口径：permissions 含 access:audit_log / admin:* / *:*，或 role === 'admin'；否则 403。
 * - 参数校验（任一不合法即 400，且不查库）：
 *   result ∈ {success, failure}；export ∈ {json, csv}；
 *   eventTypes/severity 必须是枚举值（逗号分隔）；startDate/endDate 必须是合法 ISO。
 * - limit：默认 100，min 1，max 1000（parseBoundedIntParam 钳制）；offset 默认 0，min 0。
 * - 成功 → { logs, total（命中总条数）, returned（本页条数）, limit, offset, hasMore, stats? }；
 *   stats=true 时附带 getAuditStats 结果。
 * - export=csv|json → 附件响应（Content-Disposition: attachment; filename="audit-logs.<fmt>"）。
 * - 任何异常 → 500 { error: 'Failed to retrieve audit logs' }。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  verify: vi.fn(),
  queryAuditLogs: vi.fn(),
  countAuditLogs: vi.fn(),
  getAuditStats: vi.fn(),
  exportAuditLogs: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: (...a: unknown[]) => h.verify(...a),
}))

// 只替换三个存储函数；AuditEventType / AuditSeverity 枚举保持真实实现，
// 避免「手写子集」把真实的合法枚举值判成非法。
vi.mock('@/lib/auth/audit-logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/audit-logger')>()
  return {
    ...actual,
    queryAuditLogs: (...a: unknown[]) => h.queryAuditLogs(...a),
    countAuditLogs: (...a: unknown[]) => h.countAuditLogs(...a),
    getAuditStats: (...a: unknown[]) => h.getAuditStats(...a),
    exportAuditLogs: (...a: unknown[]) => h.exportAuditLogs(...a),
  }
})

import { GET } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function auditReq(qs = '', token?: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/auth/audit-logs${qs}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const adminPayload = (over: Record<string, unknown> = {}) => ({
  sub: 'admin-1',
  type: 'user',
  role: 'admin',
  permissions: ['access:audit_log'],
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  h.verify.mockResolvedValue({ valid: true, payload: adminPayload() })
  h.queryAuditLogs.mockResolvedValue([{ id: 'log-1' }, { id: 'log-2' }])
  h.countAuditLogs.mockResolvedValue(2)
  h.getAuditStats.mockResolvedValue({
    totalEvents: 7,
    byType: { login_success: 7 },
    bySeverity: { info: 7 },
    successRate: 1,
    topFailedEvents: [],
  })
  h.exportAuditLogs.mockResolvedValue('id,eventType\n1,login_success')
})

describe('GET /api/auth/audit-logs —— 成功路径', () => {
  it('管理员查询 → 200，回显 logs 与 total（total = 命中总条数）', async () => {
    const res = await GET(auditReq('', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.logs).toHaveLength(2)
    // R318-B (D1)：total 来自 countAuditLogs（默认 mock 返回 2）
    expect(body.total).toBe(2)
    expect(body.returned).toBe(2)
    expect(body.hasMore).toBe(false)
    expect(body.stats).toBeUndefined()
    expect(h.queryAuditLogs).toHaveBeenCalledTimes(1)
    expect(h.countAuditLogs).toHaveBeenCalledTimes(1)
  })

  it('role=admin 即通过管理员校验（不依赖 permissions）', async () => {
    h.verify.mockResolvedValue({
      valid: true,
      payload: { role: 'admin', permissions: [] },
    })
    const res = await GET(auditReq('', VALID_TOKEN))
    expect(res.status).toBe(200)
  })

  it('筛选参数透传给 queryAuditLogs（userId/eventTypes/severity/result/日期）', async () => {
    const res = await GET(
      auditReq(
        '?userId=u9&agentId=a1&eventTypes=login_success,logout&severity=warning,error&result=failure&startDate=2026-01-01T00:00:00Z',
        VALID_TOKEN
      )
    )
    expect(res.status).toBe(200)
    const arg = h.queryAuditLogs.mock.calls[0][0]
    expect(arg.userId).toBe('u9')
    expect(arg.agentId).toBe('a1')
    expect(arg.eventTypes).toEqual(['login_success', 'logout'])
    expect(arg.severity).toEqual(['warning', 'error'])
    expect(arg.result).toBe('failure')
    expect(arg.startDate).toBeInstanceOf(Date)
    expect(arg.endDate).toBeUndefined()
  })

  it('stats=true → 附带统计块；缺省不附带', async () => {
    const withStats = await GET(auditReq('?stats=true', VALID_TOKEN))
    const s1 = await withStats.json()
    expect(s1.stats.totalEvents).toBe(7)
    expect(h.getAuditStats).toHaveBeenCalledTimes(1)

    h.getAuditStats.mockClear()
    const withoutStats = await GET(auditReq('', VALID_TOKEN))
    const s2 = await withoutStats.json()
    expect(s2.stats).toBeUndefined()
    expect(h.getAuditStats).not.toHaveBeenCalled()
  })

  it('export=csv → 附件响应（text/csv + attachment 文件名）', async () => {
    const res = await GET(auditReq('?export=csv', VALID_TOKEN))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toContain('audit-logs.csv')
    expect(await res.text()).toContain('login_success')
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('export=json → application/json 附件响应', async () => {
    const res = await GET(auditReq('?export=json', VALID_TOKEN))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(res.headers.get('content-disposition')).toContain('audit-logs.json')
  })
})

describe('GET /api/auth/audit-logs —— 鉴权失败', () => {
  it('无 Authorization → 401 且不查库', async () => {
    const res = await GET(auditReq())
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('Authorization required')
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401 且不查库', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/auth/audit-logs', {
        headers: { authorization: 'Token abcdefghij' },
      })
    )
    expect(res.status).toBe(401)
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('token 验签失败 → 401 且不查库', async () => {
    h.verify.mockResolvedValue({ valid: false, payload: null })
    const res = await GET(auditReq('', VALID_TOKEN))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('Invalid token')
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('非管理员 → 403 且不查库', async () => {
    h.verify.mockResolvedValue({
      valid: true,
      payload: { role: 'user', permissions: ['read:task'] },
    })
    const res = await GET(auditReq('', VALID_TOKEN))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toBe('Admin access required')
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })
})

describe('GET /api/auth/audit-logs —— 参数非法与边界', () => {
  it('非法 result → 400 且不查库', async () => {
    const res = await GET(auditReq('?result=partial', VALID_TOKEN))
    expect(res.status).toBe(400)
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('非法 export → 400 且不查库', async () => {
    const res = await GET(auditReq('?export=xml', VALID_TOKEN))
    expect(res.status).toBe(400)
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
    expect(h.exportAuditLogs).not.toHaveBeenCalled()
  })

  it('非法 eventTypes / severity 枚举 → 400 且不查库', async () => {
    const bad = await GET(auditReq('?eventTypes=login_success,NOT_A_TYPE', VALID_TOKEN))
    expect(bad.status).toBe(400)
    expect(h.queryAuditLogs).not.toHaveBeenCalled()

    const bad2 = await GET(auditReq('?severity=high', VALID_TOKEN))
    expect(bad2.status).toBe(400)
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('非法日期 → 400 且不查库', async () => {
    const res = await GET(auditReq('?startDate=not-a-date', VALID_TOKEN))
    expect(res.status).toBe(400)
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('limit/offset 边界钳制：超上限截断 1000，负数回落下限，非数字回落默认', async () => {
    await GET(auditReq('?limit=999999', VALID_TOKEN))
    expect(h.queryAuditLogs.mock.calls[0][0].limit).toBe(1000)

    vi.clearAllMocks()
    h.verify.mockResolvedValue({ valid: true, payload: adminPayload() })
    h.queryAuditLogs.mockResolvedValue([])
    await GET(auditReq('?limit=-5', VALID_TOKEN))
    expect(h.queryAuditLogs.mock.calls[0][0].limit).toBe(1)

    vi.clearAllMocks()
    h.verify.mockResolvedValue({ valid: true, payload: adminPayload() })
    h.queryAuditLogs.mockResolvedValue([])
    await GET(auditReq('?limit=abc&offset=-3', VALID_TOKEN))
    expect(h.queryAuditLogs.mock.calls[0][0].limit).toBe(100)
    expect(h.queryAuditLogs.mock.calls[0][0].offset).toBe(0)
  })

  it('小数 limit 取整（Math.trunc）', async () => {
    await GET(auditReq('?limit=10.9', VALID_TOKEN))
    expect(h.queryAuditLogs.mock.calls[0][0].limit).toBe(10)
  })

  it('空结果 → logs=[] total=0（countAuditLogs 也返回 0）', async () => {
    h.queryAuditLogs.mockResolvedValue([])
    h.countAuditLogs.mockResolvedValue(0)
    const res = await GET(auditReq('', VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.logs).toEqual([])
    expect(body.total).toBe(0)
    expect(body.returned).toBe(0)
    expect(body.hasMore).toBe(false)
  })

  it('【修复后】total 为命中总条数（countAuditLogs），returned 为本页条数', async () => {
    // R318-B (D1)：total 改为命中总条数（忽略 limit/offset），本页条数另存 returned。
    // limit=1 但命中 3 条 → total=3 / returned=1 / hasMore=true。
    h.queryAuditLogs.mockResolvedValue([{ id: 'log-1' }])
    h.countAuditLogs.mockResolvedValue(3)
    const res = await GET(auditReq('?limit=1', VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.logs).toHaveLength(1)
    expect(body.total).toBe(3)
    expect(body.returned).toBe(1)
    expect(body.limit).toBe(1)
    expect(body.offset).toBe(0)
    expect(body.hasMore).toBe(true)
    // count 必须带同一套过滤条件
    const countArg = h.countAuditLogs.mock.calls[0][0]
    expect(countArg.eventTypes).toBeUndefined()
    expect(countArg.severity).toBeUndefined()
    expect(countArg.result).toBeUndefined()
  })

  it('【修复后】total 计入过滤条件（eventTypes/severity/result 透传给 countAuditLogs）', async () => {
    h.queryAuditLogs.mockResolvedValue([{ id: 'log-1' }])
    h.countAuditLogs.mockResolvedValue(7)
    const res = await GET(
      auditReq('?eventTypes=login_success&severity=warning&result=failure', VALID_TOKEN),
    )
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.total).toBe(7)
    const countArg = h.countAuditLogs.mock.calls[0][0]
    expect(countArg.eventTypes).toEqual(['login_success'])
    expect(countArg.severity).toEqual(['warning'])
    expect(countArg.result).toBe('failure')
  })

  it('【修复后】末页 hasMore=false（offset+returned >= total）', async () => {
    h.queryAuditLogs.mockResolvedValue([{ id: 'log-3' }])
    h.countAuditLogs.mockResolvedValue(3)
    const res = await GET(auditReq('?limit=1&offset=2', VALID_TOKEN))
    const body = await res.json()
    expect(body.total).toBe(3)
    expect(body.returned).toBe(1)
    expect(body.offset).toBe(2)
    expect(body.hasMore).toBe(false)
  })

  it('【修复后】export 路径透传 eventTypes/severity/result 过滤条件', async () => {
    // R318-B (D2)：exportAuditLogs 现在收到与查询路径同一套过滤条件。
    await GET(auditReq('?export=csv&eventTypes=login_success&severity=warning&result=failure', VALID_TOKEN))
    const arg = h.exportAuditLogs.mock.calls[0][0]
    expect(arg.eventTypes).toEqual(['login_success'])
    expect(arg.severity).toEqual(['warning'])
    expect(arg.result).toBe('failure')
    expect(arg.format).toBe('csv')
  })

  it('【修复后】export 无过滤条件时透传 undefined（不引入多余过滤）', async () => {
    await GET(auditReq('?export=json', VALID_TOKEN))
    const arg = h.exportAuditLogs.mock.calls[0][0]
    expect(arg.eventTypes).toBeUndefined()
    expect(arg.severity).toBeUndefined()
    expect(arg.result).toBeUndefined()
    expect(arg.format).toBe('json')
  })

  it('查询抛错 → 500 且返回固定错误信息', async () => {
    h.queryAuditLogs.mockRejectedValue(new Error('db down'))
    const res = await GET(auditReq('', VALID_TOKEN))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Failed to retrieve audit logs')
  })
})
