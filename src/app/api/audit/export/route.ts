/**
 * 审计日志 API - 导出
 * GET /api/audit/export
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuditLogger } from '@/lib/audit/audit-logger';
import { requireAuditAdmin, parseBoundedIntParam } from '@/lib/audit/route-guards';
import type { AuditLogExportOptions, AuditAction, AuditStatus } from '@/lib/audit/types';

/** 导出默认条数（既有常量，保留） */
const DEFAULT_MAX_RECORDS = 10000;
/** 导出硬上限（既有常量，保留；配合下方 90 天时间窗约束） */
const MAX_RECORDS_LIMIT = 100000;
/** T1002：action/status 白名单，与 audit/logs 端点同口径（回落忽略 + warn） */
const AUDIT_ACTIONS = ['CREATE', 'READ', 'UPDATE', 'DELETE', 'LOGIN', 'LOGOUT', 'EXPORT', 'ADMIN'] as const;
const AUDIT_STATUSES = ['success', 'failure'] as const;

/**
 * GET /api/audit/export
 * 导出审计日志
 *
 * Query Parameters:
 * - format: json|csv (required) - 导出格式
 * - startTime: ISO date string (required) - 开始时间
 * - endTime: ISO date string (required) - 结束时间
 * - userId: string (optional)
 * - action: CREATE|READ|UPDATE|DELETE|LOGIN|LOGOUT|EXPORT|ADMIN (optional)
 * - resource: string (optional)
 * - resourceId: string (optional)
 * - status: success|failure (optional)
 * - ipAddress: string (optional)
 * - maxRecords: number (optional, default: 10000)
 */
export async function GET(request: NextRequest) {
  try {
    // 鉴权：与相邻端点 auth/audit-logs 同口径（Bearer + verify，管理员）
    const authError = await requireAuditAdmin(request);
    if (authError) {
      return authError;
    }

    const params = request.nextUrl.searchParams;

    // 获取必需参数
    const format = params.get('format') as 'json' | 'csv';
    const startTimeStr = params.get('startTime');
    const endTimeStr = params.get('endTime');

    if (!format || !['json', 'csv'].includes(format)) {
      return NextResponse.json(
        { error: 'Format must be json or csv' },
        { status: 400 }
      );
    }

    if (!startTimeStr || !endTimeStr) {
      return NextResponse.json(
        { error: 'startTime and endTime are required' },
        { status: 400 }
      );
    }

    const startTime = new Date(startTimeStr);
    const endTime = new Date(endTimeStr);

    if (isNaN(startTime.getTime()) || isNaN(endTime.getTime())) {
      return NextResponse.json(
        { error: 'Invalid date format. Use ISO 8601 format.' },
        { status: 400 }
      );
    }

    if (startTime >= endTime) {
      return NextResponse.json(
        { error: 'startTime must be before endTime' },
        { status: 400 }
      );
    }

    // 检查时间范围是否超过90天
    const daysDiff = (endTime.getTime() - startTime.getTime()) / (1000 * 60 * 60 * 24);
    if (daysDiff > 90) {
      return NextResponse.json(
        { error: 'Date range cannot exceed 90 days' },
        { status: 400 }
      );
    }

    // T1002：action/status 白名单（与 audit/logs 同口径；非法值忽略过滤并记 warn）
    const actionParam = params.get('action');
    const action = actionParam && (AUDIT_ACTIONS as readonly string[]).includes(actionParam)
      ? actionParam as AuditAction
      : undefined;
    if (actionParam && !action) {
      console.warn(`[audit/export] ignored invalid action filter: ${actionParam}`);
    }
    const statusParam = params.get('status');
    const status = statusParam && (AUDIT_STATUSES as readonly string[]).includes(statusParam)
      ? statusParam as AuditStatus
      : undefined;
    if (statusParam && !status) {
      console.warn(`[audit/export] ignored invalid status filter: ${statusParam}`);
    }

    // 构建导出选项
    const options: AuditLogExportOptions = {
      format,
      startTime,
      endTime,
      userId: params.get('userId') || undefined,
      action,
      resource: params.get('resource') || undefined,
      resourceId: params.get('resourceId') || undefined,
      status,
      ipAddress: params.get('ipAddress') || undefined,
      // 数值守卫：非有限回落默认 10000、负数/0 回落下限 1、小数取整、超上限截断到 100000
      maxRecords: parseBoundedIntParam(params.get('maxRecords'), {
        defaultValue: DEFAULT_MAX_RECORDS,
        min: 1,
        max: MAX_RECORDS_LIMIT,
      }),
    };

    // 导出日志
    const auditLogger = getAuditLogger();
    const data = await auditLogger.export(options);

    // 根据格式返回
    const contentType = format === 'json' ? 'application/json' : 'text/csv';
    const filename = `audit-logs-${new Date().toISOString().split('T')[0]}.${format}`;

    return new NextResponse(data, {
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    console.error('Audit logs export error:', error);
    return NextResponse.json(
      { error: 'Failed to export audit logs' },
      { status: 500 }
    );
  }
}
