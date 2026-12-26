import { NextRequest, NextResponse } from 'next/server'
/**
 * API Route: Notifications — bulk operations
 * Endpoint: /api/notifications/bulk
 * Methods: POST
 *
 * 通知是「每个用户自己的」资源 —— 身份一律以已验证的令牌为准，
 * 请求体里的 user_id 直接丢弃（防越权 / IDOR）。
 *
 * 认证逻辑复用共享实现 `src/lib/auth/resolve-authenticated-user.ts`
 * （与 /api/user/settings、/api/user/avatar 及 notifications 其余路由同一份口径）。
 */

import { resolveAuthenticatedUserId } from '@/lib/auth/resolve-authenticated-user'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'
import {
  initializeNotificationsTable,
  findOwnedNotificationIds,
  bulkMarkNotifications,
  bulkDeleteNotifications,
  BULK_NOTIFICATION_LIMIT,
} from '@/lib/db/notifications'
import { BulkNotificationAction, NotificationStatus } from '@/types/notifications'

// ============================================================================
// Constants
// ============================================================================

/** Initialize database table on first request */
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

/** 合法的批量操作（与 `BulkNotificationAction['action']` 一致）。 */
const BULK_ACTIONS = new Set<string>([
  'mark_read',
  'mark_unread',
  'archive',
  'delete',
])

/** action → 目标状态（delete 走删除分支，无状态映射）。 */
const ACTION_TO_STATUS: Record<
  Exclude<BulkNotificationAction['action'], 'delete'>,
  NotificationStatus
> = {
  mark_read: NotificationStatus.READ,
  mark_unread: NotificationStatus.UNREAD,
  archive: NotificationStatus.ARCHIVED,
}

type ValidationResult =
  | { ok: true; value: BulkNotificationAction }
  | { ok: false; field: string }

/**
 * 校验 POST body。
 *
 * 规则：
 * - body 必须是**非数组对象**
 * - `notification_ids`：必须是非空字符串数组，且长度 ≤ BULK_NOTIFICATION_LIMIT(100)
 * - `action`：必须是 `mark_read` / `mark_unread` / `archive` / `delete` 之一
 *
 * **user_id 不在这里校验也不使用** —— 一律以令牌主体为准。
 */
function validateBulkBody(body: unknown): ValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, field: 'body' }
  }

  const input = body as Record<string, unknown>

  const rawIds = input.notification_ids
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return { ok: false, field: 'notification_ids' }
  }
  if (rawIds.length > BULK_NOTIFICATION_LIMIT) {
    return { ok: false, field: 'notification_ids' }
  }
  for (const id of rawIds) {
    if (typeof id !== 'string' || id.trim() === '') {
      return { ok: false, field: 'notification_ids' }
    }
  }

  const action = input.action
  if (typeof action !== 'string' || !BULK_ACTIONS.has(action)) {
    return { ok: false, field: 'action' }
  }

  return {
    ok: true,
    value: {
      // 去重但保持请求顺序 —— 响应里的 results 与请求里的 ids 一一对应
      notification_ids: Array.from(new Set(rawIds as string[])),
      action: action as BulkNotificationAction['action'],
    },
  }
}

// ============================================================================
// POST /api/notifications/bulk
// ============================================================================

/**
 * 批量操作通知。
 *
 * - 认证同列表接口（401 / 403）
 * - body 非法 JSON / 非对象 / 数组 / 字段非法 → 400（错误信息指明字段名）
 * - **user_id 一律取令牌主体**，请求体里的 user_id 被完全忽略
 * - 每条 id 单独报告是否命中（不存在或不属于当前用户 → ok:false）
 * - 成功 → 200 `{ success, action, results, affected }`
 */
export async function POST(request: NextRequest) {
  try {
    await ensureDatabaseInitialized()

    const auth = await resolveAuthenticatedUserId(request)
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }
    const userId = auth.userId

    const json = await readJsonBody<unknown>(request)
    if (!json.ok) {
      return NextResponse.json(
        { error: 'Invalid request body: body must be valid JSON' },
        { status: 400 }
      )
    }
    const body = json.data

    const validated = validateBulkBody(body)
    if (!validated.ok) {
      return NextResponse.json(
        { error: `Invalid value for field: ${validated.field}` },
        { status: 400 }
      )
    }

    const ids = validated.value.notification_ids
    const action = validated.value.action

    // 防越权第一道闸：只保留确实属于当前用户的 id。
    // 不属于当前用户 / 不存在的 id 在这里就被剔除，后续 SQL 再带一次 user_id 条件。
    const ownedIds = await findOwnedNotificationIds(ids, userId)
    const ownedSet = new Set(ownedIds)

    let affected = 0
    if (action === 'delete') {
      affected = await bulkDeleteNotifications(ownedIds, userId)
    } else {
      affected = await bulkMarkNotifications(ownedIds, userId, ACTION_TO_STATUS[action])
    }

    const results = ids.map(id => ({ id, ok: ownedSet.has(id) }))

    logger.info('Bulk notification action applied', {
      category: 'api',
      userId,
      action,
      requested: ids.length,
      affected,
    })

    return NextResponse.json({
      success: true,
      action,
      results,
      affected,
    })
  } catch (error) {
    logger.error('Failed to apply bulk notification action', error, { category: 'api' })
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
