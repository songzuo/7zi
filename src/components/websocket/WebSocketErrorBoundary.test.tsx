/**
 * T737：WebSocketErrorBoundary 测试
 * 外部边界桩：console.error（React 错误上报）。错误边界本身真跑。
 * jsdom 限制：window.location.reload 不真实导航，仅在 reload 分支做存在性断言（不触发点击导航断言其执行）。
 */
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  WebSocketErrorBoundary,
  withWebSocketErrorBoundary,
} from './WebSocketErrorBoundary'

function Boom({ message = 'kaboom' }: { message?: string }): never {
  throw new Error(message)
}
let shouldThrow = true
function Flaky() {
  if (shouldThrow) throw new Error('first render fails')
  return <div>recovered content</div>
}

beforeEach(() => {
  shouldThrow = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('WebSocketErrorBoundary', () => {
  it('无错误时正常渲染 children', () => {
    render(
      <WebSocketErrorBoundary>
        <div>healthy child</div>
      </WebSocketErrorBoundary>,
    )
    expect(screen.getByText('healthy child')).toBeInTheDocument()
  })

  it('子组件抛错后降级 UI：标题、错误信息、Retry/Reload 按钮', () => {
    render(
      <WebSocketErrorBoundary>
        <Boom message="socket exploded" />
      </WebSocketErrorBoundary>,
    )
    expect(screen.getByText('WebSocket Connection Error')).toBeInTheDocument()
    expect(screen.getByText('socket exploded')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload Page' })).toBeInTheDocument()
    expect(console.error).toHaveBeenCalled()
  })

  it('onError 回调收到 error 与 errorInfo', () => {
    const onError = vi.fn()
    render(
      <WebSocketErrorBoundary onError={onError}>
        <Boom message="ws down" />
      </WebSocketErrorBoundary>,
    )
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error)
    expect(onError.mock.calls[0][0].message).toBe('ws down')
    expect(onError.mock.calls[0][1]).toHaveProperty('componentStack')
  })

  it('自定义 fallback 分支优先于默认降级 UI', () => {
    render(
      <WebSocketErrorBoundary fallback={<div>custom fallback here</div>}>
        <Boom />
      </WebSocketErrorBoundary>,
    )
    expect(screen.getByText('custom fallback here')).toBeInTheDocument()
    expect(screen.queryByText('WebSocket Connection Error')).toBeNull()
  })

  it('点击 Retry 重置错误状态，子组件恢复后正常渲染', () => {
    render(
      <WebSocketErrorBoundary>
        <Flaky />
      </WebSocketErrorBoundary>,
    )
    expect(screen.getByText('WebSocket Connection Error')).toBeInTheDocument()
    shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(screen.getByText('recovered content')).toBeInTheDocument()
    expect(screen.queryByText('WebSocket Connection Error')).toBeNull()
  })

  it('onError 回调本身抛错时边界不二次崩溃（仍显示降级 UI）', () => {
    render(
      <WebSocketErrorBoundary
        onError={() => {
          throw new Error('callback broke')
        }}
      >
        <Boom message="original error" />
      </WebSocketErrorBoundary>,
    )
    expect(screen.getByText('WebSocket Connection Error')).toBeInTheDocument()
    expect(screen.getByText('original error')).toBeInTheDocument()
  })

  it('withWebSocketErrorBoundary HOC：正常渲染包裹组件、抛错时走 options.fallback', () => {
    const Ok = ({ label }: { label: string }) => <div>{label}</div>
    const WrappedOk = withWebSocketErrorBoundary(Ok)
    const { rerender } = render(<WrappedOk label="wrapped ok" />)
    expect(screen.getByText('wrapped ok')).toBeInTheDocument()

    const WrappedBoom = withWebSocketErrorBoundary(Boom, { fallback: <div>hoc fallback</div> })
    rerender(<WrappedBoom />)
    expect(screen.getByText('hoc fallback')).toBeInTheDocument()
  })
})
