import { NextRequest, NextResponse } from 'next/server'
/**
 * API Route: Notifications (single item)
 * Endpoint: /api/notifications/[id]
 * Methods: GET, PATCH, DELETE
 *
 * 认证逻辑复用共享实现 `src/lib/auth/resolve-authenticated-user.ts`
 * （与 /api/user/settings、/api/user/avatar 及 notifications 其余路由同一份口径）。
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
import { resolveAuthenticatedUserId } from '@/lib/auth/resolve-authenticated-user'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'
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
//
// 鉴权统一走共享实现 `src/lib/auth/resolve-authenticated-user.ts`
// （与 /api/user/settings、/api/user/avatar、以及 notifications 其余路由共用同一份口径）：
//   1. `Authorization: Bearer <token>` —— API 客户端 / 脚本
//   2. `auth_token` cookie —— 浏览器端登录态
//   - 无令牌 → 401 / 令牌无效 → 401 / agent 令牌 → 403
// 本文件不再持有本地副本，改动鉴权口径请改共享模块。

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

    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: 'Invalid request body: body must be valid JSON' },
        { status: 400 }
      )
    }
    const body = json.data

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
