// @vitest-environment node
/**
 * T852 — 关键 API 安全契约测试 (auth / admin / rbac)
 *
 * 真跑：路由 handler、middleware-rbac (withUserAuth/withRole/withAdmin)、
 * security middleware (rate-limit/brute-force)、JWT(jose) 验签、
 * checkAdminAuth、路由内 401/403/400 判定与 zod/手写校验。
 * 只桩外部边界：DB/service 函数 (loginUser/registerUser/getUserById/
 * permissions repository/audit-logger/blacklist repo/agent auth)、logger。
 * @lib/middleware/security 真跑（T853 修复递归缺陷后移除替身桩）。
 * authenticateToken 在 middleware 层按 token 映射桩（同 T735 模式），
 * 但其下游 withUserAuth/hasRole 真跑。
 * 限流计数走真实内存存储，按 IP 隔离。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

// Real jose (global setup substitutes a fake) — needed for real JWT sign/verify.
vi.mock('jose', async () => { const actual = await vi.importActual<typeof import('jose')>('jose'); return { ...actual } })

const shared = vi.hoisted(() => ({ ipSeq: 0 }))
const h = vi.hoisted(() => ({
  loginUser: vi.fn(), registerUser: vi.fn(), authenticateToken: vi.fn(),
  getUserById: vi.fn(), getUserPermissionContext: vi.fn(),
  getAllRoles: vi.fn(), getAllRolesWithCount: vi.fn(), getRoleById: vi.fn(), createRole: vi.fn(),
  verifyAgentToken: vi.fn(), isTokenBlacklisted: vi.fn(),
  queryAuditLogs: vi.fn(), countAuditLogs: vi.fn(), getAuditStats: vi.fn(), exportAuditLogs: vi.fn(), logAuditEvent: vi.fn(),
  getEntityPermissions: vi.fn(), getPermissionSummary: vi.fn(), checkPermission: vi.fn(),
  blFindAll: vi.fn(), blCreate: vi.fn(), auditCreate: vi.fn(),
  rulesFindAll: vi.fn(), rulesCreate: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({
  loginUser: h.loginUser, registerUser: h.registerUser, authenticateToken: h.authenticateToken,
}))
vi.mock('@/lib/auth/repository', () => ({ getUserById: h.getUserById }))
vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.getUserPermissionContext,
  getAllRoles: h.getAllRoles, getAllRolesWithCount: h.getAllRolesWithCount,
  getRoleById: h.getRoleById, createRole: h.createRole,
}))
vi.mock('@/lib/agents/core/auth-service', () => ({ verifyAgentToken: h.verifyAgentToken }))
vi.mock('@/lib/auth/token-blacklist', () => ({ isTokenBlacklisted: h.isTokenBlacklisted }))
vi.mock('@/lib/auth/audit-logger', () => ({
  queryAuditLogs: h.queryAuditLogs, countAuditLogs: h.countAuditLogs, getAuditStats: h.getAuditStats,
  exportAuditLogs: h.exportAuditLogs, logAuditEvent: h.logAuditEvent,
  AuditEventType: { PERMISSION_GRANTED: 'PERMISSION_GRANTED', LOGIN_SUCCESS: 'login_success', LOGOUT: 'logout' },
  AuditSeverity: { INFO: 'info', WARNING: 'warning', ERROR: 'error', CRITICAL: 'critical' },
}))
vi.mock('@/lib/auth/enhanced-permissions', () => ({
  getEntityPermissions: h.getEntityPermissions,
  getPermissionSummary: h.getPermissionSummary,
  checkPermission: h.checkPermission,
  PermissionResource: { USER: 'user', TASK: 'task', PROJECT: 'project' },
  PermissionAction: { READ: 'read', DELETE: 'delete' },
}))
vi.mock('@/lib/rate-limit-dashboard/database', () => ({
  repositories: {
    blacklist: { findAll: h.blFindAll, create: h.blCreate },
    auditLog: { create: h.auditCreate },
    rateLimitRules: { findAll: h.rulesFindAll, create: h.rulesCreate },
  },
}))

vi.mock('@/lib/auth/middleware-rbac', async () => { const a = await vi.importActual<any>('@/lib/auth/middleware-rbac'); return { ...a } })
// security 中间件真跑（T853 已修复 withSecurity 闭包自引用递归；withAuthSecurity 限流 10/min、withProtectedSecurity 60/min）
vi.mock('@/lib/logger', () => {
  const logger: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const k of ['auth', 'debug', 'info', 'warn', 'error', 'fatal', 'api', 'perf', 'user', 'security', 'business']) logger[k] = vi.fn()
  return { logger, log: logger, default: logger }
})

import { sign } from '@/lib/auth/jwt'
import { Role } from '@/lib/permissions/types'
import { POST as loginPOST } from '../auth/login/route'
import { POST as registerPOST } from '../auth/register/route'
import { GET as meGET } from '../auth/me/route'
import { GET as permsGET } from '../auth/permissions/route'
import { GET as auditGET } from '../auth/audit-logs/route'
import { GET as verifyGET } from '../auth/verify/route'
import { GET as blGET, POST as blPOST } from '../admin/security/blacklist/route'
import { GET as rulesGET, POST as rulesPOST } from '../admin/rate-limit/rules/route'
import { GET as rolesGET, POST as rolesPOST } from '../rbac/roles/route'

type RoleName = (typeof Role)[keyof typeof Role]
let ipSeq = 0
const uniqIp = () => { ipSeq += 1; return `10.85.${Math.floor(ipSeq / 250)}.${ipSeq % 250}` }

function req(url: string, init?: RequestInit, token?: string, ip?: string) {
  const headers = new Headers(init?.headers as HeadersInit | undefined)
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`)
  headers.set('x-forwarded-for', ip ?? uniqIp())
  if (init?.body) headers.set('content-type', 'application/json')
  return new NextRequest(url, { ...(init as ConstructorParameters<typeof NextRequest>[1] | undefined), headers } as ConstructorParameters<typeof NextRequest>[1])
}
const post = (body: unknown): RequestInit => ({ method: 'POST', body: JSON.stringify(body) })

/** authenticateToken 桩：token 前缀约定 valid-<userId>，其余无效 */
function authAs(userId: string, roles: RoleName[]) {
  h.authenticateToken.mockImplementation(async (token: string) => {
    if (token !== `valid-${userId}-token` && token !== `valid-${userId}`) return null
    return { user: { id: userId }, context: { userId, email: `${userId}@x.com`, role: roles[0], roles, permissions: [], customPermissions: [] } }
  })
  h.getUserPermissionContext.mockResolvedValue({ userId, roles, permissions: [], customPermissions: [] })
}
async function jwt(over: Record<string, unknown> = {}) {
  return sign({ sub: 'user-1', email: 'u@x.com', role: 'member', roles: ['member'], permissions: [], type: 'user', ...over } as never, 3600)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.isTokenBlacklisted.mockResolvedValue(false)
  h.getUserById.mockResolvedValue({ id: 'valid-u1-token', email: 'u1@x.com', password: 'hash', status: 'active' })
  h.blFindAll.mockResolvedValue({ items: [{ id: 'b1', type: 'ip', value: '1.2.3.4' }], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })
  h.blCreate.mockResolvedValue({ id: 'b2', type: 'ip', value: '5.6.7.8', reason: 'abuse' })
  h.auditCreate.mockResolvedValue({ id: 'a1' })
  h.rulesFindAll.mockResolvedValue({ items: [{ id: 'r1', name: 'rl' }], meta: { total: 1 } })
  h.rulesCreate.mockResolvedValue({ id: 'r2', name: 'new' })
  h.queryAuditLogs.mockResolvedValue([{ id: 'l1' }])
  h.countAuditLogs.mockResolvedValue(1)
  h.getAuditStats.mockResolvedValue({ totalEvents: 1, byType: {}, bySeverity: {}, successRate: 100, topFailedEvents: [] })
  h.exportAuditLogs.mockResolvedValue('[]')
  h.logAuditEvent.mockResolvedValue(undefined)
  h.getEntityPermissions.mockResolvedValue([{ resource: 'users', action: 'read' }])
  h.getPermissionSummary.mockResolvedValue({ totalPermissions: 1, byResource: { users: 1 }, byAction: { read: 1 }, hasWildcard: false, hasAdmin: false })
  h.checkPermission.mockResolvedValue({ allowed: true, reason: 'granted' })
  h.getAllRoles.mockResolvedValue([{ id: 'admin', name: 'Administrator' }, { id: 'member', name: 'Member' }])
  h.getAllRolesWithCount.mockResolvedValue([{ id: 'admin', userCount: 2 }])
  h.getRoleById.mockResolvedValue(null)
  h.createRole.mockImplementation(async (r: unknown) => r)
  h.verifyAgentToken.mockResolvedValue(null)
  h.loginUser.mockResolvedValue({ success: true, user: { id: 'u1', email: 'a@b.com' }, token: 'tok-1234567890', expiresAt: new Date(Date.now() + 3600_000) })
  h.registerUser.mockResolvedValue({ success: true, user: { id: 'u9', email: 'n@x.com', name: 'N' }, token: 'tok-1234567890', refreshToken: 'ref-1234567890', expiresAt: Date.now() + 3600_000 })
})

// ---------- auth/login + register（真跑 withAuthSecurity 限流/校验） ----------
describe('T852 POST /api/auth/login', () => {
  const U = 'http://x/api/auth/login'
  it.each([
    ['缺 password', { email: 'a@b.com' }],
    ['缺 email', { password: 'x' }],
    ['邮箱格式非法', { email: 'bad', password: 'x' }],
  ])('400：%s', async (_l, body) => {
    const res = await loginPOST(req(U, post(body)))
    expect(res.status).toBe(400); expect(h.loginUser).not.toHaveBeenCalled()
  })
  it('401：凭据错误', async () => {
    h.loginUser.mockResolvedValue({ success: false, error: 'Invalid email or password' })
    const res = await loginPOST(req(U, post({ email: 'a@b.com', password: 'wrong' })))
    expect(res.status).toBe(401)
  })
  it('200 成功', async () => {
    const res = await loginPOST(req(U, post({ email: 'a@b.com', password: 's' })))
    expect(res.status).toBe(200); expect((await res.json()).data.token).toBe('tok-1234567890')
  })
  it('429：同 IP 第 11 次被限流 (10/min)', async () => {
    const ip = '9.85.9.9'; let status = 0
    for (let i = 0; i < 11; i++) status = (await loginPOST(req(U, post({ email: 'a@b.com', password: 's' }), undefined, ip))).status
    expect(status).toBe(429)
  })
})

describe('T852 POST /api/auth/register', () => {
  const U = 'http://x/api/auth/register'
  it.each([
    ['缺 name', { email: 'n@x.com', password: 'StrongPass1' }],
    ['非法邮箱', { email: 'bad', password: 'StrongPass1', name: 'N' }],
    ['弱密码', { email: 'n@x.com', password: 'weak', name: 'N' }],
  ])('400：%s', async (_l, body) => {
    const res = await registerPOST(req(U, post(body)))
    expect(res.status).toBe(400); expect(h.registerUser).not.toHaveBeenCalled()
  })
  it('201 成功（password 不回显由 service 桩保证，路由透传 user）', async () => {
    const res = await registerPOST(req(U, post({ email: 'n@x.com', password: 'StrongPass1', name: 'N' })))
    expect(res.status).toBe(201); expect((await res.json()).data.user.email).toBe('n@x.com')
  })
  it('409/400：邮箱已存在 → 非成功', async () => {
    h.registerUser.mockResolvedValue({ success: false, error: 'Email already exists' })
    const res = await registerPOST(req(U, post({ email: 'n@x.com', password: 'StrongPass1', name: 'N' })))
    expect([400, 409]).toContain(res.status)
  })
})

// ---------- auth/me（withUserAuth + withProtectedSecurity 真跑） ----------
// T853 已修复 GET 返回未调用函数的问题：直接以真实请求路径调用即可。
async function callMe(r: NextRequest) { return meGET(r) }
describe('T852 GET /api/auth/me', () => {
  const U = 'http://x/api/auth/me'
  it('401：无 Authorization 头', async () => {
    expect((await callMe(req(U))).status).toBe(401); expect(h.getUserById).not.toHaveBeenCalled()
  })
  it('401：短 token 格式', async () => {
    expect((await callMe(req(U, undefined, 'short'))).status).toBe(401)
  })
  it('401：authenticateToken 返回 null', async () => {
    authAs('u1', [Role.MEMBER])
    expect((await callMe(req(U, undefined, 'bogus-token-9999'))).status).toBe(401)
  })
  it('200 成功且剥离 password', async () => {
    authAs('u1', [Role.MEMBER])
    const res = await callMe(req(U, undefined, 'valid-u1-token'))
    expect(res.status).toBe(200)
    expect((await res.json()).data.user).not.toHaveProperty('password')
  })
  it('404：用户不存在', async () => {
    authAs('u1', [Role.MEMBER]); h.getUserById.mockResolvedValue(null)
    expect((await callMe(req(U, undefined, 'valid-u1-token'))).status).toBe(404)
  })
  it('404：用户 deleted', async () => {
    authAs('u1', [Role.MEMBER]); h.getUserById.mockResolvedValue({ id: 'x', status: 'deleted', password: 'h' })
    expect((await callMe(req(U, undefined, 'valid-u1-token'))).status).toBe(404)
  })
})

// ---------- auth/permissions & audit-logs（真 JWT + 路由内权限判定） ----------
describe('T852 GET /api/auth/permissions', () => {
  const U = 'http://x/api/auth/permissions'
  it('401：无头', async () => { expect((await permsGET(req(U))).status).toBe(401) })
  it('401：无效 JWT', async () => { expect((await permsGET(req(U, undefined, 'garbage'))).status).toBe(401) })
  it('200 成功（真 JWT）', async () => {
    const res = await permsGET(req(U, undefined, await jwt()))
    expect(res.status).toBe(200); const b = await res.json(); expect(b.summary.totalPermissions).toBe(1)
  })
  it('200 resource+action 查权限', async () => {
    const res = await permsGET(req(`${U}?resource=task&action=read`, undefined, await jwt()))
    expect(res.status).toBe(200); expect((await res.json()).allowed).toBe(true)
  })
  it('400：resource/action 越界枚举或 * 通配探针', async () => {
    for (const qs of ['?resource=users&action=read', '?resource=*&action=read', '?resource=task&action=*', '?resource=task&action=fly']) {
      const res = await permsGET(req(`${U}${qs}`, undefined, await jwt()))
      expect(res.status).toBe(400)
    }
  })
})

describe('T852 GET /api/auth/audit-logs', () => {
  const U = 'http://x/api/auth/audit-logs'
  it('401 无头 / 无效 JWT', async () => {
    expect((await auditGET(req(U))).status).toBe(401)
    expect((await auditGET(req(U, undefined, 'garbage'))).status).toBe(401)
  })
  it('403：member 无 audit 权限', async () => {
    const res = await auditGET(req(U, undefined, await jwt({ permissions: ['read:x'] })))
    expect(res.status).toBe(403); expect(h.queryAuditLogs).not.toHaveBeenCalled()
  })
  it('200：admin 角色成功 + 数值守卫回落', async () => {
    const res = await auditGET(req(`${U}?limit=abc&offset=-5`, undefined, await jwt({ role: 'admin', roles: ['admin'] })))
    expect(res.status).toBe(200)
    expect(h.queryAuditLogs).toHaveBeenCalledWith(expect.objectContaining({ limit: 100, offset: 0 }))
  })
  it('200：permissions 含 access:audit_log', async () => {
    const res = await auditGET(req(U, undefined, await jwt({ permissions: ['access:audit_log'] })))
    expect(res.status).toBe(200)
  })
})

// ---------- auth/verify ----------
describe('T852 GET /api/auth/verify', () => {
  const U = 'http://x/api/auth/verify'
  it('401：无 token', async () => { expect((await verifyGET(req(U))).status).toBe(401) })
  it('401：黑名单 token', async () => {
    h.isTokenBlacklisted.mockResolvedValue(true)
    expect((await verifyGET(req(U, undefined, 'any-token-123'))).status).toBe(401)
  })
  it('401：无效 JWT（未黑名单）', async () => {
    expect((await verifyGET(req(U, undefined, 'garbage'))).status).toBe(401)
  })
  it('200：user token 且 authenticateToken 通过', async () => {
    h.authenticateToken.mockResolvedValue({ user: { id: 'user-1' }, context: { userId: 'user-1' } })
    const res = await verifyGET(req(U, undefined, await jwt()))
    expect(res.status).toBe(200); expect((await res.json()).active).toBe(true)
  })
  it('401：JWT 通过但 authenticateToken 返回 null', async () => {
    h.authenticateToken.mockResolvedValue(null)
    expect((await verifyGET(req(U, undefined, await jwt()))).status).toBe(401)
  })
})

// ---------- admin（真 JWT + checkAdminAuth / 路由内 checkAuth + zod） ----------
describe('T852 admin/blacklist', () => {
  const U = 'http://x/api/admin/security/blacklist'
  it('401 无头 / 403 member / 200 admin (GET)', async () => {
    expect((await blGET(req(U))).status).toBe(401)
    expect((await blGET(req(U, undefined, await jwt()))).status).toBe(403)
    const res = await blGET(req(U, undefined, await jwt({ role: 'admin', roles: ['admin'] })))
    expect(res.status).toBe(200); expect((await res.json()).data.entries).toHaveLength(1)
  })
  it('400：POST 非法 type（zod）', async () => {
    const res = await blPOST(req(U, post({ type: 'nope', value: 'x' }), await jwt({ role: 'admin', roles: ['admin'] })))
    expect(res.status).toBe(400); expect(h.blCreate).not.toHaveBeenCalled()
  })
  it('400：POST 缺 value', async () => {
    const res = await blPOST(req(U, post({ type: 'ip' }), await jwt({ role: 'admin', roles: ['admin'] })))
    expect(res.status).toBe(400)
  })
  it('201：POST admin 成功 + auditLog', async () => {
    const res = await blPOST(req(U, post({ type: 'ip', value: '5.6.7.8' }), await jwt({ role: 'admin', roles: ['admin'] })))
    expect(res.status).toBe(201); expect(h.auditCreate).toHaveBeenCalled()
  })
  it('401/403：POST 未登录/member', async () => {
    expect((await blPOST(req(U, post({ type: 'ip', value: 'x' })))).status).toBe(401)
    expect((await blPOST(req(U, post({ type: 'ip', value: 'x' }), await jwt()))).status).toBe(403)
  })
})

describe('T852 admin/rate-limit/rules', () => {
  const U = 'http://x/api/admin/rate-limit/rules'
  it('401 无头 / 403 member / 200 admin (GET)', async () => {
    expect((await rulesGET(req(U))).status).toBe(401)
    expect((await rulesGET(req(U, undefined, await jwt()))).status).toBe(403)
    expect((await rulesGET(req(U, undefined, await jwt({ role: 'admin', roles: ['admin'] })))).status).toBe(200)
  })
  it('400：GET 非法 limit>100', async () => {
    const res = await rulesGET(req(`${U}?limit=999`, undefined, await jwt({ role: 'admin', roles: ['admin'] })))
    expect(res.status).toBe(400)
  })
  it('400：POST 缺字段 / 非法 algorithm', async () => {
    const admin = await jwt({ role: 'admin', roles: ['admin'] })
    expect((await rulesPOST(req(U, post({ name: 'x' }), admin))).status).toBe(400)
    expect((await rulesPOST(req(U, post({ name: 'x', pattern: '/a', algorithm: 'bad', windowMs: 1000, maxRequests: 1, keyType: 'ip' }), admin))).status).toBe(400)
    expect(h.rulesCreate).not.toHaveBeenCalled()
  })
  it('成功：POST 合法规则非 400', async () => {
    const res = await rulesPOST(req(U, post({ name: 'x', pattern: '/a', algorithm: 'sliding-window', windowMs: 60000, maxRequests: 10, keyType: 'ip' }), await jwt({ role: 'admin', roles: ['admin'] })))
    expect(res.status).not.toBe(400); expect([200, 201]).toContain(res.status)
  })
})

// ---------- rbac（withAdmin→withRole 真跑，权限上下文由桩注入） ----------
describe('T852 rbac/roles', () => {
  const U = 'http://x/api/rbac/roles'
  it('401：无头', async () => { expect((await rolesGET(req(U))).status).toBe(401) })
  it('403：member 非 admin', async () => {
    authAs('m1', [Role.MEMBER])
    expect((await rolesGET(req(U, undefined, 'valid-m1-token'))).status).toBe(403); expect(h.getAllRoles).not.toHaveBeenCalled()
  })
  it('200：admin 列角色', async () => {
    authAs('a1', [Role.ADMIN])
    const res = await rolesGET(req(U, undefined, 'valid-a1-token'))
    expect(res.status).toBe(200); expect((await res.json()).data.count).toBe(2)
  })
  it('400：POST admin 缺 id/name', async () => {
    authAs('a1', [Role.ADMIN])
    expect((await rolesPOST(req(U, post({ id: 'x' }), 'valid-a1-token'))).status).toBe(400)
  })
  it('400：POST 用系统角色 ID', async () => {
    authAs('a1', [Role.ADMIN])
    expect((await rolesPOST(req(U, post({ id: Role.ADMIN, name: 'X' }), 'valid-a1-token'))).status).toBe(400)
  })
  it('409：POST 已存在 ID', async () => {
    authAs('a1', [Role.ADMIN]); h.getRoleById.mockResolvedValue({ id: 'dup' })
    expect((await rolesPOST(req(U, post({ id: 'dup', name: 'X' }), 'valid-a1-token'))).status).toBe(409)
  })
  it('201：POST admin 建角色（非法权限被过滤）', async () => {
    authAs('a1', [Role.ADMIN])
    const res = await rolesPOST(req(U, post({ id: 'custom', name: 'C', permissions: ['bogus'] }), 'valid-a1-token'))
    expect(res.status).toBe(201); expect(h.createRole).toHaveBeenCalledWith(expect.objectContaining({ permissions: [] }))
  })
  it('403：POST member', async () => {
    authAs('m1', [Role.MEMBER])
    expect((await rolesPOST(req(U, post({ id: 'c', name: 'C' }), 'valid-m1-token'))).status).toBe(403)
  })
})
