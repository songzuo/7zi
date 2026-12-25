/**
 * Tenant Login API Route
 * POST /api/v1/tenants/login
 * 
 * 租户登录接口
 */

import { NextRequest, NextResponse } from 'next/server'
import { tenantAuthService } from '@/lib/auth/tenant/service'
import type { TenantLoginRequest } from '@/lib/auth/tenant/types'
import { readJsonBody } from '@/lib/api/read-json-body'

export async function POST(request: NextRequest) {
  try {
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
    const body = parsed as TenantLoginRequest

    // 验证请求体
    if (!body.email || !body.password) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message: 'Email and password are required',
          },
        },
        { status: 400 }
      )
    }

    // 执行登录
    const result = await tenantAuthService.login(body)

    if (!result.success) {
      return NextResponse.json(result, { status: 401 })
    }

    // 返回成功响应
    return NextResponse.json(result)
  } catch (error) {
    console.error('Tenant login error:', error)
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