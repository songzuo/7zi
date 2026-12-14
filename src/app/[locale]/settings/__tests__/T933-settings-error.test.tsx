import { cleanup, render, screen } from '@testing-library/react'
import type * as React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { ErrorBoundary } from '@/components/ErrorBoundary'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}))

vi.mock('@sentry/nextjs', () => ({
  withScope: (cb: (scope: { setTag: () => void; setExtra: () => void }) => void) =>
    cb({ setTag: () => undefined, setExtra: () => undefined }),
  captureException: vi.fn(),
}))

// ErrorBoundaryProps 未声明 children（组件只渲染错误状态，不渲染子内容）；
// 测试需要验证「错误态不渲染 children」，故在测试层把组件收窄为接受 children 的签名。
const ErrorBoundaryWithChildren = ErrorBoundary as React.ComponentType<
  React.ComponentProps<typeof ErrorBoundary> & { children?: React.ReactNode }
>

function makeError(message = 'Test error', digest?: string): Error & { digest?: string } {
  return Object.assign(new Error(message), digest ? { digest } : {})
}

describe('T933 Settings Error Page Tests', () => {
  afterEach(cleanup)

  it('renders ErrorBoundary component with title', () => {
    const error = makeError('Test error')
    const reset = vi.fn<() => void>()

    render(
      <ErrorBoundaryWithChildren error={error} reset={reset} title="设置页面加载失败">
        <div>Error Content</div>
      </ErrorBoundaryWithChildren>
    )

    // generic 错误时 getErrorTitle 返回传入标题，消息透传 error.message。
    expect(screen.getByText('设置页面加载失败')).toBeInTheDocument()
    expect(screen.getByText('Test error')).toBeInTheDocument()
    expect(screen.queryByText('出现了一些问题')).not.toBeInTheDocument()
    expect(screen.queryByText('Error Content')).not.toBeInTheDocument()
  })

  it('renders reset button when showReset is true', () => {
    const error = makeError()
    const reset = vi.fn<() => void>()

    render(
      <ErrorBoundaryWithChildren error={error} reset={reset} title="Test Title" showReset={true}>
        <div>Error Content</div>
      </ErrorBoundaryWithChildren>
    )

    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument()
  })

  it('shows home button by default', () => {
    render(
      <ErrorBoundaryWithChildren error={makeError()} reset={() => {}} title="Test Title">
        <div>Error Content</div>
      </ErrorBoundaryWithChildren>
    )

    expect(screen.getByRole('button', { name: /返回首页/ })).toBeInTheDocument()
  })

  it('shows back button by default', () => {
    render(
      <ErrorBoundaryWithChildren error={makeError()} reset={() => {}} title="Test Title">
        <div>Error Content</div>
      </ErrorBoundaryWithChildren>
    )

    expect(screen.getByRole('button', { name: /返回上一页/ })).toBeInTheDocument()
  })

  it('shows refresh button by default', () => {
    render(
      <ErrorBoundaryWithChildren error={makeError()} reset={() => {}} title="Test Title">
        <div>Error Content</div>
      </ErrorBoundaryWithChildren>
    )

    expect(screen.getByRole('button', { name: /刷新页面/ })).toBeInTheDocument()
  })

  it('shows copy error button when digest is present (current implementation)', () => {
    render(
      <ErrorBoundaryWithChildren error={makeError('Test error', 'digest-123')} reset={() => {}} title="Test Title">
        <div>Error Content</div>
      </ErrorBoundaryWithChildren>
    )

    // ErrorDisplay 仅在 errorDigest 存在时渲染复制按钮。
    expect(screen.getByRole('button', { name: /复制错误信息/ })).toBeInTheDocument()
  })

  it('displays error message correctly', () => {
    render(
      <ErrorBoundaryWithChildren error={makeError('Something went wrong')} reset={() => {}} title="Test Title">
        <div>Error Content</div>
      </ErrorBoundaryWithChildren>
    )

    expect(screen.getByText('Something went wrong')).toBeInTheDocument()
  })
})
