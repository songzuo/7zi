/**
 * v1.12.0 Permissions API - Roles
 * /api/v2/permissions/roles - 角色列表 / 创建角色
 */

import { NextRequest, NextResponse } from 'next/server'
import { GET_roles, POST_roles } from '@/lib/permissions/v2/api'

/**
 * GET /api/v2/permissions/roles - 获取所有角色
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return GET_roles(request)
}

/**
 * POST /api/v2/permissions/roles - 创建角色
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return POST_roles(request)
}
