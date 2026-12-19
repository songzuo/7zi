import { NextRequest, NextResponse } from 'next/server'
/**
 * API Route: Notifications (single item)
 * Endpoint: /api/notifications/[id]
 * Methods: GET, PATCH, DELETE
 *
 * ⚠️ 认证逻辑与 `src/app/api/notifications/route.ts` **同步**，如需修改请两处一起改
 *    （`resolveAuthenticatedUserId` 为有意复制，避免与其它并行子代理抢同一文件）。
 *
 * 通知是「每个用户自己的」资源 —— 身份一律以已验证的令牌为准，
 * 请求体里的 user_id 直接丢弃（防越权 / IDOR）。
 * 他人的通知 id 一律返回 404，不泄露其存在性。
 */

import {
  initializeNotificationsTable,
  getNotification,
  updateNotification,
  deleteNotification,
  isValidNotificationStatus,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { logger } from '@/lib/logger'
import { NotificationStatus } from '@/types/notifications'

// ============================================================================
// Constants
// ============================================================================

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
 *
 * ⚠️ 与 src/app/api/notifications/route.ts 同步，如需修改请两处一起改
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
// Body validation
// ============================================================================

interface UpdateNotificationBody {
  status?: NotificationStatus
  title?: string
  content?: string
  metadata?: Record<string, unknown>
}

type ValidationResult =
  | { ok: true; value: UpdateNotificationBody }
  | { ok: false; field: string }

/**
 * 校验 PATCH body。
 *
 * 规则（全部可选，但至少要给一个可更新字段）：
 * - status：必须是合法 NotificationStatus
 * - title：必须是非空字符串
 * - content：必须是字符串（可为空串）
 * - metadata：必须是普通对象（不能是数组 / 原始值）
 *
 * **user_id 不在这里校验也不使用** —— 一律以令牌主体为准。
 */
function validateUpdateBody(body: unknown): ValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, field: 'body' }
  }

  const input = body as Record<string, unknown>
  const value: UpdateNotificationBody = {}
  let hasUpdate = false

  if (input.status !== undefined && input.status !== null) {
    if (!isValidNotificationStatus(input.status)) {
      return { ok: false, field: 'status' }
    }
    value.status = input.status
    hasUpdate = true
  }

  if (input.title !== undefined && input.title !== null) {
    if (typeof input.title !== 'string' || input.title.trim() === '') {
      return { ok: false, field: 'title' }
    }
    value.title = input.title
    hasUpdate = true
  }

  if (input.content !== undefined && input.content !== null) {
    if (typeof input.content !== 'string') {
      return { ok: false, field: 'content' }
    }
    value.content = input.content
    hasUpdate = true
  }

  if (input.metadata !== undefined && input.metadata !== null) {
    if (typeof input.metadata !== 'object' || Array.isArray(input.metadata)) {
      return { ok: false, field: 'metadata' }
    }
    value.metadata = input.metadata as Record<string, unknown>
    hasUpdate = true
  }

  if (!hasUpdate) {
    return { ok: false, field: 'body' }
  }

  return { ok: true, value }
}

// ============================================================================
// GET /api/notifications/[id]
// ============================================================================

/**
 * 取单条通知。
 *
 * - 认证同列表接口（401 / 403）
 * - 记录不存在或不属于当前用户 → 404 `{ error: 'Notification not found' }`
 * - 成功 → 200，返回 Notification 对象本身
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureDatabaseInitialized()

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    const { id } = await params
    if (!id) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 })
    }

    const notification = await getNotification(id, userId)
    if (!notification) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 })
    }

    return NextResponse.json(notification)
  } catch (error) {
    logger.error('Failed to get notification', error, { category: 'api' })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ============================================================================
// PATCH /api/notifications/[id]
// ============================================================================

/**
 * 更新单条通知（部分更新）。
 *
 * - 认证同 GET（401 / 403）
 * - body 非法 JSON / 非对象 / 数组 / 无可更新字段 / 字段类型非法 → 400
 * - 记录不存在或不属于当前用户 → 404
 * - **user_id 一律取令牌主体**，请求体里的 user_id 被完全忽略
 * - 成功 → 200，返回更新后的 Notification 对象本身
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureDatabaseInitialized()

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    const { id } = await params
    if (!id) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { error: 'Invalid request body: body must be valid JSON' },
        { status: 400 }
      )
    }

    const validated = validateUpdateBody(body)
    if (!validated.ok) {
      return NextResponse.json(
        { error: `Invalid value for field: ${validated.field}` },
        { status: 400 }
      )
    }

    // 防越权：user_id 只来自令牌主体（DB 层再按 user_id 过滤一次）
    const updated = await updateNotification(id, userId, validated.value)
    if (!updated) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 })
    }

    return NextResponse.json(updated)
  } catch (error) {
    logger.error('Failed to update notification', error, { category: 'api' })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ============================================================================
// DELETE /api/notifications/[id]
// ============================================================================

/**
 * 删除单条通知。
 *
 * - 认证同 GET（401 / 403）
 * - 记录不存在或不属于当前用户 → 404
 * - 成功 → 200 `{ success: true }`
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureDatabaseInitialized()

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    const { id } = await params
    if (!id) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 })
    }

    const deleted = await deleteNotification(id, userId)
    if (!deleted) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    logger.error('Failed to delete notification', error, { category: 'api' })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
