/**
 * 临时自测（R299-B）：DB 层批量函数
 * 跑真实 better-sqlite3（内存库）验证真实 SQL 行为与 user_id 隔离。
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.unmock('@/lib/db/connection')
vi.unmock('@/lib/db')

import { closeDatabase, getDatabaseAsync } from '@/lib/db/connection'
import {
  initializeNotificationsTable,
  createNotification,
  getNotification,
  findOwnedNotificationIds,
  bulkMarkNotifications,
  bulkDeleteNotifications,
} from '../notifications'
import { NotificationPriority, NotificationStatus, NotificationType } from '@/types/notifications'

const USER_A = 'user-a'
const USER_B = 'user-b'

beforeAll(async () => {
  closeDatabase()
  process.env.DATABASE_PATH = ':memory:'
  await initializeNotificationsTable()
})

afterAll(() => {
  closeDatabase()
  delete process.env.DATABASE_PATH
})

async function seed(userId: string, title: string) {
  return createNotification({
    user_id: userId,
    type: NotificationType.TASK_ASSIGNED,
    title,
    content: '内容',
    priority: NotificationPriority.NORMAL,
  })
}

describe('R299-B DB bulk', () => {
  it('bulkMarkNotifications 只改属于该用户的行', async () => {
    const a1 = await seed(USER_A, 'A1')
    const a2 = await seed(USER_A, 'A2')
    const b1 = await seed(USER_B, 'B1')

    const changed = await bulkMarkNotifications(
      [a1.id, a2.id, b1.id],
      USER_A,
      NotificationStatus.READ
    )
    expect(changed).toBe(2)

    const a1Loaded = await getNotification(a1.id, USER_A)
    expect(a1Loaded?.status).toBe(NotificationStatus.READ)
    expect(a1Loaded?.read_at).toBeTruthy()

    // B 的通知不受影响
    const b1Loaded = await getNotification(b1.id, USER_B)
    expect(b1Loaded?.status).toBe(NotificationStatus.UNREAD)
    expect(b1Loaded?.read_at).toBeUndefined()
  })

  it('bulkMarkNotifications mark_unread 清空 read_at', async () => {
    const n = await seed(USER_A, 'U1')
    await bulkMarkNotifications([n.id], USER_A, NotificationStatus.READ)
    expect((await getNotification(n.id, USER_A))?.read_at).toBeTruthy()

    const changed = await bulkMarkNotifications([n.id], USER_A, NotificationStatus.UNREAD)
    expect(changed).toBe(1)
    const after = await getNotification(n.id, USER_A)
    expect(after?.status).toBe(NotificationStatus.UNREAD)
    expect(after?.read_at).toBeUndefined()
  })

  it('bulkMarkNotifications archive 用 archived 状态并清 read_at', async () => {
    const n = await seed(USER_A, 'AR1')
    await bulkMarkNotifications([n.id], USER_A, NotificationStatus.READ)
    const changed = await bulkMarkNotifications([n.id], USER_A, NotificationStatus.ARCHIVED)
    expect(changed).toBe(1)
    const after = await getNotification(n.id, USER_A)
    expect(after?.status).toBe(NotificationStatus.ARCHIVED)
    expect(after?.read_at).toBeUndefined()
  })

  it('bulkDeleteNotifications 不删别人的行', async () => {
    const a = await seed(USER_A, 'D1')
    const b = await seed(USER_B, 'D2')
    const changed = await bulkDeleteNotifications([a.id, b.id], USER_A)
    expect(changed).toBe(1)
    expect(await getNotification(a.id, USER_A)).toBeNull()
    expect(await getNotification(b.id, USER_B)).not.toBeNull()
  })

  it('findOwnedNotificationIds 只返回属于该用户的 id', async () => {
    const a = await seed(USER_A, 'F1')
    const b = await seed(USER_B, 'F2')
    const owned = await findOwnedNotificationIds([a.id, b.id, 'not-exist'], USER_A)
    expect(owned).toEqual([a.id])
  })

  it('非法 status / 空数组 → 0 改动', async () => {
    const n = await seed(USER_A, 'X1')
    expect(await bulkMarkNotifications([n.id], USER_A, 'not-a-status')).toBe(0)
    expect(await bulkMarkNotifications([], USER_A, NotificationStatus.READ)).toBe(0)
    expect(await bulkDeleteNotifications([], USER_A)).toBe(0)
    const loaded = await getNotification(n.id, USER_A)
    expect(loaded?.status).toBe(NotificationStatus.UNREAD)
  })

  it('updated_at 在批量更新时被刷新', async () => {
    const n = await seed(USER_A, 'T1')
    const db = await getDatabaseAsync()
    const before = db.queryRows<{ updated_at: string }>(
      'SELECT updated_at FROM notifications WHERE id = ?',
      [n.id]
    )[0].updated_at
    await new Promise(r => setTimeout(r, 5))
    await bulkMarkNotifications([n.id], USER_A, NotificationStatus.READ)
    const after = db.queryRows<{ updated_at: string }>(
      'SELECT updated_at FROM notifications WHERE id = ?',
      [n.id]
    )[0].updated_at
    expect(after > before).toBe(true)
  })
})
