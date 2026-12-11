/**
 * Keyboard Shortcuts Configuration
 *
 * Default shortcuts for the application. These can be customized by users.
 */

import type { KeyboardShortcut } from './shortcut-types'
function navigateTo(pathname: string): void {
  if (typeof window === 'undefined') return
  const seg = window.location.pathname.split('/')[1]
  const base = seg && /^[a-z]{2}$/.test(seg) ? seg : 'zh'
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- plain config module has no router hook; internal navigation fallback
  window.location.assign(`/${base}${pathname}`)
}


// Re-export types for backward compatibility
export type { KeyboardShortcut, ShortcutContext } from './shortcut-types'

/**
 * Default shortcuts configuration
 */
export const DEFAULT_SHORTCUTS: KeyboardShortcut[] = [
  // ========== GLOBAL SHORTCUTS ==========
  {
    id: 'global.command-palette',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'k',
    context: 'global',
    ctrl: true,
    meta: true, // Cmd on macOS
    description: 'Open command palette',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'global.search',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: '/',
    context: 'global',
    description: 'Open search',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'global.escape',
    key: 'Escape',
    context: 'global',
    description: 'Close modal/dropdown',
    category: 'ui',
    action: () => {
        // TODO: 待实现 — 对应功能落地后在此接入真实 action
        void import('@/stores/uiStore').then(m => m.useUIStore.getState().closeAllModals())
      },
  },
  {
    id: 'global.help',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: '?',
    context: 'global',
    shift: true,
    description: 'Show keyboard shortcuts help',
    category: 'help',
    action: () => undefined,
  },
  {
    id: 'global.focus-search',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'f',
    context: 'global',
    ctrl: true,
    description: 'Focus search input',
    category: 'navigation',
    action: () => undefined,
  },

  // ========== DASHBOARD SHORTCUTS ==========
  {
    id: 'dashboard.go-tasks',
    key: 'g',
    context: 'dashboard',
    shift: true,
    description: 'Go to tasks (g + t)',
    category: 'navigation',
    action: () => {
        // TODO: 待实现 — 对应功能落地后在此接入真实 action
        navigateTo('/tasks')
      },
  },
  {
    id: 'dashboard.go-calendar',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'c',
    context: 'dashboard',
    shift: true,
    description: 'Go to calendar (g + c)',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'dashboard.go-settings',
    key: 's',
    context: 'dashboard',
    shift: true,
    description: 'Go to settings (g + s)',
    category: 'navigation',
    action: () => {
        // TODO: 待实现 — 对应功能落地后在此接入真实 action
        navigateTo('/settings')
      },
  },
  {
    id: 'dashboard.go-notifications',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'n',
    context: 'dashboard',
    shift: true,
    description: 'Go to notifications (g + n)',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'dashboard.refresh',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'r',
    context: 'dashboard',
    description: 'Refresh dashboard',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'dashboard.new-task',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'n',
    context: 'dashboard',
    description: 'Create new task',
    category: 'actions',
    action: () => undefined,
  },

  // ========== TASKS SHORTCUTS ==========
  {
    id: 'tasks.new-task',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'c',
    context: 'tasks',
    description: 'Create new task',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'tasks.edit-task',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'e',
    context: 'tasks',
    description: 'Edit selected task',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'tasks.delete-task',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'Backspace',
    context: 'tasks',
    description: 'Delete selected task',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'tasks.archive-task',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'a',
    context: 'tasks',
    description: 'Archive selected task',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'tasks.complete-task',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'Enter',
    context: 'tasks',
    description: 'Toggle task completion',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'tasks.up',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'ArrowUp',
    context: 'tasks',
    description: 'Move to previous task',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'tasks.down',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'ArrowDown',
    context: 'tasks',
    description: 'Move to next task',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'tasks.select-all',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'a',
    context: 'tasks',
    ctrl: true,
    description: 'Select all tasks',
    category: 'actions',
    action: () => undefined,
  },

  // ========== EDITOR SHORTCUTS ==========
  {
    id: 'editor.save',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 's',
    context: 'editor',
    ctrl: true,
    meta: true,
    description: 'Save content',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'editor.bold',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'b',
    context: 'editor',
    ctrl: true,
    meta: true,
    description: 'Bold text',
    category: 'formatting',
    action: () => undefined,
  },
  {
    id: 'editor.italic',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'i',
    context: 'editor',
    ctrl: true,
    meta: true,
    description: 'Italic text',
    category: 'formatting',
    action: () => undefined,
  },
  {
    id: 'editor.underline',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'u',
    context: 'editor',
    ctrl: true,
    meta: true,
    description: 'Underline text',
    category: 'formatting',
    action: () => undefined,
  },
  {
    id: 'editor.undo',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'z',
    context: 'editor',
    ctrl: true,
    meta: true,
    description: 'Undo',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'editor.redo',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'z',
    context: 'editor',
    ctrl: true,
    shift: true,
    meta: true,
    description: 'Redo',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'editor.fullscreen',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'f',
    context: 'editor',
    ctrl: true,
    meta: true,
    description: 'Toggle fullscreen',
    category: 'ui',
    action: () => undefined,
  },

  // ========== CALENDAR SHORTCUTS ==========
  {
    id: 'calendar.today',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 't',
    context: 'calendar',
    description: 'Go to today',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'calendar.day-view',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'd',
    context: 'calendar',
    description: 'Switch to day view',
    category: 'ui',
    action: () => undefined,
  },
  {
    id: 'calendar.week-view',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'w',
    context: 'calendar',
    description: 'Switch to week view',
    category: 'ui',
    action: () => undefined,
  },
  {
    id: 'calendar.month-view',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'm',
    context: 'calendar',
    description: 'Switch to month view',
    category: 'ui',
    action: () => undefined,
  },
  {
    id: 'calendar.new-event',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'n',
    context: 'calendar',
    description: 'Create new event',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'calendar.previous',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'ArrowLeft',
    context: 'calendar',
    description: 'Previous period',
    category: 'navigation',
    action: () => undefined,
  },
  {
    id: 'calendar.next',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'ArrowRight',
    context: 'calendar',
    description: 'Next period',
    category: 'navigation',
    action: () => undefined,
  },

  // ========== NOTIFICATIONS SHORTCUTS ==========
  {
    id: 'notifications.mark-read',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'r',
    context: 'notifications',
    description: 'Mark as read',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'notifications.mark-all-read',
    key: 'a',
    context: 'notifications',
    shift: true,
    description: 'Mark all as read',
    category: 'actions',
    action: () => {
        // TODO: 待实现 — 对应功能落地后在此接入真实 action
        void import('@/lib/notifications/store').then(m => m.useNotificationStore.getState().markAllAsRead())
      },
  },
  {
    id: 'notifications.delete',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 'Delete',
    context: 'notifications',
    description: 'Delete notification',
    category: 'actions',
    action: () => undefined,
  },

  // ========== SETTINGS SHORTCUTS ==========
  {
    id: 'settings.save',
    // TODO: 待实现 — 对应功能尚未实现，暂未启用
    enabled: false,
    key: 's',
    context: 'settings',
    ctrl: true,
    description: 'Save settings',
    category: 'actions',
    action: () => undefined,
  },
  {
    id: 'settings.reset',
    key: 'r',
    context: 'settings',
    shift: true,
    description: 'Reset to defaults',
    category: 'actions',
    action: () => {
        // TODO: 待实现 — 对应功能落地后在此接入真实 action
        void import('@/stores/preferencesStore').then(m => m.usePreferencesStore.getState().resetSettings())
      },
  },
]

/**
 * Shortcut categories for organizing shortcuts in the help panel
 */
export const SHORTCUT_CATEGORIES: Record<string, string> = {
  navigation: 'Navigation',
  actions: 'Actions',
  ui: 'UI Controls',
  formatting: 'Text Formatting',
  help: 'Help',
}

/**
 * Platform-specific modifier keys
 */
export const MODIFIER_KEYS = {
  ctrl: 'Ctrl',
  meta: 'Cmd', // macOS
  alt: 'Alt',
  shift: 'Shift',
}

/**
 * Get display string for a shortcut key
 */
export function getShortcutDisplayText(shortcut: KeyboardShortcut): string {
  const parts: string[] = []

  if (shortcut.ctrl) parts.push(MODIFIER_KEYS.ctrl)
  if (shortcut.meta) parts.push(MODIFIER_KEYS.meta)
  if (shortcut.alt) parts.push(MODIFIER_KEYS.alt)
  if (shortcut.shift) parts.push(MODIFIER_KEYS.shift)

  // Format special keys
  const keyDisplay =
    {
      ' ': 'Space',
      ArrowUp: '↑',
      ArrowDown: '↓',
      ArrowLeft: '←',
      ArrowRight: '→',
      Enter: '↵',
      Escape: 'Esc',
      Backspace: '⌫',
      Delete: '⌦',
    }[shortcut.key] || shortcut.key.toUpperCase()

  parts.push(keyDisplay)

  return parts.join(' + ')
}

/**
 * Default user customizations (empty)
 */
export const DEFAULT_USER_SHORTCUTS: Record<string, Partial<KeyboardShortcut>> = {}
