/**
 * T901: src/lib/tenant/middleware.ts 直测（R170-C）
 * 只锁现状；mock tenantService / identity / logger / audit（动态 import）。NextRequest/NextResponse 真实。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const M = vi.hoisted(() => ({
  getTenant: vi.fn(), getTenantContext: vi.fn(), getTenantQuota: vi.fn(),
  resolveIdentity: vi.fn(),
  loggerError: vi.fn(), loggerWarn: vi.fn(),
  auditLog: vi.fn(),
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: { getTenant: M.getTenant, getTenantContext: M.getTenantContext, getTenantQuota: M.getTenantQuota },
}))
vi.mock('@/lib/tenant/identity', () => ({ resolveIdentity: M.resolveIdentity }))
vi.mock('@/lib/logger', () => ({ logger: { error: M.loggerError, warn: M.loggerWarn, info: vi.fn() } }))
vi.mock('@/lib/security/audit', () => ({ auditService: { log: M.auditLog } }))

import { tenantMiddleware, requirePermission, requireRole, checkQuota, auditMiddleware, TenantRequest } from '../middleware'

type NextRequestInit = ConstructorParameters<typeof NextRequest>[1]
function req(url: string, init: NextRequestInit = {}): TenantRequest {
  return new NextRequest(url, init) as TenantRequest
}
function withCtx(url: string, ctx: TenantRequest['tenantContext'], init: NextRequestInit = {}): TenantRequest {
  const r = req(url, init); r.tenantContext = ctx; return r
}
/** 中间件成功路径返回 NextResponse.next()、失败路径返回 NextResponse.json(...)，均非 void；此处窄化断言以便取 .status/.headers。 */
function mustRes(res: NextResponse | void): NextResponse {
  if (!res) throw new Error('expected middleware to return a NextResponse')
  return res
}
interface ApiErrorBody { error: { code?: string; message?: string; details?: unknown } }
async function body(res: Response) { return res.json() as Promise<ApiErrorBody> }
const baseCtx = { tenantId: 't1', tenantSlug: 'acme', userId: '', userRole: '' }
const activeTenant = { id: 't1', slug: 'acme', status: 'active' }

beforeEach(() => { vi.clearAllMocks(); M.auditLog.mockResolvedValue(undefined) })

describe('T901 tenantMiddleware 提取优先级', () => {
  it('无 tenant 标识（www 子域 + 非 v1 路径）→400 TENANT_REQUIRED', async () => {
    const r = req('http://www.example.com/foo')
    const res = mustRes(await tenantMiddleware(r))
    expect(res.status).toBe(400); expect((await body(res)).error?.code).toBe('TENANT_REQUIRED')
    expect(M.getTenant).not.toHaveBeenCalled()
  })
  it('x-tenant-id 头优先于路径', async () => {
    M.getTenant.mockResolvedValue(activeTenant)
    const r = req('http://www.example.com/v1/path-tenant', { headers: { 'x-tenant-id': 'header-t' } })
    const res = mustRes(await tenantMiddleware(r))
    expect(M.getTenant).toHaveBeenCalledWith('header-t'); expect(res.headers.get('x-tenant-id')).toBe('t1')
  })
  it('/v1/{tenant} 路径提取（非 api/auth/health）', async () => {
    M.getTenant.mockResolvedValue(activeTenant)
    await tenantMiddleware(req('http://www.example.com/v1/mytenant/x'))
    expect(M.getTenant).toHaveBeenCalledWith('mytenant')
  })
  it('/v1/api、/v1/auth、/v1/health 被排除 → 继续走子域/400（www→400）', async () => {
    for (const seg of ['api', 'auth', 'health']) {
      M.getTenant.mockClear()
      const res = mustRes(await tenantMiddleware(req(`http://www.example.com/v1/${seg}`)))
      expect(res.status).toBe(400); expect(M.getTenant).not.toHaveBeenCalled()
    }
  })
  it('子域提取：acme.example.com → acme', async () => {
    M.getTenant.mockResolvedValue(activeTenant)
    await tenantMiddleware(req('http://acme.example.com/foo', { headers: { host: 'acme.example.com' } }))
    expect(M.getTenant).toHaveBeenCalledWith('acme')
  })
  it('怪癖：无 host 头且 localhost 子域=localhost 会被当 tenantId（源码不对 localhost 豁免）', async () => {
    M.getTenant.mockResolvedValue(activeTenant)
    await tenantMiddleware(req('http://localhost/foo', { headers: { host: 'localhost' } }))
    expect(M.getTenant).toHaveBeenCalledWith('localhost')
  })
  it('怪癖：api 子域被豁免→400', async () => {
    const res = mustRes(await tenantMiddleware(req('http://api.example.com/foo')))
    expect(res.status).toBe(400)
  })
})

describe('T901 tenantMiddleware 结果分支', () => {
  it('active：写入 tenantContext(userId/userRole 空串) 且响应头 x-tenant-id', async () => {
    M.getTenant.mockResolvedValue(activeTenant)
    const r = req('http://www.example.com/foo', { headers: { 'x-tenant-id': 't1' } })
    const res = mustRes(await tenantMiddleware(r))
    expect(r.tenantContext).toEqual({ tenantId: 't1', tenantSlug: 'acme', userId: '', userRole: '' })
    expect(res.headers.get('x-tenant-id')).toBe('t1'); expect(res.status).toBe(200)
  })
  it('tenant 不存在 →404 TENANT_NOT_FOUND', async () => {
    M.getTenant.mockResolvedValue(null)
    const res = mustRes(await tenantMiddleware(req('http://www.example.com/foo', { headers: { 'x-tenant-id': 'ghost' } })))
    expect(res.status).toBe(404); expect((await body(res)).error?.code).toBe('TENANT_NOT_FOUND')
  })
  it.each(['inactive', 'suspended', 'pending', 'deleted'])('status=%s 非 active →403 TENANT_INACTIVE', async (status) => {
    M.getTenant.mockResolvedValue({ ...activeTenant, status })
    const res = mustRes(await tenantMiddleware(req('http://www.example.com/foo', { headers: { 'x-tenant-id': 't1' } })))
    expect(res.status).toBe(403); expect((await body(res)).error?.code).toBe('TENANT_INACTIVE')
  })
  it('getTenant 抛错 →500 INTERNAL_ERROR 且 logger.error 被调', async () => {
    M.getTenant.mockRejectedValue(new Error('db-down'))
    const res = mustRes(await tenantMiddleware(req('http://www.example.com/foo', { headers: { 'x-tenant-id': 't1' } })))
    expect(res.status).toBe(500); expect((await body(res)).error?.code).toBe('INTERNAL_ERROR'); expect(M.loggerError).toHaveBeenCalled()
  })
})

describe('T901 requirePermission', () => {
  const mw = () => requirePermission('tenant', 'read')
  it('无 tenantContext →400 TENANT_REQUIRED（不调 identity）', async () => {
    const res = mustRes(await mw()(req('http://x/')))
    expect(res.status).toBe(400); expect(M.resolveIdentity).not.toHaveBeenCalled()
  })
  it('identity 为 null →401 UNAUTHORIZED', async () => {
    M.resolveIdentity.mockResolvedValue(null)
    const res = mustRes(await mw()(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(401); expect((await body(res)).error?.code).toBe('UNAUTHORIZED')
  })
  it('成员上下文不存在 →403 ACCESS_DENIED', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' }); M.getTenantContext.mockResolvedValue(null)
    const res = mustRes(await mw()(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403); expect((await body(res)).error?.code).toBe('ACCESS_DENIED')
  })
  it('精确权限命中 →Next 且回填 userId/userRole', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' })
    M.getTenantContext.mockResolvedValue({ userRole: 'admin', permissions: ['perm_tenant_read'] })
    const r = withCtx('http://x/', { ...baseCtx })
    const res = mustRes(await mw()(r))
    expect(res.status).toBe(200); expect(r.tenantContext?.userId).toBe('u1'); expect(r.tenantContext?.userRole).toBe('admin')
  })
  it('无权限 →403 FORBIDDEN 且 logger.warn', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' })
    M.getTenantContext.mockResolvedValue({ userRole: 'member', permissions: ['perm_other_read'] })
    const res = mustRes(await mw()(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403); expect((await body(res)).error?.code).toBe('FORBIDDEN'); expect(M.loggerWarn).toHaveBeenCalled()
  })
  it.each(['create', 'update', 'write', 'edit'])('写动作 %s 可由 perm_tenant_write 兜底', async (action) => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' })
    M.getTenantContext.mockResolvedValue({ userRole: 'member', permissions: ['perm_tenant_write'] })
    const res = mustRes(await requirePermission('tenant', action)(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(200)
  })
  it.each(['delete', 'read', 'admin'])('非写动作 %s 不得由 perm_tenant_write 兜底（delete 防删租户）', async (action) => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' })
    M.getTenantContext.mockResolvedValue({ userRole: 'member', permissions: ['perm_tenant_write'] })
    const res = mustRes(await requirePermission('tenant', action)(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403)
  })
  it('getTenantContext 抛错 →500 且 logger.error', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' }); M.getTenantContext.mockRejectedValue(new Error('db'))
    const res = mustRes(await mw()(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(500); expect(M.loggerError).toHaveBeenCalled()
  })
  it('怪癖：resolveIdentity 抛错不在 try 内→直接向上抛（无 500 兜底）', async () => {
    M.resolveIdentity.mockRejectedValue(new Error('identity-boom'))
    await expect(mw()(withCtx('http://x/', { ...baseCtx }))).rejects.toThrow('identity-boom')
  })
})

describe('T901 requireRole', () => {
  it('无 ctx→400 / identity null→401 / 无成员→403 ACCESS_DENIED', async () => {
    expect(((await requireRole('admin')(req('http://x/')))?.status)).toBe(400)
    M.resolveIdentity.mockResolvedValue(null)
    expect(((await requireRole('admin')(withCtx('http://x/', { ...baseCtx })))?.status)).toBe(401)
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' }); M.getTenantContext.mockResolvedValue(null)
    const res = mustRes(await requireRole('admin')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403); expect((await body(res)).error?.code).toBe('ACCESS_DENIED')
  })
  it('角色不在允许列表 →403 FORBIDDEN Insufficient role', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' })
    M.getTenantContext.mockResolvedValue({ userRole: 'member', permissions: [] })
    const res = mustRes(await requireRole('admin', 'owner')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403); expect((await body(res)).error?.message).toBe('Insufficient role')
  })
  it('角色命中 →Next 且回填', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' })
    M.getTenantContext.mockResolvedValue({ userRole: 'admin', permissions: [] })
    const r = withCtx('http://x/', { ...baseCtx }); const res = mustRes(await requireRole('admin')(r))
    expect(res.status).toBe(200); expect(r.tenantContext?.userRole).toBe('admin')
  })
  it('allowedRoles 为空数组 →必 403（怪癖锁定）', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' })
    M.getTenantContext.mockResolvedValue({ userRole: 'owner', permissions: [] })
    const res = mustRes(await requireRole()(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403)
  })
  it('getTenantContext 抛错 →500', async () => {
    M.resolveIdentity.mockResolvedValue({ userId: 'u1' }); M.getTenantContext.mockRejectedValue(new Error('db'))
    const res = mustRes(await requireRole('admin')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(500); expect(M.loggerError).toHaveBeenCalled()
  })
})

describe('T901 checkQuota', () => {
  function quota(over: Record<string, unknown> = {}) {
    return { maxUsers: 5, maxAgents: 10, maxWorkflows: 3, maxStorageGB: 100, current: { users: 1, agents: 1, workflows: 1, storageGB: 1 }, ...over }
  }
  it('无 ctx→400', async () => {
    const res = mustRes(await checkQuota('users')(req('http://x/')))
    expect(res.status).toBe(400); expect(M.getTenantQuota).not.toHaveBeenCalled()
  })
  it('未超限 users →Next', async () => {
    M.getTenantQuota.mockResolvedValue(quota())
    const res = mustRes(await checkQuota('users')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(200)
  })
  it('达到上限即拒：current>=max（== 时 403，怪癖：无预留位）', async () => {
    M.getTenantQuota.mockResolvedValue(quota({ current: { users: 5, agents: 1, workflows: 1, storageGB: 1 } }))
    const res = mustRes(await checkQuota('users')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403); const b = await body(res)
    expect(b.error?.code).toBe('QUOTA_EXCEEDED'); expect(b.error?.details).toEqual({ current: 5, max: 5 })
  })
  it('storage 映射 storageGB/maxStorageGB 且消息用原 resource 名', async () => {
    M.getTenantQuota.mockResolvedValue(quota({ current: { users: 1, agents: 1, workflows: 1, storageGB: 200 } }))
    const res = mustRes(await checkQuota('storage')(withCtx('http://x/', { ...baseCtx })))
    const b = await body(res); expect(res.status).toBe(403); expect(b.error?.message).toBe('storage quota exceeded'); expect(b.error?.details).toEqual({ current: 200, max: 100 })
  })
  it.each(['agents', 'workflows'])('%s 超限→403', async (resName) => {
    const cur: Record<string, number> = { users: 0, agents: 0, workflows: 99, storageGB: 0 }; if (resName === 'agents') cur.agents = 10
    M.getTenantQuota.mockResolvedValue(quota({ current: cur }))
    const res = mustRes(await checkQuota(resName as 'agents' | 'workflows')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(403)
  })
  it('怪癖：max 非 number（undefined）时比较失效→放行 Next', async () => {
    const q = quota() as { current: { users: number }; maxUsers?: number }; delete q.maxUsers; q.current.users = 9999
    M.getTenantQuota.mockResolvedValue(q)
    const res = mustRes(await checkQuota('users')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(200)
  })
  it('getTenantQuota 抛错 →500（不查 identity）', async () => {
    M.getTenantQuota.mockRejectedValue(new Error('db'))
    const res = mustRes(await checkQuota('agents')(withCtx('http://x/', { ...baseCtx })))
    expect(res.status).toBe(500); expect(M.resolveIdentity).not.toHaveBeenCalled(); expect(M.loggerError).toHaveBeenCalled()
  })
})

describe('T901 auditMiddleware', () => {
  function resp(status = 201): NextResponse { return new NextResponse(null, { status }) }
  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s 记录审计（action=api_<lower>）', async (method) => {
    const r = withCtx('http://x/v1/foo', { ...baseCtx, userId: 'u9' }, { method, headers: { 'x-forwarded-for': '1.2.3.4', 'user-agent': 'ua' } })
    await auditMiddleware(r, resp(201))
    expect(M.auditLog).toHaveBeenCalledTimes(1)
    const arg = M.auditLog.mock.calls[0][0]
    expect(arg).toMatchObject({ tenantId: 't1', userId: 'u9', action: `api_${method.toLowerCase()}`, resourceType: 'api', resourceId: '/v1/foo', ipAddress: '1.2.3.4', userAgent: 'ua' })
    expect(arg.metadata).toEqual({ method, path: '/v1/foo', status: 201 })
  })
  it.each(['GET', 'HEAD', 'OPTIONS'])('只读方法 %s 不写审计', async (method) => {
    const r = withCtx('http://x/v1/foo', { ...baseCtx }, { method })
    await auditMiddleware(r, resp(200)); expect(M.auditLog).not.toHaveBeenCalled()
  })
  it('无 tenantContext 时任何方法都直接返回', async () => {
    await auditMiddleware(req('http://x/v1/foo', { method: 'POST' }), resp())
    expect(M.auditLog).not.toHaveBeenCalled()
  })
  it('ip 回退：无 x-forwarded-for 用 x-real-ip，都无则 undefined', async () => {
    const r = withCtx('http://x/v1/foo', { ...baseCtx }, { method: 'POST', headers: { 'x-real-ip': '5.6.7.8' } })
    await auditMiddleware(r, resp(200))
    expect(M.auditLog.mock.calls[0][0].ipAddress).toBe('5.6.7.8')
    M.auditLog.mockClear()
    const r2 = withCtx('http://x/v1/foo', { ...baseCtx }, { method: 'POST' })
    await auditMiddleware(r2, resp(200))
    expect(M.auditLog.mock.calls[0][0].ipAddress).toBeUndefined()
  })
  it('怪癖：auditService.log 抛错→向上抛（源码无 try/catch）', async () => {
    M.auditLog.mockRejectedValue(new Error('audit-down'))
    const r = withCtx('http://x/v1/foo', { ...baseCtx }, { method: 'DELETE' })
    await expect(auditMiddleware(r, resp())).rejects.toThrow('audit-down')
  })
  it('fake timers 下 POST 审计立即完成（不依赖 sleep）', async () => {
    vi.useFakeTimers()
    try {
      const r = withCtx('http://x/v1/foo', { ...baseCtx }, { method: 'POST' })
      await auditMiddleware(r, resp(200)); expect(M.auditLog).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers() }
  })
})
