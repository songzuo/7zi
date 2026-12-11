/**
 * T717 — src/components/errors/ErrorBoundaryFactory.tsx & error-boundary-factory.tsx
 *
 * 覆盖：
 * - createPageErrorBoundary 生成的组件把 title 传给 ErrorBoundary
 * - 7 个预定义边界的标题文案
 * - 错误类型分析会覆盖默认标题（网络错误 → 网络连接失败）
 * - reset 回调透传
 * - Sentry 上报（外部边界 mock）
 * - index.ts 的导出面
 *
 * 外部边界 mock：
 * - `@/lib/errors` 的 getErrorCode / isNetworkError（历史兼容层，两个副本仓
 *   实现语义不同，mock 后被测分支在两仓行为一致）。
 * - `@sentry/nextjs`（错误上报服务）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import {
  createPageErrorBoundary,
  HomeError,
  AboutError,
  BlogError,
  BlogSlugError,
  ContactError,
  DashboardError,
  TeamError,
} from '../ErrorBoundaryFactory'
import * as factoryIndex from '../index'

const captureException = vi.fn()
const scopeTags: Record<string, unknown> = {}
const scopeExtras: Record<string, unknown> = {}

vi.mock('@sentry/nextjs', () => ({
  captureException: (...args: unknown[]) => captureException(...args),
  withScope: (cb: (scope: unknown) => void) =>
    cb({
      setTag: (k: string, v: unknown) => {
        scopeTags[k] = v
      },
      setExtra: (k: string, v: unknown) => {
        scopeExtras[k] = v
      },
    }),
}))

vi.mock('@/lib/errors', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/errors')>()
  return {
    ...actual,
    getErrorCode: vi.fn((error: unknown) => {
      const e = error as { __code?: string }
      return e?.__code ?? 'UNKNOWN'
    }),
    isNetworkError: vi.fn((error: unknown) => {
      const e = error as { __network?: boolean }
      return e?.__network === true
    }),
  }
})

function makeError(message: string, digest?: string) {
  return Object.assign(new Error(message), digest ? { digest } : {})
}

function makeTaggedError(tags: { __code?: string; __network?: boolean }) {
  return Object.assign(new Error('boom'), tags)
}

beforeEach(() => {
  captureException.mockClear()
  for (const key of Object.keys(scopeTags)) delete scopeTags[key]
  for (const key of Object.keys(scopeExtras)) delete scopeExtras[key]
})

describe('createPageErrorBoundary', () => {
  it('把自定义标题渲染到界面上', () => {
    const PageError = createPageErrorBoundary('自定义标题')
    render(<PageError error={makeError('普通错误')} reset={() => {}} />)
    expect(screen.getByText('自定义标题')).toBeInTheDocument()
  })

  it('生成的组件调用父级传入的 reset', async () => {
    const reset = vi.fn()
    const PageError = createPageErrorBoundary('标题')
    render(<PageError error={makeError('普通错误')} reset={reset} />)
    fireEvent.click(screen.getByRole('button', { name: /重试/ }))
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
  })

  it('网络类错误会用友好标题覆盖自定义标题', () => {
    const PageError = createPageErrorBoundary('自定义标题')
    render(<PageError error={makeTaggedError({ __network: true })} reset={() => {}} />)
    expect(screen.getByText('网络连接失败')).toBeInTheDocument()
    expect(screen.queryByText('自定义标题')).not.toBeInTheDocument()
  })

  it('网络类错误同时使用友好消息', () => {
    const PageError = createPageErrorBoundary('标题')
    render(<PageError error={makeTaggedError({ __network: true })} reset={() => {}} />)
    expect(screen.getByText('请检查您的网络连接，然后重试')).toBeInTheDocument()
  })
})

describe('预定义错误边界', () => {
  const cases: Array<
    [string, React.ComponentType<{ error: Error & { digest?: string }; reset: () => void }>, string]
  > = [
    ['HomeError', HomeError, '首页加载失败'],
    ['AboutError', AboutError, '关于我们页面加载失败'],
    ['BlogError', BlogError, '博客页面加载失败'],
    ['BlogSlugError', BlogSlugError, '文章加载失败'],
    ['ContactError', ContactError, '联系我们页面加载失败'],
    ['DashboardError', DashboardError, '控制面板加载失败'],
    ['TeamError', TeamError, '团队成员页面加载失败'],
  ]

  it.each(cases)('%s 渲染对应标题', (_name, Component, title) => {
    render(<Component error={makeError('普通错误')} reset={() => {}} />)
    expect(screen.getByText(title)).toBeInTheDocument()
  })

  it('每个预定义边界都是独立的组件类型', () => {
    const all = [
      HomeError,
      AboutError,
      BlogError,
      BlogSlugError,
      ContactError,
      DashboardError,
      TeamError,
    ]
    expect(new Set(all).size).toBe(7)
  })
})

describe('错误上报', () => {
  it('渲染后向 Sentry 上报一次异常', () => {
    const error = makeError('普通错误', 'digest-123')
    render(<HomeError error={error} reset={() => {}} />)
    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException).toHaveBeenCalledWith(error)
  })

  it('上报时带上 error_type / digest 标签', () => {
    const error = makeError('普通错误', 'digest-456')
    render(<HomeError error={error} reset={() => {}} />)
    expect(scopeTags.error_type).toBe('generic')
    expect(scopeExtras.digest).toBe('digest-456')
  })

  it('网络错误上报的 error_type 为 network', () => {
    render(<HomeError error={makeTaggedError({ __network: true })} reset={() => {}} />)
    expect(scopeTags.error_type).toBe('network')
  })

  it('上报 scope 中包含 retry_count 标签', () => {
    render(<HomeError error={makeError('普通错误')} reset={() => {}} />)
    expect(scopeTags.retry_count).toBe(0)
  })
})

describe('errors/index.ts 导出面', () => {
  it('导出错误工具函数', () => {
    expect(typeof factoryIndex.analyzeErrorType).toBe('function')
    expect(typeof factoryIndex.getErrorTitle).toBe('function')
    expect(typeof factoryIndex.getErrorMessage).toBe('function')
  })

  it('导出全部预定义边界', () => {
    expect(typeof factoryIndex.HomeError).toBe('function')
    expect(typeof factoryIndex.TeamError).toBe('function')
    expect(typeof factoryIndex.DashboardError).toBe('function')
  })

  it('导出 UnauthorizedPage 与 ForbiddenPage', () => {
    expect(typeof factoryIndex.UnauthorizedPage).toBe('function')
    expect(typeof factoryIndex.ForbiddenPage).toBe('function')
  })

  it('导出 createPageErrorBoundary', () => {
    expect(typeof factoryIndex.createPageErrorBoundary).toBe('function')
  })
})
