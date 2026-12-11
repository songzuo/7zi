/**
 * @vitest-environment jsdom
 * T846: useResponsive.ts 专项测试（与既有 useResponsive.coverage.test.ts/T731 分工：
 * T731 覆盖各 hook 基本路径；本文件聚焦断点全边界、resize 时序、查询切换、
 * swipe 阈值/平局边界、longPress 取消语义差异、responsiveValue 级联与 falsy 值、
 * 默认导出同一性等 T731 未覆盖面）。
 * 只桩浏览器全局 window.innerWidth/innerHeight、window.matchMedia、
 * navigator.maxTouchPoints/ontouchstart；定时用 fake timers；每用例后还原。
 * 注：部署树 /root/7zi-project 的 useIsTouchDevice/useMediaQuery 已改为
 * useSyncExternalStore（初始值同步读），故本文件不断言其“初始 false”中间态，
 * 只断言 flush 后稳态，使两棵树同测可绿。
 */
import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import responsiveHooks, {
  useScreenSize, useIsTouchDevice, useMediaQuery, useSwipeGesture,
  useTouchTarget, useLongPress, usePrefersReducedMotion, useBreakpoint, useResponsiveValue,
} from '../useResponsive'

const origInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth')
const origInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
const origMatchMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia')
const origMaxTouch = Object.getOwnPropertyDescriptor(navigator, 'maxTouchPoints')

function setSize(w: number, h = 800) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
}
function resizeTo(w: number, h = 800) {
  setSize(w, h)
  act(() => { window.dispatchEvent(new Event('resize')) })
}

/** 按 query 返回独立可变 MQL 的 matchMedia 桩 */
function mockMatchMedia(initial: Record<string, boolean> = {}) {
  const mqls = new Map<string, any>()
  const get = (q: string) => {
    if (!mqls.has(q)) {
      const listeners = new Set<(e: any) => void>()
      mqls.set(q, {
        matches: !!initial[q], media: q, listeners,
        addEventListener: vi.fn((_t: string, cb: any) => listeners.add(cb)),
        removeEventListener: vi.fn((_t: string, cb: any) => listeners.delete(cb)),
      })
    }
    return mqls.get(q)
  }
  const mm = vi.fn((q: string) => get(q))
  Object.defineProperty(window, 'matchMedia', { value: mm, configurable: true, writable: true })
  const fireChange = (q: string, matches: boolean) => {
    const m = get(q); m.matches = matches
    act(() => { [...m.listeners].forEach((cb: any) => cb({ matches })) })
  }
  return { mm, get, fireChange }
}

const touch = (x: number, y: number) => ({
  touches: [{ clientX: x, clientY: y }],
  changedTouches: [{ clientX: x, clientY: y }],
  preventDefault: vi.fn(),
})
const swipe = (result: any, x1: number, y1: number, x2: number, y2: number) => {
  act(() => {
    result.current.onTouchStart(touch(x1, y1) as any)
    result.current.onTouchEnd(touch(x2, y2) as any)
  })
}

beforeEach(() => { setSize(1024, 768) })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (origInnerWidth) Object.defineProperty(window, 'innerWidth', origInnerWidth)
  if (origInnerHeight) Object.defineProperty(window, 'innerHeight', origInnerHeight)
  if (origMatchMedia) Object.defineProperty(window, 'matchMedia', origMatchMedia)
  else delete (window as any).matchMedia
  if (origMaxTouch) Object.defineProperty(navigator, 'maxTouchPoints', origMaxTouch)
  delete (window as any).ontouchstart
})

describe('T846 useScreenSize 断点全边界', () => {
  it.each([
    [0, 'xs', true, false, false], [375, 'xs', true, false, false],
    [639, 'xs', true, false, false], [640, 'sm', true, false, false],
    [767, 'sm', true, false, false], [768, 'md', false, true, false],
    [1023, 'md', false, true, false], [1024, 'lg', false, false, true],
    [1279, 'lg', false, false, true], [1280, 'xl', false, false, true],
    [1535, 'xl', false, false, true], [1536, '2xl', false, false, true],
    [2560, '2xl', false, false, true],
  ])('width=%i → breakpoint=%s mobile/tablet/desktop=%s/%s/%s', (w, bp, m, t, d) => {
    setSize(w as number, 600)
    const { result } = renderHook(() => useScreenSize())
    expect(result.current).toEqual({
      width: w, height: 600, breakpoint: bp, isMobile: m, isTablet: t, isDesktop: d,
    })
  })

  it('负宽度落入 xs（getBreakpoint 兜底分支）', () => {
    setSize(-100)
    const { result } = renderHook(() => useScreenSize())
    expect(result.current.breakpoint).toBe('xs'); expect(result.current.width).toBe(-100)
  })

  it('resize 序列：xs→md→2xl→sm 连续更新且 height 同步', () => {
    setSize(375, 667)
    const { result } = renderHook(() => useScreenSize())
    expect(result.current.breakpoint).toBe('xs')
    resizeTo(768, 1024); expect(result.current).toMatchObject({ breakpoint: 'md', height: 1024, isTablet: true })
    resizeTo(1536, 900); expect(result.current).toMatchObject({ breakpoint: '2xl', isDesktop: true })
    resizeTo(640, 480); expect(result.current).toMatchObject({ breakpoint: 'sm', height: 480, isMobile: true })
  })

  it('同宽度下仅高度变化的 resize 也更新 state', () => {
    setSize(1024, 768)
    const { result } = renderHook(() => useScreenSize())
    resizeTo(1024, 200)
    expect(result.current.height).toBe(200)
  })

  it('卸载后 resize 不再更新（监听已移除）', () => {
    setSize(1024)
    const { result, unmount } = renderHook(() => useScreenSize())
    unmount()
    setSize(100)
    expect(() => window.dispatchEvent(new Event('resize'))).not.toThrow()
    expect(result.current.width).toBe(1024)
  })

  it('多实例各自独立监听 resize', () => {
    setSize(1024)
    const a = renderHook(() => useScreenSize())
    const b = renderHook(() => useScreenSize())
    resizeTo(375)
    expect(a.result.current.breakpoint).toBe('xs')
    expect(b.result.current.breakpoint).toBe('xs')
    a.unmount()
    resizeTo(1280)
    expect(b.result.current.breakpoint).toBe('xl')
  })
})

describe('T846 useMediaQuery / useBreakpoint / prefersReducedMotion', () => {
  it('初始 matches=false 桩返回 false，change 置 true 后更新', async () => {
    const { fireChange } = mockMatchMedia({ '(min-width: 768px)': false })
    const { result } = renderHook(() => useMediaQuery('(min-width: 768px)'))
    await act(async () => {})
    expect(result.current).toBe(false)
    fireChange('(min-width: 768px)', true)
    expect(result.current).toBe(true)
  })

  it('query 串原样透传给 matchMedia（含空格/复合查询）', async () => {
    const { mm } = mockMatchMedia()
    renderHook(() => useMediaQuery('(min-width: 768px) and (orientation: landscape)'))
    await act(async () => {})
    expect(mm).toHaveBeenCalledWith('(min-width: 768px) and (orientation: landscape)')
  })

  it('rerender 切换 query：旧监听移除、新查询结果生效（workspace effect 路径/部署树 subscribe 路径均然）', async () => {
    const { get, fireChange } = mockMatchMedia({ '(min-width: 100px)': false, '(min-width: 9999px)': true })
    const { result, rerender, unmount } = renderHook(
      ({ q }: { q: string }) => useMediaQuery(q),
      { initialProps: { q: '(min-width: 100px)' } },
    )
    await act(async () => {})
    expect(result.current).toBe(false)
    rerender({ q: '(min-width: 9999px)' })
    await act(async () => {})
    expect(result.current).toBe(true)
    // 旧查询的后续 change 不应影响新查询结果
    fireChange('(min-width: 100px)', true)
    expect(result.current).toBe(true)
    unmount()
    expect(get('(min-width: 9999px)').listeners.size).toBe(0)
  })

  it('卸载后 MQL 监听被移除（removeEventListener 被调用）', async () => {
    const { get } = mockMatchMedia()
    const { unmount } = renderHook(() => useMediaQuery('(min-width: 1px)'))
    await act(async () => {})
    unmount()
    expect(get('(min-width: 1px)').removeEventListener).toHaveBeenCalledWith('change', expect.any(Function))
  })

  it.each([['xs', '(min-width: 0px)'], ['sm', '(min-width: 640px)'], ['md', '(min-width: 768px)'], ['lg', '(min-width: 1024px)'], ['xl', '(min-width: 1280px)'], ['2xl', '(min-width: 1536px)']] as const)(
    'useBreakpoint(%s) → %s', async (bp, q) => {
      const { mm } = mockMatchMedia({ [q]: true })
      const { result } = renderHook(() => useBreakpoint(bp))
      await act(async () => {})
      expect(mm).toHaveBeenCalledWith(q)
      expect(result.current).toBe(true)
    })

  it('usePrefersReducedMotion 查询串精确且随 change 更新', async () => {
    const { mm, fireChange } = mockMatchMedia({ '(prefers-reduced-motion: reduce)': false })
    const { result } = renderHook(() => usePrefersReducedMotion())
    await act(async () => {})
    expect(mm).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
    expect(result.current).toBe(false)
    fireChange('(prefers-reduced-motion: reduce)', true)
    expect(result.current).toBe(true)
  })
})

describe('T846 useIsTouchDevice 判定来源', () => {
  it('maxTouchPoints>0 → true（flush 后稳态）', async () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 1, configurable: true })
    delete (window as any).ontouchstart
    const { result } = renderHook(() => useIsTouchDevice())
    await act(async () => {})
    expect(result.current).toBe(true)
  })

  it('maxTouchPoints=0 但 ontouchstart 存在（in 运算符）→ true', async () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true })
    ;(window as any).ontouchstart = null
    const { result } = renderHook(() => useIsTouchDevice())
    await act(async () => {})
    expect(result.current).toBe(true)
  })

  it('既无 ontouchstart 又 maxTouchPoints=0 → false', async () => {
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true })
    delete (window as any).ontouchstart
    const { result } = renderHook(() => useIsTouchDevice())
    await act(async () => {})
    expect(result.current).toBe(false)
  })

  it('挂载后改变 maxTouchPoints 不自动更新（无订阅通知时不自发翻转）', async () => {
    // 注：workspace 版 effect 只读一次、永不更新；部署树 useSyncExternalStore 版
    // 在任意 rerender 时重读快照会翻转——此差异见报告。本用例只锁共同分母：
    // 无任何渲染/通知触发时，改全局后 flush 不翻转。
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true })
    delete (window as any).ontouchstart
    const { result } = renderHook(() => useIsTouchDevice())
    await act(async () => {})
    Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true })
    await act(async () => {})
    expect(result.current).toBe(false)
  })
})

describe('T846 useSwipeGesture 阈值与方向边界', () => {
  it('恰好等于阈值（absX===threshold）不触发：源码为严格 >', () => {
    const r = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, threshold: 50 }))
    swipe(result, 0, 0, 50, 0)
    expect(r).not.toHaveBeenCalled()
  })

  it('阈值+1 触发；负方向恰阈值-1 不触发', () => {
    const r = vi.fn(), l = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, onSwipeLeft: l, threshold: 50 }))
    swipe(result, 0, 0, 51, 0); expect(r).toHaveBeenCalledTimes(1)
    swipe(result, 100, 0, 51, 0); expect(l).not.toHaveBeenCalled()
  })

  it('斜向平局 absX===absY 不触发任何方向', () => {
    const fn = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({
      onSwipeLeft: fn, onSwipeRight: fn, onSwipeUp: fn, onSwipeDown: fn, threshold: 10,
    }))
    swipe(result, 0, 0, 80, 80)
    expect(fn).not.toHaveBeenCalled()
  })

  it('主导轴判定：absX 略大于 absY 走水平，absY 略大于 absX 走垂直', () => {
    const r = vi.fn(), d = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, onSwipeDown: d, threshold: 10 }))
    swipe(result, 0, 0, 100, 99); expect(r).toHaveBeenCalledTimes(1); expect(d).not.toHaveBeenCalled()
    swipe(result, 0, 0, 99, 100); expect(d).toHaveBeenCalledTimes(1)
  })

  it('默认阈值 50：49px 不触发、51px 触发', () => {
    const u = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeUp: u }))
    swipe(result, 0, 100, 0, 51); expect(u).not.toHaveBeenCalled()
    swipe(result, 0, 100, 0, 49); expect(u).toHaveBeenCalledTimes(1)
  })

  it('自定义阈值 0：任意位移即触发（>0），零位移不触发（平局）', () => {
    const r = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, threshold: 0 }))
    swipe(result, 5, 5, 5, 5); expect(r).not.toHaveBeenCalled()
    swipe(result, 5, 5, 6, 5); expect(r).toHaveBeenCalledTimes(1)
  })

  it('touchEnd 后 touchStart 被清空：无 start 的第二次 touchEnd 不重复触发', () => {
    const r = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r, threshold: 10 }))
    swipe(result, 0, 0, 100, 0)
    act(() => { result.current.onTouchEnd(touch(200, 0) as any) })
    expect(r).toHaveBeenCalledTimes(1)
  })

  it('preventDefaultOnSwipe 默认 false 时不调用 preventDefault', () => {
    const r = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: r }))
    const end = touch(100, 0)
    act(() => { result.current.onTouchStart(touch(0, 0) as any); result.current.onTouchEnd(end as any) })
    expect(r).toHaveBeenCalled()
    expect(end.preventDefault).not.toHaveBeenCalled()
  })

  it('preventDefaultOnSwipe=true 对垂直滑动同样生效', () => {
    const d = vi.fn()
    const { result } = renderHook(() => useSwipeGesture({ onSwipeDown: d, preventDefaultOnSwipe: true }))
    const end = touch(0, 100)
    act(() => { result.current.onTouchStart(touch(0, 0) as any); result.current.onTouchEnd(end as any) })
    expect(d).toHaveBeenCalled()
    expect(end.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('未提供对应方向回调时滑动静默（可选链）且不抛错', () => {
    const { result } = renderHook(() => useSwipeGesture({ onSwipeRight: vi.fn() }))
    expect(() => swipe(result, 100, 0, 0, 0)).not.toThrow()
    expect(() => swipe(result, 0, 0, 0, 200)).not.toThrow()
  })
})

describe('T846 useTouchTarget', () => {
  it('minSize=0 时输出 0px（字符串拼接无下限钳制）', () => {
    const { result } = renderHook(() => useTouchTarget({ minSize: 0, padding: 0 }))
    expect(result.current.style).toEqual({ minWidth: '0px', minHeight: '0px', padding: '0px' })
  })

  it('仅给 minSize 缺 padding → padding 为 "undefinedpx"（锁定现状怪癖，无默认值合并）', () => {
    const { result } = renderHook(() => useTouchTarget({ minSize: 44 } as any))
    expect(result.current.style.padding).toBe('undefinedpx')
    expect(result.current.style.minWidth).toBe('44px')
  })

  it('负数原样拼接', () => {
    const { result } = renderHook(() => useTouchTarget({ minSize: -8, padding: -2 }))
    expect(result.current.style.minWidth).toBe('-8px')
    expect(result.current.style.minHeight).toBe('-8px')
    expect(result.current.style.padding).toBe('-2px')
  })

  it('每次 render 返回新对象但值稳定（无 useMemo）', () => {
    const { result, rerender } = renderHook(() => useTouchTarget())
    const first = result.current
    rerender()
    expect(result.current).toEqual(first)
    expect(result.current.style).not.toBe(first.style)
  })
})

describe('T846 useLongPress', () => {
  it('默认 delay=500：499ms 不触发、500ms 触发恰一次', () => {
    vi.useFakeTimers()
    const lp = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp }))
    act(() => { result.current.onMouseDown() })
    act(() => { vi.advanceTimersByTime(499) }); expect(lp).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) }); expect(lp).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(5000) }); expect(lp).toHaveBeenCalledTimes(1)
  })

  it('自定义 delay=0：advanceTimersByTime(0) 即触发', () => {
    vi.useFakeTimers()
    const lp = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, delay: 0 }))
    act(() => { result.current.onMouseDown() })
    expect(lp).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(0) })
    expect(lp).toHaveBeenCalledTimes(1)
  })

  it('onMouseLeave 取消并调用 onPressEnd（与 onMouseUp 同处理）', () => {
    vi.useFakeTimers()
    const lp = vi.fn(), e = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, onPressEnd: e }))
    act(() => { result.current.onMouseLeave() })
    expect(e).toHaveBeenCalledTimes(1)
    act(() => { result.current.onMouseDown() })
    act(() => { result.current.onMouseLeave() })
    act(() => { vi.advanceTimersByTime(1000) })
    expect(lp).not.toHaveBeenCalled(); expect(e).toHaveBeenCalledTimes(2)
  })

  it('onTouchMove 只清定时器、不调用 onPressEnd（锁定语义差异）', () => {
    vi.useFakeTimers()
    const lp = vi.fn(), e = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, onPressEnd: e }))
    act(() => { result.current.onTouchStart() })
    act(() => { result.current.onTouchMove() })
    expect(e).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1000) }); expect(lp).not.toHaveBeenCalled()
  })

  it('触摸路径与鼠标路径共用 handleStart/handleEnd：onTouchStart 计时、onTouchEnd 取消+回调', () => {
    vi.useFakeTimers()
    const lp = vi.fn(), s = vi.fn(), e = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, delay: 200, onPressStart: s, onPressEnd: e }))
    act(() => { result.current.onTouchStart() })
    expect(s).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(200) }); expect(lp).toHaveBeenCalledTimes(1)
    act(() => { result.current.onTouchEnd() }); expect(e).toHaveBeenCalledTimes(1)
  })

  it('重复 onMouseDown 不清旧定时器：旧计时器仍会触发（锁定泄漏怪癖）', () => {
    vi.useFakeTimers()
    const lp = vi.fn(), s = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, delay: 100, onPressStart: s }))
    act(() => { result.current.onMouseDown() })
    act(() => { result.current.onMouseDown() })
    expect(s).toHaveBeenCalledTimes(2)
    act(() => { vi.advanceTimersByTime(100) })
    expect(lp).toHaveBeenCalledTimes(2)
  })

  it('长按触发后 onMouseUp 仍调 onPressEnd；未提供可选回调不抛错', () => {
    vi.useFakeTimers()
    const lp = vi.fn()
    const { result } = renderHook(() => useLongPress({ onLongPress: lp, delay: 10 }))
    expect(() => {
      act(() => { result.current.onMouseDown() })
      act(() => { vi.advanceTimersByTime(10) })
      act(() => { result.current.onMouseUp() })
    }).not.toThrow()
    expect(lp).toHaveBeenCalledTimes(1)
  })
})

describe('T846 useResponsiveValue 级联', () => {
  it('xl 断点：精确值 > 向下回退最近更低断点值', () => {
    setSize(1280)
    const { result } = renderHook(() => useResponsiveValue({ xs: 'xs', lg: 'lg', xl: 'xl', '2xl': '2xl' }))
    expect(result.current).toBe('xl')
  })

  it('xl 断点缺 xl/lg 值时回退到 md 再到 xs', () => {
    setSize(1280)
    const { result } = renderHook(() => useResponsiveValue({ xs: 1, md: 3 }))
    expect(result.current).toBe(3)
  })

  it('高于当前断点的值不被选用（2xl 断点以下忽略 2xl）', () => {
    setSize(1024) // lg
    const { result } = renderHook(() => useResponsiveValue({ '2xl': 99, xl: 88 }))
    expect(result.current).toBeUndefined()
  })

  it('falsy 值 0 / false / 空串被当作已定义值返回（!== undefined 判定）', () => {
    setSize(1024)
    const z = renderHook(() => useResponsiveValue({ lg: 0, xs: 5 }))
    expect(z.result.current).toBe(0)
    const f = renderHook(() => useResponsiveValue({ lg: false, xs: true }))
    expect(f.result.current).toBe(false)
    const s = renderHook(() => useResponsiveValue<string>({ lg: '', xs: 'x' }))
    expect(s.result.current).toBe('')
  })

  it('显式 undefined 值被跳过、继续向下回退', () => {
    setSize(1536)
    const { result } = renderHook(() => useResponsiveValue({ '2xl': undefined, xl: undefined, lg: 'lg' }))
    expect(result.current).toBe('lg')
  })

  it('null 被视为已定义值（null !== undefined）直接返回', () => {
    setSize(768)
    const { result } = renderHook(() => useResponsiveValue<string | null>({ md: null, xs: 'x' }))
    expect(result.current).toBeNull()
  })

  it('空对象恒返回 undefined；resize 越过断点后级联结果随之变化', () => {
    setSize(375)
    const empty = renderHook(() => useResponsiveValue({}))
    expect(empty.result.current).toBeUndefined()
    const { result } = renderHook(() => useResponsiveValue({ xs: 's', md: 'm', lg: 'l' }))
    expect(result.current).toBe('s')
    resizeTo(1024)
    expect(result.current).toBe('l')
  })
})

describe('T846 默认导出同一性', () => {
  it('responsiveHooks 的 9 个成员与具名导出严格同一引用', () => {
    expect(responsiveHooks.useScreenSize).toBe(useScreenSize)
    expect(responsiveHooks.useIsTouchDevice).toBe(useIsTouchDevice)
    expect(responsiveHooks.useMediaQuery).toBe(useMediaQuery)
    expect(responsiveHooks.useSwipeGesture).toBe(useSwipeGesture)
    expect(responsiveHooks.useTouchTarget).toBe(useTouchTarget)
    expect(responsiveHooks.useLongPress).toBe(useLongPress)
    expect(responsiveHooks.usePrefersReducedMotion).toBe(usePrefersReducedMotion)
    expect(responsiveHooks.useBreakpoint).toBe(useBreakpoint)
    expect(responsiveHooks.useResponsiveValue).toBe(useResponsiveValue)
    expect(Object.keys(responsiveHooks).sort()).toEqual([
      'useBreakpoint', 'useIsTouchDevice', 'useLongPress', 'useMediaQuery',
      'usePrefersReducedMotion', 'useResponsiveValue', 'useScreenSize',
      'useSwipeGesture', 'useTouchTarget',
    ])
  })
})
