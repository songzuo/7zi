/**
 * v1.12.0 Permissions API - Assign Role
 * /api/v2/permissions/assign-role - 为用户分配角色
 */

import { NextRequest, NextResponse } from 'next/server'
import { POST_assign_role } from '@/lib/permissions/v2/api'

/**
 * POST /api/v2/permissions/assign-role
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return POST_assign_role(request)
}
