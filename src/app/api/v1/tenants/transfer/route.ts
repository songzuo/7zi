/**
 * Transfer User API Route
 * POST /api/v1/tenants/transfer
 * 
 * 跨租户转移用户接口
 */

import { NextRequest, NextResponse } from 'next/server'
import { tenantAuthService, tenantAuthMiddleware } from '@/lib/auth/tenant'
import type { CrossTenantTransferRequest } from '@/lib/auth/tenant/types'
import { readJsonBody } from '@/lib/api/read-json-body'

export async function POST(request: NextRequest) {
  try {
    // 验证认证
    const authResult = await tenantAuthMiddleware(request)
    if (authResult instanceof NextResponse) {
      return authResult
    }

    const { context } = authResult

    // R324-A：统一走公共 helper 读取请求体（非法 JSON / 非对象 body → 400）
    const parsedResult = await readJsonBody(request)
    if (!parsedResult.ok) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message:
              parsedResult.reason === 'invalid-json'
                ? 'Request body must be valid JSON'
                : 'Request body must be a JSON object',
          },
        },
        { status: 400 }
      )
    }
    const parsed = parsedResult.data as unknown
    const body = parsed as CrossTenantTransferRequest

    // 验证请求体
    if (!body.userId || !body.sourceTenantId || !body.targetTenantId || !body.targetRole) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message: 'userId, sourceTenantId, targetTenantId, and targetRole are required',
          },
        },
        { status: 400 }
      )
    }

    // 执行转移
    const result = await tenantAuthService.transferUser(context, body)

    if (!result.success) {
      return NextResponse.json(result, { status: 400 })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('Tenant transfer error:', error)
    return NextResponse.json(
      {
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error',
        },
      },
      { status: 500 }
    )
  }
}

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'