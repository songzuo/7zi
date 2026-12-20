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

import { useCallback, useEffect, useState } from 'react'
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

/**
 * 读取当前系统的暗色偏好。
 *
 * SSR / 非浏览器环境（以及 matchMedia 不可用时）一律返回 false。
 */
function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia !== 'function') return false
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return false
  }
}

export function useThemeEnhanced(): UseThemeEnhancedReturn {
  const { theme, setTheme: setStoreTheme, toggleTheme } = useThemeFromStore()

  // 初始值必须**同步**来自 matchMedia，不能等微任务。
  //
  // 之前用 `useState(false)` + `queueMicrotask(() => setSystemPrefersDark(matches))`：
  // 首个渲染（以及紧随其后的同步断言）拿到的永远是 false，
  // 于是 theme='system' 且系统偏好为暗色时，isDark 会**先错后对** ——
  // 短暂渲染成亮色，属于真实的生产缺陷（主题闪烁 / 首屏 class 错误），
  // 不只是测试写法问题。
  //
  // 用惰性初始化（lazy initializer）一次性拿到真值：首次渲染即正确。
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(readSystemPrefersDark)

  // Track system preference changes
  // Note: The store also listens for system theme changes when theme is 'system'
  // This hook's state is kept for backward compatibility and direct access
  useEffect(() => {
    if (typeof window === 'undefined') return

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')

    // 同步对齐一次（SSR 落地 / matchMedia 结果变化时的兜底）。
    // 值相同时 React 会自行 bail out，不会产生多余渲染。
    setSystemPrefersDark(mediaQuery.matches)

    const handler = (e: MediaQueryListEvent) => {
      setSystemPrefersDark(e.matches)
    }

    mediaQuery.addEventListener('change', handler)
    return () => mediaQuery.removeEventListener('change', handler)
  }, [])

  // isDark 必须**实时推导**，不能用 store 里的快照。
  //
  // 快照的问题：store 的 isDark 只在 setTheme / hydrate 时算一次。
  // 当 theme === 'system' 时，它取决于 window.matchMedia 的**当前**结果 ——
  // 而快照是过期的（系统偏好变了、或 hydrate 发生在 matchMedia mock 之前）。
  //
  // 本 hook 自己就在实时跟踪 systemPrefersDark（useEffect + change 事件），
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
