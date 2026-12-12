/**
 * R188-D: MobileBottomNav / MobileHeader 可访问性与触控直测
 * 缺陷：禁用导航项原先 href='#' 仍可聚焦、点击会切换 activeId 并以 aria-current 冒充当前页；
 *       MobileHeader 返回/菜单按钮仅 36px < WCAG 2.5.8 的 44px；装饰图标未 aria-hidden。
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MobileBottomNav, MobileHeader } from '@/components/mobile/MobileBottomNav'

vi.mock('next/navigation', () => ({ usePathname: () => '/home' }))

const items = [
  { id: 'home', label: 'Home', icon: '🏠', href: '/home' },
  { id: 'off', label: 'Soon', icon: '🔒', href: '/soon', disabled: true },
]

describe('移动端底部导航可访问性', () => {
  it('禁用项不可聚焦、点击不成为当前页、无 aria-current', () => {
    render(<MobileBottomNav items={items} />)
    const off = screen.getByText('Soon').closest('a')!
    expect(off).toHaveAttribute('aria-disabled', 'true')
    expect(off.tabIndex).toBe(-1)
    fireEvent.click(off)
    expect(off).not.toHaveAttribute('aria-current')
    const home = screen.getByText('Home').closest('a')!
    expect(home).toHaveAttribute('aria-current', 'page')
  })

  it('装饰图标对读屏隐藏，仅标签文本可读', () => {
    render(<MobileBottomNav items={items} />)
    expect(screen.getByText('🏠')).toHaveAttribute('aria-hidden', 'true')
  })

  it('MobileHeader 返回/菜单按钮触控目标 >= 44px 且图标 aria-hidden', () => {
    render(<MobileHeader title="T" backHref="/x" />)
    const back = screen.getByLabelText('Back')
    expect(back.className).toMatch(/min-w-\[44px\]/)
    expect(back.className).toMatch(/min-h-\[44px\]/)
    expect(back.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })
})
