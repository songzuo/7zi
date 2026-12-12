/**
 * v1.12.0 Permissions API - User Permission Context
 * /api/v2/permissions/user/[id] - 获取用户权限上下文
 */

import { NextRequest, NextResponse } from 'next/server'
import { GET_user_permissions } from '@/lib/permissions/v2/api'

interface RouteContext {
  params: Promise<{ id: string }>
}

/**
 * GET /api/v2/permissions/user/[id]
 */
export async function GET(
  request: NextRequest,
  { params }: RouteContext
): Promise<NextResponse> {
  const { id } = await params
  return GET_user_permissions(request, { params: { id } })
}
