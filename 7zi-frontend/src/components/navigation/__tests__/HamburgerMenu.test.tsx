/**
 * HamburgerMenu 组件单元测试
 *
 * 覆盖：开关状态渲染、点击/键盘交互（Enter / Space / Escape）、
 * 无障碍属性、动画状态切换与定时器清理。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { HamburgerMenu } from '../HamburgerMenu'

describe('HamburgerMenu', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
  })

  it('关闭状态显示 aria-label 且 aria-expanded=false', () => {
    render(<HamburgerMenu isOpen={false} onToggle={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button).toHaveAttribute('aria-label', '菜单')
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('打开状态显示「关闭菜单」且 aria-expanded=true', () => {
    render(<HamburgerMenu isOpen onToggle={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button).toHaveAttribute('aria-label', '关闭菜单')
    expect(button).toHaveAttribute('aria-expanded', 'true')
  })

  it('支持自定义 ariaLabel', () => {
    render(<HamburgerMenu isOpen={false} onToggle={vi.fn()} ariaLabel="打开导航" />)
    expect(screen.getByRole('button')).toHaveAttribute('aria-label', '打开导航')
  })

  it('aria-controls 指向移动端菜单容器', () => {
    render(<HamburgerMenu isOpen={false} onToggle={vi.fn()} />)
    expect(screen.getByRole('button')).toHaveAttribute('aria-controls', 'mobile-menu')
  })

  it('点击按钮触发 onToggle', () => {
    const onToggle = vi.fn()
    render(<HamburgerMenu isOpen={false} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('button'))
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('Enter 键触发 onToggle', () => {
    const onToggle = vi.fn()
    render(<HamburgerMenu isOpen={false} onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('空格键触发 onToggle', () => {
    const onToggle = vi.fn()
    render(<HamburgerMenu isOpen={false} onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ' })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('Escape 键在菜单打开时触发 onToggle', () => {
    const onToggle = vi.fn()
    render(<HamburgerMenu isOpen onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Escape' })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('Escape 键在菜单关闭时不触发 onToggle', () => {
    const onToggle = vi.fn()
    render(<HamburgerMenu isOpen={false} onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'Escape' })
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('其他按键不触发 onToggle', () => {
    const onToggle = vi.fn()
    render(<HamburgerMenu isOpen onToggle={onToggle} />)
    fireEvent.keyDown(screen.getByRole('button'), { key: 'a' })
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('动画状态在 300ms 后复位', () => {
    const { container } = render(<HamburgerMenu isOpen onToggle={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button.className).toContain('scale-95')

    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(button.className).toContain('scale-100')
    expect(container).toBeTruthy()
  })

  it('图标为装饰性内容', () => {
    const { container } = render(<HamburgerMenu isOpen={false} onToggle={vi.fn()} />)
    expect(container.querySelectorAll('svg[aria-hidden="true"]').length).toBeGreaterThan(0)
  })

  it('按钮具备最小触控尺寸', () => {
    render(<HamburgerMenu isOpen={false} onToggle={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button.style.minHeight).toBe('48px')
    expect(button.style.minWidth).toBe('48px')
  })
})
