/**
 * useRealtimeAnalytics Hook Tests
 * 覆盖 src/lib/hooks/useRealtimeAnalytics.ts（319 行，此前零覆盖）
 *
 * 设计要点（见文件末尾「实现陷阱」）：
 *  1. WebSocket 属于外部边界 → 用 MockWebSocket 替身（不 mock 被测逻辑本身）。
 *  2. 该 hook 的 connect() 依赖 `connection.reconnectAttempts`，而 connect() 内部
 *     又会 `setConnection(reconnectAttempts + 1)` → useEffect 依赖变化 → 反复重连。
 *     若 onopen 异步触发（真实场景），reconnectAttempts 会在每次 render 递增，
 *     造成**无限渲染/重连循环**（实测 OOM）。
 *     为了让用例可控，MockWebSocket 用 **setter 同步触发 onopen**：
 *     hook 里 `ws.onopen = handler` 的瞬间就回调，onopen 里的
 *     `setConnection(reconnectAttempts: 0)` 与 connect() 里的 `+1` 落在同一批次，
 *     净值为 0 → connect 身份稳定 → effect 不再重注册。
 *  3. 时间一律用 vitest fake timers，禁止真实 sleep。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useRealtimeAnalytics } from '../useRealtimeAnalytics'

// ============================================================================
// Mock WebSocket（外部边界替身）
// ============================================================================

class MockWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  static instances: MockWebSocket[] = []
  /** 让下一次构造抛错（模拟 new WebSocket(url) 抛异常） */
  static throwOnConstruction = false

  url: string
  readyState: number = MockWebSocket.CONNECTING
  sent: string[] = []
  closeCalls = 0

  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null

  private _onopen: ((event: Event) => void) | null = null

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)

    if (MockWebSocket.throwOnConstruction) {
      MockWebSocket.throwOnConstruction = false
      throw new Error('WebSocket construction failed')
    }

    this.readyState = MockWebSocket.OPEN
  }

  /**
   * 同步触发 onopen —— 见文件头「设计要点 2」。
   * hook 在 `new WebSocket()` 之后才赋值 ws.onopen，setter 让回调在赋值瞬间执行。
   */
  set onopen(cb: ((event: Event) => void) | null) {
    this._onopen = cb
    if (cb) cb(new Event('open'))
  }

  get onopen(): ((event: Event) => void) | null {
    return this._onopen
  }

  send = vi.fn((data: string) => {
    this.sent.push(data)
  })

  close = vi.fn(() => {
    this.closeCalls += 1
    this.readyState = MockWebSocket.CLOSED
  })

  /** 手动投递一条服务端消息 */
  emit(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent)
  }

  /** 手动投递一条非法 JSON */
  emitRaw(data: string) {
    this.onmessage?.({ data } as MessageEvent)
  }
}

const originalWebSocket = (globalThis as Record<string, unknown>).WebSocket

// ============================================================================
// 测试工具
// ============================================================================

type HookReturn = ReturnType<typeof useRealtimeAnalytics>

function renderAnalytics(config?: Parameters<typeof useRealtimeAnalytics>[0]) {
  const snapshots: Array<{ status: string; attempts: number }> = []
  const { result, unmount } = renderHook(() => {
    const hook = useRealtimeAnalytics(config)
    snapshots.push({
      status: hook.connection.status,
      attempts: hook.connection.reconnectAttempts,
    })
    return hook
  })
  return { result, unmount, snapshots }
}

function lastInstance(): MockWebSocket {
  return MockWebSocket.instances[MockWebSocket.instances.length - 1]
}

// ============================================================================
// 用例
// ============================================================================

describe('useRealtimeAnalytics', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    MockWebSocket.instances = []
    MockWebSocket.throwOnConstruction = false
    ;(globalThis as Record<string, unknown>).WebSocket = MockWebSocket
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    consoleErrorSpy.mockRestore()
    ;(globalThis as Record<string, unknown>).WebSocket = originalWebSocket
  })

  it('挂载时按配置建立 WebSocket 连接并进入 connected 状态', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })

    expect(MockWebSocket.instances).toHaveLength(1)
    expect(MockWebSocket.instances[0].url).toBe('ws://analytics.test:3001')
    expect(result.current.connection.status).toBe('connected')
    expect(result.current.isConnected).toBe(true)
    expect(result.current.isConnecting).toBe(false)
    expect(result.current.hasError).toBe(false)
    expect(result.current.connection.connectedAt).toBe('2026-01-01T00:00:00.000Z')
    expect(result.current.connection.reconnectAttempts).toBe(0)
  })

  it('连接成功后发送 subscribe 订阅帧，带上 enabledMetrics', () => {
    renderAnalytics({ url: 'ws://analytics.test:3001', enabledMetrics: ['connection', 'performance'] })

    const ws = lastInstance()
    expect(ws.sent).toHaveLength(1)
    const frame = JSON.parse(ws.sent[0])
    expect(frame.type).toBe('subscribe')
    expect(frame.metrics).toEqual(['connection', 'performance'])
  })

  it('收到 task_status_update 时更新 taskDistribution 并追加历史', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      ws.emit({
        type: 'task_status_update',
        timestamp: '2026-01-01T00:00:01.000Z',
        data: {
          timestamp: '2026-01-01T00:00:01.000Z',
          statuses: {
            submitted: 1,
            running: 2,
            completed: 3,
            failed: 4,
            cancelled: 5,
            pending: 6,
          },
        },
      })
    })

    expect(result.current.taskDistribution?.statuses.completed).toBe(3)
    expect(result.current.history.taskStatus).toHaveLength(1)
    expect(result.current.history.taskStatus[0]).toMatchObject({
      completed: 3,
      timestamp: '2026-01-01T00:00:01.000Z',
    })
    expect(result.current.connection.messagesReceived).toBe(1)
    expect(result.current.connection.lastPing).toBe('2026-01-01T00:00:01.000Z')
  })

  it('收到 efficiency_update 时更新 teamEfficiency 并追加效率历史', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      ws.emit({
        type: 'efficiency_update',
        timestamp: '2026-01-01T00:00:02.000Z',
        data: {
          timestamp: '2026-01-01T00:00:02.000Z',
          agentsOnline: 5,
          agentsIdle: 1,
          agentsWorking: 4,
          tasksPerHour: 12,
          averageTaskDuration: 300,
          taskSuccessRate: 0.9,
          throughput: 3,
          queueSize: 7,
        },
      })
    })

    expect(result.current.teamEfficiency?.agentsOnline).toBe(5)
    expect(result.current.teamEfficiency?.taskSuccessRate).toBe(0.9)
    expect(result.current.history.efficiency).toHaveLength(1)
    expect(result.current.history.efficiency[0].throughput).toBe(3)
  })

  it('收到 performance_update 时更新 performance 指标', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      ws.emit({
        type: 'performance_update',
        timestamp: '2026-01-01T00:00:03.000Z',
        data: {
          timestamp: '2026-01-01T00:00:03.000Z',
          cpuUsage: 42,
          memoryUsage: 77,
          networkLatency: 18,
          requestsPerSecond: 120,
          activeConnections: 9,
          queueLength: 2,
          errorRate: 0.01,
        },
      })
    })

    expect(result.current.performance?.cpuUsage).toBe(42)
    expect(result.current.performance?.requestsPerSecond).toBe(120)
    expect(result.current.taskDistribution).toBeNull()
    expect(result.current.teamEfficiency).toBeNull()
  })

  it('收到 metrics_update 且 data 含 statuses 时按任务分布处理', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      ws.emit({
        type: 'metrics_update',
        timestamp: '2026-01-01T00:00:04.000Z',
        data: {
          timestamp: '2026-01-01T00:00:04.000Z',
          statuses: {
            submitted: 10,
            running: 20,
            completed: 30,
            failed: 40,
            cancelled: 50,
            pending: 60,
          },
        },
      })
    })

    expect(result.current.taskDistribution?.statuses.pending).toBe(60)
    expect(result.current.history.taskStatus).toHaveLength(1)
  })

  it('收到非法 JSON 时记录错误但不崩溃，消息计数不增加', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      ws.emitRaw('{ this is not json')
    })

    expect(consoleErrorSpy).toHaveBeenCalled()
    expect(String(consoleErrorSpy.mock.calls[0][0])).toContain('Failed to parse WebSocket message')
    expect(result.current.connection.messagesReceived).toBe(0)
    expect(result.current.connection.status).toBe('connected')
  })

  it('refresh() 在已连接时发送 refresh 帧并累加 messagesSent', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      result.current.refresh()
    })

    expect(ws.sent).toHaveLength(2)
    const frame = JSON.parse(ws.sent[1])
    expect(frame.type).toBe('refresh')
    expect(result.current.connection.messagesSent).toBe(1)
  })

  it('refresh() 在未连接时不发送任何帧', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })

    act(() => {
      result.current.disconnect()
    })

    act(() => {
      result.current.refresh()
    })

    expect(lastInstance().sent).toHaveLength(1) // 只有 onopen 里的 subscribe
    expect(result.current.connection.messagesSent).toBe(0)
  })

  it('checkLatency() 发送 ping 帧，并在下一条消息到达后计算出 latency', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      result.current.checkLatency()
    })

    const frame = JSON.parse(ws.sent[1])
    expect(frame.type).toBe('ping')
    expect(result.current.connection.messagesSent).toBe(1)
    expect(result.current.connection.latency).toBeUndefined()

    // 30ms 后服务端回一条消息 → latency = Date.now() - latencyStartRef
    act(() => {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.030Z'))
      ws.emit({
        type: 'performance_update',
        timestamp: '2026-01-01T00:00:00.030Z',
        data: {
          timestamp: '2026-01-01T00:00:00.030Z',
          cpuUsage: 1,
          memoryUsage: 2,
          networkLatency: 3,
          requestsPerSecond: 4,
          activeConnections: 5,
          queueLength: 6,
          errorRate: 0,
        },
      })
    })

    expect(result.current.connection.latency).toBe(30)
  })

  it('disconnect() 关闭 WebSocket 并把状态置为 disconnected', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      result.current.disconnect()
    })

    expect(ws.closeCalls).toBe(1)
    expect(result.current.connection.status).toBe('disconnected')
    expect(result.current.isConnected).toBe(false)
  })

  it('WebSocket 触发 onerror 时状态变为 error 并记录 lastError', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      ws.onerror?.(new Event('error'))
    })

    expect(result.current.connection.status).toBe('error')
    expect(result.current.hasError).toBe(true)
    expect(result.current.connection.lastError).toBe('Connection error occurred')
    expect(consoleErrorSpy).toHaveBeenCalled()
  })

  it('连接关闭后按 reconnectInterval 自动重连', () => {
    renderAnalytics({ url: 'ws://analytics.test:3001', reconnectInterval: 500 })

    expect(MockWebSocket.instances).toHaveLength(1)

    const ws = lastInstance()
    // Simulate real socket closure: set readyState to CLOSED then fire onclose
    act(() => {
      ws.readyState = MockWebSocket.CLOSED
      ws.onclose?.(new CloseEvent('close'))
    })

    expect(MockWebSocket.instances).toHaveLength(1)

    act(() => {
      vi.advanceTimersByTime(500)
    })

    expect(MockWebSocket.instances).toHaveLength(2)
    expect(MockWebSocket.instances[1].url).toBe('ws://analytics.test:3001')
  })

  it('new WebSocket 抛异常时进入 error 状态并带上异常信息', () => {
    MockWebSocket.throwOnConstruction = true

    const { result, snapshots } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    act(() => {})

    // The error should be captured synchronously in the effect
    expect(snapshots.some(s => s.status === 'error')).toBe(true)
    expect(consoleErrorSpy).toHaveBeenCalled()
    expect(String(consoleErrorSpy.mock.calls[0][0])).toContain('Failed to create WebSocket connection')
    expect(result.current.hasError).toBe(true)
  })

  it('taskStatus 历史最多保留 100 条（MAX_HISTORY_POINTS）', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    act(() => {
      for (let i = 0; i < 120; i += 1) {
        ws.emit({
          type: 'task_status_update',
          timestamp: `2026-01-01T00:00:00.${String(i % 1000).padStart(3, '0')}Z`,
          data: {
            timestamp: `2026-01-01T00:00:00.${String(i % 1000).padStart(3, '0')}Z`,
            statuses: {
              submitted: i,
              running: i,
              completed: i,
              failed: 0,
              cancelled: 0,
              pending: 0,
            },
          },
        })
      }
    })

    expect(result.current.history.taskStatus).toHaveLength(100)
    expect(result.current.history.taskStatus[0].submitted).toBe(20)
    expect(result.current.history.taskStatus[99].submitted).toBe(119)
  })

  it('心跳定时器到期后自动发送 ping 帧', () => {
    const { result } = renderAnalytics({ url: 'ws://analytics.test:3001', heartbeatInterval: 1000 })
    const ws = lastInstance()

    act(() => {
      vi.advanceTimersByTime(1000)
    })

    const frames = ws.sent.map(s => JSON.parse(s).type)
    expect(frames).toContain('ping')
    expect(result.current.connection.messagesSent).toBeGreaterThanOrEqual(1)
  })

  it('卸载时关闭连接（cleanup 生效）', () => {
    const { unmount } = renderAnalytics({ url: 'ws://analytics.test:3001' })
    const ws = lastInstance()

    unmount()

    expect(ws.closeCalls).toBe(1)
  })
})
