/**
 * v1.12.0 Permissions API - Audit Export
 * /api/v2/permissions/audit/export - 导出权限审计日志 (json | csv)
 */

import { NextRequest, NextResponse } from 'next/server'
import { GET_audit_export } from '@/lib/permissions/v2/api'

/**
 * GET /api/v2/permissions/audit/export
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  return GET_audit_export(request)
}
