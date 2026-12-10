// @ts-nocheck - T557 新增：server 单例 + 退避计算 + hook 定时器行为覆盖
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import NotificationServer, { notificationServer } from '../server'
import {
  useWebSocket,
  calculateReconnectDelay,
  MAX_RECONNECT_DELAY,
  generateMessageId,
  createMessage,
  isMessageType,
} from '../useWebSocket'

describe('NotificationServer 单例', () => {
  beforeEach(() => notificationServer.clearAll())

  it('正常：connectUser 后 isUserOnline 为 true', () => {
    notificationServer.connectUser('u1')
    expect(notificationServer.isUserOnline('u1')).toBe(true)
    expect(notificationServer.getOnlineUsers()).toContain('u1')
  })

  it('边界：重复 connectUser 幂等（不产生重复条目）', () => {
    notificationServer.connectUser('u1')
    notificationServer.connectUser('u1')
    expect(notificationServer.getOnlineUsers()).toEqual(['u1'])
  })

  it('正常：disconnectUser 后离线且频道订阅被摘除', () => {
    notificationServer.connectUser('u1')
    notificationServer.subscribeToChannel('u1', 'room-1')
    expect(notificationServer.getChannelSubscriberCount('room-1')).toBe(1)
    notificationServer.disconnectUser('u1')
    expect(notificationServer.isUserOnline('u1')).toBe(false)
    expect(notificationServer.getChannelSubscriberCount('room-1')).toBe(0)
  })

  it('异常：对未连接用户 disconnect/subscribe 不抛错', () => {
    expect(() => notificationServer.disconnectUser('ghost')).not.toThrow()
    expect(() => notificationServer.subscribeToChannel('ghost', 'c1')).not.toThrow()
    expect(notificationServer.getChannelSubscriberCount('c1')).toBe(0)
  })

  it('正常：unsubscribeFromChannel 摘除订阅计数', () => {
    notificationServer.connectUser('u1')
    notificationServer.subscribeToChannel('u1', 'room-1')
    notificationServer.unsubscribeFromChannel('u1', 'room-1')
    expect(notificationServer.getChannelSubscriberCount('room-1')).toBe(0)
  })

  it('边界：重复订阅同频道计数不叠加', () => {
    notificationServer.connectUser('u1')
    notificationServer.subscribeToChannel('u1', 'room-1')
    notificationServer.subscribeToChannel('u1', 'room-1')
    expect(notificationServer.getChannelSubscriberCount('room-1')).toBe(1)
  })

  it('边界：未知频道订阅者数返回 0', () => {
    expect(notificationServer.getChannelSubscriberCount('nope')).toBe(0)
  })

  it('清理：clearAll 清空连接与订阅', () => {
    notificationServer.connectUser('u1')
    notificationServer.subscribeToChannel('u1', 'room-1')
    notificationServer.clearAll()
    expect(notificationServer.getOnlineUsers()).toEqual([])
    expect(notificationServer.getChannelSubscriberCount('room-1')).toBe(0)
  })

  it('正常：broadcast 三方法为 no-op 不抛错', () => {
    const msg = { type: 't', id: '1', timestamp: 'ts' }
    expect(() => notificationServer.broadcast(msg)).not.toThrow()
    expect(() => notificationServer.broadcastToChannel('c', msg)).not.toThrow()
    expect(() => notificationServer.sendToUser('u1', msg)).not.toThrow()
  })

  it('隔离：两个实例状态独立', () => {
    const a = new NotificationServer()
    a.connectUser('u1')
    expect(a.isUserOnline('u1')).toBe(true)
    expect(notificationServer.isUserOnline('u1')).toBe(false)
  })
})

describe('calculateReconnectDelay（T557 回归）', () => {
  it('正常：MAX_RECONNECT_DELAY 为 30000', () => {
    expect(MAX_RECONNECT_DELAY).toBe(30000)
  })

  it('正常：attempt=1 用基础间隔，多次按 factor 指数增长', () => {
    expect(calculateReconnectDelay(1, 1000, 2)).toBe(1000)
    expect(calculateReconnectDelay(2, 1000, 2)).toBe(2000)
    expect(calculateReconnectDelay(3, 1000, 2)).toBe(4000)
    expect(calculateReconnectDelay(4, 1000, 2)).toBe(8000)
  })

  it('边界：factor=1 退化固定间隔', () => {
    expect(calculateReconnectDelay(10, 500, 1)).toBe(500)
  })

  it('边界：factor<1 按 1 处理（不产生递减）', () => {
    expect(calculateReconnectDelay(3, 1000, 0.5)).toBe(1000)
    expect(calculateReconnectDelay(3, 1000, 0)).toBe(1000)
    expect(calculateReconnectDelay(3, 1000, -2)).toBe(1000)
  })

  it('边界：attempt<1 按 1 处理', () => {
    expect(calculateReconnectDelay(0, 1000, 2)).toBe(1000)
    expect(calculateReconnectDelay(-5, 1000, 2)).toBe(1000)
  })

  it('上限：超过 maxDelay 被钳制', () => {
    expect(calculateReconnectDelay(20, 1000, 2, 5000)).toBe(5000)
    expect(calculateReconnectDelay(50, 1000, 2)).toBe(MAX_RECONNECT_DELAY)
  })

  it('异常：非有限输入不产生 NaN', () => {
    const cases = [
      calculateReconnectDelay(NaN, 1000, 2),
      calculateReconnectDelay(2, NaN, 2),
      calculateReconnectDelay(2, 1000, NaN),
      calculateReconnectDelay(2, 1000, 2, NaN),
      calculateReconnectDelay(Infinity, 1000, 2),
    ]
    cases.forEach(v => expect(Number.isFinite(v)).toBe(true))
  })

  it('边界：baseInterval=0 返回 0；负数不为负', () => {
    expect(calculateReconnectDelay(1, 0, 2)).toBe(0)
    expect(calculateReconnectDelay(1, -100, 2)).toBeGreaterThanOrEqual(0)
  })

  it('边界：maxDelay 非法（0/负）回落默认上限', () => {
    expect(calculateReconnectDelay(20, 1000, 2, 0)).toBe(MAX_RECONNECT_DELAY)
    expect(calculateReconnectDelay(20, 1000, 2, -1)).toBe(MAX_RECONNECT_DELAY)
  })

  it('正常：结果取整', () => {
    expect(Number.isInteger(calculateReconnectDelay(3, 333, 1.5))).toBe(true)
  })

  it('正常：generateMessageId/createMessage/isMessageType 工具链', () => {
    const m = createMessage<{ v: number }>('task:assigned', { v: 1 })
    expect(isMessageType(m, 'task:assigned')).toBe(true)
    expect(isMessageType(m, 'task:comment')).toBe(false)
    expect(m.id).toBeTruthy()
    expect(new Set([generateMessageId(), generateMessageId()]).size).toBe(2)
  })
})

describe('useWebSocket fake timers 重连节奏', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('正常：disconnect 后 fake timers 推进不触发重连', async () => {
    const { result } = renderHook(() =>
      useWebSocket({
        url: 'ws://localhost:3000',
        autoConnect: false,
        reconnectOnClose: true,
        reconnectInterval: 100,
      })
    )
    act(() => result.current.disconnect())
    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(result.current.status).toBe('closed')
    expect(result.current.getWebSocket()).toBeNull()
  })
})
