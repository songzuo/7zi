/**
 * Tenant Login API Route
 * POST /api/v1/tenants/login
 * 
 * 租户登录接口
 */

import { NextRequest, NextResponse } from 'next/server'
import { tenantAuthService } from '@/lib/auth/tenant/service'
import type { TenantLoginRequest } from '@/lib/auth/tenant/types'

export async function POST(request: NextRequest) {
  try {
    // R323-B：非法 JSON 属于客户端输入错误 → 400（此前落入 catch → 500）
    let parsed: unknown
    try {
      parsed = await request.json()
    } catch {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message: 'Request body must be valid JSON',
          },
        },
        { status: 400 }
      )
    }
    // null / 数组 / 标量 body → 400，避免读取 body.email 抛 TypeError
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message: 'Request body must be a JSON object',
          },
        },
        { status: 400 }
      )
    }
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