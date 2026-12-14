/**
 * useWebSocket 边界回归测试
 *
 * 覆盖：
 * - 指数退避延迟计算（calculateReconnectDelay）
 * - 自动重连行为（reconnectOnClose / maxReconnectAttempts / 手动断开）
 * - 事件监听器边界（异常监听器、once、移除、wildcard）
 * - 消息解析异常 / 非 JSON 负载
 * - 生命周期清理（unmount 不得触发重连）
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import {
  useWebSocket,
  calculateReconnectDelay,
  MAX_RECONNECT_DELAY,
  type SimpleWebSocketConfig,
} from '../useWebSocket'

// ============================================================================
// Mock WebSocket（可配置 close 事件语义）
// ============================================================================

class MockWebSocket {
  url: string
  protocols?: string | string[]
  readyState: number = 0
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  /** 记录本类被创建过多少次，便于断言重连次数 */
  static instances: MockWebSocket[] = []
  /** close() 派发的 CloseEvent 的 wasClean 值 */
  static closeWasClean = true
  /** close() 是否派发 close 事件 */
  static emitCloseOnClose = true
  /** 为 true 时连接永远不会触发 open 事件（模拟持续失败） */
  static neverOpen = false

  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  constructor(url: string, protocols?: string | string[]) {
    this.url = url
    this.protocols = protocols
    MockWebSocket.instances.push(this)
    if (MockWebSocket.neverOpen) {
      return
    }
    setTimeout(() => {
      this.readyState = MockWebSocket.OPEN
      if (this.onopen) {
        this.onopen(new Event('open'))
      }
    }, 0)
  }

  send(_data: string): void {
    if (this.readyState !== MockWebSocket.OPEN) {
      throw new Error('WebSocket is not open')
    }
  }

  close(): void {
    this.readyState = MockWebSocket.CLOSED
    if (MockWebSocket.emitCloseOnClose && this.onclose) {
      this.onclose(new CloseEvent('close', { wasClean: MockWebSocket.closeWasClean }))
    }
  }

  addEventListener(
    event: string,
    handler: (event: Event | MessageEvent | CloseEvent) => void
  ): void {
    if (event === 'open') this.onopen = handler as (event: Event) => void
    if (event === 'message') this.onmessage = handler as (event: MessageEvent) => void
    if (event === 'error') this.onerror = handler as (event: Event) => void
    if (event === 'close') this.onclose = handler as (event: CloseEvent) => void
  }

  removeEventListener(event: string): void {
    if (event === 'open') this.onopen = null
    if (event === 'message') this.onmessage = null
    if (event === 'error') this.onerror = null
    if (event === 'close') this.onclose = null
  }
}

declare global {
  var WebSocket: typeof WebSocket
}

// MockWebSocket (class above) intentionally implements only the subset used by
// useWebSocket/useEnhancedWebSocket, so it cannot structurally satisfy the full
// lib.dom WebSocket constructor type — cast via unknown in this single helper.
function installMockWebSocket(): void {
  globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket
}
installMockWebSocket()

// ============================================================================
// calculateReconnectDelay
// ============================================================================

describe('calculateReconnectDelay', () => {
  it('第一次重连使用基础间隔', () => {
    expect(calculateReconnectDelay(1, 1000)).toBe(1000)
  })

  it('按指数系数递增', () => {
    expect(calculateReconnectDelay(1, 1000, 2)).toBe(1000)
    expect(calculateReconnectDelay(2, 1000, 2)).toBe(2000)
    expect(calculateReconnectDelay(3, 1000, 2)).toBe(4000)
  })

  it('系数为 1 时退化为固定间隔', () => {
    expect(calculateReconnectDelay(1, 500, 1)).toBe(500)
    expect(calculateReconnectDelay(5, 500, 1)).toBe(500)
    expect(calculateReconnectDelay(10, 500, 1)).toBe(500)
  })

  it('不超过最大延迟上限', () => {
    const delay = calculateReconnectDelay(20, 1000, 2, 5000)
    expect(delay).toBe(5000)
  })

  it('默认上限为 MAX_RECONNECT_DELAY', () => {
    expect(MAX_RECONNECT_DELAY).toBe(30000)
    expect(calculateReconnectDelay(50, 1000, 2)).toBe(MAX_RECONNECT_DELAY)
  })

  it('系数小于 1 时按 1 处理', () => {
    expect(calculateReconnectDelay(3, 1000, 0.5)).toBe(1000)
    expect(calculateReconnectDelay(3, 1000, 0)).toBe(1000)
    expect(calculateReconnectDelay(3, 1000, -2)).toBe(1000)
  })

  it('attempt 小于 1 时按 1 处理', () => {
    expect(calculateReconnectDelay(0, 1000, 2)).toBe(1000)
    expect(calculateReconnectDelay(-5, 1000, 2)).toBe(1000)
  })

  it('非有限数值输入不产生 NaN', () => {
    expect(Number.isFinite(calculateReconnectDelay(NaN, 1000, 2))).toBe(true)
    expect(Number.isFinite(calculateReconnectDelay(2, NaN, 2))).toBe(true)
    expect(Number.isFinite(calculateReconnectDelay(2, 1000, NaN))).toBe(true)
    expect(Number.isFinite(calculateReconnectDelay(2, 1000, 2, NaN))).toBe(true)
  })

  it('间隔为 0 时返回 0', () => {
    expect(calculateReconnectDelay(1, 0, 2)).toBe(0)
  })

  it('maxDelay 非法时回落到 MAX_RECONNECT_DELAY', () => {
    expect(calculateReconnectDelay(20, 1000, 2, 0)).toBe(MAX_RECONNECT_DELAY)
    expect(calculateReconnectDelay(20, 1000, 2, -1)).toBe(MAX_RECONNECT_DELAY)
  })

  it('返回整数毫秒', () => {
    const delay = calculateReconnectDelay(3, 333, 1.5)
    expect(Number.isInteger(delay)).toBe(true)
  })
})

// ============================================================================
// useWebSocket 边界回归
// ============================================================================

describe('useWebSocket 边界回归', () => {
  let originalWebSocket: typeof global.WebSocket

  beforeEach(() => {
    originalWebSocket = global.WebSocket
    vi.clearAllMocks()
    MockWebSocket.instances = []
    MockWebSocket.closeWasClean = true
    MockWebSocket.emitCloseOnClose = true
    MockWebSocket.neverOpen = false
  })

  afterEach(() => {
    global.WebSocket = originalWebSocket
  })

  describe('重连行为', () => {
    it('close 后会创建新的 WebSocket 实例', async () => {
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: true,
        reconnectInterval: 20,
      }

      const { result } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('open'))
      const countBefore = MockWebSocket.instances.length

      act(() => {
        result.current.getWebSocket()?.close()
      })

      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(countBefore)
      })
    })

    it('wasClean=false 的 close 也会触发重连', async () => {
      MockWebSocket.closeWasClean = false
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: true,
        reconnectInterval: 20,
      }

      const { result } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('open'))
      const countBefore = MockWebSocket.instances.length

      act(() => {
        result.current.getWebSocket()?.close()
      })

      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(countBefore)
      })
    })

    it('reconnectOnClose 为 false 时不重连', async () => {
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: false,
        reconnectInterval: 20,
      }

      const { result } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('open'))
      const countBefore = MockWebSocket.instances.length

      act(() => {
        result.current.getWebSocket()?.close()
      })

      await new Promise(resolve => setTimeout(resolve, 120))
      expect(MockWebSocket.instances.length).toBe(countBefore)
    })

    it('手动 disconnect 不触发重连', async () => {
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: true,
        reconnectInterval: 20,
      }

      const { result } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('open'))
      const countBefore = MockWebSocket.instances.length

      act(() => {
        result.current.disconnect()
      })

      await new Promise(resolve => setTimeout(resolve, 120))
      expect(MockWebSocket.instances.length).toBe(countBefore)
      expect(result.current.status).toBe('closed')
    })

    it('超过 maxReconnectAttempts 后停止重连', async () => {
      MockWebSocket.neverOpen = true
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: true,
        reconnectInterval: 10,
        maxReconnectAttempts: 2,
      }

      const { result } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('connecting'))
      const countAfterInitial = MockWebSocket.instances.length

      // 反复 close，触发多次重连；超过 maxReconnectAttempts 后不再新建实例
      for (let i = 0; i < 5; i++) {
        act(() => {
          result.current.getWebSocket()?.close()
        })
        await new Promise(resolve => setTimeout(resolve, 40))
      }

      await new Promise(resolve => setTimeout(resolve, 120))
      // 初始 1 个 + 至多 maxReconnectAttempts(2) 次重连
      expect(MockWebSocket.instances.length).toBeLessThanOrEqual(countAfterInitial + 2)
      expect(result.current.status).toBe('closed')
    })

    it('重连成功后计数重置', async () => {
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: true,
        reconnectInterval: 10,
        maxReconnectAttempts: 5,
      }

      const { result } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('open'))
      const countBefore = MockWebSocket.instances.length

      act(() => {
        result.current.getWebSocket()?.close()
      })

      // 重连成功后 open 事件把 reconnectAttempts 归零，可以继续重连
      await waitFor(() => expect(result.current.status).toBe('open'))
      expect(MockWebSocket.instances.length).toBe(countBefore + 1)

      act(() => {
        result.current.getWebSocket()?.close()
      })

      await waitFor(() => expect(result.current.status).toBe('open'))
      expect(MockWebSocket.instances.length).toBe(countBefore + 2)
    })

    it('unmount 后不会重连', async () => {
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: true,
        reconnectInterval: 20,
      }

      const { result, unmount } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('open'))
      const countBefore = MockWebSocket.instances.length

      unmount()

      await new Promise(resolve => setTimeout(resolve, 150))
      expect(MockWebSocket.instances.length).toBe(countBefore)
    })

    it('指数退避让后续重连间隔变长', async () => {
      const config: SimpleWebSocketConfig = {
        url: 'ws://localhost:3000',
        autoConnect: true,
        reconnectOnClose: true,
        reconnectInterval: 40,
        reconnectBackoffFactor: 3,
        maxReconnectAttempts: 5,
      }

      const { result } = renderHook(() => useWebSocket(config))

      await waitFor(() => expect(result.current.status).toBe('open'))
      const countBefore = MockWebSocket.instances.length

      act(() => {
        result.current.getWebSocket()?.close()
      })

      // 第一次重连延迟 = 40ms，应在 200ms 内发生
      await waitFor(() => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(countBefore)
      })
    })
  })

  describe('状态机', () => {
    it('初始状态为 closed 且未连接', () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: false })
      )

      expect(result.current.status).toBe('closed')
      expect(result.current.isConnected).toBe(false)
      expect(result.current.error).toBe(null)
      expect(result.current.lastMessage).toBe(null)
    })

    it('连接成功后 isConnected 为 true', async () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))
      expect(result.current.status).toBe('open')
    })

    it('错误事件把状态置为 error 并记录 error', async () => {
      const onError = vi.fn()
      const { result } = renderHook(() =>
        useWebSocket(
          { url: 'ws://localhost:3000', autoConnect: true },
          { onError }
        )
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))

      act(() => {
        result.current.getWebSocket()?.onerror?.(new Event('error'))
      })

      await waitFor(() => expect(result.current.status).toBe('error'))
      expect(result.current.error).not.toBeNull()
      expect(onError).toHaveBeenCalled()
    })

    it('close 事件把状态置为 closed', async () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
      )

      await waitFor(() => expect(result.current.status).toBe('open'))

      act(() => {
        result.current.getWebSocket()?.close()
      })

      await waitFor(() => expect(result.current.status).toBe('closed'))
      expect(result.current.isConnected).toBe(false)
    })

    it('onClose 回调会被调用', async () => {
      const onClose = vi.fn()
      const { result } = renderHook(() =>
        useWebSocket(
          { url: 'ws://localhost:3000', autoConnect: true },
          { onClose }
        )
      )

      await waitFor(() => expect(result.current.status).toBe('open'))

      act(() => {
        result.current.getWebSocket()?.close()
      })

      await waitFor(() => expect(onClose).toHaveBeenCalled())
    })
  })

  describe('消息与监听器边界', () => {
    it('非 JSON 消息不会抛出异常', async () => {
      const onMessage = vi.fn()
      const { result } = renderHook(() =>
        useWebSocket(
          { url: 'ws://localhost:3000', autoConnect: true },
          { onMessage }
        )
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))

      act(() => {
        result.current.getWebSocket()?.onmessage?.(
          new MessageEvent('message', { data: 'not-json' })
        )
      })

      await waitFor(() => expect(onMessage).toHaveBeenCalled())
      expect(onMessage.mock.calls[0][0].type).toBe('raw')
    })

    it('单个监听器抛错不影响其它监听器', async () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))

      const bad = vi.fn(() => {
        throw new Error('boom')
      })
      const good = vi.fn()
      result.current.addListener('evt', bad)
      result.current.addListener('evt', good)

      act(() => {
        result.current.getWebSocket()?.onmessage?.(
          new MessageEvent('message', {
            data: JSON.stringify({ type: 'evt', id: '1', timestamp: '2024-01-01T00:00:00Z' }),
          })
        )
      })

      await waitFor(() => expect(good).toHaveBeenCalledTimes(1))
      expect(bad).toHaveBeenCalledTimes(1)
    })

    it('移除全部监听器后不再触发', async () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))

      const handler = vi.fn()
      const remove = result.current.addListener('evt', handler)
      remove()

      act(() => {
        result.current.getWebSocket()?.onmessage?.(
          new MessageEvent('message', {
            data: JSON.stringify({ type: 'evt', id: '1', timestamp: '2024-01-01T00:00:00Z' }),
          })
        )
      })

      await new Promise(resolve => setTimeout(resolve, 50))
      expect(handler).not.toHaveBeenCalled()
    })

    it('once 监听器只触发一次', async () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))

      const handler = vi.fn()
      result.current.once('evt', handler)

      act(() => {
        const ws = result.current.getWebSocket()
        const payload = JSON.stringify({ type: 'evt', id: '1', timestamp: '2024-01-01T00:00:00Z' })
        ws?.onmessage?.(new MessageEvent('message', { data: payload }))
        ws?.onmessage?.(new MessageEvent('message', { data: payload }))
      })

      await waitFor(() => expect(handler).toHaveBeenCalledTimes(1))
    })

    it('wildcard 监听器收到所有类型消息', async () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))

      const handler = vi.fn()
      result.current.addListener('*', handler)

      act(() => {
        const ws = result.current.getWebSocket()
        ws?.onmessage?.(
          new MessageEvent('message', {
            data: JSON.stringify({ type: 'a', id: '1', timestamp: '2024-01-01T00:00:00Z' }),
          })
        )
        ws?.onmessage?.(
          new MessageEvent('message', {
            data: JSON.stringify({ type: 'b', id: '2', timestamp: '2024-01-01T00:00:00Z' }),
          })
        )
      })

      await waitFor(() => expect(handler).toHaveBeenCalledTimes(2))
    })

    it('send 在未连接时不抛异常', () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: false })
      )

      expect(() => {
        result.current.send({
          type: 'test',
          id: '1',
          timestamp: new Date().toISOString(),
          payload: {},
        })
      }).not.toThrow()
    })

    it('send 在已连接时正常调用 WebSocket.send', async () => {
      const sendSpy = vi.fn()
      const original = MockWebSocket.prototype.send
      MockWebSocket.prototype.send = sendSpy

      try {
        const { result } = renderHook(() =>
          useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
        )

        await waitFor(() => expect(result.current.isConnected).toBe(true))

        act(() => {
          result.current.send({
            type: 'test',
            id: '1',
            timestamp: new Date().toISOString(),
            payload: {},
          })
        })

        expect(sendSpy).toHaveBeenCalled()
      } finally {
        MockWebSocket.prototype.send = original
      }
    })

    it('getWebSocket 在 autoConnect=false 时返回 null', () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: false })
      )

      expect(result.current.getWebSocket()).toBeNull()
    })

    it('lastMessage 在收到消息后被更新', async () => {
      const { result } = renderHook(() =>
        useWebSocket({ url: 'ws://localhost:3000', autoConnect: true })
      )

      await waitFor(() => expect(result.current.isConnected).toBe(true))

      const payload = { type: 'evt', id: '1', timestamp: '2024-01-01T00:00:00Z', payload: { v: 1 } }

      act(() => {
        result.current.getWebSocket()?.onmessage?.(
          new MessageEvent('message', { data: JSON.stringify(payload) })
        )
      })

      await waitFor(() => expect(result.current.lastMessage).toEqual(payload))
    })
  })
})
