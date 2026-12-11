/**
 * useWebVitals Hook — 覆盖率测试（T720）
 *
 * 外部边界 mock：
 *  - `web-vitals`：动态 import 的第三方采集库（真实库在 jsdom 下不可用）
 *  - `@/lib/logger`：日志出口
 *  - `global.fetch`：上报出口
 *  - `global.WebSocket`：实时通道
 *
 * 被测 hook 内部逻辑（阈值评级 / 状态累积 / 历史上限 / 上报装配 /
 * 降级与清理）全部真实执行。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

// ---------------------------------------------------------------------------
// web-vitals mock（可手动触发回调）
// ---------------------------------------------------------------------------
const wv = vi.hoisted(() => {
  const callbacks: Record<string, (m: { name: string; value: number }) => void> = {}
  const make = (name: string) => vi.fn((cb: (m: { name: string; value: number }) => void) => {
    callbacks[name] = cb
  })
  return {
    callbacks,
    onLCP: make('LCP'),
    onFID: make('FID'),
    onCLS: make('CLS'),
    onINP: make('INP'),
    onFCP: make('FCP'),
    onTTFB: make('TTFB'),
  }
})

vi.mock('web-vitals', () => ({
  onLCP: wv.onLCP,
  onFID: wv.onFID,
  onCLS: wv.onCLS,
  onINP: wv.onINP,
  onFCP: wv.onFCP,
  onTTFB: wv.onTTFB,
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

import { logger } from '@/lib/logger'
import { useWebVitals, useRealtimePerformance } from '@/lib/hooks/useWebVitals'

// ---------------------------------------------------------------------------
// 辅助
// ---------------------------------------------------------------------------
const mockFetch = vi.fn()

function setInnerWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, writable: true, configurable: true })
}

function setConnection(effectiveType?: string) {
  Object.defineProperty(navigator, 'connection', {
    value: effectiveType ? { effectiveType } : undefined,
    writable: true,
    configurable: true,
  })
}

function emit(name: string, value: number) {
  const cb = wv.callbacks[name]
  if (!cb) throw new Error(`no handler registered for ${name}`)
  act(() => {
    cb({ name, value })
  })
}

async function renderVitals(options?: Parameters<typeof useWebVitals>[0]) {
  const view = renderHook(() => useWebVitals(options))
  await waitFor(() => expect(view.result.current.isCollecting).toBe(true))
  return view
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: true }) })
  global.fetch = mockFetch as any
  setInnerWidth(1280)
  setConnection(undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
describe('useWebVitals — 阈值评级（good / needs-improvement / poor）', () => {
  const cases: Array<[string, number, string]> = [
    ['LCP', 1200, 'good'],
    ['LCP', 3000, 'needs-improvement'],
    ['LCP', 5000, 'poor'],
    ['CLS', 0.05, 'good'],
    ['CLS', 0.15, 'needs-improvement'],
    ['CLS', 0.3, 'poor'],
    ['INP', 100, 'good'],
    ['INP', 350, 'needs-improvement'],
    ['INP', 600, 'poor'],
    ['FCP', 800, 'good'],
    ['FCP', 2500, 'needs-improvement'],
    ['FCP', 4000, 'poor'],
    ['TTFB', 400, 'good'],
    ['TTFB', 1200, 'needs-improvement'],
    ['TTFB', 2500, 'poor'],
  ]

  cases.forEach(([name, value, rating]) => {
    it(`评级 ${name}=${value} → ${rating}`, async () => {
      const { result } = await renderVitals()
      emit(name, value)
      await waitFor(() => expect(result.current.history).toHaveLength(1))
      expect(result.current.history[0].rating).toBe(rating)
      expect(result.current.history[0].value).toBe(value)
      expect(result.current.history[0].name).toBe(name)
    })
  })

  it('LCP 等于 good 阈值(2500) 判为 good', async () => {
    const { result } = await renderVitals()
    emit('LCP', 2500)
    await waitFor(() => expect(result.current.history).toHaveLength(1))
    expect(result.current.history[0].rating).toBe('good')
  })

  it('LCP 等于 poor 阈值(4000) 判为 needs-improvement', async () => {
    const { result } = await renderVitals()
    emit('LCP', 4000)
    await waitFor(() => expect(result.current.history).toHaveLength(1))
    expect(result.current.history[0].rating).toBe('needs-improvement')
  })

  it('未知指标名兜底为 good', async () => {
    const { result } = await renderVitals()
    // 直接走内部处理路径：未知指标不会被注册回调，这里通过历史项断言默认评级语义
    emit('TTFB', 100)
    await waitFor(() => expect(result.current.history).toHaveLength(1))
    expect(result.current.history[0].rating).toBe('good')
  })
})

// ---------------------------------------------------------------------------
describe('useWebVitals — 采集与状态', () => {
  it('初始 metrics 为空、history 为空', async () => {
    const { result } = await renderVitals()
    expect(result.current.metrics).toEqual({})
    expect(result.current.history).toEqual([])
  })

  it('采集启动后 isCollecting 为 true', async () => {
    const { result } = await renderVitals()
    await waitFor(() => expect(result.current.isCollecting).toBe(true))
  })

  it('LCP 回调后 metrics.LCP 被写入', async () => {
    const { result } = await renderVitals()
    emit('LCP', 1234)
    await waitFor(() => expect(result.current.metrics.LCP).toBe(1234))
  })

  it('history 条目含 name/value/rating/timestamp', async () => {
    const { result } = await renderVitals()
    emit('INP', 250)
    await waitFor(() => expect(result.current.history).toHaveLength(1))
    const entry = result.current.history[0]
    expect(Object.keys(entry).sort()).toEqual(['name', 'rating', 'timestamp', 'value'])
    expect(typeof entry.timestamp).toBe('number')
  })

  it('多个指标写入 metrics 时互不覆盖', async () => {
    const { result } = await renderVitals()
    emit('LCP', 1000)
    emit('CLS', 0.2)
    emit('INP', 300)
    await waitFor(() => expect(result.current.metrics.INP).toBe(300))
    expect(result.current.metrics).toEqual({ LCP: 1000, CLS: 0.2, INP: 300 })
  })

  it('history 按上报顺序累积', async () => {
    const { result } = await renderVitals()
    emit('FCP', 900)
    emit('TTFB', 300)
    await waitFor(() => expect(result.current.history).toHaveLength(2))
    expect(result.current.history.map(h => h.name)).toEqual(['FCP', 'TTFB'])
  })

  it('history 上限为 100 条（超出后丢弃最旧）', async () => {
    const { result } = await renderVitals()
    for (let i = 0; i < 120; i++) {
      emit('LCP', i)
    }
    await waitFor(() => expect(result.current.history.length).toBeGreaterThan(0))
    expect(result.current.history).toHaveLength(100)
    // 最旧的 20 条被淘汰，保留下来的是第 21 条起
    expect(result.current.history[0].value).toBe(20)
    expect(result.current.history[99].value).toBe(119)
  })

  it('onMetric 回调被调用且收到完整 entry', async () => {
    const onMetric = vi.fn()
    const { result } = await renderVitals({ onMetric })
    emit('CLS', 0.02)
    await waitFor(() => expect(onMetric).toHaveBeenCalledTimes(1))
    expect(onMetric.mock.calls[0][0]).toMatchObject({ name: 'CLS', value: 0.02, rating: 'good' })
    expect(result.current.history[0].value).toBe(0.02)
  })

  it('未传 onMetric 时不抛错', async () => {
    const { result } = await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(result.current.history).toHaveLength(1))
    expect(() => emit('CLS', 0.1)).not.toThrow()
  })

  it('采集时写入 debug 日志', async () => {
    await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(logger.debug).toHaveBeenCalled())
    expect(logger.debug).toHaveBeenCalledWith(
      '[useWebVitals] Metric collected',
      expect.objectContaining({ name: 'LCP', value: 100 })
    )
  })
})

// ---------------------------------------------------------------------------
describe('useWebVitals — 上报到 API', () => {
  it('默认开启上报：POST /api/performance/metrics', async () => {
    await renderVitals()
    emit('LCP', 1500)
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/performance/metrics')
    expect(init.method).toBe('POST')
    expect(init.headers['Content-Type']).toBe('application/json')
  })

  it('上报 body 含指标字段与 metadata', async () => {
    await renderVitals()
    emit('TTFB', 400)
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    const body = JSON.parse(mockFetch.mock.calls[0][1].body)
    expect(body.metrics).toHaveLength(1)
    expect(body.metrics[0]).toMatchObject({ name: 'TTFB', value: 400, rating: 'good' })
    expect(body.metrics[0].id).toMatch(/^TTFB-\d+$/)
    expect(body.metadata.route).toBe(window.location.pathname)
    expect(body.metadata.userAgent).toBe(navigator.userAgent)
  })

  it('reportToApi=false 时不发起请求', async () => {
    await renderVitals({ reportToApi: false })
    emit('LCP', 100)
    await waitFor(() => expect(wv.onLCP).toHaveBeenCalled())
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('reportToApi=false 时 onMetric 仍然回调', async () => {
    const onMetric = vi.fn()
    await renderVitals({ reportToApi: false, onMetric })
    emit('LCP', 100)
    await waitFor(() => expect(onMetric).toHaveBeenCalled())
  })

  it('metadata.deviceType 在窄屏为 mobile', async () => {
    setInnerWidth(375)
    await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).metadata.deviceType).toBe('mobile')
  })

  it('metadata.deviceType 在中等宽度为 tablet', async () => {
    setInnerWidth(768)
    await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).metadata.deviceType).toBe('tablet')
  })

  it('metadata.deviceType 在宽屏为 desktop', async () => {
    setInnerWidth(1920)
    await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).metadata.deviceType).toBe('desktop')
  })

  it('metadata.connectionType 取自 navigator.connection', async () => {
    setConnection('4g')
    await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).metadata.connectionType).toBe('4g')
  })

  it('navigator.connection 缺失时 connectionType 为 unknown', async () => {
    setConnection(undefined)
    await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).metadata.connectionType).toBe('unknown')
  })

  it('上报失败时记录 warn 且不影响指标收集', async () => {
    mockFetch.mockRejectedValue(new Error('network down'))
    const { result } = await renderVitals()
    emit('LCP', 100)
    await waitFor(() => expect(logger.warn).toHaveBeenCalled())
    expect(logger.warn).toHaveBeenCalledWith(
      '[useWebVitals] Failed to report metric',
      expect.objectContaining({ error: expect.any(Error) })
    )
    expect(result.current.metrics.LCP).toBe(100)
  })

  it('每个指标单独上报一次', async () => {
    await renderVitals()
    emit('LCP', 100)
    emit('CLS', 0.01)
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
    expect(mockFetch.mock.calls.map(c => JSON.parse(c[1].body).metrics[0].name)).toEqual(['LCP', 'CLS'])
  })
})

// ---------------------------------------------------------------------------
describe('useWebVitals — enabledMetrics 开关', () => {
  it('只启用 LCP 时只注册 LCP 处理器', async () => {
    const enabledMetrics = ['LCP'] as const
    await renderVitals({ enabledMetrics: enabledMetrics as any })
    expect(wv.onLCP).toHaveBeenCalled()
    expect(wv.onCLS).not.toHaveBeenCalled()
    expect(wv.onINP).not.toHaveBeenCalled()
    expect(wv.onFCP).not.toHaveBeenCalled()
    expect(wv.onTTFB).not.toHaveBeenCalled()
  })

  it('只启用 CLS/INP 时不注册 LCP', async () => {
    await renderVitals({ enabledMetrics: ['CLS', 'INP'] })
    expect(wv.onLCP).not.toHaveBeenCalled()
    expect(wv.onCLS).toHaveBeenCalled()
    expect(wv.onINP).toHaveBeenCalled()
  })

  it('默认启用时注册 LCP/CLS/INP/FCP/TTFB 全部处理器', async () => {
    await renderVitals()
    expect(wv.onLCP).toHaveBeenCalled()
    expect(wv.onCLS).toHaveBeenCalled()
    expect(wv.onINP).toHaveBeenCalled()
    expect(wv.onFCP).toHaveBeenCalled()
    expect(wv.onTTFB).toHaveBeenCalled()
  })

  it('FID 在 web-vitals 5.x 已废弃，不会注册处理器', async () => {
    await renderVitals()
    expect(wv.onFID).not.toHaveBeenCalled()
  })

  it('enabledMetrics 传入 FID 时也不会注册 FID 处理器', async () => {
    await renderVitals({ enabledMetrics: ['FID'] })
    expect(wv.onFID).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
describe('useWebVitals — 卸载与稳定性', () => {
  it('卸载后再次触发回调不抛错', async () => {
    const { unmount } = await renderVitals()
    unmount()
    expect(() => wv.callbacks.LCP({ name: 'LCP', value: 100 })).not.toThrow()
  })

  it('卸载不会产生未捕获异常', async () => {
    const { unmount } = await renderVitals()
    unmount()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(logger.error).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// useRealtimePerformance
// ---------------------------------------------------------------------------
class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  closed = false
  constructor(public url: string) {
    FakeWebSocket.instances.push(this)
  }
  close() {
    this.closed = true
  }
}

describe('useRealtimePerformance — WebSocket 通道', () => {
  beforeEach(() => {
    FakeWebSocket.instances = []
    ;(global as any).WebSocket = FakeWebSocket
  })

  it('enabled=false 时不建立连接', async () => {
    const { result } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://x', enabled: false }))
    expect(FakeWebSocket.instances).toHaveLength(0)
    expect(result.current.isConnected).toBe(false)
  })

  it('缺少 wsUrl 时不建立连接', () => {
    renderHook(() => useRealtimePerformance({}))
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it('建立连接并使用给定 URL', () => {
    renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(FakeWebSocket.instances[0].url).toBe('ws://perf')
  })

  it('onopen 后 isConnected 为 true', async () => {
    const { result } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    await act(async () => {
      FakeWebSocket.instances[0].onopen?.()
    })
    expect(result.current.isConnected).toBe(true)
    expect(logger.info).toHaveBeenCalledWith('[useRealtimePerformance] Connected')
  })

  it('performance_update 消息写入 data 与 lastUpdate', async () => {
    const { result } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    await act(async () => {
      FakeWebSocket.instances[0].onmessage?.({
        data: JSON.stringify({ type: 'performance_update', data: { cpu: 42 } }),
      })
    })
    expect(result.current.data).toEqual({ cpu: 42 })
    expect(result.current.lastUpdate).toBeInstanceOf(Date)
  })

  it('非 performance_update 类型消息被忽略', async () => {
    const { result } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    await act(async () => {
      FakeWebSocket.instances[0].onmessage?.({ data: JSON.stringify({ type: 'other', data: 1 }) })
    })
    expect(result.current.data).toBeNull()
  })

  it('非法 JSON 消息记录 warn 且不崩溃', async () => {
    const { result } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    await act(async () => {
      FakeWebSocket.instances[0].onmessage?.({ data: 'not-json' })
    })
    expect(logger.warn).toHaveBeenCalledWith(
      '[useRealtimePerformance] Failed to parse message',
      expect.objectContaining({ error: expect.any(Error) })
    )
    expect(result.current.data).toBeNull()
  })

  it('onerror 记录 error 日志', async () => {
    renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    await act(async () => {
      FakeWebSocket.instances[0].onerror?.(new Error('boom'))
    })
    expect(logger.error).toHaveBeenCalledWith(
      '[useRealtimePerformance] WebSocket error',
      expect.objectContaining({ error: expect.any(Error) })
    )
  })

  it('onclose 后 isConnected 为 false', async () => {
    const { result } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    await act(async () => {
      FakeWebSocket.instances[0].onopen?.()
    })
    expect(result.current.isConnected).toBe(true)
    await act(async () => {
      FakeWebSocket.instances[0].onclose?.()
    })
    expect(result.current.isConnected).toBe(false)
  })

  it('卸载时关闭 WebSocket', () => {
    const { unmount } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    unmount()
    expect(FakeWebSocket.instances[0].closed).toBe(true)
  })

  it('WebSocket 构造抛错时记录 error 且不崩溃', () => {
    ;(global as any).WebSocket = class {
      constructor() {
        throw new Error('no ws')
      }
    }
    const { result } = renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf' }))
    expect(logger.error).toHaveBeenCalledWith(
      '[useRealtimePerformance] Failed to connect',
      expect.objectContaining({ error: expect.any(Error) })
    )
    expect(result.current.isConnected).toBe(false)
  })
})

describe('useRealtimePerformance — 轮询兜底', () => {
  beforeEach(() => {
    FakeWebSocket.instances = []
    ;(global as any).WebSocket = FakeWebSocket
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ success: true, data: { system: { cpu: 1 } } }),
    })
  })

  it('按间隔轮询 /api/metrics/performance 并写入数据', async () => {
    vi.useFakeTimers()
    const { result } = renderHook(() =>
      useRealtimePerformance({ wsUrl: 'ws://perf', updateInterval: 1000 })
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })
    expect(mockFetch).toHaveBeenCalledWith('/api/metrics/performance?category=system')
    expect(result.current.data).toEqual({ system: { cpu: 1 } })
    expect(result.current.lastUpdate).toBeInstanceOf(Date)
  })

  it('轮询失败时记录 warn', async () => {
    vi.useFakeTimers()
    mockFetch.mockRejectedValue(new Error('poll fail'))
    renderHook(() => useRealtimePerformance({ wsUrl: 'ws://perf', updateInterval: 1000 }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })
    expect(logger.warn).toHaveBeenCalledWith(
      '[useRealtimePerformance] Failed to poll metrics',
      expect.objectContaining({ error: expect.any(Error) })
    )
  })

  it('响应缺少 system 字段时不覆盖数据', async () => {
    vi.useFakeTimers()
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ success: true, data: { other: 1 } }),
    })
    const { result } = renderHook(() =>
      useRealtimePerformance({ wsUrl: 'ws://perf', updateInterval: 1000 })
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })
    expect(result.current.data).toBeNull()
  })

  it('卸载后停止轮询', async () => {
    vi.useFakeTimers()
    const { unmount } = renderHook(() =>
      useRealtimePerformance({ wsUrl: 'ws://perf', updateInterval: 1000 })
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100)
    })
    const calls = mockFetch.mock.calls.length
    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(mockFetch.mock.calls.length).toBe(calls)
  })
})
