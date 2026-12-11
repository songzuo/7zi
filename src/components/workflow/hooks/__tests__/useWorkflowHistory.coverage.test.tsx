/**
 * @fileoverview useWorkflowHistory Hook 覆盖率测试（T719）
 * @description 覆盖快照/撤销重做/分页上限/持久化语义/异常与快捷键等分支
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useWorkflowHistory } from '../useWorkflowHistory'
import type { WorkflowNode, WorkflowEdge, WorkflowDefinition } from '../useWorkflowHistory'

const makeNode = (id: string, x = 0, y = 0): WorkflowNode =>
  ({
    id,
    type: 'task',
    name: `节点 ${id}`,
    position: { x, y },
  }) as unknown as WorkflowNode

const makeEdge = (id: string, source = 'a', target = 'b'): WorkflowEdge =>
  ({
    id,
    source,
    target,
    type: 'sequence',
  }) as unknown as WorkflowEdge

const makeWorkflow = (id = 'wf-1'): WorkflowDefinition =>
  ({
    id,
    name: '工作流',
    version: 1,
    status: 'draft',
    nodes: [makeNode('a'), makeNode('b')],
    edges: [makeEdge('e1')],
    config: {},
    metadata: {
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      createdBy: 'tester',
    },
  }) as unknown as WorkflowDefinition

beforeEach(() => {
  vi.useRealTimers()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useWorkflowHistory - 初始状态', () => {
  it('初始时不可撤销也不可重做', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canRedo).toBe(false)
  })

  it('暴露全部记录 API', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    for (const fn of [
      'undo',
      'redo',
      'recordNodeAdd',
      'recordNodeDelete',
      'recordNodeMove',
      'recordNodeUpdate',
      'recordEdgeAdd',
      'recordEdgeDelete',
      'recordEdgeUpdate',
      'recordWorkflowUpdate',
      'clearHistory',
      'getHistoryDescription',
    ]) {
      expect(typeof (result.current as unknown as Record<string, unknown>)[fn]).toBe('function')
    }
  })
})

describe('useWorkflowHistory - 记录节点操作', () => {
  it('recordNodeAdd 后 canUndo 为 true', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    expect(result.current.canUndo).toBe(true)
    expect(result.current.canRedo).toBe(false)
  })

  it('recordNodeDelete 记录原始节点快照', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    const node = makeNode('n1', 5, 6)
    act(() => {
      result.current.recordNodeDelete(node)
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    expect((restored as { node?: WorkflowNode }).node?.id).toBe('n1')
    expect((restored as { node?: WorkflowNode }).node?.position).toEqual({ x: 5, y: 6 })
  })

  it('recordNodeMove 在节点存在时记录前后位置', () => {
    const node = makeNode('n1', 1, 2)
    const { result } = renderHook(() => useWorkflowHistory([node], []))
    act(() => {
      result.current.recordNodeMove('n1', { x: 1, y: 2 }, { x: 9, y: 9 })
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    const nodeState = (restored as { node?: WorkflowNode }).node
    expect(nodeState?.position).toEqual({ x: 1, y: 2 })
    expect(nodeState?.id).toBe('n1')
  })

  it('recordNodeMove 在节点不存在时被忽略', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeMove('missing', { x: 0, y: 0 }, { x: 1, y: 1 })
    })
    expect(result.current.canUndo).toBe(false)
  })

  it('recordNodeUpdate 记录更新前后节点', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeUpdate('n1', makeNode('n1', 1, 1), makeNode('n1', 2, 2))
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    expect((restored as { node?: WorkflowNode }).node?.position).toEqual({ x: 1, y: 1 })
  })
})

describe('useWorkflowHistory - 记录边操作', () => {
  it('recordEdgeAdd 记录到历史栈（源码语义：previousState 为空对象）', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordEdgeAdd(makeEdge('e1'))
    })
    expect(result.current.canUndo).toBe(true)
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    // 源码 recordEdgeAdd 的 previousState = {}，undo 返回 previousState 优先
    expect(restored).toEqual({})
  })

  it('recordEdgeAdd 后 redo 可返回被添加的边', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordEdgeAdd(makeEdge('e1'))
    })
    act(() => {
      result.current.undo()
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.redo()
    })
    expect((restored as { edges?: WorkflowEdge[] }).edges?.[0]?.id).toBe('e1')
  })

  it('recordEdgeDelete 记录被删边', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordEdgeDelete(makeEdge('e9'))
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    expect((restored as { edge?: WorkflowEdge }).edge?.id).toBe('e9')
  })

  it('recordEdgeUpdate 记录更新前后边', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordEdgeUpdate('e1', makeEdge('e1', 'a', 'b'), makeEdge('e1', 'a', 'c'))
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    expect((restored as { edge?: WorkflowEdge }).edge?.target).toBe('b')
  })
})

describe('useWorkflowHistory - 工作流级操作', () => {
  it('recordWorkflowUpdate 记录完整前后工作流', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    const prev = makeWorkflow('wf-old')
    const cur = makeWorkflow('wf-new')
    act(() => {
      result.current.recordWorkflowUpdate(prev, cur)
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    const wf = restored as WorkflowDefinition
    expect(wf.id).toBe('wf-old')
    expect(wf.nodes).toHaveLength(2)
    expect(wf.edges).toHaveLength(1)
  })

  it('recordWorkflowUpdate 后 redo 返回后置工作流（currentState 为空时回落 currentWorkflow）', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordWorkflowUpdate(makeWorkflow('wf-old'), makeWorkflow('wf-new'))
    })
    act(() => {
      result.current.undo()
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.redo()
    })
    const wf = restored as WorkflowDefinition
    expect(wf.id).toBe('wf-new')
    expect(wf.nodes).toHaveLength(2)
  })

  it('记录工作流更新时对 nodes/edges 做浅拷贝隔离', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    const prev = makeWorkflow('wf-old')
    act(() => {
      result.current.recordWorkflowUpdate(prev, makeWorkflow('wf-new'))
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.undo()
    })
    const wf = restored as WorkflowDefinition
    expect(wf.nodes).not.toBe(prev.nodes)
    expect(wf.edges).not.toBe(prev.edges)
  })
})

describe('useWorkflowHistory - 撤销 / 重做', () => {
  it('空历史时 undo 不产生任何变化', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    let restored: unknown = 'sentinel'
    act(() => {
      restored = result.current.undo()
    })
    expect(restored).toBeUndefined()
    expect(result.current.canUndo).toBe(false)
  })

  it('空历史时 redo 不产生任何变化', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    let restored: unknown = 'sentinel'
    act(() => {
      restored = result.current.redo()
    })
    expect(restored).toBeUndefined()
    expect(result.current.canRedo).toBe(false)
  })

  it('undo 后 canRedo 变为 true，redo 后 canUndo 恢复', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canRedo).toBe(true)
    act(() => {
      result.current.redo()
    })
    expect(result.current.canUndo).toBe(true)
    expect(result.current.canRedo).toBe(false)
  })

  it('redo 返回被恢复操作的后置状态', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordEdgeAdd(makeEdge('e1'))
    })
    act(() => {
      result.current.undo()
    })
    let restored: unknown = null
    act(() => {
      restored = result.current.redo()
    })
    expect((restored as { edges?: WorkflowEdge[] }).edges?.[0]?.id).toBe('e1')
  })

  it('新操作会清空 future 栈', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canRedo).toBe(true)
    act(() => {
      result.current.recordNodeAdd(makeNode('n2'))
    })
    expect(result.current.canRedo).toBe(false)
  })

  it('连续多次撤销按逆序弹出历史', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.recordNodeAdd(makeNode('n2'))
    })
    act(() => {
      result.current.undo()
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canRedo).toBe(true)
  })
})

describe('useWorkflowHistory - 历史容量上限', () => {
  it('超出 maxHistorySize 时丢弃最旧记录', () => {
    const { result } = renderHook(() => useWorkflowHistory([], [], { maxHistorySize: 2 }))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.recordNodeAdd(makeNode('n2'))
    })
    act(() => {
      result.current.recordNodeAdd(makeNode('n3'))
    })
    act(() => {
      result.current.undo()
    })
    // 容量 2：撤销 n3 后剩 n1、n2（最早 n1 应已被丢弃）
    act(() => {
      result.current.undo()
    })
    expect(result.current.canUndo).toBe(false)
  })

  it('maxHistorySize 为 1 时仅保留最近一条', () => {
    const { result } = renderHook(() => useWorkflowHistory([], [], { maxHistorySize: 1 }))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.recordNodeAdd(makeNode('n2'))
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canUndo).toBe(false)
  })
})

describe('useWorkflowHistory - enabled 开关', () => {
  it('enabled=false 时不记录任何历史', () => {
    const { result } = renderHook(() => useWorkflowHistory([], [], { enabled: false }))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.recordNodeDelete(makeNode('n1'))
    })
    act(() => {
      result.current.recordEdgeAdd(makeEdge('e1'))
    })
    expect(result.current.canUndo).toBe(false)
  })

  it('enabled=false 时 clearHistory 依然可用且状态为空', () => {
    const { result } = renderHook(() => useWorkflowHistory([], [], { enabled: false }))
    act(() => {
      result.current.clearHistory()
    })
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canRedo).toBe(false)
  })
})

describe('useWorkflowHistory - clearHistory', () => {
  it('清空 past 与 future', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canRedo).toBe(true)
    act(() => {
      result.current.clearHistory()
    })
    expect(result.current.canUndo).toBe(false)
    expect(result.current.canRedo).toBe(false)
  })
})

describe('useWorkflowHistory - getHistoryDescription', () => {
  it('返回节点类操作描述', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    expect(result.current.getHistoryDescription('node_add')).toBe('添加节点 ')
    expect(result.current.getHistoryDescription('node_delete')).toBe('删除节点 ')
    expect(result.current.getHistoryDescription('node_move')).toBe('移动节点 ')
    expect(result.current.getHistoryDescription('node_update')).toBe('更新节点 ')
  })

  it('返回边类操作描述', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    expect(result.current.getHistoryDescription('edge_add')).toBe('添加连接 ')
    expect(result.current.getHistoryDescription('edge_delete')).toBe('删除连接 ')
    expect(result.current.getHistoryDescription('edge_update')).toBe('更新连接 ')
  })

  it('返回工作流更新描述', () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    expect(result.current.getHistoryDescription('workflow_update')).toBe('更新工作流')
  })
})

describe('useWorkflowHistory - 快捷键', () => {
  it('Ctrl+Z 触发撤销', async () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    expect(result.current.canUndo).toBe(true)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))
    })
    await waitFor(() => expect(result.current.canUndo).toBe(false))
  })

  it('Ctrl+Shift+Z 触发重做', async () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.undo()
    })
    expect(result.current.canRedo).toBe(true)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true }))
    })
    await waitFor(() => expect(result.current.canRedo).toBe(false))
  })

  it('Ctrl+Y 触发重做', async () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      result.current.undo()
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }))
    })
    await waitFor(() => expect(result.current.canRedo).toBe(false))
  })

  it('普通按键不触发撤销/重做', async () => {
    const { result } = renderHook(() => useWorkflowHistory([], []))
    act(() => {
      result.current.recordNodeAdd(makeNode('n1'))
    })
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }))
    })
    await new Promise(r => setTimeout(r, 10))
    expect(result.current.canUndo).toBe(true)
  })

  it('enabled=false 时快捷键不生效', async () => {
    const { result } = renderHook(() => useWorkflowHistory([], [], { enabled: false }))
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))
    })
    await new Promise(r => setTimeout(r, 10))
    expect(result.current.canUndo).toBe(false)
  })

  it('卸载时移除键盘监听', async () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener')
    const { unmount } = renderHook(() => useWorkflowHistory([], []))
    unmount()
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function))
  })
})

describe('useWorkflowHistory - 同步外部节点/边', () => {
  it('节点变化后 recordNodeMove 能找到新节点', () => {
    const { result, rerender } = renderHook(
      ({ nodes }) => useWorkflowHistory(nodes, []),
      { initialProps: { nodes: [] as WorkflowNode[] } }
    )
    rerender({ nodes: [makeNode('n1', 3, 4)] })
    act(() => {
      result.current.recordNodeMove('n1', { x: 0, y: 0 }, { x: 3, y: 4 })
    })
    expect(result.current.canUndo).toBe(true)
  })

  it('边变化不影响历史栈', () => {
    const { result, rerender } = renderHook(
      ({ edges }) => useWorkflowHistory([], edges),
      { initialProps: { edges: [] as WorkflowEdge[] } }
    )
    rerender({ edges: [makeEdge('e1')] })
    expect(result.current.canUndo).toBe(false)
  })
})
