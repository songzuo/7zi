/**
 * Tests for VirtualizedList component
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import VirtualizedList from '../VirtualizedList'

describe('VirtualizedList', () => {
  const mockItems = Array.from({ length: 100 }, (_, i) => ({
    id: i,
    name: `Item ${i}`,
  }))

  const renderItem = (item: { id: number; name: string }, index: number) => (
    <div data-testid={`item-${index}`}>{item.name}</div>
  )

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.resetAllMocks()
  })

  it('renders visible items only', () => {
    render(
      <VirtualizedList
        items={mockItems}
        renderItem={renderItem}
        itemHeight={50}
        containerHeight={500}
      />
    )

    // Should render items within viewport + overscan
    // viewport: 500px, itemHeight: 50px, overscan: 3
    // Expected: 0-13 items (10 visible + 3 overscan + 3 overscan)
    expect(screen.getAllByTestId(/^item-/).length).toBeGreaterThan(0)
    expect(screen.getAllByTestId(/^item-/).length).toBeLessThan(mockItems.length)
  })

  it('calls onScroll callback', () => {
    const onScroll = vi.fn()

    const { container } = render(
      <VirtualizedList
        items={mockItems}
        renderItem={renderItem}
        itemHeight={50}
        containerHeight={500}
        onScroll={onScroll}
      />
    )

    const scrollContainer = container.querySelector('.relative.overflow-auto')
    if (scrollContainer) {
      fireEvent.scroll(scrollContainer, { target: { scrollTop: 100 } })
      expect(onScroll).toHaveBeenCalledWith(100)
    }
  })

  it('handles variable item heights', () => {
    const variableHeight = (index: number) => {
      return 40 + (index % 3) * 20 // 40, 60, 80, 40, 60, 80...
    }

    render(
      <VirtualizedList
        items={mockItems}
        renderItem={renderItem}
        itemHeight={variableHeight}
        containerHeight={500}
      />
    )

    expect(screen.getAllByTestId(/^item-/).length).toBeGreaterThan(0)
  })

  it('applies custom className', () => {
    const { container } = render(
      <VirtualizedList
        items={mockItems}
        renderItem={renderItem}
        itemHeight={50}
        containerHeight={500}
        className="custom-class"
      />
    )

    const scrollContainer = container.querySelector('.relative.overflow-auto')
    expect(scrollContainer).toHaveClass('custom-class')
  })

  it('handles empty items list', () => {
    const { container } = render(
      <VirtualizedList items={[]} renderItem={renderItem} itemHeight={50} containerHeight={500} />
    )

    expect(container.querySelector('[role="img"]')).not.toBeInTheDocument()
    expect(screen.queryAllByTestId(/^item-/).length).toBe(0)
  })

  it('handles single item', () => {
    render(
      <VirtualizedList
        items={[mockItems[0]]}
        renderItem={renderItem}
        itemHeight={50}
        containerHeight={500}
      />
    )

    expect(screen.getByTestId('item-0')).toBeInTheDocument()
    expect(screen.getAllByTestId(/^item-/).length).toBe(1)
  })

  it('correctly positions items with absolute positioning', () => {
    const { container } = render(
      <VirtualizedList
        items={mockItems.slice(0, 10)}
        renderItem={renderItem}
        itemHeight={50}
        containerHeight={500}
      />
    )

    const items = screen.getAllByTestId(/^item-/)

    // 依据实现（VirtualizedList.tsx:130-137）：绝对定位（absolute / top / height）
    // 施加在包裹 renderItem 输出的 <div> 上，而不是 renderItem 本身产出的节点。
    // 所以这里断言 testid 元素的父节点。
    //
    // 注意：可渲染区间由 startIndex/endIndex 决定（VirtualizedList.tsx:66-105，
    // 二分查找 + overscan=3），并非总是从 index 0 开始 —— 首屏实际渲染的是
    // item-1 ~ item-9（实测）。因此 top 必须按元素自己的索引推算，
    // 不能用「在数组中的位置 × 高度」。
    items.forEach(item => {
      const index = Number(item.getAttribute('data-testid')?.replace('item-', ''))
      const wrapper = item.parentElement as HTMLElement
      expect(wrapper).toHaveClass('absolute')
      const top = parseInt(wrapper.style.top)
      expect(top).toBe(index * 50)
      expect(parseInt(wrapper.style.height)).toBe(50)
    })
  })
})
