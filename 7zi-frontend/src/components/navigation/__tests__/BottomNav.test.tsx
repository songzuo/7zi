/**
 * BottomNav 组件单元测试
 *
 * 覆盖：导航项渲染、激活态判定（根路径特殊规则 / 前缀匹配）、
 * 无障碍属性（aria-current / aria-label）、安全区内边距。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const navMock = vi.hoisted(() => ({ pathname: '/' }))

vi.mock('next/navigation', () => ({
  usePathname: () => navMock.pathname,
}))

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode
    href: string
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { BottomNav } from '../BottomNav'

const navLabels = ['首页', '发现', '反馈', '我的']

describe('BottomNav', () => {
  beforeEach(() => {
    navMock.pathname = '/'
  })

  it('渲染底部导航容器与无障碍标签', () => {
    render(<BottomNav />)
    const nav = screen.getByRole('navigation', { name: '底部导航' })
    expect(nav).toBeInTheDocument()
  })

  it('渲染全部 4 个导航项及链接目标', () => {
    render(<BottomNav />)
    for (const label of navLabels) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.getByText('首页').closest('a')).toHaveAttribute('href', '/')
    expect(screen.getByText('发现').closest('a')).toHaveAttribute('href', '/discover')
    expect(screen.getByText('反馈').closest('a')).toHaveAttribute('href', '/feedback')
    expect(screen.getByText('我的').closest('a')).toHaveAttribute('href', '/profile')
  })

  it('根路径仅在 pathname 恰为 / 时激活（不做前缀匹配）', () => {
    navMock.pathname = '/'
    render(<BottomNav />)
    expect(screen.getByText('首页').closest('a')).toHaveAttribute('aria-current', 'page')
  })

  it('根路径在 /discover 下不激活', () => {
    navMock.pathname = '/discover'
    render(<BottomNav />)
    expect(screen.getByText('首页').closest('a')).not.toHaveAttribute('aria-current')
  })

  it('非根路径按前缀匹配激活', () => {
    navMock.pathname = '/profile/settings'
    render(<BottomNav />)
    expect(screen.getByText('我的').closest('a')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('发现').closest('a')).not.toHaveAttribute('aria-current')
  })

  it('当前页面之外的项不带 aria-current', () => {
    navMock.pathname = '/feedback'
    render(<BottomNav />)
    const current = screen
      .getAllByRole('link')
      .filter(l => l.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveAttribute('href', '/feedback')
  })

  it('自定义 className 透传到导航容器', () => {
    render(<BottomNav className="custom-nav-class" />)
    expect(screen.getByRole('navigation', { name: '底部导航' }).className).toContain(
      'custom-nav-class'
    )
  })

  it('渲染底部占位元素以避免内容被遮挡', () => {
    const { container } = render(<BottomNav />)
    const placeholder = container.querySelector('div.h-16')
    expect(placeholder).not.toBeNull()
    expect(placeholder).toHaveAttribute('aria-hidden', 'true')
  })

  it('导航项具备最小触控目标尺寸（≥44px，无障碍要求）', () => {
    const { container } = render(<BottomNav />)
    const targets = container.querySelectorAll('a[href]')
    expect(targets.length).toBe(4)
    for (const target of Array.from(targets)) {
      expect(target.className).toContain('min-w-[48px]')
      expect(target.className).toContain('min-h-[48px]')
    }
  })

  it('图标为装饰性内容（aria-hidden），避免读屏重复朗读', () => {
    const { container } = render(<BottomNav />)
    const icons = container.querySelectorAll('svg[aria-hidden="true"]')
    expect(icons.length).toBeGreaterThanOrEqual(4)
  })
})
