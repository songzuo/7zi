/**
 * R293-A · notifications DB 层 updateNotification 真实 SQL 测试
 *
 * 用 better-sqlite3 内存库跑真实 UPDATE —— 验证：
 * - 只更新传入字段
 * - status=read 自动写 read_at
 * - updated_at 刷新
 * - 跨用户返回 null（防越权）
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

vi.unmock('@/lib/db/connection')
vi.unmock('@/lib/db')

import { closeDatabase } from '@/lib/db/connection'
import {
  initializeNotificationsTable,
  createNotification,
  getNotification,
  updateNotification,
} from '../notifications'
import { NotificationStatus, NotificationType } from '@/types/notifications'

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

async function seed(userId: string, title = '标题') {
  return createNotification({
    user_id: userId,
    type: NotificationType.TASK_ASSIGNED,
    title,
    content: '内容',
  })
}

describe('updateNotification', () => {
  it('只更新传入的字段，其余保持原值', async () => {
    const created = await seed(USER_A, '原标题')
    const updated = await updateNotification(created.id, USER_A, { title: '新标题' })

    expect(updated).not.toBeNull()
    expect(updated!.title).toBe('新标题')
    expect(updated!.content).toBe(created.content)
    expect(updated!.status).toBe(created.status)
  })

  it('status 改为 read 时自动写 read_at', async () => {
    const created = await seed(USER_A)
    const updated = await updateNotification(created.id, USER_A, {
      status: NotificationStatus.READ,
    })

    expect(updated!.status).toBe(NotificationStatus.READ)
    expect(updated!.read_at).toBeTruthy()
  })

  it('status 改为 archived 不写 read_at', async () => {
    const created = await seed(USER_A)
    const updated = await updateNotification(created.id, USER_A, {
      status: NotificationStatus.ARCHIVED,
    })

    expect(updated!.status).toBe(NotificationStatus.ARCHIVED)
    expect(updated!.read_at).toBeUndefined()
  })

  it('status 改为 unread / archived 时清空既有 read_at（R300-A A-2）', async () => {
    // 与批量层 bulkMarkNotifications 语义对齐：unread / archived 一律 read_at = NULL。
    const created = await seed(USER_A)
    const read = await updateNotification(created.id, USER_A, {
      status: NotificationStatus.READ,
    })
    expect(read!.read_at).toBeTruthy()

    const unread = await updateNotification(created.id, USER_A, {
      status: NotificationStatus.UNREAD,
    })
    expect(unread!.status).toBe(NotificationStatus.UNREAD)
    expect(unread!.read_at).toBeUndefined()

    const readAgain = await updateNotification(created.id, USER_A, {
      status: NotificationStatus.READ,
    })
    expect(readAgain!.read_at).toBeTruthy()

    const archived = await updateNotification(created.id, USER_A, {
      status: NotificationStatus.ARCHIVED,
    })
    expect(archived!.status).toBe(NotificationStatus.ARCHIVED)
    expect(archived!.read_at).toBeUndefined()
  })

  it('updated_at 被刷新', async () => {
    const created = await seed(USER_A)
    await new Promise((r) => setTimeout(r, 5))
    const updated = await updateNotification(created.id, USER_A, { content: '新内容' })

    expect(updated!.content).toBe('新内容')
    expect(new Date(updated!.updated_at).getTime()).toBeGreaterThan(
      new Date(created.updated_at).getTime()
    )
  })

  it('metadata 更新后 JSON 往返正常', async () => {
    const created = await seed(USER_A)
    const updated = await updateNotification(created.id, USER_A, { metadata: { a: 1 } })
    expect(updated!.metadata).toEqual({ a: 1 })
  })

  it('跨用户更新返回 null（防越权）', async () => {
    const created = await seed(USER_A, '原标题')
    const updated = await updateNotification(created.id, USER_B, { title: '越权' })

    expect(updated).toBeNull()
    const still = await getNotification(created.id, USER_A)
    expect(still!.title).toBe('原标题')
  })

  it('记录不存在返回 null', async () => {
    const updated = await updateNotification('nope', USER_A, { title: 'x' })
    expect(updated).toBeNull()
  })

  it('空 id / 空 userId 返回 null', async () => {
    expect(await updateNotification('', USER_A, { title: 'x' })).toBeNull()
    expect(await updateNotification('nope', '', { title: 'x' })).toBeNull()
  })
})
