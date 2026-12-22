/**
 * @fileoverview /api/v1/tenants/[id]/stats 固化 (R309-B)
 *
 * 由 v1/tenants/route.ts 的死导出 GET_TENANT_STATS 迁移到真实动态路由后，
 * 本文件固化新入口的契约（params 为 Promise，必须 await）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  getTenantStats: vi.fn(),
  requirePermissionResult: null as NextResponse | null,
  permCalls: [] as [string, string][],
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: { getTenantStats: h.getTenantStats },
}))
vi.mock('@/lib/tenant/middleware', () => ({
  requirePermission: (resource: string, action: string) => {
    h.permCalls.push([resource, action])
    return async () => h.requirePermissionResult ?? undefined
  },
}))

import { GET } from '../route'

function req() {
  return new NextRequest('http://localhost/api/v1/tenants/t-1/stats', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  })
}

const ids = () => ({ params: Promise.resolve({ id: 't-1' }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.permCalls = []
  h.requirePermissionResult = null
  h.getTenantStats.mockResolvedValue({ memberCount: 3 })
})

describe('GET /api/v1/tenants/[id]/stats', () => {
  it('200: 透传统计；id 来自 await params', async () => {
    const res = await GET(req(), ids())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { memberCount: 3 } })
    expect(h.permCalls).toEqual([['tenant', 'read']])
    expect(h.getTenantStats).toHaveBeenCalledWith('t-1')
  })

  it('403: 权限拦截时原样返回拦截响应，不查库', async () => {
    h.requirePermissionResult = NextResponse.json({ success: false }, { status: 403 })
    const res = await GET(req(), ids())
    expect(res.status).toBe(403)
    expect(h.getTenantStats).not.toHaveBeenCalled()
  })

  it('500: 抛错兜底且不回显异常', async () => {
    h.getTenantStats.mockRejectedValue(new Error('stats-secret'))
    const res = await GET(req(), ids())
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('stats-secret')
  })
})
