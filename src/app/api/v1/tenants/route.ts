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
  TenantSettings,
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
    // null / 数组 / 标量 body → 400，避免读取 body.name 抛 TypeError
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION_ERROR', message: 'Request body must be a JSON object' } },
        { status: 400 }
      )
    }
    const body = parsed as {
      name?: string
      slug?: string
      plan?: TenantPlan
      isolationMode?: TenantIsolationMode
      settings?: Record<string, unknown>
    }

    // 验证请求
    const createRequest: CreateTenantRequest = {
      name: body.name as string,
      slug: body.slug as string,
      plan: body.plan as TenantPlan,
      isolationMode: body.isolationMode as TenantIsolationMode,
      settings: body.settings as TenantSettings,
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