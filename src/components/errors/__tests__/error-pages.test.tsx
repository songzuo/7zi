/**
 * T717 — src/components/errors/UnauthorizedPage.tsx & ForbiddenPage.tsx
 *
 * 覆盖：
 * - 401/403 数字、标题、描述、解决方案渲染
 * - 登录 / 返回首页 / 联系支持 等链接与 href
 * - mailto 支持邮箱
 * - ForbiddenPage 的「可能的原因」清单
 *
 * 外部边界 mock：
 * - `next-intl` 的 useTranslations：按仓库真实 zh 消息表解析（全局 setup.ts
 *   里把 next-intl mock 成了 `namespace:key` 形式，这里覆盖为真实查表）。
 * - `next/link`：渲染为普通 <a>，可断言 href。
 */

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import zhMessages from '@/i18n/messages/zh.json'
import UnauthorizedPage from '../UnauthorizedPage'
import ForbiddenPage from '../ForbiddenPage'

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
  }: {
    children: React.ReactNode
    href: string
    className?: string
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}))

/** 从嵌套消息表里按 'errors.unauthorized.title' 取值 */
function resolveMessage(path: string): string {
  const parts = path.split('.')
  let cursor: unknown = zhMessages
  for (const part of parts) {
    if (cursor && typeof cursor === 'object' && part in (cursor as Record<string, unknown>)) {
      cursor = (cursor as Record<string, unknown>)[part]
    } else {
      return path
    }
  }
  return typeof cursor === 'string' ? cursor : path
}

vi.mock('next-intl', () => ({
  useTranslations:
    (namespace?: string) =>
    (key: string): string =>
      resolveMessage(namespace ? `${namespace}.${key}` : key),
  useLocale: () => 'zh',
  NextIntlClientProvider: ({ children }: { children: React.ReactNode }) => children,
}))

describe('UnauthorizedPage', () => {
  it('渲染 401 状态码', () => {
    const { container } = render(<UnauthorizedPage />)
    const codes = Array.from(container.querySelectorAll('h1')).map(el => el.textContent)
    expect(codes).toContain('401')
  })

  it('渲染错误标题「需要登录」', () => {
    render(<UnauthorizedPage />)
    expect(screen.getByRole('heading', { name: '需要登录' })).toBeInTheDocument()
  })

  it('渲染描述与解决方案文案（同一段落内以 <br> 分隔）', () => {
    render(<UnauthorizedPage />)
    const paragraph = screen.getByText(/您需要登录才能访问此页面。/, { exact: false })
    expect(paragraph.textContent).toContain('您需要登录才能访问此页面。')
    expect(paragraph.textContent).toContain('请登录后继续访问，如果您认为这是一个错误，请联系我们。')
  })

  it('提供跳转到登录页的链接', () => {
    render(<UnauthorizedPage />)
    const loginLink = screen.getByRole('link', { name: /登录/ })
    expect(loginLink).toHaveAttribute('href', '/auth/signin')
  })

  it('提供返回首页的链接', () => {
    render(<UnauthorizedPage />)
    const homeLink = screen.getByRole('link', { name: /返回首页/ })
    expect(homeLink).toHaveAttribute('href', '/')
  })

  it('提供支持邮箱 mailto 链接', () => {
    render(<UnauthorizedPage />)
    const mail = screen.getByRole('link', { name: 'support@7zi.studio' })
    expect(mail).toHaveAttribute('href', 'mailto:support@7zi.studio')
  })
})

describe('ForbiddenPage', () => {
  it('渲染 403 状态码', () => {
    const { container } = render(<ForbiddenPage />)
    const codes = Array.from(container.querySelectorAll('h1')).map(el => el.textContent)
    expect(codes).toContain('403')
  })

  it('渲染错误标题「访问被拒绝」', () => {
    render(<ForbiddenPage />)
    expect(screen.getByRole('heading', { name: '访问被拒绝' })).toBeInTheDocument()
  })

  it('渲染描述与解决方案文案（同一段落内以 <br> 分隔）', () => {
    render(<ForbiddenPage />)
    const paragraph = screen.getByText(/您没有权限访问此页面。/, { exact: false })
    expect(paragraph.textContent).toContain('您没有权限访问此页面。')
    expect(paragraph.textContent).toContain('如果您认为这是一个错误，请联系我们的支持团队。')
  })

  it('提供返回首页的链接', () => {
    render(<ForbiddenPage />)
    const homeLink = screen.getByRole('link', { name: /返回首页/ })
    expect(homeLink).toHaveAttribute('href', '/')
  })

  it('提供联系支持的 mailto 链接', () => {
    render(<ForbiddenPage />)
    const mail = screen.getByRole('link', { name: /联系我们/ })
    expect(mail).toHaveAttribute('href', 'mailto:support@7zi.studio')
  })

  it('渲染「可能的原因」清单及三条说明', () => {
    render(<ForbiddenPage />)
    expect(screen.getByText('可能的原因：')).toBeInTheDocument()
    expect(screen.getByText('您的账户权限不足，无法访问此页面')).toBeInTheDocument()
    expect(screen.getByText('此页面仅限团队成员或管理员访问')).toBeInTheDocument()
    expect(screen.getByText('您可能需要先登录或升级账户')).toBeInTheDocument()
  })
})
