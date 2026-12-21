/**
 * R304-C — `src/lib/sse/hooks.ts` 解析统一到 `@/lib/sse/utils` 的 parseSSEMessage
 *
 * 覆盖：
 * - 多行 data 拼接（浏览器把一帧的多个 data: 用 \n 连接后再交给 hook）
 * - 注释行 / keep-alive（`: ping`）被跳过
 * - 非法 JSON 的容错（回落原始文本）
 * - 事件类型分发（event: 字段 / addEventListener 订阅）
 * - id: 字段解析
 *
 * 只 mock 外部边界（global EventSource），被测 hook 真实引用。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useSSE } from '@/lib/sse/hooks'
import { parseSSEMessage } from '@/lib/sse/utils'

type Listener = (event: { data?: unknown; lastEventId?: string; type?: string }) => void

class FakeEventSource {
  static instances: FakeEventSource[] = []
  url: string
  onopen: (() => void) | null = null
  onmessage: Listener | null = null
  onerror: (() => void) | null = null
  close = vi.fn()
  listeners = new Map<string, Listener[]>()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? []
    const idx = list.indexOf(listener)
    if (idx >= 0) list.splice(idx, 1)
  }

  /** 模拟浏览器派发一个具名事件 */
  emit(type: string, data: string, lastEventId?: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data, lastEventId, type })
    }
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

describe('R304-C hooks 解析统一：基础解析路径', () => {
  it('JSON 文本仍被解析并美化回填 data（向后兼容）', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE<{ hello: string }>('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: '{"hello":"world"}' })
    })

    expect(onMessage).toHaveBeenCalledWith({ hello: 'world' })
    expect(result.current.data).toContain('"hello": "world"')
    unmount()
  })

  it('非法 JSON 回落原始字符串（向后兼容）', async () => {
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

  it('parseSSEMessage 语义在 hook 侧一致：data 为 0 / false 也算有效载荷', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: '0' })
    })
    expect(onMessage).toHaveBeenCalledWith(0)
    expect(result.current.data).toBe('0')

    await act(async () => {
      es.onmessage?.({ data: 'false' })
    })
    expect(onMessage).toHaveBeenCalledWith(false)
    expect(result.current.data).toBe('false')
    unmount()
  })
})

describe('R304-C hooks 解析统一：多行 data 拼接', () => {
  it('浏览器拼好的多行 payload 被还原为多行文本（非 JSON 时不截断）', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    // 浏览器把一帧里的多个 data: 用 \n 连接后交给 onmessage
    await act(async () => {
      es.onmessage?.({ data: 'line-1\nline-2\nline-3' })
    })

    expect(onMessage).toHaveBeenCalledWith('line-1\nline-2\nline-3')
    expect(result.current.data).toBe('line-1\nline-2\nline-3')
    unmount()
  })

  it('多行 data 拼成合法 JSON 时被正常解析（跨行 JSON 对象）', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    // 服务端把一段美化过的 JSON 拆成多个 data: 字段，浏览器用 \n 连接后回传
    await act(async () => {
      es.onmessage?.({ data: '{\n  "a": 1\n}' })
    })

    expect(onMessage).toHaveBeenCalledWith({ a: 1 })
    expect(result.current.data).toContain('"a": 1')
    unmount()
  })

  it('多行拼接后不是合法 JSON 时回落为原始多行文本', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: '"a\nb"' })
    })

    // JSON 字符串内不允许裸换行 → 解析失败 → 回落原始文本
    expect(onMessage).toHaveBeenCalledWith('"a\nb"')
    expect(result.current.data).toBe('"a\nb"')
    unmount()
  })

  it('hook 侧多行结果与 parseSSEMessage 的 wire 语义等价', async () => {
    // 直接对照：把同样的帧交给 parseSSEMessage，载荷必须一致
    const wire = 'data: {"a":1}\ndata: {"b":2}'
    const expected = parseSSEMessage(wire)
    expect(expected?.data).toBe('{"a":1}\n{"b":2}')

    const onMessage = vi.fn()
    const { unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: '{"a":1}\n{"b":2}' })
    })

    expect(onMessage).toHaveBeenCalledWith(expected?.data)
    unmount()
  })
})

describe('R304-C hooks 解析统一：注释行 / keep-alive', () => {
  it('纯注释行（keep-alive）不产生消息', async () => {
    const onMessage = vi.fn()
    const onEvent = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage, onEvent }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: ': ping' })
    })

    expect(onMessage).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
    expect(result.current.data).toBeNull()
    unmount()
  })

  it('注释行与真实数据混排时只取数据部分', async () => {
    const onMessage = vi.fn()
    const { result, unmount } = renderHook(() => useSSE('/s', { onMessage }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: ': keep-alive\n{"ok":true}' })
    })

    expect(onMessage).toHaveBeenCalledWith({ ok: true })
    expect(result.current.data).toContain('"ok": true')
    unmount()
  })
})

describe('R304-C hooks 解析统一：event / id 字段与事件类型分发', () => {
  it('onEvent 收到 event / id 元信息', async () => {
    const onEvent = vi.fn()
    const { unmount } = renderHook(() => useSSE('/s', { onEvent }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.onmessage?.({ data: '{"n":1}', lastEventId: 'evt-42' })
    })

    expect(onEvent).toHaveBeenCalledTimes(1)
    expect(onEvent.mock.calls[0][0]).toMatchObject({
      event: undefined,
      id: 'evt-42',
      data: { n: 1 },
    })
    unmount()
  })

  it('具名事件通过 eventTypes 订阅后被分发，onMessage 收到载荷', async () => {
    const onMessage = vi.fn()
    const onEvent = vi.fn()
    const { result, unmount } = renderHook(() =>
      useSSE('/s', { onMessage, onEvent, eventTypes: ['metrics', 'error'] })
    )
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.emit('metrics', '{"cpu":88}', 'm-1')
    })

    expect(onMessage).toHaveBeenCalledWith({ cpu: 88 })
    expect(result.current.data).toContain('"cpu": 88')
    expect(onEvent.mock.calls[0][0]).toMatchObject({
      event: 'metrics',
      id: 'm-1',
      data: { cpu: 88 },
    })
    unmount()
  })

  it('未订阅的具名事件不会被误投递', async () => {
    const onMessage = vi.fn()
    const { unmount } = renderHook(() => useSSE('/s', { onMessage, eventTypes: ['metrics'] }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.emit('other', '{"x":1}')
    })

    expect(onMessage).not.toHaveBeenCalled()
    unmount()
  })

  it('eventTypes 为空数组时不注册任何具名监听', async () => {
    const onMessage = vi.fn()
    const { unmount } = renderHook(() => useSSE('/s', { onMessage, eventTypes: [] }))
    const es = FakeEventSource.instances[0]

    expect(es.listeners.size).toBe(0)
    unmount()
  })

  it('具名事件的非法 JSON 同样容错为原始文本', async () => {
    const onMessage = vi.fn()
    const { unmount } = renderHook(() => useSSE('/s', { onMessage, eventTypes: ['metrics'] }))
    const es = FakeEventSource.instances[0]

    await act(async () => {
      es.emit('metrics', 'not-json')
    })

    expect(onMessage).toHaveBeenCalledWith('not-json')
    unmount()
  })
})
