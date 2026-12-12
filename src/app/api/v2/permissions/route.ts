/**
 * v1.12.0 Permissions API
 * /api/v2/permissions - 权限列表 / 创建权限
 */

import { NextRequest, NextResponse } from 'next/server'
import { GET_permissions, POST_permissions } from '@/lib/permissions/v2/api'

/**
 * GET /api/v2/permissions - 获取所有权限
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return GET_permissions(request)
}

/**
 * POST /api/v2/permissions - 创建权限
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return POST_permissions(request)
}
