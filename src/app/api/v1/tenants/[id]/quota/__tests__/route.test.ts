/**
 * @fileoverview /api/v1/tenants/[id]/quota 固化 (R309-B)
 *
 * 由 v1/tenants/route.ts 的死导出 GET_TENANT_QUOTA 迁移到真实动态路由后，
 * 本文件固化新入口的契约（params 为 Promise，必须 await）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  getTenantQuota: vi.fn(),
  requirePermissionResult: null as NextResponse | null,
  permCalls: [] as [string, string][],
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: { getTenantQuota: h.getTenantQuota },
}))
vi.mock('@/lib/tenant/middleware', () => ({
  requirePermission: (resource: string, action: string) => {
    h.permCalls.push([resource, action])
    return async () => h.requirePermissionResult ?? undefined
  },
}))

import { GET } from '../route'

function req() {
  return new NextRequest('http://localhost/api/v1/tenants/t-1/quota', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })
}

const ids = () => ({ params: Promise.resolve({ id: 't-1' }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.permCalls = []
  h.requirePermissionResult = null
  h.getTenantQuota.mockResolvedValue({ maxUsers: 10 })
})

describe('GET /api/v1/tenants/[id]/quota', () => {
  it('200: 透传配额；id 来自 await params', async () => {
    const res = await GET(req(), ids())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { maxUsers: 10 } })
    expect(h.permCalls).toEqual([['tenant', 'read']])
    expect(h.getTenantQuota).toHaveBeenCalledWith('t-1')
  })

  it('403: 权限拦截时原样返回拦截响应，不查库', async () => {
    h.requirePermissionResult = NextResponse.json({ success: false }, { status: 403 })
    const res = await GET(req(), ids())
    expect(res.status).toBe(403)
    expect(h.getTenantQuota).not.toHaveBeenCalled()
  })

  it('500: 抛错兜底且不回显异常', async () => {
    h.getTenantQuota.mockRejectedValue(new Error('quota-secret'))
    const res = await GET(req(), ids())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('quota-secret')
  })
})
