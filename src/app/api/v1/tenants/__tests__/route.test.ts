/**
 * @fileoverview /api/v1/tenants (GET/POST) + *_TENANT 导出分支固化 (T938)
 *
 * 审计结果（114 个 api route.ts，按「是否存在测试直接 import 该 route」判定）：
 * 仅 2 个无直测 —— 本文件覆盖 v1/tenants/route.ts；
 * users/settings/route.ts 是对 user/settings 的 re-export 别名，其实现已由
 * user/settings/__tests__/route.test.ts 覆盖，不重复补。
 *
 * 本文件只桩外部边界：tenantService / auditService / requirePermission /
 * requireIdentity，让端点层状态码/响应体分支被真实验证；拒绝路径断言下游未调用。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  listUserTenants: vi.fn(),
  createTenant: vi.fn(),
  getTenant: vi.fn(),
  updateTenant: vi.fn(),
  deleteTenant: vi.fn(),
  getTenantStats: vi.fn(),
  getTenantQuota: vi.fn(),
  auditLog: vi.fn(),
  auditLogDataChange: vi.fn(),
  requirePermissionResult: null as NextResponse | null,
  identity: null as unknown,
  permCalls: [] as [string, string][],
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: {
    listUserTenants: h.listUserTenants,
    createTenant: h.createTenant,
    getTenant: h.getTenant,
    updateTenant: h.updateTenant,
    deleteTenant: h.deleteTenant,
    getTenantStats: h.getTenantStats,
    getTenantQuota: h.getTenantQuota,
  },
}))
vi.mock('@/lib/security/audit', () => ({
  auditService: { log: h.auditLog, logDataChange: h.auditLogDataChange },
}))
vi.mock('@/lib/tenant/middleware', () => ({
  requirePermission: (resource: string, action: string) => {
    h.permCalls.push([resource, action])
    return async () => h.requirePermissionResult ?? undefined
  },
}))
vi.mock('@/lib/tenant/identity', () => ({
  requireIdentity: async () => h.identity,
}))

import { GET, POST, GET_TENANT, PUT_TENANT, DELETE_TENANT, GET_TENANT_STATS, GET_TENANT_QUOTA } from '../route'

const USER = { userId: 'user-001', tenantId: 't-1', source: 'token' as const }
const TENANT = { id: 't-1', name: 'Acme', slug: 'acme', plan: 'pro', status: 'active' }

function req(method = 'GET', body?: unknown) {
  return new NextRequest('http://localhost/api/v1/tenants', {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4', 'user-agent': 'vitest' },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
}
const ids = () => ({ params: { id: 't-1' } })

beforeEach(() => {
  vi.clearAllMocks()
  h.permCalls = []
  h.requirePermissionResult = null
  h.identity = { ...USER }
  h.listUserTenants.mockResolvedValue([TENANT])
  h.createTenant.mockResolvedValue(TENANT)
  h.getTenant.mockResolvedValue(TENANT)
  h.updateTenant.mockResolvedValue({ ...TENANT, name: 'Acme2' })
  h.deleteTenant.mockResolvedValue(undefined)
  h.getTenantStats.mockResolvedValue({ memberCount: 3 })
  h.getTenantQuota.mockResolvedValue({ maxUsers: 10 })
  h.auditLog.mockResolvedValue(undefined)
  h.auditLogDataChange.mockResolvedValue(undefined)
})

describe('GET /api/v1/tenants', () => {
  it('200: 权限通过+有身份时返回当前用户租户列表', async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: [TENANT] })
    expect(h.permCalls).toEqual([['tenant', 'read']])
    expect(h.listUserTenants).toHaveBeenCalledWith('user-001')
  })

  it('权限拦截时原样返回拦截响应，不查租户', async () => {
    h.requirePermissionResult = NextResponse.json({ success: false }, { status: 403 })
    const res = await GET(req())
    expect(res.status).toBe(403)
    expect(h.listUserTenants).not.toHaveBeenCalled()
  })

  it('401: requireIdentity 返回 NextResponse 时透传', async () => {
    h.identity = NextResponse.json({ success: false, error: { code: 'UNAUTHORIZED' } }, { status: 401 })
    const res = await GET(req())
    expect(res.status).toBe(401)
    expect(h.listUserTenants).not.toHaveBeenCalled()
  })

  it('500: listUserTenants 抛错兜底且不回显异常', async () => {
    h.listUserTenants.mockRejectedValue(new Error('secret-db-detail'))
    const res = await GET(req())
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } })
    expect(JSON.stringify(body)).not.toContain('secret-db-detail')
  })
})

describe('POST /api/v1/tenants', () => {
  const valid = { name: 'Acme', slug: 'acme', plan: 'pro', isolationMode: 'shared' }

  it('201: 创建成功后写 tenant_created 审计', async () => {
    const res = await POST(req('POST', valid))
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ success: true, data: TENANT })
    expect(h.createTenant).toHaveBeenCalledWith('user-001', expect.objectContaining({ name: 'Acme', slug: 'acme', plan: 'pro' }))
    expect(h.auditLog).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 't-1', userId: 'user-001', action: 'tenant_created', resourceId: 't-1', ipAddress: '1.2.3.4',
    }))
  })

  it('400 VALIDATION_ERROR: 缺 name 时不创建、不审计', async () => {
    const res = await POST(req('POST', { slug: 'acme' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Tenant name is required' } })
    expect(h.createTenant).not.toHaveBeenCalled()
    expect(h.auditLog).not.toHaveBeenCalled()
  })

  it('401: 无身份时透传 401，不创建', async () => {
    h.identity = NextResponse.json({ success: false }, { status: 401 })
    const res = await POST(req('POST', valid))
    expect(res.status).toBe(401)
    expect(h.createTenant).not.toHaveBeenCalled()
  })

  it('500: createTenant 抛错兜底；非法 JSON 亦兜底', async () => {
    h.createTenant.mockRejectedValue(new Error('boom-secret'))
    let res = await POST(req('POST', valid))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom-secret')

    res = await POST(req('POST', '{not-json'))
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
  })
})

describe('GET_TENANT / PUT_TENANT / DELETE_TENANT / STATS / QUOTA', () => {
  it('GET_TENANT: 200 命中 / 404 未命中 / 权限拦截不查库', async () => {
    expect((await GET_TENANT(req(), ids())).status).toBe(200)
    h.getTenant.mockResolvedValue(null)
    const res = await GET_TENANT(req(), ids())
    expect(res.status).toBe(404)
    expect((await res.json()).error.code).toBe('TENANT_NOT_FOUND')

    h.getTenant.mockClear()
    h.requirePermissionResult = NextResponse.json({ success: false }, { status: 403 })
    expect((await GET_TENANT(req(), ids())).status).toBe(403)
    expect(h.getTenant).not.toHaveBeenCalled()
  })

  it('PUT_TENANT: 更新并写 logDataChange(update)；无身份时透传且不更新', async () => {
    const res = await PUT_TENANT(req('PUT', { name: 'Acme2' }), ids())
    expect(res.status).toBe(200)
    expect(h.updateTenant).toHaveBeenCalledWith('t-1', { name: 'Acme2' })
    expect(h.auditLogDataChange).toHaveBeenCalledWith('t-1', 'user-001', 'tenant', 't-1', 'update', TENANT, expect.objectContaining({ name: 'Acme2' }), '1.2.3.4')

    h.identity = NextResponse.json({ success: false }, { status: 401 })
    h.updateTenant.mockClear()
    expect((await PUT_TENANT(req('PUT', { name: 'x' }), ids())).status).toBe(401)
    expect(h.updateTenant).not.toHaveBeenCalled()
  })

  it('PUT_TENANT: getTenant/updateTenant 抛错 → 500', async () => {
    h.updateTenant.mockRejectedValue(new Error('nope-secret'))
    const res = await PUT_TENANT(req('PUT', { name: 'x' }), ids())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('nope-secret')
  })

  it('DELETE_TENANT: 删除并写 logDataChange(delete)；500 兜底', async () => {
    const res = await DELETE_TENANT(req('DELETE'), ids())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { id: 't-1', deleted: true } })
    expect(h.deleteTenant).toHaveBeenCalledWith('t-1')
    expect(h.auditLogDataChange).toHaveBeenCalledWith('t-1', 'user-001', 'tenant', 't-1', 'delete', TENANT, undefined, '1.2.3.4')

    h.deleteTenant.mockRejectedValue(new Error('del-secret'))
    const r2 = await DELETE_TENANT(req('DELETE'), ids())
    expect(r2.status).toBe(500)
    expect(JSON.stringify(await r2.json())).not.toContain('del-secret')
  })

  it('GET_TENANT_STATS / QUOTA: 200 透传；抛错 → 500', async () => {
    expect(await (await GET_TENANT_STATS(req(), ids())).json()).toEqual({ success: true, data: { memberCount: 3 } })
    expect(await (await GET_TENANT_QUOTA(req(), ids())).json()).toEqual({ success: true, data: { maxUsers: 10 } })
    h.getTenantStats.mockRejectedValue(new Error('stats-secret'))
    const res = await GET_TENANT_STATS(req(), ids())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('stats-secret')
  })
})
