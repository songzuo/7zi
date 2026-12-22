/**
 * Tenant API Routes
 * 租户管理 API
 */

import { NextRequest, NextResponse } from 'next/server'
import { tenantService } from '@/lib/tenant/service'
import { auditService } from '@/lib/security/audit'
import { 
  TenantPlan,
  TenantIsolationMode,
  CreateTenantRequest,
} from '@/lib/tenant/types'
import { requirePermission } from '@/lib/tenant/middleware'
import { requireIdentity } from '@/lib/tenant/identity'

/**
 * GET /api/v1/tenants
 * 列出租户（管理员）
 */
export async function GET(request: NextRequest) {
  try {
    // 检查权限
    const permissionCheck = await requirePermission('tenant', 'read')(request)
    if (permissionCheck) return permissionCheck
    
    const identity = await requireIdentity(request)
    if (identity instanceof NextResponse) return identity
    const tenants = await tenantService.listUserTenants(identity.userId)
    
    return NextResponse.json({
      success: true,
      data: tenants,
    })
  } catch (error) {
    console.error('Error listing tenants:', error)
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * POST /api/v1/tenants
 * 创建租户
 */
export async function POST(request: NextRequest) {
  try {
    const identity = await requireIdentity(request)
    if (identity instanceof NextResponse) return identity
    const userId = identity.userId
    
    const body = await request.json()
    
    // 验证请求
    const createRequest: CreateTenantRequest = {
      name: body.name,
      slug: body.slug,
      plan: body.plan as TenantPlan,
      isolationMode: body.isolationMode as TenantIsolationMode,
      settings: body.settings,
    }
    
    if (!createRequest.name) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Tenant name is required' } },
        { status: 400 }
      )
    }
    
    // 创建租户
    const tenant = await tenantService.createTenant(userId, createRequest)
    
    // 记录审计日志
    await auditService.log({
      tenantId: tenant.id,
      userId,
      action: 'tenant_created',
      resourceType: 'tenant',
      resourceId: tenant.id,
      newValue: tenant,
      ipAddress: request.headers.get('x-forwarded-for') || undefined,
      userAgent: request.headers.get('user-agent') || undefined,
    })
    
    return NextResponse.json({
      success: true,
      data: tenant,
    }, { status: 201 })
  } catch (error) {
    console.error('Error creating tenant:', error)
    return NextResponse.json(
      { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}

/**
 * 说明（R309-B）：
 * 本文件曾额外导出 `GET_TENANT` / `PUT_TENANT` / `DELETE_TENANT` /
 * `GET_TENANT_STATS` / `GET_TENANT_QUOTA` 五个「租户单条」handler，但它们
 * 挂在本列表路由文件上，Next.js 永远不会调用（非 HTTP 动词的额外导出），
 * 且使用了过时的同步 `{ params: { id: string } }` 语义 → 死代码。
 * 现已迁移到真实动态路由：
 *   src/app/api/v1/tenants/[id]/route.ts        → GET / PUT / DELETE
 *   src/app/api/v1/tenants/[id]/stats/route.ts  → GET
 *   src/app/api/v1/tenants/[id]/quota/route.ts  → GET
 * 本文件只保留列表（GET）/ 创建（POST）两个真实路由。
 */