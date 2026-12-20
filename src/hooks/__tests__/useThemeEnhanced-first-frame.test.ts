/**
 * R299-A: 主题首帧正确性证据
 *
 * 背景：
 * - R296-B 修过「theme='system' 且系统偏好为暗色时，首次渲染 isDark 必须是 true」，
 *   否则就是主题闪烁的真实生产缺陷（先亮后暗闪一下）。
 * - R299-A 把 `useState` + `useEffect` 里同步 setState 的写法换成了
 *   `useSyncExternalStore`（消 react-hooks/set-state-in-effect）。
 *
 * 本文件就是「换写法没有回退首帧正确性」的证据：
 * 关键不是「渲染完之后 isDark 对不对」（那太宽松 —— effect 跑完当然对），
 * 而是**第一次 render 函数执行时**捕获到的 isDark 就已经是对的。
 *
 * 做法：用 renderPasses 数组记录每一次 render 时读到的 isDark，
 * 断言 renderPasses[0] 就是期望值 —— 即「首帧」。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import type { Theme } from '@/stores/preferencesStore'
import { useThemeEnhanced } from '../useThemeEnhanced'

const mockSetTheme = vi.fn()
const mockSettings = {
  theme: 'system' as Theme,
}

vi.mock('@/stores/preferencesStore', () => ({
  useTheme: () => ({
    theme: mockSettings.theme,
    setTheme: mockSetTheme,
    toggleTheme: vi.fn(),
    isDark: false,
  }),
}))

/**
 * 构造一个完整的 MediaQueryList 桩（与既有测试保持一致的做法）。
 *
 * 关键：桩的 `matches` 是**可变**的 —— 因为 hook 内部在 change 事件里
 * 依赖 event.matches，而不是重新调 matchMedia()。
 */
function createMockMediaQueryList(
  matches: boolean,
  onChange?: (listener: (event: MediaQueryListEvent) => void) => void
): MediaQueryList {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  return {
    get matches() {
      return matches
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') {
        listeners.add(listener)
        onChange?.(listener)
      }
    }) as MediaQueryList['addEventListener'],
    removeEventListener: vi.fn((type: string, listener: (event: MediaQueryListEvent) => void) => {
      if (type === 'change') listeners.delete(listener)
    }) as MediaQueryList['removeEventListener'],
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  }
}

describe('useThemeEnhanced — 首帧 isDark 正确性（R299-A 回归证据）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSettings.theme = 'system'
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('system + 系统偏好为暗色：第一次 render 的 isDark 就是 true（不闪）', () => {
    window.matchMedia = vi.fn(() => createMockMediaQueryList(true))

    // 记录每一次 render 时读到的 isDark。
    const renderPasses: boolean[] = []

    const { result } = renderHook(() => {
      const themeState = useThemeEnhanced()
      renderPasses.push(themeState.isDark)
      return themeState
    })

    // 首帧（renderPasses[0]）就必须是 true —— 不存在「先错后对」。
    expect(renderPasses[0]).toBe(true)
    expect(renderPasses.length).toBeGreaterThan(0)
    // 最终值同样正确
    expect(result.current.isDark).toBe(true)
    expect(result.current.systemPrefersDark).toBe(true)
    // 首帧与最终值一致 → 全程没有出现过错误的暗色判定
    expect(renderPasses.every(pass => pass === true)).toBe(true)
  })

  it('system + 系统偏好为亮色：第一次 render 的 isDark 就是 false', () => {
    window.matchMedia = vi.fn(() => createMockMediaQueryList(false))

    const renderPasses: boolean[] = []

    const { result } = renderHook(() => {
      const themeState = useThemeEnhanced()
      renderPasses.push(themeState.isDark)
      return themeState
    })

    expect(renderPasses[0]).toBe(false)
    expect(result.current.isDark).toBe(false)
    expect(renderPasses.every(pass => pass === false)).toBe(true)
  })

  it('显式 dark：第一次 render 的 isDark 就是 true（不受系统偏好影响）', () => {
    // 系统偏好是亮的，但用户显式选了 dark
    window.matchMedia = vi.fn(() => createMockMediaQueryList(false))
    mockSettings.theme = 'dark'

    const renderPasses: boolean[] = []

    renderHook(() => {
      const themeState = useThemeEnhanced()
      renderPasses.push(themeState.isDark)
      return themeState
    })

    expect(renderPasses[0]).toBe(true)
  })

  it('显式 light：第一次 render 的 isDark 就是 false（不受系统偏好影响）', () => {
    // 系统偏好是暗的，但用户显式选了 light
    window.matchMedia = vi.fn(() => createMockMediaQueryList(true))
    mockSettings.theme = 'light'

    const renderPasses: boolean[] = []

    renderHook(() => {
      const themeState = useThemeEnhanced()
      renderPasses.push(themeState.isDark)
      return themeState
    })

    expect(renderPasses[0]).toBe(false)
  })

  it('系统偏好 change 事件后 isDark 实时翻转（订阅仍然有效）', () => {
    let listener: ((event: MediaQueryListEvent) => void) | null = null
    window.matchMedia = vi.fn(() =>
      createMockMediaQueryList(false, (l) => {
        listener = l
      })
    )

    const { result } = renderHook(() => useThemeEnhanced())

    expect(result.current.isDark).toBe(false)

    // 模拟系统切换到暗色
    act(() => {
      listener?.({ matches: true } as MediaQueryListEvent)
    })

    expect(result.current.isDark).toBe(true)
    expect(result.current.systemPrefersDark).toBe(true)
  })
})

describe('useThemeEnhanced — SSR 安全（getServerSnapshot）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSettings.theme = 'system'
  })

  it('服务端渲染（无 matchMedia）不抛错，且不输出错误的暗色 class', () => {
    // 模拟 SSR：matchMedia 不存在
    const original = window.matchMedia
    // @ts-expect-error 故意删除以模拟 SSR 环境
    delete window.matchMedia

    try {
      const Probe = () => {
        const { isDark } = useThemeEnhanced()
        return createElement('div', { 'data-is-dark': String(isDark) })
      }

      const html = renderToString(createElement(Probe))
      expect(html).toContain('data-is-dark="false"')
    } finally {
      window.matchMedia = original
    }
  })
})
