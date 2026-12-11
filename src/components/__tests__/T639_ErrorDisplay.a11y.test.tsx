/**
 * T639: ErrorDisplay 组件层可访问性回归
 * - 错误根节点 role="alert"（三种 variant）
 * - 「显示/隐藏错误详情」按钮 aria-expanded 切换 + aria-controls 指向详情区 id
 */

import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ErrorDisplay } from '../ErrorDisplay'

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    back: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
}))

describe('T639 · ErrorDisplay 组件层 alert 与展开按钮', () => {
  it('默认变体根节点有 role="alert" 且恰好一个', () => {
    const { container } = render(<ErrorDisplay title="出错了" />)
    const alerts = container.querySelectorAll('[role="alert"]')
    expect(alerts).toHaveLength(1)
    expect(screen.getByText('出错了')).toBeInTheDocument()
  })

  it('compact 变体根节点有 role="alert"', () => {
    const { container } = render(<ErrorDisplay variant="compact" message="网络异常" />)
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1)
  })

  it('fullscreen 变体根节点有 role="alert"', () => {
    const { container } = render(<ErrorDisplay variant="fullscreen" title="全屏错误" />)
    expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1)
  })

  it('详情按钮 aria-expanded 随展开切换，aria-controls 指向详情区 id', () => {
    const { container } = render(<ErrorDisplay errorDigest="digest-abc-123" />)
    const toggle = screen.getByRole('button', { name: /错误详情/ })

    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    const controlsId = toggle.getAttribute('aria-controls')
    expect(controlsId).toBeTruthy()

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const region = container.querySelector(`#${controlsId?.replace(/[^a-zA-Z0-9_-]/g, '\\$&')}`)
    expect(region).not.toBeNull()
    expect(region?.textContent).toContain('digest-abc-123')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('两个实例的详情区 id 互不相同（useId 稳定唯一）', () => {
    render(
      <>
        <ErrorDisplay errorDigest="digest-one" />
        <ErrorDisplay errorDigest="digest-two" />
      </>,
    )
    const toggles = screen.getAllByRole('button', { name: /错误详情/ })
    expect(toggles).toHaveLength(2)
    const ids = toggles.map((t) => t.getAttribute('aria-controls'))
    expect(ids[0]).toBeTruthy()
    expect(ids[1]).toBeTruthy()
    expect(ids[0]).not.toBe(ids[1])
  })
})
