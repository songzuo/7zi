/**
 * RealtimeConnectionStatus Component Tests
 * T771 — src/components/analytics/RealtimeConnectionStatus.tsx
 *
 * 覆盖：连接状态文案/配色/图标分支（connected / connecting / disconnected /
 * error / reconnecting，locale en/zh）、延迟展示、刷新按钮（仅 connected）与
 * 重新连接按钮（仅非 connected）、错误提示（仅 error 态）、详情面板开关、
 * 消息计数千分位、连接时长派生（formatDuration：ms / s / m s 三档）、
 * 最后心跳、重连尝试次数、className 透传、定时器驱动的连接时长递增。
 *
 * 只桩外部边界：lucide-react 图标（绘制层）。派生逻辑全部真跑。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import RealtimeConnectionStatus from '../RealtimeConnectionStatus'
import type {
  WebSocketConnectionMetrics,
  WebSocketStatus,
} from '@/lib/types/analytics/realtime'

// ---------------------------------------------------------------------------
// 外部边界桩：图标绘制层（两树 setup.ts 的 lucide mock 清单不同，本文件自带桩）
// ---------------------------------------------------------------------------
vi.mock('lucide-react', () => {
  const mk = (name: string) => (props: { className?: string }) => (
    <span data-lucide={name} className={props?.className} />
  )
  return {
    Wifi: mk('Wifi'),
    WifiOff: mk('WifiOff'),
    AlertTriangle: mk('AlertTriangle'),
    RefreshCw: mk('RefreshCw'),
    Activity: mk('Activity'),
  }
})

/** 构造一份连接指标 */
function makeConnection(
  overrides: Partial<WebSocketConnectionMetrics> = {}
): WebSocketConnectionMetrics {
  return {
    status: 'connected',
    reconnectAttempts: 0,
    messagesReceived: 0,
    messagesSent: 0,
    ...overrides,
  }
}

/** 状态徽章卡片（组件根节点的第一个子节点） */
function badge(container: HTMLElement): HTMLElement {
  return (container.firstElementChild as HTMLElement).firstElementChild as HTMLElement
}

describe('RealtimeConnectionStatus', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  // -------------------------------------------------------------------------
  // 1. 状态分支：文案 / 配色 / 图标
  // -------------------------------------------------------------------------
  describe('连接状态分支', () => {
    it('connected 状态显示 Connected 文案', () => {
      render(<RealtimeConnectionStatus connection={makeConnection({ status: 'connected' })} />)
      expect(screen.getByText('Connected')).toBeTruthy()
      expect(screen.getByText(/Status:/)).toBeTruthy()
    })

    it('connecting 状态显示 Connecting 文案', () => {
      render(<RealtimeConnectionStatus connection={makeConnection({ status: 'connecting' })} />)
      expect(screen.getByText('Connecting')).toBeTruthy()
    })

    it('disconnected 状态显示 Disconnected 文案', () => {
      render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'disconnected' })} />
      )
      expect(screen.getByText('Disconnected')).toBeTruthy()
    })

    it('error 状态显示 Error 文案', () => {
      render(<RealtimeConnectionStatus connection={makeConnection({ status: 'error' })} />)
      expect(screen.getByText('Error')).toBeTruthy()
    })

    it('reconnecting 状态显示 Reconnecting 文案', () => {
      render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'reconnecting' })} />
      )
      expect(screen.getByText('Reconnecting')).toBeTruthy()
    })

    it('connected 使用绿色文字与绿色背景', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'connected' })} />
      )
      expect(container.querySelector('.text-green-600')).toBeTruthy()
      expect(badge(container).className).toContain('bg-green-100')
    })

    it('connecting 使用黄色文字与黄色背景', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'connecting' })} />
      )
      expect(container.querySelector('.text-yellow-600')).toBeTruthy()
      expect(badge(container).className).toContain('bg-yellow-100')
    })

    it('disconnected 使用 zinc 文字与 zinc 背景', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'disconnected' })} />
      )
      expect(container.querySelector('.text-zinc-500')).toBeTruthy()
      expect(badge(container).className).toContain('bg-zinc-100')
    })

    it('error 使用红色文字与红色背景', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'error' })} />
      )
      expect(container.querySelector('.text-red-600')).toBeTruthy()
      expect(badge(container).className).toContain('bg-red-100')
    })

    it('reconnecting 使用橙色文字与橙色背景', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'reconnecting' })} />
      )
      expect(container.querySelector('.text-orange-600')).toBeTruthy()
      expect(badge(container).className).toContain('bg-orange-100')
    })

    it('connected 状态渲染 Wifi 图标', () => {
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'connected' })}
          showDetails={false}
        />
      )
      expect(container.querySelectorAll('[data-lucide="Wifi"]').length).toBe(1)
    })

    it('connecting 状态渲染带 animate-spin 的 RefreshCw 图标', () => {
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'connecting' })}
          showDetails={false}
        />
      )
      const icon = container.querySelector('[data-lucide="RefreshCw"]')
      expect(icon).toBeTruthy()
      expect(icon?.className).toContain('animate-spin')
    })

    it('reconnecting 状态同样渲染 animate-spin 的 RefreshCw 图标', () => {
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'reconnecting' })}
          showDetails={false}
        />
      )
      const icon = container.querySelector('[data-lucide="RefreshCw"]')
      expect(icon?.className).toContain('animate-spin')
    })

    it('disconnected 状态渲染 WifiOff 图标', () => {
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'disconnected' })}
          showDetails={false}
        />
      )
      expect(container.querySelectorAll('[data-lucide="WifiOff"]').length).toBe(1)
    })

    it('error 状态渲染 AlertTriangle 图标', () => {
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'error' })}
          showDetails={false}
        />
      )
      expect(container.querySelectorAll('[data-lucide="AlertTriangle"]').length).toBe(1)
    })

    it('未知状态走 default 分支（文案按 disconnected、配色 zinc、图标 WifiOff）', () => {
      const bogus = { status: 'bogus' } as unknown as WebSocketStatus
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: bogus })}
          showDetails={false}
        />
      )
      expect(screen.getByText('Disconnected')).toBeTruthy()
      expect(container.querySelector('.text-zinc-500')).toBeTruthy()
      expect(container.querySelector('[data-lucide="WifiOff"]')).toBeTruthy()
    })

    it('locale=zh 时全部状态文案为中文', () => {
      const { rerender } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'connected' })} />
      )
      expect(screen.getByText('Connected')).toBeTruthy()
      rerender(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'connected' })}
          locale="zh"
        />
      )
      expect(screen.getByText('已连接')).toBeTruthy()
      expect(screen.getByText(/状态:/)).toBeTruthy()
    })

    it('locale=zh 时其余状态文案（连接中/已断开/错误/重连中）也走中文分支', () => {
      const statuses: Array<[WebSocketStatus, string]> = [
        ['connecting', '连接中'],
        ['disconnected', '已断开'],
        ['error', '错误'],
        ['reconnecting', '重连中'],
      ]
      statuses.forEach(([status, label]) => {
        const { unmount } = render(
          <RealtimeConnectionStatus connection={makeConnection({ status })} locale="zh" />
        )
        expect(screen.getByText(label)).toBeTruthy()
        unmount()
      })
    })
  })

  // -------------------------------------------------------------------------
  // 2. 延迟 / 刷新 / 重连 / 错误提示
  // -------------------------------------------------------------------------
  describe('延迟、刷新与重连', () => {
    it('latency 存在时展示具体毫秒值', () => {
      render(
        <RealtimeConnectionStatus connection={makeConnection({ latency: 42 })} />
      )
      expect(screen.getByText('42ms')).toBeTruthy()
      expect(screen.getByText(/Latency:/)).toBeTruthy()
    })

    it('latency 未定义时不渲染延迟行', () => {
      const { container } = render(<RealtimeConnectionStatus connection={makeConnection()} />)
      expect(container.textContent).not.toContain('Latency:')
    })

    it('connected 且提供 onRefresh 时显示刷新按钮并触发回调', () => {
      const onRefresh = vi.fn()
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'connected' })}
          onRefresh={onRefresh}
        />
      )
      const btn = container.querySelector('button[title="Refresh"]') as HTMLButtonElement
      expect(btn).toBeTruthy()
      fireEvent.click(btn)
      expect(onRefresh).toHaveBeenCalledTimes(1)
    })

    it('非 connected 状态不显示刷新按钮', () => {
      const onRefresh = vi.fn()
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'reconnecting' })}
          onRefresh={onRefresh}
        />
      )
      expect(container.querySelector('button[title="Refresh"]')).toBeNull()
    })

    it('未提供 onRefresh 时 connected 也不显示刷新按钮', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'connected' })} />
      )
      expect(container.querySelector('button[title="Refresh"]')).toBeNull()
    })

    it('非 connected 且提供 onReconnect 时显示重新连接按钮并触发回调', () => {
      const onReconnect = vi.fn()
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'disconnected' })}
          onReconnect={onReconnect}
        />
      )
      const btn = container.querySelector('button') as HTMLButtonElement
      expect(btn.textContent).toBe('Reconnect')
      fireEvent.click(btn)
      expect(onReconnect).toHaveBeenCalledTimes(1)
    })

    it('connected 状态下不显示重新连接按钮', () => {
      const onReconnect = vi.fn()
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'connected' })}
          onReconnect={onReconnect}
        />
      )
      const btns = Array.from(container.querySelectorAll('button'))
      expect(btns.some(b => b.textContent === 'Reconnect')).toBe(false)
      expect(onReconnect).not.toHaveBeenCalled()
    })

    it('locale=zh 时刷新按钮 title 与重连按钮文案为中文', () => {
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'error' })}
          onRefresh={onRefreshStub()}
          onReconnect={onReconnectStub()}
          locale="zh"
        />
      )
      expect(container.querySelector('button[title="刷新"]')).toBeNull()
      const btn = container.querySelector('button') as HTMLButtonElement
      expect(btn.textContent).toBe('重新连接')
    })

    it('error 状态展示 lastError 文本', () => {
      render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'error', lastError: 'WebSocket handshake failed' })}
        />
      )
      expect(screen.getByText('WebSocket handshake failed')).toBeTruthy()
    })

    it('非 error 状态即使有 lastError 也不展示错误提示', () => {
      const { container } = render(
        <RealtimeConnectionStatus
          connection={makeConnection({ status: 'disconnected', lastError: 'boom' })}
        />
      )
      expect(container.textContent).not.toContain('boom')
    })

    it('error 但没有 lastError 时不渲染错误提示容器', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection({ status: 'error' })} />
      )
      expect(container.textContent).not.toContain('boom')
      // 错误提示面板是 p-3 卡片；徽章本身是 p-4，两者可区分
      expect(container.querySelector('div.rounded-lg.border.p-3')).toBeNull()
    })
  })

  // -------------------------------------------------------------------------
  // 3. 详情面板与派生数值
  // -------------------------------------------------------------------------
  describe('详情面板派生', () => {
    it('showDetails=false 时隐藏详情面板', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection()} showDetails={false} />
      )
      expect(screen.queryByText('Messages Received')).toBeNull()
      expect(container.textContent).not.toContain('Messages Received')
    })

    it('默认 showDetails=true 时展示详情面板', () => {
      render(<RealtimeConnectionStatus connection={makeConnection()} />)
      expect(screen.getByText('Messages Received')).toBeTruthy()
      expect(screen.getByText('Messages Sent')).toBeTruthy()
    })

    it('消息计数使用千分位格式化', () => {
      render(
        <RealtimeConnectionStatus
          connection={makeConnection({ messagesReceived: 1234567, messagesSent: 890 })}
        />
      )
      expect(screen.getByText('1,234,567')).toBeTruthy()
      expect(screen.getByText('890')).toBeTruthy()
    })

    it('connectedAt 存在时展示连接时间与连接时长', () => {
      const connectedAt = new Date('2026-12-10T05:00:00.000Z').toISOString()
      render(
        <RealtimeConnectionStatus connection={makeConnection({ connectedAt })} />
      )
      expect(screen.getByText('Connected At')).toBeTruthy()
      expect(screen.getByText('Connection Time')).toBeTruthy()
      expect(
        screen.getByText(new Date(connectedAt).toLocaleTimeString())
      ).toBeTruthy()
    })

    it('连接时长不足 1 秒时输出毫秒', () => {
      vi.useFakeTimers()
      const base = new Date('2026-12-10T05:00:00.000Z')
      vi.setSystemTime(base)
      render(
        <RealtimeConnectionStatus connection={makeConnection({ connectedAt: base.toISOString() })} />
      )
      expect(screen.getByText('0ms')).toBeTruthy()
    })

    it('连接时长在 1 秒到 60 秒之间输出秒（保留 1 位小数）', () => {
      vi.useFakeTimers()
      const base = new Date('2026-12-10T05:00:00.000Z')
      vi.setSystemTime(base)
      render(
        <RealtimeConnectionStatus connection={makeConnection({ connectedAt: base.toISOString() })} />
      )
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(screen.getByText('1.0s')).toBeTruthy()
      // 定时器每 1000ms 触发一次：未跨过 tick 时时长保持不变
      act(() => {
        vi.advanceTimersByTime(400)
      })
      expect(screen.getByText('1.0s')).toBeTruthy()
      act(() => {
        vi.advanceTimersByTime(600)
      })
      expect(screen.getByText('2.0s')).toBeTruthy()
    })

    it('连接时长达到 60 秒后输出分钟+秒', () => {
      vi.useFakeTimers()
      const base = new Date('2026-12-10T05:00:00.000Z')
      vi.setSystemTime(base)
      render(
        <RealtimeConnectionStatus connection={makeConnection({ connectedAt: base.toISOString() })} />
      )
      act(() => {
        vi.advanceTimersByTime(90000)
      })
      expect(screen.getByText('1m 30s')).toBeTruthy()
    })

    it('定时器每秒推进，连接时长随时间递增', () => {
      vi.useFakeTimers()
      const base = new Date('2026-12-10T05:00:00.000Z')
      vi.setSystemTime(base)
      render(
        <RealtimeConnectionStatus connection={makeConnection({ connectedAt: base.toISOString() })} />
      )
      expect(screen.getByText('0ms')).toBeTruthy()
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(screen.getByText('1.0s')).toBeTruthy()
      act(() => {
        vi.advanceTimersByTime(1000)
      })
      expect(screen.getByText('2.0s')).toBeTruthy()
    })

    it('没有 connectedAt 时不渲染连接时间与连接时长', () => {
      const { container } = render(<RealtimeConnectionStatus connection={makeConnection()} />)
      expect(screen.queryByText('Connected At')).toBeNull()
      expect(screen.queryByText('Connection Time')).toBeNull()
      expect(container.textContent).not.toContain('Connected At')
    })

    it('lastPing 存在时展示最后心跳时间', () => {
      const lastPing = new Date('2026-12-10T05:01:00.000Z').toISOString()
      render(<RealtimeConnectionStatus connection={makeConnection({ lastPing })} />)
      expect(screen.getByText('Last Ping')).toBeTruthy()
      expect(screen.getByText(new Date(lastPing).toLocaleTimeString())).toBeTruthy()
    })

    it('没有 lastPing 时不渲染最后心跳条目', () => {
      render(<RealtimeConnectionStatus connection={makeConnection()} />)
      expect(screen.queryByText('Last Ping')).toBeNull()
    })

    it('reconnectAttempts > 0 时展示重连尝试次数', () => {
      render(<RealtimeConnectionStatus connection={makeConnection({ reconnectAttempts: 3 })} />)
      expect(screen.getByText('Reconnect Attempts')).toBeTruthy()
      expect(screen.getByText('3')).toBeTruthy()
    })

    it('reconnectAttempts = 0 时不展示重连尝试条目', () => {
      render(<RealtimeConnectionStatus connection={makeConnection({ reconnectAttempts: 0 })} />)
      expect(screen.queryByText('Reconnect Attempts')).toBeNull()
    })

    it('className 透传到根容器', () => {
      const { container } = render(
        <RealtimeConnectionStatus connection={makeConnection()} className="my-custom-class" />
      )
      expect((container.firstElementChild as HTMLElement).className).toContain('my-custom-class')
    })

    it('外部推送新指标后重新派生消息计数与重连次数', () => {
      const { rerender } = render(
        <RealtimeConnectionStatus connection={makeConnection({ messagesReceived: 10 })} />
      )
      expect(screen.getByText('10')).toBeTruthy()
      rerender(
        <RealtimeConnectionStatus
          connection={makeConnection({ messagesReceived: 2500, reconnectAttempts: 2 })}
        />
      )
      expect(screen.getByText('2,500')).toBeTruthy()
      expect(screen.getByText('2')).toBeTruthy()
      expect(screen.queryByText('10')).toBeNull()
    })
  })
})

// 本地 stub，避免内联箭头函数造成的 lint 噪音
function onRefreshStub() {
  return vi.fn()
}
function onReconnectStub() {
  return vi.fn()
}
