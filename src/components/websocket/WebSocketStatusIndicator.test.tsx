/**
 * T737：WebSocketStatusIndicator / WebSocketStatusDot 测试
 * 外部边界桩：@/hooks/useWebSocket（网络层 hook），其余渲染/分支真跑。
 * jsdom 限制：无真实 socket 连接，靠 mock hook state 驱动各连接状态分支。
 */
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { WebSocketStatusIndicator, WebSocketStatusDot } from './WebSocketStatusIndicator'

const mockState = vi.hoisted(() => ({
  state: { connected: false, connecting: false, authenticated: false } as any,
  reconnect: vi.fn(),
  mockUseWebSocket: vi.fn(),
}))
vi.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: (...args: any[]) => mockState.mockUseWebSocket(...args),
}))

function setState(patch: any) {
  mockState.state = { connected: false, connecting: false, authenticated: false, ...patch }
}

beforeEach(() => {
  mockState.reconnect.mockClear()
  mockState.mockUseWebSocket.mockReset()
  mockState.mockUseWebSocket.mockImplementation(() => ({ state: mockState.state, reconnect: mockState.reconnect }))
  setState({})
})

describe('WebSocketStatusIndicator', () => {
  it('connecting 状态：黄色脉冲点 + Connecting... 文案', () => {
    setState({ connecting: true })
    const { container } = render(<WebSocketStatusIndicator />)
    expect(screen.getByText('Connecting...')).toBeInTheDocument()
    expect(container.querySelector('.bg-yellow-500.animate-pulse')).not.toBeNull()
  })

  it('已连接且已认证：Connected + 绿色点、无重连按钮', () => {
    setState({ connected: true, authenticated: true })
    const { container } = render(<WebSocketStatusIndicator />)
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(container.querySelector('.bg-green-500')).not.toBeNull()
    expect(screen.queryByRole('button', { name: /reconnect/i })).toBeNull()
  })

  it('已连接未认证：Connected (unauth) + 橙色点', () => {
    setState({ connected: true, authenticated: false })
    const { container } = render(<WebSocketStatusIndicator />)
    expect(screen.getByText('Connected (unauth)')).toBeInTheDocument()
    expect(container.querySelector('.bg-orange-500')).not.toBeNull()
  })

  it('断开：Disconnected + 红点 + Reconnect 按钮点击触发 reconnect', () => {
    setState({})
    const { container } = render(<WebSocketStatusIndicator />)
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(container.querySelector('.bg-red-500')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /reconnect/i }))
    expect(mockState.reconnect).toHaveBeenCalledTimes(1)
  })

  it('showReconnect=false 时不渲染重连按钮', () => {
    render(<WebSocketStatusIndicator showReconnect={false} />)
    expect(screen.queryByRole('button', { name: /reconnect/i })).toBeNull()
  })

  it('detailed 已连接时展示 Room 与截断的 User id', () => {
    setState({ connected: true, authenticated: true, roomId: 'room-42', userId: '1234567890abcdef' })
    render(<WebSocketStatusIndicator detailed />)
    expect(screen.getByText('room-42')).toBeInTheDocument()
    expect(screen.getByText(/12345678\.\.\./)).toBeInTheDocument()
  })

  it('非 detailed 或未连接时不展示 Room/User 详情', () => {
    setState({ connected: true, authenticated: true, roomId: 'room-42', userId: '1234567890' })
    const { rerender } = render(<WebSocketStatusIndicator />)
    expect(screen.queryByText('room-42')).toBeNull()
    setState({ connected: false, roomId: 'room-42' })
    rerender(<WebSocketStatusIndicator detailed />)
    expect(screen.queryByText('room-42')).toBeNull()
  })

  it('error 状态文案可见且 title 为错误信息', () => {
    setState({ error: 'socket closed unexpectedly' })
    render(<WebSocketStatusIndicator />)
    const el = screen.getByText('socket closed unexpectedly')
    expect(el).toBeInTheDocument()
    expect(el).toHaveAttribute('title', 'socket closed unexpectedly')
  })

  it('size=small 使用小尺寸类，custom className 透传到根容器', () => {
    setState({ connecting: true })
    const { container } = render(<WebSocketStatusIndicator size="small" className="my-custom" />)
    expect(container.firstChild).toHaveClass('my-custom')
    expect(container.querySelector('.h-2.w-2')).not.toBeNull()
    expect(screen.getByText('Connecting...')).toHaveClass('text-xs')
  })

  it('size=large 使用大尺寸点与按钮类', () => {
    const { container } = render(<WebSocketStatusIndicator size="large" />)
    expect(container.querySelector('.h-4.w-4')).not.toBeNull()
    expect(screen.getByRole('button', { name: /reconnect/i })).toHaveClass('px-4', 'py-2')
  })
})

describe('WebSocketStatusDot', () => {
  it('已连接已认证 title 说明已认证、绿色点', () => {
    setState({ connected: true, authenticated: true })
    const { container } = render(<WebSocketStatusDot />)
    const dot = container.firstChild as HTMLElement
    expect(dot).toHaveAttribute('title', 'WebSocket connected and authenticated')
    expect(dot).toHaveClass('bg-green-500')
  })

  it('connecting 时 title 为 Connecting，断开时 title 为 disconnected、红点', () => {
    setState({ connecting: true })
    const { container, rerender } = render(<WebSocketStatusDot />)
    expect(container.firstChild).toHaveAttribute('title', 'Connecting to WebSocket...')
    setState({})
    rerender(<WebSocketStatusDot />)
    expect(container.firstChild).toHaveAttribute('title', 'WebSocket disconnected')
    expect(container.firstChild).toHaveClass('bg-red-500')
  })
})
