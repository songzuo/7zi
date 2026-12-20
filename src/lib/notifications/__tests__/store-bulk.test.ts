/**
 * 临时自测（R299-B）：store 层批量 action
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act } from '@testing-library/react'
import { useNotificationStore } from '../store'
import { NotificationStatus, NotificationType, NotificationPriority } from '@/types/notifications'
import type { Notification } from '@/types/notifications'

let seq = 0
const make = (over: Partial<Notification> = {}): Notification => ({
  id: `b${++seq}`,
  user_id: 'u',
  type: NotificationType.TASK_ASSIGNED,
  title: 'T',
  content: 'C',
  priority: NotificationPriority.NORMAL,
  status: NotificationStatus.UNREAD,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...over,
})
const S = () => useNotificationStore.getState()

beforeEach(() => {
  seq = 0
  act(() => { S().clearAll() })
})

describe('R299-B store bulk', () => {
  it('bulkUpdateStatus READ 写入 read_at 且 unreadCount 归零', () => {
    act(() => S().setNotifications([make({ id: 'x' }), make({ id: 'y' })]))
    expect(S().unreadCount).toBe(2)
    act(() => S().bulkUpdateStatus(['x'], NotificationStatus.READ))
    expect(S().unreadCount).toBe(1)
    expect(S().notifications.find(n => n.id === 'x')?.status).toBe(NotificationStatus.READ)
    expect(S().notifications.find(n => n.id === 'x')?.read_at).toBeTruthy()
  })

  it('bulkUpdateStatus UNREAD 清空 read_at 且 unreadCount 上升', () => {
    act(() => S().setNotifications([make({ id: 'x', status: NotificationStatus.READ, read_at: '2026-12-01T00:00:00.000Z' })]))
    expect(S().unreadCount).toBe(0)
    act(() => S().bulkUpdateStatus(['x'], NotificationStatus.UNREAD))
    expect(S().unreadCount).toBe(1)
    expect(S().notifications[0].read_at).toBeUndefined()
  })

  it('bulkUpdateStatus ARCHIVED 清空 read_at', () => {
    act(() => S().setNotifications([make({ id: 'x', status: NotificationStatus.READ, read_at: '2026-12-01T00:00:00.000Z' })]))
    act(() => S().bulkUpdateStatus(['x'], NotificationStatus.ARCHIVED))
    expect(S().notifications[0].status).toBe(NotificationStatus.ARCHIVED)
    expect(S().notifications[0].read_at).toBeUndefined()
    expect(S().unreadCount).toBe(0)
  })

  it('bulkUpdateStatus 不影响未命中的通知', () => {
    act(() => S().setNotifications([make({ id: 'x' }), make({ id: 'y' })]))
    act(() => S().bulkUpdateStatus(['x'], NotificationStatus.READ))
    expect(S().notifications.find(n => n.id === 'y')?.status).toBe(NotificationStatus.UNREAD)
  })

  it('bulkRemove 删除命中项并重算 unreadCount', () => {
    act(() => S().setNotifications([make({ id: 'x' }), make({ id: 'y' }), make({ id: 'z' })]))
    act(() => S().bulkRemove(['x', 'z']))
    expect(S().notifications.map(n => n.id)).toEqual(['y'])
    expect(S().unreadCount).toBe(1)
  })

  it('空 id 数组是 no-op', () => {
    act(() => S().setNotifications([make({ id: 'x' })]))
    act(() => S().bulkUpdateStatus([], NotificationStatus.READ))
    act(() => S().bulkRemove([]))
    expect(S().notifications).toHaveLength(1)
    expect(S().unreadCount).toBe(1)
  })
})
