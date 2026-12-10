/**
 * T657 新增覆盖：NotificationService（真实类）过滤/计数/历史/过期清理
 * 不 initialization Socket.IO（io=null 分支）—— 被测逻辑全部真实引用，
 * 仅 socket.io 不初始化是该类既有无 IO 路径，不 mock 被测方法。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  NotificationService,
  NotificationType,
  NotificationPriority,
} from '../notification'

function base(overrides: Record<string, unknown> = {}) {
  return {
    type: NotificationType.INFO,
    priority: NotificationPriority.HIGH,
    title: 't',
    message: 'm',
    ...overrides,
  } as Parameters<NotificationService['notify']>[0]
}

describe('T657 NotificationService 核心（无 IO）', () => {
  let svc: NotificationService

  beforeEach(() => {
    svc = new NotificationService()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('notify 生成 id、默认 read=false、createdAt 填充并可按 id 读回', async () => {
    const id = await svc.notify(base({ userId: 'u1' }))
    expect(id).toMatch(/^notif_/)
    const item = svc.getNotifications()[0]
    expect(item.id).toBe(id)
    expect(item.read).toBe(false)
    expect(typeof item.createdAt).toBe('number')
  })

  it('filter：type 数组 / 单值、priority、userId/teamId/taskId 组合过滤', async () => {
    await svc.notify(base({ type: NotificationType.INFO, userId: 'u1', priority: NotificationPriority.HIGH }))
    await svc.notify(base({ type: NotificationType.ERROR, userId: 'u2', teamId: 'tm1', priority: NotificationPriority.LOW }))
    await svc.notify(base({ type: NotificationType.INFO, userId: 'u1', taskId: 'task-9', priority: NotificationPriority.LOW }))

    expect(svc.getNotifications({ type: NotificationType.INFO })).toHaveLength(2)
    expect(
      svc.getNotifications({
        type: [NotificationType.INFO, NotificationType.ERROR],
        priority: [NotificationPriority.LOW],
      })
    ).toHaveLength(2)
    expect(svc.getNotifications({ userId: 'u1' })).toHaveLength(2)
    expect(svc.getNotifications({ teamId: 'tm1' })).toHaveLength(1)
    expect(svc.getNotifications({ taskId: 'task-9' })).toHaveLength(1)
    expect(svc.getNotifications({ userId: 'nope' })).toHaveLength(0)
  })

  it('filter since：只保留 createdAt >= since 的通知（fake time）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'))
    try {
      await svc.notify(base({ title: 'old' }))
      vi.setSystemTime(new Date('2026-12-09T11:00:00Z'))
      await svc.notify(base({ title: 'new' }))

      const since = new Date('2026-12-09T10:30:00Z').getTime()
      const res = svc.getNotifications({ since })
      expect(res).toHaveLength(1)
      expect(res[0].title).toBe('new')
    } finally {
      vi.useRealTimers()
    }
  })

  it('getUnreadCount 只计未读；markAsRead 后计数下降，已读通知不再计入', async () => {
    const a = await svc.notify(base({ userId: 'u1' }))
    await svc.notify(base({ userId: 'u1' }))
    await svc.notify(base({ userId: 'u2' }))

    expect(svc.getUnreadCount({ userId: 'u1' })).toBe(2)
    svc.markAsRead(a)
    expect(svc.getUnreadCount({ userId: 'u1' })).toBe(1)
    expect(svc.getNotifications({ read: true })).toHaveLength(1)
  })

  it('markAllAsRead（带过滤）仅标记匹配项；无过滤标记全部', async () => {
    await svc.notify(base({ userId: 'u1' }))
    await svc.notify(base({ userId: 'u2' }))

    svc.markAllAsRead({ userId: 'u1' })
    expect(svc.getUnreadCount({ userId: 'u1' })).toBe(0)
    expect(svc.getUnreadCount({ userId: 'u2' })).toBe(1)

    svc.markAllAsRead()
    expect(svc.getUnreadCount()).toBe(0)
  })

  it('deleteNotification 删除后不可见；对不存在 id 不抛错', async () => {
    const id = await svc.notify(base())
    svc.deleteNotification(id)
    expect(svc.getNotifications()).toHaveLength(0)
    expect(() => svc.deleteNotification('missing-id')).not.toThrow()
    expect(() => svc.markAsRead('missing-id')).not.toThrow()
  })

  it('getHistory 按插入逆序（最新在前）且 limit 生效', async () => {
    await svc.notify(base({ title: 'first' }))
    await svc.notify(base({ title: 'second' }))
    await svc.notify(base({ title: 'third' }))

    expect(svc.getHistory(2).map(n => n.title)).toEqual(['third', 'second'])
    expect(svc.getHistory()).toHaveLength(3)
  })

  it('cleanupExpired 只清理 expiresAt 已过的通知并返回计数（fake time）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T12:00:00Z'))
    try {
      const now = Date.now()
      await svc.notify(base({ title: 'expired', expiresAt: now - 1 }))
      await svc.notify(base({ title: 'alive', expiresAt: now + 60_000 }))
      await svc.notify(base({ title: 'no-expiry' }))

      expect(svc.cleanupExpired()).toBe(1)
      expect(svc.getNotifications().map(n => n.title).sort()).toEqual(['alive', 'no-expiry'])
      // 再次清理无过期项 → 0
      expect(svc.cleanupExpired()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('getNotifications 按 createdAt 倒序（fake time 推进后新通知在前）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T09:00:00Z'))
    try {
      await svc.notify(base({ title: 'early' }))
      vi.setSystemTime(new Date('2026-12-09T09:05:00Z'))
      await svc.notify(base({ title: 'late' }))

      expect(svc.getNotifications().map(n => n.title)).toEqual(['late', 'early'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('notify 显式 read=true 时尊重入参；getIO 在未初始化时为 null', async () => {
    await svc.notify(base({ read: true }))
    expect(svc.getNotifications({ read: true })).toHaveLength(1)
    expect(svc.getUnreadCount()).toBe(0)
    expect(svc.getIO()).toBeNull()
  })
})
