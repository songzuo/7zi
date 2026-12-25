/**
 * Accept Tenant Invite API Route
 * POST /api/v1/tenants/accept
 * 
 * 接受租户邀请接口
 */

import { NextRequest, NextResponse } from 'next/server'
import { tenantAuthService } from '@/lib/auth/tenant'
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
    const body = parsed as { token?: string }

    // 验证请求体
    if (!body.token) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_REQUEST',
            message: 'token is required',
          },
        },
        { status: 400 }
      )
    }

    // 从 token 中获取用户 ID（需要先验证用户身份）
    const authHeader = request.headers.get('authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'UNAUTHORIZED',
            message: 'Authentication required',
          },
        },
        { status: 401 }
      )
    }

    const token = authHeader.substring(7)
    const context = await tenantAuthService.verifyAndGetContext(token)

    if (!context) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_TOKEN',
            message: 'Invalid or expired token',
          },
        },
        { status: 401 }
      )
    }

    // 执行接受邀请
    const result = await tenantAuthService.acceptInvite(context.userId, body.token)

    if (!result.success) {
      return NextResponse.json(result, { status: 400 })
    }

    return NextResponse.json(result)
  } catch (error) {
    console.error('Accept tenant invite error:', error)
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