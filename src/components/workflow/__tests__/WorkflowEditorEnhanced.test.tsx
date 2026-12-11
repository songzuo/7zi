import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import React from 'react'
import { NodeType, EdgeType, WorkflowStatus } from '@/types/workflow'
import type { WorkflowDefinition, WorkflowNode, WorkflowEdge } from '@/types/workflow'

// 子组件(index 桶文件/Palette/Toolbar/Canvas/ContextMenu)为外部边界 mock；
// Enhanced 自身的 editorState/history/回调透传状态机真跑。
const H = vi.hoisted(() => ({
  canvasProps: null as any,
  paletteProps: null as any,
  toolbarProps: null as any,
  menuProps: null as any,
  editorProps: null as any,
  resetView: vi.fn(),
  fitToContent: vi.fn(),
  openMenu: vi.fn(),
  closeMenu: vi.fn(),
  menuState: { isOpen: false, x: 10, y: 20, nodeId: '' } as any,
}))

// 按真实来源文件 mock（与 WorkflowEditorEnhanced.tsx 的直引表一一对应；
// 拆环后组件不再从 '../index' barrel 导入，mock 桶文件将不再命中）。
vi.mock('../WorkflowCanvas.enhanced', () => {
  const Canvas = React.forwardRef((props: any, ref: any) => {
    H.canvasProps = props
    React.useImperativeHandle(ref, () => ({
      getBoundingClientRect: () => ({ width: 400, height: 300 }),
      resetView: H.resetView,
      fitToContent: H.fitToContent,
    }))
    return (
      <div data-testid="mock-canvas">
        <span>nodes:{props.nodes.map((n: any) => n.id).join(',')}</span>
        <span>selected:{props.selectedNodeId || ''}</span>
      </div>
    )
  })
  return { WorkflowCanvas: Canvas }
})

vi.mock('../NodePalette', () => ({
  NodePalette: (props: any) => {
    H.paletteProps = props
    return (
      <div data-testid="mock-palette">
        <span>disabled:{String(props.disabled)}</span>
        <button onClick={() => props.onNodeClick(NodeType.AGENT)}>palette-add</button>
      </div>
    )
  },
  getDefaultNodeConfig: (type: string) => ({
    name: `默认-${type}`, description: 'desc', config: { foo: 1 },
  }),
}))

vi.mock('../WorkflowToolbar', () => ({
  WorkflowToolbar: (props: any) => {
    H.toolbarProps = props
    return (
      <div data-testid="mock-toolbar">
        <span>zoom:{props.zoom}</span><span>snap:{String(props.snapToGrid)}</span>
        <span>ro:{String(props.readOnly)}</span>
        <button onClick={props.onZoomIn}>zoom-in</button>
        <button onClick={props.onZoomOut}>zoom-out</button>
        <button onClick={props.onResetView}>reset-view</button>
        <button onClick={props.onFitToContent}>fit</button>
        <button onClick={props.onToggleSnapToGrid}>toggle-snap</button>
        <button onClick={props.onSave}>save</button>
        <button onClick={props.onUndo}>undo</button>
        <button onClick={props.onRedo}>redo</button>
        <button onClick={props.onExportJson}>export</button>
        <button onClick={props.onFullscreen}>fullscreen</button>
        <button onClick={props.onImportTemplate}>import-template</button>
      </div>
    )
  },
}))

vi.mock('../NodeContextMenu', () => ({
  NodeContextMenu: (props: any) => {
    H.menuProps = props
    return (
      <div data-testid="mock-menu">
        <span>start:{String(props.isStartNode)}</span><span>end:{String(props.isEndNode)}</span>
        <span>xy:{props.x},{props.y}</span>
        <button onClick={() => props.onItemClick({ id: 'delete' })}>menu-delete</button>
        <button onClick={() => props.onItemClick({ id: 'copy' })}>menu-copy</button>
        <button onClick={() => props.onItemClick({ id: 'set-as-start' })}>menu-set-start</button>
        <button onClick={() => props.onItemClick({ id: 'unknown' })}>menu-unknown</button>
        <button onClick={props.onClose}>menu-close</button>
      </div>
    )
  },
  useNodeContextMenu: () => ({ menuState: H.menuState, openMenu: H.openMenu, closeMenu: H.closeMenu }),
}))

vi.mock('../NodeEditorPanel', () => ({
  NodeEditorPanel: (props: any) => {
    H.editorProps = props
    if (!props.isOpen) return <div data-testid="mock-editor-closed" />
    return (
      <div data-testid="mock-editor">
        <span>editor-node:{props.node?.id || ''}</span>
        <button onClick={() => props.onUpdate(props.node.id, { name: '已更新节点' })}>editor-save</button>
        <button onClick={props.onClose}>editor-close</button>
        <button onClick={() => props.onDelete?.(props.node.id)}>editor-delete</button>
      </div>
    )
  },
}))

import { WorkflowEditorEnhanced } from '../WorkflowEditorEnhanced'

const node = (id: string, type = NodeType.AGENT, x = 0, y = 0): WorkflowNode => ({
  id, type, name: `N-${id}`, position: { x, y }, config: {},
})
const edge = (id: string, source: string, target: string): WorkflowEdge => ({
  id, source, target, type: EdgeType.SEQUENCE,
})
const wf = (over: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  id: 'wf-1', name: '我的流程', description: 'd1', version: 1, status: WorkflowStatus.DRAFT,
  nodes: [node('n1', NodeType.START, 10, 20), node('n2', NodeType.AGENT, 100, 20)],
  edges: [edge('e1', 'n1', 'n2')],
  config: { variables: {} },
  metadata: { createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', createdBy: 'system', updatedBy: 'system' },
  ...over,
})
const lastCall = (fn: any) => fn.mock.calls[fn.mock.calls.length - 1][0]
const canvas = () => H.canvasProps

beforeEach(() => {
  H.menuState = { isOpen: false, x: 10, y: 20, nodeId: '' }
  H.editorProps = null
  vi.clearAllMocks()
})
afterEach(() => vi.restoreAllMocks())

describe('WorkflowEditorEnhanced 渲染与初始态（与 plain 的差异：Palette+增强Toolbar+增强Canvas+右键菜单，无名称输入/属性面板）', () => {
  it('默认渲染标题/版本、Palette、Toolbar、Canvas，空工作流占位', () => {
    render(<WorkflowEditorEnhanced />)
    expect(screen.getByText('工作流编辑器')).toBeTruthy()
    expect(screen.getByText('v1.12.3 增强版')).toBeTruthy()
    expect(screen.getByTestId('mock-palette')).toBeTruthy()
    expect(screen.getByTestId('mock-canvas')).toBeTruthy()
    expect(screen.getByText('zoom:1')).toBeTruthy()
    expect(screen.getByText('snap:true')).toBeTruthy()
    expect(canvas().nodes).toEqual([])
  })
  it('initialWorkflow 的 id/name/nodes/edges 进入状态并透传画布', () => {
    const w = wf()
    render(<WorkflowEditorEnhanced initialWorkflow={w} />)
    expect(canvas().nodes.map((n: any) => n.id)).toEqual(['n1', 'n2'])
    expect(canvas().edges).toEqual(w.edges)
  })
  it('showPalette=false 隐藏左栏与标题但画布仍在', () => {
    render(<WorkflowEditorEnhanced showPalette={false} />)
    expect(screen.queryByText('工作流编辑器')).toBeNull()
    expect(screen.queryByTestId('mock-palette')).toBeNull()
    expect(screen.getByTestId('mock-canvas')).toBeTruthy()
  })
  it('className 透传根容器', () => {
    const { container } = render(<WorkflowEditorEnhanced className="enh-x" showPalette={false} />)
    expect(container.querySelector('.enh-x')).toBeTruthy()
  })
  it('只读态：Palette disabled、Toolbar/Canvas readOnly', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} readOnly />)
    expect(H.paletteProps.disabled).toBe(true)
    expect(H.toolbarProps.readOnly).toBe(true)
    expect(canvas().readOnly).toBe(true)
  })
})

describe('WorkflowEditorEnhanced 节点/边操作与回调透传', () => {
  it('Palette 点击在画布中心添加节点（400x300/zoom1 → 110,110），onChange 载荷来自默认配置', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced onChange={onChange} />)
    fireEvent.click(screen.getByText('palette-add'))
    const w = lastCall(onChange)
    expect(w.nodes).toHaveLength(1)
    expect(w.nodes[0].type).toBe(NodeType.AGENT)
    expect(w.nodes[0].name).toBe('默认-agent')
    expect(w.nodes[0].position).toEqual({ x: 110, y: 110 })
    expect(w.nodes[0].config).toEqual({ foo: 1 })
    expect(w.status).toBe(WorkflowStatus.DRAFT)
    expect(w.version).toBe(1)
    expect(canvas().selectedNodeId).toBe(w.nodes[0].id)
  })
  it('画布 onNodeAdd 追加节点且 onChange 同步', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeAdd(NodeType.END, { x: 5, y: 6 }))
    const w = lastCall(onChange)
    expect(w.nodes).toHaveLength(3)
    expect(w.nodes[2].type).toBe(NodeType.END)
    expect(w.nodes[2].position).toEqual({ x: 5, y: 6 })
  })
  it('onNodeMove 只更新目标节点位置', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeMove('n2', { x: 77, y: 88 }))
    const w = lastCall(onChange)
    expect(w.nodes.find((n: any) => n.id === 'n2').position).toEqual({ x: 77, y: 88 })
    expect(w.nodes.find((n: any) => n.id === 'n1').position).toEqual({ x: 10, y: 20 })
  })
  it('删除节点同时删除关联边并清选中', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeSelect('n1'))
    act(() => canvas().onNodeDelete('n1'))
    const w = lastCall(onChange)
    expect(w.nodes.map((n: any) => n.id)).toEqual(['n2'])
    expect(w.edges).toEqual([])
    expect(canvas().selectedNodeId).toBeUndefined()
  })
  it('复制节点：新 id、名称加 (副本)、位置 +50/+50 并选中', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeCopy('n2'))
    const w = lastCall(onChange)
    const copy = w.nodes.find((n: any) => n.name.includes('副本'))
    expect(copy).toBeTruthy()
    expect(copy.id).not.toBe('n2')
    expect(copy.position).toEqual({ x: 150, y: 70 })
    expect(canvas().selectedNodeId).toBe(copy.id)
  })
  it('复制不存在节点无回调', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeCopy('nope'))
    expect(onChange).not.toHaveBeenCalled()
  })
  it('设为开始节点：目标 START、原 START 降为 AGENT', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeSetStart('n2'))
    const w = lastCall(onChange)
    expect(w.nodes.find((n: any) => n.id === 'n2').type).toBe(NodeType.START)
    expect(w.nodes.find((n: any) => n.id === 'n1').type).toBe(NodeType.AGENT)
    expect(canvas().selectedNodeId).toBe('n2')
  })
  it('加边：默认 SEQUENCE；condition true/false/自定义 → label YES/NO/原值；重复边忽略', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onEdgeAdd('n2', 'n1'))
    let w = lastCall(onChange)
    expect(w.edges).toHaveLength(2)
    expect(w.edges[1].type).toBe(EdgeType.SEQUENCE)
    expect(w.edges[1].conditionConfig).toBeUndefined()
    // 重复 (n2->n1) 忽略
    act(() => canvas().onEdgeAdd('n2', 'n1', EdgeType.CONDITION, 'true'))
    expect(lastCall(onChange).edges).toHaveLength(2)
    act(() => canvas().onEdgeAdd('n1', 'n2', EdgeType.CONDITION, 'true')) // 已有 e1 同向 → 忽略
    expect(lastCall(onChange).edges).toHaveLength(2)
    // 新分流到不存在目标 id 允许（源码不校验节点存在）
    act(() => canvas().onEdgeAdd('n2', 'n2', EdgeType.CONDITION, 'false'))
    w = lastCall(onChange)
    expect(w.edges[2].conditionConfig).toEqual({ condition: 'false', label: 'NO' })
    act(() => canvas().onEdgeAdd('n2', 'nx', EdgeType.CONDITION, 'x>1'))
    w = lastCall(onChange)
    expect(w.edges[3].conditionConfig).toEqual({ condition: 'x>1', label: 'x>1' })
  })
  it('删边只删目标边', () => {
    const onChange = vi.fn()
    const w0 = wf({ edges: [edge('e1', 'n1', 'n2'), edge('e2', 'n2', 'n1')] })
    render(<WorkflowEditorEnhanced initialWorkflow={w0} onChange={onChange} />)
    act(() => canvas().onEdgeDelete('e1'))
    expect(lastCall(onChange).edges.map((e: any) => e.id)).toEqual(['e2'])
  })
  it('只读：增/移/删/复制/设开始/加边/删边全部 no-op（Palette 点击亦然）', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} readOnly />)
    act(() => canvas().onNodeAdd(NodeType.AGENT, { x: 1, y: 1 }))
    act(() => canvas().onNodeMove('n1', { x: 9, y: 9 }))
    act(() => canvas().onNodeDelete('n1'))
    act(() => canvas().onNodeCopy('n1'))
    act(() => canvas().onNodeSetStart('n2'))
    act(() => canvas().onEdgeAdd('n2', 'n1'))
    act(() => canvas().onEdgeDelete('e1'))
    fireEvent.click(screen.getByText('palette-add'))
    expect(onChange).not.toHaveBeenCalled()
    expect(canvas().nodes).toHaveLength(2)
  })
  it('节点选择透传 selectedNodeId；双击已知节点打开编辑面板并可保存/关闭，未知节点无操作', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    act(() => canvas().onNodeSelect('n2'))
    expect(screen.getByText('selected:n2')).toBeTruthy()
    expect(screen.getByTestId('mock-editor-closed')).toBeTruthy()
    act(() => canvas().onNodeDoubleClick('n1'))
    expect(screen.getByText('editor-node:n1')).toBeTruthy()
    expect(H.editorProps.isOpen).toBe(true)
    fireEvent.click(screen.getByText('editor-save'))
    expect(lastCall(onChange).nodes.find((n: any) => n.id === 'n1').name).toBe('已更新节点')
    // 未知节点不改变当前已打开的编辑面板
    act(() => canvas().onNodeDoubleClick('nope'))
    expect(screen.getByText('editor-node:n1')).toBeTruthy()
    fireEvent.click(screen.getByText('editor-close'))
    expect(screen.getByTestId('mock-editor-closed')).toBeTruthy()
  })
  it('只读时节点编辑面板不提供删除回调', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} readOnly />)
    act(() => canvas().onNodeDoubleClick('n1'))
    expect(screen.getByText('editor-node:n1')).toBeTruthy()
    expect(H.editorProps.onDelete).toBeUndefined()
  })
})

describe('WorkflowEditorEnhanced 工具栏/历史/导出/全屏/右键菜单', () => {
  it('保存回调载荷：id/name/description/nodes/edges/status/version/metadata.system', () => {
    const onSave = vi.fn()
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onSave={onSave} />)
    fireEvent.click(screen.getByText('save'))
    const w = lastCall(onSave)
    expect(w.id).toBe('wf-1'); expect(w.name).toBe('我的流程'); expect(w.description).toBe('d1')
    expect(w.nodes).toHaveLength(2); expect(w.edges).toHaveLength(1)
    expect(w.status).toBe(WorkflowStatus.DRAFT); expect(w.version).toBe(1)
    expect(w.metadata.createdBy).toBe('system')
  })
  it('缩放放大上界 3、缩小下界 0.3；网格切换；重置视图调用画布 resetView 并复位', () => {
    render(<WorkflowEditorEnhanced />)
    for (let i = 0; i < 10; i++) fireEvent.click(screen.getByText('zoom-in'))
    expect(H.toolbarProps.zoom).toBe(3)
    for (let i = 0; i < 20; i++) fireEvent.click(screen.getByText('zoom-out'))
    expect(H.toolbarProps.zoom).toBe(0.3)
    fireEvent.click(screen.getByText('toggle-snap'))
    expect(H.toolbarProps.snapToGrid).toBe(false)
    fireEvent.click(screen.getByText('reset-view'))
    expect(H.resetView).toHaveBeenCalled()
    expect(H.toolbarProps.zoom).toBe(1); expect(H.toolbarProps.snapToGrid).toBe(true)
  })
  it('适应内容调用画布 fitToContent', () => {
    render(<WorkflowEditorEnhanced />)
    fireEvent.click(screen.getByText('fit'))
    expect(H.fitToContent).toHaveBeenCalledTimes(1)
  })
  it('撤销/重做真跑历史栈：加两节点后 undo 回一、redo 回二；栈边界 no-op', () => {
    const onChange = vi.fn()
    render(<WorkflowEditorEnhanced onChange={onChange} />)
    // 初始栈空：undo/redo 无回调
    fireEvent.click(screen.getByText('undo')); fireEvent.click(screen.getByText('redo'))
    expect(onChange).not.toHaveBeenCalled()
    act(() => canvas().onNodeAdd(NodeType.AGENT, { x: 0, y: 0 }))
    act(() => canvas().onNodeAdd(NodeType.END, { x: 9, y: 9 }))
    expect(canvas().nodes).toHaveLength(2)
    fireEvent.click(screen.getByText('undo'))
    expect(canvas().nodes).toHaveLength(1)
    fireEvent.click(screen.getByText('redo'))
    expect(canvas().nodes).toHaveLength(2)
    // 回到栈顶 redo no-op；undo 两次，第一步回1，第二步（index0）no-op 保持1
    const c = onChange.mock.calls.length
    fireEvent.click(screen.getByText('redo')); expect(onChange.mock.calls.length).toBe(c)
    fireEvent.click(screen.getByText('undo')); expect(canvas().nodes).toHaveLength(1)
    const c2 = onChange.mock.calls.length
    fireEvent.click(screen.getByText('undo')); expect(onChange.mock.calls.length).toBe(c2)
  })
  it('导出 JSON：createObjectURL 收到 JSON Blob、文件名=工作流名.json、revoke 调用', async () => {
    let blob: any
    ;(URL as any).createObjectURL = vi.fn((b: any) => { blob = b; return 'blob:fake' })
    ;(URL as any).revokeObjectURL = vi.fn()
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('export'))
    expect(clickSpy).toHaveBeenCalled()
    expect((URL as any).revokeObjectURL).toHaveBeenCalledWith('blob:fake')
    expect(blob.type).toBe('application/json')
    const parsed = JSON.parse(await blob.text())
    expect(parsed.name).toBe('我的流程'); expect(parsed.nodes).toHaveLength(2)
  })
  it('全屏：无元素时 requestFullscreen，已有元素时 exitFullscreen；导入模板会创建文件输入', () => {
    const req = vi.fn(); const exit = vi.fn()
    ;(document.documentElement as any).requestFullscreen = req
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null })
    const inputClick = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    const { rerender } = render(<WorkflowEditorEnhanced />)
    fireEvent.click(screen.getByText('fullscreen'))
    expect(req).toHaveBeenCalled()
    fireEvent.click(screen.getByText('import-template'))
    expect(inputClick).toHaveBeenCalled()
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => document.documentElement })
    ;(document as any).exitFullscreen = exit
    fireEvent.click(screen.getByText('fullscreen'))
    expect(exit).toHaveBeenCalled()
    rerender(<span />)
  })
  it('导入模板：选择合法 JSON 后替换节点/边并触发 onChange', async () => {
    const onChange = vi.fn()
    let capturedInput: HTMLInputElement | undefined
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      capturedInput = this
    })
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    fireEvent.click(screen.getByText('import-template'))
    expect(capturedInput).toBeDefined()
    const file = new File([JSON.stringify({
      id: 'tpl-1', name: '模板流程', description: 'tpl', nodes: [node('tn1', NodeType.START)], edges: [],
    })], 'tpl.json', { type: 'application/json' })
    Object.defineProperty(capturedInput!, 'files', { configurable: true, value: [file] })
    await act(async () => { capturedInput!.onchange?.({ target: capturedInput } as any) })
    expect(screen.getByText('nodes:tn1')).toBeInTheDocument()
    expect(lastCall(onChange).nodes.map((n: any) => n.id)).toEqual(['tn1'])
    expect(lastCall(onChange).name).toBe('模板流程')
  })
  it('导入模板：无效 JSON 不替换当前工作流', async () => {
    const onChange = vi.fn()
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    let capturedInput: HTMLInputElement | undefined
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      capturedInput = this
    })
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    fireEvent.click(screen.getByText('import-template'))
    const file = new File(['not json'], 'bad.json', { type: 'application/json' })
    Object.defineProperty(capturedInput!, 'files', { configurable: true, value: [file] })
    await act(async () => { capturedInput!.onchange?.({ target: capturedInput } as any) })
    expect(alertSpy).toHaveBeenCalledWith('解析工作流文件失败')
    expect(screen.getByText('nodes:n1,n2')).toBeInTheDocument()
  })
  it('右键菜单打开时渲染 isStart/isEnd 与坐标，菜单项回调真实增删/复制/设开始，未知项忽略，关闭透传', () => {
    const onChange = vi.fn()
    H.menuState = { isOpen: true, x: 33, y: 44, nodeId: 'n1' }
    render(<WorkflowEditorEnhanced initialWorkflow={wf()} onChange={onChange} />)
    expect(screen.getByTestId('mock-menu')).toBeTruthy()
    expect(H.menuProps.isStartNode).toBe(true); expect(H.menuProps.isEndNode).toBe(false)
    expect(H.menuProps.x).toBe(33); expect(H.menuProps.y).toBe(44)
    fireEvent.click(screen.getByText('menu-unknown'))
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('menu-copy'))
    expect(lastCall(onChange).nodes).toHaveLength(3)
    fireEvent.click(screen.getByText('menu-set-start'))
    expect(lastCall(onChange).nodes.find((n: any) => n.id === 'n1').type).toBe(NodeType.START)
    fireEvent.click(screen.getByText('menu-delete'))
    expect(lastCall(onChange).nodes.map((n: any) => n.id)).not.toContain('n1')
    fireEvent.click(screen.getByText('menu-close'))
    expect(H.closeMenu).toHaveBeenCalled()
  })
  it('-END 节点右键菜单 isEndNode=true', () => {
    const w0 = wf({ nodes: [node('n1', NodeType.START), node('n9', NodeType.END)], edges: [] })
    H.menuState = { isOpen: true, x: 0, y: 0, nodeId: 'n9' }
    render(<WorkflowEditorEnhanced initialWorkflow={w0} />)
    expect(H.menuProps.isEndNode).toBe(true); expect(H.menuProps.isStartNode).toBe(false)
  })
})
