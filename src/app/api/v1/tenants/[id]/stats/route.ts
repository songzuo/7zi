/**
 * GET /api/v1/tenants/[id]/stats
 * 获取租户统计信息
 *
 * R309-B：由 `src/app/api/v1/tenants/route.ts` 中的死导出 GET_TENANT_STATS
 * 迁移而来，并按 Next.js 15+/16 的动态路由语义改为 `await params`。
 */

import { NextRequest, NextResponse } from 'next/server'
import { tenantService } from '@/lib/tenant/service'
import { requirePermission } from '@/lib/tenant/middleware'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const permissionCheck = await requirePermission('tenant', 'read')(request)
    if (permissionCheck) return permissionCheck

    const { id } = await params

    const stats = await tenantService.getTenantStats(id)

    return NextResponse.json({
      success: true,
      data: stats,
    })
  } catch (error) {
    console.error('Error getting tenant stats:', error)
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}
