/**
 * @fileoverview /api/v1/tenants/[id] (GET/PUT/DELETE) 固化 (R309-B)
 *
 * R309-B：从 v1/tenants/route.ts 的死导出（GET_TENANT / PUT_TENANT /
 * DELETE_TENANT）迁移到真实动态路由后，本文件固化新入口的契约。
 *
 * 关键点：Next.js 15+/16 的动态路由 `params` 是 Promise，handler 必须
 * `await params`；旧写法读到的 `params.id` 恒为 undefined。本文件用
 * Promise 化的 params 断言「id 被正确透传到 service」。
 *
 * 只桩外部边界：tenantService / auditService / requirePermission /
 * requireIdentity；拒绝路径断言下游未调用。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  getTenant: vi.fn(),
  updateTenant: vi.fn(),
  deleteTenant: vi.fn(),
  auditLogDataChange: vi.fn(),
  requirePermissionResult: null as NextResponse | null,
  identity: null as unknown,
  permCalls: [] as [string, string][],
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: {
    getTenant: h.getTenant,
    updateTenant: h.updateTenant,
    deleteTenant: h.deleteTenant,
  },
}))
vi.mock('@/lib/security/audit', () => ({
  auditService: { logDataChange: h.auditLogDataChange },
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

import { GET, PUT, DELETE } from '../route'

const USER = { userId: 'user-001', tenantId: 't-1', source: 'token' as const }
const TENANT = { id: 't-1', name: 'Acme', slug: 'acme', plan: 'pro', status: 'active' }

function req(method = 'GET', body?: unknown) {
  return new NextRequest('http://localhost/api/v1/tenants/t-1', {
    method,
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4', 'user-agent': 'vitest' },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  })
}

/** Next.js 15+/16 动态路由语义：params 是 Promise */
const ids = () => ({ params: Promise.resolve({ id: 't-1' }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.permCalls = []
  h.requirePermissionResult = null
  h.identity = { ...USER }
  h.getTenant.mockResolvedValue(TENANT)
  h.updateTenant.mockResolvedValue({ ...TENANT, name: 'Acme2' })
  h.deleteTenant.mockResolvedValue(undefined)
  h.auditLogDataChange.mockResolvedValue(undefined)
})

describe('GET /api/v1/tenants/[id]', () => {
  it('200: 命中并返回租户；id 来自 await params', async () => {
    const res = await GET(req(), ids())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: TENANT })
    expect(h.permCalls).toEqual([['tenant', 'read']])
    expect(h.getTenant).toHaveBeenCalledWith('t-1')
  })

  it('404: 未命中返回 TENANT_NOT_FOUND', async () => {
    h.getTenant.mockResolvedValue(null)
    const res = await GET(req(), ids())
    expect(res.status).toBe(404)
    expect((await res.json()).error.code).toBe('TENANT_NOT_FOUND')
  })

  it('403: 权限拦截时原样返回拦截响应，不查库', async () => {
    h.requirePermissionResult = NextResponse.json({ success: false }, { status: 403 })
    const res = await GET(req(), ids())
    expect(res.status).toBe(403)
    expect(h.getTenant).not.toHaveBeenCalled()
  })
})

describe('PUT /api/v1/tenants/[id]', () => {
  it('200: 更新并写 logDataChange(update)', async () => {
    const res = await PUT(req('PUT', { name: 'Acme2' }), ids())
    expect(res.status).toBe(200)
    expect(h.permCalls).toEqual([['tenant', 'write']])
    expect(h.updateTenant).toHaveBeenCalledWith('t-1', { name: 'Acme2' })
    expect(h.auditLogDataChange).toHaveBeenCalledWith(
      't-1', 'user-001', 'tenant', 't-1', 'update', TENANT,
      expect.objectContaining({ name: 'Acme2' }), '1.2.3.4'
    )
  })

  it('401: 无身份时透传且不更新', async () => {
    h.identity = NextResponse.json({ success: false }, { status: 401 })
    const res = await PUT(req('PUT', { name: 'x' }), ids())
    expect(res.status).toBe(401)
    expect(h.updateTenant).not.toHaveBeenCalled()
  })

  it('500: updateTenant 抛错兜底且不回显异常', async () => {
    h.updateTenant.mockRejectedValue(new Error('nope-secret'))
    const res = await PUT(req('PUT', { name: 'x' }), ids())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('nope-secret')
  })
})

describe('DELETE /api/v1/tenants/[id]', () => {
  it('200: 删除并写 logDataChange(delete)', async () => {
    const res = await DELETE(req('DELETE'), ids())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { id: 't-1', deleted: true } })
    expect(h.permCalls).toEqual([['tenant', 'delete']])
    expect(h.deleteTenant).toHaveBeenCalledWith('t-1')
    expect(h.auditLogDataChange).toHaveBeenCalledWith(
      't-1', 'user-001', 'tenant', 't-1', 'delete', TENANT, undefined, '1.2.3.4'
    )
  })

  it('401: 无身份时透传且不删除', async () => {
    h.identity = NextResponse.json({ success: false }, { status: 401 })
    const res = await DELETE(req('DELETE'), ids())
    expect(res.status).toBe(401)
    expect(h.deleteTenant).not.toHaveBeenCalled()
  })

  it('500: deleteTenant 抛错兜底且不回显异常', async () => {
    h.deleteTenant.mockRejectedValue(new Error('del-secret'))
    const res = await DELETE(req('DELETE'), ids())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('del-secret')
  })
})
