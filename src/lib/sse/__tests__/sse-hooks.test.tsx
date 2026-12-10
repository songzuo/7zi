/**
 * T657 新增覆盖：useSSE / useHealthSSE hooks
 * 只 mock 外部边界：global EventSource（浏览器 API）。被测 hook 真实引用。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useSSE, useHealthSSE } from '@/lib/sse/hooks'

class FakeEventSource {
  static instances: FakeEventSource[] = []
  url: string
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  close = vi.fn()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }
}

const originalEventSource = (globalThis as Record<string, unknown>).EventSource

beforeEach(() => {
  FakeEventSource.instances = []
  ;(globalThis as Record<string, unknown>).EventSource = FakeEventSource
})

afterEach(() => {
  ;(globalThis as Record<string, unknown>).EventSource = originalEventSource
  vi.restoreAllMocks()
})

describe('T657 useSSE', () => {
  it('挂载后创建 EventSource(url) 并进入 connecting，随后 onopen 变 connected', async () => {
    const onOpen = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('https://example.test/stream', { onOpen }))

    expect(FakeEventSource.instances).toHaveLength(1)
    expect(FakeEventSource.instances[0].url).toBe('https://example.test/stream')
    await act(async () => {})
    expect(result.current.state).toBe('connecting')
    expect(result.current.isLoading).toBe(true)

    await act(async () => {
      FakeEventSource.instances[0].onopen?.()
    })
    expect(result.current.state).toBe('connected')
    expect(result.current.isConnected).toBe(true)
    expect(onOpen).toHaveBeenCalledTimes(1)

    unmount()
    expect(FakeEventSource.instances[0].close).toHaveBeenCalled()
  })

  it('onmessage：JSON 文本被解析并回填 data（美化）+ onMessage 调用', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() =>
      useSSE<{ hello: string }>('/s', { onMessage, enabled: true })
    )
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: '{"hello":"world"}' })
    })

    expect(onMessage).toHaveBeenCalledWith({ hello: 'world' })
    expect(result.current.data).toContain('"hello": "world"')
    unmount()
  })

  it('onmessage：非 JSON 文本回落原始字符串', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: 'plain-text' })
    })

    expect(onMessage).toHaveBeenCalledWith('plain-text')
    expect(result.current.data).toBe('plain-text')
    unmount()
  })

  it('onerror：状态转 error、isConnected=false 且 onError 收到 Error', async () => {
    const onError = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onError }))
    const es = FakeEventSource.instances[0]

    // 先 flush effect 内的 queueMicrotask(setState connecting)，再触发事件，
    // 避免 connecting 的微任务在 onerror 之后才落地覆盖 error 状态。
    await act(async () => {})
    await act(async () => {
      es.onopen?.()
    })
    await act(async () => {
      es.onerror?.()
    })

    expect(result.current.state).toBe('error')
    expect(result.current.isConnected).toBe(false)
    expect(result.current.error).toBeInstanceOf(Error)
    expect(onError).toHaveBeenCalledTimes(1)
    unmount()
  })

  it('enabled=false 时不创建 EventSource', () => {
    const { unmount } = renderHook(() => useSSE('/never', { enabled: false }))
    expect(FakeEventSource.instances).toHaveLength(0)
    unmount()
  })

  it('disconnect() 关闭底层 EventSource', async () => {
    const { result, unmount } = renderHook(() => useSSE('/s'))
    const es = FakeEventSource.instances[0]

    // 先 flush effect 内的 queueMicrotask，再验证主动 disconnect 的状态迁移
    await act(async () => {})
    await act(async () => {
      es.onopen?.()
    })
    await act(async () => {
      result.current.disconnect()
    })

    expect(es.close).toHaveBeenCalled()
    expect(result.current.state).toBe('disconnected')
    unmount()
  })
})

describe('T657 useHealthSSE', () => {
  it('固定订阅 /api/health/stream 并将消息写入 health', async () => {
    const { result, unmount } = renderHook(() => useHealthSSE(true))
    const es = FakeEventSource.instances[0]
    expect(es.url).toBe('/api/health/stream')

    await act(async () => {
      es.onmessage?.({ data: '{"status":"ok","uptime":42}' })
    })

    expect(result.current.health).toEqual({ status: 'ok', uptime: 42 })
    unmount()
  })

  it('enabled=false 时 health 保持 null 且不建连', () => {
    const { result, unmount } = renderHook(() => useHealthSSE(false))
    expect(FakeEventSource.instances).toHaveLength(0)
    expect(result.current.health).toBeNull()
    unmount()
  })
})
