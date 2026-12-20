/**
 * Notification API Client (R300-C)
 *
 * 类型安全的前端 API 客户端层，封装 `/api/notifications` 全套端点：
 *
 * - `fetchNotifications(params?)`   → GET    /api/notifications
 * - `createNotification(payload)`   → POST   /api/notifications
 * - `updateNotification(id, upd)`   → PATCH  /api/notifications/[id]
 * - `deleteNotification(id)`        → DELETE /api/notifications/[id]
 * - `bulkNotificationAction(ids, a)`→ POST   /api/notifications/bulk
 *
 * 设计约束：
 * 1. **身份只走 cookie** —— `credentials: 'include'`，服务端以 `auth_token`
 *    cookie（或 Bearer 头）解析主体，客户端**永不**发送 `user_id`。
 * 2. **统一错误语义** —— 非 2xx 抛 `NotificationApiError`（带 `status` 与
 *    服务端 `error` 文案）；网络异常（fetch reject / 响应体不可解析）同样归一化
 *    成 `NotificationApiError`（`status = 0`），**不泄漏原始异常类型**。
 * 3. **本层不引入 React** —— 纯函数式客户端，组件层接线留待后续轮次。
 */

import type {
  Notification,
  NotificationListResponse,
  NotificationPriority,
  NotificationStatus,
  NotificationType,
} from '@/types/notifications'

// ============================================================================
// Errors
// ============================================================================

/**
 * 通知 API 的统一错误类型。
 *
 * - `status`：HTTP 状态码；**网络层失败**（fetch reject / 响应体损坏）时为 `0`。
 * - `error`：服务端返回的 `error` 文案；无文案时回退为按 status 生成的兜底文案。
 * - `cause`：原始异常（仅作诊断用），调用方**不应**依赖它的具体类型。
 */
export class NotificationApiError extends Error {
  readonly status: number
  readonly error: string
  readonly cause?: unknown

  constructor(status: number, error: string, cause?: unknown) {
    super(error)
    this.name = 'NotificationApiError'
    this.status = status
    this.error = error
    this.cause = cause
    // 继承 Error 的原型链（TS target es5 下需要这一步）
    Object.setPrototypeOf(this, NotificationApiError.prototype)
  }

  /** 网络层失败（无 HTTP 响应）。 */
  get isNetworkError(): boolean {
    return this.status === 0
  }
}

// ============================================================================
// Types
// ============================================================================

/** GET /api/notifications 的查询参数（全部可选，非法枚举服务端会忽略）。 */
export interface FetchNotificationsParams {
  page?: number
  per_page?: number
  offset?: number
  status?: NotificationStatus
  type?: NotificationType
  priority?: NotificationPriority
  search?: string
}

/**
 * POST /api/notifications 的请求体。
 *
 * **不含 user_id** —— 主体一律由服务端从令牌/cookie 推导。
 */
export interface CreateNotificationPayload {
  type: NotificationType
  title: string
  content: string
  priority?: NotificationPriority
  group_id?: string | null
  related_id?: string | null
  related_type?: string | null
  metadata?: Record<string, unknown> | null
}

/**
 * PATCH /api/notifications/[id] 的请求体（部分更新，至少一个字段）。
 *
 * **不含 user_id**。
 */
export interface UpdateNotificationPayload {
  status?: NotificationStatus
  title?: string
  content?: string
  metadata?: Record<string, unknown>
}

/** 批量操作类型 —— 与 `BulkNotificationAction['action']` 保持一致。 */
export type BulkNotificationActionType =
  | 'mark_read'
  | 'mark_unread'
  | 'archive'
  | 'delete'

/** POST /api/notifications/bulk 的响应体。 */
export interface BulkNotificationActionResponse {
  success: boolean
  action: BulkNotificationActionType
  results: Array<{ id: string; ok: boolean }>
  affected: number
}

/** DELETE /api/notifications/[id] 的响应体。 */
export interface DeleteNotificationResponse {
  success: boolean
}

// ============================================================================
// Constants
// ============================================================================

const API_BASE = '/api/notifications'

/** 统一请求头 —— `Content-Type: application/json` + cookie 鉴权。 */
const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  Accept: 'application/json',
}

/** 网络层失败时的 status 哨兵值（HTTP 状态码不可能为 0）。 */
const NETWORK_ERROR_STATUS = 0

// ============================================================================
// Internals
// ============================================================================

/** 从响应体里尽力提取服务端 `error` 文案（解析失败返回 null）。 */
async function extractErrorMessage(response: Response): Promise<string | null> {
  try {
    const text = await response.text()
    if (!text) return null
    try {
      const parsed: unknown = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && 'error' in parsed) {
        const value = (parsed as { error: unknown }).error
        if (typeof value === 'string' && value.trim() !== '') return value
      }
      // 是 JSON 但没有可用的 error 字段 —— 交由调用方用 status 兜底文案
      return null
    } catch {
      // 响应体不是 JSON —— 退回原始文本
    }
    return text.trim() === '' ? null : text
  } catch {
    return null
  }
}

/** 兜底文案。 */
function fallbackErrorMessage(status: number): string {
  if (status === NETWORK_ERROR_STATUS) return 'Network request failed'
  return `Notification API request failed with status ${status}`
}

/**
 * 统一执行请求并归一化错误。
 *
 * - 2xx → 解析 JSON（响应体为空时返回 null）
 * - 非 2xx → 抛 `NotificationApiError`（status = HTTP 状态码）
 * - fetch reject / 响应体解析失败 → 抛 `NotificationApiError`（status = 0）
 */
async function request<T>(url: string, init: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (cause) {
    // 网络异常 —— 归一化，不泄漏原始异常类型
    throw new NotificationApiError(
      NETWORK_ERROR_STATUS,
      fallbackErrorMessage(NETWORK_ERROR_STATUS),
      cause
    )
  }

  if (!response.ok) {
    const message = await extractErrorMessage(response)
    throw new NotificationApiError(
      response.status,
      message ?? fallbackErrorMessage(response.status)
    )
  }

  try {
    const text = await response.text()
    if (text.trim() === '') return null as T
    return JSON.parse(text) as T
  } catch (cause) {
    throw new NotificationApiError(
      NETWORK_ERROR_STATUS,
      fallbackErrorMessage(NETWORK_ERROR_STATUS),
      cause
    )
  }
}

/** 把查询参数序列化成 query string（undefined / 空串一律丢弃）。 */
function buildQuery(params: FetchNotificationsParams): string {
  const search = new URLSearchParams()
  const entries: Array<[string, string | number | undefined]> = [
    ['page', params.page],
    ['per_page', params.per_page],
    ['offset', params.offset],
    ['status', params.status],
    ['type', params.type],
    ['priority', params.priority],
    ['search', params.search],
  ]
  for (const [key, value] of entries) {
    if (value === undefined || value === null) continue
    const asString = String(value)
    if (asString.trim() === '') continue
    search.append(key, asString)
  }
  const query = search.toString()
  return query === '' ? '' : `?${query}`
}

// ============================================================================
// Public API
// ============================================================================

/**
 * GET /api/notifications —— 列出当前用户的通知。
 *
 * 参数全部可选；未传时走服务端默认值（page=1 / per_page=20）。
 * 返回 `{ notifications, meta }`。
 */
export async function fetchNotifications(
  params: FetchNotificationsParams = {}
): Promise<NotificationListResponse> {
  const url = `${API_BASE}${buildQuery(params)}`
  return request<NotificationListResponse>(url, {
    method: 'GET',
    credentials: 'include',
    headers: { ...BASE_HEADERS },
  })
}

/**
 * POST /api/notifications —— 创建一条通知。
 *
 * 服务端以令牌主体为准，**请求体里的 user_id 会被忽略**，因此本方法
 * 的 payload 类型里根本没有 `user_id`。
 * 成功返回 201 与 Notification 对象本身。
 */
export async function createNotification(
  payload: CreateNotificationPayload
): Promise<Notification> {
  return request<Notification>(API_BASE, {
    method: 'POST',
    credentials: 'include',
    headers: { ...BASE_HEADERS },
    body: JSON.stringify(payload),
  })
}

/**
 * PATCH /api/notifications/[id] —— 部分更新一条通知。
 *
 * 成功返回 200 与更新后的 Notification 对象本身。
 */
export async function updateNotification(
  id: string,
  updates: UpdateNotificationPayload
): Promise<Notification> {
  return request<Notification>(`${API_BASE}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    credentials: 'include',
    headers: { ...BASE_HEADERS },
    body: JSON.stringify(updates),
  })
}

/**
 * DELETE /api/notifications/[id] —— 删除一条通知。
 *
 * 成功返回 200 `{ success: true }`。
 */
export async function deleteNotification(
  id: string
): Promise<DeleteNotificationResponse> {
  return request<DeleteNotificationResponse>(
    `${API_BASE}/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      credentials: 'include',
      headers: { ...BASE_HEADERS },
    }
  )
}

/**
 * POST /api/notifications/bulk —— 批量操作通知。
 *
 * 请求体字段名固定为 `notification_ids` + `action`；**不夹带 user_id**
 * （服务端只认令牌主体）。`ids` 与 `action` 原样透传，不做本地去重/裁剪，
 * 命中与否由服务端逐条报告（`results[].ok`）。
 */
export async function bulkNotificationAction(
  ids: string[],
  action: BulkNotificationActionType
): Promise<BulkNotificationActionResponse> {
  return request<BulkNotificationActionResponse>(`${API_BASE}/bulk`, {
    method: 'POST',
    credentials: 'include',
    headers: { ...BASE_HEADERS },
    body: JSON.stringify({
      notification_ids: ids,
      action,
    }),
  })
}
