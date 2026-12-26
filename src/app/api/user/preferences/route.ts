import { NextRequest, NextResponse } from 'next/server'
/**
 * API Route: User Preferences
 * Endpoint: /api/user/preferences
 * Methods: GET, POST, PUT
 *
 * This API endpoint manages user preferences including language, theme, and notification settings.
 */

import {
  initializeUserPreferencesTable,
  getUserPreferences,
  createUserPreferences,
  updateUserPreferences,
  deleteUserPreferences,
} from '@/lib/db/user-preferences'
import { verify } from '@/lib/auth/jwt'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'

// Initialize database table on first request
let dbInitialized = false

async function ensureDatabaseInitialized() {
  if (!dbInitialized) {
    await initializeUserPreferencesTable()
    dbInitialized = true
  }
}

/**
 * 从请求中解析当前登录用户 ID
 *
 * 偏好设置是「每个用户自己的」资源 —— 之前这个接口直接采信请求里的
 * user_id，任何人都能读写他人的偏好（IDOR / 越权）。
 * 现在用户身份一律以已验证的令牌为准，
 * 请求里带的 user_id 只用于「是否与令牌主体一致」的交叉校验。
 *
 * 令牌来源有两种（优先级从高到低）：
 *   1. `Authorization: Bearer <token>` —— API 客户端 / 脚本
 *   2. `auth_token` cookie —— 浏览器端登录态（httpOnly，登录时由
 *      `src/lib/api/utils.ts` 的 setAuthCookies 写入；同源 fetch 会自动带上）
 */
async function resolveAuthenticatedUserId(request: NextRequest): Promise<
  | { ok: true; userId: string }
  | { ok: false; status: number; error: string }
> {
  const authHeader = request.headers.get('authorization')
  let token: string | null = null

  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.substring(7)
  } else {
    token = request.cookies.get('auth_token')?.value ?? null
  }

  if (!token) {
    return { ok: false, status: 401, error: 'Authorization required' }
  }

  const result = await verify(token)

  if (!result.valid || !result.payload) {
    return { ok: false, status: 401, error: 'Invalid token' }
  }

  const payload = result.payload
  const userId = payload.type === 'agent' ? undefined : payload.sub
  if (!userId) {
    return { ok: false, status: 403, error: 'Token is not associated with a user' }
  }

  return { ok: true, userId }
}

/**
 * 校验请求里携带的 user_id 是否与令牌主体一致
 */
function isSameUser(requestedUserId: string | undefined | null, tokenUserId: string): boolean {
  return requestedUserId === tokenUserId
}

/**
 * 偏好字段白名单校验
 *
 * 数据库层对 theme 有 CHECK 约束，但 locale/timezone 是自由文本、布尔字段
 * 在 DB 层用 truthiness 转换 —— 此前路由对请求体零校验：任意字符串、
 * 数字、嵌套对象都会被透传进 create/update（脏数据/类型混淆，
 * 且 PUT 的 ...updates 还会把任意键带进更新逻辑）。
 * 这里对每个已知字段做类型 + 取值校验，未知键一律丢弃，
 * 校验不通过返回 400 并指出字段名（不回显具体取值）。
 */
const PREFERENCE_FIELDS = [
  'locale',
  'theme',
  'timezone',
  'notifications_enabled',
  'email_notifications',
  'sound_enabled',
] as const

/**
 * R329-B: POST/PUT /api/user/preferences 的 body 形状。
 *
 * 用 `type` 而非 `interface`：type 别名会获得隐式索引签名，
 * 从而仍可直接传给 validatePreferenceUpdates(input: Record<string, unknown>)。
 */
type PreferencesPostBody = {
  user_id?: string
  locale?: string
  theme?: string
  timezone?: string
  notifications_enabled?: boolean
  email_notifications?: boolean
  sound_enabled?: boolean
}

interface PreferenceUpdates {
  locale?: string
  theme?: 'light' | 'dark' | 'system'
  timezone?: string
  notifications_enabled?: boolean
  email_notifications?: boolean
  sound_enabled?: boolean
}

const VALID_THEMES = new Set(['light', 'dark', 'system'])

function validatePreferenceUpdates(
  input: Record<string, unknown>
): { ok: true; updates: PreferenceUpdates } | { ok: false; field: string } {
  const updates: PreferenceUpdates = {}

  for (const field of PREFERENCE_FIELDS) {
    if (!(field in input) || input[field] === undefined) continue
    const value = input[field]

    if (field === 'theme') {
      if (typeof value !== 'string' || !VALID_THEMES.has(value)) {
        return { ok: false, field }
      }
      updates.theme = value as 'light' | 'dark' | 'system'
    } else if (field === 'locale' || field === 'timezone') {
      if (typeof value !== 'string' || value.length > 64) {
        return { ok: false, field }
      }
      updates[field] = value
    } else {
      // notifications_enabled / email_notifications / sound_enabled
      if (typeof value !== 'boolean') {
        return { ok: false, field }
      }
      updates[field] = value
    }
  }

  return { ok: true, updates }
}

/**
 * GET /api/user/preferences
 * Get the authenticated user's preferences
 *
 * Headers:
 *   Authorization: Bearer <token>
 *
 * Query params:
 *   user_id (optional) — 冗余参数，仅用于与令牌主体做一致性交叉校验
 */
export async function GET(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()

    const { searchParams } = new URL(request.url)
    const requestedUserId = searchParams.get('user_id')

    if (!requestedUserId) {
      return NextResponse.json({ error: 'user_id is required' }, { status: 400 })
    }

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    // 身份以令牌为准；请求里带的 user_id 必须与令牌主体一致
    if (!isSameUser(requestedUserId, userId)) {
      return NextResponse.json(
        { error: 'Forbidden: cannot access another user\'s preferences' },
        { status: 403 }
      )
    }

    let preferences = await getUserPreferences(userId)

    // If preferences don't exist, return defaults
    if (!preferences) {
      preferences = {
        user_id: userId,
        locale: 'zh',
        theme: 'system',
        notifications_enabled: true,
        email_notifications: true,
        sound_enabled: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }
    }

    return NextResponse.json({ success: true, data: preferences })
  } catch (error) {
    logger.error('Failed to get user preferences', { error })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/user/preferences
 * Create the authenticated user's preferences
 *
 * Headers:
 *   Authorization: Bearer <token>
 */
export async function POST(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()

    // R324-B：鉴权先于 body 解析（401/403 语义优先）
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    const parsed = await readJsonBody<PreferencesPostBody>(request)
    if (!parsed.ok) {
      return NextResponse.json(
        {
          error:
            parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body',
        },
        { status: 400 }
      )
    }
    const body = parsed.data
    const { user_id } = body

    if (!user_id) {
      return NextResponse.json({ error: 'user_id is required' }, { status: 400 })
    }

    if (!isSameUser(user_id, userId)) {
      return NextResponse.json(
        { error: 'Forbidden: cannot create preferences for another user' },
        { status: 403 }
      )
    }

    const validated = validatePreferenceUpdates(body)
    if (!validated.ok) {
      return NextResponse.json(
        { error: `Invalid value for field: ${validated.field}` },
        { status: 400 }
      )
    }

    // Check if preferences already exist
    const existing = await getUserPreferences(userId)
    if (existing) {
      return NextResponse.json(
        { error: 'User preferences already exist. Use PUT to update.' },
        { status: 409 }
      )
    }

    const preferences = await createUserPreferences(userId, validated.updates)

    return NextResponse.json({ success: true, data: preferences }, { status: 201 })
  } catch (error) {
    logger.error('Failed to create user preferences', { error })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * PUT /api/user/preferences
 * Update the authenticated user's preferences
 *
 * Headers:
 *   Authorization: Bearer <token>
 */
export async function PUT(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()

    // R324-B：鉴权先于 body 解析（401/403 语义优先）
    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    const parsed = await readJsonBody<PreferencesPostBody>(request)
    if (!parsed.ok) {
      return NextResponse.json(
        {
          error:
            parsed.reason === 'invalid-json' ? 'Invalid JSON body' : 'Invalid request body',
        },
        { status: 400 }
      )
    }
    const body = parsed.data
    const { user_id } = body

    if (!user_id) {
      return NextResponse.json({ error: 'user_id is required' }, { status: 400 })
    }

    if (!isSameUser(user_id, userId)) {
      return NextResponse.json(
        { error: 'Forbidden: cannot update preferences for another user' },
        { status: 403 }
      )
    }

    const validated = validatePreferenceUpdates(body)
    if (!validated.ok) {
      return NextResponse.json(
        { error: `Invalid value for field: ${validated.field}` },
        { status: 400 }
      )
    }
    const updates = validated.updates

    // Check if preferences exist
    const existing = await getUserPreferences(userId)
    if (!existing) {
      // If not exist, create new preferences
      const preferences = await createUserPreferences(userId, updates)
      return NextResponse.json({ success: true, data: preferences }, { status: 201 })
    }

    // Update existing preferences
    const preferences = await updateUserPreferences(userId, updates)

    return NextResponse.json({ success: true, data: preferences })
  } catch (error) {
    logger.error('Failed to update user preferences', { error })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/user/preferences
 * Reset the authenticated user's preferences to defaults
 *
 * 对应前端 NotificationPreferences.resetToDefaults() 的 DELETE 调用
 * （此前路由只有 GET/POST/PUT，重置必然 405）。删除后以默认偏好
 * 重新创建并返回，前端据此刷新表单（data 字段与 GET 默认值一致）。
 */
export async function DELETE(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()

    const { searchParams } = new URL(request.url)
    // 同时接受 userId 别名（前端组件用 ?userId=）
    const requestedUserId = searchParams.get('user_id') ?? searchParams.get('userId')

    if (!requestedUserId) {
      return NextResponse.json({ error: 'user_id is required' }, { status: 400 })
    }

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    if (!isSameUser(requestedUserId, userId)) {
      return NextResponse.json(
        { error: 'Forbidden: cannot reset preferences for another user' },
        { status: 403 }
      )
    }

    await deleteUserPreferences(userId)
    const preferences = await createUserPreferences(userId, {})

    return NextResponse.json({ success: true, data: preferences })
  } catch (error) {
    logger.error('Failed to reset user preferences', { error })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
