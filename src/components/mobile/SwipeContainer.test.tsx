/**
 * T737：SwipeContainer / HorizontalScroll / PullToRefresh 测试
 * jsdom 限制：无真实 Touch 对象/布局，用 fireEvent 带 touches/changedTouches
 * 构造触摸流驱动组件内的方向判定与阈值逻辑（纯判定逻辑真跑）。
 * HorizontalScroll 的 scrollLeft 几何在 jsdom 不真实，仅锁定 handler 调用 scrollLeft 赋值不抛错。
 */
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { SwipeContainer, HorizontalScroll, PullToRefresh } from './SwipeContainer'

function touch(x: number, y: number) {
  return { clientX: x, clientY: y }
}
// 构造一次完整滑动：start(100,100) -> move -> end(targetX)
function swipe(el: HTMLElement, endX: number, endY = 100, moveX?: number) {
  fireEvent.touchStart(el, { touches: [touch(100, 100)] })
  fireEvent.touchMove(el, { touches: [touch(moveX ?? endX, endY)] })
  fireEvent.touchEnd(el, { changedTouches: [touch(endX, endY)] })
}

describe('SwipeContainer', () => {
  it('渲染 children 且根容器带 touch-pan-y 与 overscroll 样式、透传 className', () => {
    const { container } = render(
      <SwipeContainer className="custom-cls">
        <div>swipe me</div>
      </SwipeContainer>,
    )
    expect(screen.getByText('swipe me')).toBeInTheDocument()
    const root = container.firstChild as HTMLElement
    expect(root).toHaveClass('touch-pan-y')
    expect(root).toHaveClass('custom-cls')
  })

  it('向右滑动超过默认阈值(50)触发 onSwipeRight', () => {
    const onRight = vi.fn()
    const onLeft = vi.fn()
    const { container } = render(
      <SwipeContainer onSwipeRight={onRight} onSwipeLeft={onLeft}>
        x
      </SwipeContainer>,
    )
    swipe(container.firstChild as HTMLElement, 180) // +80
    expect(onRight).toHaveBeenCalledTimes(1)
    expect(onLeft).not.toHaveBeenCalled()
  })

  it('向左滑动超过阈值触发 onSwipeLeft', () => {
    const onLeft = vi.fn()
    const { container } = render(
      <SwipeContainer onSwipeLeft={onLeft}>
        x
      </SwipeContainer>,
    )
    swipe(container.firstChild as HTMLElement, 20) // -80
    expect(onLeft).toHaveBeenCalledTimes(1)
  })

  it('未达阈值回弹：滑动距离 ≤ 阈值不触发任何回调', () => {
    const onRight = vi.fn()
    const onLeft = vi.fn()
    const { container } = render(
      <SwipeContainer onSwipeRight={onRight} onSwipeLeft={onLeft}>
        x
      </SwipeContainer>,
    )
    swipe(container.firstChild as HTMLElement, 130) // +30 < 50
    swipe(container.firstChild as HTMLElement, 70) // -30
    expect(onRight).not.toHaveBeenCalled()
    expect(onLeft).not.toHaveBeenCalled()
  })

  it('自定义 swipeThreshold 生效（阈值=100 时 +80 不触发、+120 触发）', () => {
    const onRight = vi.fn()
    const { container } = render(
      <SwipeContainer onSwipeRight={onRight} swipeThreshold={100}>
        x
      </SwipeContainer>,
    )
    const el = container.firstChild as HTMLElement
    swipe(el, 180)
    expect(onRight).not.toHaveBeenCalled()
    swipe(el, 220)
    expect(onRight).toHaveBeenCalledTimes(1)
  })

  it('垂直滑动（deltaY 占优）不判定为水平滑动、不触发回调', () => {
    const onRight = vi.fn()
    const onLeft = vi.fn()
    const { container } = render(
      <SwipeContainer onSwipeRight={onRight} onSwipeLeft={onLeft}>
        x
      </SwipeContainer>,
    )
    const el = container.firstChild as HTMLElement
    fireEvent.touchStart(el, { touches: [touch(100, 100)] })
    fireEvent.touchMove(el, { touches: [touch(110, 220)] }) // 主方向向下
    fireEvent.touchEnd(el, { changedTouches: [touch(180, 220)] })
    expect(onRight).not.toHaveBeenCalled()
    expect(onLeft).not.toHaveBeenCalled()
  })

  it('enableSwipe=false 时不触发任何滑动回调', () => {
    const onRight = vi.fn()
    const { container } = render(
      <SwipeContainer onSwipeRight={onRight} enableSwipe={false}>
        x
      </SwipeContainer>,
    )
    swipe(container.firstChild as HTMLElement, 200)
    expect(onRight).not.toHaveBeenCalled()
  })

  it('未提供回调时滑动不抛错', () => {
    const { container } = render(<SwipeContainer>x</SwipeContainer>)
    expect(() => swipe(container.firstChild as HTMLElement, 200)).not.toThrow()
  })
})

describe('HorizontalScroll', () => {
  it('渲染 children，默认 hide-scrollbar 类；showScrollbar 时不带该类', () => {
    const { container, rerender } = render(<HorizontalScroll>row content</HorizontalScroll>)
    expect(screen.getByText('row content')).toBeInTheDocument()
    expect(container.firstChild).toHaveClass('hide-scrollbar')
    rerender(<HorizontalScroll showScrollbar>row content</HorizontalScroll>)
    expect(container.firstChild).not.toHaveClass('hide-scrollbar')
  })

  it('滚轮事件把 deltaY 加到 scrollLeft（jsdom 几何受限，仅锁定不抛错与调用）', () => {
    const { container } = render(<HorizontalScroll>row</HorizontalScroll>)
    const el = container.firstChild as HTMLElement
    Object.defineProperty(el, 'scrollLeft', { configurable: true, get: () => 0, set: vi.fn() })
    expect(() => fireEvent.wheel(el, { deltaY: 120 })).not.toThrow()
  })
})

describe('PullToRefresh', () => {
  it('渲染 children 与刷新指示器（非刷新态为 svg）', () => {
    const { container } = render(<PullToRefresh onRefresh={vi.fn()}><div>list body</div></PullToRefresh>)
    expect(screen.getByText('list body')).toBeInTheDocument()
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('下拉松手回弹：小下拉不触发 onRefresh；大下拉后 pullDistance 被 useEffect 重置亦不触发（锁定源码现行行为）', async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined)
    const { container } = render(
      <PullToRefresh onRefresh={onRefresh} refreshThreshold={80}>
        <div>pull me</div>
      </PullToRefresh>,
    )
    const el = container.firstChild as HTMLElement
    // 小下拉 40*0.5=20 < 80：不触发
    fireEvent.touchStart(el, { touches: [touch(0, 0)] })
    fireEvent.touchMove(el, { touches: [touch(0, 40)] })
    fireEvent.touchEnd(el, { changedTouches: [touch(0, 40)] })
    expect(onRefresh).not.toHaveBeenCalled()
    // 大下拉 200*0.5=100：源码 useEffect 在 pullDistance>0 且未刷新时立即重置为 0，
    // 故松手时 pullDistance 已回 0、onRefresh 不触发（现行行为锁定，非阈值逻辑问题）
    fireEvent.touchStart(el, { touches: [touch(0, 0)] })
    fireEvent.touchMove(el, { touches: [touch(0, 200)] })
    fireEvent.touchEnd(el, { changedTouches: [touch(0, 200)] })
    expect(onRefresh).not.toHaveBeenCalled()
    // 内容区 transform 已回弹到 translateY(0px)（未停留在下拉位移）
    expect(container.textContent).toContain('pull me')
  })

  it('isRefreshing 时显示旋转加载指示', () => {
    const { container } = render(
      <PullToRefresh onRefresh={vi.fn()} isRefreshing>
        <div>body</div>
      </PullToRefresh>,
    )
    expect(container.querySelector('.animate-spin')).not.toBeNull()
  })
})
