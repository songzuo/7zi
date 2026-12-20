'use client'

/**
 * useThemeEnhanced Hook
 *
 * Enhanced theme management hook that provides:
 * - Theme state (light/dark/system)
 * - Computed isDark state
 * - Theme switching methods
 * - System preference detection
 * - Theme persistence in localStorage
 *
 * This hook now integrates with preferencesStore (Zustand) for unified state management.
 */

import { useCallback, useState, useSyncExternalStore } from 'react'
import type { Theme } from '@/stores/preferencesStore'
import { useTheme as useThemeFromStore } from '@/stores/preferencesStore'

export interface UseThemeEnhancedReturn {
  /** Current theme value */
  theme: Theme
  /** Whether dark mode is currently active */
  isDark: boolean
  /** System preference for dark mode */
  systemPrefersDark: boolean
  /** Set theme to specific value */
  setTheme: (theme: Theme) => void
  /** Toggle between light and dark (ignores system) */
  toggleTheme: () => void
  /** Cycle through light → dark → system */
  cycleTheme: () => void
  /** Reset theme to system preference */
  resetTheme: () => void
}

/** 系统暗色偏好的媒体查询 */
const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)'

/**
 * 读取当前系统的暗色偏好。
 *
 * SSR / 非浏览器环境（以及 matchMedia 不可用时）一律返回 false。
 */
function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia(DARK_MEDIA_QUERY).matches
  } catch {
    return false
  }
}

// ============================================================================
// 系统偏好外部存储（useSyncExternalStore 三件套）
// ============================================================================
//
// 之前的实现是 `useState(readSystemPrefersDark)` + `useEffect` 里同步
// `setSystemPrefersDark(mediaQuery.matches)`：
//
// 1. eslint react-hooks/set-state-in-effect —— 在 effect 里同步 setState，
//    会凭空多一次渲染；
// 2. 更本质的问题：effect 里那次同步 setState 是**冗余**的 —— 初始值已经
//    用惰性初始化同步拿到了 matchMedia 真值（首帧正确），effect 里再 set
//    一次同值只是徒增渲染机会；若此时 matchMedia 结果已变，就变成
//    「先错后对」= 主题闪烁。
//
// 现在改成「每个 hook 实例一个外部存储」+ useSyncExternalStore：
// - getSnapshot：首帧**同步**返回 matchMedia 当前值（首帧 isDark 依然正确，
//   不回退 R296-B 修过的行为），且同一轮渲染内返回稳定值；
// - subscribe：监听 matchMedia 的 change 事件，系统偏好变化时实时更新；
// - getServerSnapshot：SSR / hydration 期间返回 false，无浏览器访问，
//   也不会在服务端渲染出与环境不一致的 class。
//
// 之所以做成 per-hook 实例（而不是模块级单例）：模块级共享的可变快照
// 会在多实例 / 多测试之间串味 —— useSyncExternalStore 的 subscribe 在
// 渲染**之后**的 effect 里才执行，第一个渲染周期里读到的快照可能来自
// 上一次挂载。每个实例自带快照，互不干扰。

interface SystemPreferenceStore {
  getSnapshot: () => boolean
  getServerSnapshot: () => boolean
  subscribe: (onStoreChange: () => void) => () => void
}

/**
 * 创建一个「系统暗色偏好」的外部存储。
 */
function createSystemPreferenceStore(): SystemPreferenceStore {
  // 惰性初值：创建即读一次 matchMedia —— 首帧正确性的关键。
  let snapshot = readSystemPrefersDark()
  let mediaQuery: MediaQueryList | null = null
  const listeners = new Set<() => void>()

  const handleChange = (event: MediaQueryListEvent): void => {
    // change 事件自带权威的 matches 值（真实浏览器里 mediaQuery.matches
    // 也会同步更新，两条路径结果一致；测试桩往往只更新事件值）。
    snapshot = event.matches
    listeners.forEach((listener) => listener())
  }

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => false,
    subscribe: (onStoreChange: () => void) => {
      listeners.add(onStoreChange)

      if (mediaQuery === null && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        mediaQuery = window.matchMedia(DARK_MEDIA_QUERY)
        mediaQuery.addEventListener('change', handleChange)

        // 渲染与订阅之间系统偏好可能变了 —— 订阅时再对齐一次并通知。
        const current = readSystemPrefersDark()
        if (current !== snapshot) {
          snapshot = current
          onStoreChange()
        }
      }

      return () => {
        listeners.delete(onStoreChange)
        if (listeners.size === 0 && mediaQuery !== null) {
          mediaQuery.removeEventListener('change', handleChange)
          mediaQuery = null
        }
      }
    },
  }
}

export function useThemeEnhanced(): UseThemeEnhancedReturn {
  const { theme, setTheme: setStoreTheme, toggleTheme } = useThemeFromStore()

  // 每个 hook 实例一个外部存储（惰性初始化，只创建一次）。
  const [preferenceStore] = useState(createSystemPreferenceStore)

  // 订阅系统暗色偏好。
  //
  // 首帧同步拿到 matchMedia 当前值（不依赖 effect），
  // 因此 theme='system' 且系统偏好为暗色时，**首次渲染 isDark 即为 true**，
  // 不会出现「先错后对」的主题闪烁。
  const systemPrefersDark = useSyncExternalStore(
    preferenceStore.subscribe,
    preferenceStore.getSnapshot,
    preferenceStore.getServerSnapshot
  )

  // isDark 必须**实时推导**，不能用 store 里的快照。
  //
  // 快照的问题：store 的 isDark 只在 setTheme / hydrate 时算一次。
  // 当 theme === 'system' 时，它取决于 window.matchMedia 的**当前**结果 ——
  // 而快照是过期的（系统偏好变了、或 hydrate 发生在 matchMedia mock 之前）。
  //
  // 本 hook 自己就在实时跟踪 systemPrefersDark（useSyncExternalStore + change 事件），
  // 所以直接用它推导：theme='system' 时跟随系统偏好，否则跟随显式主题。
  const effectiveIsDark = theme === 'system' ? systemPrefersDark : theme === 'dark'

  // Cycle through themes
  const cycleTheme = useCallback(() => {
    const themes: Theme[] = ['light', 'dark', 'system']
    const currentIndex = themes.indexOf(theme)
    const nextIndex = (currentIndex + 1) % themes.length
    setStoreTheme(themes[nextIndex])
  }, [theme, setStoreTheme])

  // Reset to system
  const resetTheme = useCallback(() => {
    setStoreTheme('system')
  }, [setStoreTheme])

  return {
    theme,
    isDark: effectiveIsDark,
    systemPrefersDark,
    setTheme: setStoreTheme,
    toggleTheme,
    cycleTheme,
    resetTheme,
  }
}

/**
 * Convenience hook that only returns the values needed by most components
 */
export function useThemeSimple() {
  const { theme, isDark, setTheme, toggleTheme } = useThemeEnhanced()
  return { theme, isDark, setTheme, toggleTheme }
}
