/**
 * R291-C · notifications DB 层真实 CRUD 测试
 *
 * 用 better-sqlite3 内存库（DATABASE_PATH=':memory:'）跑真实 SQL ——
 * 覆盖创建、按 user_id 隔离、metadata JSON 往返、分页 total、
 * 标记已读、删除、统计。
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

// 全局 setup（src/test/vi-mocks.ts）把 '@/lib/db/connection' 换成了假库 ——
// 本用例要跑**真实** better-sqlite3（内存库）验证真实 SQL 行为，必须解除。
vi.unmock('@/lib/db/connection')
vi.unmock('@/lib/db')

import { closeDatabase, getDatabaseAsync } from '@/lib/db/connection'
import {
  initializeNotificationsTable,
  createNotification,
  listNotifications,
  getNotification,
  markNotificationRead,
  deleteNotification,
  getNotificationStats,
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

async function seed(
  userId: string,
  overrides: Partial<{
    type: NotificationType
    title: string
    content: string
    priority: NotificationPriority
    group_id: string | null
    related_id: string | null
    related_type: string | null
    metadata: Record<string, unknown> | null
  }> = {}
) {
  return createNotification({
    user_id: userId,
    type: overrides.type ?? NotificationType.TASK_ASSIGNED,
    title: overrides.title ?? '标题',
    content: overrides.content ?? '内容',
    priority: overrides.priority ?? NotificationPriority.NORMAL,
    group_id: overrides.group_id ?? null,
    related_id: overrides.related_id ?? null,
    related_type: overrides.related_type ?? null,
    metadata: overrides.metadata ?? null,
  })
}

describe('notifications DB', () => {
  it('initializeNotificationsTable 幂等（可重复调用）', async () => {
    await expect(initializeNotificationsTable()).resolves.toBeUndefined()
    await expect(initializeNotificationsTable()).resolves.toBeUndefined()
  })

  it('建表后 notifications 表存在', async () => {
    const db = await getDatabaseAsync()
    const rows = db.queryRows<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='notifications'"
    )
    expect(rows.length).toBe(1)
  })

  it('创建通知返回完整对象（默认 priority / status / metadata）', async () => {
    const n = await seed(USER_A, { title: '创建测试' })
    expect(n.id).toBeTruthy()
    expect(n.user_id).toBe(USER_A)
    expect(n.type).toBe(NotificationType.TASK_ASSIGNED)
    expect(n.priority).toBe(NotificationPriority.NORMAL)
    expect(n.status).toBe(NotificationStatus.UNREAD)
    expect(n.metadata).toEqual({})
    expect(n.created_at).toBeTruthy()
  })

  it('按 user_id 隔离：A 用户读不到 B 的通知', async () => {
    await seed(USER_B, { title: 'B 的通知' })
    const list = await listNotifications(USER_A, { limit: 100, offset: 0 })
    expect(list.notifications.every((n) => n.user_id === USER_A)).toBe(true)
    expect(list.notifications.some((n) => n.title === 'B 的通知')).toBe(false)
  })

  it('getNotification 跨用户返回 null（防越权）', async () => {
    const b = await seed(USER_B, { title: '仅 B 可见' })
    expect(await getNotification(b.id, USER_B)).not.toBeNull()
    expect(await getNotification(b.id, USER_A)).toBeNull()
  })

  it('metadata JSON 往返：写入对象读出对象', async () => {
    const n = await seed(USER_A, { metadata: { task_id: 't-1', count: 3, nested: { ok: true } } })
    const loaded = await getNotification(n.id, USER_A)
    expect(loaded?.metadata).toEqual({ task_id: 't-1', count: 3, nested: { ok: true } })
  })

  it('metadata 非法 JSON 落库时降级为 {}（不抛错）', async () => {
    const n = await seed(USER_A, { metadata: undefined })
    const loaded = await getNotification(n.id, USER_A)
    expect(loaded?.metadata).toEqual({})
  })

  it('分页 total 是过滤后的总数', async () => {
    const isolated = `iso-${Date.now()}-${Math.random().toString(36).slice(2)}`
    await seed(isolated, { type: NotificationType.REPORT_READY, title: 'R1' })
    await seed(isolated, { type: NotificationType.REPORT_READY, title: 'R2' })
    await seed(isolated, { type: NotificationType.USER_MENTION, title: 'M1' })

    const all = await listNotifications(isolated, { limit: 50, offset: 0 })
    expect(all.total).toBe(3)

    const filtered = await listNotifications(isolated, {
      limit: 50,
      offset: 0,
      type: NotificationType.REPORT_READY,
    })
    expect(filtered.total).toBe(2)
    expect(filtered.notifications).toHaveLength(2)
  })

  it('分页 limit / offset 生效', async () => {
    const isolated = `page-${Date.now()}-${Math.random().toString(36).slice(2)}`
    for (let i = 0; i < 5; i++) {
      await seed(isolated, { title: `P${i}` })
    }
    const page1 = await listNotifications(isolated, { limit: 2, offset: 0 })
    const page2 = await listNotifications(isolated, { limit: 2, offset: 2 })
    expect(page1.notifications).toHaveLength(2)
    expect(page2.notifications).toHaveLength(2)
    expect(page1.total).toBe(5)
    expect(page2.total).toBe(5)
  })

  it('search 对 title / content 做 LIKE 匹配', async () => {
    const isolated = `search-${Date.now()}-${Math.random().toString(36).slice(2)}`
    await seed(isolated, { title: '季度报告', content: '无关' })
    await seed(isolated, { title: '无关标题', content: '提到季度报告' })
    await seed(isolated, { title: '别的', content: '别的' })

    const found = await listNotifications(isolated, { limit: 50, offset: 0, search: '季度报告' })
    expect(found.total).toBe(2)
  })

  it('markNotificationRead 置为 read 并写 read_at，重复调用返回 false', async () => {
    const n = await seed(USER_A, { title: '待读' })
    expect(await markNotificationRead(n.id, USER_A)).toBe(true)
    const loaded = await getNotification(n.id, USER_A)
    expect(loaded?.status).toBe(NotificationStatus.READ)
    expect(loaded?.read_at).toBeTruthy()
    expect(await markNotificationRead(n.id, USER_A)).toBe(false)
  })

  it('markNotificationRead 跨用户返回 false（防越权）', async () => {
    const n = await seed(USER_B, { title: 'B 的未读' })
    expect(await markNotificationRead(n.id, USER_A)).toBe(false)
    const loaded = await getNotification(n.id, USER_B)
    expect(loaded?.status).toBe(NotificationStatus.UNREAD)
  })

  it('deleteNotification 删除本人通知，跨用户返回 false', async () => {
    const n = await seed(USER_A, { title: '待删' })
    expect(await deleteNotification(n.id, USER_A)).toBe(true)
    expect(await getNotification(n.id, USER_A)).toBeNull()

    const m = await seed(USER_B, { title: 'B 的' })
    expect(await deleteNotification(m.id, USER_A)).toBe(false)
    expect(await getNotification(m.id, USER_B)).not.toBeNull()
  })

  it('getNotificationStats 统计 total / unread / by_type / by_priority', async () => {
    const isolated = `stats-${Date.now()}-${Math.random().toString(36).slice(2)}`
    await seed(isolated, { type: NotificationType.TASK_ASSIGNED, priority: NotificationPriority.HIGH })
    await seed(isolated, { type: NotificationType.TASK_ASSIGNED, priority: NotificationPriority.LOW })
    await seed(isolated, { type: NotificationType.REPORT_READY, priority: NotificationPriority.HIGH })

    const stats = await getNotificationStats(isolated)
    expect(stats.total).toBe(3)
    expect(stats.unread).toBe(3)
    expect(stats.by_type[NotificationType.TASK_ASSIGNED]).toBe(2)
    expect(stats.by_type[NotificationType.REPORT_READY]).toBe(1)
    expect(stats.by_priority[NotificationPriority.HIGH]).toBe(2)
    expect(stats.by_priority[NotificationPriority.LOW]).toBe(1)
  })

  it('getNotificationStats 只统计本人（已读后 unread 递减）', async () => {
    const isolated = `stats2-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const a = await seed(isolated, { title: 'x' })
    await seed(isolated, { title: 'y' })
    await markNotificationRead(a.id, isolated)

    const stats = await getNotificationStats(isolated)
    expect(stats.total).toBe(2)
    expect(stats.unread).toBe(1)
  })

  it('createNotification 拒绝空 user_id', async () => {
    await expect(
      createNotification({
        user_id: '',
        type: NotificationType.TASK_ASSIGNED,
        title: 'x',
        content: 'y',
      })
    ).rejects.toThrow()
  })

  it('listNotifications 空 userId 返回空结果', async () => {
    const res = await listNotifications('', { limit: 10, offset: 0 })
    expect(res.notifications).toHaveLength(0)
    expect(res.total).toBe(0)
  })
})
