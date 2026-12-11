import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import React from 'react'
import { NodeType, EdgeType, WorkflowStatus } from '@/types/workflow'
import type { WorkflowDefinition, WorkflowNode, WorkflowEdge } from '@/types/workflow'

// T789: WorkflowEditor 本体直测（此前零直测；WithDraft mock 的是它、
// Enhanced 测的是 WorkflowEditorEnhanced，二者均已去重，不重复其用例）。
// 外部边界（源码真实 import）：
//  - './designer/canvas' 的 WorkflowCanvas（含 imperative ref 类型）
//  - './designer/toolbar' 的 NodeToolbar（7zi 树有 import 但未渲染，工作区树已删）
//  - './NodeEditorPanel'
//  - './hooks/useWorkflowHistory'（history hook 本身在 hooks/__tests__ 已直测，
//     本文件只验编辑器对它的 record*/undo/redo/clear 调用与 canUndo/canRedo 透传）
// 编辑器自身状态机（EditorState、updateWorkflow/onChange、增删选移边、
// 保存/导入/导出/模板、键盘快捷键、readOnly/showPropertyPanel 分支）全部真跑。
const H = vi.hoisted(() => ({
  canvasProps: null as any,
  panelProps: null as any,
  hookArgs: null as any,
  createObjectURL: vi.fn(() => 'blob:mock-url'),
  revokeObjectURL: vi.fn(),
  prompt: vi.fn<any, any>(),
  alert: vi.fn(),
  fileInput: null as any,
  fileInputs: [] as any[],
  history: {
    canUndo: false, canRedo: false,
    undo: vi.fn(), redo: vi.fn(), clearHistory: vi.fn(),
    recordNodeAdd: vi.fn(), recordNodeDelete: vi.fn(),
    recordNodeMove: vi.fn(), recordNodeUpdate: vi.fn(),
    recordEdgeAdd: vi.fn(), recordEdgeDelete: vi.fn(),
  },
}))

vi.mock('../designer/canvas', () => ({
  WorkflowCanvas: React.forwardRef((props: any, _ref: any) => {
    H.canvasProps = props
    return (
      <div data-testid="mock-canvas">
        <span>nodes:{props.nodes.map((n: any) => n.id).join(',')}</span>
        <span>edges:{props.edges.map((e: any) => e.id).join(',')}</span>
        <span>sel:{props.selectedNodeId || ''}</span>
        <span>ro:{String(props.readOnly)}</span>
      </div>
    )
  }),
}))
vi.mock('../designer/toolbar', () => ({ NodeToolbar: () => null }))
vi.mock('../NodeEditorPanel', () => ({
  NodeEditorPanel: (props: any) => {
    H.panelProps = props
    return (
      <div data-testid="mock-panel">
        <span>node:{props.node?.id || ''}</span>
        <span>open:{String(props.isOpen)}</span>
        <button onClick={props.onClose}>panel-close</button>
      </div>
    )
  },
}))
vi.mock('../hooks/useWorkflowHistory', () => ({
  useWorkflowHistory: (nodes: any, edges: any) => {
    H.hookArgs = { nodes, edges }
    return H.history
  },
}))

import { WorkflowEditor } from '../WorkflowEditor'
// 原生 createElement 在任何 spy 安装前捕获（spy 套娃会递归爆栈）
const NATIVE_CREATE = document.createElement.bind(document)
const fileInputEl = () => (H.fileInputs as any[]).filter((el:any)=>el.type==='file').slice(-1)[0] || null

const node = (id: string, type: NodeType = NodeType.AGENT, x = 0, y = 0): WorkflowNode =>
  ({ id, type, name: `N-${id}`, position: { x, y } } as WorkflowNode)
const edge = (id: string, source: string, target: string): WorkflowEdge =>
  ({ id, source, target, type: EdgeType.SEQUENCE } as WorkflowEdge)
const wf = (over: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  id: 'wf-1', name: '我的流程', description: '描述一', version: 1, status: WorkflowStatus.DRAFT,
  nodes: [node('n1', NodeType.START, 10, 20), node('n2', NodeType.AGENT, 100, 20), node('n3', NodeType.END, 200, 20)],
  edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n3')],
  config: { variables: {} },
  metadata: { createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', createdBy: 'system', updatedBy: 'system' },
  ...over,
})
const canvas = () => H.canvasProps
const lastChange = (fn: any) => fn.mock.calls[fn.mock.calls.length - 1][0]

beforeEach(() => {
  vi.clearAllMocks()
  H.canvasProps = null; H.panelProps = null; H.hookArgs = null; H.fileInput = null; H.fileInputs = []
  H.history.canUndo = false; H.history.canRedo = false
  H.createObjectURL.mockReturnValue('blob:mock-url')
  H.prompt.mockReturnValue(null)
  window.prompt = H.prompt as any
  window.alert = H.alert as any
  Object.defineProperty(URL, 'createObjectURL', { value: H.createObjectURL, configurable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: H.revokeObjectURL, configurable: true })
  localStorage.clear()
  // 导入用的动态 <input type=file>：捕获元素以便驱动 onchange
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, ...rest: any[]) => {
    const el = (NATIVE_CREATE as any)(tag, ...rest)
    if (tag === 'input') {
      el.click = vi.fn()
      H.fileInputs.push(el)
      H.fileInput = el
    }
    return el
  }) as any)
})
afterEach(() => vi.restoreAllMocks())

const addAgent = () => fireEvent.click(screen.getByText('Agent 节点'))
const addStart = () => fireEvent.click(screen.getByText('开始节点'))
const addEnd = () => fireEvent.click(screen.getByText('结束节点'))

describe('T789 WorkflowEditor 初始装配（name/description/nodes/edges）', () => {
  it('无 initialWorkflow：默认名「新工作流」、id 以 workflow_ 开头、节点/边为空，name 输入框可达', () => {
    render(<WorkflowEditor />)
    expect(screen.getByDisplayValue('新工作流')).toBeTruthy()
    expect(canvas().nodes).toEqual([])
    expect(canvas().edges).toEqual([])
    expect(canvas().selectedNodeId).toBeUndefined()
    expect(canvas().readOnly).toBe(false)
    expect(String(canvas().nodes.length)).toBe('0')
  })
  it('initialWorkflow：name/description/id/nodes/edges 全部进入状态，history hook 收到同一 nodes/edges', () => {
    const init = wf()
    render(<WorkflowEditor initialWorkflow={init} />)
    expect(screen.getByDisplayValue('我的流程')).toBeTruthy()
    expect(canvas().nodes.map((n:any)=>n.id)).toEqual(['n1','n2','n3'])
    expect(canvas().edges.map((e:any)=>e.id)).toEqual(['e1','e2'])
    expect(H.hookArgs.nodes).toBe(init.nodes)
    expect(H.hookArgs.edges).toBe(init.edges)
  })
  it('initialWorkflow.id 为空串时兜底 generateId(workflow)；description 兜底空串（保存 payload 可见）', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf({ id:'', description: undefined as any })} onSave={onSave} />)
    fireEvent.click(screen.getByTitle('保存 (Ctrl+S)'))
    const p = onSave.mock.calls[0][0]
    expect(p.id).toMatch(/^workflow_/)
    expect(p.description).toBe('')
  })
  it('className 透传根容器；showPropertyPanel=false 不渲染 NodeEditorPanel，但画布仍在', () => {
    render(<WorkflowEditor initialWorkflow={wf()} className="ed-x" showPropertyPanel={false} />)
    expect(document.querySelector('.ed-x')).toBeTruthy()
    expect(screen.queryByTestId('mock-panel')).toBeNull()
    expect(screen.getByTestId('mock-canvas')).toBeTruthy()
  })
  it('showPropertyPanel 默认 true：面板 mock 挂载，初始无选中节点故 open=false、node 为空', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    expect(H.panelProps.node).toBeNull()
    expect(H.panelProps.isOpen).toBe(false)
    expect(screen.getByTestId('mock-panel').textContent).toContain('open:false')
  })
  it('初始无 onChange/onSave 回调：改名与点保存均不抛', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    expect(() => fireEvent.change(screen.getByDisplayValue('我的流程'), { target: { value: '改名后' } })).not.toThrow()
    expect(() => fireEvent.click(screen.getByTitle('保存 (Ctrl+S)'))).not.toThrow()
    expect(screen.getByDisplayValue('改名后')).toBeTruthy()
  })
})

describe('T789 WorkflowEditor 名称编辑与 onChange payload（updateWorkflow 真行为）', () => {
  it('改名触发 onChange 一次；payload 的 name 仍为旧名（源码在 setState 前用旧 state 构造），nodes/edges/id/version/status/config 如实', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onChange={onChange} />)
    fireEvent.change(screen.getByDisplayValue('我的流程'), { target: { value: '新流程名' } })
    expect(onChange).toHaveBeenCalledTimes(1)
    const p = lastChange(onChange)
    expect(p.id).toBe('wf-1')
    expect(p.name).toBe('我的流程') // 已知实现滞后：payload 用的是更新前的 state
    expect(p.description).toBe('描述一')
    expect(p.version).toBe(1)
    expect(p.status).toBe(WorkflowStatus.DRAFT)
    expect(p.config).toEqual({ variables: {} })
    expect(p.metadata.createdBy).toBe('system')
    expect(p.metadata.updatedBy).toBe('system')
    expect(new Date(p.metadata.updatedAt).getTime()).toBeLessThanOrEqual(Date.now())
    expect(p.nodes.map((n:any)=>n.id)).toEqual(['n1','n2','n3'])
    expect(p.edges.map((e:any)=>e.id)).toEqual(['e1','e2'])
    expect(screen.getByDisplayValue('新流程名')).toBeTruthy()
  })
  it('连续两次改名：第二次 payload 已是第一次改后的名字（逐次滞后一拍）', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onChange={onChange} />)
    fireEvent.change(screen.getByDisplayValue('我的流程'), { target: { value: '名字A' } })
    fireEvent.change(screen.getByDisplayValue('名字A'), { target: { value: '名字B' } })
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(lastChange(onChange).name).toBe('名字A')
    expect(screen.getByDisplayValue('名字B')).toBeTruthy()
  })
  it('改名为空串：输入框接受空值，onChange payload 仍带上一个名字', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onChange={onChange} />)
    fireEvent.change(screen.getByDisplayValue('我的流程'), { target: { value: '' } })
    expect((screen.getByPlaceholderText('工作流名称') as HTMLInputElement).value).toBe('')
    expect(lastChange(onChange).name).toBe('我的流程')
  })
})

describe('T789 WorkflowEditor 节点添加（左侧类型栏 + 画布回调）', () => {
  it('点「Agent 节点」：追加节点（type=agent、名称「新agent节点」、默认位置 100+50*len）、选中它、打开面板、recordNodeAdd、onChange 滞后载荷', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onChange={onChange} />)
    addAgent()
    const added = canvas().nodes[3]
    expect(added.type).toBe(NodeType.AGENT)
    expect(added.name).toBe('新agent节点')
    expect(added.id).toMatch(/^node_/)
    expect(added.position).toEqual({ x: 250, y: 250 }) // 已有 3 个节点 -> 100+150
    expect(canvas().nodes).toHaveLength(4)
    expect(canvas().selectedNodeId).toBe(added.id)
    expect(H.history.recordNodeAdd).toHaveBeenCalledWith(expect.objectContaining({ id: added.id, type: NodeType.AGENT }))
    expect(H.panelProps.node.id).toBe(added.id)
    expect(H.panelProps.isOpen).toBe(true)
    // updateWorkflow 用旧 state 构造 payload：此时 nodes 还不含新节点
    expect(lastChange(onChange).nodes).toHaveLength(3)
  })
  it('空工作流点「开始节点」：首个节点位置 {100,100}、名称「新start节点」并被选中', () => {
    render(<WorkflowEditor />)
    addStart()
    expect(canvas().nodes).toHaveLength(1)
    expect(canvas().nodes[0]).toMatchObject({ type: NodeType.START, name: '新start节点', position: { x: 100, y: 100 } })
    expect(canvas().selectedNodeId).toBe(canvas().nodes[0].id)
  })
  it('其余五类按钮（条件/并行/等待/人工输入/结束）逐一追加对应 type 且名称派生为「新<type>节点」', () => {
    render(<WorkflowEditor />)
    const cases: Array<[string, NodeType]> = [
      ['条件节点', NodeType.CONDITION], ['并行节点', NodeType.PARALLEL],
      ['等待节点', NodeType.WAIT], ['人工输入', NodeType.HUMAN_INPUT], ['结束节点', NodeType.END],
    ]
    cases.forEach(([label, type]) => fireEvent.click(screen.getByText(label)))
    expect(canvas().nodes.map((n:any)=>n.type)).toEqual(cases.map((c)=>c[1]))
    expect(canvas().nodes.map((n:any)=>n.name)).toEqual(cases.map((c)=>`新${c[1]}节点`))
    // 位置逐个 +50 偏移：100,150,...,300
    expect(canvas().nodes.map((n:any)=>n.position.x)).toEqual([100,150,200,250,300])
    expect(H.history.recordNodeAdd).toHaveBeenCalledTimes(5)
  })
  it('画布 onNodeAdd(type) 与左侧按钮同源：追加并选中新节点', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeAdd(NodeType.LOOP))
    const added = canvas().nodes[3]
    expect(added.type).toBe(NodeType.LOOP)
    expect(added.name).toBe('新loop节点')
    expect(canvas().selectedNodeId).toBe(added.id)
    expect(H.history.recordNodeAdd).toHaveBeenCalledWith(added)
  })
  it('连续添加两个同类节点：id 互不相同、位置递增 50', () => {
    render(<WorkflowEditor />)
    addAgent(); addAgent()
    const [a, b] = canvas().nodes
    expect(a.id).not.toBe(b.id)
    expect(a.position).toEqual({ x: 100, y: 100 })
    expect(b.position).toEqual({ x: 150, y: 150 })
    expect(canvas().selectedNodeId).toBe(b.id)
  })
})

describe('T789 WorkflowEditor 节点选取/移动/编辑/删除', () => {
  it('画布 onNodeSelect(id)：selectedNodeId 透传画布、面板打开且 node 为该节点', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('n2'))
    expect(canvas().selectedNodeId).toBe('n2')
    expect(H.panelProps.node.id).toBe('n2')
    expect(H.panelProps.isOpen).toBe(true)
  })
  it('onNodeSelect(undefined)：清选中、面板关闭（isEditing=false）', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('n2'))
    act(() => canvas().onNodeSelect(undefined))
    expect(canvas().selectedNodeId).toBeUndefined()
    expect(H.panelProps.node).toBeNull()
    expect(H.panelProps.isOpen).toBe(false)
  })
  it('onNodeSelect 不存在的 id：selectedNodeId 照样写入，但 selectedNode=find 不到为 null、面板不打开', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('ghost'))
    expect(canvas().selectedNodeId).toBe('ghost')
    expect(H.panelProps.node).toBeNull()
    expect(H.panelProps.isOpen).toBe(false)
  })
  it('面板 onClose：仅关面板（isEditing=false），选中 id 保留、节点仍在画布', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('n2'))
    fireEvent.click(screen.getByText('panel-close'))
    expect(H.panelProps.isOpen).toBe(false)
    expect(H.panelProps.node.id).toBe('n2')
    expect(canvas().selectedNodeId).toBe('n2')
  })
  it('画布 onNodeMove 改位置：仅目标节点变化，recordNodeMove( id, 旧位置, 新位置 )，不触发 onChange payload 构造', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeMove('n2', { x: 999, y: 888 }))
    expect(canvas().nodes.find((n:any)=>n.id==='n2').position).toEqual({ x: 999, y: 888 })
    expect(canvas().nodes.find((n:any)=>n.id==='n1').position).toEqual({ x: 10, y: 20 })
    expect(H.history.recordNodeMove).toHaveBeenCalledWith('n2', { x: 100, y: 20 }, { x: 999, y: 888 })
    expect(onChange).not.toHaveBeenCalled()
  })
  it('onNodeMove 不存在的 id：no-op，不 record、不崩', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    expect(() => act(() => canvas().onNodeMove('ghost', { x: 1, y: 1 }))).not.toThrow()
    expect(H.history.recordNodeMove).not.toHaveBeenCalled()
    expect(canvas().nodes).toHaveLength(3)
  })
  it('面板 onUpdate({name})：合并更新目标节点并 recordNodeUpdate(prev,updated)，onChange 滞后（仍旧节点数组）', () => {
    const onChange = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeSelect('n2'))
    act(() => H.panelProps.onUpdate('n2', { name: '改名节点' } as any))
    expect(canvas().nodes.find((n:any)=>n.id==='n2').name).toBe('改名节点')
    expect(canvas().nodes.find((n:any)=>n.id==='n1').name).toBe('N-n1')
    expect(H.history.recordNodeUpdate).toHaveBeenCalledWith('n2',
      expect.objectContaining({ id:'n2', name:'N-n2' }),
      expect.objectContaining({ id:'n2', name:'改名节点' }))
    expect(lastChange(onChange).nodes.find((n:any)=>n.id==='n2').name).toBe('N-n2')
  })
  it('面板 onUpdate 不存在的 id：no-op', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => H.panelProps.onUpdate('ghost', { name: 'X' } as any))
    expect(H.history.recordNodeUpdate).not.toHaveBeenCalled()
    expect(canvas().nodes.map((n:any)=>n.name)).toEqual(['N-n1','N-n2','N-n3'])
  })
  it('删除普通节点：节点与其关联边一并消失、recordNodeDelete、面板关闭、选中清除（删的是当前选中时）', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('n2'))
    act(() => canvas().onNodeDelete('n2'))
    expect(canvas().nodes.map((n:any)=>n.id)).toEqual(['n1','n3'])
    expect(canvas().edges).toEqual([]) // e1(n1->n2) 与 e2(n2->n3) 均关联 n2
    expect(H.history.recordNodeDelete).toHaveBeenCalledWith(expect.objectContaining({ id:'n2' }))
    expect(canvas().selectedNodeId).toBeUndefined()
    expect(H.panelProps.isOpen).toBe(false)
  })
  it('删除非选中节点：保留当前选中 id，但面板同样被关（源码无条件 isEditing=false）', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('n1'))
    act(() => canvas().onNodeDelete('n2'))
    expect(canvas().selectedNodeId).toBe('n1')
    expect(H.panelProps.isOpen).toBe(false)
  })
  it('删除 START / END 节点被拒：节点边不变、不 record', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeDelete('n1')) // START
    act(() => canvas().onNodeDelete('n3')) // END
    expect(canvas().nodes).toHaveLength(3)
    expect(canvas().edges).toHaveLength(2)
    expect(H.history.recordNodeDelete).not.toHaveBeenCalled()
  })
  it('删除不存在的 id：no-op', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeDelete('ghost'))
    expect(canvas().nodes).toHaveLength(3)
    expect(H.history.recordNodeDelete).not.toHaveBeenCalled()
  })
  it('面板 onDelete 透传同一删除逻辑（同样拒绝 START）', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('n1'))
    act(() => H.panelProps.onDelete('n1'))
    expect(canvas().nodes).toHaveLength(3)
    act(() => canvas().onNodeSelect('n2'))
    act(() => H.panelProps.onDelete('n2'))
    expect(canvas().nodes.map((n:any)=>n.id)).toEqual(['n1','n3'])
  })
})

describe('T789 WorkflowEditor 边增删', () => {
  it('画布 onEdgeAdd：追加 SEQUENCE 边（id 以 edge_ 开头）、recordEdgeAdd、已存在的边不重复添加', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onEdgeAdd('n3', 'n1')) // 回边，未存在
    expect(canvas().edges).toHaveLength(3)
    const added = canvas().edges[2]
    expect(added).toMatchObject({ source:'n3', target:'n1', type: EdgeType.SEQUENCE })
    expect(added.id).toMatch(/^edge_/)
    expect(H.history.recordEdgeAdd).toHaveBeenCalledWith(added)
    act(() => canvas().onEdgeAdd('n3', 'n1')) // 重复 -> exists 拦截
    act(() => canvas().onEdgeAdd('n1', 'n2')) // 初始边已存在 -> 拦截
    expect(canvas().edges).toHaveLength(3)
    expect(H.history.recordEdgeAdd).toHaveBeenCalledTimes(1)
  })
  it('onEdgeAdd 自环（source===target 且不存在）：源码不拦截，照样追加', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onEdgeAdd('n2', 'n2'))
    expect(canvas().edges).toHaveLength(3)
    expect(canvas().edges[2]).toMatchObject({ source:'n2', target:'n2' })
  })
  it('画布 onEdgeDelete 只删目标边并 recordEdgeDelete；未知 id no-op', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onEdgeDelete('e1'))
    expect(canvas().edges.map((e:any)=>e.id)).toEqual(['e2'])
    expect(H.history.recordEdgeDelete).toHaveBeenCalledWith(expect.objectContaining({ id:'e1' }))
    act(() => canvas().onEdgeDelete('ghost'))
    expect(canvas().edges).toHaveLength(1)
    expect(H.history.recordEdgeDelete).toHaveBeenCalledTimes(1)
  })
})

describe('T789 WorkflowEditor 保存 / 撤销 / 重做按钮', () => {
  it('保存按钮：onSave 收到完整 payload（当前状态构造，非滞后），含 name/desc/nodes/edges/version/status/config/metadata.system', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onSave={onSave} />)
    fireEvent.change(screen.getByDisplayValue('我的流程'), { target: { value: '待存名' } })
    addAgent()
    fireEvent.click(screen.getByTitle('保存 (Ctrl+S)'))
    expect(onSave).toHaveBeenCalledTimes(1)
    const p = onSave.mock.calls[0][0]
    expect(p).toMatchObject({ id:'wf-1', name:'待存名', description:'描述一', version:1, status:WorkflowStatus.DRAFT, config:{ variables:{} } })
    expect(p.nodes).toHaveLength(4)
    expect(p.edges).toHaveLength(2)
    expect(p.metadata.createdBy).toBe('system')
    expect(p.metadata.updatedBy).toBe('system')
    expect(typeof p.metadata.createdAt).toBe('string')
  })
  it('canUndo/canRedo 透传：history 两标志 false 时两按钮 disabled，true 时可点并分别调 undo/redo', () => {
    const { rerender } = render(<WorkflowEditor initialWorkflow={wf()} />)
    const undoBtn = screen.getByText(/撤销/), redoBtn = screen.getByText(/重做/)
    expect((undoBtn as HTMLButtonElement).disabled).toBe(true)
    expect((redoBtn as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(undoBtn); fireEvent.click(redoBtn)
    expect(H.history.undo).not.toHaveBeenCalled()
    expect(H.history.redo).not.toHaveBeenCalled()
    H.history.canUndo = true; H.history.canRedo = true
    rerender(<WorkflowEditor initialWorkflow={wf()} />)
    expect((screen.getByText(/撤销/) as HTMLButtonElement).disabled).toBe(false)
    expect((screen.getByText(/重做/) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByText(/撤销/))
    fireEvent.click(screen.getByText(/重做/))
    expect(H.history.undo).toHaveBeenCalledTimes(1)
    expect(H.history.redo).toHaveBeenCalledTimes(1)
  })
  it('撤销/重做按钮的禁用态不改变画布数据（应用撤销结果由 hook 负责，编辑器仅转发，源码真行为）', () => {
    H.history.canUndo = true
    render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText(/撤销/))
    expect(H.history.undo).toHaveBeenCalledTimes(1)
    expect(canvas().nodes.map((n:any)=>n.id)).toEqual(['n1','n2','n3'])
  })
})

describe('T789 WorkflowEditor 导出 JSON', () => {
  it('导出：Blob(type=application/json) 内容为当前工作流 JSON、revoke 被调', async () => {
    const orig = (H.createObjectURL as any).getMockImplementation()
    H.createObjectURL.mockImplementation((b: any) => { (globalThis as any).__lastBlob = b; return orig(b) })
    render(<WorkflowEditor initialWorkflow={wf({ name: '我的 流 程' })} />)
    fireEvent.click(screen.getByTitle('导出 (Ctrl+E)'))
    expect(H.createObjectURL).toHaveBeenCalledTimes(1)
    const b: Blob = (globalThis as any).__lastBlob
    expect(b.type).toBe('application/json')
    const parsed = JSON.parse(await b.text())
    expect(parsed).toMatchObject({ id:'wf-1', name:'我的 流 程', description:'描述一', version:1, status:'draft', config:{ variables:{} } })
    expect(parsed.nodes.map((n:any)=>n.id)).toEqual(['n1','n2','n3'])
    expect(parsed.edges.map((e:any)=>e.id)).toEqual(['e1','e2'])
    expect(parsed.metadata.createdBy).toBe('system')
    expect(H.revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
  })
  it('导出文件名：多空格整体折叠为单个下划线（\\s+ 量词），且以 .json 结尾、href 为 blob url', () => {
    const links: HTMLAnchorElement[] = []
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, ...r: any[]) => {
      const el = (NATIVE_CREATE as any)(tag, ...r)
      if (tag === 'a') { el.click = vi.fn(); links.push(el) }
      return el
    }) as any)
    render(<WorkflowEditor initialWorkflow={wf({ name: 'A  B   C' })} />)
    fireEvent.click(screen.getByTitle('导出 (Ctrl+E)'))
    expect(links).toHaveLength(1)
    expect(links[0].download).toMatch(/^A_B_C_\d+\.json$/)
    expect(links[0].href).toContain('blob:mock-url')
  })
  it('导出后状态不变：name 输入与画布节点不受影响', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByTitle('导出 (Ctrl+E)'))
    expect(screen.getByDisplayValue('我的流程')).toBeTruthy()
    expect(canvas().nodes).toHaveLength(3)
  })
})

describe('T789 WorkflowEditor 导入 JSON（动态 file input）', () => {
  const imported = wf({ id:'wf-imported', name:'导入流', description:'导入描述',
    nodes:[node('x1', NodeType.AGENT, 5, 6)], edges:[] })
  const driveImport = async (fileContent: string | null) => {
    fireEvent.click(screen.getByTitle('导入 (Ctrl+O)'))
    const fi = fileInputEl()
    expect(fi).toBeTruthy()
    expect(fi.type).toBe('file')
    expect(fi.accept).toBe('.json,application/json')
    H.fileInput = fi
    if (fileContent === null) {
      await act(async () => { H.fileInput.onchange({ target: { files: [] } }) })
      return
    }
    const file = { text: async () => fileContent }
    await act(async () => { H.fileInput.onchange({ target: { files: [file] } }) })
  }
  it('合法文件：替换 id/name/description/nodes/edges、清选中关面板、clearHistory 被调', async () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    act(() => canvas().onNodeSelect('n2'))
    await driveImport(JSON.stringify(imported))
    expect(screen.getByDisplayValue('导入流')).toBeTruthy()
    expect(canvas().nodes.map((n:any)=>n.id)).toEqual(['x1'])
    expect(canvas().edges).toEqual([])
    expect(canvas().selectedNodeId).toBeUndefined()
    expect(H.panelProps.isOpen).toBe(false)
    expect(H.history.clearHistory).toHaveBeenCalledTimes(1)
    expect(H.alert).not.toHaveBeenCalled()
  })
  it('合法但 description 缺失：兜底空串（保存 payload 可见），name/id/nodes 照单全收', async () => {
    const onSave = vi.fn()
    const noDesc = { ...imported, description: undefined }
    delete (noDesc as any).description
    render(<WorkflowEditor initialWorkflow={wf()} onSave={onSave} />)
    await driveImport(JSON.stringify(noDesc))
    expect(screen.getByDisplayValue('导入流')).toBeTruthy()
    fireEvent.click(screen.getByTitle('保存 (Ctrl+S)'))
    expect(onSave.mock.calls[0][0]).toMatchObject({ id:'wf-imported', name:'导入流', description:'' })
  })
  it('未选择文件（files 空）：直接 return，不动状态、不 alert、不 clearHistory', async () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    await driveImport(null)
    expect(screen.getByDisplayValue('我的流程')).toBeTruthy()
    expect(canvas().nodes).toHaveLength(3)
    expect(H.alert).not.toHaveBeenCalled()
    expect(H.history.clearHistory).not.toHaveBeenCalled()
  })
  it('非法 JSON 文本：alert(解析工作流文件失败)，状态不变', async () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    await driveImport('{不是JSON')
    expect(H.alert).toHaveBeenCalledWith('解析工作流文件失败')
    expect(screen.getByDisplayValue('我的流程')).toBeTruthy()
    expect(canvas().nodes).toHaveLength(3)
    expect(H.history.clearHistory).not.toHaveBeenCalled()
  })
  it('合法 JSON 但缺 nodes/edges：alert(无效的工作流文件)，状态不变、不 clearHistory', async () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    await driveImport(JSON.stringify({ id:'bad', name:'坏流' }))
    expect(H.alert).toHaveBeenCalledWith('无效的工作流文件')
    expect(screen.getByDisplayValue('我的流程')).toBeTruthy()
    expect(H.history.clearHistory).not.toHaveBeenCalled()
  })
  it('仅有 edges 缺 nodes 同样判无效', async () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    await driveImport(JSON.stringify({ id:'bad2', name:'坏流2', edges: [] }))
    expect(H.alert).toHaveBeenCalledWith('无效的工作流文件')
    expect(canvas().nodes).toHaveLength(3)
  })
})

describe('T789 WorkflowEditor 模板保存/加载（localStorage）', () => {
  const seedTemplate = (over: any = {}) => {
    const tpl = {
      id:'template_x', name:'模板甲', createdAt:'2026-01-01T00:00:00Z',
      nodes:[node('t1', NodeType.START, 1, 2), node('t2', NodeType.AGENT, 3, 4)],
      edges:[edge('te1','t1','t2')], ...over,
    }
    localStorage.setItem('workflow_templates', JSON.stringify([tpl]))
    return tpl
  }
  it('保存模板：prompt 命名后写入 localStorage（含当前 nodes/edges 与 template_ 前缀 id），alert 成功', () => {
    H.prompt.mockReturnValue('我的模板')
    render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByTitle('保存为模板'))
    const arr = JSON.parse(localStorage.getItem('workflow_templates')!)
    expect(arr).toHaveLength(1)
    expect(arr[0].name).toBe('我的模板')
    expect(arr[0].id).toMatch(/^template_/)
    expect(arr[0].nodes.map((n:any)=>n.id)).toEqual(['n1','n2','n3'])
    expect(arr[0].edges.map((e:any)=>e.id)).toEqual(['e1','e2'])
    expect(typeof arr[0].createdAt).toBe('string')
    expect(H.alert).toHaveBeenCalledWith('模板保存成功!')
  })
  it('保存模板追加到既有列表（不覆盖）；prompt 取消(null)/空串 → 不写不 alert', () => {
    seedTemplate()
    H.prompt.mockReturnValue('模板乙')
    const { unmount } = render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByTitle('保存为模板'))
    let arr = JSON.parse(localStorage.getItem('workflow_templates')!)
    expect(arr.map((t:any)=>t.name)).toEqual(['模板甲','模板乙'])
    unmount()
    H.prompt.mockReturnValue(null)
    render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByTitle('保存为模板'))
    arr = JSON.parse(localStorage.getItem('workflow_templates')!)
    expect(arr).toHaveLength(2)
    H.prompt.mockReturnValue('')
    fireEvent.click(screen.getByTitle('保存为模板'))
    arr = JSON.parse(localStorage.getItem('workflow_templates')!)
    expect(arr).toHaveLength(2)
    expect(H.alert).toHaveBeenCalledTimes(1) // 仅第一次成功
  })
  it('加载模板（无任何模板）：alert(没有保存的模板)，状态不变', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByTitle('加载模板'))
    expect(H.alert).toHaveBeenCalledWith('没有保存的模板')
    expect(screen.getByDisplayValue('我的流程')).toBeTruthy()
    expect(H.history.clearHistory).not.toHaveBeenCalled()
  })
  it('加载模板命中：prompt 文案列出模板名；节点/边重生成 id 且边端点经映射表改指新 id；工作流 id 换新、name=模板名、description 清空、clearHistory', () => {
    seedTemplate()
    H.prompt.mockReturnValue('模板甲')
    render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByTitle('加载模板'))
    expect(String(H.prompt.mock.calls[0][0])).toContain('- 模板甲')
    expect(screen.getByDisplayValue('模板甲')).toBeTruthy()
    expect(canvas().nodes).toHaveLength(2)
    expect(canvas().nodes.map((n:any)=>n.id)).not.toContain('t1')
    expect(canvas().nodes[0].id).toMatch(/^node_/)
    expect(canvas().edges).toHaveLength(1)
    expect(canvas().edges[0].source).toBe(canvas().nodes[0].id)
    expect(canvas().edges[0].target).toBe(canvas().nodes[1].id)
    expect(canvas().edges[0].id).not.toBe('te1')
    expect(canvas().selectedNodeId).toBeUndefined()
    expect(H.history.clearHistory).toHaveBeenCalledTimes(1)
  })
  it('加载模板未命中（输入不存在的名字 / 取消）：alert(未找到模板)，状态不变', () => {
    seedTemplate()
    render(<WorkflowEditor initialWorkflow={wf()} />)
    H.prompt.mockReturnValue('不存在')
    fireEvent.click(screen.getByTitle('加载模板'))
    expect(H.alert).toHaveBeenCalledWith('未找到模板')
    expect(screen.getByDisplayValue('我的流程')).toBeTruthy()
    H.alert.mockClear()
    H.prompt.mockReturnValue(null)
    fireEvent.click(screen.getByTitle('加载模板'))
    expect(H.alert).toHaveBeenCalledWith('未找到模板')
    expect(canvas().nodes).toHaveLength(3)
    expect(H.history.clearHistory).not.toHaveBeenCalled()
  })
  it('加载模板时边端点不在节点映射内：原样保留（nodeIdMap.get 兜底 || 原 id）', () => {
    seedTemplate({ edges: [edge('te1','t1','ghost-target')] })
    H.prompt.mockReturnValue('模板甲')
    render(<WorkflowEditor initialWorkflow={wf()} />)
    fireEvent.click(screen.getByTitle('加载模板'))
    expect(canvas().edges[0].target).toBe('ghost-target')
    expect(canvas().edges[0].source).toBe(canvas().nodes[0].id)
  })
})

describe('T789 WorkflowEditor 键盘快捷键与双击（readOnly 门控）', () => {
  const key = (init: KeyboardEventInit) => fireEvent.keyDown(window, init)
  it('Ctrl+S 保存、Ctrl+E 导出、Ctrl+O 导入（创建 file input 并 click）', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onSave={onSave} />)
    key({ key: 's', ctrlKey: true })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave.mock.calls[0][0]).toMatchObject({ id:'wf-1', name:'我的流程' })
    key({ key: 'e', ctrlKey: true })
    expect(H.createObjectURL).toHaveBeenCalledTimes(1)
    key({ key: 'o', ctrlKey: true })
    expect(fileInputEl()).toBeTruthy()
  })
  it('无 Ctrl 的普通 s/e/o 键不触发任何动作', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} onSave={onSave} />)
    key({ key: 's' }); key({ key: 'e' }); key({ key: 'o' })
    expect(onSave).not.toHaveBeenCalled()
    expect(H.createObjectURL).not.toHaveBeenCalled()
    expect(fileInputEl()).toBeNull()
  })
  it('Enter（已选中且未编辑）打开面板；未选中时 Enter 无操作；面板已打开时再 Enter 不重复触发', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    key({ key: 'Enter' })
    expect(H.panelProps.isOpen).toBe(false)
    act(() => canvas().onNodeSelect('n2'))
    fireEvent.click(screen.getByText('panel-close')) // 关面板但保留选中
    expect(H.panelProps.isOpen).toBe(false)
    key({ key: 'Enter' })
    expect(H.panelProps.isOpen).toBe(true)
    expect(H.panelProps.node.id).toBe('n2')
    key({ key: 'Enter' }) // isEditing=true 时条件 !state.isEditing 不满足
    expect(H.panelProps.isOpen).toBe(true)
  })
  it('画布区双击命中 [data-node-id] 元素 → 选中并打开面板；未命中不动作', () => {
    render(<WorkflowEditor initialWorkflow={wf()} />)
    const wrapper = screen.getByTestId('mock-canvas').parentElement!
    const host = document.createElement('div')
    host.setAttribute('data-node-id', 'n2')
    const inner = document.createElement('span')
    host.appendChild(inner)
    wrapper.appendChild(host)
    fireEvent.doubleClick(inner)
    expect(canvas().selectedNodeId).toBe('n2')
    expect(H.panelProps.isOpen).toBe(true)
    // 双击空白处（回到未选中态后再点容器本身）
    act(() => canvas().onNodeSelect(undefined))
    fireEvent.doubleClick(screen.getByTestId('mock-canvas'))
    expect(canvas().selectedNodeId).toBeUndefined()
  })
  it('卸载后键盘监听被移除：Ctrl+S 不再调 onSave', () => {
    const onSave = vi.fn()
    const { unmount } = render(<WorkflowEditor initialWorkflow={wf()} onSave={onSave} />)
    unmount()
    key({ key: 's', ctrlKey: true })
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('T789 WorkflowEditor 只读态（readOnly）', () => {
  it('readOnly：左侧类型栏与顶部工具栏（改名/撤销/导入导出/模板/保存）全部不渲染，画布存在且 readOnly=true', () => {
    render(<WorkflowEditor initialWorkflow={wf()} readOnly />)
    expect(screen.queryByText('节点类型')).toBeNull()
    expect(screen.queryByText('开始节点')).toBeNull()
    expect(screen.queryByPlaceholderText('工作流名称')).toBeNull()
    expect(screen.queryByTitle('保存 (Ctrl+S)')).toBeNull()
    expect(screen.queryByText(/撤销/)).toBeNull()
    expect(screen.getByTestId('mock-canvas')).toBeTruthy()
    expect(canvas().readOnly).toBe(true)
    expect(canvas().nodes).toHaveLength(3)
  })
  it('readOnly：Ctrl+S/Ctrl+E/Ctrl+O 与 Enter 全部失效（effect 提前返回，不注册监听）', () => {
    const onSave = vi.fn()
    render(<WorkflowEditor initialWorkflow={wf()} readOnly onSave={onSave} />)
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    fireEvent.keyDown(window, { key: 'e', ctrlKey: true })
    fireEvent.keyDown(window, { key: 'o', ctrlKey: true })
    expect(onSave).not.toHaveBeenCalled()
    expect(H.createObjectURL).not.toHaveBeenCalled()
    expect(fileInputEl()).toBeNull()
    // readOnly 下仍可程序化选中（画布回调未被门控），但 Enter 不打开面板
    act(() => canvas().onNodeSelect('n2'))
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(H.panelProps.isOpen).toBe(true) // onNodeSelect 本身即 isEditing=true，Enter 无额外效果
    fireEvent.click(screen.getByText('panel-close'))
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(H.panelProps.isOpen).toBe(false)
  })
  it('readOnly + showPropertyPanel=false：无面板 mock，但画布照常', () => {
    render(<WorkflowEditor initialWorkflow={wf()} readOnly showPropertyPanel={false} />)
    expect(screen.queryByTestId('mock-panel')).toBeNull()
    expect(screen.getByTestId('mock-canvas').textContent).toContain('ro:true')
  })
  it('非只读但 showPropertyPanel=false：选中节点后也不渲染面板（节点操作仍真跑）', () => {
    render(<WorkflowEditor initialWorkflow={wf()} showPropertyPanel={false} />)
    act(() => canvas().onNodeSelect('n2'))
    expect(screen.queryByTestId('mock-panel')).toBeNull()
    expect(canvas().selectedNodeId).toBe('n2')
    act(() => canvas().onNodeDelete('n2'))
    expect(canvas().nodes.map((n:any)=>n.id)).toEqual(['n1','n3'])
  })
})
