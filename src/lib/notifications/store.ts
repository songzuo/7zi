/**
 * Notification Store using Zustand
 * Manages notification state across the application
 */

import { create } from 'zustand'
import { devtools, persist } from 'zustand/middleware'

import {
  Notification,
  NotificationType,
  NotificationPriority,
  NotificationStatus,
  NotificationPreferences,
} from '@/types/notifications'

// ============================================================================
// Types
// ============================================================================

export interface NotificationState {
  // Notifications
  notifications: Notification[]
  unreadCount: number

  // Preferences
  preferences: NotificationPreferences

  // Loading states
  isLoading: boolean
  error: string | null

  // Actions
  setNotifications: (notifications: Notification[]) => void
  addNotification: (notification: Notification) => void
  updateNotification: (id: string, updates: Partial<Notification>) => void
  removeNotification: (id: string) => void
  markAsRead: (id: string) => void
  markAllAsRead: () => void
  clearAll: () => void

  // Bulk actions (R299-B)
  /**
   * 批量改状态 —— `ids` 命中不了的原样保留，unreadCount 自动重算。
   * READ 写入 read_at；UNREAD / ARCHIVED 清空 read_at。
   */
  bulkUpdateStatus: (ids: string[], status: NotificationStatus) => void
  /** 批量删除 —— `ids` 命中不了的原样保留，unreadCount 自动重算。 */
  bulkRemove: (ids: string[]) => void

  // Preferences actions
  updatePreferences: (preferences: Partial<NotificationPreferences>) => void
  resetPreferences: () => void

  // Loading state
  setLoading: (loading: boolean) => void
  setError: (error: string | null) => void

  // Utility actions
  filterByType: (type: NotificationType) => Notification[]
  filterByPriority: (priority: NotificationPriority) => Notification[]
  getUnreadNotifications: () => Notification[]
}

// ============================================================================
// Helpers
// ============================================================================

const isUnread = (n: Notification): boolean => n.status === NotificationStatus.UNREAD

/**
 * Count unread notifications in a list (single pass).
 * Only used when the whole list is replaced (setNotifications / initial load).
 */
const countUnread = (list: Notification[]): number => {
  let count = 0
  for (const n of list) {
    if (isUnread(n)) count++
  }
  return count
}

// ============================================================================
// Default Preferences
// ============================================================================

const defaultPreferences: NotificationPreferences = {
  user_id: '', // Will be set when user logs in
  enabled_types: [
    NotificationType.TASK_ASSIGNED,
    NotificationType.TASK_OVERDUE,
    NotificationType.MEETING_REMINDER,
    NotificationType.USER_MENTION,
  ],
  enabled: true,
  email_enabled: true,
  sound_enabled: true,
}

// ============================================================================
// Store
// ============================================================================

export const useNotificationStore = create<NotificationState>()(
  devtools(
    persist(
      (set, get) => ({
        // Initial state
        notifications: [],
        unreadCount: 0,
        preferences: defaultPreferences,
        isLoading: false,
        error: null,

        // Set notifications (initial load)
        setNotifications: notifications => {
          // Full replacement: recompute count once from the new list (single pass)
          set({ notifications, unreadCount: countUnread(notifications) })
        },

        // Add notification
        addNotification: notification => {
          const current = get().notifications
          const oldCount = get().unreadCount
          // Prepend, then enforce the 100 limit (keep newest)
          const list = [notification, ...current]
          const limited = list.length > 100 ? list.slice(0, 100) : list
          // Incremental delta, split into two independent named semantics:
          // - addedUnread:    the newly added notification contributes +1 if unread
          // - truncatedUnread: the oldest element dropped by the 100-limit cap
          //                    contributes -1 if it was unread
          // Both are counted independently and then summed, so the resulting
          // unreadCount is identical to the previous single-delta arithmetic.
          const addedUnread = isUnread(notification) ? 1 : 0
          let truncatedUnread = 0
          if (limited.length < list.length) {
            // something was dropped: the last element of `current` (oldest)
            const dropped = current[current.length - 1]
            if (dropped && isUnread(dropped)) truncatedUnread = -1
          }
          const delta = addedUnread + truncatedUnread
          set({ notifications: limited, unreadCount: oldCount + delta })
        },

        // Update notification
        updateNotification: (id, updates) => {
          const current = get().notifications
          const oldCount = get().unreadCount
          const oldNotification = current.find(n => n.id === id)
          if (!oldNotification) {
            // id not found: array unchanged, count unchanged
            set({ notifications: current })
            return
          }
          const newNotification = { ...oldNotification, ...updates }
          // Only the matched notification can change unread status → delta from it
          let delta = 0
          const oldUnread = isUnread(oldNotification)
          const newUnread = isUnread(newNotification)
          if (oldUnread && !newUnread) delta = -1
          else if (!oldUnread && newUnread) delta = 1
          const newList = current.map(n => (n.id === id ? newNotification : n))
          set({ notifications: newList, unreadCount: oldCount + delta })
        },

        // Remove notification
        removeNotification: id => {
          const current = get().notifications
          const oldCount = get().unreadCount
          const removed = current.find(n => n.id === id)
          let delta = 0
          if (removed && isUnread(removed)) delta = -1
          const newList = current.filter(n => n.id !== id)
          set({ notifications: newList, unreadCount: oldCount + delta })
        },

        // Mark as read
        markAsRead: id => {
          const current = get().notifications
          const oldCount = get().unreadCount
          const target = current.find(n => n.id === id)
          if (!target) return
          const delta = isUnread(target) ? -1 : 0
          const now = new Date().toISOString()
          const newList = current.map(n =>
            n.id === id ? { ...n, status: NotificationStatus.READ, read_at: now } : n
          )
          set({ notifications: newList, unreadCount: oldCount + delta })
        },

        // Mark all as read
        markAllAsRead: () => {
          const current = get().notifications
          const now = new Date().toISOString()
          const newList = current.map(n => ({
            ...n,
            status: NotificationStatus.READ,
            read_at: now,
          }))
          set({ notifications: newList, unreadCount: 0 })
        },

        // Clear all notifications
        clearAll: () => {
          set({ notifications: [], unreadCount: 0 })
        },

        // Bulk update status (R299-B)
        bulkUpdateStatus: (ids, status) => {
          const target = new Set(ids)
          if (target.size === 0) return
          const current = get().notifications
          const oldCount = get().unreadCount
          let delta = 0
          const newList = current.map(n => {
            if (!target.has(n.id)) return n
            const oldUnread = isUnread(n)
            let next: Notification
            if (status === NotificationStatus.READ) {
              next = { ...n, status, read_at: n.read_at ?? new Date().toISOString() }
            } else {
              next = { ...n, status }
              delete next.read_at
            }
            const newUnread = isUnread(next)
            if (oldUnread && !newUnread) delta -= 1
            else if (!oldUnread && newUnread) delta += 1
            return next
          })
          set({ notifications: newList, unreadCount: oldCount + delta })
        },

        // Bulk remove (R299-B)
        bulkRemove: ids => {
          const target = new Set(ids)
          if (target.size === 0) return
          const current = get().notifications
          const oldCount = get().unreadCount
          let delta = 0
          for (const id of target) {
            const removed = current.find(n => n.id === id)
            if (removed && isUnread(removed)) delta -= 1
          }
          const newList = current.filter(n => !target.has(n.id))
          set({ notifications: newList, unreadCount: oldCount + delta })
        },

        // Update preferences
        updatePreferences: updates => {
          set({
            preferences: { ...get().preferences, ...updates },
          })
        },

        // Reset preferences
        resetPreferences: () => {
          set({ preferences: defaultPreferences })
        },

        // Set loading state
        setLoading: isLoading => {
          set({ isLoading })
        },

        // Set error
        setError: error => {
          set({ error })
        },

        // Utility actions
        filterByType: type => {
          return get().notifications.filter(n => n.type === type)
        },

        filterByPriority: priority => {
          return get().notifications.filter(n => n.priority === priority)
        },

        getUnreadNotifications: () => {
          return get().notifications.filter(n => n.status === NotificationStatus.UNREAD)
        },
      }),
      {
        name: 'notification-store',
        partialize: state => ({
          preferences: state.preferences,
          // Only persist notifications up to 100 to avoid quota issues
          notifications: state.notifications.slice(0, 100),
        }),
      }
    )
  )
)

// ============================================================================
// Selectors
// ============================================================================

export const selectUnreadCount = (state: NotificationState) => state.unreadCount
export const selectNotifications = (state: NotificationState) => state.notifications
export const selectPreferences = (state: NotificationState) => state.preferences
export const selectIsLoading = (state: NotificationState) => state.isLoading

// ============================================================================
// Helper hooks
// ============================================================================

/**
 * Hook to fetch notifications from API
 */
export const useFetchNotifications = () => {
  const setNotifications = useNotificationStore.getState().setNotifications
  const setLoading = useNotificationStore.getState().setLoading
  const setError = useNotificationStore.getState().setError

  const fetchNotifications = async () => {
    try {
      setLoading(true)
      setError(null)

      const response = await fetch('/api/notifications?per_page=50')

      if (!response.ok) {
        throw new Error('Failed to fetch notifications')
      }

      const data = await response.json()
      setNotifications(data.notifications || [])
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unknown error')
    } finally {
      setLoading(false)
    }
  }

  return { fetch: fetchNotifications, isLoading: useNotificationStore(state => state.isLoading) }
}

/**
 * Hook to create a notification via API
 */
export const useCreateNotification = () => {
  const addNotification = useNotificationStore.getState().addNotification
  const setLoading = useNotificationStore.getState().setLoading
  const setError = useNotificationStore.getState().setError

  const create = async (data: {
    type: NotificationType
    title: string
    content: string
    priority?: NotificationPriority
    group_id?: string
    related_id?: string
    related_type?: string
    metadata?: Record<string, unknown>
  }) => {
    try {
      setLoading(true)
      setError(null)

      const response = await fetch('/api/notifications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          user_id: 'current', // Will be set by server from session
          ...data,
        }),
      })

      if (!response.ok) {
        throw new Error('Failed to create notification')
      }

      const notification = await response.json()
      addNotification(notification)

      return notification
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unknown error')
      throw error
    } finally {
      setLoading(false)
    }
  }

  return { create, isLoading: useNotificationStore(state => state.isLoading) }
}

export default useNotificationStore