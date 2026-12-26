/**
 * API Route: User Profile
 * Endpoint: /api/user/profile
 * Methods: GET, PATCH
 *
 * Returns/Updates the authenticated user's basic profile information:
 *   - id, name, email, avatar, bio
 *
 * Contract:
 *   - GET   → { success: true, profile } | { success: false, error }
 *   - PATCH → only `name` and `bio` are writable. Every other field is
 *     either rejected (400) or, for `user_id`, must equal the token subject
 *     (403, IDOR guard).
 *
 * Security:
 *   - Identity comes from a verified token (Bearer header, else httpOnly auth_token cookie).
 *   - A request‑scoped user_id (query string or JSON body), if present, must match
 *     the token subject (IDOR guard).
 *   - Email is immutable via this endpoint; changing it returns 400.
 *   - Role/status/permissions are never writable through this endpoint.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getUserById, updateUser } from '@/lib/auth/repository'
import { resolveAuthenticatedUserId } from '@/lib/auth/resolve-authenticated-user'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'

interface ProfileResponse {
  id: string
  username: string
  name: string | null
  email: string
  avatar: string | null
  bio: string
}

/**
 * 永不可以通过本端点写入的字段（权限/身份/凭据类）。
 * 出现即 400，避免"静默丢弃"让调用方误以为写入成功。
 */
const FORBIDDEN_FIELDS = [
  'id',
  'email',
  'role',
  'roles',
  'status',
  'permissions',
  'customPermissions',
  'custom_permissions',
  'password',
  'metadata',
] as const

const NAME_MAX = 100
const BIO_MAX = 200

interface FieldError {
  field: string
  message: string
}

/**
 * 校验 PATCH 请求体。
 * 返回 null 表示合法；否则返回字段级错误列表（调用方取第一条返回 400）。
 */
function validateProfileUpdate(body: Record<string, unknown>): FieldError[] | null {
  const errors: FieldError[] = []

  for (const field of FORBIDDEN_FIELDS) {
    if (body[field] !== undefined) {
      errors.push({ field, message: `Field "${field}" cannot be modified via this endpoint` })
    }
  }

  if (body.name !== undefined) {
    if (typeof body.name !== 'string') {
      errors.push({ field: 'name', message: 'Name must be a string' })
    } else if (body.name.trim().length === 0) {
      errors.push({ field: 'name', message: 'Name must be a non-empty string' })
    } else if (body.name.length > NAME_MAX) {
      errors.push({ field: 'name', message: `Name must be at most ${NAME_MAX} characters` })
    }
  }

  if (body.bio !== undefined) {
    if (typeof body.bio !== 'string') {
      errors.push({ field: 'bio', message: 'Bio must be a string' })
    } else if (body.bio.length > BIO_MAX) {
      errors.push({ field: 'bio', message: `Bio must be at most ${BIO_MAX} characters` })
    }
  }

  return errors.length > 0 ? errors : null
}

/** 从已加载的用户记录构造对外 profile 文档 */
function toProfile(user: {
  id: string
  name: string
  email: string
  avatar?: string
  metadata?: Record<string, unknown>
}): ProfileResponse {
  const bio = user.metadata?.bio
  return {
    id: user.id,
    username: user.name,
    name: user.name,
    email: user.email,
    avatar: user.avatar ?? null,
    bio: typeof bio === 'string' ? bio : '',
  }
}

/**
 * IDOR 防护：请求自报的 user_id（查询串或请求体）必须与 token 主体一致。
 * 返回 null 表示通过。
 */
function checkUserIdMatch(requested: unknown, userId: string, action: 'access' | 'update'): FieldError | null {
  if (requested === undefined || requested === null) return null
  if (requested !== userId) {
    const verb = action === 'access' ? 'access' : 'update'
    return { field: 'user_id', message: `Forbidden: cannot ${verb} another user's profile` }
  }
  return null
}

export async function GET(request: NextRequest) {
  try {
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    }

    // Optional IDOR guard – reject if user tries to fetch another user's profile
    const requested = new URL(request.url).searchParams.get('user_id')
    const idor = checkUserIdMatch(requested, auth.userId, 'access')
    if (idor) {
      return NextResponse.json({ success: false, error: idor.message }, { status: 403 })
    }

    const user = await getUserById(auth.userId)
    if (!user || user.status === 'deleted') {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, profile: toProfile(user) })
  } catch (error) {
    logger.error('Failed to fetch user profile', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ success: false, error: auth.error }, { status: auth.status })
    }

    // IDOR guard – query string user_id
    const requestedQuery = new URL(request.url).searchParams.get('user_id')
    const queryIdor = checkUserIdMatch(requestedQuery, auth.userId, 'update')
    if (queryIdor) {
      return NextResponse.json({ success: false, error: queryIdor.message }, { status: 403 })
    }

    // R326-A：统一走 readJsonBody —— 非法 JSON / 空 body → 400；JSON 合法但不是对象 → 400。
    // 两种失败在原实现里返回的文案完全相同（'Invalid JSON body'），此处保持不变。
    const parsed = await readJsonBody<Record<string, unknown>>(request)
    if (!parsed.ok) {
      return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 })
    }
    const body = parsed.data
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 })
    }

    // IDOR guard – body user_id
    const bodyIdor = checkUserIdMatch(body.user_id, auth.userId, 'update')
    if (bodyIdor) {
      return NextResponse.json({ success: false, error: bodyIdor.message }, { status: 403 })
    }

    // Validate updates (type / length / immutability / forbidden fields)
    const validationErrors = validateProfileUpdate(body)
    if (validationErrors && validationErrors.length > 0) {
      const first = validationErrors[0]
      const details: Record<string, string> = {}
      for (const e of validationErrors) details[e.field] = e.message
      return NextResponse.json(
        { success: false, error: first.message, details },
        { status: 400 },
      )
    }

    const user = await getUserById(auth.userId)
    if (!user || user.status === 'deleted') {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    }

    // Prepare updates – only name and/or bio (whitelisted)
    const updateData: { name?: string; metadata?: Record<string, unknown> } = {}
    if (body.name !== undefined) updateData.name = (body.name as string).trim()
    if (body.bio !== undefined) {
      updateData.metadata = { ...(user.metadata ?? {}), bio: body.bio }
    }

    await updateUser(auth.userId, updateData)

    const updatedUser = await getUserById(auth.userId)
    if (!updatedUser) {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, profile: toProfile(updatedUser) })
  } catch (error) {
    logger.error('Failed to update user profile', { error })
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 })
  }
}
