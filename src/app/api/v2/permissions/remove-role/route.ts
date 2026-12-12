/**
 * v1.12.0 Permissions API - Remove Role
 * /api/v2/permissions/remove-role - 移除用户角色
 */

import { NextRequest, NextResponse } from 'next/server'
import { POST_remove_role } from '@/lib/permissions/v2/api'

/**
 * POST /api/v2/permissions/remove-role
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return POST_remove_role(request)
}
