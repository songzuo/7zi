/**
 * T634 回归：Skeleton 状态播报
 * - 基础 Skeleton 外层 aria-busy=true + sr-only「加载中」文本
 * - 预设容器（SkeletonCard 等）外层同样 aria-busy + sr-only 文本
 */
import { render, screen } from '@testing-library/react'
import React from 'react'
import { Skeleton, SkeletonCard, SkeletonText } from '../Skeleton'
import PageLoading from '../../PageLoadingTemplate'

describe('Skeleton a11y (T634)', () => {
  it('Skeleton 带 aria-busy 与 sr-only 加载文本', () => {
    const { container } = render(<Skeleton variant="text" className="h-4 w-24" />)
    const el = container.firstElementChild as HTMLElement
    expect(el).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText(/加载中/)).toHaveClass('sr-only')
  })

  it('SkeletonCard 预设外层带 aria-busy 与 sr-only 文本', () => {
    const { container } = render(<SkeletonCard hasImage hasAvatar lines={2} />)
    const el = container.firstElementChild as HTMLElement
    expect(el).toHaveAttribute('aria-busy', 'true')
    expect(screen.getAllByText(/加载中/).length).toBeGreaterThan(0)
  })

  it('SkeletonText 预设外层带 aria-busy 与 sr-only 文本', () => {
    const { container } = render(<SkeletonText lines={2} />)
    const el = container.firstElementChild as HTMLElement
    expect(el).toHaveAttribute('aria-busy', 'true')
    // 外层直接子节点即播报文本；内层 Skeleton 已 aria-hidden 不进 a11y 树（getByText 不理会 aria-hidden，故按 :scope 限定）
    const srText = el.querySelector(':scope > .sr-only')
    expect(srText).not.toBeNull()
    expect(srText).toHaveTextContent(/加载中/)
  })

  it('PageLoading 外层带 aria-busy 与 sr-only 文本', () => {
    const { container } = render(<PageLoading />)
    const el = container.firstElementChild as HTMLElement
    expect(el).toHaveAttribute('aria-busy', 'true')
    expect(screen.getAllByText(/加载中/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/加载中/)[0]).toHaveClass('sr-only')
  })
})
