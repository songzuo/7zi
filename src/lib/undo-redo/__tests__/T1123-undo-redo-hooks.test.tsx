/**
 * @fileoverview T1123 — undo/redo React Hooks 直测
 * @description 覆盖 src/lib/undo-redo/index.ts 导出的 3 个 Hook：
 *              useUndoRedo / useUndoRedoGroup / useUndoRedoShortcuts。
 *
 * 桩点边界（最小化）：只桩 `./manager` 的 useUndoRedoManager / useCanUndo / useCanRedo，
 * 用一个可控的假 store（useSyncExternalStore 驱动）代替 zustand store，
 * 被测 Hook 自身的全部逻辑（useCallback 依赖、groupRef 状态机、快捷键匹配算法）全真跑。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { fireEvent } from '@testing-library/react'
import { useMemo, useSyncExternalStore } from 'react'
import type { HistoryEntry } from '../types'

// ---------------------------------------------------------------------------
// 可控假 store（挂在 vi.hoisted 里，避免 vitest mock 工厂的提升问题）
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
  /** 调用日志：用于锁定 startGroup → op → endGroup 的顺序 */
  const calls: string[] = []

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
    undo: vi.fn(() => {
      calls.push('undo')
    }),
    redo: vi.fn(() => {
      calls.push('redo')
    }),
    startGroup: vi.fn(() => {
      calls.push('startGroup')
    }),
    endGroup: vi.fn((_description: string) => {
      calls.push('endGroup')
    }),
  }

  const setState = (partial: Partial<FakeState>) => {
    state = { ...state, ...partial }
    emit()
  }

  const reset = () => {
    state = { ...initial }
    calls.length = 0
    spies.undo.mockClear()
    spies.redo.mockClear()
    spies.startGroup.mockClear()
    spies.endGroup.mockClear()
    emit()
  }

  return { subscribe, getSnapshot, setState, reset, spies, calls }
})

vi.mock('../manager', () => {
  /** 假 manager：方法用 spy 记录，数据字段来自可变的假 state */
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
    // index.ts 里还 re-export 了这些名字，mock 工厂必须一并提供，
    // 否则 re-export 会拿到 undefined（ESM 具名导出缺失）。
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
import { useUndoRedo, useUndoRedoGroup, useUndoRedoShortcuts } from '../index'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

const makeEntry = (description: string): HistoryEntry => ({
  id: `id-${description}`,
  type: 'update',
  description,
  timestamp: new Date('2026-01-01T00:00:00.000Z'),
})

/** 构造一个可取消的原生 keydown 事件并派发到 window，返回事件对象以便断言 defaultPrevented */
function dispatchKey(init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { cancelable: true, bubbles: true, ...init })
  window.dispatchEvent(event)
  return event
}

beforeEach(() => {
  fake.reset()
})

// ===========================================================================
// useUndoRedo
// ===========================================================================

describe('useUndoRedo', () => {
  it('返回完整的结果形状（undo/redo/canUndo/canRedo/history/currentIndex）', () => {
    const { result } = renderHook(() => useUndoRedo())

    expect(typeof result.current.undo).toBe('function')
    expect(typeof result.current.redo).toBe('function')
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canRedo).toBe(false)
    expect(result.current.history).toEqual([])
    expect(result.current.currentIndex).toBe(-1)
  })

  it('调用 undo() 会转发到 manager.undo()', () => {
    const { result } = renderHook(() => useUndoRedo())

    act(() => {
      result.current.undo()
    })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
    expect(fake.spies.redo).not.toHaveBeenCalled()
  })

  it('调用 redo() 会转发到 manager.redo()', () => {
    const { result } = renderHook(() => useUndoRedo())

    act(() => {
      result.current.redo()
    })

    expect(fake.spies.redo).toHaveBeenCalledTimes(1)
    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('canUndo / canRedo 透传 manager 的当前状态', () => {
    const { result } = renderHook(() => useUndoRedo())

    act(() => {
      fake.setState({ canUndo: true, canRedo: false })
    })

    expect(result.current.canUndo).toBe(true)
    expect(result.current.canRedo).toBe(false)
  })

  it('history 透传 manager.history 的引用', () => {
    const entry = makeEntry('a')
    const { result } = renderHook(() => useUndoRedo())

    act(() => {
      fake.setState({ history: [entry], currentIndex: 0 })
    })

    expect(result.current.history).toHaveLength(1)
    expect(result.current.history[0].description).toBe('a')
    expect(result.current.currentIndex).toBe(0)
  })

  it('manager 状态变化后重渲染，返回值随之更新（canUndo false → true）', () => {
    const { result } = renderHook(() => useUndoRedo())

    expect(result.current.canUndo).toBe(false)

    act(() => {
      fake.setState({ canUndo: true, currentIndex: 3 })
    })

    expect(result.current.canUndo).toBe(true)
    expect(result.current.currentIndex).toBe(3)
  })

  it('manager 状态变化后重渲染，canRedo / history 同步更新', () => {
    const { result } = renderHook(() => useUndoRedo())

    act(() => {
      fake.setState({
        canRedo: true,
        history: [makeEntry('x'), makeEntry('y')],
        currentIndex: 1,
      })
    })

    expect(result.current.canRedo).toBe(true)
    expect(result.current.history).toHaveLength(2)
    expect(result.current.currentIndex).toBe(1)
  })

  it('manager 未变化时 undo / redo 回调引用保持稳定（useCallback 依赖 [manager]）', () => {
    const { result, rerender } = renderHook(() => useUndoRedo())
    const firstUndo = result.current.undo
    const firstRedo = result.current.redo

    rerender()

    expect(result.current.undo).toBe(firstUndo)
    expect(result.current.redo).toBe(firstRedo)
  })
})

// ===========================================================================
// useUndoRedoGroup
// ===========================================================================

describe('useUndoRedoGroup', () => {
  it('startGroup() 调用 manager.startGroup()', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.startGroup()
    })

    expect(fake.spies.startGroup).toHaveBeenCalledTimes(1)
  })

  it('endGroup() 在未 startGroup() 时是 no-op —— 不会调用 manager.endGroup（真实怪癖）', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.endGroup('随便写个描述')
    })

    expect(fake.spies.endGroup).not.toHaveBeenCalled()
  })

  it('endGroup("描述") 透传描述给 manager.endGroup', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.startGroup()
    })
    act(() => {
      result.current.endGroup('批量改名')
    })

    expect(fake.spies.endGroup).toHaveBeenCalledTimes(1)
    expect(fake.spies.endGroup).toHaveBeenCalledWith('批量改名')
  })

  it('endGroup() 无参时使用默认文案 "Grouped operations"', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.startGroup()
    })
    act(() => {
      result.current.endGroup()
    })

    expect(fake.spies.endGroup).toHaveBeenCalledWith('Grouped operations')
  })

  it('endGroup("") 空串被回退为默认文案（description || 默认值，真实怪癖）', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.startGroup()
    })
    act(() => {
      result.current.endGroup('')
    })

    expect(fake.spies.endGroup).toHaveBeenCalledWith('Grouped operations')
  })

  it('endGroup() 之后 groupRef 被清空，二次 endGroup() 又是 no-op', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.startGroup()
    })
    act(() => {
      result.current.endGroup('第一次')
    })
    act(() => {
      result.current.endGroup('第二次')
    })

    expect(fake.spies.endGroup).toHaveBeenCalledTimes(1)
    expect(fake.spies.endGroup).toHaveBeenCalledWith('第一次')
  })

  it('executeInGroup([op1, op2]) 按顺序执行并返回结果数组', () => {
    const order: string[] = []
    const { result } = renderHook(() => useUndoRedoGroup())

    let returned: number[] = []
    act(() => {
      returned = result.current.executeInGroup<number>([
        () => {
          order.push('op1')
          return 1
        },
        () => {
          order.push('op2')
          return 2
        },
      ])
    })

    expect(order).toEqual(['op1', 'op2'])
    expect(returned).toEqual([1, 2])
  })

  it('executeInGroup 的调用顺序锁定为 startGroup → op → endGroup', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.executeInGroup<number>([
        () => {
          fake.calls.push('op1')
          return 1
        },
        () => {
          fake.calls.push('op2')
          return 2
        },
      ])
    })

    expect(fake.calls).toEqual(['startGroup', 'op1', 'op2', 'endGroup'])
  })

  it('executeInGroup 的描述透传给 manager.endGroup', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.executeInGroup<number>([() => 1], '整批提交')
    })

    expect(fake.spies.endGroup).toHaveBeenCalledWith('整批提交')
  })

  it('executeInGroup 无描述时 endGroup 收到默认文案', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    act(() => {
      result.current.executeInGroup<number>([() => 1])
    })

    expect(fake.spies.endGroup).toHaveBeenCalledWith('Grouped operations')
  })

  it('executeInGroup 传空数组时仍会 startGroup + endGroup，返回空数组', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    let returned: number[] = []
    act(() => {
      returned = result.current.executeInGroup<number>([])
    })

    expect(returned).toEqual([])
    expect(fake.spies.startGroup).toHaveBeenCalledTimes(1)
    expect(fake.spies.endGroup).toHaveBeenCalledTimes(1)
  })

  it('executeInGroup 中 op 抛异常时，异常向外传播', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    expect(() => {
      act(() => {
        result.current.executeInGroup<number>([
          () => 1,
          () => {
            throw new Error('boom')
          },
        ])
      })
    }).toThrow('boom')
  })

  it('executeInGroup 中 op 抛异常时，endGroup 仍被调用（finally 语义）', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    expect(() => {
      act(() => {
        result.current.executeInGroup<number>([
          () => {
            throw new Error('boom')
          },
        ])
      })
    }).toThrow('boom')

    expect(fake.spies.startGroup).toHaveBeenCalledTimes(1)
    expect(fake.spies.endGroup).toHaveBeenCalledTimes(1)
  })

  it('op 抛异常后 groupRef 已被清空，后续 endGroup() 是 no-op', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    expect(() => {
      act(() => {
        result.current.executeInGroup<number>([
          () => {
            throw new Error('boom')
          },
        ])
      })
    }).toThrow('boom')

    act(() => {
      result.current.endGroup('事后补救')
    })

    expect(fake.spies.endGroup).toHaveBeenCalledTimes(1)
  })

  it('isGrouping 透传 manager.isGrouping', () => {
    const { result } = renderHook(() => useUndoRedoGroup())

    expect(result.current.isGrouping).toBe(false)

    act(() => {
      fake.setState({ isGrouping: true })
    })

    expect(result.current.isGrouping).toBe(true)
  })
})

// ===========================================================================
// useUndoRedoShortcuts
// ===========================================================================

describe('useUndoRedoShortcuts', () => {
  it('挂载时在 window 上注册 keydown 监听', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')

    renderHook(() => useUndoRedoShortcuts('ctrl+z', 'ctrl+shift+z'))

    const registered = addSpy.mock.calls.filter(call => call[0] === 'keydown')
    expect(registered.length).toBe(1)
    addSpy.mockRestore()
  })

  it('卸载时移除 window 上的 keydown 监听', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    const { unmount } = renderHook(() => useUndoRedoShortcuts('ctrl+z', 'ctrl+shift+z'))
    unmount()

    const removed = removeSpy.mock.calls.filter(call => call[0] === 'keydown')
    expect(removed.length).toBe(1)
    removeSpy.mockRestore()
  })

  it('卸载后按 Ctrl+Z 不再触发 undo', () => {
    const { unmount } = renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    unmount()
    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('Ctrl+Z 触发 undo', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
    expect(fake.spies.redo).not.toHaveBeenCalled()
  })

  it('Cmd+Z（metaKey）同样触发 undo —— 匹配器把 ctrl 与 cmd 等价', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z', metaKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('Ctrl+Shift+Z 不再触发 undo —— 修饰键精确匹配（T1124 修复后语义：ctrl+z 要求 shift 未按下）', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'Z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('只有 Shift（无 ctrl/meta）时不匹配 ctrl+z', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z', shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('Alt+Z 不匹配 ctrl+z（缺 ctrl/meta）', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z', altKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('alt+z 需要按下 Alt 键才匹配', () => {
    renderHook(() => useUndoRedoShortcuts('alt+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z' })
    expect(fake.spies.undo).not.toHaveBeenCalled()

    dispatchKey({ key: 'z', altKey: true })
    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('快捷键匹配大小写不敏感（event.key 为 "Z" 也能匹配 "z"）', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'Z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('快捷键字符串大小写不敏感（"CTRL+Z" 也能匹配）', () => {
    renderHook(() => useUndoRedoShortcuts('CTRL+Z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('canUndo 为 false 时按 undo 快捷键不触发 undo', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('canUndo 变为 true 后，undo 快捷键开始生效', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('canRedo 为 false 时按 redo 快捷键不触发 redo', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z', 'ctrl+shift+z'))

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.redo).not.toHaveBeenCalled()
  })

  it('canRedo 为 true 时 redo 快捷键触发 redo', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z', 'ctrl+shift+z'))

    act(() => {
      fake.setState({ canRedo: true })
    })

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.redo).toHaveBeenCalledTimes(1)
    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('命中快捷键时调用 preventDefault', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    const event = dispatchKey({ key: 'z', ctrlKey: true })

    expect(event.defaultPrevented).toBe(true)
  })

  it('未命中快捷键时不调用 preventDefault', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    const event = dispatchKey({ key: 'a', ctrlKey: true })

    expect(event.defaultPrevented).toBe(false)
  })

  it('未传快捷键参数时不触发任何动作', () => {
    renderHook(() => useUndoRedoShortcuts())

    dispatchKey({ key: 'z', ctrlKey: true })
    dispatchKey({ key: 'z', metaKey: true })
    dispatchKey({ key: 'z' })

    expect(fake.spies.undo).not.toHaveBeenCalled()
    expect(fake.spies.redo).not.toHaveBeenCalled()
  })

  it('未传快捷键参数时也不调用 preventDefault', () => {
    renderHook(() => useUndoRedoShortcuts())

    const event = dispatchKey({ key: 'z', ctrlKey: true })

    expect(event.defaultPrevented).toBe(false)
  })

  it('快捷键支持数组形式，任一匹配即命中', () => {
    renderHook(() => useUndoRedoShortcuts(['ctrl+z', 'meta+y']))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'y', metaKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('数组形式下未命中任何一项时不触发 undo（key 完全不匹配）', () => {
    renderHook(() => useUndoRedoShortcuts(['ctrl+z', 'meta+y']))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'x', ctrlKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('"meta+y" 会被 Ctrl+Y 命中 —— 匹配器把 ctrl 与 cmd 完全等价（真实怪癖）', () => {
    renderHook(() => useUndoRedoShortcuts('meta+y'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'y', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('undo 命中后直接 return，同一事件不会再检查 redo（T1124 修复后：Ctrl+Shift+Z 落到 redo 分支）', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z', 'ctrl+shift+z'))

    act(() => {
      fake.setState({ canUndo: true, canRedo: true })
    })

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
    expect(fake.spies.redo).toHaveBeenCalledTimes(1)
  })

  it('canUndo 为 false 时，同一事件仍会落到 redo 分支（canUndo 门禁只挡 undo）', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z', 'ctrl+shift+z'))

    act(() => {
      fake.setState({ canUndo: false, canRedo: true })
    })

    dispatchKey({ key: 'z', ctrlKey: true, shiftKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
    expect(fake.spies.redo).toHaveBeenCalledTimes(1)
  })

  it('不带修饰键的快捷键（如 "z"）会在普通输入时触发 undo —— 无输入框豁免（真实缺陷）', () => {
    renderHook(() => useUndoRedoShortcuts('z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z' })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('空主键的快捷键（如 "ctrl+"）匹配任意带 ctrl 的按键（真实怪癖）', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'q', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })

  it('空字符串快捷键被 falsy 判断跳过，不匹配任何按键', () => {
    renderHook(() => useUndoRedoShortcuts(''))

    act(() => {
      fake.setState({ canUndo: true })
    })

    dispatchKey({ key: 'z', ctrlKey: true })

    expect(fake.spies.undo).not.toHaveBeenCalled()
  })

  it('canUndo 变化会重新注册 keydown 监听（effect 依赖变化）', () => {
    const addSpy = vi.spyOn(window, 'addEventListener')
    const removeSpy = vi.spyOn(window, 'removeEventListener')

    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    expect(addSpy.mock.calls.filter(c => c[0] === 'keydown').length).toBe(2)
    expect(removeSpy.mock.calls.filter(c => c[0] === 'keydown').length).toBe(1)

    addSpy.mockRestore()
    removeSpy.mockRestore()
  })

  it('fireEvent.keyDown 同样能触发 undo（与原生 dispatchEvent 等价）', () => {
    renderHook(() => useUndoRedoShortcuts('ctrl+z'))

    act(() => {
      fake.setState({ canUndo: true })
    })

    fireEvent.keyDown(window, { key: 'z', ctrlKey: true })

    expect(fake.spies.undo).toHaveBeenCalledTimes(1)
  })
})
