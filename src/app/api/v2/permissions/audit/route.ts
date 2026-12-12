/**
 * v1.12.0 Permissions API - Audit Logs
 * /api/v2/permissions/audit - 查询权限审计日志
 */

import { NextRequest, NextResponse } from 'next/server'
import { GET_audit_logs } from '@/lib/permissions/v2/api'

/**
 * GET /api/v2/permissions/audit
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return GET_audit_logs(request)
}
