/**
 * 审计日志 API - 查询日志
 * GET /api/audit/logs
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuditLogger } from '@/lib/audit/audit-logger';
import { requireAuditAdmin, parseBoundedIntParam } from '@/lib/audit/route-guards';
import type { AuditLogQueryOptions, AuditAction, AuditStatus } from '@/lib/audit/types';

const SORTABLE_FIELDS = ['timestamp', 'userId', 'action'] as const;
const SORT_ORDERS = ['asc', 'desc'] as const;

/**
 * GET /api/audit/logs
 * 查询审计日志
 *
 * Query Parameters:
 * - userId: string (optional) - 用户ID
 * - username: string (optional) - 用户名
 * - action: CREATE|READ|UPDATE|DELETE|LOGIN|LOGOUT|EXPORT|ADMIN (optional)
 * - resource: string (optional) - 资源类型
 * - resourceId: string (optional) - 资源ID
 * - status: success|failure (optional)
 * - startTime: ISO date string (optional)
 * - endTime: ISO date string (optional)
 * - ipAddress: string (optional)
 * - search: string (optional) - 搜索关键词
 * - sortBy: timestamp|userId|action (optional, default: timestamp)
 * - sortOrder: asc|desc (optional, default: desc)
 * - offset: number (optional, default: 0)
 * - limit: number (optional, default: 100)
 */
export async function GET(request: NextRequest) {
  try {
    // 鉴权：与相邻端点 auth/audit-logs 同口径（Bearer + verify，管理员）
    const authError = await requireAuditAdmin(request);
    if (authError) {
      return authError;
    }

    const params = request.nextUrl.searchParams;

    // 非法排序枚举回落默认值（避免任意字段进入下游排序键）
    const sortByParam = params.get('sortBy') as (typeof SORTABLE_FIELDS)[number] | null;
    const sortOrderParam = params.get('sortOrder') as (typeof SORT_ORDERS)[number] | null;

    // 构建查询选项（分页参数经有限性/下限/上限守卫后进入查询）
    const options: AuditLogQueryOptions = {
      userId: params.get('userId') || undefined,
      username: params.get('username') || undefined,
      action: params.get('action') as AuditAction | undefined,
      resource: params.get('resource') || undefined,
      resourceId: params.get('resourceId') || undefined,
      status: params.get('status') as AuditStatus | undefined,
      startTime: params.get('startTime') ? new Date(params.get('startTime')!) : undefined,
      endTime: params.get('endTime') ? new Date(params.get('endTime')!) : undefined,
      ipAddress: params.get('ipAddress') || undefined,
      search: params.get('search') || undefined,
      sortBy: sortByParam && SORTABLE_FIELDS.includes(sortByParam) ? sortByParam : 'timestamp',
      sortOrder:
        sortOrderParam && SORT_ORDERS.includes(sortOrderParam) ? sortOrderParam : 'desc',
      offset: parseBoundedIntParam(params.get('offset'), {
        defaultValue: 0,
        min: 0,
        max: Number.MAX_SAFE_INTEGER,
      }),
      limit: parseBoundedIntParam(params.get('limit'), {
        defaultValue: 100,
        min: 1,
        max: 1000,
      }),
    };

    // 查询日志
    const auditLogger = getAuditLogger();
    const result = await auditLogger.query(options);

    return NextResponse.json(result);
  } catch (error) {
    console.error('Audit logs query error:', error);
    return NextResponse.json(
      { error: 'Failed to query audit logs' },
      { status: 500 }
    );
  }
}