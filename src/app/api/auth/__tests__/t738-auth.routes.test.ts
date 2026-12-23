/**
 * T738 · auth me/refresh/permissions/audit-logs 路由覆盖（双树同源）
 *
 * 真实构造 NextRequest 调 handler；只 mock 外部边界：
 * JWT 校验（service/jwt）、DB repository、权限目录、审计存储、logger。
 * 鉴权与业务分支真跑：me 经 @/lib/auth/middleware 的 withUserAuth 包装
 * （mock 掉该包装视为 JWT/cookie 外部边界，见 T732–T735 同法），
 * 路由体内的用户存在/删除/去密码/500 分支真实执行。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as fs from 'node:fs'
import * as path from 'node:path'

// ---- 外部边界 mock（hoisted fn 供工厂引用）----
const h = vi.hoisted(() => ({
  getUserById: vi.fn(),
  authenticateToken: vi.fn(),
  refreshToken: vi.fn(),
  verifyJwtToken: vi.fn(),
  verify: vi.fn(),
  getEntityPermissions: vi.fn(),
  getPermissionSummary: vi.fn(),
  checkPermission: vi.fn(),
  logAuditEvent: vi.fn(),
  queryAuditLogs: vi.fn(),
  countAuditLogs: vi.fn(),
  getAuditStats: vi.fn(),
  exportAuditLogs: vi.fn(),
  setAuthCookies: vi.fn(),
  clearAuthCookies: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn(), auth: vi.fn() },
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/auth/repository', () => ({
  getUserById: (...a: unknown[]) => h.getUserById(...a),
}))

// withUserAuth：JWT/cookie 外部边界包装。无/无效 Bearer → 401（与真实中间件同语义），
// 有效 → 注入 context.userId 后真跑路由 handler。
vi.mock('@/lib/auth/middleware', () => ({
  withUserAuth: async (req: NextRequest, handler: (r: NextRequest, ctx: { userId: string }) => Promise<Response>) => {
    const auth = req.headers.get('authorization')
    if (!auth?.startsWith('Bearer ') || auth.substring(7).length < 10) {
      return new Response(JSON.stringify({ success: false, error: { message: 'Missing authorization header' } }), {
        status: 401, headers: { 'Content-Type': 'application/json' },
      })
    }
    const r = await h.authenticateToken(auth.substring(7))
    if (!r) {
      return new Response(JSON.stringify({ success: false, error: { message: 'Invalid or expired token' } }), {
        status: 401, headers: { 'Content-Type': 'application/json' },
      })
    }
    // authenticateToken 真实形态 {user, context}；兼容测试桩的 {userId}
    const userId = r.context?.userId ?? r.user?.id ?? r.userId
    return handler(req, { userId })
  },
}))

vi.mock('@/lib/middleware/security', () => ({
  withProtectedSecurity: (handler: (req: NextRequest) => Promise<Response>) =>
    async (req: NextRequest) => handler(req),
}))

vi.mock('@/lib/auth/service', () => ({
  refreshToken: (...a: unknown[]) => h.refreshToken(...a),
  verifyJwtToken: (...a: unknown[]) => h.verifyJwtToken(...a),
  authenticateToken: (...a: unknown[]) => h.authenticateToken(...a),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: (...a: unknown[]) => h.verify(...a),
}))

vi.mock('@/lib/auth/enhanced-permissions', () => ({
  getEntityPermissions: (...a: unknown[]) => h.getEntityPermissions(...a),
  getPermissionSummary: (...a: unknown[]) => h.getPermissionSummary(...a),
  checkPermission: (...a: unknown[]) => h.checkPermission(...a),
  PermissionResource: { USER: 'user', TASK: 'task', PROJECT: 'project' },
  PermissionAction: { READ: 'read', DELETE: 'delete' },
}))

vi.mock('@/lib/auth/audit-logger', () => ({
  logAuditEvent: (...a: unknown[]) => h.logAuditEvent(...a),
  queryAuditLogs: (...a: unknown[]) => h.queryAuditLogs(...a),
  countAuditLogs: (...a: unknown[]) => h.countAuditLogs(...a),
  getAuditStats: (...a: unknown[]) => h.getAuditStats(...a),
  exportAuditLogs: (...a: unknown[]) => h.exportAuditLogs(...a),
  AuditEventType: { PERMISSION_GRANTED: 'PERMISSION_GRANTED', LOGIN_SUCCESS: 'login_success', LOGOUT: 'logout' },
  AuditSeverity: { INFO: 'info', WARNING: 'warning', ERROR: 'error', CRITICAL: 'critical' },
}))

vi.mock('@/lib/api/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/utils')>()
  return {
    ...actual,
    setAuthCookies: (...a: unknown[]) => h.setAuthCookies(...a),
    clearAuthCookies: (...a: unknown[]) => h.clearAuthCookies(...a),
  }
})

import { GET as meGET } from '../me/route'
import { POST as refreshPOST } from '../refresh/route'
import { GET as permGET } from '../permissions/route'
import { GET as auditGET } from '../audit-logs/route'

// workspace 的 me 路由经 withProtectedSecurity 返回被包裹函数（框架运行时再调用），
// 7zi 直接返回 Response —— 双树归一化：若结果是函数则以同一 request 再调用一次。
const callMe = async (req: NextRequest) => {
  const r = (await (meGET as unknown as (q: NextRequest) => Promise<unknown>)(req)) as unknown
  return (typeof r === 'function' ? await (r as (q: NextRequest) => Promise<Response>)(req) : r) as Response
}
const meReq = (token?: string) => new NextRequest('http://localhost/api/auth/me', {
  headers: token ? { authorization: `Bearer ${token}` } : {},
})
const refreshReq = (body: unknown) => new NextRequest('http://localhost/api/auth/refresh', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const permReq = (qs = '', token?: string) => new NextRequest(`http://localhost/api/auth/permissions${qs}`, {
  headers: token ? { authorization: `Bearer ${token}` } : {},
})
const auditReq = (qs = '', token?: string) => new NextRequest(`http://localhost/api/auth/audit-logs${qs}`, {
  headers: token ? { authorization: `Bearer ${token}` } : {},
})

const VALID = 'valid-token-123456'
const asUser = (over: object = {}) => ({
  valid: true,
  payload: { sub: 'user-1', type: 'user', role: 'user', roles: ['user'], permissions: ['read:task'], ...over },
})
const summary = (total: number) => ({ totalPermissions: total, byResource: {}, byAction: {}, hasWildcard: false, hasAdmin: false })

beforeEach(() => { vi.clearAllMocks() })

describe('GET /api/auth/me', () => {
  it('未登录（无 Authorization）→ 401', async () => {
    const res = await callMe(meReq())
    expect(res.status).toBe(401)
    expect(h.getUserById).not.toHaveBeenCalled()
  })

  it('token 过短/格式非法 → 401', async () => {
    const res = await callMe(meReq('short'))
    expect(res.status).toBe(401)
  })

  it('token 失效（authenticateToken 返回 null）→ 401', async () => {
    h.authenticateToken.mockResolvedValue(null)
    const res = await callMe(meReq(VALID))
    expect(res.status).toBe(401)
    expect(h.getUserById).not.toHaveBeenCalled()
  })

  it('已登录回显用户结构且剥离 password', async () => {
    h.authenticateToken.mockResolvedValue({ context: { userId: 'user-1' } })
    h.getUserById.mockResolvedValue({ id: 'user-1', email: 'a@b.c', username: 'ann', password: 'hash', status: 'active' })
    const res = await callMe(meReq(VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.user.email).toBe('a@b.c')
    expect(data.data.user.password).toBeUndefined()
    expect(h.getUserById).toHaveBeenCalledWith('user-1')
  })

  it('用户不存在 → 404', async () => {
    h.authenticateToken.mockResolvedValue({ context: { userId: 'ghost' } })
    h.getUserById.mockResolvedValue(null)
    const res = await callMe(meReq(VALID))
    expect(res.status).toBe(404)
  })

  it('用户已删除（status=deleted）→ 404', async () => {
    h.authenticateToken.mockResolvedValue({ context: { userId: 'user-1' } })
    h.getUserById.mockResolvedValue({ id: 'user-1', status: 'deleted' })
    const res = await callMe(meReq(VALID))
    expect(res.status).toBe(404)
  })

  it('DB 抛错 → 500', async () => {
    h.authenticateToken.mockResolvedValue({ context: { userId: 'user-1' } })
    h.getUserById.mockRejectedValue(new Error('db down'))
    const res = await callMe(meReq(VALID))
    expect(res.status).toBe(500)
  })
})

describe('POST /api/auth/refresh', () => {
  it('缺 refreshToken → 400', async () => {
    const res = await refreshPOST(refreshReq({}))
    expect(res.status).toBe(400)
    expect(h.refreshToken).not.toHaveBeenCalled()
  })

  it('refreshToken 过短 → 400 格式错误', async () => {
    const res = await refreshPOST(refreshReq({ refreshToken: 'short' }))
    expect(res.status).toBe(400)
    expect(h.verifyJwtToken).not.toHaveBeenCalled()
  })

  it('JWT 验签失败 → 401', async () => {
    h.verifyJwtToken.mockResolvedValue(null)
    const res = await refreshPOST(refreshReq({ refreshToken: VALID }))
    expect(res.status).toBe(401)
    expect(h.refreshToken).not.toHaveBeenCalled()
  })

  it('成功轮换回显新 token 对 + 过期时间并 Set-Cookie', async () => {
    h.verifyJwtToken.mockResolvedValue({ userId: 'user-1' })
    h.refreshToken.mockResolvedValue({
      success: true, token: 'new-access-token', refreshToken: 'new-refresh-token',
      expiresAt: new Date('2030-01-01T00:00:00Z'),
    })
    const res = await refreshPOST(refreshReq({ refreshToken: VALID }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data.token).toBe('new-access-token')
    expect(data.data.refreshToken).toBe('new-refresh-token')
    expect(data.data.expiresAt).toBe('2030-01-01T00:00:00.000Z')
    expect(h.setAuthCookies).toHaveBeenCalledWith(expect.anything(), 'new-access-token', 'new-refresh-token', false)
  })

  it('refreshToken 服务拒绝（已吊销/失效）→ 401 且清 cookie', async () => {
    h.verifyJwtToken.mockResolvedValue({ userId: 'user-1' })
    h.refreshToken.mockResolvedValue({ success: false, error: 'Token has been revoked' })
    const res = await refreshPOST(refreshReq({ refreshToken: VALID }))
    expect(res.status).toBe(401)
    expect(h.clearAuthCookies).toHaveBeenCalled()
    expect(h.setAuthCookies).not.toHaveBeenCalled()
  })

  it('refreshToken 服务抛错 → 500（且不回显 token 值）', async () => {
    h.verifyJwtToken.mockResolvedValue({ userId: 'user-1' })
    h.refreshToken.mockRejectedValue(new Error('db down'))
    const res = await refreshPOST(refreshReq({ refreshToken: VALID }))
    const text = JSON.stringify(await res.json())
    expect(res.status).toBe(500)
    expect(text).not.toContain(VALID)
  })
})

describe('GET /api/auth/permissions', () => {
  it('无 Authorization → 401', async () => {
    const res = await permGET(permReq())
    expect(res.status).toBe(401)
  })

  it('非 Bearer 前缀 → 401', async () => {
    const req = new NextRequest('http://localhost/api/auth/permissions', { headers: { authorization: 'Token abcdefghij' } })
    const res = await permGET(req)
    expect(res.status).toBe(401)
  })

  it('token 无效 → 401', async () => {
    h.verify.mockResolvedValue({ valid: false, payload: null })
    const res = await permGET(permReq('', VALID))
    expect(res.status).toBe(401)
  })

  it('普通用户回显自身权限集与分组资源权限', async () => {
    h.verify.mockResolvedValue(asUser())
    h.getEntityPermissions.mockResolvedValue([
      { resource: 'task', action: 'read' }, { resource: 'task', action: 'create' },
      { resource: 'project', action: 'read' },
    ])
    h.getPermissionSummary.mockResolvedValue(summary(2))
    h.logAuditEvent.mockResolvedValue(undefined)
    const res = await permGET(permReq('', VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.userId).toBe('user-1')
    expect(data.permissions).toEqual(['read:task'])
    expect(data.resourcePermissions).toEqual([
      { resource: 'task', actions: ['read', 'create'] },
      { resource: 'project', actions: ['read'] },
    ])
    expect(data.summary.totalPermissions).toBe(2)
  })

  it('管理员与普通用户权限集差异（payload.permissions 透传）', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin', roles: ['admin'], permissions: ['admin:*', '*:*'] }))
    h.getEntityPermissions.mockResolvedValue([{ resource: 'task', action: 'delete' }])
    h.getPermissionSummary.mockResolvedValue({ ...summary(99), hasWildcard: true, hasAdmin: true })
    h.logAuditEvent.mockResolvedValue(undefined)
    const res = await permGET(permReq('', VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.role).toBe('admin')
    expect(data.permissions).toContain('admin:*')
    expect(data.summary.hasAdmin).toBe(true)
  })

  it('agent 型 token 回显 agentId 而非 userId', async () => {
    h.verify.mockResolvedValue({ valid: true, payload: { sub: 'agent-9', type: 'agent', permissions: [] } })
    h.getEntityPermissions.mockResolvedValue([])
    h.getPermissionSummary.mockResolvedValue(summary(0))
    h.logAuditEvent.mockResolvedValue(undefined)
    const res = await permGET(permReq('', VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.agentId).toBe('agent-9')
    expect(data.userId).toBeUndefined()
    expect(data.resourcePermissions).toEqual([])
  })

  it('resource+action 参数走 checkPermission 单项检查', async () => {
    h.verify.mockResolvedValue(asUser())
    h.checkPermission.mockResolvedValue({ allowed: false, reason: 'no-delete' })
    const res = await permGET(permReq('?resource=task&action=delete', VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.allowed).toBe(false)
    expect(data.resource).toBe('task')
    expect(h.getEntityPermissions).not.toHaveBeenCalled()
  })

  it('T1001：越界枚举与 * 通配探针 → 400 且不查权限', async () => {
    h.verify.mockResolvedValue(asUser())
    for (const qs of ['?resource=*&action=read', '?resource=task&action=*', '?resource=users&action=read', '?resource=task&action=fly']) {
      const res = await permGET(permReq(qs, VALID))
      expect(res.status).toBe(400)
      expect(h.checkPermission).not.toHaveBeenCalled()
    }
  })

  it('权限目录抛错 → 500', async () => {
    h.verify.mockResolvedValue(asUser())
    h.getEntityPermissions.mockRejectedValue(new Error('boom'))
    const res = await permGET(permReq('', VALID))
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data.error).toBe('Failed to retrieve permissions')
  })
})

describe('GET /api/auth/audit-logs', () => {
  it('无 Authorization → 401', async () => {
    const res = await auditGET(auditReq())
    expect(res.status).toBe(401)
  })

  it('token 无效 → 401', async () => {
    h.verify.mockResolvedValue({ valid: false, payload: null })
    const res = await auditGET(auditReq('', VALID))
    expect(res.status).toBe(401)
  })

  it('非管理员（无 audit 权限且非 admin 角色）→ 403', async () => {
    h.verify.mockResolvedValue(asUser({ permissions: ['read:task'] }))
    const res = await auditGET(auditReq('', VALID))
    expect(res.status).toBe(403)
    expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })

  it('管理员列表成功，limit/offset 透传', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin', permissions: ['access:audit_log'] }))
    h.queryAuditLogs.mockResolvedValue([{ id: '1' }, { id: '2' }])
    h.countAuditLogs.mockResolvedValue(2)
    const res = await auditGET(auditReq('?limit=2&offset=0', VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    // R318-B (D1)：total 改为命中总条数（countAuditLogs），本页条数另存 returned。
    expect(data.total).toBe(2)
    expect(data.returned).toBe(2)
    expect(data.logs).toHaveLength(2)
    expect(h.queryAuditLogs).toHaveBeenCalledWith(expect.objectContaining({ limit: 2, offset: 0 }))
  })

  it('R318-B D1：total 为命中总条数（与本页条数解耦）', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    h.queryAuditLogs.mockResolvedValue([{ id: '1' }])
    h.countAuditLogs.mockResolvedValue(57)
    const res = await auditGET(auditReq('?limit=1&offset=0', VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.total).toBe(57)
    expect(data.returned).toBe(1)
    expect(data.hasMore).toBe(true)
    const countArg = h.countAuditLogs.mock.calls[0][0]
    expect(countArg.limit).toBeUndefined()
    expect(countArg.offset).toBeUndefined()
  })

  it('筛选参数透传（userId/eventTypes/severity/result/日期）', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    h.queryAuditLogs.mockResolvedValue([])
    h.countAuditLogs.mockResolvedValue(0)
    const res = await auditGET(auditReq('?userId=u9&eventTypes=login_success,logout&severity=warning,error&result=failure&startDate=2026-01-01T00:00:00Z', VALID))
    expect(res.status).toBe(200)
    const arg = h.queryAuditLogs.mock.calls[0][0]
    expect(arg.userId).toBe('u9')
    expect(arg.eventTypes).toEqual(['login_success', 'logout'])
    expect(arg.severity).toEqual(['warning', 'error'])
    expect(arg.result).toBe('failure')
    expect(arg.startDate).toBeInstanceOf(Date)
    // R318-B (D1)：count 使用同一套过滤条件（不含 limit/offset）
    const countArg = h.countAuditLogs.mock.calls[0][0]
    expect(countArg.userId).toBe('u9')
    expect(countArg.eventTypes).toEqual(['login_success', 'logout'])
    expect(countArg.severity).toEqual(['warning', 'error'])
    expect(countArg.result).toBe('failure')
    expect(countArg.startDate).toBeInstanceOf(Date)
    expect(countArg.limit).toBeUndefined()
    expect(countArg.offset).toBeUndefined()
  })

  it('R318-B D2：export 路径透传 eventTypes/severity/result 过滤条件', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    h.exportAuditLogs.mockResolvedValue('id,type\n1,LOGIN')
    const res = await auditGET(
      auditReq('?export=csv&eventTypes=login_success&severity=warning&result=failure', VALID),
    )
    expect(res.status).toBe(200)
    const arg = h.exportAuditLogs.mock.calls[0][0]
    expect(arg.eventTypes).toEqual(['login_success'])
    expect(arg.severity).toEqual(['warning'])
    expect(arg.result).toBe('failure')
  })

  it('T1000：非法 export/result/eventTypes/severity → 400 且不查库', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    const cases = [
      '?export=json%22%0d%0a',
      '?export=xml',
      '?result=partial',
      '?eventTypes=login_success,LOGIN',
      '?severity=high',
      '?startDate=not-a-date',
      '?endDate=2026-99-99',
    ]
    for (const qs of cases) {
      vi.clearAllMocks()
      h.verify.mockResolvedValue(asUser({ role: 'admin' }))
      const res = await auditGET(auditReq(qs, VALID))
      expect(res.status).toBe(400)
      expect(h.queryAuditLogs).not.toHaveBeenCalled()
      expect(h.exportAuditLogs).not.toHaveBeenCalled()
    }
  })

  it('stats=true 时附加统计，缺省不附加', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    h.queryAuditLogs.mockResolvedValue([])
    h.getAuditStats.mockResolvedValue({ totalEvents: 3, byType: {}, bySeverity: {}, successRate: 1, topFailedEvents: [] })
    const r1 = await auditGET(auditReq('?stats=true', VALID))
    const d1 = await r1.json()
    expect(d1.stats.totalEvents).toBe(3)
    const r2 = await auditGET(auditReq('', VALID))
    const d2 = await r2.json()
    expect(d2.stats).toBeUndefined()
  })

  it('export=csv 导出附件响应', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    h.exportAuditLogs.mockResolvedValue('id,type\n1,LOGIN')
    const res = await auditGET(auditReq('?export=csv', VALID))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/csv')
    expect(res.headers.get('content-disposition')).toContain('audit-logs.csv')
    expect(await res.text()).toContain('LOGIN')
  })

  it('空结果 → logs=[] total=0', async () => {
    h.verify.mockResolvedValue(asUser({ permissions: ['*:*'] }))
    h.queryAuditLogs.mockResolvedValue([])
    h.countAuditLogs.mockResolvedValue(0)
    const res = await auditGET(auditReq('', VALID))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toMatchObject({ logs: [], total: 0, returned: 0, hasMore: false })
  })

  it('limit 超界：workspace 守卫截断 1000 / 7zi 直通（双树锁定实际行为）', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    h.queryAuditLogs.mockResolvedValue([])
    h.countAuditLogs.mockResolvedValue(0)
    const res = await auditGET(auditReq('?limit=999999&offset=-5', VALID))
    expect(res.status).toBe(200)
    const arg = h.queryAuditLogs.mock.calls[0][0]
    const tree = fs.existsSync(path.join(process.cwd(), 'src/lib/audit/route-guards.ts')) ? 'ws' : '7zi'
    if (tree === 'ws') {
      expect(arg.limit).toBe(1000)
      expect(arg.offset).toBe(0)
    } else {
      expect(arg.limit).toBe(999999)
      expect(arg.offset).toBe(-5)
    }
  })

  it('查询抛错 → 500', async () => {
    h.verify.mockResolvedValue(asUser({ role: 'admin' }))
    h.queryAuditLogs.mockRejectedValue(new Error('db down'))
    h.countAuditLogs.mockRejectedValue(new Error('db down'))
    const res = await auditGET(auditReq('', VALID))
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data.error).toBe('Failed to retrieve audit logs')
  })
})
