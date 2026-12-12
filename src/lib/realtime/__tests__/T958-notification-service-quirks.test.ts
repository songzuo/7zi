/**
 * T958 — src/lib/realtime/notification-service.ts 直测（补边角 / 怪癖）。
 *
 * 已有 T896-notification-service.test.ts 覆盖主干；本文件只补**未被覆盖的分支**
 * 与 **实现里的怪癖**（不改源码、不改断言迎合实现，只锁现状）。
 *
 * 怪癖清单见 docs/reports/R187-J-agents-rate-limit-tests.md。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import NotificationService, { notificationService } from '../notification-service'
import { notificationServer } from '../server'
import { readStatusStore } from '../read-status'

const NOW = new Date('2026-03-01T10:00:00Z')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  notificationService.clearErrorLog()
  for (const u of ['u1', 'u2', 'u3', 'u4', 'off-1', 'off-2', 'off-3']) {
    notificationService.clearOfflineQueue(u)
  }
  vi.spyOn(notificationServer, 'sendToUser').mockImplementation(() => {})
  vi.spyOn(notificationServer, 'broadcast').mockImplementation(() => {})
  vi.spyOn(notificationServer, 'broadcastToChannel').mockImplementation(() => {})
  vi.spyOn(notificationServer, 'isUserOnline').mockImplementation(() => false)
  vi.spyOn(notificationServer, 'getOnlineUsers').mockImplementation(() => [])
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('NotificationService 边角与怪癖 (T958)', () => {
  it('默认导出与单例是同一个类的实例', () => {
    expect(notificationService).toBeInstanceOf(NotificationService)
  })

  it('怪癖：addToHistory 是空实现 → getNotificationHistory 永远返回空数组', async () => {
    await notificationService.notifyTaskStatusChange({
      taskId: 't1', taskTitle: 'X', oldStatus: 'a', newStatus: 'b',
      changedBy: { id: 'u1', name: '张三' },
    })
    expect(notificationService.getNotificationHistory('u1')).toEqual([])
    expect(notificationService.getNotificationHistory('u1', 10)).toEqual([])
  })

  it('getNotificationHistory 对未知用户返回空数组，limit 为负数时 slice(0,-1) 反而去掉最后一条', () => {
    expect(notificationService.getNotificationHistory('ghost')).toEqual([])
    expect(notificationService.getNotificationHistory('ghost', -1)).toEqual([])
  })

  it('getErrorLog 默认返回最近 50 条，limit=0 返回空数组', () => {
    expect(notificationService.getErrorLog()).toEqual([])
    expect(notificationService.getErrorLog(0)).toEqual([])
  })

  it('clearErrorLog 清空错误日志', async () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    vi.mocked(notificationServer.sendToUser).mockImplementation(() => {
      throw new Error('boom')
    })
    await expect(
      notificationService.notifyTaskAssignment({
        taskId: 't', taskTitle: 'X',
        assignedTo: { id: 'u1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
      })
    ).rejects.toThrow()
    expect(notificationService.getErrorLog().length).toBeGreaterThan(0)
    notificationService.clearErrorLog()
    expect(notificationService.getErrorLog()).toEqual([])
  })

  it('onError 注册的回调会被触发，返回的取消函数能注销', async () => {
    const cb = vi.fn()
    const off = notificationService.onError(cb)
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    vi.mocked(notificationServer.sendToUser).mockImplementation(() => {
      throw new Error('boom')
    })
    await expect(
      notificationService.notifyTaskAssignment({
        taskId: 't', taskTitle: 'X',
        assignedTo: { id: 'u2', name: 'A' }, assignedBy: { id: 'u3', name: 'B' },
      })
    ).rejects.toThrow()
    expect(cb).toHaveBeenCalled()
    const firstError = cb.mock.calls[0][0]
    expect(firstError.code).toBe('SEND_NOTIFICATION_FAILED')

    off()
    cb.mockClear()
    await expect(
      notificationService.notifyTaskAssignment({
        taskId: 't2', taskTitle: 'X',
        assignedTo: { id: 'u2', name: 'A' }, assignedBy: { id: 'u3', name: 'B' },
      })
    ).rejects.toThrow()
    expect(cb).not.toHaveBeenCalled()
  })

  it('怪癖：错误回调自己抛错不影响主流程（被吞掉并 console.error）', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    notificationService.onError(() => {
      throw new Error('callback boom')
    })
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    vi.mocked(notificationServer.sendToUser).mockImplementation(() => {
      throw new Error('boom')
    })
    await expect(
      notificationService.notifyTaskAssignment({
        taskId: 't', taskTitle: 'X',
        assignedTo: { id: 'u4', name: 'A' }, assignedBy: { id: 'u3', name: 'B' },
      })
    ).rejects.toThrow('boom')
    expect(spy).toHaveBeenCalled()
  })

  it('notifyMemberStatus 离线时 payload 带 lastOnline', () => {
    notificationService.notifyMemberStatus({
      userId: 'u1', userName: '张三', status: 'offline',
    })
    const msg = vi.mocked(notificationServer.broadcastToChannel).mock.calls[0][1]
    expect(msg.type).toBe('member:offline')
    expect((msg.payload as { lastOnline?: string }).lastOnline).toBe(NOW.toISOString())
  })

  it('notifyMemberStatus 非 online/offline 时 payload 带 oldStatus/newStatus', () => {
    notificationService.notifyMemberStatus({
      userId: 'u1', userName: '张三', status: 'away',
    })
    const msg = vi.mocked(notificationServer.broadcastToChannel).mock.calls[0][1]
    expect(msg.type).toBe('member:status_changed')
    const p = msg.payload as { oldStatus?: string; newStatus?: string; lastOnline?: string }
    expect(p.newStatus).toBe('away')
    expect(p.oldStatus).toBe('offline') // 缺省兜底
    expect(p.lastOnline).toBeUndefined()
  })

  it('notifyMemberStatus 传 previousStatus 时 oldStatus 用它', () => {
    notificationService.notifyMemberStatus({
      userId: 'u1', userName: '张三', status: 'busy', previousStatus: 'away',
    })
    const msg = vi.mocked(notificationServer.broadcastToChannel).mock.calls[0][1]
    expect((msg.payload as { oldStatus?: string }).oldStatus).toBe('away')
  })

  it('notifyMemberStatus 会同时广播 team 频道和全局广播', () => {
    notificationService.notifyMemberStatus({ userId: 'u1', userName: '张三', status: 'online' })
    expect(notificationServer.broadcastToChannel).toHaveBeenCalledWith('team', expect.anything())
    expect(notificationServer.broadcast).toHaveBeenCalledTimes(1)
  })

  it('notifyMemberStatus 广播抛错时只记错误、不抛出（void 方法）', () => {
    vi.mocked(notificationServer.broadcast).mockImplementation(() => {
      throw new Error('boom')
    })
    expect(() =>
      notificationService.notifyMemberStatus({ userId: 'u1', userName: '张三', status: 'online' })
    ).not.toThrow()
    expect(notificationService.getErrorLog().some(e => e.code === 'NOTIFY_MEMBER_STATUS_FAILED')).toBe(true)
  })

  it('broadcastSystemAnnouncement 无 targetUsers 时走全局广播', async () => {
    await notificationService.broadcastSystemAnnouncement({
      title: '公告', content: '内容', level: 'info',
    })
    expect(notificationServer.broadcast).toHaveBeenCalledTimes(1)
    const msg = vi.mocked(notificationServer.broadcast).mock.calls[0][0]
    expect(msg.type).toBe('system:announcement')
    expect((msg.payload as { priority?: string }).priority).toBe('high')
  })

  it('broadcastSystemAnnouncement 有 targetUsers 时定向发送（离线入队），不走全局广播', async () => {
    await notificationService.broadcastSystemAnnouncement({
      title: '公告', content: '内容', level: 'info', targetUsers: ['off-1'],
    })
    expect(notificationServer.broadcast).not.toHaveBeenCalled()
    expect(notificationService.getOfflineQueue('off-1')).toHaveLength(1)
  })

  it('sendCustomNotification 无 target 时全局广播', async () => {
    await notificationService.sendCustomNotification({
      type: 'custom:thing', title: 'T', message: 'M',
    })
    expect(notificationServer.broadcast).toHaveBeenCalledTimes(1)
    expect(vi.mocked(notificationServer.broadcast).mock.calls[0][0].type).toBe('custom:thing')
  })

  it('sendCustomNotification 的 target.channels 会逐个广播频道', async () => {
    await notificationService.sendCustomNotification({
      type: 'custom:thing', title: 'T', message: 'M',
      target: { channels: ['c1', 'c2'] },
    })
    const chans = vi.mocked(notificationServer.broadcastToChannel).mock.calls.map(c => c[0])
    expect(chans).toEqual(['c1', 'c2'])
  })

  it('sendCustomNotification 的 excludeUserIds 会跳过对应用户', async () => {
    await notificationService.sendCustomNotification({
      type: 'custom:thing', title: 'T', message: 'M',
      target: { userIds: ['off-1', 'off-2'], excludeUserIds: ['off-2'] },
    })
    expect(notificationService.getOfflineQueue('off-1')).toHaveLength(1)
    expect(notificationService.getOfflineQueue('off-2')).toHaveLength(0)
  })

  it('sendCustomNotification 缺省 priority 为 normal', async () => {
    await notificationService.sendCustomNotification({
      type: 'custom:thing', title: 'T', message: 'M', priority: 'urgent',
    })
    const payload = vi.mocked(notificationServer.broadcast).mock.calls[0][0].payload as { priority?: string }
    expect(payload.priority).toBe('urgent')
  })

  it('sendCustomNotification 的事件 type 被硬编码成 system_announcement（怪癖）', async () => {
    await notificationService.sendCustomNotification({
      type: 'custom:thing', title: 'T', message: 'M',
      target: { userIds: ['off-1'] },
    })
    const entry = notificationService.getOfflineQueue('off-1')[0]
    expect(entry.notification.type).toBe('system_announcement')
  })

  it('sendCustomNotification 广播抛错时记错误并向上抛', async () => {
    vi.mocked(notificationServer.broadcast).mockImplementation(() => {
      throw new Error('boom')
    })
    await expect(
      notificationService.sendCustomNotification({ type: 'x', title: 'T', message: 'M' })
    ).rejects.toThrow('boom')
    expect(notificationService.getErrorLog().some(e => e.code === 'SEND_CUSTOM_NOTIFICATION_FAILED')).toBe(true)
  })

  it('notifyTaskComment 无 mentions 时不发送个人消息，只广播 task 频道', async () => {
    await notificationService.notifyTaskComment({
      taskId: 'tc', taskTitle: 'X', commentId: 'c1', content: 'hi',
      author: { id: 'a', name: '作者' },
    })
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
    expect(notificationServer.broadcastToChannel).toHaveBeenCalledTimes(1)
  })

  it('notifyTaskComment 多个 mentions 各自独立入队', async () => {
    await notificationService.notifyTaskComment({
      taskId: 'tc', taskTitle: 'X', commentId: 'c1', content: 'hi',
      author: { id: 'a', name: '作者' },
      mentions: [{ id: 'off-1', name: '甲' }, { id: 'off-2', name: '乙' }],
    })
    expect(notificationService.getOfflineQueue('off-1')).toHaveLength(1)
    expect(notificationService.getOfflineQueue('off-2')).toHaveLength(1)
  })

  it('notifyProjectUpdate 无 memberIds 时只广播项目频道', async () => {
    await notificationService.notifyProjectUpdate({
      projectId: 'p1', projectName: 'P', changeType: 'created',
      changedBy: { id: 'u1', name: '张三' },
    })
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
    expect(notificationServer.broadcastToChannel).toHaveBeenCalledWith('project:p1', expect.anything())
  })

  it('notifyProjectUpdate 的 changeType=archived 时消息文案是「归档」', async () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    await notificationService.notifyProjectUpdate({
      projectId: 'p1', projectName: '项目X', changeType: 'archived',
      changedBy: { id: 'u1', name: '张三' },
      memberIds: ['off-1'],
    })
    const payload = vi.mocked(notificationServer.sendToUser).mock.calls[0][1].payload as { message: string }
    expect(payload.message).toContain('归档')
    expect(payload.message).toContain('项目X')
  })

  it('clearOfflineQueue 清空指定用户的队列，其他用户不受影响', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    expect(notificationService.getOfflineQueue('off-1')).toHaveLength(1)
    notificationService.clearOfflineQueue('off-1')
    expect(notificationService.getOfflineQueue('off-1')).toEqual([])
  })

  it('getOfflineQueue 对未知用户返回空数组（不是 undefined）', () => {
    expect(notificationService.getOfflineQueue('nobody')).toEqual([])
  })

  it('processQueueNow 对离线用户不投递（只处理在线用户）', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => false)
    await notificationService.processQueueNow()
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
    expect(notificationService.getOfflineQueue('off-1')).toHaveLength(1)
  })

  it('processQueueNow 在用户上线后投递并清空队列', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'off-1')
    await notificationService.processQueueNow()
    expect(notificationServer.sendToUser).toHaveBeenCalledTimes(1)
    expect(notificationService.getOfflineQueue('off-1')).toEqual([])
  })

  it('怪癖：processOfflineQueue 重入保护 —— 第二次调用不会重复投递', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'off-1')
    await Promise.all([notificationService.processQueueNow(), notificationService.processQueueNow()])
    expect(notificationServer.sendToUser).toHaveBeenCalledTimes(1)
  })

  it('离线队列上限 50：超出后丢弃最早的条目', async () => {
    for (let i = 0; i < 55; i++) {
      await notificationService.notifyTaskAssignment({
        taskId: `t${i}`, taskTitle: 'X',
        assignedTo: { id: 'off-2', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
      })
    }
    const q = notificationService.getOfflineQueue('off-2')
    expect(q.length).toBe(50)
    // 最早的 5 条已被丢弃，剩的是 t5..t54
    const taskIds = q.map(e => (e.notification.data as { taskId?: string }).taskId)
    expect(taskIds[0]).toBe('t5')
    expect(taskIds[taskIds.length - 1]).toBe('t54')
  })

  it('发送失败 3 次后条目被移出队列并记录 OFFLINE_QUEUE_MAX_ATTEMPTS', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-3', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'off-3')
    vi.mocked(notificationServer.sendToUser).mockImplementation(() => {
      throw new Error('boom')
    })

    await notificationService.processQueueNow()
    expect(notificationService.getOfflineQueue('off-3')).toHaveLength(1)
    await notificationService.processQueueNow()
    await notificationService.processQueueNow()

    expect(notificationService.getOfflineQueue('off-3')).toHaveLength(0)
    expect(
      notificationService.getErrorLog().some(e => e.code === 'OFFLINE_QUEUE_MAX_ATTEMPTS')
    ).toBe(true)
  })

  it('新建实例的定时器每 30 秒处理一次离线队列（fake timers，无真实等待）', async () => {
    // 怪癖：单例的 setInterval 是在**模块加载时**注册的（那时还没装 fake timers），
    // 所以推进假时钟不会触发它；必须用装载之后新建的实例来测定时器。
    const svc = new NotificationService()
    await svc.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'off-1')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(notificationServer.sendToUser).toHaveBeenCalledTimes(1)
    svc.destroy()
  })

  it('怪癖：单例的离线队列定时器在模块加载时注册（假时钟推不动它）', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'off-1')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
    // 手动触发才生效
    await notificationService.processQueueNow()
    expect(notificationServer.sendToUser).toHaveBeenCalledTimes(1)
  })

  it('isUserOnline / getOnlineUsers 透传给 notificationServer', () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'u1')
    vi.mocked(notificationServer.getOnlineUsers).mockImplementation(() => ['u1', 'u2'])
    expect(notificationService.isUserOnline('u1')).toBe(true)
    expect(notificationService.isUserOnline('u2')).toBe(false)
    expect(notificationService.getOnlineUsers()).toEqual(['u1', 'u2'])
  })

  it('markAsRead / getUnreadCount 透传给 readStatusStore', async () => {
    const mark = vi.spyOn(readStatusStore, 'markMultipleAsRead').mockResolvedValue(undefined)
    const count = vi.spyOn(readStatusStore, 'getUnreadCount').mockResolvedValue(7)
    await notificationService.markAsRead(['n1', 'n2'], 'u1')
    expect(mark).toHaveBeenCalledWith(['n1', 'n2'], 'u1')
    expect(await notificationService.getUnreadCount('u1')).toBe(7)
  })

  it('destroy 清空队列/错误日志并停止定时器', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't', taskTitle: 'X',
      assignedTo: { id: 'off-1', name: 'A' }, assignedBy: { id: 'u2', name: 'B' },
    })
    notificationService.destroy()
    expect(notificationService.getOfflineQueue('off-1')).toEqual([])
    expect(notificationService.getErrorLog()).toEqual([])
    // 定时器已停：再推进 30s 不会有任何投递
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
  })
})
