/**
 * 审计日志 API - 查看详情
 * GET /api/audit/logs/[id]
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuditLogger } from '@/lib/audit/audit-logger';
import { requireAuditAdmin } from '@/lib/audit/route-guards';

/**
 * GET /api/audit/logs/[id]
 * 获取审计日志详情
 *
 * Path Parameters:
 * - id: string - 日志ID
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // 鉴权：与相邻端点 auth/audit-logs 同口径（Bearer + verify，管理员）
    const authError = await requireAuditAdmin(request);
    if (authError) {
      return authError;
    }

    const { id } = await params;

    if (!id) {
      return NextResponse.json(
        { error: 'Log ID is required' },
        { status: 400 }
      );
    }

    // 获取日志详情
    const auditLogger = getAuditLogger();
    const log = await auditLogger.getById(id);

    if (!log) {
      return NextResponse.json(
        { error: 'Audit log not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(log);
  } catch (error) {
    console.error('Audit log detail error:', error);
    return NextResponse.json(
      { error: 'Failed to get audit log detail' },
      { status: 500 }
    );
  }
}
