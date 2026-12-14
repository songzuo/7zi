/**
 * @fileoverview T1124 — undo/redo 快捷键修饰键精确匹配回归测试
 * @description 覆盖 src/lib/undo-redo/index.ts 中 `matchesShortcut` 的缺陷修复：
 *              修复前 `ctrl+z` 不校验 shift/alt，用户按 `Ctrl+Shift+Z`（重做）时
 *              undo 分支抢先命中 → 按重做键变成撤销。
 *
 *              修复后语义：
 *              - 修饰键必须**精确匹配**：快捷键串里没写的修饰键（shift/alt）按下时一律失配；
 *              - `ctrl` / `cmd` / `meta` 归为同一组：命中时 ctrlKey 或 metaKey 任一为真即可；
 *              - key 与快捷键串大小写不敏感。
 *
 * 桩点边界（最小化）：只桩 `./manager` 的三个 hook，用可控假 store 驱动 canUndo/canRedo，
 * 被测 Hook 自身的快捷键匹配算法全真跑。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useMemo, useSyncExternalStore } from 'react'
import type { HistoryEntry } from '../types'

// ---------------------------------------------------------------------------
// 可控假 store
// ---------------------------------------------------------------------------

interface FakeState {
  history: HistoryEntry[]
  currentIndex: number
  canUndo: boolean
  canRedo: boolean
  isGrouping: boolean
}

const fake = vi.hoisted(() => {
  const initial: FakeState = {
    history: [],
    currentIndex: -1,
    canUndo: false,
    canRedo: false,
    isGrouping: false,
  }

  let state: FakeState = { ...initial }
  const listeners = new Set<() => void>()

  const emit = () => {
    listeners.forEach(l => l())
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  const getSnapshot = () => state

  const spies = {
    undo: vi.fn(),
    redo: vi.fn(),
    startGroup: vi.fn(),
    endGroup: vi.fn(),
  }

  const setState = (partial: Partial<FakeState>) => {
    state = { ...state, ...partial }
    emit()
  }

  const reset = () => {
    state = { ...initial }
    spies.undo.mockClear()
    spies.redo.mockClear()
    spies.startGroup.mockClear()
    spies.endGroup.mockClear()
    emit()
  }

  return { subscribe, getSnapshot, setState, reset, spies }
})

vi.mock('../manager', () => {
  const useFakeManager = () => {
    const state = useSyncExternalStore(fake.subscribe, fake.getSnapshot)
    return useMemo(
      () => ({
        undo: fake.spies.undo,
        redo: fake.spies.redo,
        startGroup: fake.spies.startGroup,
        endGroup: fake.spies.endGroup,
        history: state.history,
        currentIndex: state.currentIndex,
        isGrouping: state.isGrouping,
      }),
      [state]
    )
  }

  return {
    useUndoRedoManager: useFakeManager,
    useCanUndo: () => useSyncExternalStore(fake.subscribe, () => fake.getSnapshot().canUndo),
    useCanRedo: () => useSyncExternalStore(fake.subscribe, () => fake.getSnapshot().canRedo),
    // index.ts 里还 re-export 了这些名字，mock 工厂必须一并提供
    useHistory: () => useSyncExternalStore(fake.subscribe, () => fake.getSnapshot().history),
    useHistoryStats: () => useSyncExternalStore(fake.subscribe, () => ({})),
    useCurrentHistoryIndex: () =>
      useSyncExternalStore(fake.subscribe, () => fake.getSnapshot().currentIndex),
    usePastStatesCount: () => useSyncExternalStore(fake.subscribe, () => 0),
    useFutureStatesCount: () => useSyncExternalStore(fake.subscribe, () => 0),
    createHistoryEntry: () => ({
      id: 'fake',
      type: 'fake',
      description: 'fake',
      timestamp: new Date(0),
    }),
    pushOperation: () => undefined,
    executeOperation: <T,>(_t: string, _d: string, execute: () => T) => execute(),
  }
})

// 被测模块（必须在 mock 之后 import）
import { useUndoRedoShortcuts } from '../index'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

/** 构造一个可取消的原生 keydown 事件并派发到 window，返回事件对象以便断言 defaultPrevented */
function dispatchKey(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init })
  window.dispatchEvent(event)
  return event
}

/** 挂载快捷键 hook 并把 canUndo/canRedo 置为可选状态 */
function mountShortcuts(
  undoShortcut?: string | string[],
  redoShortcut?: string | string[],
  flags: { canUndo?: boolean; canRedo?: boolean } = {}
) {
  const view = renderHook(() => useUndoRedoShortcuts(undoShortcut, redoShortcut))
  act(() => {
    fake.setState({
      canUndo: flags.canUndo ?? true,
      canRedo: flags.canRedo ?? true,
    })
  })
  return view
}

beforeEach(() => {
  fake.reset()
})

// ===========================================================================
// 1. 基础命中行为（修复后仍应保持）
// ===========================================================================

describe('T1124 修饰键精确匹配 —— 基础命中', () => {
  it('Ctrl+Z 命中 undo', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
    expect(fake.spies.redo).not.toHaveBeenCalled()
  })

  it('Cmd+Z（metaKey）命中 undo —— ctrl/cmd 视为同一组修饰键', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'z', metaKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('Ctrl+Cmd+Z 仍命中 undo —— ctrl 或 meta 任一满足即可', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'z', ctrlKey: true, metaKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('快捷键串写成 cmd+z 时，Ctrl+Z 同样命中 —— ctrl/cmd 完全等价', () => {
    mountShortcuts('cmd+z')

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('快捷键串写成 meta+z 时，Meta+Z 命中 undo', () => {
    mountShortcuts('meta+z')

    dispatchKey({ key: 'z', metaKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('key 大小写不敏感：event.key 为 "Z" 仍命中 ctrl+z', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'Z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('快捷键串大小写不敏感："CTRL+Z" 仍命中', () => {
    mountShortcuts('CTRL+Z')

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })
})

// ===========================================================================
// 2. 核心缺陷：Ctrl+Shift+Z 不得命中 undo
// ===========================================================================

describe('T1124 核心缺陷 —— Ctrl+Shift+Z 不得触发撤销', () => {
  it('Ctrl+Shift+Z 不命中 undo（修复前会误触发撤销）', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('Ctrl+Shift+Z 在 undo/redo 双分支下落到 redo 分支 —— 按重做键不再变成撤销', () => {
    mountShortcuts('ctrl+z', 'ctrl+shift+z')

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
    expect(fake.spies.redo).toHaveBeenCalledTimes(1)
  })

  it('Ctrl+Shift+Z 命中时调用 preventDefault（重做确实被接管）', () => {
    mountShortcuts('ctrl+z', 'ctrl+shift+z')

    const event = dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(event.defaultPrevented).toBe(true)
  })

  it('Ctrl+Shift+Z 不命中 ctrl+z 时不调用 preventDefault（undo 分支不得吞事件）', () => {
    mountShortcuts('ctrl+z')

    const event = dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(event.defaultPrevented).toBe(false)
  })

  it('Cmd+Shift+Z 同样不命中 undo —— meta 路径与 ctrl 路径语义一致', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'z', metaKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('Ctrl+Shift+Z 事件只触发一次动作（redo），undo 与 redo 不会同时触发', () => {
    mountShortcuts('ctrl+z', 'ctrl+shift+z')

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
    expect(fake.spies.redo).toHaveBeenCalledTimes(1)
  })
})

// ===========================================================================
// 3. alt 修饰键同样必须精确匹配
// ===========================================================================

describe('T1124 alt 修饰键精确匹配', () => {
  it('Ctrl+Alt+Z 不命中 ctrl+z —— 快捷键串没写 alt 时按下 alt 必须失配', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'z', ctrlKey: true, altKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('Ctrl+Alt+Z 在双分支下不触发任何动作', () => {
    mountShortcuts('ctrl+z', 'ctrl+shift+z')

    dispatchKey({ key: 'z', ctrlKey: true, altKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
    expect(fake.spies.redo).not.toHaveBeenCalled()
  })

  it('Ctrl+Alt+Shift+Z 不命中 ctrl+z', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'z', ctrlKey: true, altKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('alt+z 需要按下 Alt 才命中', () => {
    mountShortcuts('alt+z')

    dispatchKey({ key: 'z' })
    expect(fake.spies.undo).not.toHaveBeenCalled()

    dispatchKey({ key: 'z', altKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('ctrl+alt+z 需同时按下 ctrl 与 alt 才命中', () => {
    mountShortcuts('ctrl+alt+z')

    dispatchKey({ key: 'z', ctrlKey: true })
    expect(fake.spies.undo).not.toHaveBeenCalled()

    dispatchKey({ key: 'z', altKey: true })
    expect(fake.spies.undo).not.toHaveBeenCalled()

    dispatchKey({ key: 'z', ctrlKey: true, altKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })
})

// ===========================================================================
// 4. shift 显式声明时的行为
// ===========================================================================

describe('T1124 显式声明 shift 的快捷键', () => {
  it('ctrl+shift+z 只在 shift 按下时命中', () => {
    mountShortcuts('ctrl+shift+z')

    dispatchKey({ key: 'z', ctrlKey: true })
    expect(fake.spies.undo).not.toHaveBeenCalled()

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('ctrl+shift+z 在同时按住 alt 时不得命中（alt 仍需精确匹配）', () => {
    mountShortcuts('ctrl+shift+z')

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true, altKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('单独的 shift+z 命中（快捷键串声明了 shift，未声明 ctrl 时不需要 ctrl）', () => {
    mountShortcuts('shift+z')

    dispatchKey({ key: 'z', shiftKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)

    dispatchKey({ key: 'z' })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })
})

// ===========================================================================
// 5. 无修饰键 / 数组形式等边界
// ===========================================================================

describe('T1124 无修饰键与数组形式边界', () => {
  it('快捷键串未声明修饰键时，shift/alt 必须未按下才命中（ctrl 仍按 ctrl-or-meta 处理）', () => {
    mountShortcuts('z')

    dispatchKey({ key: 'z', ctrlKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)

    dispatchKey({ key: 'z', shiftKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)

    dispatchKey({ key: 'z', altKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('数组形式：["ctrl+z", "ctrl+shift+z"] 中 Ctrl+Shift+Z 命中第二项', () => {
    mountShortcuts(['ctrl+z', 'ctrl+shift+z'])

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('数组形式：["ctrl+z", "ctrl+shift+z"] 中 Ctrl+Z 命中第一项', () => {
    mountShortcuts(['ctrl+z', 'ctrl+shift+z'])

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('数组形式下 Ctrl+Alt+Z 不命中任何一项', () => {
    mountShortcuts(['ctrl+z', 'meta+y'])

    dispatchKey({ key: 'z', ctrlKey: true, altKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('主键不匹配时即使修饰键全对也不命中', () => {
    mountShortcuts('ctrl+z')

    dispatchKey({ key: 'x', ctrlKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })
})
