/**
 * 多模态路由鉴权助手（T476）
 *
 * 背景：/api/multimodal/image、/api/multimodal/audio 之前**完全没有鉴权**，
 * 任何拿到部署地址的人都能调用多模态生成接口 → 直接烧 provider（百炼/火山）API 额度。
 *
 * 鉴权模式来源（照抄，不自造）：
 * - `src/app/api/admin/rate-limit/rules/route.ts` 的 `checkAuth()`：
 *   `Authorization: Bearer <token>` → `verify(token)`（@/lib/auth/jwt，真实签名/issuer/audience/过期校验）
 *   → 失败 401，角色不足 403。
 * - `src/lib/api/admin-auth.ts`（同一模式的统一实现副本）也确认了「401 未认证 / 403 已认证但无权限」的语义。
 *
 * 与 admin 路由的区别：多模态不是管理面接口，只读角色（guest/viewer）不能调用，
 * 因此这里允许「有写权限的用户角色」，拒绝 guest/viewer。
 *
 * 失败响应用 NextResponse.json 直接构造（与 `src/app/api/admin/rate-limit/rules/route.ts`
 * 的 401/403 写法一致），**不泄露内部错误信息**（不把 JWT 解析错误、栈、secret 等回给客户端），
 * 具体原因只进服务端 logger。
 */

import { NextRequest, NextResponse } from 'next/server'
import { verify } from '@/lib/auth/jwt'
import { logger } from '@/lib/logger'

/**
 * 允许调用多模态接口的角色。
 *
 * 取自 `@/lib/permissions/types` 的 Role 枚举（admin/manager/member），
 * 外加 JWT 里已有的 user/agent/api 主体类型。
 */
export const MULTIMODAL_ALLOWED_ROLES = ['admin', 'manager', 'member', 'user', 'agent', 'api'] as const

/**
 * 只读角色：可浏览，但不能烧多模态额度 → 403。
 */
export const MULTIMODAL_READONLY_ROLES = ['guest', 'viewer'] as const

/**
 * 鉴权结果
 */
export type MultimodalAuthResult =
  | { ok: true; userId: string; role: string }
  | { ok: false; status: 401 | 403; response: NextResponse }

/**
 * 401 响应。
 *
 * 统一文案，不泄露「是过期还是签名错」这类内部细节。
 */
function unauthorizedResponse(): NextResponse {
  return NextResponse.json(
    { success: false, error: { type: 'UNAUTHORIZED', message: 'Authentication required' } },
    { status: 401 }
  )
}

/**
 * 403 响应（已认证但角色不足）。
 */
function forbiddenResponse(): NextResponse {
  return NextResponse.json(
    { success: false, error: { type: 'FORBIDDEN', message: 'Insufficient permissions for multimodal API' } },
    { status: 403 }
  )
}

/**
 * 从请求头里抽出 Bearer token。
 * 返回 null 表示「没有可用凭证」（缺失 / 格式错误 / 空串）。
 */
function extractBearerToken(request: NextRequest): string | null {
  const authHeader = request.headers.get('authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null
  }
  const token = authHeader.substring('Bearer '.length).trim()
  if (!token) {
    return null
  }
  return token
}

/**
 * 校验请求是否有权调用多模态接口。
 *
 * - 缺少 / 格式错误的 Authorization 头 → 401
 * - JWT 验签失败 / 过期 / 被篡改 → 401（对外文案统一，不暴露具体原因）
 * - 验签通过但角色为只读（guest/viewer）→ 403
 * - 通过 → 返回真实 userId（payload.sub）
 */
export async function requireMultimodalAuth(
  request: NextRequest,
  endpoint: string
): Promise<MultimodalAuthResult> {
  // 防御：request 缺失时（调用方传错参数）不能抛 TypeError 让路由掉进 500，
  // 必须 fail-closed → 401。
  if (!request || typeof request.headers?.get !== 'function') {
    logger.warn('Unauthorized multimodal access attempt: missing request', {
      category: 'multimodal',
      endpoint,
    })
    return {
      ok: false,
      status: 401,
      response: unauthorizedResponse(),
    }
  }

  const token = extractBearerToken(request)

  if (!token) {
    logger.warn('Unauthorized multimodal access attempt: missing credentials', {
      category: 'multimodal',
      endpoint,
    })
    return {
      ok: false,
      status: 401,
      response: unauthorizedResponse(),
    }
  }

  const result = await verify(token)

  if (!result.valid || !result.payload) {
    // 具体原因（过期 / 签名错误）只进服务端日志，不回给客户端。
    logger.warn('Unauthorized multimodal access attempt: invalid token', {
      category: 'multimodal',
      endpoint,
      reason: result.error,
    })
    return {
      ok: false,
      status: 401,
      response: unauthorizedResponse(),
    }
  }

  const { payload } = result
  const roles = Array.isArray(payload.roles)
    ? payload.roles.filter((item): item is string => typeof item === 'string')
    : []
  const primaryRole = typeof payload.role === 'string' ? payload.role : ''
  const allRoles = [primaryRole, ...roles].filter(Boolean)

  // 只读角色优先判定：guest/viewer 明确被拒（即使 token 类型是 user）
  const isReadOnly = allRoles.some(role =>
    (MULTIMODAL_READONLY_ROLES as readonly string[]).includes(role)
  )

  /**
   * token 是否「携带了角色信息」。
   *
   * 关键安全语义（T1126）：JWT 主体类型 `payload.type`（user/agent/api）与**角色**是两回事。
   * 只要 token 带了角色（role 非空或 roles 非空数组），就**只能按角色判定**，
   * 绝不允许用 payload.type 兜底放行 —— 否则 `role:'hacker'` + `type:'user'` 的 token
   * 会被放行，从而绕过鉴权去烧 provider（百炼/火山）额度。
   * 只有 token **完全没有角色信息**时，才允许用 payload.type 兜底（保持普通登录用户可用）。
   */
  const hasRoleInfo = allRoles.length > 0

  const isAllowed = !isReadOnly &&
    (hasRoleInfo
      ? // 带角色 → 只按角色判定，不看 payload.type
        allRoles.some(role => (MULTIMODAL_ALLOWED_ROLES as readonly string[]).includes(role))
      : // 无任何角色信息 → 才允许用主体类型兜底
        (MULTIMODAL_ALLOWED_ROLES as readonly string[]).includes(payload.type))

  if (!isAllowed) {
    logger.warn('Forbidden multimodal access attempt: insufficient role', {
      category: 'multimodal',
      endpoint,
      userId: payload.sub,
      role: primaryRole,
    })
    return {
      ok: false,
      status: 403,
      response: forbiddenResponse(),
    }
  }

  return {
    ok: true,
    userId: payload.sub,
    role: primaryRole || payload.type,
  }
}
