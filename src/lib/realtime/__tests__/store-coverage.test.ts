// @ts-nocheck - T557 新增：store 状态管理覆盖（正常/边界/异常）
import { describe, it, expect, beforeEach } from 'vitest'
import { useRealtimeNotificationStore, createNotificationFromMessage } from '../store'

const store = () => useRealtimeNotificationStore.getState()

function makeNotif(id: string, read = false) {
  return {
    id,
    type: 'task_assigned' as const,
    title: `T-${id}`,
    message: `M-${id}`,
    timestamp: '2026-12-09T00:00:00.000Z',
    priority: 'normal' as const,
    read,
  }
}

describe('useRealtimeNotificationStore', () => {
  beforeEach(() => {
    store().clearAll()
    store().setConnected(false)
  })

  it('正常：初始状态为空且未读计数为 0', () => {
    expect(store().notifications).toEqual([])
    expect(store().unreadCount).toBe(0)
    expect(store().isConnected).toBe(false)
  })

  it('正常：addNotification 插入头部并增加未读计数', () => {
    store().addNotification(makeNotif('a'))
    store().addNotification(makeNotif('b'))
    expect(store().notifications.map(n => n.id)).toEqual(['b', 'a'])
    expect(store().unreadCount).toBe(2)
  })

  it('边界：超过 100 条时截断旧通知（保留最新 100）', () => {
    for (let i = 0; i < 105; i++) store().addNotification(makeNotif(`n${i}`))
    expect(store().notifications).toHaveLength(100)
    expect(store().notifications[0].id).toBe('n104')
    expect(store().notifications[99].id).toBe('n5')
  })

  it('正常：markAsRead 只标记目标并扣减未读', () => {
    store().addNotification(makeNotif('a'))
    store().addNotification(makeNotif('b'))
    store().markAsRead('a')
    expect(store().notifications.find(n => n.id === 'a')?.read).toBe(true)
    expect(store().notifications.find(n => n.id === 'b')?.read).toBe(false)
    expect(store().unreadCount).toBe(1)
  })

  it('边界：markAsRead 不存在的 ID 不抛错', () => {
    store().addNotification(makeNotif('a'))
    expect(() => store().markAsRead('missing')).not.toThrow()
  })

  it('边界：重复 markAsRead 未读计数不下探为负', () => {
    store().addNotification(makeNotif('a'))
    store().markAsRead('a')
    store().markAsRead('a')
    expect(store().unreadCount).toBeGreaterThanOrEqual(0)
  })

  it('正常：markAllAsRead 全部已读且计数归零', () => {
    store().addNotification(makeNotif('a'))
    store().addNotification(makeNotif('b'))
    store().markAllAsRead()
    expect(store().notifications.every(n => n.read)).toBe(true)
    expect(store().unreadCount).toBe(0)
  })

  it('边界：空仓 markAllAsRead 不抛错', () => {
    expect(() => store().markAllAsRead()).not.toThrow()
    expect(store().unreadCount).toBe(0)
  })

  it('正常：removeNotification 删除未读通知扣减计数', () => {
    store().addNotification(makeNotif('a'))
    store().addNotification(makeNotif('b'))
    store().removeNotification('a')
    expect(store().notifications.map(n => n.id)).toEqual(['b'])
    expect(store().unreadCount).toBe(1)
  })

  it('边界：removeNotification 删除已读通知不扣减计数', () => {
    store().addNotification(makeNotif('a'))
    store().markAsRead('a')
    expect(store().unreadCount).toBe(0)
    store().removeNotification('a')
    expect(store().unreadCount).toBe(0)
  })

  it('边界：removeNotification 不存在的 ID 不抛错且状态不变', () => {
    store().addNotification(makeNotif('a'))
    expect(() => store().removeNotification('missing')).not.toThrow()
    expect(store().notifications).toHaveLength(1)
    expect(store().unreadCount).toBe(1)
  })

  it('正常：clearAll 清空列表与计数', () => {
    store().addNotification(makeNotif('a'))
    store().clearAll()
    expect(store().notifications).toEqual([])
    expect(store().unreadCount).toBe(0)
  })

  it('正常：setConnected 切换连接标记', () => {
    store().setConnected(true)
    expect(store().isConnected).toBe(true)
    store().setConnected(false)
    expect(store().isConnected).toBe(false)
  })
})

describe('createNotificationFromMessage', () => {
  it('正常：task:assigned 映射为 task_assigned 与默认标题', () => {
    const n = createNotificationFromMessage({ id: 'm1', type: 'task:assigned', timestamp: '2026-12-09T00:00:00.000Z', payload: {} })
    expect(n.type).toBe('task_assigned')
    expect(n.title).toBe('新任务分配')
    expect(n.read).toBe(false)
  })

  it('边界：未知消息类型回落为 system_announcement 与默认标题', () => {
    const n = createNotificationFromMessage({ id: 'm2', type: 'unknown:thing', timestamp: 't', payload: {} })
    expect(n.type).toBe('system_announcement')
    expect(n.title).toBe('通知')
  })

  it('正常：payload.title/message 覆盖默认文案', () => {
    const n = createNotificationFromMessage({ id: 'm3', type: 'system:announcement', timestamp: 't', payload: { title: '自定义', message: '内容' } })
    expect(n.title).toBe('自定义')
    expect(n.message).toBe('内容')
  })

  it('边界：payload.description 在 message 缺失时作为消息正文', () => {
    const n = createNotificationFromMessage({ id: 'm4', type: 'x', timestamp: 't', payload: { description: 'desc' } })
    expect(n.message).toBe('desc')
  })

  it('异常：空对象不抛错，生成兜底 ID 与 timestamp', () => {
    const n = createNotificationFromMessage({})
    expect(n.id).toMatch(/^notif-/)
    expect(typeof n.timestamp).toBe('string')
    expect(n.type).toBe('system_announcement')
  })

  it('边界：null 入参不抛错', () => {
    expect(() => createNotificationFromMessage(null)).not.toThrow()
  })

  it('正常：显式字段（priority/icon/actionUrl）透传', () => {
    const n = createNotificationFromMessage({
      id: 'm5', type: 'project:updated', timestamp: 't',
      payload: { priority: 'urgent', icon: 'X', actionUrl: '/p/1', actionText: '查看', category: 'success', soundEnabled: false },
    })
    expect(n.priority).toBe('urgent')
    expect(n.icon).toBe('X')
    expect(n.actionUrl).toBe('/p/1')
    expect(n.category).toBe('success')
    expect(n.soundEnabled).toBe(false)
  })

  it('边界：soundEnabled 缺失默认 true', () => {
    const n = createNotificationFromMessage({ id: 'm6', type: 'member:online', timestamp: 't', payload: {} })
    expect(n.soundEnabled).toBe(true)
  })

  it('正常：system:announcement 默认分类为 warning', () => {
    const n = createNotificationFromMessage({ id: 'm7', type: 'system:announcement', timestamp: 't', payload: {} })
    expect(n.category).toBe('warning')
  })
})
