/**
 * Admin Route Authentication Helper（vendor 副本）
 *
 * 背景：vendor 副本的 admin 路由各自实现了一份 `checkAuth()`，只检查
 * Bearer token 非空就硬编码 `userId = 'admin'` 放行，任何字符串都能拿到
 * 管理员权限。本模块提供与 canonical `src/lib/api/admin-auth.ts` 语义一致的
 * 真实实现：JWT 验签 + admin 角色判定；canonical 新增实现时应双向同步。
 */

import type { NextRequest } from 'next/server'
import { verify } from '@/lib/auth/jwt'

export interface AdminAuthResult {
  success: boolean
  userId?: string
  error?: string
  /**
   * HTTP status：401 = 未认证（缺 token / 无效 / 过期），403 = 非 admin 角色。
   */
  status?: number
}

/**
 * 检查请求是否具备管理员权限：
 * 缺失/无效 token → 401；验签通过但非 admin → 403；通过 → 返回真实 `payload.sub`。
 */
export async function checkAdminAuth(request: NextRequest): Promise<AdminAuthResult> {
  const authHeader = request.headers.get('authorization')

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { success: false, error: 'Missing or invalid authorization header', status: 401 }
  }

  const token = authHeader.substring('Bearer '.length).trim()

  if (!token) {
    return { success: false, error: 'Missing or invalid authorization header', status: 401 }
  }

  const result = await verify(token)

  if (!result.valid || !result.payload) {
    return { success: false, error: result.error || 'Invalid token', status: 401 }
  }

  const { payload } = result
  const roles = payload.roles || []
  const isAdmin = payload.role === 'admin' || roles.includes('admin')

  if (!isAdmin) {
    return { success: false, error: 'Admin privileges required', status: 403 }
  }

  return { success: true, userId: payload.sub }
}
