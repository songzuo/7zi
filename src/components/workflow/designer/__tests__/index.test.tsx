import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { WorkflowDesigner } from '../index'
import { NodeType, EdgeType } from '@/types/workflow'

const nodes = [
  { id: 'a', name: '节点A', type: NodeType.START, position: { x: 0, y: 0 } },
  { id: 'b', name: '节点B', type: NodeType.AGENT, position: { x: 300, y: 0 }, config: { agentId: 'bot-9' } },
]
const edges = [{ id: 'e1', source: 'a', target: 'b', type: EdgeType.SEQUENCE }]

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => {},
  } as DOMRect)
})
afterEach(() => vi.restoreAllMocks())

describe('WorkflowDesigner (index.tsx integration)', () => {
  it('renders canvas + NodeToolbar + PropertyPanel(empty) by default', () => {
    const { container } = render(<WorkflowDesigner nodes={nodes} edges={edges} />)
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(2)
    expect(screen.getByText('添加节点')).toBeTruthy()
    expect(screen.getByText('选择节点查看属性')).toBeTruthy()
  })

  it('NodeToolbar click adds node at canvas center (400,300)', () => {
    const onNodeAdd = vi.fn()
    render(<WorkflowDesigner nodes={nodes} edges={edges} onNodeAdd={onNodeAdd} />)
    fireEvent.click(screen.getByText('等待').closest('button')!)
    expect(onNodeAdd).toHaveBeenCalledWith('wait', { x: 400, y: 300 })
  })

  it('selectedNodeId drives PropertyPanel content', () => {
    render(<WorkflowDesigner nodes={nodes} edges={edges} selectedNodeId="b" />)
    expect(screen.getByDisplayValue('节点B')).toBeTruthy()
    expect(screen.getByDisplayValue('bot-9')).toBeTruthy()
  })

  it('readOnly hides both side panels but canvas still renders nodes', () => {
    const { container } = render(<WorkflowDesigner nodes={nodes} edges={edges} readOnly selectedNodeId="b" />)
    expect(screen.queryByText('添加节点')).toBeNull()
    expect(screen.queryByText('选择节点查看属性')).toBeNull()
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(2)
  })

  it('showToolbar=false / showPropertyPanel=false hide respective panels', () => {
    render(<WorkflowDesigner nodes={nodes} edges={edges} showToolbar={false} showPropertyPanel={false} />)
    expect(screen.queryByText('添加节点')).toBeNull()
    expect(screen.queryByText('选择节点查看属性')).toBeNull()
  })

  it('clicking a node in canvas calls onNodeSelect(id)', () => {
    const onNodeSelect = vi.fn()
    const { container } = render(<WorkflowDesigner nodes={nodes} edges={edges} onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(container.querySelector('[data-node-id="b"]')!, { button: 0, clientX: 310, clientY: 10 })
    expect(onNodeSelect).toHaveBeenCalledWith('b')
  })

  it('module re-exports components (smoke via index import)', async () => {
    const mod = await import('../index')
    for (const k of ['WorkflowCanvas', 'WorkflowNodeComponent', 'NodeTypeSelector', 'WorkflowEdgeComponent', 'EdgeTypeSelector', 'DesignerToolbar', 'NodeToolbar', 'PropertyPanel', 'WorkflowDesigner'] as const) {
      expect(['function','object']).toContain(typeof (mod as any)[k]) // forwardRef = object
    }
  })
})
