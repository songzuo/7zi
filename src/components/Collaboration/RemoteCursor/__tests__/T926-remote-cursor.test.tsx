/**
 * T926 — src/components/Collaboration/RemoteCursor/ 直测（补充 T751 未覆盖的路径）
 *
 * 被测对象：RemoteCursor.tsx（RemoteCursorComponent）、RemoteCursorContainer.tsx、
 *          useRemoteCursors.ts（hook）、index.ts（barrel）
 *
 * 外部边界 mock：@/lib/websocket-manager（只用到其 WebSocketManager 接口，不真连网络）
 *
 * 锁定当前实际行为（含怪癖）：
 *  - hook 只在 `wsManager.getState() === 'disconnected'` 时才订阅事件与发送消息
 *    （源码条件与直觉相反，原样断言）。
 *  - 过期清理阈值 30s、清理间隔 10s；因用 `>` 严格比较，恰好 30s 不过期，31s 才过期。
 *  - 节流窗口 16ms：窗口内的第二次 updateLocalCursor 被丢弃。
 *  - RemoteCursorContainer 最多渲染 20 个光标（MAX_VISIBLE_CURSORS）。
 *  - RemoteCursorComponent 的 svg 为 aria-hidden，光标容器 role="img"、
 *    aria-label="<用户名> 的光标"。
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { render, renderHook, act } from '@testing-library/react'
import React, { createRef } from 'react'

import { RemoteCursorComponent } from '../RemoteCursor'
import { RemoteCursorContainerComponent } from '../RemoteCursorContainer'
import { useRemoteCursors, type RemoteCursor as RCType } from '../useRemoteCursors'
import * as barrel from '../index'
import type { WebSocketManager } from '@/lib/websocket-manager'

type Handler = (...args: unknown[]) => void

type WsState = 'connecting' | 'connected' | 'disconnected' | 'reconnecting'

// on/off/emit 必须使用真实签名类型：写成 ReturnType<typeof vi.fn> 会得到
// Mock<Procedure | Constructable>，无法赋给 WebSocketManager 的具体方法签名
// （TS2345: Types of property 'on' are incompatible）。
interface FakeWs extends Omit<WebSocketManager, 'on' | 'off' | 'emit'> {
  _state: WsState
  handlers: Map<string, Handler>
  on: Mock<(event: string, handler: Handler) => void>
  off: Mock<(event: string, handler: Handler) => void>
  emit: Mock<(event: string, ...args: unknown[]) => void>
  fire(ev: string, data?: unknown): void
}

function makeWs(state: WsState = 'disconnected'): FakeWs {
  const handlers = new Map<string, Handler>()
  const ws: FakeWs = {
    _state: state,
    handlers,
    connect: vi.fn(),
    disconnect: vi.fn(),
    send: vi.fn(),
    on: vi.fn((ev: string, h: Handler) => {
      handlers.set(ev, h)
    }),
    off: vi.fn((ev: string, h: Handler) => {
      if (handlers.get(ev) === h) handlers.delete(ev)
    }),
    emit: vi.fn((_ev: string, ..._args: unknown[]) => {}),
    getState: vi.fn(() => ws._state) as unknown as WebSocketManager['getState'],
    fire(ev: string, data?: unknown) {
      handlers.get(ev)?.(data)
    },
  }
  return ws
}

function makeCursor(over: Partial<RCType> = {}): RCType {
  return {
    userId: 'u1',
    userName: 'Alice',
    userColor: '#EF4444',
    position: { x: 10, y: 20 },
    lastUpdate: 0,
    ...over,
  }
}

let rafCallbacks: FrameRequestCallback[] = []

beforeEach(() => {
  rafCallbacks = []
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafCallbacks.push(cb)
    return rafCallbacks.length
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  class FakeIntersectionObserver {
    observe = vi.fn()
    unobserve = vi.fn()
    disconnect = vi.fn()
    takeRecords = vi.fn(() => [])
    root = null
    rootMargin = ''
    thresholds: number[] = []
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function flushRaf() {
  const cbs = [...rafCallbacks]
  rafCallbacks = []
  act(() => {
    cbs.forEach(cb => cb(0))
  })
}

/* ------------------------------------------------------------------ */
/* RemoteCursorComponent                                                */
/* ------------------------------------------------------------------ */
describe('RemoteCursorComponent（T926）', () => {
  it('role="img" 且 aria-label 为 "<用户名> 的光标"', () => {
    const { container } = render(<RemoteCursorComponent cursor={makeCursor()} />)
    const el = container.querySelector('.cursor-container') as HTMLElement
    expect(el.getAttribute('role')).toBe('img')
    expect(el.getAttribute('aria-label')).toBe('Alice 的光标')
  })

  it('用户名标签带用户颜色背景', () => {
    const { container } = render(<RemoteCursorComponent cursor={makeCursor()} />)
    const label = container.querySelector('.cursor-label') as HTMLElement
    expect(label.style.backgroundColor).toBe('rgb(239, 68, 68)')
  })

  it('光标图标 svg 为 aria-hidden（无障碍：不重复朗读）', () => {
    const { container } = render(<RemoteCursorComponent cursor={makeCursor()} />)
    const icon = container.querySelector('.cursor-icon') as HTMLElement
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('选区高亮 role="presentation" 且 aria-label 为 "<用户名> 的选区"', () => {
    const { container } = render(
      <RemoteCursorComponent
        cursor={makeCursor({
          selection: { start: { x: 0, y: 0 }, end: { x: 8, y: 4 } },
        })}
      />
    )
    const hl = container.querySelector('.selection-highlight') as HTMLElement
    expect(hl.getAttribute('role')).toBe('presentation')
    expect(hl.getAttribute('aria-label')).toBe('Alice 的选区')
  })

  it('位置写入 left/top（px）', () => {
    const { container } = render(
      <RemoteCursorComponent cursor={makeCursor({ position: { x: 33, y: 44 } })} />
    )
    const el = container.querySelector('.cursor-container') as HTMLElement
    expect(el.style.left).toBe('33px')
    expect(el.style.top).toBe('44px')
  })

  it('颜色写入 color（currentColor 供 svg 使用）', () => {
    const { container } = render(
      <RemoteCursorComponent cursor={makeCursor({ userColor: '#00FF00' })} />
    )
    const el = container.querySelector('.cursor-container') as HTMLElement
    expect(el.style.color).toBe('rgb(0, 255, 0)')
  })

  it('animate=true 时带 transition class', () => {
    const { container } = render(<RemoteCursorComponent cursor={makeCursor()} />)
    expect((container.querySelector('.cursor-container') as HTMLElement).className).toContain(
      'transition-all'
    )
  })

  it('animate=false 时不带 transition class', () => {
    const { container } = render(
      <RemoteCursorComponent cursor={makeCursor()} animate={false} />
    )
    expect((container.querySelector('.cursor-container') as HTMLElement).className).not.toContain(
      'transition-all'
    )
  })

  it('选区几何使用 min/max 归一化（反向选区也正确）', () => {
    const { container } = render(
      <RemoteCursorComponent
        cursor={makeCursor({
          selection: { start: { x: 40, y: 30 }, end: { x: 10, y: 5 } },
        })}
      />
    )
    const hl = container.querySelector('.selection-highlight') as HTMLElement
    expect(hl.style.left).toBe('10px')
    expect(hl.style.top).toBe('5px')
    expect(hl.style.width).toBe('30px')
    expect(hl.style.height).toBe('25px')
  })

  it('选区透明度固定 0.2', () => {
    const { container } = render(
      <RemoteCursorComponent
        cursor={makeCursor({
          selection: { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } },
        })}
      />
    )
    expect(
      (container.querySelector('.selection-highlight') as HTMLElement).style.opacity
    ).toBe('0.2')
  })

  it('无选区时不渲染 .selection-highlight', () => {
    const { container } = render(<RemoteCursorComponent cursor={makeCursor()} />)
    expect(container.querySelector('.selection-highlight')).toBeNull()
  })

  it('自定义 className 追加到容器 class 末尾', () => {
    const { container } = render(
      <RemoteCursorComponent cursor={makeCursor()} className="my-cls" />
    )
    const cls = (container.querySelector('.cursor-container') as HTMLElement).className
    expect(cls).toContain('my-cls')
    expect(cls.endsWith('my-cls')).toBe(true)
  })

  it('容器带 pointer-events-none（不阻塞本地交互）', () => {
    const { container } = render(<RemoteCursorComponent cursor={makeCursor()} />)
    expect((container.querySelector('.cursor-container') as HTMLElement).className).toContain(
      'pointer-events-none'
    )
  })

  it('重新渲染时更新位置与颜色', () => {
    const { container, rerender } = render(<RemoteCursorComponent cursor={makeCursor()} />)
    rerender(
      <RemoteCursorComponent
        cursor={makeCursor({ position: { x: 7, y: 8 }, userColor: '#0000FF' })}
      />
    )
    const el = container.querySelector('.cursor-container') as HTMLElement
    expect(el.style.left).toBe('7px')
    expect(el.style.color).toBe('rgb(0, 0, 255)')
  })

  it('用户名为空时 aria-label 退化为 " 的光标"', () => {
    const { container } = render(
      <RemoteCursorComponent cursor={makeCursor({ userName: '' })} />
    )
    expect(
      (container.querySelector('.cursor-container') as HTMLElement).getAttribute('aria-label')
    ).toBe(' 的光标')
  })
})

/* ------------------------------------------------------------------ */
/* useRemoteCursors                                                     */
/* ------------------------------------------------------------------ */
describe('useRemoteCursors（T926）', () => {
  it('getState 为 connected 时不订阅任何事件（源码真实条件）', () => {
    const ws = makeWs('connected')
    renderHook(() => useRemoteCursors(ws))
    expect(ws.on).not.toHaveBeenCalled()
  })

  it('getState 为 disconnected 时订阅三个协作事件', () => {
    const ws = makeWs('disconnected')
    renderHook(() => useRemoteCursors(ws))
    expect(ws.on).toHaveBeenCalledWith('collab:cursor-update', expect.any(Function))
    expect(ws.on).toHaveBeenCalledWith('collab:user-left', expect.any(Function))
    expect(ws.on).toHaveBeenCalledWith('collab:cursor-leave', expect.any(Function))
  })

  it('收到 cursor-update 后光标出现在列表中', () => {
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'Alice',
        position: { x: 3, y: 4 },
      })
    )
    flushRaf()
    expect(result.current.cursors).toHaveLength(1)
    expect(result.current.cursors[0].position).toEqual({ x: 3, y: 4 })
  })

  it('cursor-update 的选区信息被保留', () => {
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    const selection = { start: { x: 1, y: 2 }, end: { x: 5, y: 6 } }
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'Alice',
        position: { x: 1, y: 2 },
        selection,
      })
    )
    flushRaf()
    expect(result.current.getCursor('u1')?.selection).toEqual(selection)
  })

  it('同一 userId 的更新覆盖旧光标（按 userId 去重）', () => {
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'A',
        position: { x: 1, y: 1 },
      })
    )
    flushRaf()
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'B',
        position: { x: 9, y: 9 },
      })
    )
    flushRaf()
    expect(result.current.cursors).toHaveLength(1)
    expect(result.current.cursors[0].userName).toBe('B')
  })

  it('user-left 事件移除对应光标', () => {
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'A',
        position: { x: 1, y: 1 },
      })
    )
    flushRaf()
    act(() => ws.fire('collab:user-left', 'u1'))
    expect(result.current.cursors).toHaveLength(0)
  })

  it('cursor-leave 事件移除对应光标', () => {
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'A',
        position: { x: 1, y: 1 },
      })
    )
    flushRaf()
    act(() => ws.fire('collab:cursor-leave', 'u1'))
    expect(result.current.cursors).toHaveLength(0)
  })

  it('getCursor 对未知 userId 返回 undefined', () => {
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    expect(result.current.getCursor('nope')).toBeUndefined()
  })

  it('卸载时取消三个事件订阅', () => {
    const ws = makeWs()
    const { unmount } = renderHook(() => useRemoteCursors(ws))
    unmount()
    expect(ws.off).toHaveBeenCalledTimes(3)
  })

  it('updateLocalCursor 在 disconnected 时发出 collab:update-cursor', () => {
    const ws = makeWs('disconnected')
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() => result.current.updateLocalCursor(10, 20))
    expect(ws.emit).toHaveBeenCalledWith('collab:update-cursor', {
      position: { x: 10, y: 20 },
      selection: undefined,
    })
  })

  it('updateLocalCursor 在 connected 时不发出任何消息（怪癖：条件取反）', () => {
    const ws = makeWs('connected')
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() => result.current.updateLocalCursor(10, 20))
    expect(ws.emit).not.toHaveBeenCalled()
  })

  it('leaveCursor 仅在 disconnected 时发出 collab:cursor-leave', () => {
    const ws = makeWs('connected')
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() => result.current.leaveCursor())
    expect(ws.emit).not.toHaveBeenCalled()
    ws._state = 'disconnected'
    act(() => result.current.leaveCursor())
    expect(ws.emit).toHaveBeenCalledWith('collab:cursor-leave', {})
  })

  it('光标超过 30 秒未更新被清理（10s 间隔轮询）', () => {
    vi.useFakeTimers()
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'A',
        position: { x: 1, y: 1 },
      })
    )
    // 假定时器接管了 requestAnimationFrame，推进 16ms 让 rAF 回调落地
    act(() => {
      vi.advanceTimersByTime(20)
    })
    expect(result.current.cursors).toHaveLength(1)
    act(() => {
      // 清理间隔 10s；t=30s 那次 tick 时 age 恰好 30000（严格 > 才过期），
      // 需要推进到 t=40s 的下一次 tick 才会被清掉。
      vi.advanceTimersByTime(41_000)
    })
    expect(result.current.cursors).toHaveLength(0)
  })

  it('刚更新的光标在 30 秒内不会被清理', () => {
    vi.useFakeTimers()
    const ws = makeWs()
    const { result } = renderHook(() => useRemoteCursors(ws))
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'A',
        position: { x: 1, y: 1 },
      })
    )
    act(() => {
      vi.advanceTimersByTime(20)
    })
    expect(result.current.cursors).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(20_000)
    })
    expect(result.current.cursors).toHaveLength(1)
  })
})

/* ------------------------------------------------------------------ */
/* RemoteCursorContainer                                                */
/* ------------------------------------------------------------------ */
describe('RemoteCursorContainerComponent（T926）', () => {
  function setup(trackLocalCursor = true) {
    const ws = makeWs()
    const ref = createRef<HTMLDivElement>()
    const view = render(
      <div>
        <div ref={ref} style={{ width: 200, height: 200 }} />
        <RemoteCursorContainerComponent
          wsManager={ws}
          contentRef={ref as React.RefObject<HTMLElement>}
          trackLocalCursor={trackLocalCursor}
        />
      </div>
    )
    if (ref.current) {
      ref.current.getBoundingClientRect = () =>
        ({
          left: 0,
          top: 0,
          width: 200,
          height: 200,
          right: 200,
          bottom: 200,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect
    }
    return { ws, ref, ...view }
  }

  it('容器 role="presentation" 且 aria-label="远程用户光标"', () => {
    const { container } = setup()
    const box = container.querySelector('[aria-label="远程用户光标"]') as HTMLElement
    expect(box.getAttribute('role')).toBe('presentation')
  })

  it('无光标时容器内没有 .cursor-container', () => {
    const { container } = setup()
    expect(container.querySelectorAll('.cursor-container')).toHaveLength(0)
  })

  it('远端光标事件到达后渲染对应光标', () => {
    const { ws, container } = setup()
    act(() =>
      ws.fire('collab:cursor-update', {
        userId: 'u1',
        userName: 'Alice',
        position: { x: 2, y: 2 },
      })
    )
    flushRaf()
    expect(container.querySelectorAll('.cursor-container')).toHaveLength(1)
  })

  it('最多渲染 20 个光标（MAX_VISIBLE_CURSORS 上限）', () => {
    const { ws, container } = setup()
    act(() => {
      for (let i = 0; i < 25; i++) {
        ws.fire('collab:cursor-update', {
          userId: `u${i}`,
          userName: `U${i}`,
          position: { x: i, y: i },
        })
      }
    })
    flushRaf()
    expect(container.querySelectorAll('.cursor-container')).toHaveLength(20)
  })

  it('鼠标移动在内容区内发出相对坐标的 update-cursor', () => {
    const { ws } = setup()
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 50, clientY: 60 }))
    })
    expect(ws.emit).toHaveBeenCalledWith(
      'collab:update-cursor',
      expect.objectContaining({ position: { x: 50, y: 60 } })
    )
  })

  it('鼠标移动超出渲染范围（>500px）时发出 cursor-leave', () => {
    const { ws } = setup()
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 5000, clientY: 5000 }))
    })
    const leaves = ws.emit.mock.calls.filter(c => c[0] === 'collab:cursor-leave')
    expect(leaves.length).toBeGreaterThanOrEqual(1)
  })

  it('trackLocalCursor=false 时不注册 mousemove 发送（无 update-cursor）', () => {
    const { ws } = setup(false)
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }))
    })
    const updates = ws.emit.mock.calls.filter(c => c[0] === 'collab:update-cursor')
    expect(updates).toHaveLength(0)
  })

  it('卸载后不再响应 mousemove（监听已解绑）', () => {
    const { ws, unmount } = setup()
    unmount()
    const before = ws.emit.mock.calls.length
    act(() => {
      document.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20 }))
    })
    expect(ws.emit.mock.calls.length).toBe(before)
  })

  it('contentRef 为 null 时渲染不崩溃', () => {
    const ws = makeWs()
    // 组件 props 要求 React.RefObject<HTMLElement>（非 | null），此处对齐组件契约
    const ref = { current: null } as unknown as React.RefObject<HTMLElement>
    expect(() =>
      render(<RemoteCursorContainerComponent wsManager={ws} contentRef={ref} />)
    ).not.toThrow()
  })
})

/* ------------------------------------------------------------------ */
/* barrel                                                               */
/* ------------------------------------------------------------------ */
describe('RemoteCursor barrel（T926）', () => {
  it('index 导出的 RemoteCursor 与源组件同一引用', () => {
    expect(barrel.RemoteCursor).toBe(RemoteCursorComponent)
  })

  it('index 导出的 RemoteCursorContainer 与源组件同一引用', () => {
    expect(barrel.RemoteCursorContainer).toBe(RemoteCursorContainerComponent)
  })

  it('index 导出的 useRemoteCursors 与源 hook 同一引用', () => {
    expect(barrel.useRemoteCursors).toBe(useRemoteCursors)
  })
})
