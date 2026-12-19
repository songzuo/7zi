import { NextRequest, NextResponse } from 'next/server'
/**
 * API Route: Notifications
 * Endpoint: /api/notifications
 * Methods: GET, POST
 *
 * 通知是「每个用户自己的」资源 —— 身份一律以已验证的令牌为准，
 * 请求体里的 user_id 直接丢弃（防越权 / IDOR）。
 */

import {
  initializeNotificationsTable,
  createNotification,
  listNotifications,
  getNotificationStats,
  isValidNotificationType,
  isValidNotificationPriority,
  isValidNotificationStatus,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { logger } from '@/lib/logger'
import {
  API_MAX_LIMIT,
  API_MAX_OFFSET,
  parseBoundedIntParam,
} from '@/lib/api/pagination'
import {
  NotificationListResponse,
  NotificationPriority,
  NotificationType,
} from '@/types/notifications'

// ============================================================================
// Constants
// ============================================================================

const DEFAULT_PER_PAGE = 20
const DEFAULT_PAGE = 1
/** page 上限（防止 page*per_page 溢出成天文数字）。 */
const MAX_PAGE = 100_000

// Initialize database table on first request
let dbInitialized = false

async function ensureDatabaseInitialized() {
  if (!dbInitialized) {
    await initializeNotificationsTable()
    dbInitialized = true
  }
}

// ============================================================================
// Auth
// ============================================================================

/**
 * 解析当前登录用户 ID。
 *
 * 令牌来源（优先级从高到低）：
 *   1. `Authorization: Bearer <token>` —— API 客户端 / 脚本
 *   2. `auth_token` cookie —— 浏览器端登录态
 *
 * - 无令牌 → 401
 * - 令牌无效 → 401
 * - agent 令牌（payload.type === 'agent'，无 sub）→ 403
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

// ============================================================================
// GET /api/notifications
// ============================================================================

/**
 * 列出当前用户的通知。
 *
 * Query params:
 *   page      (default 1)
 *   per_page  (default 20, max API_MAX_LIMIT=1000)
 *   offset    (可选, max API_MAX_OFFSET=100000) —— 显式给出时优先于 page
 *   status / type / priority —— 非法枚举值忽略（不报错）
 *   search    —— title + content LIKE
 *
 * 非法分页参数一律**回退默认值**（不返回 400），非法枚举过滤值一律**忽略**。
 */
export async function GET(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    const { searchParams } = new URL(request.url)

    const page = parseBoundedIntParam(searchParams.get('page'), {
      defaultValue: DEFAULT_PAGE,
      min: 1,
      max: MAX_PAGE,
    })
    const perPage = parseBoundedIntParam(searchParams.get('per_page'), {
      defaultValue: DEFAULT_PER_PAGE,
      min: 1,
      max: API_MAX_LIMIT,
    })

    const rawOffset = searchParams.get('offset')
    const offset =
      rawOffset === null
        ? Math.min(API_MAX_OFFSET, Math.max(0, (page - 1) * perPage))
        : parseBoundedIntParam(rawOffset, {
            defaultValue: 0,
            min: 0,
            max: API_MAX_OFFSET,
          })

    // 过滤：非法枚举值一律忽略（不报错、不 400）
    const rawStatus = searchParams.get('status')
    const rawType = searchParams.get('type')
    const rawPriority = searchParams.get('priority')
    const rawSearch = searchParams.get('search')

    const status = isValidNotificationStatus(rawStatus) ? rawStatus : undefined
    const type = isValidNotificationType(rawType) ? rawType : undefined
    const priority = isValidNotificationPriority(rawPriority) ? rawPriority : undefined
    const search = rawSearch && rawSearch.trim() !== '' ? rawSearch.trim() : undefined

    const { notifications, total } = await listNotifications(userId, {
      limit: perPage,
      offset,
      status,
      type,
      priority,
      search,
    })

    let unreadCount = 0
    try {
      const stats = await getNotificationStats(userId)
      unreadCount = stats?.unread ?? 0
    } catch (error) {
      // 统计失败不应让整个列表挂掉 —— 未读数降级为 0 并记录日志
      logger.error('Failed to load notification stats', error, {
        category: 'api',
        userId,
      })
    }

    const totalPages = perPage > 0 ? Math.ceil(total / perPage) : 0

    const response: NotificationListResponse = {
      notifications,
      meta: {
        total,
        unread_count: unreadCount,
        page,
        per_page: perPage,
        total_pages: totalPages,
      },
    }

    return NextResponse.json(response)
  } catch (error) {
    logger.error('Failed to list notifications', error, { category: 'api' })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ============================================================================
// POST /api/notifications
// ============================================================================

interface CreateNotificationBody {
  type: NotificationType
  title: string
  content: string
  priority?: NotificationPriority
  group_id?: string | null
  related_id?: string | null
  related_type?: string | null
  metadata?: Record<string, unknown> | null
}

type ValidationResult =
  | { ok: true; value: CreateNotificationBody }
  | { ok: false; field: string }

/**
 * 校验 POST body。
 *
 * 规则：
 * - type：必须是合法 NotificationType
 * - title：必须是非空字符串
 * - content：必须是字符串（可为空串）
 * - priority：可选，给了就必须是合法 NotificationPriority
 * - group_id / related_id / related_type：可选，必须是字符串或 null
 * - metadata：可选，必须是普通对象（不能是数组/原始值）
 *
 * **user_id 不在这里校验也不使用** —— 一律以令牌主体为准。
 */
function validateCreateBody(body: unknown): ValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, field: 'body' }
  }

  const input = body as Record<string, unknown>

  if (!isValidNotificationType(input.type)) {
    return { ok: false, field: 'type' }
  }

  if (typeof input.title !== 'string' || input.title.trim() === '') {
    return { ok: false, field: 'title' }
  }

  let content = ''
  if (input.content !== undefined && input.content !== null) {
    if (typeof input.content !== 'string') {
      return { ok: false, field: 'content' }
    }
    content = input.content
  }

  let priority: NotificationPriority | undefined
  if (input.priority !== undefined && input.priority !== null) {
    if (!isValidNotificationPriority(input.priority)) {
      return { ok: false, field: 'priority' }
    }
    priority = input.priority
  }

  const optionalStrings: Array<'group_id' | 'related_id' | 'related_type'> = [
    'group_id',
    'related_id',
    'related_type',
  ]
  const stringValues: Partial<Record<'group_id' | 'related_id' | 'related_type', string | null>> = {}
  for (const field of optionalStrings) {
    const value = input[field]
    if (value === undefined) continue
    if (value === null) {
      stringValues[field] = null
      continue
    }
    if (typeof value !== 'string') {
      return { ok: false, field }
    }
    stringValues[field] = value
  }

  let metadata: Record<string, unknown> | null = null
  if (input.metadata !== undefined && input.metadata !== null) {
    if (
      typeof input.metadata !== 'object' ||
      Array.isArray(input.metadata)
    ) {
      return { ok: false, field: 'metadata' }
    }
    metadata = input.metadata as Record<string, unknown>
  }

  return {
    ok: true,
    value: {
      type: input.type,
      title: input.title,
      content,
      priority,
      group_id: stringValues.group_id ?? null,
      related_id: stringValues.related_id ?? null,
      related_type: stringValues.related_type ?? null,
      metadata,
    },
  }
}

/**
 * 创建一条通知。
 *
 * - 认证同 GET（401 / 403）
 * - body 校验失败 → 400（错误信息指明字段名）
 * - **user_id 一律取令牌主体**，请求体里的 user_id 被完全忽略
 * - 成功 → 201，返回 Notification 对象本身
 */
export async function POST(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid request body: body must be valid JSON' }, { status: 400 })
    }

    const validated = validateCreateBody(body)
    if (!validated.ok) {
      return NextResponse.json(
        { error: `Invalid value for field: ${validated.field}` },
        { status: 400 }
      )
    }

    // 防越权：user_id 只来自令牌主体
    const notification = await createNotification({
      user_id: userId,
      type: validated.value.type,
      title: validated.value.title,
      content: validated.value.content,
      priority: validated.value.priority,
      group_id: validated.value.group_id ?? null,
      related_id: validated.value.related_id ?? null,
      related_type: validated.value.related_type ?? null,
      metadata: validated.value.metadata ?? null,
    })

    return NextResponse.json(notification, { status: 201 })
  } catch (error) {
    logger.error('Failed to create notification', error, { category: 'api' })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
