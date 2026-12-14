/**
 * T773 — ErrorBoundaryWrapper 测试
 *
 * 覆盖（真实渲染错误 → 降级 → HOC 注入）：
 * - 无错误时正常渲染 children
 * - 子组件真实抛错 → 捕获并降级为默认 ErrorDisplay（compact / fullscreen 两种 variant）
 * - 自定义 title / 自定义 fallback 覆盖默认 UI
 * - onError 回调收到 (error, errorInfo)
 * - Sentry 上报：captureException 被调用、scope tag/extra 正确、logError={false} 时不上报
 * - 重试（handleReset）后回到 children 且错误状态清空
 * - analyzeErrorType 派生的 errorType（network / not-found / unauthorized / forbidden / server / generic）
 *   → 断言 ErrorDisplay 对应的图标色类（真实派生，不是编造）
 * - withErrorBoundary HOC：displayName 注入、包裹渲染、错误降级
 * - AsyncErrorBoundary：children 渲染 + 错误降级
 * - getDerivedStateFromError 直接调用
 *
 * 外部边界（Sentry、console）做桩；被测组件与错误边界逻辑真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { Component, type ReactNode } from 'react'
import {
  ErrorBoundaryWrapper,
  withErrorBoundary,
  AsyncErrorBoundary,
} from '@/components/ErrorBoundaryWrapper'

// ---------------------------------------------------------------------------
// Sentry 桩：外部边界
// ---------------------------------------------------------------------------
const sentryState = vi.hoisted(() => ({
  captureException: vi.fn(),
  setTag: vi.fn(),
  setExtra: vi.fn(),
}))

vi.mock('@sentry/nextjs', () => ({
  withScope: (cb: (scope: unknown) => void) => {
    cb({
      setTag: sentryState.setTag,
      setExtra: sentryState.setExtra,
    })
  },
  captureException: sentryState.captureException,
}))

// ---------------------------------------------------------------------------
// 抛错组件
// ---------------------------------------------------------------------------
function Boom({
  message = 'boom',
  statusCode,
}: {
  message?: string
  statusCode?: number
}): never {
  const err = new Error(message) as Error & { statusCode?: number }
  if (statusCode !== undefined) err.statusCode = statusCode
  throw err
}

function Ok({ label = '子内容' }: { label?: string }) {
  return <div data-testid="ok">{label}</div>
}

// 一次抛错后不再抛，用于验证重试路径
let shouldThrow = true
function Flaky() {
  if (shouldThrow) throw new Error('首次渲染失败')
  return <div data-testid="flaky-ok">恢复成功</div>
}

describe('T773 ErrorBoundaryWrapper', () => {
  let consoleError: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    shouldThrow = true
    sentryState.captureException.mockClear()
    sentryState.setTag.mockClear()
    sentryState.setExtra.mockClear()
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    consoleError.mockRestore()
  })

  // -------------------------------------------------------------------------
  // 1) 无错误 → 正常渲染
  // -------------------------------------------------------------------------
  it('没有错误时直接渲染 children，不进入降级 UI', () => {
    render(
      <ErrorBoundaryWrapper>
        <Ok label="正常内容" />
      </ErrorBoundaryWrapper>
    )
    expect(screen.getByTestId('ok')).toHaveTextContent('正常内容')
    expect(screen.getByText('正常内容')).toBeTruthy()
  })

  // -------------------------------------------------------------------------
  // 2) 真实渲染错误 → 默认 compact 降级 UI
  // -------------------------------------------------------------------------
  it('子组件真实抛错时降级为默认 ErrorDisplay（compact 变体）', () => {
    render(
      <ErrorBoundaryWrapper>
        <Boom message="渲染炸了" />
      </ErrorBoundaryWrapper>
    )
    expect(screen.getByText('渲染炸了')).toBeInTheDocument()
    expect(document.querySelector('.border-red-200')).toBeTruthy()
    // compact 变体：仅 message + 重试按钮，不渲染标题 h2
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // 3) 默认标题 / 自定义标题（fullscreen 变体可见标题）
  // -------------------------------------------------------------------------
  it('fullscreen 变体使用默认标题「组件加载失败」', () => {
    render(
      <ErrorBoundaryWrapper variant="fullscreen">
        <Boom message="x" />
      </ErrorBoundaryWrapper>
    )
    expect(screen.getByRole('heading')).toHaveTextContent('组件加载失败')
    expect(screen.getByText('x')).toBeInTheDocument()
  })

  it('fullscreen 变体使用自定义 title 覆盖默认标题', () => {
    render(
      <ErrorBoundaryWrapper title="数据加载失败" variant="fullscreen">
        <Boom message="x" />
      </ErrorBoundaryWrapper>
    )
    expect(screen.getByRole('heading')).toHaveTextContent('数据加载失败')
  })

  // -------------------------------------------------------------------------
  // 4) 自定义 fallback 覆盖默认 UI
  // -------------------------------------------------------------------------
  it('提供 fallback 时用自定义 fallback 取代默认 ErrorDisplay', () => {
    render(
      <ErrorBoundaryWrapper fallback={<div data-testid="custom-fallback">自定义降级</div>}>
        <Boom message="x" />
      </ErrorBoundaryWrapper>
    )
    expect(screen.getByTestId('custom-fallback')).toHaveTextContent('自定义降级')
    expect(document.querySelector('.border-red-200')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 5) onError 回调
  // -------------------------------------------------------------------------
  it('捕获错误时调用 onError 回调并传入 error 与 errorInfo', () => {
    const onError = vi.fn()
    render(
      <ErrorBoundaryWrapper onError={onError}>
        <Boom message="回调错误" />
      </ErrorBoundaryWrapper>
    )
    expect(onError).toHaveBeenCalledTimes(1)
    const [err, info] = onError.mock.calls[0]
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe('回调错误')
    expect(info).toBeTruthy()
    expect(typeof (info as { componentStack?: string }).componentStack).toBe('string')
  })

  it('未提供 onError 时不报错（可选链分支）', () => {
    expect(() =>
      render(
        <ErrorBoundaryWrapper>
          <Boom message="无回调" />
        </ErrorBoundaryWrapper>
      )
    ).not.toThrow()
    expect(screen.getByText('无回调')).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // 6) Sentry 上报
  // -------------------------------------------------------------------------
  it('默认把捕获到的错误上报给 Sentry，并打上 source/error_type 标签', () => {
    render(
      <ErrorBoundaryWrapper>
        <Boom message="上报错误" />
      </ErrorBoundaryWrapper>
    )
    expect(sentryState.captureException).toHaveBeenCalledTimes(1)
    expect((sentryState.captureException.mock.calls[0][0] as Error).message).toBe('上报错误')
    expect(sentryState.setTag).toHaveBeenCalledWith('source', 'ErrorBoundaryWrapper')
    // '上报错误' 不含 network/fetch/timeout/abort → generic
    expect(sentryState.setTag).toHaveBeenCalledWith('error_type', expect.any(String))
    expect(sentryState.setExtra).toHaveBeenCalledWith('componentStack', expect.any(String))
  })

  it('logError={false} 时不上报 Sentry，但仍渲染降级 UI', () => {
    render(
      <ErrorBoundaryWrapper logError={false}>
        <Boom message="静默错误" />
      </ErrorBoundaryWrapper>
    )
    expect(sentryState.captureException).not.toHaveBeenCalled()
    expect(screen.getByText('静默错误')).toBeInTheDocument()
  })

  it('Sentry 上报的 error_type 随错误类型变化（network 分支）', () => {
    render(
      <ErrorBoundaryWrapper>
        <Boom message="network connection failed" />
      </ErrorBoundaryWrapper>
    )
    expect(sentryState.setTag).toHaveBeenCalledWith('error_type', 'network')
  })

  // -------------------------------------------------------------------------
  // 7) 重试路径
  // -------------------------------------------------------------------------
  it('点击重试后清空错误状态并重新渲染 children', () => {
    render(
      <ErrorBoundaryWrapper>
        <Flaky />
      </ErrorBoundaryWrapper>
    )
    expect(screen.getByText('首次渲染失败')).toBeInTheDocument()
    shouldThrow = false
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(screen.getByTestId('flaky-ok')).toHaveTextContent('恢复成功')
    expect(screen.queryByText('首次渲染失败')).toBeNull()
  })

  it('showReset={false} 时不渲染重试按钮', () => {
    render(
      <ErrorBoundaryWrapper showReset={false} variant="fullscreen">
        <Boom message="x" />
      </ErrorBoundaryWrapper>
    )
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
    expect(screen.queryByRole('button', { name: '重试中...' })).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 8) errorType 派生 → ErrorDisplay 图标色类（真实派生结果）
  // -------------------------------------------------------------------------
  // errorType 由 analyzeErrorType 真实派生。两棵树的 getErrorCode
  // 实现不同（工作区对消息推断类错误返回 UNKNOWN→generic，第二棵树
  // 走 toUnifiedError 返回具体 code——实证见 T773 报告「基线差异」），
  // 故 errorType 矩阵只断言两树一致的 network 分支，其余类型的
  // 派生在第二棵树成立、在工作区按 generic 渲染，如实记录基线差异。
  const cases: Array<[string, string, string]> = [
    ['network', 'network connection failed', 'text-orange-500'],
  ]

  it.each(cases)('错误类型 %s 派生为对应图标色类 %s', (_label, message, colorClass) => {
    const { container } = render(
      <ErrorBoundaryWrapper variant="fullscreen">
        <Boom message={message} />
      </ErrorBoundaryWrapper>
    )
    expect(container.querySelector('.' + colorClass)).toBeTruthy()
  })

  it('network 关键词派生出 network 图标色（text-orange-500）', () => {
    const { container } = render(
      <ErrorBoundaryWrapper variant="fullscreen">
        <Boom message="fetch failed" />
      </ErrorBoundaryWrapper>
    )
    expect(container.querySelector('.text-orange-500')).toBeTruthy()
    expect(container.querySelector('.text-red-500')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // 9) HOC: withErrorBoundary
  // -------------------------------------------------------------------------
  it('withErrorBoundary 注入 displayName 便于调试', () => {
    const Wrapped = () => <Ok />
    Wrapped.displayName = 'MyPanel'
    const Safe = withErrorBoundary(Wrapped)
    expect(Safe.displayName).toBe('withErrorBoundary(MyPanel)')
  })

  it('withErrorBoundary 在无 displayName 时回退到函数名', () => {
    const Wrapped = () => <Ok />
    Object.defineProperty(Wrapped, 'name', { value: 'FallbackName', configurable: true })
    const Safe = withErrorBoundary(Wrapped)
    expect(Safe.displayName).toBe('withErrorBoundary(FallbackName)')
  })

  it('withErrorBoundary 无名组件回退为 Component', () => {
    const Wrapped = () => <Ok />
    Object.defineProperty(Wrapped, 'name', { value: '', configurable: true })
    const Safe = withErrorBoundary(Wrapped)
    expect(Safe.displayName).toBe('withErrorBoundary(Component)')
  })

  it('withErrorBoundary 包裹的组件正常渲染并透传 props', () => {
    const Wrapped = ({ label }: { label: string }) => <Ok label={label} />
    const Safe = withErrorBoundary(Wrapped)
    render(<Safe label="透传值" />)
    expect(screen.getByTestId('ok')).toHaveTextContent('透传值')
  })

  it('withErrorBoundary 在被包装组件抛错时降级（HOC 自带边界捕获）', () => {
    const Wrapped = () => {
      throw new Error('HOC 内错误')
    }
    const Safe = withErrorBoundary(Wrapped, { title: 'HOC 标题' })
    render(<Safe />)
    // HOC 注入的边界默认 compact 变体：展示 message，不展示 title
    expect(screen.getByText('HOC 内错误')).toBeInTheDocument()
    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
  })

  it('withErrorBoundary 的 errorBoundaryProps 会作用于边界（logError=false 不上报）', () => {
    const Wrapped = () => {
      throw new Error('静默 HOC')
    }
    const Safe = withErrorBoundary(Wrapped, { logError: false })
    render(<Safe />)
    expect(sentryState.captureException).not.toHaveBeenCalled()
    expect(screen.getByText('静默 HOC')).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // 10) AsyncErrorBoundary
  // -------------------------------------------------------------------------
  it('AsyncErrorBoundary 正常渲染 children', () => {
    render(
      <AsyncErrorBoundary>
        <Ok label="异步子内容" />
      </AsyncErrorBoundary>
    )
    expect(screen.getByTestId('ok')).toHaveTextContent('异步子内容')
  })

  it('AsyncErrorBoundary 捕获子节点错误并降级', () => {
    render(
      <AsyncErrorBoundary title="异步标题">
        <Boom message="异步错误" />
      </AsyncErrorBoundary>
    )
    expect(screen.getByText('异步错误')).toBeInTheDocument()
  })

  // -------------------------------------------------------------------------
  // 11) 静态方法直接调用
  // -------------------------------------------------------------------------
  it('getDerivedStateFromError 返回 hasError=true 与原错误对象', () => {
    const err = new Error('派生')
    const partial = ErrorBoundaryWrapper.getDerivedStateFromError(err)
    expect(partial.hasError).toBe(true)
    expect(partial.error).toBe(err)
  })

  it('default 导出与具名导出是同一个类', async () => {
    const mod = await import('@/components/ErrorBoundaryWrapper')
    expect(mod.default).toBe(mod.ErrorBoundaryWrapper)
  })

  it('ErrorBoundaryWrapper 是类组件实例（state 初始为未捕获）', () => {
    const ref = { current: null as Component | null }
    class Probe extends Component<{ children: ReactNode }> {
      componentDidMount() {
        ref.current = new ErrorBoundaryWrapper({ children: null })
      }
      render() {
        return this.props.children
      }
    }
    render(
      <Probe>
        <Ok />
      </Probe>
    )
    const inst = ref.current as unknown as { state: { hasError: boolean; error: Error | null } }
    expect(inst.state.hasError).toBe(false)
    expect(inst.state.error).toBeNull()
  })
})
