/**
 * Notifications Database Module (R291-C)
 *
 * 为 `GET/POST /api/notifications` 提供 SQLite 持久化层。
 *
 * 设计要点：
 * - **所有查询一律按 user_id 过滤** —— 通知是「每个用户自己的」资源，
 *   任何一条 SQL 漏掉 user_id 条件都会变成越权读取（IDOR）。
 * - metadata 以 JSON 字符串落库；读出时解析，解析失败降级为 `{}`，
 *   不因为一条脏数据让整个列表接口 500。
 * - 时间戳统一 ISO 8601 字符串（与前端 `new Date().toISOString()` 对齐）。
 */

import { randomUUID } from 'node:crypto'

import { getDatabaseAsync } from './connection'
import { logger } from '../logger'
import {
  Notification,
  NotificationPriority,
  NotificationStatus,
  NotificationType,
} from '@/types/notifications'

// ============================================================================
// Types
// ============================================================================

/** 数据库行（metadata / 枚举字段为字符串，可能与 TS 枚举不完全一致）。 */
interface NotificationRow {
  id: string
  user_id: string
  type: string
  title: string
  content: string
  priority: string
  status: string
  group_id: string | null
  related_id: string | null
  related_type: string | null
  metadata: string | null
  created_at: string
  updated_at: string
  read_at: string | null
}

/** 创建通知时的输入（user_id 必填 —— 由调用方保证来自已验证的令牌主体）。 */
export interface CreateNotificationInput {
  user_id: string
  type: NotificationType | string
  title: string
  content: string
  priority?: NotificationPriority | string
  group_id?: string | null
  related_id?: string | null
  related_type?: string | null
  metadata?: Record<string, unknown> | null
}

/** 列表查询选项。 */
export interface ListNotificationsOptions {
  limit: number
  offset: number
  status?: NotificationStatus | string
  type?: NotificationType | string
  priority?: NotificationPriority | string
  search?: string
}

/** 列表查询结果。 */
export interface ListNotificationsResult {
  notifications: Notification[]
  total: number
}

// ============================================================================
// Constants
// ============================================================================

const VALID_TYPES = new Set<string>(Object.values(NotificationType))
const VALID_PRIORITIES = new Set<string>(Object.values(NotificationPriority))
const VALID_STATUSES = new Set<string>(Object.values(NotificationStatus))

export function isValidNotificationType(value: unknown): value is NotificationType {
  return typeof value === 'string' && VALID_TYPES.has(value)
}

export function isValidNotificationPriority(value: unknown): value is NotificationPriority {
  return typeof value === 'string' && VALID_PRIORITIES.has(value)
}

/**
 * 转义 LIKE 模式中的通配符，使其按字面量匹配。
 *
 * % -> \%, _ -> \_, \ -> \\ （必须先转义反斜杠本身）。
 * 配合 SQL 里的 ESCAPE '\' 使用。
 */
function escapeLikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

export function isValidNotificationStatus(value: unknown): value is NotificationStatus {
  return typeof value === 'string' && VALID_STATUSES.has(value)
}

// ============================================================================
// Row mapping
// ============================================================================

/**
 * metadata 解析：非法 JSON / 非对象 → `{}`。
 * 单条脏数据不应该让整个列表接口挂掉。
 */
function parseMetadata(raw: string | null): Record<string, unknown> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return {}
  } catch {
    return {}
  }
}

function rowToNotification(row: NotificationRow): Notification {
  const notification: Notification = {
    id: row.id,
    user_id: row.user_id,
    type: row.type as NotificationType,
    title: row.title,
    content: row.content,
    priority: row.priority as NotificationPriority,
    status: row.status as NotificationStatus,
    metadata: parseMetadata(row.metadata),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }

  if (row.group_id) notification.group_id = row.group_id
  if (row.related_id) notification.related_id = row.related_id
  if (row.related_type) notification.related_type = row.related_type
  if (row.read_at) notification.read_at = row.read_at

  return notification
}

// ============================================================================
// Schema
// ============================================================================

/**
 * 初始化 notifications 表与索引。
 *
 * 幂等（CREATE TABLE IF NOT EXISTS），可在每次请求前安全调用。
 */
export async function initializeNotificationsTable(): Promise<void> {
  try {
    const db = await getDatabaseAsync()

    db.exec(`
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'normal',
        status TEXT NOT NULL DEFAULT 'unread',
        group_id TEXT,
        related_id TEXT,
        related_type TEXT,
        metadata TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        read_at TEXT
      )
    `)

    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id)')
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_status ON notifications(status)')
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at)'
    )

    logger.info('Notifications table initialized', { category: 'db' })
  } catch (error) {
    logger.error('Failed to initialize notifications table', { category: 'db', error })
    throw error
  }
}

// ============================================================================
// CRUD
// ============================================================================

/**
 * 创建一条通知。
 *
 * user_id 由调用方（已验证的令牌主体）提供 —— 本层不做越权判断，
 * 但会拒绝空 user_id，避免产生「无主」脏数据。
 */
export async function createNotification(input: CreateNotificationInput): Promise<Notification> {
  if (!input || !input.user_id || typeof input.user_id !== 'string') {
    throw new Error('user_id is required to create a notification')
  }

  const db = await getDatabaseAsync()

  const id = randomUUID()
  const now = new Date().toISOString()
  const priority = isValidNotificationPriority(input.priority)
    ? input.priority
    : NotificationPriority.NORMAL
  const metadata =
    input.metadata && typeof input.metadata === 'object' ? JSON.stringify(input.metadata) : null

  db.exec(
    `INSERT INTO notifications (
      id, user_id, type, title, content, priority, status,
      group_id, related_id, related_type, metadata,
      created_at, updated_at, read_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.user_id,
      String(input.type),
      input.title,
      input.content ?? '',
      priority,
      NotificationStatus.UNREAD,
      input.group_id ?? null,
      input.related_id ?? null,
      input.related_type ?? null,
      metadata,
      now,
      now,
      null,
    ]
  )

  logger.info('Notification created', { category: 'db', notificationId: id, userId: input.user_id })

  const created = await getNotification(id, input.user_id)
  if (!created) {
    throw new Error('Failed to retrieve created notification')
  }
  return created
}

/**
 * 列出某用户的通知（分页 + 过滤）。
 *
 * `total` 是**过滤后**的总数（与当前页的数据集一致）。
 */
export async function listNotifications(
  userId: string,
  opts: ListNotificationsOptions
): Promise<ListNotificationsResult> {
  if (!userId) return { notifications: [], total: 0 }

  const db = await getDatabaseAsync()

  const limit = Number.isFinite(opts?.limit) ? Math.max(0, Math.trunc(opts.limit)) : 20
  const offset = Number.isFinite(opts?.offset) ? Math.max(0, Math.trunc(opts.offset)) : 0

  const where: string[] = ['user_id = ?']
  const params: unknown[] = [userId]

  if (opts?.status && VALID_STATUSES.has(String(opts.status))) {
    where.push('status = ?')
    params.push(opts.status)
  }
  if (opts?.type && VALID_TYPES.has(String(opts.type))) {
    where.push('type = ?')
    params.push(opts.type)
  }
  if (opts?.priority && VALID_PRIORITIES.has(String(opts.priority))) {
    where.push('priority = ?')
    params.push(opts.priority)
  }
  if (opts?.search && typeof opts.search === 'string' && opts.search.trim() !== '') {
    // 转义 LIKE 通配符：% / _ / \ 必须按字面量匹配（配合 ESCAPE '\'）
    where.push("(title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')")
    const pattern = `%${escapeLikePattern(opts.search.trim())}%`
    params.push(pattern, pattern)
  }

  const whereSql = ` WHERE ${where.join(' AND ')}`

  const countRows = db.queryRows<{ c: number }>(
    `SELECT COUNT(*) AS c FROM notifications${whereSql}`,
    params
  )
  const total = Number(countRows?.[0]?.c ?? 0)

  const rows = db.queryRows<NotificationRow>(
    `SELECT * FROM notifications${whereSql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  )

  const notifications = (rows ?? []).map(rowToNotification)
  return { notifications, total }
}

/**
 * 按 id 取单条通知 —— **必须**同时匹配 user_id（防越权）。
 */
export async function getNotification(id: string, userId: string): Promise<Notification | null> {
  if (!id || !userId) return null

  const db = await getDatabaseAsync()
  const rows = db.queryRows<NotificationRow>(
    'SELECT * FROM notifications WHERE id = ? AND user_id = ?',
    [id, userId]
  )

  if (!rows || rows.length === 0) return null
  return rowToNotification(rows[0])
}

/**
 * 单条通知的可更新字段（只有这些字段允许被 PATCH）。
 */
export interface UpdateNotificationInput {
  title?: string
  content?: string
  status?: NotificationStatus | string
  metadata?: Record<string, unknown> | null
}

/**
 * 更新一条通知 —— **必须**同时匹配 user_id（防越权）。
 *
 * - 只更新传入的字段（未传入的字段保持原值）
 * - `status` 改为 `read` 时自动写入 `read_at`
 * - `status` 改为 `unread` / `archived` 时清空 `read_at`（与批量层语义一致）
 * - 始终刷新 `updated_at`
 * - 记录不存在 / 不属于该用户 → 返回 null
 */
export async function updateNotification(
  id: string,
  userId: string,
  updates: UpdateNotificationInput
): Promise<Notification | null> {
  if (!id || !userId) return null

  const db = await getDatabaseAsync()
  const now = new Date().toISOString()

  const sets: string[] = []
  const params: unknown[] = []

  if (updates && typeof updates.title === 'string') {
    sets.push('title = ?')
    params.push(updates.title)
  }

  if (updates && typeof updates.content === 'string') {
    sets.push('content = ?')
    params.push(updates.content)
  }

  if (updates && isValidNotificationStatus(updates.status)) {
    sets.push('status = ?')
    params.push(updates.status)
    if (updates.status === NotificationStatus.READ) {
      sets.push('read_at = ?')
      params.push(now)
    } else {
      // 与批量层 bulkMarkNotifications 语义对齐：
      // unread / archived 一律清空 read_at（不再是已读态）
      sets.push('read_at = NULL')
    }
  }

  if (updates && updates.metadata !== undefined) {
    const metadata =
      updates.metadata && typeof updates.metadata === 'object' && !Array.isArray(updates.metadata)
        ? JSON.stringify(updates.metadata)
        : null
    sets.push('metadata = ?')
    params.push(metadata)
  }

  if (sets.length === 0) {
    // 没有可更新的字段 —— 什么都不改，直接回读
    return getNotification(id, userId)
  }

  sets.push('updated_at = ?')
  params.push(now)

  const result = db.exec(
    `UPDATE notifications SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`,
    [...params, id, userId]
  )

  if ((result?.changes ?? 0) === 0) return null

  return getNotification(id, userId)
}

/**
 * 标记为已读。返回 true 表示确实改动了这条通知（此前未读且属于该用户）。
 */
export async function markNotificationRead(id: string, userId: string): Promise<boolean> {
  if (!id || !userId) return false

  const db = await getDatabaseAsync()
  const now = new Date().toISOString()
  const result = db.exec(
    `UPDATE notifications SET status = ?, read_at = ?, updated_at = ?
     WHERE id = ? AND user_id = ? AND status != ?`,
    [NotificationStatus.READ, now, now, id, userId, NotificationStatus.READ]
  )
  return (result?.changes ?? 0) > 0
}

/**
 * 删除一条通知 —— **必须**同时匹配 user_id（防越权）。
 */
export async function deleteNotification(id: string, userId: string): Promise<boolean> {
  if (!id || !userId) return false

  const db = await getDatabaseAsync()
  const result = db.exec('DELETE FROM notifications WHERE id = ? AND user_id = ?', [id, userId])
  return (result?.changes ?? 0) > 0
}

// ============================================================================
// Bulk operations (R299-B)
// ============================================================================

/** 批量操作的最大 id 数量（防呆上限，避免一次请求拉平整表）。 */
export const BULK_NOTIFICATION_LIMIT = 100

/**
 * 把 id 数组转成 `?,?,?` 形式的占位符（供 IN 子句使用）。
 */
function toPlaceholders(count: number): string {
  return new Array(count).fill('?').join(',')
}

/**
 * 查询一批 id 中**确实属于该用户**的 id（防越权的第一道闸）。
 *
 * 批量接口需要「逐条报告命中与否」，所以先取出归属集合，
 * 再据此计算 affected / 每条 ok —— 而不是只看 UPDATE 的总行数。
 */
export async function findOwnedNotificationIds(
  ids: string[],
  userId: string
): Promise<string[]> {
  if (!Array.isArray(ids) || ids.length === 0 || !userId) return []

  const unique = Array.from(new Set(ids.filter(id => typeof id === 'string' && id !== '')))
  if (unique.length === 0) return []

  const db = await getDatabaseAsync()
  const rows = db.queryRows<{ id: string }>(
    `SELECT id FROM notifications WHERE user_id = ? AND id IN (${toPlaceholders(unique.length)})`,
    [userId, ...unique]
  )

  return (rows ?? []).map(row => row.id)
}

/**
 * 批量更新通知状态 —— **必须**同时匹配 user_id（防越权）。
 *
 * - `status` 为 `read` → 写入 `read_at`（已读过的保留原时间）
 * - `status` 为 `unread` / `archived` → `read_at` 置 NULL（不再是已读态）
 * - 始终刷新 `updated_at`
 * - 返回**实际更新到的行数**（只统计属于该用户的行）
 */
export async function bulkMarkNotifications(
  ids: string[],
  userId: string,
  status: NotificationStatus | string
): Promise<number> {
  if (!Array.isArray(ids) || ids.length === 0 || !userId) return 0
  if (!isValidNotificationStatus(status)) return 0

  const unique = Array.from(new Set(ids.filter(id => typeof id === 'string' && id !== '')))
  if (unique.length === 0) return 0

  const db = await getDatabaseAsync()
  const now = new Date().toISOString()

  let sql: string
  let params: unknown[]

  if (status === NotificationStatus.READ) {
    // COALESCE：已经读过的通知保留最初的 read_at，不要被批量操作改写
    sql =
      `UPDATE notifications SET status = ?, read_at = COALESCE(read_at, ?), updated_at = ? ` +
      `WHERE user_id = ? AND id IN (${toPlaceholders(unique.length)})`
    params = [status, now, now, userId, ...unique]
  } else {
    // unread / archived —— 清空 read_at
    sql =
      `UPDATE notifications SET status = ?, read_at = NULL, updated_at = ? ` +
      `WHERE user_id = ? AND id IN (${toPlaceholders(unique.length)})`
    params = [status, now, userId, ...unique]
  }

  const result = db.exec(sql, params)
  return result?.changes ?? 0
}

/**
 * 批量删除通知 —— **必须**同时匹配 user_id（防越权）。
 *
 * 返回实际删除的行数（只统计属于该用户的行）。
 */
export async function bulkDeleteNotifications(ids: string[], userId: string): Promise<number> {
  if (!Array.isArray(ids) || ids.length === 0 || !userId) return 0

  const unique = Array.from(new Set(ids.filter(id => typeof id === 'string' && id !== '')))
  if (unique.length === 0) return 0

  const db = await getDatabaseAsync()
  const result = db.exec(
    `DELETE FROM notifications WHERE user_id = ? AND id IN (${toPlaceholders(unique.length)})`,
    [userId, ...unique]
  )
  return result?.changes ?? 0
}

/**
 * 统计某用户的通知数量（按状态 / 类型 / 优先级分组）。
 */
export async function getNotificationStats(userId: string): Promise<NotificationStatsShape> {
  const empty: NotificationStatsShape = { total: 0, unread: 0, by_type: {}, by_priority: {} }
  if (!userId) return empty

  const db = await getDatabaseAsync()

  const totalRows = db.queryRows<{ c: number }>(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ?',
    [userId]
  )
  const unreadRows = db.queryRows<{ c: number }>(
    'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND status = ?',
    [userId, NotificationStatus.UNREAD]
  )

  const typeRows = db.queryRows<{ type: string; c: number }>(
    'SELECT type, COUNT(*) AS c FROM notifications WHERE user_id = ? GROUP BY type',
    [userId]
  )
  const priorityRows = db.queryRows<{ priority: string; c: number }>(
    'SELECT priority, COUNT(*) AS c FROM notifications WHERE user_id = ? GROUP BY priority',
    [userId]
  )

  const by_type: Record<string, number> = {}
  for (const row of typeRows ?? []) {
    by_type[row.type] = Number(row.c ?? 0)
  }

  const by_priority: Record<string, number> = {}
  for (const row of priorityRows ?? []) {
    by_priority[row.priority] = Number(row.c ?? 0)
  }

  return {
    total: Number(totalRows?.[0]?.c ?? 0),
    unread: Number(unreadRows?.[0]?.c ?? 0),
    by_type,
    by_priority,
  }
}

/**
 * 与 `NotificationStats` 同构的结构（by_type / by_priority 的键为枚举值）。
 */
export interface NotificationStatsShape {
  total: number
  unread: number
  by_type: Record<string, number>
  by_priority: Record<string, number>
}
