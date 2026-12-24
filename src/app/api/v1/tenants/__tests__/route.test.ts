/**
 * @fileoverview /api/v1/tenants (GET/POST) 列表路由固化 (T938)
 *
 * 审计结果（114 个 api route.ts，按「是否存在测试直接 import 该 route」判定）：
 * 仅 2 个无直测 —— 本文件覆盖 v1/tenants/route.ts；
 * users/settings/route.ts 是对 user/settings 的 re-export 别名，其实现已由
 * user/settings/__tests__/route.test.ts 覆盖，不重复补。
 *
 * R309-B：原「租户单条」导出（GET_TENANT / PUT_TENANT / DELETE_TENANT /
 * GET_TENANT_STATS / GET_TENANT_QUOTA）是挂在本列表路由文件上的死代码
 * （Next.js 不会调用非 HTTP 动词的额外导出），已迁移到真实动态路由
 * [id]/、[id]/stats/、[id]/quota/；对应用例已分别搬到
 *   src/app/api/v1/tenants/[id]/__tests__/route.test.ts
 *   src/app/api/v1/tenants/[id]/stats/__tests__/route.test.ts
 *   src/app/api/v1/tenants/[id]/quota/__tests__/route.test.ts
 *
 * 本文件只桩外部边界：tenantService / auditService / requirePermission /
 * requireIdentity，让端点层状态码/响应体分支被真实验证；拒绝路径断言下游未调用。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  listUserTenants: vi.fn(),
  createTenant: vi.fn(),
  auditLog: vi.fn(),
  requirePermissionResult: null as NextResponse | null,
  identity: null as unknown,
  permCalls: [] as [string, string][],
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: {
    listUserTenants: h.listUserTenants,
    createTenant: h.createTenant,
  },
}))
vi.mock('@/lib/security/audit', () => ({
  auditService: { log: h.auditLog },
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

import { GET, POST } from '../route'

const USER = { userId: 'user-001', tenantId: 't-1', source: 'token' as const }
const TENANT = { id: 't-1', name: 'Acme', slug: 'acme', plan: 'pro', status: 'active' }

function req(method = 'GET', body?: unknown) {
  return new NextRequest('http://localhost/api/v1/tenants', {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4', 'user-agent': 'vitest' },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.permCalls = []
  h.requirePermissionResult = null
  h.identity = { ...USER }
  h.listUserTenants.mockResolvedValue([TENANT])
  h.createTenant.mockResolvedValue(TENANT)
  h.auditLog.mockResolvedValue(undefined)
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

  it('500: createTenant 抛错兜底；非法 JSON 则为 400（R323-B）', async () => {
    h.createTenant.mockRejectedValue(new Error('boom-secret'))
    let res = await POST(req('POST', valid))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('boom-secret')

    // R323-B：非法 JSON 属于客户端输入错误 → 400（不再兜底成 500）
    h.createTenant.mockClear()
    res = await POST(req('POST', '{not-json'))
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR')
    expect(h.createTenant).not.toHaveBeenCalled()
  })
})
