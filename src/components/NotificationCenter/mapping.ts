/**
 * @fileoverview 服务端通知 → UI 通知 的映射（R301-A）
 * @description
 *
 * 服务端形状（`@/types/notifications` 的 `Notification`）与组件形状
 * （`src/components/NotificationCenter/types.ts` 的 `Notification`）并不相同：
 *
 * | 维度 | 服务端 | 组件 UI |
 * | --- | --- | --- |
 * | 正文 | `content` | `message` |
 * | 时间 | `created_at`（ISO 字符串） | `createdAt`（Date） |
 * | 已读 | `status === 'read'` | `read: boolean` |
 * | 类型 | `task_assigned` 等 12 种 | `info/success/warning/error` 四种 |
 * | 优先级 | `low/normal/high/urgent` | `low/medium/high` |
 *
 * 该映射是纯函数（无副作用、无 React），便于单测。
 */

import {
  NotificationPriority as ServerNotificationPriority,
  NotificationStatus as ServerNotificationStatus,
  NotificationType as ServerNotificationType,
} from '@/types/notifications'
import type { Notification as ServerNotification } from '@/types/notifications'

import type {
  Notification as UiNotification,
  NotificationPriority as UiNotificationPriority,
  NotificationType as UiNotificationType,
} from './types'

/** 服务端通知类型 → UI 类型。 */
const TYPE_TO_UI: Record<ServerNotificationType, UiNotificationType> = {
  [ServerNotificationType.TASK_ASSIGNED]: 'info',
  [ServerNotificationType.TASK_UPDATED]: 'info',
  [ServerNotificationType.TASK_COMPLETED]: 'success',
  [ServerNotificationType.TASK_OVERDUE]: 'warning',
  [ServerNotificationType.MEETING_REMINDER]: 'info',
  [ServerNotificationType.MEETING_STARTED]: 'info',
  [ServerNotificationType.MEETING_CANCELED]: 'warning',
  [ServerNotificationType.SYSTEM_ANNOUNCEMENT]: 'warning',
  [ServerNotificationType.USER_MENTION]: 'info',
  [ServerNotificationType.PROJECT_UPDATE]: 'info',
  [ServerNotificationType.REPORT_READY]: 'success',
}

/** 服务端优先级 → UI 优先级（`normal` → `medium`，`urgent` → `high`）。 */
const PRIORITY_TO_UI: Record<ServerNotificationPriority, UiNotificationPriority> = {
  [ServerNotificationPriority.LOW]: 'low',
  [ServerNotificationPriority.NORMAL]: 'medium',
  [ServerNotificationPriority.HIGH]: 'high',
  [ServerNotificationPriority.URGENT]: 'high',
}

/** 未知类型兜底。 */
const FALLBACK_UI_TYPE: UiNotificationType = 'info'

/** 未知优先级兜底。 */
const FALLBACK_UI_PRIORITY: UiNotificationPriority = 'medium'

/** 服务端通知类型 → UI 类型（未知枚举兜底为 `info`）。 */
export function toUiType(type: ServerNotificationType | string): UiNotificationType {
  return TYPE_TO_UI[type as ServerNotificationType] ?? FALLBACK_UI_TYPE
}

/** 服务端优先级 → UI 优先级（未知枚举兜底为 `medium`）。 */
export function toUiPriority(
  priority: ServerNotificationPriority | string | undefined | null
): UiNotificationPriority {
  if (!priority) return FALLBACK_UI_PRIORITY
  return PRIORITY_TO_UI[priority as ServerNotificationPriority] ?? FALLBACK_UI_PRIORITY
}

/** 服务端状态 → 是否已读。 */
export function isReadStatus(
  status: ServerNotificationStatus | string | undefined | null
): boolean {
  return status === ServerNotificationStatus.READ
}

/** 单条映射。 */
export function toUiNotification(notification: ServerNotification): UiNotification {
  return {
    id: notification.id,
    title: notification.title,
    message: notification.content ?? '',
    type: toUiType(notification.type),
    priority: toUiPriority(notification.priority),
    read: isReadStatus(notification.status),
    createdAt: new Date(notification.created_at),
  }
}

/** 批量映射。 */
export function toUiNotifications(
  notifications: ServerNotification[] | null | undefined
): UiNotification[] {
  if (!notifications) return []
  return notifications.map(toUiNotification)
}
