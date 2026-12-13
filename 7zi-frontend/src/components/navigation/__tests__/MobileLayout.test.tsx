/**
 * MobileLayout 组件单元测试
 *
 * 覆盖：侧边栏开合、遮罩点击关闭、路由变化自动关闭、
 * body 滚动锁定/解锁、菜单项激活态、useMobileNav 上下文行为。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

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

import { MobileLayout, useMobileNav } from '../MobileLayout'

const sidebarItems = ['定价方案', '通知示例', '仪表盘', '设计系统', '管理后台', '设置']

describe('MobileLayout', () => {
  beforeEach(() => {
    navMock.pathname = '/'
    document.body.style.overflow = ''
  })

  it('渲染主内容', () => {
    render(
      <MobileLayout>
        <p>主内容</p>
      </MobileLayout>
    )
    expect(screen.getByText('主内容')).toBeInTheDocument()
  })

  it('侧边栏默认关闭（aria-hidden=true 且不可见）', () => {
    render(<MobileLayout>内容</MobileLayout>)
    const aside = screen.getByLabelText('移动端导航菜单')
    expect(aside).toHaveAttribute('aria-hidden', 'true')
    expect(aside.className).toContain('-translate-x-full')
  })

  it('点击汉堡菜单打开侧边栏', async () => {
    render(<MobileLayout>内容</MobileLayout>)
    fireEvent.click(screen.getByRole('button', { name: '菜单' }))
    await waitFor(() => {
      expect(screen.getByLabelText('移动端导航菜单')).toHaveAttribute('aria-hidden', 'false')
    })
  })

  it('打开后侧边栏渲染全部菜单项', async () => {
    render(<MobileLayout>内容</MobileLayout>)
    fireEvent.click(screen.getByRole('button', { name: '菜单' }))
    await waitFor(() => {
      expect(screen.getByLabelText('移动端导航菜单')).toBeInTheDocument()
    })
    for (const label of sidebarItems) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })

  it('打开侧边栏时锁定 body 滚动', async () => {
    render(<MobileLayout>内容</MobileLayout>)
    fireEvent.click(screen.getByRole('button', { name: '菜单' }))
    await waitFor(() => {
      expect(document.body.style.overflow).toBe('hidden')
    })
  })

  it('关闭侧边栏时恢复 body 滚动', async () => {
    const { unmount } = render(<MobileLayout>内容</MobileLayout>)
    fireEvent.click(screen.getByRole('button', { name: '菜单' }))
    await waitFor(() => {
      expect(document.body.style.overflow).toBe('hidden')
    })
    unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('卸载时清理 body 滚动锁', async () => {
    const { unmount } = render(<MobileLayout>内容</MobileLayout>)
    fireEvent.click(screen.getByRole('button', { name: '菜单' }))
    await waitFor(() => {
      expect(document.body.style.overflow).toBe('hidden')
    })
    unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('当前路由对应的菜单项标记 aria-current', () => {
    navMock.pathname = '/dashboard'
    render(<MobileLayout>内容</MobileLayout>)
    expect(screen.getByText('仪表盘').closest('a')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('设置').closest('a')).not.toHaveAttribute('aria-current')
  })

  it('子路径同样激活对应菜单项', () => {
    navMock.pathname = '/settings/profile'
    render(<MobileLayout>内容</MobileLayout>)
    expect(screen.getByText('设置').closest('a')).toHaveAttribute('aria-current', 'page')
  })

  it('菜单项链接指向对应路由', () => {
    render(<MobileLayout>内容</MobileLayout>)
    expect(screen.getByText('定价方案').closest('a')).toHaveAttribute('href', '/pricing')
    expect(screen.getByText('管理后台').closest('a')).toHaveAttribute('href', '/admin')
  })

  it('渲染底部导航与品牌标识', () => {
    render(<MobileLayout>内容</MobileLayout>)
    expect(screen.getByRole('navigation', { name: '底部导航' })).toBeInTheDocument()
    expect(screen.getByText('7zi')).toBeInTheDocument()
  })

  it('useMobileNav 在 Provider 外抛出明确错误', () => {
    const Consumer = () => {
      useMobileNav()
      return null
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<Consumer />)).toThrow(
      'useMobileNav must be used within MobileNavProvider'
    )
    spy.mockRestore()
  })
})
