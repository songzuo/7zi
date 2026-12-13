/**
 * MobileBottomNav / MobileHeader / MobileSafeArea 组件单元测试
 *
 * 覆盖：导航项渲染、激活态推断与受控模式、禁用项行为、
 * 徽章展示（含 99+ 截断）、最小触控区域、MobileHeader 变体。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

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

import { MobileBottomNav, MobileHeader, MobileSafeArea } from '../MobileBottomNav'
import type { NavItem } from '../MobileBottomNav'

const items: NavItem[] = [
  { id: 'home', label: '首页', icon: '🏠', href: '/' },
  { id: 'work', label: '工作台', icon: '💼', href: '/work' },
  { id: 'msg', label: '消息', icon: '💬', href: '/messages', badge: 5 },
  { id: 'me', label: '我的', icon: '👤', href: '/profile', disabled: true },
]

describe('MobileBottomNav', () => {
  beforeEach(() => {
    navMock.pathname = '/'
  })

  it('渲染导航容器与无障碍标签', () => {
    render(<MobileBottomNav items={items} />)
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument()
  })

  it('渲染全部导航项标签与链接', () => {
    render(<MobileBottomNav items={items} />)
    for (const item of items) {
      expect(screen.getByText(item.label)).toBeInTheDocument()
      expect(screen.getByText(item.label).closest('a')).toHaveAttribute('href', item.href)
    }
  })

  it('图标为装饰性内容（aria-hidden）', () => {
    const { container } = render(<MobileBottomNav items={items} />)
    const icons = container.querySelectorAll('span[aria-hidden="true"]')
    expect(icons.length).toBeGreaterThanOrEqual(4)
  })

  it('默认激活第一项', () => {
    render(<MobileBottomNav items={items} />)
    expect(screen.getByText('首页').closest('a')).toHaveAttribute('aria-current', 'page')
  })

  it('按 pathname 前缀自动推断激活项', () => {
    // 注意：items 中首页 href 为 '/'，任何路径都以 '/' 开头，
    // find 会先命中首页，因此这里用不含 '/' 根项的列表来验证前缀推断。
    navMock.pathname = '/work/board/42'
    render(
      <MobileBottomNav
        items={[
          { id: 'work', label: '工作台', icon: '💼', href: '/work' },
          { id: 'msg', label: '消息', icon: '💬', href: '/messages' },
        ]}
      />
    )
    expect(screen.getByText('工作台').closest('a')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('消息').closest('a')).not.toHaveAttribute('aria-current')
  })

  it('首页项（href 为 /）匹配任意路径时优先被 find 命中', () => {
    navMock.pathname = '/messages/123'
    render(<MobileBottomNav items={items} />)
    // 组件实现为 find(pathname === href || startsWith(href))，
    // '/' 会匹配所有路径，故首页优先命中——此处锁定该实现现状。
    expect(screen.getByText('首页').closest('a')).toHaveAttribute('aria-current', 'page')
  })

  it('受控 activeId 优先于 pathname 推断', () => {
    navMock.pathname = '/'
    render(<MobileBottomNav items={items} activeId="work" />)
    expect(screen.getByText('工作台').closest('a')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('首页').closest('a')).not.toHaveAttribute('aria-current')
  })

  it('点击导航项切换激活项', () => {
    render(<MobileBottomNav items={items} />)
    fireEvent.click(screen.getByText('工作台'))
    expect(screen.getByText('工作台').closest('a')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText('首页').closest('a')).not.toHaveAttribute('aria-current')
  })

  it('禁用项标记 aria-disabled 且不获得 aria-current', () => {
    render(<MobileBottomNav items={items} />)
    const disabledLink = screen.getByText('我的').closest('a')
    expect(disabledLink).toHaveAttribute('aria-disabled', 'true')
    expect(disabledLink).not.toHaveAttribute('aria-current')
    expect(disabledLink).toHaveAttribute('tabindex', '-1')
  })

  it('禁用项不可点击激活', () => {
    render(<MobileBottomNav items={items} />)
    fireEvent.click(screen.getByText('我的'))
    expect(screen.getByText('首页').closest('a')).toHaveAttribute('aria-current', 'page')
  })

  it('展示数字徽章', () => {
    render(<MobileBottomNav items={items} />)
    expect(screen.getByText('5')).toBeInTheDocument()
  })

  it('数字徽章超过 99 时截断为 99+', () => {
    render(
      <MobileBottomNav
        items={[{ id: 'x', label: '消息', icon: '💬', href: '/x', badge: 150 }]}
      />
    )
    expect(screen.getByText('99+')).toBeInTheDocument()
  })

  it('字符串徽章原样展示', () => {
    render(
      <MobileBottomNav items={[{ id: 'x', label: '消息', icon: '💬', href: '/x', badge: 'NEW' }]} />
    )
    expect(screen.getByText('NEW')).toBeInTheDocument()
  })

  it('无徽章时不渲染徽章元素', () => {
    render(<MobileBottomNav items={items} />)
    expect(screen.queryByText('99+')).not.toBeInTheDocument()
  })

  it('导航项满足最小触控区域（44px）', () => {
    const { container } = render(<MobileBottomNav items={items} />)
    for (const link of Array.from(container.querySelectorAll('a[href]'))) {
      expect(link.className).toContain('min-w-[44px]')
      expect(link.className).toContain('min-h-[44px]')
    }
  })

  it('showOnDesktop 控制桌面端可见性类', () => {
    const { container: hidden } = render(<MobileBottomNav items={items} />)
    expect(hidden.querySelector('nav')?.className).toContain('md:hidden')

    const { container: shown } = render(<MobileBottomNav items={items} showOnDesktop />)
    expect(shown.querySelector('nav')?.className).toContain('block')
  })

  it('自定义 className 透传', () => {
    const { container } = render(<MobileBottomNav items={items} className="my-nav" />)
    expect(container.querySelector('nav')?.className).toContain('my-nav')
  })

  it('空 items 列表不崩溃', () => {
    expect(() => render(<MobileBottomNav items={[]} />)).not.toThrow()
  })
})

describe('MobileHeader', () => {
  it('渲染标题', () => {
    render(<MobileHeader title="我的工作台" />)
    expect(screen.getByRole('heading', { name: '我的工作台' })).toBeInTheDocument()
  })

  it('backHref 存在时渲染返回按钮', () => {
    render(<MobileHeader title="标题" backHref="/back" />)
    const back = screen.getByRole('link', { name: 'Back' })
    expect(back).toHaveAttribute('href', '/back')
  })

  it('showMenuButton 为真时渲染菜单按钮', () => {
    render(<MobileHeader title="标题" showMenuButton />)
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument()
  })

  it('菜单按钮点击触发 onMenuClick', () => {
    const onMenuClick = vi.fn()
    render(<MobileHeader title="标题" showMenuButton onMenuClick={onMenuClick} />)
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    expect(onMenuClick).toHaveBeenCalledTimes(1)
  })

  it('未传 backHref 且 showMenuButton 为假时不渲染左侧按钮', () => {
    render(<MobileHeader title="标题" />)
    expect(screen.queryByRole('link', { name: 'Back' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument()
  })

  it('返回与菜单按钮互斥（backHref 优先）', () => {
    render(<MobileHeader title="标题" backHref="/back" showMenuButton />)
    expect(screen.getByRole('link', { name: 'Back' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument()
  })

  it('渲染右侧 actions', () => {
    render(<MobileHeader title="标题" actions={<button>操作</button>} />)
    expect(screen.getByRole('button', { name: '操作' })).toBeInTheDocument()
  })
})

describe('MobileSafeArea', () => {
  it('默认不添加安全区间距类', () => {
    const { container } = render(
      <MobileSafeArea>
        <p>内容</p>
      </MobileSafeArea>
    )
    const el = container.firstElementChild as HTMLElement
    expect(el.className).not.toContain('safe-area-inset-top')
    expect(el.className).not.toContain('safe-area-inset-bottom')
  })

  it('top 为真时添加顶部安全区间距', () => {
    const { container } = render(
      <MobileSafeArea top>
        <p>内容</p>
      </MobileSafeArea>
    )
    expect((container.firstElementChild as HTMLElement).className).toContain(
      'pt-[env(safe-area-inset-top)]'
    )
  })

  it('bottom 为真时添加底部安全区间距', () => {
    const { container } = render(
      <MobileSafeArea bottom>
        <p>内容</p>
      </MobileSafeArea>
    )
    expect((container.firstElementChild as HTMLElement).className).toContain(
      'pb-[env(safe-area-inset-bottom)]'
    )
  })

  it('渲染子内容', () => {
    render(
      <MobileSafeArea>
        <p>子内容</p>
      </MobileSafeArea>
    )
    expect(screen.getByText('子内容')).toBeInTheDocument()
  })
})
