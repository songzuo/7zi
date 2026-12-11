// @ts-nocheck - Test file with complex type issues
/**
 * 实时通信域边界回归测试（增强版 WebSocket Hook + MessageStore）
 *
 * 覆盖：
 * - useEnhancedWebSocket：连接状态机、离线队列、优先级、去重、统计、监听器
 * - MessageStore：离线消息 TTL / 上限 / 清理 / 编辑删除 / 反应 / 置顶
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

// 隔离 socket.io-client：避免测试真实发起网络连接
const { mockIo, socketInstances } = vi.hoisted(() => {
  const instances: any[] = []
  const mockIo = vi.fn((_url: string, _opts?: unknown) => {
    const socket: any = {
      connected: false,
      on: vi.fn(function (this: any, _event: string, _handler: unknown) {
        return socket
      }),
      emit: vi.fn(),
      disconnect: vi.fn(() => {
        socket.connected = false
      }),
      removeAllListeners: vi.fn(),
    }
    instances.push(socket)
    return socket
  })
  return { mockIo, socketInstances: instances }
})

vi.mock('socket.io-client', () => ({ io: mockIo }))

import { useEnhancedWebSocket, MessagePriority } from '../useEnhancedWebSocket'
import {
  MessageStore,
  getMessageStore,
  resetMessageStore,
} from '@/lib/websocket/message-store'

// ============================================================================
// useEnhancedWebSocket
// ============================================================================

describe('useEnhancedWebSocket 边界回归', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const baseConfig = {
    url: 'http://localhost:3000',
    autoConnect: false,
  } as const

  describe('初始化状态机', () => {
    it('初始状态为 disconnected', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(result.current.connectionState).toBe('disconnected')
      expect(result.current.isConnected).toBe(false)
    })

    it('初始消息列表为空', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(result.current.messages).toEqual([])
      expect(result.current.lastMessage).toBe(null)
    })

    it('初始统计全部归零', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(result.current.stats.messagesSent).toBe(0)
      expect(result.current.stats.messagesReceived).toBe(0)
      expect(result.current.stats.reconnectCount).toBe(0)
      expect(result.current.stats.connectionDuration).toBe(0)
      expect(result.current.stats.lastConnected).toBe(null)
      expect(result.current.stats.lastDisconnected).toBe(null)
    })

    it('初始离线队列统计归零', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(result.current.stats.offlineQueueSize).toBe(0)
      expect(result.current.stats.offlineQueueDedupCount).toBe(0)
      expect(result.current.stats.offlineQueueDroppedCount).toBe(0)
    })

    it('autoConnect=false 时不会发起连接', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(result.current.isConnected).toBe(false)
    })

    it('autoConnect=false 时离线队列为空', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(result.current.getOfflineQueue()).toEqual([])
    })
  })

  describe('离线队列', () => {
    it('未连接时发送的消息进入离线队列', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: true })
      )

      act(() => {
        result.current.send('task:comment', { body: 'hi' })
      })

      expect(result.current.getOfflineQueue()).toHaveLength(1)
      expect(result.current.stats.offlineQueueSize).toBe(1)
    })

    it('enableOfflineQueue=false 时不排队', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: false })
      )

      act(() => {
        result.current.send('task:comment', { body: 'hi' })
      })

      expect(result.current.getOfflineQueue()).toHaveLength(0)
    })

    it('离线队列条目带有优先级', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: true })
      )

      act(() => {
        result.current.send('task:assigned', { id: 1 }, MessagePriority.URGENT)
      })

      const queue = result.current.getOfflineQueue()
      expect(queue[0].priority).toBe(MessagePriority.URGENT)
    })

    it('未显式指定优先级时按消息类型推断', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: true })
      )

      act(() => {
        result.current.send('heartbeat', {})
      })
      act(() => {
        result.current.send('system:announcement', {})
      })

      const queue = result.current.getOfflineQueue()
      const heartbeat = queue.find(m => m.type === 'heartbeat')
      const announcement = queue.find(m => m.type === 'system:announcement')

      expect(heartbeat?.priority).toBe(MessagePriority.LOW)
      expect(announcement?.priority).toBe(MessagePriority.HIGH)
    })

    it('离线队列超出上限时按 FIFO 丢弃最旧消息', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({
          ...baseConfig,
          enableOfflineQueue: true,
          offlineQueueSize: 2,
          offlineQueuePriorityThreshold: 1,
        })
      )

      act(() => {
        result.current.send('a', { n: 1 })
        result.current.send('b', { n: 2 })
        result.current.send('c', { n: 3 })
      })

      const queue = result.current.getOfflineQueue()
      expect(queue.length).toBeLessThanOrEqual(2)
      expect(result.current.stats.offlineQueueDroppedCount).toBeGreaterThan(0)
    })

    it('超过优先级阈值时优先保留高优先级消息', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({
          ...baseConfig,
          enableOfflineQueue: true,
          offlineQueueSize: 2,
          offlineQueuePriorityThreshold: 0.5,
        })
      )

      act(() => {
        result.current.send('low', { n: 1 }, MessagePriority.LOW)
        result.current.send('low2', { n: 2 }, MessagePriority.LOW)
      })
      act(() => {
        result.current.send('high', { n: 3 }, MessagePriority.URGENT)
      })

      const queue = result.current.getOfflineQueue()
      expect(queue.length).toBeLessThanOrEqual(2)
      expect(queue.some(m => m.id === 'high' || m.type === 'high')).toBe(true)
    })

    it('离线队列消息带唯一 id', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: true })
      )

      act(() => {
        result.current.send('a', {})
        result.current.send('b', {})
      })

      const ids = result.current.getOfflineQueue().map(m => m.id)
      expect(new Set(ids).size).toBe(ids.length)
    })

    it('离线队列消息带 timestamp', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: true })
      )

      act(() => {
        result.current.send('a', {})
      })

      expect(result.current.getOfflineQueue()[0].timestamp).toBeDefined()
    })

    it('getOfflineQueue 返回副本，外部修改不影响内部队列', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: true })
      )

      act(() => {
        result.current.send('a', {})
      })

      const queue = result.current.getOfflineQueue()
      queue.length = 0

      expect(result.current.getOfflineQueue()).toHaveLength(1)
    })

    it('clearMessages 清空消息与 lastMessage', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, enableOfflineQueue: true })
      )

      act(() => {
        result.current.send('a', {})
      })

      act(() => {
        result.current.clearMessages()
      })

      expect(result.current.messages).toEqual([])
      expect(result.current.lastMessage).toBe(null)
    })
  })

  describe('事件监听', () => {
    it('onStateChange 返回取消订阅函数', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      const cleanup = result.current.onStateChange(() => {})
      expect(typeof cleanup).toBe('function')
      expect(() => cleanup()).not.toThrow()
    })

    it('onError 返回取消订阅函数', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      const cleanup = result.current.onError(() => {})
      expect(typeof cleanup).toBe('function')
      expect(() => cleanup()).not.toThrow()
    })

    it('on 返回取消订阅函数', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      const cleanup = result.current.on('task:comment', () => {})
      expect(typeof cleanup).toBe('function')
      expect(() => cleanup()).not.toThrow()
    })

    it('重复订阅同一类型不会抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(() => {
        result.current.on('task:comment', () => {})
        result.current.on('task:comment', () => {})
      }).not.toThrow()
    })

    it('取消订阅后重复调用 cleanup 不抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      const cleanup = result.current.on('task:comment', () => {})
      cleanup()
      expect(() => cleanup()).not.toThrow()
    })
  })

  describe('频道订阅', () => {
    it('subscribe 不抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(() => result.current.subscribe(['a', 'b'])).not.toThrow()
    })

    it('unsubscribe 不抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(() => result.current.unsubscribe(['a'])).not.toThrow()
    })

    it('subscribe 接受空数组', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(() => result.current.subscribe([])).not.toThrow()
    })

    it('重复 subscribe 同一频道不抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(() => {
        result.current.subscribe(['a'])
        result.current.subscribe(['a'])
      }).not.toThrow()
    })
  })

  describe('断线重连', () => {
    it('disconnect 后状态为 disconnected', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      act(() => {
        result.current.disconnect()
      })
      expect(result.current.connectionState).toBe('disconnected')
    })

    it('reconnect 不抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      act(() => {
        result.current.reconnect()
      })
      expect(result.current.connectionState).toBeDefined()
    })

    it('多次 disconnect 不抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      expect(() => {
        result.current.disconnect()
        result.current.disconnect()
      }).not.toThrow()
    })

    it('connect 不抛错', () => {
      const { result } = renderHook(() => useEnhancedWebSocket({ ...baseConfig }))
      act(() => {
        result.current.connect()
      })
      expect(result.current.connectionState).toBe('connecting')
    })
  })

  describe('配置边界', () => {
    it('maxReconnectAttempts=0 时接受配置', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, maxReconnectAttempts: 0 })
      )
      expect(result.current.connectionState).toBe('disconnected')
    })

    it('offlineQueueSize=0 时接受配置', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, offlineQueueSize: 0 })
      )
      expect(result.current.getOfflineQueue()).toEqual([])
    })

    it('reconnect=false 时接受配置', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, reconnect: false })
      )
      expect(result.current.connectionState).toBe('disconnected')
    })

    it('带 token 时正常初始化', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, token: 'test-token' })
      )
      expect(result.current.connectionState).toBe('disconnected')
    })

    it('带 channels 时正常初始化', () => {
      const { result } = renderHook(() =>
        useEnhancedWebSocket({ ...baseConfig, channels: ['room:1'] })
      )
      expect(result.current.connectionState).toBe('disconnected')
    })
  })
})

// ============================================================================
// MessageStore
// ============================================================================

describe('MessageStore 边界回归', () => {
  let store: MessageStore
  const roomId = 'test-room'
  const user1Id = 'user1'
  const user2Id = 'user2'

  beforeEach(() => {
    resetMessageStore()
    store = getMessageStore()
  })

  const makeMessage = (id: string) =>
    store.store({
      id,
      roomId,
      userId: user1Id,
      userName: 'User 1',
      type: 'text',
      content: `Message ${id}`,
    })

  describe('离线消息', () => {
    it('未投递消息带 queuedAt 和 expiresAt', () => {
      store.queueOfflineMessage(user2Id, makeMessage('msg1'))

      const offline = store.getOfflineMessages(user2Id)
      expect(offline[0].queuedAt).toBeInstanceOf(Date)
      expect(offline[0].expiresAt).toBeInstanceOf(Date)
      expect(offline[0].expiresAt.getTime()).toBeGreaterThan(offline[0].queuedAt.getTime())
    })

    it('未知用户返回空数组', () => {
      expect(store.getOfflineMessages('nobody')).toEqual([])
    })

    it('投递不存在的消息不会抛错', () => {
      expect(() => store.markOfflineMessageDelivered(user2Id, 'missing')).not.toThrow()
    })

    it('对未知用户投递不会抛错', () => {
      expect(() => store.markOfflineMessageDelivered('nobody', 'msg1')).not.toThrow()
    })

    it('投递后再投递同一消息保持幂等', () => {
      store.queueOfflineMessage(user2Id, makeMessage('msg1'))
      store.markOfflineMessageDelivered(user2Id, 'msg1')
      expect(() => store.markOfflineMessageDelivered(user2Id, 'msg1')).not.toThrow()
      expect(store.getOfflineMessages(user2Id)).toHaveLength(0)
    })

    it('超过 maxOfflineMessages 时丢弃最旧消息', () => {
      const small = new MessageStore({ maxOfflineMessages: 2 })
      small.queueOfflineMessage(user2Id, small.store({
        id: 'm1', roomId, userId: user1Id, userName: 'U', type: 'text', content: '1',
      }))
      small.queueOfflineMessage(user2Id, small.store({
        id: 'm2', roomId, userId: user1Id, userName: 'U', type: 'text', content: '2',
      }))
      small.queueOfflineMessage(user2Id, small.store({
        id: 'm3', roomId, userId: user1Id, userName: 'U', type: 'text', content: '3',
      }))

      const offline = small.getOfflineMessages(user2Id)
      expect(offline).toHaveLength(2)
      expect(offline.map(m => m.message.id)).toEqual(['m2', 'm3'])
    })

    it('不同用户的离线队列互相隔离', () => {
      store.queueOfflineMessage(user2Id, makeMessage('msg1'))
      store.queueOfflineMessage('user3', makeMessage('msg2'))

      expect(store.getOfflineMessages(user2Id)).toHaveLength(1)
      expect(store.getOfflineMessages('user3')).toHaveLength(1)
      expect(store.getOfflineMessages(user2Id)[0].message.id).toBe('msg1')
    })

    it('clearOfflineMessages 只影响目标用户', () => {
      store.queueOfflineMessage(user2Id, makeMessage('msg1'))
      store.queueOfflineMessage('user3', makeMessage('msg2'))

      store.clearOfflineMessages(user2Id)

      expect(store.getOfflineMessages(user2Id)).toHaveLength(0)
      expect(store.getOfflineMessages('user3')).toHaveLength(1)
    })

    it('过期消息不会返回', async () => {
      const expiring = new MessageStore({ offlineMessageTTL: 50 })
      expiring.queueOfflineMessage(user2Id, expiring.store({
        id: 'm1', roomId, userId: user1Id, userName: 'U', type: 'text', content: '1',
      }))

      await new Promise(resolve => setTimeout(resolve, 100))

      expect(expiring.getOfflineMessages(user2Id)).toHaveLength(0)
    })

    it('cleanupExpiredOfflineMessages 清理过期条目', async () => {
      const expiring = new MessageStore({ offlineMessageTTL: 50 })
      expiring.queueOfflineMessage(user2Id, expiring.store({
        id: 'm1', roomId, userId: user1Id, userName: 'U', type: 'text', content: '1',
      }))

      await new Promise(resolve => setTimeout(resolve, 100))
      expiring.cleanupExpiredOfflineMessages()

      expect(expiring.getOfflineMessages(user2Id)).toHaveLength(0)
    })

    it('统计中的 totalOfflineMessages 反映队列长度', () => {
      store.queueOfflineMessage(user2Id, makeMessage('msg1'))
      store.queueOfflineMessage(user2Id, makeMessage('msg2'))

      expect(store.getStats().totalOfflineMessages).toBe(2)
      expect(store.getStats().offlineUsers).toBe(1)
    })
  })

  describe('消息操作边界', () => {
    it('编辑不存在的消息返回 undefined', () => {
      expect(store.edit('missing', 'new content', user1Id)).toBeUndefined()
    })

    it('删除不存在的消息返回 false', () => {
      expect(store.delete('missing', user1Id)).toBe(false)
    })

    it('移除不存在的消息返回 false', () => {
      expect(store.remove('missing')).toBe(false)
    })

    it('软删除后消息仍存在但标记为已删除', () => {
      const msg = makeMessage('msg1')
      expect(store.delete('msg1', user1Id)).toBe(true)

      const stored = store.get('msg1')
      expect(stored).toBeDefined()
      expect(stored?.metadata?.deleted).toBe(true)
      expect(stored?.metadata?.deletedBy).toBe(user1Id)
      expect(stored?.metadata?.deletedAt).toBeDefined()
      expect(msg.id).toBe('msg1')
    })

    it('永久删除后消息不可再获取', () => {
      makeMessage('msg1')
      expect(store.remove('msg1')).toBe(true)
      expect(store.get('msg1')).toBeUndefined()
    })

    it('对永久删除的消息加反应返回 false', () => {
      makeMessage('msg1')
      store.remove('msg1')
      expect(store.addReaction('msg1', '👍', user2Id, 'User 2')).toBe(false)
    })

    it('同一用户对同一表情重复加反应不重复记录', () => {
      makeMessage('msg1')
      store.addReaction('msg1', '👍', user2Id, 'User 2')
      store.addReaction('msg1', '👍', user2Id, 'User 2')

      const msg = store.get('msg1')
      const reactions = (msg?.reactions ?? []).filter(r => r.emoji === '👍' && r.userId === user2Id)
      expect(reactions).toHaveLength(1)
    })

    it('不同用户对同一表情分别记录', () => {
      makeMessage('msg1')
      store.addReaction('msg1', '👍', user2Id, 'User 2')
      store.addReaction('msg1', '👍', 'user3', 'User 3')

      const msg = store.get('msg1')
      const reactions = (msg?.reactions ?? []).filter(r => r.emoji === '👍')
      expect(reactions).toHaveLength(2)
    })

    it('移除不存在的反应返回 false', () => {
      makeMessage('msg1')
      expect(store.removeReaction('msg1', '🔥', user2Id)).toBe(false)
    })

    it('移除已存在的反应返回 true', () => {
      makeMessage('msg1')
      store.addReaction('msg1', '🔥', user2Id, 'User 2')
      expect(store.removeReaction('msg1', '🔥', user2Id)).toBe(true)
    })

    it('置顶不存在的消息返回 false', () => {
      expect(store.pin('missing', user1Id)).toBe(false)
    })

    it('取消置顶不存在的消息返回 false', () => {
      expect(store.unpin('missing')).toBe(false)
    })

    it('置顶的消息出现在 getPinnedMessages', () => {
      makeMessage('msg1')
      store.pin('msg1', user1Id)

      const pinned = store.getPinnedMessages(roomId)
      expect(pinned).toHaveLength(1)
      expect(pinned[0].id).toBe('msg1')
    })

    it('获取不存在的房间的历史返回空数组', () => {
      expect(store.getHistory({ roomId: 'no-room' })).toEqual([])
    })

    it('getUserMessages 对未知用户返回空数组', () => {
      expect(store.getUserMessages('nobody')).toEqual([])
    })

    it('clearRoom 清理房间内所有消息', () => {
      makeMessage('msg1')
      makeMessage('msg2')
      store.clearRoom(roomId)

      expect(store.get('msg1')).toBeUndefined()
      expect(store.get('msg2')).toBeUndefined()
    })
  })
})
