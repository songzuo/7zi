/**
 * MobileTouch 组件单元测试
 *
 * 覆盖：Touchable 点击/长按/禁用、Swipeable 四向滑动手势、
 * ScrollLock 滚动锁定与还原、MobileTouchStyles 样式注入。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { Touchable, Swipeable, ScrollLock, MobileTouchStyles } from '../MobileTouch'

function touch(target: Element, type: string, x: number, y: number) {
  const touchObj = { clientX: x, clientY: y }
  fireEvent[type as 'touchStart'](target, {
    touches: type === 'touchEnd' ? [] : [touchObj],
    changedTouches: [touchObj],
  })
}

describe('Touchable', () => {
  it('渲染子内容并应用最小触控尺寸类', () => {
    const { container } = render(
      <Touchable>
        <span>点我</span>
      </Touchable>
    )
    expect(screen.getByText('点我')).toBeInTheDocument()
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('min-w-[44px]')
    expect(root.className).toContain('min-h-[44px]')
  })

  it('点击触发 onPress', () => {
    const onPress = vi.fn()
    render(
      <Touchable onPress={onPress}>
        <span>点我</span>
      </Touchable>
    )
    fireEvent.click(screen.getByText('点我'))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('触摸开始与结束同样触发 onPress', () => {
    const onPress = vi.fn()
    const { container } = render(
      <Touchable onPress={onPress}>
        <span>点我</span>
      </Touchable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 10, 10)
    touch(root, 'touchEnd', 10, 10)
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('禁用时不触发 onPress', () => {
    const onPress = vi.fn()
    const { container } = render(
      <Touchable onPress={onPress} disabled>
        <span>点我</span>
      </Touchable>
    )
    const root = container.firstElementChild as HTMLElement
    fireEvent.click(screen.getByText('点我'))
    touch(root, 'touchStart', 10, 10)
    touch(root, 'touchEnd', 10, 10)
    expect(onPress).not.toHaveBeenCalled()
  })

  it('禁用态附加禁用样式类', () => {
    const { container } = render(
      <Touchable disabled>
        <span>点我</span>
      </Touchable>
    )
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('opacity-50')
    expect(root.className).toContain('cursor-not-allowed')
  })

  it('active 状态附加激活样式类', () => {
    const { container } = render(
      <Touchable active>
        <span>点我</span>
      </Touchable>
    )
    expect((container.firstElementChild as HTMLElement).className).toContain('bg-blue-50')
  })

  it('feedbackType 决定触摸反馈类', () => {
    const { container: opacity } = render(
      <Touchable feedbackType="opacity">
        <span>a</span>
      </Touchable>
    )
    expect((opacity.firstElementChild as HTMLElement).className).toContain('active:opacity-70')

    const { container: none } = render(
      <Touchable feedbackType="none">
        <span>b</span>
      </Touchable>
    )
    expect((none.firstElementChild as HTMLElement).className).not.toContain('active:scale-[0.97]')
  })

  it('默认启用 touch-manipulation 防止双击缩放', () => {
    const { container } = render(
      <Touchable>
        <span>点我</span>
      </Touchable>
    )
    expect((container.firstElementChild as HTMLElement).className).toContain('touch-manipulation')
  })

  it('noDoubleTapZoom 为假时不添加 touch-manipulation', () => {
    const { container } = render(
      <Touchable noDoubleTapZoom={false}>
        <span>点我</span>
      </Touchable>
    )
    expect((container.firstElementChild as HTMLElement).className).not.toContain(
      'touch-manipulation'
    )
  })

  it('触摸期间附加 touchable-active 反馈类', () => {
    const { container } = render(
      <Touchable>
        <span>点我</span>
      </Touchable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 10, 10)
    expect(root.classList.contains('touchable-active')).toBe(true)
    touch(root, 'touchEnd', 10, 10)
    expect(root.classList.contains('touchable-active')).toBe(false)
  })

  it('长按触发 onLongPress', () => {
    vi.useFakeTimers()
    const onLongPress = vi.fn()
    const { container } = render(
      <Touchable onLongPress={onLongPress} longPressDelay={300}>
        <span>点我</span>
      </Touchable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 10, 10)
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(onLongPress).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('触摸提前结束则不触发长按', () => {
    vi.useFakeTimers()
    const onLongPress = vi.fn()
    const { container } = render(
      <Touchable onLongPress={onLongPress} longPressDelay={300}>
        <span>点我</span>
      </Touchable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 10, 10)
    touch(root, 'touchEnd', 10, 10)
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(onLongPress).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})

describe('Swipeable', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('向右滑动超过阈值触发 onSwipeRight', () => {
    const onSwipeRight = vi.fn()
    const { container } = render(
      <Swipeable onSwipeRight={onSwipeRight}>
        <span>内容</span>
      </Swipeable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 10, 100)
    touch(root, 'touchEnd', 100, 100)
    expect(onSwipeRight).toHaveBeenCalledTimes(1)
  })

  it('向左滑动超过阈值触发 onSwipeLeft', () => {
    const onSwipeLeft = vi.fn()
    const { container } = render(
      <Swipeable onSwipeLeft={onSwipeLeft}>
        <span>内容</span>
      </Swipeable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 100, 100)
    touch(root, 'touchEnd', 10, 100)
    expect(onSwipeLeft).toHaveBeenCalledTimes(1)
  })

  it('向下滑动超过阈值触发 onSwipeDown', () => {
    const onSwipeDown = vi.fn()
    const { container } = render(
      <Swipeable onSwipeDown={onSwipeDown}>
        <span>内容</span>
      </Swipeable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 100, 10)
    touch(root, 'touchEnd', 100, 100)
    expect(onSwipeDown).toHaveBeenCalledTimes(1)
  })

  it('向上滑动超过阈值触发 onSwipeUp', () => {
    const onSwipeUp = vi.fn()
    const { container } = render(
      <Swipeable onSwipeUp={onSwipeUp}>
        <span>内容</span>
      </Swipeable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 100, 100)
    touch(root, 'touchEnd', 100, 10)
    expect(onSwipeUp).toHaveBeenCalledTimes(1)
  })

  it('位移不足阈值不触发手势', () => {
    const onSwipeRight = vi.fn()
    const { container } = render(
      <Swipeable onSwipeRight={onSwipeRight} minSwipeDistance={50}>
        <span>内容</span>
      </Swipeable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 10, 100)
    touch(root, 'touchEnd', 30, 100)
    expect(onSwipeRight).not.toHaveBeenCalled()
  })

  it('水平位移大于垂直位移时判定为水平手势', () => {
    const onSwipeRight = vi.fn()
    const onSwipeDown = vi.fn()
    const { container } = render(
      <Swipeable onSwipeRight={onSwipeRight} onSwipeDown={onSwipeDown}>
        <span>内容</span>
      </Swipeable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchStart', 10, 100)
    touch(root, 'touchEnd', 120, 110)
    expect(onSwipeRight).toHaveBeenCalledTimes(1)
    expect(onSwipeDown).not.toHaveBeenCalled()
  })

  it('未开始触摸即结束时不触发任何手势', () => {
    const onSwipeRight = vi.fn()
    const { container } = render(
      <Swipeable onSwipeRight={onSwipeRight}>
        <span>内容</span>
      </Swipeable>
    )
    const root = container.firstElementChild as HTMLElement
    touch(root, 'touchEnd', 100, 100)
    expect(onSwipeRight).not.toHaveBeenCalled()
  })

  it('渲染子内容', () => {
    render(
      <Swipeable>
        <span>滑动内容</span>
      </Swipeable>
    )
    expect(screen.getByText('滑动内容')).toBeInTheDocument()
  })
})

describe('ScrollLock', () => {
  const originalOverflow = document.body.style.overflow

  afterEach(() => {
    document.body.style.overflow = originalOverflow
    document.body.style.position = ''
    document.body.style.top = ''
    document.body.style.width = ''
  })

  it('锁定时设置 body 样式', () => {
    render(
      <ScrollLock locked>
        <p>内容</p>
      </ScrollLock>
    )
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.body.style.position).toBe('fixed')
    expect(document.body.style.width).toBe('100%')
  })

  it('未锁定时不改动 body 样式', () => {
    document.body.style.overflow = 'auto'
    render(
      <ScrollLock locked={false}>
        <p>内容</p>
      </ScrollLock>
    )
    expect(document.body.style.overflow).toBe('auto')
  })

  it('卸载时恢复 body 样式', () => {
    const { unmount } = render(
      <ScrollLock locked>
        <p>内容</p>
      </ScrollLock>
    )
    expect(document.body.style.overflow).toBe('hidden')
    unmount()
    expect(document.body.style.overflow).toBe('')
  })

  it('渲染子内容', () => {
    render(
      <ScrollLock locked>
        <p>锁定内容</p>
      </ScrollLock>
    )
    expect(screen.getByText('锁定内容')).toBeInTheDocument()
  })
})

describe('MobileTouchStyles', () => {
  it('注入 touchable 相关样式', () => {
    const { container } = render(<MobileTouchStyles />)
    const style = container.querySelector('style')
    expect(style).not.toBeNull()
    expect(style?.textContent).toContain('.touchable')
    expect(style?.textContent).toContain('touchable-active')
  })

  it('注入防双击缩放与点击高亮样式', () => {
    const { container } = render(<MobileTouchStyles />)
    const css = container.querySelector('style')?.textContent ?? ''
    expect(css).toContain('-webkit-tap-highlight-color')
    expect(css).toContain('user-select')
  })
})
