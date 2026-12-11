/**
 * @fileoverview UndoRedo Component
 * @description A button group for undo/redo functionality with keyboard shortcuts
 */

'use client'

import { Undo2, Redo2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Tooltip } from '@/components/ui/Tooltip'
import { useUndoRedo } from '@/lib/undo-redo'
import { cn } from '@/lib/utils'

// ============================================================================
// Props
// ============================================================================

export interface UndoRedoProps {
  /**
   * Additional CSS classes
   */
  className?: string

  /**
   * Enable keyboard shortcuts (Ctrl+Z / Ctrl+Y)
   * @default true
   */
  enableShortcuts?: boolean

  /**
   * Custom keyboard shortcuts
   */
  undoShortcut?: string | string[]
  redoShortcut?: string | string[]

  /**
   * Show tooltips
   * @default true
   */
  showTooltips?: boolean

  /**
   * Button size
   * @default 'md'
   */
  size?: 'sm' | 'md' | 'lg'

  /**
   * Button variant
   * @default 'outline'
   */
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'link'

  /**
   * Orientation
   * @default 'horizontal'
   */
  orientation?: 'horizontal' | 'vertical'

  /**
   * Show history count badge
   * @default true
   */
  showCount?: boolean

  /**
   * Custom labels
   */
  labels?: {
    undo?: string
    redo?: string
  }
}

// ============================================================================
// Component
// ============================================================================

export function UndoRedo({
  className,
  enableShortcuts: _enableShortcuts = true,
  undoShortcut: _undoShortcut = ['Ctrl+Z', 'Cmd+Z'],
  redoShortcut: _redoShortcut = ['Ctrl+Y', 'Cmd+Shift+Z'],
  showTooltips = true,
  size = 'md',
  variant = 'outline',
  orientation = 'horizontal',
  showCount = true,
  labels,
}: UndoRedoProps) {
  const { undo, redo, canUndo, canRedo, history, currentIndex } = useUndoRedo()

  // Calculate history counts
  const pastCount = currentIndex + 1
  const futureCount = history.length - currentIndex - 1

  const content = (
    <div
      className={cn('flex items-center gap-1', orientation === 'vertical' && 'flex-col', className)}
    >
      {/* Undo Button */}
      <Tooltip content={showTooltips ? labels?.undo || '撤销' : undefined}>
        <Button
          variant={variant}
          size={size}
          onClick={undo}
          disabled={!canUndo}
          className="relative"
        >
          <Undo2 className="h-4 w-4" />
          {showCount && canUndo && (
            <span className="bg-primary text-primary-foreground absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full text-[10px]">
              {pastCount}
            </span>
          )}
        </Button>
      </Tooltip>

      {/* Redo Button */}
      <Tooltip content={showTooltips ? labels?.redo || '重做' : undefined}>
        <Button
          variant={variant}
          size={size}
          onClick={redo}
          disabled={!canRedo}
          className="relative"
        >
          <Redo2 className="h-4 w-4" />
          {showCount && canRedo && (
            <span className="bg-primary text-primary-foreground absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full text-[10px]">
              {futureCount}
            </span>
          )}
        </Button>
      </Tooltip>
    </div>
  )

  return content
}

// ============================================================================
// Shortcut Indicator Component
// ============================================================================

export interface UndoRedoShortcutsProps {
  className?: string
  shortcuts?: {
    undo?: string | string[]
    redo?: string | string[]
  }
}

export function UndoRedoShortcuts({ className, shortcuts }: UndoRedoShortcutsProps) {
  const defaultUndo = ['Ctrl+Z', 'Cmd+Z']
  const defaultRedo = ['Ctrl+Y', 'Cmd+Shift+Z']

  // shortcuts 允许单个字符串：必须先归一化为数组再取 [0]，
  // 否则字符串的 [0] 只会取到第一个字符（如 'Alt+U' -> 'A'）。
  const undo = (
    shortcuts?.undo
      ? Array.isArray(shortcuts.undo)
        ? shortcuts.undo
        : [shortcuts.undo]
      : defaultUndo
  ) as string[]
  const redo = (
    shortcuts?.redo
      ? Array.isArray(shortcuts.redo)
        ? shortcuts.redo
        : [shortcuts.redo]
      : defaultRedo
  ) as string[]

  return (
    <div className={cn('text-muted-foreground flex gap-4 text-xs', className)}>
      <span className="flex items-center gap-1">
        <kbd className="bg-muted rounded border px-1.5 py-0.5 font-mono">{undo[0]}</kbd>
        <span>撤销</span>
      </span>
      <span className="flex items-center gap-1">
        <kbd className="bg-muted rounded border px-1.5 py-0.5 font-mono">{redo[0]}</kbd>
        <span>重做</span>
      </span>
    </div>
  )
}
