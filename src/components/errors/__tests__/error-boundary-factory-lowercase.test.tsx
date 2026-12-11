/**
 * T717 — src/components/errors/error-boundary-factory.tsx（小写副本）与 errors-index.ts
 *
 * 覆盖：
 * - 小写副本导出的 createPageErrorBoundary 与 7 个预定义边界的行为
 * - errors-index.ts 的导出面（不含工厂，只含工具函数与两个错误页）
 *
 * 外部边界 mock：`@sentry/nextjs` 与 `@/lib/errors`（同 factory 测试，保持两仓一致）。
 */

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  createPageErrorBoundary,
  HomeError,
  AboutError,
  BlogError,
  BlogSlugError,
  ContactError,
  DashboardError,
  TeamError,
  UnauthorizedPage,
  ForbiddenPage,
} from '../error-boundary-factory'
import * as errorsIndex from '../errors-index'

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  withScope: (cb: (scope: unknown) => void) =>
    cb({ setTag: vi.fn(), setExtra: vi.fn() }),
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

const plainError = () => new Error('普通错误')

describe('error-boundary-factory（小写副本）', () => {
  it('createPageErrorBoundary 渲染传入的标题', () => {
    const PageError = createPageErrorBoundary('小写副本标题')
    render(<PageError error={plainError()} reset={() => {}} />)
    expect(screen.getByText('小写副本标题')).toBeInTheDocument()
  })

  it('网络错误覆盖自定义标题', () => {
    const PageError = createPageErrorBoundary('小写副本标题')
    const err = Object.assign(new Error('x'), { __network: true })
    render(<PageError error={err} reset={() => {}} />)
    expect(screen.getByText('网络连接失败')).toBeInTheDocument()
  })

  it.each([
    ['HomeError', HomeError, '首页加载失败'],
    ['AboutError', AboutError, '关于我们页面加载失败'],
    ['BlogError', BlogError, '博客页面加载失败'],
    ['BlogSlugError', BlogSlugError, '文章加载失败'],
    ['ContactError', ContactError, '联系我们页面加载失败'],
    ['DashboardError', DashboardError, '控制面板加载失败'],
    ['TeamError', TeamError, '团队成员页面加载失败'],
  ])('%s 渲染对应标题', (_n, Component, title) => {
    render(<Component error={plainError()} reset={() => {}} />)
    expect(screen.getByText(title)).toBeInTheDocument()
  })

  it('小写副本同样重新导出 UnauthorizedPage / ForbiddenPage', () => {
    expect(typeof UnauthorizedPage).toBe('function')
    expect(typeof ForbiddenPage).toBe('function')
  })
})

describe('errors-index.ts 导出面', () => {
  it('导出三个错误工具函数', () => {
    expect(typeof errorsIndex.analyzeErrorType).toBe('function')
    expect(typeof errorsIndex.getErrorTitle).toBe('function')
    expect(typeof errorsIndex.getErrorMessage).toBe('function')
  })

  it('导出 UnauthorizedPage 与 ForbiddenPage', () => {
    expect(typeof errorsIndex.UnauthorizedPage).toBe('function')
    expect(typeof errorsIndex.ForbiddenPage).toBe('function')
  })

  it('工具函数行为与直接引用一致（generic 回落默认标题）', () => {
    expect(errorsIndex.getErrorTitle('generic', '默认')).toBe('默认')
    expect(errorsIndex.getErrorMessage('generic', '默认')).toBe('默认')
  })

  it('analyzeErrorType 对受控 code 返回对应类型', () => {
    const err = Object.assign(new Error('x'), { __code: 'NOT_FOUND' })
    expect(errorsIndex.analyzeErrorType(err)).toBe('not-found')
  })
})
