/**
 * @vitest-environment jsdom
 * T731: useResponsive.ts 独占测试（此前无同名 .test 文件，399 行全分支）。
 * 外部边界：window 尺寸 / navigator.maxTouchPoints / matchMedia / 定时器。
 * 被测断点、滑动方向、长按计时逻辑真跑。
 */
import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  useScreenSize, useIsTouchDevice, useMediaQuery, useSwipeGesture,
  useTouchTarget, useLongPress, usePrefersReducedMotion, useBreakpoint, useResponsiveValue,
} from './useResponsive'

function setSize(w: number, h = 800) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
}
function mockMatchMedia(matches: boolean) {
  const listeners = new Set<(e: any) => void>()
  const mql: any = {
    matches, media: '',
    addEventListener: vi.fn((_t: string, cb: any) => listeners.add(cb)),
    removeEventListener: vi.fn((_t: string, cb: any) => listeners.delete(cb)),
  }
  Object.defineProperty(window, 'matchMedia', { value: vi.fn(() => mql), configurable: true })
  return { mql, listeners }
}
const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }], changedTouches: [{ clientX: x, clientY: y }], preventDefault: vi.fn() })

describe('useScreenSize (T731)', () => {
  it('1024px 初始为 lg/desktop', () => {
    setSize(1024); const { result } = renderHook(() => useScreenSize())
    expect(result.current).toMatchObject({ width: 1024, breakpoint: 'lg', isDesktop: true, isMobile: false, isTablet: false })
  })
  it('resize 到 375px 更新为 xs/mobile', () => {
    setSize(1024); const { result } = renderHook(() => useScreenSize())
    setSize(375, 667); act(() => { window.dispatchEvent(new Event('resize')) })
    expect(result.current).toMatchObject({ width: 375, height: 667, breakpoint: 'xs', isMobile: true })
  })
  it('768px 为 md/tablet', () => {
    setSize(768); const { result } = renderHook(() => useScreenSize())
    expect(result.current).toMatchObject({ breakpoint: 'md', isTablet: true, isMobile: false, isDesktop: false })
  })
  it('639px 为 xs、640px 为 sm（边界）', () => {
    setSize(639); const a = renderHook(() => useScreenSize()); expect(a.result.current.breakpoint).toBe('xs')
    setSize(640); act(() => { window.dispatchEvent(new Event('resize')) })
    expect(a.result.current).toMatchObject({ breakpoint: 'sm', isMobile: true })
  })
  it('1536px 为 2xl', () => {
    setSize(1536); const { result } = renderHook(() => useScreenSize())
    expect(result.current).toMatchObject({ breakpoint: '2xl', isDesktop: true })
  })
  it('卸载后移除 resize 监听', () => {
    setSize(1024); const spy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = renderHook(() => useScreenSize()); unmount()
    expect(spy).toHaveBeenCalledWith('resize', expect.any(Function)); spy.mockRestore()
  })
})

describe('useIsTouchDevice / useMediaQuery (T731)', () => {
  it('maxTouchPoints>0 时为触摸设备', async () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true })
    const { result } = renderHook(() => useIsTouchDevice())
    await act(async () => {})
    expect(result.current).toBe(true)
  })
  it('maxTouchPoints=0 且无 ontouchstart 时为非触摸', async () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true }); delete (window as any).ontouchstart
    const { result } = renderHook(() => useIsTouchDevice())
    await act(async () => {})
    expect(result.current).toBe(false)
  })
  it('useMediaQuery 初始 matches=true，change 事件可更新', async () => {
    const { listeners } = mockMatchMedia(true)
    const { result, unmount } = renderHook(() => useMediaQuery('(min-width: 768px)'))
    await act(async () => {})
    expect(result.current).toBe(true)
    const cb = [...listeners][0]!
    act(() => { cb({ matches: false }) })
    expect(result.current).toBe(false)
    unmount()
    expect(listeners.size).toBe(0)
  })
  it('usePrefersReducedMotion 透传 reduce 查询', async () => {
    mockMatchMedia(true)
    const { result } = renderHook(() => usePrefersReducedMotion())
    await act(async () => {}); expect(result.current).toBe(true)
    expect(window.matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
  })
  it('useBreakpoint(lg) 查询 min-width:1024px', async () => {
    mockMatchMedia(false)
    const { result } = renderHook(() => useBreakpoint('lg'))
    await act(async () => {}); expect(result.current).toBe(false)
    expect(window.matchMedia).toHaveBeenCalledWith('(min-width: 1024px)')
  })
})

describe('useSwipeGesture (T731)', () => {
  it('向右滑超过阈值触发 onSwipeRight，向左触发 onSwipeLeft', () => {
    const r = vi.fn(), l = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, onSwipeLeft: l, threshold: 50 }))
    act(() => { result.current.onTouchStart(touch(0, 0) as any); result.current.onTouchEnd(touch(100, 10) as any) })
    expect(r).toHaveBeenCalledTimes(1); expect(l).not.toHaveBeenCalled()
    act(() => { result.current.onTouchStart(touch(100, 0) as any); result.current.onTouchEnd(touch(0, 5) as any) })
    expect(l).toHaveBeenCalledTimes(1)
  })
  it('向下/向上滑触发 onSwipeDown/onSwipeUp', () => {
    const d = vi.fn(), u = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeDown: d, onSwipeUp: u }))
    act(() => { result.current.onTouchStart(touch(0, 0) as any); result.current.onTouchEnd(touch(5, 120) as any) })
    expect(d).toHaveBeenCalledTimes(1)
    act(() => { result.current.onTouchStart(touch(0, 120) as any); result.current.onTouchEnd(touch(0, 0) as any) })
    expect(u).toHaveBeenCalledTimes(1)
  })
  it('未超阈值不触发；无 touchStart 直接 touchEnd 不触发', () => {
    const r = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, threshold: 50 }))
    act(() => { result.current.onTouchEnd(touch(200, 0) as any) })
    act(() => { result.current.onTouchStart(touch(0, 0) as any); result.current.onTouchEnd(touch(30, 0) as any) })
    expect(r).not.toHaveBeenCalled()
  })
  it('preventDefaultOnSwipe=true 时调用 preventDefault', () => {
    const r = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, preventDefaultOnSwipe: true }))
    const end = touch(100, 0)
    act(() => { result.current.onTouchStart(touch(0, 0) as any); result.current.onTouchEnd(end as any) })
    expect(end.preventDefault).toHaveBeenCalled()
  })
  it('回调未提供时滑动不抛错', () => {
    const { result } = renderHook(() => useSwipeGesture({}))
    expect(() => act(() => { result.current.onTouchStart(touch(0, 0) as any); result.current.onTouchEnd(touch(200, 0) as any) })).not.toThrow()
  })
})

describe('useTouchTarget / useLongPress / useResponsiveValue (T731)', () => {
  it('useTouchTarget 默认 44px/8px', () => {
    const { result } = renderHook(() => useTouchTarget())
    expect(result.current.style).toEqual({ minWidth: '44px', minHeight: '44px', padding: '8px' })
    expect(result.current['data-touch-target']).toBe('true')
  })
  it('useTouchTarget 自定义尺寸', () => {
    const { result } = renderHook(() => useTouchTarget({ minSize: 56, padding: 4 }))
    expect(result.current.style.minWidth).toBe('56px'); expect(result.current.style.padding).toBe('4px')
  })
  it('useLongPress 超时触发 onLongPress 且 start/end 回调', () => {
    vi.useFakeTimers()
    const lp = vi.fn(), s = vi.fn(), e = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, delay: 500, onPressStart: s, onPressEnd: e }))
    act(() => { result.current.onMouseDown() }); expect(s).toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(499) }); expect(lp).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) }); expect(lp).toHaveBeenCalledTimes(1)
    act(() => { result.current.onMouseUp() }); expect(e).toHaveBeenCalled()
    vi.useRealTimers()
  })
  it('useLongPress 中途抬起/移动取消长按', () => {
    vi.useFakeTimers()
    const lp = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, delay: 500 }))
    act(() => { result.current.onTouchStart() }); act(() => { result.current.onTouchMove() })
    act(() => { vi.advanceTimersByTime(1000) }); expect(lp).not.toHaveBeenCalled()
    act(() => { result.current.onTouchStart() }); act(() => { result.current.onTouchEnd() })
    act(() => { vi.advanceTimersByTime(1000) }); expect(lp).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
  it('useResponsiveValue 当前断点无值时向下回退', () => {
    setSize(1024) // lg
    const { result } = renderHook(() => useResponsiveValue({ xs: 1, md: 2 }))
    expect(result.current).toBe(2)
  })
  it('useResponsiveValue 全部缺失返回 undefined', () => {
    setSize(375)
    const { result } = renderHook(() => useResponsiveValue({ xl: 9 }))
    expect(result.current).toBeUndefined()
  })
  it('useResponsiveValue 当前断点精确命中优先', () => {
    setSize(1536)
    const { result } = renderHook(() => useResponsiveValue({ '2xl': 'wide', xs: 'narrow' }))
    expect(result.current).toBe('wide')
  })
})

afterEach(() => { vi.restoreAllMocks(); })
