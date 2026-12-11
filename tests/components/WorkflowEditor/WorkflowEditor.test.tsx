/**
 * @fileoverview WorkflowEditor 组合层测试 (T759)
 * 只桩画布绘制层 (WorkflowCanvas) 与节点编辑面板 (NodeEditorPanel)，
 * Editor 本体状态机、useWorkflowHistory、工具栏/调色板逻辑全部真跑。
 * 断言 Editor 传入画布的 props 与回调透传，不测画布几何细节。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { NodeType, EdgeType, WorkflowStatus, WorkflowDefinition } from '@/types/workflow'

// ---- 画布桩：回显 props，并提供按钮触发 Editor 回调 ----
const canvasPropsRef: { current: any } = vi.hoisted(() => ({ current: null }))
const panelPropsRef: { current: any } = vi.hoisted(() => ({ current: null }))

vi.mock('@/components/workflow/designer/canvas', () => ({
  WorkflowCanvas: React.forwardRef((props: any, _ref: any) => {
    canvasPropsRef.current = props
    return (
      <div data-testid="canvas" data-readonly={String(!!props.readOnly)}>
        <div data-testid="canvas-nodes">{(props.nodes ?? []).map((n: any) => (
          <div key={n.id} data-node-id={n.id} data-node-type={n.type}
            onDoubleClick={() => props.onNodeDoubleClick?.(n.id)}>
            {n.name}@{n.position.x},{n.position.y}
          </div>))}
        </div>
        <div data-testid="canvas-edges">{(props.edges ?? []).map((e: any) => (
          <div key={e.id} data-edge-id={e.id} data-edge={`${e.source}->${e.target}:${e.type}`} />
        ))}</div>
        <div data-testid="canvas-selected">{props.selectedNodeId ?? ''}</div>
        <div data-testid="canvas-node-count">{(props.nodes ?? []).length}</div>
        <button onClick={() => props.onNodeSelect?.('n-agent')}>mock-select-agent</button>
        <button onClick={() => props.onNodeSelect?.(undefined)}>mock-select-none</button>
        <button onClick={() => props.onNodeMove?.('n-agent', { x: 999, y: 888 })}>mock-move-agent</button>
        <button onClick={() => props.onNodeMove?.('ghost', { x: 1, y: 1 })}>mock-move-ghost</button>
        <button onClick={() => props.onNodeDelete?.('n-agent')}>mock-delete-agent</button>
        <button onClick={() => props.onNodeDelete?.(props.nodes?.[0]?.id)}>mock-delete-first</button>
        <button onClick={() => props.onEdgeAdd?.('n-agent', 'n-end')}>mock-edge-add</button>
        <button onClick={() => props.onEdgeAdd?.('n-agent', 'n-end')}>mock-edge-add-dup</button>
        <button onClick={() => props.onEdgeDelete?.(props.edges?.[0]?.id)}>mock-edge-delete-first</button>
        <button onClick={() => props.onNodeAdd?.(NodeType.WAIT)}>mock-canvas-add-wait</button>
      </div>
    )
  }),
}))

vi.mock('@/components/workflow/NodeEditorPanel', () => ({
  NodeEditorPanel: (props: any) => {
    panelPropsRef.current = props
    if (!props.isOpen) return <div data-testid="panel-closed" />
    return (
      <div data-testid="panel-open">
        <span data-testid="panel-node">{props.node?.name}</span>
        <button onClick={() => props.onUpdate?.(props.node.id, { name: '改名节点' })}>panel-update</button>
        <button onClick={() => props.onUpdate?.('ghost', { name: '不应出现' })}>panel-update-ghost</button>
        <button onClick={() => props.onDelete?.(props.node.id)}>panel-delete</button>
        <button onClick={() => props.onClose?.()}>panel-close</button>
      </div>
    )
  },
}))

import { WorkflowEditor, default as DefaultWorkflowEditor } from '@/components/workflow/WorkflowEditor'

const node = (id: string, type: NodeType, name: string, x = 100, y = 100) =>
  ({ id, type, name, position: { x, y } } as any)

const baseWorkflow = (over: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  id: 'wf-1', name: '初始工作流', description: '描述D', version: 5,
  status: WorkflowStatus.ACTIVE,
  nodes: [node('n-start', NodeType.START, '开始'), node('n-agent', NodeType.AGENT, '智能体A', 200, 200), node('n-end', NodeType.END, '结束', 300, 300)],
  edges: [{ id: 'e1', source: 'n-start', target: 'n-agent', type: EdgeType.SEQUENCE } as any],
  config: { variables: {} },
  metadata: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', createdBy: 't', updatedBy: 't' },
  ...over,
} as WorkflowDefinition)

beforeEach(() => {
  canvasPropsRef.current = null; panelPropsRef.current = null
  localStorage.clear()
  vi.spyOn(window, 'alert').mockImplementation(() => {})
  vi.spyOn(window, 'prompt').mockImplementation(() => null)
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('双导出同一性', () => {
  it('具名导出与默认导出为同一组件', () => {
    expect(DefaultWorkflowEditor).toBe(WorkflowEditor)
  })
})

describe('外壳渲染与初始数据', () => {
  it('默认渲染：节点类型调色板7项、名称输入、工具栏按钮、空画布', () => {
    render(<WorkflowEditor />)
    expect(screen.getByText('节点类型')).toBeInTheDocument()
    for (const t of ['开始节点', 'Agent 节点', '条件节点', '并行节点', '等待节点', '人工输入', '结束节点'])
      expect(screen.getByText(t)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('工作流名称')).toHaveValue('新工作流')
    for (const t of ['↩️ 撤销', '↪️ 重做', '📥 导入', '📤 导出', '💾 模板', '📂 模板', '保存'])
      expect(screen.getByText(t)).toBeInTheDocument()
    expect(screen.getByTestId('canvas-node-count')).toHaveTextContent('0')
  })

  it('自定义 className 透传到最外层', () => {
    const { container } = render(<WorkflowEditor className="my-editor" />)
    expect(container.firstChild).toHaveClass('my-editor')
  })

  it('initialWorkflow 透传给画布：节点/边/名称/选中态', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    expect(canvasPropsRef.current.nodes).toHaveLength(3)
    expect(canvasPropsRef.current.edges).toHaveLength(1)
    expect(canvasPropsRef.current.edges[0]).toMatchObject({ source: 'n-start', target: 'n-agent', type: 'sequence' })
    expect(screen.getByPlaceholderText('工作流名称')).toHaveValue('初始工作流')
    expect(screen.getByText(/智能体A@200,200/)).toBeInTheDocument()
    expect(screen.getByTestId('canvas-selected')).toHaveTextContent('')
  })

  it('空态：无 initialWorkflow 时画布节点/边为空数组、面板关闭', () => {
    render(<WorkflowEditor />)
    expect(canvasPropsRef.current.nodes).toEqual([])
    expect(canvasPropsRef.current.edges).toEqual([])
    expect(screen.getByTestId('panel-closed')).toBeInTheDocument()
  })
})

describe('节点增删改与选中回调透传', () => {
  it('调色板添加 Agent 节点：命名、传给画布、自动选中并打开面板', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('Agent 节点'))
    expect(screen.getByTestId('canvas-node-count')).toHaveTextContent('4')
    const added = canvasPropsRef.current.nodes.at(-1)
    expect(added).toMatchObject({ type: 'agent', name: '新agent节点' })
    expect(canvasPropsRef.current.selectedNodeId).toBe(added.id)
    expect(screen.getByTestId('panel-open')).toBeInTheDocument()
    expect(screen.getByTestId('panel-node')).toHaveTextContent('新agent节点')
  })

  it('调色板添加开始节点类型正确', () => {
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('开始节点'))
    expect(canvasPropsRef.current.nodes[0]).toMatchObject({ type: 'start', name: '新start节点' })
  })

  it('连续添加节点位置按数量偏移50', () => {
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('条件节点'))
    fireEvent.click(screen.getByText('等待节点'))
    const [a, b] = canvasPropsRef.current.nodes
    expect(a.position).toEqual({ x: 100, y: 100 })
    expect(b.position).toEqual({ x: 150, y: 150 })
  })

  it('画布 onNodeAdd 透传（mock 画布触发 WAIT 添加）', () => {
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('mock-canvas-add-wait'))
    expect(canvasPropsRef.current.nodes[0]).toMatchObject({ type: 'wait', name: '新wait节点' })
  })

  it('节点选中回调：panel 收到对应节点且 isOpen', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-select-agent'))
    expect(panelPropsRef.current).toMatchObject({ isOpen: true })
    expect(panelPropsRef.current.node).toMatchObject({ id: 'n-agent', name: '智能体A' })
    expect(screen.getByTestId('canvas-selected')).toHaveTextContent('n-agent')
  })

  it('取消选中（undefined）关闭面板', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-select-agent'))
    fireEvent.click(screen.getByText('mock-select-none'))
    expect(screen.getByTestId('panel-closed')).toBeInTheDocument()
  })

  it('双击画布节点元素打开编辑面板', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.doubleClick(screen.getByText(/智能体A/))
    expect(screen.getByTestId('panel-open')).toBeInTheDocument()
    expect(screen.getByTestId('panel-node')).toHaveTextContent('智能体A')
  })

  it('节点移动回调更新画布节点位置', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-move-agent'))
    expect(canvasPropsRef.current.nodes.find((n: any) => n.id === 'n-agent').position).toEqual({ x: 999, y: 888 })
  })

  it('移动不存在的节点为无操作', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-move-ghost'))
    expect(canvasPropsRef.current.nodes).toHaveLength(3)
    expect(canvasPropsRef.current.nodes[1].position).toEqual({ x: 200, y: 200 })
  })

  it('面板 onUpdate 透传改名到画布节点', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-select-agent'))
    fireEvent.click(screen.getByText('panel-update'))
    expect(canvasPropsRef.current.nodes.find((n: any) => n.id === 'n-agent').name).toBe('改名节点')
  })

  it('面板更新不存在节点为无操作且 onChange 不因此报错', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} onChange={onChange} />)
    fireEvent.click(screen.getByText('mock-select-agent'))
    fireEvent.click(screen.getByText('panel-update-ghost'))
    expect(canvasPropsRef.current.nodes.find((n: any) => n.id === 'n-agent').name).toBe('智能体A')
  })

  it('关闭面板回调后 panel 关闭', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-select-agent'))
    fireEvent.click(screen.getByText('panel-close'))
    expect(screen.getByTestId('panel-closed')).toBeInTheDocument()
  })

  it('删除普通节点同时删除关联边', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-delete-agent'))
    expect(canvasPropsRef.current.nodes.map((n: any) => n.id)).not.toContain('n-agent')
    expect(canvasPropsRef.current.edges).toHaveLength(0)
  })

  it('删除开始节点被拦截（START）', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-delete-first'))
    expect(screen.getByTestId('canvas-node-count')).toHaveTextContent('3')
  })

  it('面板删除结束节点被拦截（END）', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow({
      nodes: [node('n-end2', NodeType.END, '终点')], edges: [],
    })} />)
    // 选中该 END 节点需借画布按钮 select-agent 不存在，故直接经双击打开
    fireEvent.doubleClick(screen.getByText(/终点/))
    fireEvent.click(screen.getByText('panel-delete'))
    expect(screen.getByTestId('canvas-node-count')).toHaveTextContent('1')
  })

  it('删除不存在节点为无操作', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    act(() => canvasPropsRef.current.onNodeDelete('ghost'))
    expect(screen.getByTestId('canvas-node-count')).toHaveTextContent('3')
  })
})

describe('边增删回调透传', () => {
  it('画布添加边：生成 sequence 边并传给画布', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-edge-add'))
    expect(canvasPropsRef.current.edges).toHaveLength(2)
    expect(canvasPropsRef.current.edges.at(-1)).toMatchObject({ source: 'n-agent', target: 'n-end', type: 'sequence' })
  })

  it('重复添加相同边被拦截', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-edge-add'))
    fireEvent.click(screen.getByText('mock-edge-add-dup'))
    expect(canvasPropsRef.current.edges).toHaveLength(2)
  })

  it('删除边回调透传至画布', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('mock-edge-delete-first'))
    expect(canvasPropsRef.current.edges).toHaveLength(0)
  })

  it('删除不存在边为无操作', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    act(() => canvasPropsRef.current.onEdgeDelete('ghost'))
    expect(canvasPropsRef.current.edges).toHaveLength(1)
  })
})

describe('保存/导出/名称 payload', () => {
  it('保存回调 payload：id/名称/描述/版本/状态/节点边与初始一致（状态强制 draft v1）', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} onSave={onSave} />)
    fireEvent.click(screen.getByText('保存'))
    expect(onSave).toHaveBeenCalledTimes(1)
    const wf = onSave.mock.calls[0][0]
    expect(wf).toMatchObject({ id: 'wf-1', name: '初始工作流', description: '描述D', version: 1, status: 'draft' })
    expect(wf.nodes).toHaveLength(3); expect(wf.edges).toHaveLength(1)
    expect(wf.config.variables).toEqual({})
    expect(typeof wf.metadata.createdAt).toBe('string')
  })

  it('添加节点后保存 payload 包含新节点', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} onSave={onSave} />)
    fireEvent.click(screen.getByText('并行节点'))
    fireEvent.click(screen.getByText('保存'))
    const wf = onSave.mock.calls[0][0]
    expect(wf.nodes).toHaveLength(4)
    expect(wf.nodes.at(-1)).toMatchObject({ type: 'parallel', name: '新parallel节点' })
  })

  it('改名后保存 payload 使用新名称', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} onSave={onSave} />)
    fireEvent.change(screen.getByPlaceholderText('工作流名称'), { target: { value: '新名字' } })
    fireEvent.click(screen.getByText('保存'))
    expect(onSave.mock.calls[0][0].name).toBe('新名字')
  })

  it('无新增时 Ctrl+S 触发保存', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} onSave={onSave} />)
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(onSave).toHaveBeenCalled()
    expect(onSave.mock.calls[0][0]).toMatchObject({ id: 'wf-1' })
  })

  it('增删改触发 onChange 回调（至少一次调用）', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} onChange={onChange} />)
    fireEvent.click(screen.getByText('Agent 节点'))
    expect(onChange).toHaveBeenCalled()
  })

  it('导出：生成 JSON Blob 下载，文件名含工作流名与时间戳', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock')
    const revokeObjectURL = vi.fn()
    ;(URL as any).createObjectURL = createObjectURL
    ;(URL as any).revokeObjectURL = revokeObjectURL
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('📤 导出'))
    expect(createObjectURL).toHaveBeenCalled()
    const blob = createObjectURL.mock.calls[0][0] as Blob
    expect(blob.type).toBe('application/json')
    const parsed = JSON.parse(await blob.text())
    expect(parsed).toMatchObject({ id: 'wf-1', name: '初始工作流', version: 1, status: 'draft' })
    expect(parsed.nodes).toHaveLength(3)
    expect(click).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock')
  })
})

describe('撤销/重做按钮状态（history 真跑）', () => {
  it('初始无历史时撤销/重做禁用', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    expect(screen.getByText('↩️ 撤销')).toBeDisabled()
    expect(screen.getByText('↪️ 重做')).toBeDisabled()
  })

  it('添加节点后撤销变为可用', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('Agent 节点'))
    expect(screen.getByText('↩️ 撤销')).not.toBeDisabled()
  })
})

describe('只读态与属性面板开关', () => {
  it('readOnly：隐藏调色板与顶部工具栏，画布收到 readOnly=true，快捷键无效', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} readOnly onSave={onSave} />)
    expect(screen.queryByText('节点类型')).not.toBeInTheDocument()
    expect(screen.queryByText('保存')).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('工作流名称')).not.toBeInTheDocument()
    expect(screen.getByTestId('canvas')).toHaveAttribute('data-readonly', 'true')
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('showPropertyPanel=false 时即使选中也不渲染面板', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} showPropertyPanel={false} />)
    fireEvent.click(screen.getByText('mock-select-agent'))
    expect(screen.queryByTestId('panel-open')).not.toBeInTheDocument()
    expect(panelPropsRef.current).toBeNull()
  })
})

describe('模板：保存与加载', () => {
  it('保存模板：prompt 名称写入 localStorage 并 alert 成功', () => {
    vi.mocked(window.prompt).mockReturnValue('我的模板')
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('💾 模板'))
    const stored = JSON.parse(localStorage.getItem('workflow_templates') || '[]')
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ name: '我的模板' })
    expect(stored[0].nodes).toHaveLength(3)
    expect(window.alert).toHaveBeenCalledWith('模板保存成功!')
  })

  it('保存模板取消（prompt=null）不写入', () => {
    render(<WorkflowEditor initialWorkflow={baseWorkflow()} />)
    fireEvent.click(screen.getByText('💾 模板'))
    expect(localStorage.getItem('workflow_templates')).toBeNull()
  })

  it('加载模板为空时 alert 没有保存的模板', () => {
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('📂 模板'))
    expect(window.alert).toHaveBeenCalledWith('没有保存的模板')
  })

  it('加载模板成功：名称切换、节点 id 重新生成且边引用同步重映射', () => {
    localStorage.setItem('workflow_templates', JSON.stringify([
      { id: 'tpl1', name: '模板A', nodes: baseWorkflow().nodes, edges: baseWorkflow().edges, createdAt: '2026-01-01' },
    ]))
    vi.mocked(window.prompt).mockReturnValue('模板A')
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('📂 模板'))
    expect(screen.getByPlaceholderText('工作流名称')).toHaveValue('模板A')
    expect(screen.getByTestId('canvas-node-count')).toHaveTextContent('3')
    const ids = canvasPropsRef.current.nodes.map((n: any) => n.id)
    expect(ids).not.toContain('n-start')
    expect(canvasPropsRef.current.edges[0].source).toBe(ids[0])
    expect(canvasPropsRef.current.edges[0].target).toBe(ids[1])
  })

  it('加载不存在模板名 alert 未找到模板', () => {
    localStorage.setItem('workflow_templates', JSON.stringify([{ id: 't', name: 'A', nodes: [], edges: [] }]))
    vi.mocked(window.prompt).mockReturnValue('不存在')
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('📂 模板'))
    expect(window.alert).toHaveBeenCalledWith('未找到模板')
  })
})

describe('导入 JSON 文件', () => {
  function captureImportInput() {
    const orig = document.createElement.bind(document)
    let input: HTMLInputElement | null = null
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string, ...rest: any[]) => {
      const el: any = (orig as any)(tag, ...rest)
      if (tag === 'input') { input = el; el.click = () => {} }
      return el
    }) as any)
    return { get: () => input, spy }
  }

  it('导入合法工作流：切换名称与画布节点边', async () => {
    const { get } = captureImportInput()
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('📥 导入'))
    const input = get()!
    expect(input.type).toBe('file')
    Object.defineProperty(input, 'files', { value: [{ text: async () => JSON.stringify(baseWorkflow({ name: '导入工作流' })) }], configurable: true })
    await act(async () => { await input.onchange?.({ target: input } as any) })
    expect(screen.getByPlaceholderText('工作流名称')).toHaveValue('导入工作流')
    expect(screen.getByTestId('canvas-node-count')).toHaveTextContent('3')
    expect(canvasPropsRef.current.edges).toHaveLength(1)
  })

  it('导入缺少 nodes/edges 的文件 alert 无效', async () => {
    const { get } = captureImportInput()
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('📥 导入'))
    const input = get()!
    Object.defineProperty(input, 'files', { value: [{ text: async () => JSON.stringify({ id: 'x' }) }], configurable: true })
    await act(async () => { await input.onchange?.({ target: input } as any) })
    expect(window.alert).toHaveBeenCalledWith('无效的工作流文件')
  })

  it('导入损坏 JSON alert 解析失败', async () => {
    const { get } = captureImportInput()
    render(<WorkflowEditor />)
    fireEvent.click(screen.getByText('📥 导入'))
    const input = get()!
    Object.defineProperty(input, 'files', { value: [{ text: async () => 'not-json{' }], configurable: true })
    await act(async () => { await input.onchange?.({ target: input } as any) })
    expect(window.alert).toHaveBeenCalledWith('解析工作流文件失败')
  })
})
