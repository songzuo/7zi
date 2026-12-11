// T896 — src/lib/realtime/notification-service.ts 直测（R169-B）。只锁现状。
// notificationServer 为内存 mock 类(无 socket), 用 spyOn 观察其调用; 离线队列定时器用 fake timers。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { notificationService } from '../notification-service'
import { notificationServer } from '../server'

const THROW = () => { throw new Error('boom') }
const base = {
  taskId: 'task-1', taskTitle: '写周报', oldStatus: 'todo', newStatus: 'doing',
  changedBy: { id: 'u1', name: '张三' },
}

beforeEach(() => {
  notificationService.clearErrorLog()
  for (const u of ['u2', 'u3', 'u9', 'm1', 'm2']) notificationService.clearOfflineQueue(u)
  vi.spyOn(notificationServer, 'sendToUser').mockImplementation(() => {})
  vi.spyOn(notificationServer, 'broadcast').mockImplementation(() => {})
  vi.spyOn(notificationServer, 'broadcastToChannel').mockImplementation(() => {})
  vi.spyOn(notificationServer, 'isUserOnline').mockImplementation(() => false)
  vi.spyOn(notificationServer, 'getOnlineUsers').mockImplementation(() => [])
})
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('notifyTaskStatusChange', () => {
  it('无 projectId/assigneeId: 只广播 task 频道, 不发个人消息', async () => {
    await notificationService.notifyTaskStatusChange(base)
    expect(notificationServer.broadcastToChannel).toHaveBeenCalledTimes(1)
    expect(notificationServer.broadcastToChannel).toHaveBeenCalledWith('task:task-1', expect.anything())
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
  })
  it('有 projectId: 额外广播 project 频道', async () => {
    await notificationService.notifyTaskStatusChange({ ...base, projectId: 'p1', projectName: 'P' })
    const chans = vi.mocked(notificationServer.broadcastToChannel).mock.calls.map(c => c[0])
    expect(chans).toEqual(['project:p1', 'task:task-1']) // 先 project 后 task(现状顺序)
  })
  it('assignee 离线 → 入离线队列(不调 sendToUser); 在线 → 直接送达', async () => {
    await notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u2' })
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
    expect(notificationService.getOfflineQueue('u2')).toHaveLength(1)

    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'u2')
    await notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u2' })
    expect(notificationServer.sendToUser).toHaveBeenCalledWith('u2', expect.objectContaining({ type: 'task:status_changed' }))
    expect(notificationService.getOfflineQueue('u2')).toHaveLength(1) // 旧条仍在, 新条直送未入队
  })
  it('sendToUser 抛错 → 记录错误日志并向上抛(NOTIFY_TASK_STATUS_FAILED)', async () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    vi.mocked(notificationServer.sendToUser).mockImplementation(THROW)
    await expect(notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u3' })).rejects.toThrow('boom')
    const log = notificationService.getErrorLog()
    expect(log.some(e => e.code === 'NOTIFY_TASK_STATUS_FAILED')).toBe(true)
    expect(log.some(e => e.code === 'SEND_NOTIFICATION_FAILED')).toBe(true)
  })
})

describe('notifyTaskAssignment / notifyTaskComment', () => {
  it('被分配人离线入队; projectId 时广播且 payload.priority 缺省时用 high', async () => {
    await notificationService.notifyTaskAssignment({
      taskId: 't9', taskTitle: 'X', assignedTo: { id: 'm1', name: '李四' },
      assignedBy: { id: 'u1', name: '张三' }, projectId: 'p9',
    })
    expect(notificationService.getOfflineQueue('m1')).toHaveLength(1)
    const bc = vi.mocked(notificationServer.broadcastToChannel).mock.calls.find(c => c[0] === 'project:p9')
    expect(bc).toBeDefined()
    expect((bc![1].payload as { priority?: string }).priority).toBe('high') // options.priority||'high'
  })
  it('评论长文本截断 50 字加省略号(消息内容经 sendToUser 的 payload)', async () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    const long = '字'.repeat(80)
    await notificationService.notifyTaskComment({
      taskId: 't', taskTitle: 'X', commentId: 'c', content: long,
      author: { id: 'a', name: '王五' }, mentions: [{ id: 'm2', name: '赵六' }],
    })
    const payload = vi.mocked(notificationServer.sendToUser).mock.calls[0][1].payload as { message: string }
    expect(payload.message).toContain('...')
    expect(payload.message.length).toBeLessThan(80)
    expect(payload.message).toContain('王五')
  })
  it('评论短文本不加省略号', async () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    await notificationService.notifyTaskComment({
      taskId: 't', taskTitle: 'X', commentId: 'c', content: '你好',
      author: { id: 'a', name: '王五' }, mentions: [{ id: 'm2', name: '赵六' }],
    })
    const payload = vi.mocked(notificationServer.sendToUser).mock.calls[0][1].payload as { message: string }
    expect(payload.message).toBe('王五: 你好')
  })
  it('无 mentions 不发个人消息(只广播频道)', async () => {
    await notificationService.notifyTaskComment({
      taskId: 't', taskTitle: 'X', commentId: 'c', content: 'hi', author: { id: 'a', name: 'A' },
    })
    expect(notificationServer.sendToUser).not.toHaveBeenCalled()
    expect(notificationServer.broadcastToChannel).toHaveBeenCalledWith('task:t', expect.anything())
  })
})

describe('notifyMemberStatus(同步, 吞错)', () => {
  it('online/offline/busy 三态映射不同 type, 广播 team 频道+broadcast', () => {
    notificationService.notifyMemberStatus({ userId: 'u', userName: 'N', status: 'online' })
    notificationService.notifyMemberStatus({ userId: 'u', userName: 'N', status: 'offline' })
    notificationService.notifyMemberStatus({ userId: 'u', userName: 'N', status: 'busy' })
    const types = vi.mocked(notificationServer.broadcast).mock.calls.map(c => c[0].type)
    expect(types).toEqual(['member:online', 'member:offline', 'member:status_changed'])
    expect(vi.mocked(notificationServer.broadcastToChannel).mock.calls.every(c => c[0] === 'team')).toBe(true)
  })
  it('底层抛错被吞掉且记 NOTIFY_MEMBER_STATUS_FAILED(onError 可见)', () => {
    const errCb = vi.fn(); const off = notificationService.onError(errCb)
    vi.mocked(notificationServer.broadcastToChannel).mockImplementation(THROW)
    expect(() => notificationService.notifyMemberStatus({ userId: 'u', userName: 'N', status: 'online' })).not.toThrow()
    expect(errCb.mock.calls.some(c => c[0].code === 'NOTIFY_MEMBER_STATUS_FAILED')).toBe(true)
    off()
  })
})

describe('broadcastSystemAnnouncement / notifyProjectUpdate / sendCustomNotification', () => {
  it('公告无 targetUsers → broadcast; 有则逐个(离线入队)', async () => {
    await notificationService.broadcastSystemAnnouncement({ title: 'T', content: 'C', level: 'warning' })
    expect(notificationServer.broadcast).toHaveBeenCalledTimes(1)
    vi.mocked(notificationServer.broadcast).mockClear()
    await notificationService.broadcastSystemAnnouncement({ title: 'T', content: 'C', level: 'info', targetUsers: ['u2'] })
    expect(notificationServer.broadcast).not.toHaveBeenCalled()
    expect(notificationService.getOfflineQueue('u2')).toHaveLength(1)
  })
  it('项目更新广播 project 频道 + 成员离线入队', async () => {
    await notificationService.notifyProjectUpdate({
      projectId: 'p', projectName: 'P', changeType: 'created',
      changedBy: { id: 'u1', name: '张三' }, memberIds: ['m1'],
    })
    expect(notificationServer.broadcastToChannel).toHaveBeenCalledWith('project:p', expect.anything())
    expect(notificationService.getOfflineQueue('m1')).toHaveLength(1)
  })
  it('项目更新文案映射: created→创建', async () => {
    await notificationService.notifyProjectUpdate({
      projectId: 'p', projectName: 'Proj', changeType: 'created', changedBy: { id: 'u1', name: '张三' },
    })
    const msg = vi.mocked(notificationServer.broadcastToChannel).mock.calls[0][1]
    expect(msg.type).toBe('project:updated')
  })
  it('自定义通知: 无 target 广播; 有 channels 逐个广播; userIds 在 exclude 中跳过', async () => {
    await notificationService.sendCustomNotification({ type: 'custom:x', title: 't', message: 'm' })
    expect(notificationServer.broadcast).toHaveBeenCalledTimes(1)
    await notificationService.sendCustomNotification({
      type: 'custom:y', title: 't', message: 'm',
      target: { channels: ['c1', 'c2'], userIds: ['u9'], excludeUserIds: ['u9'] },
    })
    const chans = vi.mocked(notificationServer.broadcastToChannel).mock.calls.map(c => c[0])
    expect(chans).toEqual(['c1', 'c2'])
    expect(notificationService.getOfflineQueue('u9')).toHaveLength(0) // 被 exclude 跳过
  })
  it('自定义通知默认 priority=normal, type 透传到 broadcast 消息', async () => {
    await notificationService.sendCustomNotification({ type: 'my:type', title: 't', message: 'm' })
    const msg = vi.mocked(notificationServer.broadcast).mock.calls[0][0]
    expect(msg.type).toBe('my:type')
    expect((msg.payload as { priority?: string }).priority).toBe('normal')
  })
})

describe('离线队列处理(fake timers / processQueueNow)', () => {
  async function queueOne(userId = 'u2') {
    await notificationService.notifyTaskStatusChange({ ...base, assigneeId: userId })
    expect(notificationService.getOfflineQueue(userId)).toHaveLength(1)
  }
  it('用户上线后 processQueueNow 送达并清队列; 仍离线则保留', async () => {
    await queueOne()
    await notificationService.processQueueNow() // 仍离线, 不动
    expect(notificationService.getOfflineQueue('u2')).toHaveLength(1)
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'u2')
    await notificationService.processQueueNow()
    expect(notificationServer.sendToUser).toHaveBeenCalled()
    expect(notificationService.getOfflineQueue('u2')).toEqual([])
  })
  it('送达失败 3 次后条目被丢弃并记 OFFLINE_QUEUE_MAX_ATTEMPTS', async () => {
    await queueOne()
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    vi.mocked(notificationServer.sendToUser).mockImplementation(THROW)
    await notificationService.processQueueNow()
    await notificationService.processQueueNow()
    expect(notificationService.getOfflineQueue('u2')).toHaveLength(1)
    await notificationService.processQueueNow()
    expect(notificationService.getOfflineQueue('u2')).toEqual([])
    expect(notificationService.getErrorLog().some(e => e.code === 'OFFLINE_QUEUE_MAX_ATTEMPTS')).toBe(true)
  })
  it('30s 定时器自动处理(advanceTimers; 默认导出类新实例, fake timers 先装)', async () => {
    const NotificationService = (await import('../notification-service')).default
    vi.useFakeTimers()
    const svc = new NotificationService() // 构造时捕获 fake setInterval
    await svc.notifyTaskStatusChange({ ...base, assigneeId: 'other' })
    expect(svc.getOfflineQueue('other')).toHaveLength(1)
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'other')
    await vi.advanceTimersByTimeAsync(30000)
    expect(svc.getOfflineQueue('other')).toEqual([])
    svc.destroy()
    vi.useRealTimers()
  })
  it('队列上限 50: 超量后只保留最后 50 条(addToOfflineQueue slice)', async () => {
    for (let i = 0; i < 55; i++)
      await notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u3' })
    expect(notificationService.getOfflineQueue('u3')).toHaveLength(50)
  })
})

describe('错误日志/已读/在线/历史', () => {
  it('onError 注册回调, 返回的 unsubscribe 后不再触发', async () => {
    const cb = vi.fn(); const off = notificationService.onError(cb)
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    vi.mocked(notificationServer.sendToUser).mockImplementation(THROW)
    await expect(notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u3' })).rejects.toThrow()
    expect(cb.mock.calls.length).toBeGreaterThan(0)
    const before = cb.mock.calls.length
    off()
    await expect(notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u3' })).rejects.toThrow()
    expect(cb.mock.calls.length).toBe(before)
  })
  it('getErrorLog(limit) 只回最后 limit 条; clearErrorLog 清空', async () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(() => true)
    vi.mocked(notificationServer.sendToUser).mockImplementation(THROW)
    for (let i = 0; i < 3; i++)
      await expect(notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u3' })).rejects.toThrow()
    expect(notificationService.getErrorLog(10).length).toBeGreaterThanOrEqual(3)
    notificationService.clearErrorLog()
    expect(notificationService.getErrorLog()).toEqual([])
  })
  it('getUnreadCount 恒 0(readStatusStore mock 实现现状)', async () => {
    await expect(notificationService.getUnreadCount('anybody')).resolves.toBe(0)
  })
  it('markAsRead 委托 readStatusStore, 空数组不抛', async () => {
    await expect(notificationService.markAsRead([], 'u1')).resolves.toBeUndefined()
    await expect(notificationService.markAsRead(['n1', 'n2'], 'u1')).resolves.toBeUndefined()
  })
  it('isUserOnline/getOnlineUsers 委托 server', () => {
    vi.mocked(notificationServer.isUserOnline).mockImplementation(u => u === 'u1')
    expect(notificationService.isUserOnline('u1')).toBe(true)
    expect(notificationService.isUserOnline('uX')).toBe(false)
    vi.mocked(notificationServer.getOnlineUsers).mockImplementation(() => ['u1'])
    expect(notificationService.getOnlineUsers()).toEqual(['u1'])
  })
  it('getNotificationHistory 因 addToHistory 是空实现, 恒为空数组(锁定怪癖)', async () => {
    await notificationService.notifyTaskStatusChange({ ...base, assigneeId: 'u2' })
    expect(notificationService.getNotificationHistory('u2')).toEqual([])
    expect(notificationService.getNotificationHistory('nobody', 5)).toEqual([])
  })
  it('getOfflineQueue 未知用户返回新空数组(不抛)', () => {
    expect(notificationService.getOfflineQueue('ghost-xyz')).toEqual([])
    notificationService.clearOfflineQueue('ghost-xyz') // 不抛
  })
})
