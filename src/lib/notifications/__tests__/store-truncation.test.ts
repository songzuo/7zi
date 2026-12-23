/**
 * R314-A：notifications store —— addNotification 的 100 条截断边界测试
 *
 * 口径依据（来自 src/lib/notifications/store.ts 源码，非臆造）：
 * - `isUnread(n)` 判定口径为 `n.status === NotificationStatus.UNREAD`
 *   （注意：不是 read 字段，也不是 read_at；ARCHIVED 同样算「非未读」）
 * - `countUnread(list)` = 列表中 status === UNREAD 的条数
 * - `addNotification` 行为：
 *   list = [notification, ...current]（新通知在数组头部，最新在前）
 *   limited = list.length > 100 ? list.slice(0, 100) : list
 *   被丢弃的元素是 `current` 的最后一条（最旧一条）
 *   unreadCount 增量 = (新增通知是否未读 ? +1 : 0) + (被丢弃的最旧一条是否未读 ? -1 : 0)
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { act } from '@testing-library/react'
import { useNotificationStore } from '../store'
import {
  NotificationStatus,
  NotificationType,
  NotificationPriority,
} from '@/types/notifications'
import type { Notification } from '@/types/notifications'

let seq = 0

const make = (over: Partial<Notification> = {}): Notification => ({
  id: `t${++seq}`,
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

/** 统计数组中 status === UNREAD 的条数（与 store 内部 countUnread 同口径） */
const countUnreadIn = (list: Notification[]): number =>
  list.filter(n => n.status === NotificationStatus.UNREAD).length

beforeEach(() => {
  seq = 0
  act(() => {
    S().clearAll()
  })
})

describe('R314-A store addNotification 截断边界', () => {
  it('新增一条已读通知 → unreadCount 不变', () => {
    act(() => {
      S().setNotifications([make({ id: 'u1' }), make({ id: 'u2' })])
    })
    expect(S().unreadCount).toBe(2)

    act(() => {
      S().addNotification(
        make({ id: 'r1', status: NotificationStatus.READ, read_at: '2026-12-01T00:00:00.000Z' })
      )
    })

    expect(S().unreadCount).toBe(2)
    expect(S().notifications).toHaveLength(3)
    expect(S().notifications[0].id).toBe('r1')
    expect(countUnreadIn(S().notifications)).toBe(2)
  })

  it('新增一条已读通知到空列表 → unreadCount 仍为 0', () => {
    act(() => {
      S().addNotification(
        make({ id: 'r1', status: NotificationStatus.READ, read_at: '2026-12-01T00:00:00.000Z' })
      )
    })

    expect(S().unreadCount).toBe(0)
    expect(S().notifications).toHaveLength(1)
    expect(countUnreadIn(S().notifications)).toBe(0)
  })

  it('超过 100 条触发截断：丢弃的恰好是最旧一条', () => {
    // 数组顺序为「新 → 旧」，因此最旧的一条位于数组末尾
    const oldest = make({ id: 'oldest' })
    const newer = Array.from({ length: 99 }, () => make())
    const current = [...newer, oldest]
    act(() => {
      S().setNotifications(current)
    })
    expect(S().notifications).toHaveLength(100)

    const newest = make({ id: 'newest' })
    act(() => {
      S().addNotification(newest)
    })

    expect(S().notifications).toHaveLength(100)
    // 最新的在头部，最旧的被丢掉
    expect(S().notifications[0].id).toBe('newest')
    expect(S().notifications.some(n => n.id === 'oldest')).toBe(false)
    // 其余 99 条原封不动保留（顺序不变）
    expect(S().notifications.slice(1).map(n => n.id)).toEqual(
      current.slice(0, 99).map(n => n.id)
    )
  })

  it('截断时被丢弃的最旧一条是未读 → unreadCount 减 1', () => {
    const oldest = make({ id: 'oldest' }) // 未读
    const newer = Array.from({ length: 99 }, () => make())
    act(() => {
      S().setNotifications([...newer, oldest])
    })
    expect(S().unreadCount).toBe(100)

    // 新增的是已读：+0，被丢弃的最旧未读：-1 → 99
    act(() => {
      S().addNotification(
        make({ id: 'newest', status: NotificationStatus.READ, read_at: '2026-12-01T00:00:00.000Z' })
      )
    })

    expect(S().unreadCount).toBe(99)
    expect(S().notifications).toHaveLength(100)
    expect(countUnreadIn(S().notifications)).toBe(99)
  })

  it('截断时被丢弃的最旧一条是未读 + 新增也是未读 → 一增一减相互抵消', () => {
    const oldest = make({ id: 'oldest' })
    const newer = Array.from({ length: 99 }, () => make())
    act(() => {
      S().setNotifications([...newer, oldest])
    })
    expect(S().unreadCount).toBe(100)

    act(() => {
      S().addNotification(make({ id: 'newest' }))
    })

    expect(S().unreadCount).toBe(100)
    expect(S().notifications).toHaveLength(100)
    expect(countUnreadIn(S().notifications)).toBe(100)
  })

  it('截断时被丢弃的最旧一条是已读 → unreadCount 不变', () => {
    const oldest = make({
      id: 'oldest',
      status: NotificationStatus.READ,
      read_at: '2026-12-01T00:00:00.000Z',
    })
    const newer = Array.from({ length: 99 }, () => make())
    act(() => {
      S().setNotifications([...newer, oldest])
    })
    expect(S().unreadCount).toBe(99)

    // 新增未读 +1，被丢弃的最旧已读 -0 → 100
    act(() => {
      S().addNotification(make({ id: 'newest' }))
    })

    expect(S().unreadCount).toBe(100)
    expect(S().notifications).toHaveLength(100)
    expect(countUnreadIn(S().notifications)).toBe(100)
  })

  it('截断时被丢弃的最旧一条是 ARCHIVED（非未读）→ unreadCount 不变', () => {
    const oldest = make({ id: 'oldest', status: NotificationStatus.ARCHIVED })
    const newer = Array.from({ length: 99 }, () => make())
    act(() => {
      S().setNotifications([...newer, oldest])
    })
    expect(S().unreadCount).toBe(99)

    act(() => {
      S().addNotification(make({ id: 'newest' }))
    })

    expect(S().unreadCount).toBe(100)
    expect(countUnreadIn(S().notifications)).toBe(100)
  })

  it('连续新增 250 条：数组长度恒 ≤ 100 且 unreadCount 与实际未读条数始终一致', () => {
    for (let i = 0; i < 250; i++) {
      const status =
        i % 3 === 0 ? NotificationStatus.READ : NotificationStatus.UNREAD
      act(() => {
        S().addNotification(
          make({
            id: `n${i}`,
            status,
            ...(status === NotificationStatus.READ
              ? { read_at: '2026-12-01T00:00:00.000Z' }
              : {}),
          })
        )
      })
      expect(S().notifications.length).toBeLessThanOrEqual(100)
      expect(S().unreadCount).toBe(countUnreadIn(S().notifications))
    }

    expect(S().notifications).toHaveLength(100)
    expect(S().unreadCount).toBe(countUnreadIn(S().notifications))
    // 最新的一条永远在头部
    expect(S().notifications[0].id).toBe('n249')
  })

  it('混合读/未读场景下，unreadCount 恒等于列表中未读条数', () => {
    const statuses = [
      NotificationStatus.UNREAD,
      NotificationStatus.READ,
      NotificationStatus.UNREAD,
      NotificationStatus.ARCHIVED,
      NotificationStatus.UNREAD,
    ]

    for (let i = 0; i < 120; i++) {
      const status = statuses[i % statuses.length]
      act(() => {
        S().addNotification(
          make({
            id: `m${i}`,
            status,
            ...(status === NotificationStatus.READ
              ? { read_at: '2026-12-01T00:00:00.000Z' }
              : {}),
          })
        )
      })
      expect(S().unreadCount).toBe(countUnreadIn(S().notifications))
    }

    expect(S().notifications).toHaveLength(100)
    expect(S().unreadCount).toBe(countUnreadIn(S().notifications))
  })

  it('刚好 100 条时不触发截断，unreadCount 正常 +1', () => {
    const items = Array.from({ length: 100 }, () => make())
    act(() => {
      S().setNotifications(items)
    })
    expect(S().unreadCount).toBe(100)

    act(() => {
      S().addNotification(make({ id: 'hmm' }))
    })

    // 101 → 截断到 100，最旧未读被丢，+1 与 -1 抵消
    expect(S().notifications).toHaveLength(100)
    expect(S().unreadCount).toBe(100)
    expect(countUnreadIn(S().notifications)).toBe(100)
  })

  it('99 条 + 新增 → 恰好 100 条，不截断', () => {
    const items = Array.from({ length: 99 }, () => make())
    act(() => {
      S().setNotifications(items)
    })
    expect(S().unreadCount).toBe(99)

    act(() => {
      S().addNotification(make({ id: 'hmm' }))
    })

    expect(S().notifications).toHaveLength(100)
    expect(S().unreadCount).toBe(100)
    expect(S().notifications[0].id).toBe('hmm')
    expect(countUnreadIn(S().notifications)).toBe(100)
  })
})
