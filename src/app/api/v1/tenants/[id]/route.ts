/**
 * Tenant by ID API Routes
 * 租户单条资源路由
 *
 * R309-B：由 `src/app/api/v1/tenants/route.ts` 中的死导出
 * （GET_TENANT / PUT_TENANT / DELETE_TENANT）迁移而来。
 *
 * 迁移原因：
 * 1. 旧 handler 挂在 `/api/v1/tenants/route.ts` 上，而 Next.js 只把该文件当作
 *    `/api/v1/tenants` 的列表路由，`GET_TENANT` / `PUT_TENANT` / `DELETE_TENANT`
 *    这些非 HTTP 动词导出永远不会被调用 → 死代码。
 * 2. 旧 handler 使用同步 `{ params: { id: string } }` 语义；Next.js 15+ / 16 的
 *    动态路由 `params` 是 Promise，必须 `await params`，否则 `params.id` 恒为
 *    undefined。
 *
 * 现在这三个 handler 有真实路由入口：
 *   GET    /api/v1/tenants/[id]
 *   PUT    /api/v1/tenants/[id]
 *   DELETE /api/v1/tenants/[id]
 * 子资源 stats / quota 见 ../stats/route.ts 与 ../quota/route.ts。
 */

import { NextRequest, NextResponse } from 'next/server'
import { tenantService } from '@/lib/tenant/service'
import { auditService } from '@/lib/security/audit'
import { requirePermission } from '@/lib/tenant/middleware'
import { requireIdentity } from '@/lib/tenant/identity'
import type { UpdateTenantRequest } from '@/lib/tenant/types'

type TenantIdParams = Promise<{ id: string }>

/**
 * GET /api/v1/tenants/[id]
 * 获取租户信息
 */
export async function GET(
  request: NextRequest,
  { params }: { params: TenantIdParams }
) {
  try {
    const permissionCheck = await requirePermission('tenant', 'read')(request)
    if (permissionCheck) return permissionCheck

    const { id } = await params

    const tenant = await tenantService.getTenant(id)

    if (!tenant) {
      return NextResponse.json(
        { success: false, error: { code: 'TENANT_NOT_FOUND', message: 'Tenant not found' } },
        { status: 404 }
      )
    }

    return NextResponse.json({
      success: true,
      data: tenant,
    })
  } catch (error) {
    console.error('Error getting tenant:', error)
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * PUT /api/v1/tenants/[id]
 * 更新租户信息
 */
export async function PUT(
  request: NextRequest,
  { params }: { params: TenantIdParams }
) {
  try {
    const permissionCheck = await requirePermission('tenant', 'write')(request)
    if (permissionCheck) return permissionCheck

    const identity = await requireIdentity(request)
    if (identity instanceof NextResponse) return identity
    const userId = identity.userId

    const { id } = await params

    // R323-B：非法 JSON 属于客户端输入错误 → 400（此前落入 catch → 500）
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request body must be valid JSON' } },
        { status: 400 }
      )
    }
    // null / 数组 / 标量 body → 400，避免透传给 updateTenant 时抛 TypeError
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request body must be a JSON object' } },
        { status: 400 }
      )
    }
    const body = parsed as UpdateTenantRequest

    // 获取旧值
    const oldTenant = await tenantService.getTenant(id)

    // 更新租户
    const updated = await tenantService.updateTenant(id, body)

    // 记录审计日志
    await auditService.logDataChange(
      id,
      userId,
      'tenant',
      id,
      'update',
      oldTenant,
      updated,
      request.headers.get('x-forwarded-for') || undefined
    )

    return NextResponse.json({
      success: true,
      data: updated,
    })
  } catch (error) {
    console.error('Error updating tenant:', error)
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * DELETE /api/v1/tenants/[id]
 * 删除租户
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: TenantIdParams }
) {
  try {
    const permissionCheck = await requirePermission('tenant', 'delete')(request)
    if (permissionCheck) return permissionCheck

    const identity = await requireIdentity(request)
    if (identity instanceof NextResponse) return identity
    const userId = identity.userId

    const { id } = await params

    // 获取旧值
    const oldTenant = await tenantService.getTenant(id)

    // 删除租户
    await tenantService.deleteTenant(id)

    // 记录审计日志
    await auditService.logDataChange(
      id,
      userId,
      'tenant',
      id,
      'delete',
      oldTenant,
      undefined,
      request.headers.get('x-forwarded-for') || undefined
    )

    return NextResponse.json({
      success: true,
      data: { id, deleted: true },
    })
  } catch (error) {
    console.error('Error deleting tenant:', error)
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}
