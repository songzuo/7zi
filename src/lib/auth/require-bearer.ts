/**
 * Bearer 鉴权助手（敏感路由最小门控）
 *
 * 现状：proxy.ts 不做全局鉴权，每个路由自理；backup/import/data 等
 * 敏感写操作路由此前完全裸奔。本助手提供统一入口：
 * - 无 Authorization / 非 Bearer / token 为空 -> 401
 * - authenticateToken 校验失败 -> 401
 * - 通过 -> 返回用户上下文（路由可据此取 userId，不再信任请求体自报 userId）
 *
 * 不做 RBAC 权限校验（细粒度权限仍由各路由按需用 middleware-rbac）。
 */
import { NextRequest } from 'next/server'
import { authenticateToken } from './service'
import type { UserContext } from './types'

export type BearerAuthResult =
  | { ok: true; user: UserContext }
  | { ok: false; response: Response }

export async function requireBearerAuth(request: NextRequest): Promise<BearerAuthResult> {
  const authHeader = request.headers?.get?.('authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      response: Response.json(
        { success: false, error: 'Missing or invalid Authorization header' },
        { status: 401 },
      ),
    }
  }

  const token = authHeader.substring(7).trim()
  if (!token) {
    return {
      ok: false,
      response: Response.json(
        { success: false, error: 'Missing or invalid Authorization header' },
        { status: 401 },
      ),
    }
  }

  const result = await authenticateToken(token)
  if (!result) {
    return {
      ok: false,
      response: Response.json(
        { success: false, error: 'Invalid or expired token' },
        { status: 401 },
      ),
    }
  }

  return { ok: true, user: result.context }
}
