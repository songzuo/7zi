/**
 * Notification Service 边界回归测试（T397）
 *
 * 覆盖本次修复固化的语义：
 *  - notify() 尊重调用方给定的初始已读状态（默认仍是未读）；
 *  - 按 read / type / userId 过滤时，条件必须真正生效；
 *  - markAsRead / markAllAsRead / deleteNotification 的幂等与计数语义。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  NotificationService,
  NotificationType,
  NotificationPriority,
} from '../notification'

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    log: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock('socket.io', () => {
  const mockSocket = {
    id: 'socket-regression',
    join: vi.fn(),
    leave: vi.fn(),
    emit: vi.fn(),
    on: vi.fn(),
  }

  const mockServer = {
    on: vi.fn(),
    to: vi.fn(() => ({ emit: vi.fn() })),
    emit: vi.fn(),
  }

  return {
    // 必须可构造：实现里是 `new SocketIOServer(...)`
    Server: vi.fn(function Server() {
      return mockServer
    }),
  }
})

describe('T397 NotificationService 边界回归', () => {
  let service: NotificationService

  beforeEach(() => {
    service = new NotificationService()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('notify 的初始已读状态', () => {
    it('默认创建为未读通知', async () => {
      const id = await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '标题',
        message: '正文',
      })

      const stored = service.getNotifications().find(n => n.id === id)
      expect(stored?.read).toBe(false)
    })

    it('尊重调用方传入的 read: true', async () => {
      const id = await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '标题',
        message: '正文',
        read: true,
      })

      const stored = service.getNotifications().find(n => n.id === id)
      expect(stored?.read).toBe(true)
    })

    it('初始已读的通知不计入未读数', async () => {
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '未读',
        message: '正文',
      })
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '已读',
        message: '正文',
        read: true,
      })

      expect(service.getUnreadCount()).toBe(1)
    })
  })

  describe('过滤语义', () => {
    beforeEach(async () => {
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '信息',
        message: '正文',
        userId: 'user-1',
      })
      await service.notify({
        type: NotificationType.WARNING,
        priority: NotificationPriority.MEDIUM,
        title: '警告',
        message: '正文',
        userId: 'user-1',
        read: true,
      })
      await service.notify({
        type: NotificationType.ERROR,
        priority: NotificationPriority.HIGH,
        title: '错误',
        message: '正文',
        userId: 'user-2',
      })
    })

    it('按 read 过滤只返回未读通知', () => {
      const unread = service.getNotifications({ read: false })

      expect(unread).toHaveLength(2)
      expect(unread.every(n => n.read === false)).toBe(true)
    })

    it('按 read 过滤只返回已读通知', () => {
      const read = service.getNotifications({ read: true })

      expect(read).toHaveLength(1)
      expect(read[0].title).toBe('警告')
    })

    it('按 type 过滤', () => {
      const errors = service.getNotifications({ type: NotificationType.ERROR })

      expect(errors).toHaveLength(1)
      expect(errors[0].title).toBe('错误')
    })

    it('按 userId 过滤', () => {
      const forUser1 = service.getNotifications({ userId: 'user-1' })

      expect(forUser1).toHaveLength(2)
    })

    it('组合过滤（userId + read）', () => {
      const result = service.getNotifications({ userId: 'user-1', read: false })

      expect(result).toHaveLength(1)
      expect(result[0].title).toBe('信息')
    })

    it('getUnreadCount 支持同样的过滤条件', () => {
      expect(service.getUnreadCount({ userId: 'user-1' })).toBe(1)
      expect(service.getUnreadCount({ userId: 'user-2' })).toBe(1)
      // getUnreadCount 永远统计「未读」，会把 filter.read 强制成 false
      expect(service.getUnreadCount({ read: true })).toBe(2)
    })
  })

  describe('状态变更', () => {
    it('markAsRead 把通知标记为已读并减少未读数', async () => {
      const id = await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '标题',
        message: '正文',
      })

      service.markAsRead(id)

      expect(service.getNotifications().find(n => n.id === id)?.read).toBe(true)
      expect(service.getUnreadCount()).toBe(0)
    })

    it('markAsRead 对不存在的 id 不抛错', () => {
      expect(() => service.markAsRead('not-exist')).not.toThrow()
    })

    it('markAllAsRead 按过滤条件批量标记', async () => {
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: 'A',
        message: '正文',
        userId: 'user-a',
      })
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: 'B',
        message: '正文',
        userId: 'user-b',
      })

      service.markAllAsRead({ userId: 'user-a' })

      expect(service.getUnreadCount({ userId: 'user-a' })).toBe(0)
      expect(service.getUnreadCount({ userId: 'user-b' })).toBe(1)
    })

    it('deleteNotification 删除通知', async () => {
      const id = await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '标题',
        message: '正文',
      })

      service.deleteNotification(id)

      expect(service.getNotifications().find(n => n.id === id)).toBeUndefined()
    })

    it('deleteNotification 对不存在的 id 不抛错', () => {
      expect(() => service.deleteNotification('not-exist')).not.toThrow()
    })

    it('cleanupExpired 不会误删未过期的通知', async () => {
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '标题',
        message: '正文',
      })

      expect(service.cleanupExpired()).toBe(0)
      expect(service.getNotifications().length).toBeGreaterThan(0)
    })

    it('过期通知会被 cleanupExpired 清掉', async () => {
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '过期',
        message: '正文',
        expiresAt: Date.now() - 1000,
      })

      expect(service.cleanupExpired()).toBe(1)
      expect(service.getNotifications()).toHaveLength(0)
    })

    it('getHistory 返回最近的记录', async () => {
      await service.notify({
        type: NotificationType.INFO,
        priority: NotificationPriority.LOW,
        title: '标题',
        message: '正文',
      })

      expect(service.getHistory(10).length).toBeGreaterThan(0)
    })
  })
})
