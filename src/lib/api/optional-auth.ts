/**
 * 可选鉴权身份解析助手（公开写接口专用）
 *
 * 背景：ratings / feedback 等公开面接口允许匿名提交，但历史上把调用方自报的
 * `body.user_id` / `x-user-id` 头当作真实身份，既可冒名归属、也可伪造
 * `x-user-id: admin` 绕过归属校验。本助手把身份来源收敛为唯一通道：
 * - 请求带 `Authorization: Bearer <JWT>` 且验签通过 -> 返回真实 claims 里的 `sub`
 * - 未带 token / 验签失败 -> 返回 `userId: null`，由调用方按“匿名”处理
 *
 * 它从不信任请求体或自定义头自报的 user_id / admin 标记；管理员判定同样来自 claims。
 */

import type { NextRequest } from 'next/server'
import { verify } from '@/lib/auth/jwt'

export interface OptionalAuthIdentity {
  /** 经 JWT 验签的真实用户 id；未认证时为 null */
  userId: string | null
  /** 是否为管理员（claims 中 role==='admin' 或 roles 含 'admin'） */
  isAdmin: boolean
}

/**
 * 从 Authorization 头解析可选身份。
 * 无 token 或验签失败时返回匿名结果（绝不抛异常，避免影响公开读/写路径）。
 */
export async function resolveOptionalAuth(request: NextRequest): Promise<OptionalAuthIdentity> {
  const anonymous: OptionalAuthIdentity = { userId: null, isAdmin: false }

  const authHeader = request.headers.get('authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return anonymous
  }

  const token = authHeader.substring('Bearer '.length).trim()
  if (!token) {
    return anonymous
  }

  try {
    const result = await verify(token)
    if (!result.valid || !result.payload) {
      return anonymous
    }

    const { payload } = result
    const roles = payload.roles || []
    return {
      userId: payload.sub || null,
      isAdmin: payload.role === 'admin' || roles.includes('admin'),
    }
  } catch {
    return anonymous
  }
}

/**
 * 归属校验：记录归属 userId 为 null（匿名记录）时，仅当请求已认证且是管理员
 * 才允许放行，避免任何匿名请求改删“匿名”记录之外的他人记录。
 *
 * @param recordUserId - 记录上的 user_id（可能为 null/空字符串）
 * @param identity - 当前请求的可选身份
 */
export function canAccessOwnedRecord(
  recordUserId: string | null | undefined,
  identity: OptionalAuthIdentity,
): boolean {
  if (identity.isAdmin) {
    return true
  }
  if (!identity.userId) {
    return false
  }
  return !!recordUserId && recordUserId === identity.userId
}
