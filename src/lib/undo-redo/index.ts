/**
 * @fileoverview Undo-Redo System
 * @description A complete undo-redo history system for Zustand stores
 */

// ============================================================================
// Types
// ============================================================================

export type {
  HistoryEntry,
  HistoryConfig,
  HistoryState,
  UndoRedoState,
  UndoRedoAction,
  HistoryGroup,
  HistoryExport,
  HistoryStatistics,
  UndoRedoEvent,
  UndoRedoListener,
  UndoRedoMiddlewareConfig,
} from './types'

// ============================================================================
// Middleware
// ============================================================================

export { undoRedo, undoRedoImpl } from './middleware'

export type { UndoRedoStoreActions } from './middleware'

// ============================================================================
// Manager
// ============================================================================

export {
  useUndoRedoManager,
  useCanUndo,
  useCanRedo,
  useHistory,
  useHistoryStats,
  useCurrentHistoryIndex,
  usePastStatesCount,
  useFutureStatesCount,
  createHistoryEntry,
  pushOperation,
  executeOperation,
} from './manager'

// ============================================================================
// React Hooks (for backward compatibility)
// ============================================================================

import { useCallback, useEffect, useRef } from 'react'
import { useUndoRedoManager, useCanUndo, useCanRedo } from './manager'

/**
 * Hook for undo/redo operations
 */
export function useUndoRedo() {
  const manager = useUndoRedoManager()
  const canUndo = useCanUndo()
  const canRedo = useCanRedo()

  const undo = useCallback(() => {
    manager.undo()
  }, [manager])

  const redo = useCallback(() => {
    manager.redo()
  }, [manager])

  return {
    undo,
    redo,
    canUndo,
    canRedo,
    history: manager.history,
    currentIndex: manager.currentIndex,
  }
}

/**
 * Hook for operation grouping
 */
export function useUndoRedoGroup() {
  const manager = useUndoRedoManager()
  const groupRef = useRef<string | null>(null)

  const startGroup = useCallback(() => {
    manager.startGroup()
    groupRef.current = crypto.randomUUID()
  }, [manager])

  const endGroup = useCallback(
    (description?: string) => {
      if (!groupRef.current) return
      manager.endGroup(description || 'Grouped operations')
      groupRef.current = null
    },
    [manager]
  )

  const executeInGroup = useCallback(
    <T>(operations: Array<() => T>, description?: string): T[] => {
      startGroup()
      try {
        const results = operations.map(op => op())
        return results
      } finally {
        endGroup(description)
      }
    },
    [startGroup, endGroup]
  )

  return {
    startGroup,
    endGroup,
    executeInGroup,
    isGrouping: manager.isGrouping,
  }
}

/**
 * Hook for keyboard shortcuts
 */
export function useUndoRedoShortcuts(
  undoShortcut?: string | string[],
  redoShortcut?: string | string[]
) {
  const { undo, redo, canUndo, canRedo } = useUndoRedo()

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      // Check for undo
      if (canUndo && undoShortcut) {
        const shortcuts = Array.isArray(undoShortcut) ? undoShortcut : [undoShortcut]
        const isUndo = shortcuts.some(shortcut => matchesShortcut(event, shortcut))
        if (isUndo) {
          event.preventDefault()
          undo()
          return
        }
      }

      // Check for redo
      if (canRedo && redoShortcut) {
        const shortcuts = Array.isArray(redoShortcut) ? redoShortcut : [redoShortcut]
        const isRedo = shortcuts.some(shortcut => matchesShortcut(event, shortcut))
        if (isRedo) {
          event.preventDefault()
          redo()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [undo, redo, canUndo, canRedo, undoShortcut, redoShortcut])
}

/**
 * Parse and match a keyboard shortcut
 *
 * `shift` / `alt` 修饰键必须**精确匹配**：快捷键串里没写出来的修饰键，
 * 在事件里被按下时一律失配。例如 `ctrl+z` 要求 `shiftKey === false` 且 `altKey === false`，
 * 否则用户按 `Ctrl+Shift+Z`（重做）时会被撤销分支抢先命中。
 *
 * `ctrl` / `cmd` / `meta` 视为同一组修饰键（跨平台）：快捷键串声明了它们时，
 * `ctrlKey` 或 `metaKey` 任一为真即可命中。
 */
function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.toLowerCase().split('+')
  const key = parts.pop()
  const modifiers = parts

  // ctrl / cmd / meta 归为同一组：按下 ctrl 或 meta 任一即可
  const wantsCtrl =
    modifiers.includes('ctrl') || modifiers.includes('cmd') || modifiers.includes('meta')
  if (wantsCtrl && !event.ctrlKey && !event.metaKey) return false

  // shift / alt 精确匹配：没写就不能被按下
  if (modifiers.includes('shift') !== event.shiftKey) return false
  if (modifiers.includes('alt') !== event.altKey) return false

  // Check key
  if (key && event.key.toLowerCase() !== key) return false

  return true
}
