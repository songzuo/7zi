/**
 * @fileoverview 通知中心组件导出
 * @description 统一导出通知中心相关组件和类型
 */

export { NotificationCenter, default as NotificationCenterDefault } from './NotificationCenter'
export { NotificationItem } from './NotificationItem'
export { NotificationBadge } from './NotificationBadge'
export { NotificationFilter } from './NotificationFilter'

// R301-A：数据层 Hook（接 R300-C 的 api-client）
export { useNotificationsApi, default as useNotificationsApiDefault } from './useNotificationsApi'
export type {
  UseNotificationsApiOptions,
  UseNotificationsApiResult,
  NotificationApiStats,
  NotificationMeta,
} from './useNotificationsApi'

// R301-A：服务端 → UI 形状映射
export {
  toUiNotification,
  toUiNotifications,
  toUiType,
  toUiPriority,
  isReadStatus,
} from './mapping'

export type {
  Notification,
  NotificationCenterProps,
  NotificationItemProps,
  NotificationBadgeProps,
  NotificationType,
  NotificationPriority,
} from './types'

export type { BulkNotificationActionType } from './useNotificationsApi'
