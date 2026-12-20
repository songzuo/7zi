/**
 * 解析请求的登录用户 ID（仅来自已验证的凭证）
 *
 * 与 /api/user/settings 的鉴权口径保持一致：
 *   - 优先 Authorization: Bearer <token>
 *   - 其次 httpOnly `auth_token` cookie
 *   - token 必须是已验证的 user token（agent token 不视为用户）
 *
 * 请求体/查询串里的 user_id 若存在，必须与 token 主体一致，否则 403（IDOR 防护）。
 * 该 helper 被 /api/user/settings、/api/user/avatar 与 /api/notifications{,/[id],/bulk}
 * 共用，避免多套鉴权逻辑漂移。
 */
import type { NextRequest } from 'next/server'
import { verify } from '@/lib/auth/jwt'

export type ResolvedUserId =
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string }

/** 鉴权失败信息（不含 ok:true 分支，便于调用方直接访问 error/status） */
export type AuthError = { ok: false; status: number; error: string }

/** 从请求中提取并校验 token，返回 token 主体用户 ID。 */
export async function resolveAuthenticatedUserId(request: NextRequest): Promise<ResolvedUserId> {
  const authHeader = request.headers.get('authorization')
  const token =
    authHeader?.startsWith('Bearer ')
      ? authHeader.substring(7)
      : (request.cookies.get('auth_token')?.value ?? null)
  if (!token) return { ok: false, status: 401, error: 'Authorization required' }
  const result = await verify(token)
  if (!result.valid || !result.payload) return { ok: false, status: 401, error: 'Invalid token' }
  const userId = result.payload.type === 'agent' ? undefined : result.payload.sub
  if (!userId) return { ok: false, status: 403, error: 'Token is not associated with a user' }
  return { ok: true, userId }
}

/** IDOR 防护：请求自报的 user_id 必须与 token 主体一致。 */
export function checkRequestedUserId(requested: unknown, userId: string): AuthError | null {
  if (requested === undefined || requested === null) return null
  if (requested !== userId) {
    return { ok: false, status: 403, error: "Forbidden: cannot modify another user's avatar" }
  }
  return null
}
