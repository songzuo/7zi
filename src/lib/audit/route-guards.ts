/**
 * 审计日志路由守卫（鉴权 + 数值参数解析）
 * @module lib/audit/route-guards
 *
 * 鉴权口径与相邻端点 src/app/api/auth/audit-logs/route.ts 一致：
 * Bearer token → verify()；无/坏 token 返回 401；非管理员返回 403。
 * 数值解析口径与仓内分页上限同族（默认/下限/上限钳制、小数取整、非有限回落默认）。
 */
import { NextRequest, NextResponse } from 'next/server';
import { verify } from '@/lib/auth/jwt';

/**
 * 校验审计端点调用方是否为管理员。
 * 管理员口径与 auth/audit-logs 完全一致：
 * 权限含 access:audit_log / admin:* / *:*，或 role === 'admin'。
 * 不通过时返回仓内一致的 401（无/坏 token）/ 403（非管理员）响应；通过返回 null。
 */
export async function requireAuditAdmin(
  request: NextRequest
): Promise<NextResponse | null> {
  const authHeader = request.headers.get('authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return NextResponse.json(
      { error: 'Authorization required' },
      { status: 401 }
    );
  }

  const result = await verify(authHeader.substring(7));
  if (!result.valid || !result.payload) {
    return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
  }

  const { payload } = result;
  const permissions = payload.permissions || [];
  const hasAdminAccess =
    permissions.includes('access:audit_log') ||
    permissions.includes('admin:*') ||
    permissions.includes('*:*') ||
    payload.role === 'admin';

  if (!hasAdminAccess) {
    return NextResponse.json(
      { error: 'Admin access required' },
      { status: 403 }
    );
  }

  return null;
}

/**
 * 解析有界整数查询参数：
 * - 缺失/非有限（NaN/Infinity/非数字）→ 回落 defaultValue
 * - 小数 → 取整（Math.trunc）
 * - 小于 min → 回落 min；大于 max → 钳制到 max
 */
export function parseBoundedIntParam(
  raw: string | null,
  opts: { defaultValue: number; min: number; max: number }
): number {
  const num = raw === null ? NaN : Number(raw);
  if (!Number.isFinite(num)) {
    return opts.defaultValue;
  }
  return Math.min(opts.max, Math.max(opts.min, Math.trunc(num)));
}
