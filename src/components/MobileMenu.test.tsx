import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import React from 'react'
import { MobileMenu } from './MobileMenu'

let mockPathname = '/'

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}))

vi.mock('next/link', () => ({
  default: ({ children, href, className, onClick, style, tabIndex }: any) => (
    <a href={href} className={className} onClick={onClick} style={style} tabIndex={tabIndex}>
      {children}
    </a>
  ),
}))

const NAV = [
  { href: '/', label: '首页' },
  { href: '/about', label: '关于我们' },
  { href: '/team', label: '团队成员' },
  { href: '/blog', label: '博客' },
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/contact', label: '联系我们' },
]

function toggleBtn() {
  return screen.getByRole('button')
}
function openMenu() {
  fireEvent.click(toggleBtn())
}
function dialogEl() {
  return document.getElementById('mobile-menu')!
}

describe('MobileMenu', () => {
  beforeEach(() => {
    mockPathname = '/'
    document.body.style.cssText = ''
    window.scrollTo = vi.fn() as any
    Object.defineProperty(window, 'scrollY', { value: 120, configurable: true, writable: true })
  })
  afterEach(() => {
    document.body.style.cssText = ''
    vi.restoreAllMocks()
  })

  it('initial closed state: aria-expanded false, label 打开菜单, dialog invisible, links tabIndex -1', () => {
    render(<MobileMenu />)
    const btn = toggleBtn()
    expect(btn).toHaveAttribute('aria-label', '打开菜单')
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    expect(btn).toHaveAttribute('aria-controls', 'mobile-menu')
    expect(dialogEl().className).toContain('invisible')
    expect(dialogEl().className).toContain('opacity-0')
    const firstLink = screen.getByRole('link', { name: /首页/ })
    expect((firstLink as HTMLElement).tabIndex).toBe(-1)
    // background not locked
    expect(document.body.style.position).toBe('')
  })

  it('opens on button click: aria flips, dialog visible, panel slides in, body scroll-locked at -120px', () => {
    render(<MobileMenu />)
    openMenu()
    const btn = toggleBtn()
    expect(btn).toHaveAttribute('aria-label', '关闭菜单')
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    expect(dialogEl().className).toContain('visible')
    expect(dialogEl().className).not.toContain('invisible')
    // panel translate-x-full -> translate-x-0
    const panel = dialogEl().querySelector('.translate-x-0')
    expect(panel).not.toBeNull()
    expect(document.body.style.position).toBe('fixed')
    expect(document.body.style.top).toBe('-120px')
    expect(document.body.style.width).toBe('100%')
    expect((screen.getByRole('link', { name: /首页/ }) as HTMLElement).tabIndex).toBe(0)
  })

  it('second button click closes and restores body styles (scrollTo restoration is broken by cleanup order)', () => {
    render(<MobileMenu />)
    openMenu()
    expect(document.body.style.top).toBe('-120px')
    fireEvent.click(toggleBtn())
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
    expect(document.body.style.position).toBe('')
    expect(document.body.style.top).toBe('')
    expect(document.body.style.width).toBe('')
    // KNOWN DEFECT (asserted as-is): the previous effect's cleanup runs before
    // the else-branch reads document.body.style.top, clearing it to '', so
    // window.scrollTo(0, 120) is never called and scroll position is lost.
    expect(window.scrollTo).not.toHaveBeenCalledWith(0, 120)
  })

  it('backdrop (aria-hidden overlay) click closes menu', () => {
    render(<MobileMenu />)
    openMenu()
    const backdrop = dialogEl().firstElementChild as HTMLElement
    expect(backdrop.getAttribute('aria-hidden')).toBe('true')
    fireEvent.click(backdrop)
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
  })

  it('Escape closes when open; other keys and Escape-when-closed are no-ops', () => {
    render(<MobileMenu />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
    openMenu()
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
  })

  it('route change closes an open menu (pathname effect)', () => {
    const { rerender } = render(<MobileMenu />)
    openMenu()
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'true')
    mockPathname = '/blog'
    rerender(<MobileMenu />)
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
    expect(dialogEl().className).toContain('invisible')
  })

  it('renders all 6 NAV_ITEMS with correct hrefs, icons and menu roles', () => {
    render(<MobileMenu />)
    for (const item of NAV) {
      const link = screen.getByRole('link', { name: new RegExp(item.label) })
      expect(link.getAttribute('href')).toBe(item.href)
    }
    const list = screen.getByRole('menu')
    expect(list.querySelectorAll('[role="menuitem"]')).toHaveLength(6)
    expect(screen.getByText('🏠')).toBeInTheDocument()
    expect(screen.getByText('📧')).toBeInTheDocument()
  })

  it('active state: pathname=/blog marks only blog link cyan + current-page dot', () => {
    mockPathname = '/blog'
    render(<MobileMenu />)
    const blog = screen.getByRole('link', { name: /博客/ })
    expect(blog.className).toContain('bg-cyan-50')
    expect(blog.className).toContain('text-cyan-600')
    expect(screen.getByLabelText('当前页面')).toBeInTheDocument()
    const about = screen.getByRole('link', { name: /关于我们/ })
    expect(about.className).not.toContain('bg-cyan-50')
    expect(about.className).toContain('text-zinc-600')
    // stagger delay when closed is 0ms
    expect((blog as HTMLElement).style.animationDelay).toBe('0ms')
  })

  it('open stagger: link animationDelay = index*30ms', () => {
    render(<MobileMenu />)
    openMenu()
    expect((screen.getByRole('link', { name: /首页/ }) as HTMLElement).style.animationDelay).toBe('0ms')
    expect((screen.getByRole('link', { name: /博客/ }) as HTMLElement).style.animationDelay).toBe('90ms')
    expect((screen.getByRole('link', { name: /联系我们/ }) as HTMLElement).style.animationDelay).toBe('150ms')
  })

  it('clicking a nav link closes menu', () => {
    render(<MobileMenu />)
    openMenu()
    fireEvent.click(screen.getByRole('link', { name: /团队成员/ }))
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
  })

  it('a11y structure: dialog role/aria-modal/aria-label, brand link and external footer link', () => {
    render(<MobileMenu />)
    const dlg = screen.getByRole('dialog')
    expect(dlg).toHaveAttribute('id', 'mobile-menu')
    expect(dlg).toHaveAttribute('aria-modal', 'true')
    expect(dlg).toHaveAttribute('aria-label', '导航菜单')
    const brand = screen.getByRole('link', { name: /7ziStudio/ })
    expect(brand.getAttribute('href')).toBe('/')
    const ext = screen.getByRole('link', { name: /7zi 环球通/ })
    expect(ext.getAttribute('href')).toBe('https://visa.7zi.com')
    expect(ext.getAttribute('target')).toBe('_blank')
    expect(ext.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('brand / external link clicks also close menu', () => {
    render(<MobileMenu />)
    openMenu()
    fireEvent.click(screen.getByRole('link', { name: /7ziStudio/ }))
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
    openMenu()
    fireEvent.click(screen.getByRole('link', { name: /7zi 环球通/ }))
    expect(toggleBtn()).toHaveAttribute('aria-expanded', 'false')
  })
})
