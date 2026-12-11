import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { WorkflowNodeComponent, NodeTypeSelector } from '../node'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'

const mk = (patch: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n1', type: NodeType.AGENT, name: 'Agent节点', description: '描述X',
  position: { x: 10, y: 20 }, ...patch,
})

describe('WorkflowNodeComponent', () => {
  it('renders AGENT: name, description, icon, transform, both connectors', () => {
    const { container } = render(<WorkflowNodeComponent node={mk()} />)
    expect(container.textContent).toContain('Agent节点')
    expect(container.textContent).toContain('描述X')
    expect(container.textContent).toContain('🤖')
    expect(container.querySelector('g[data-node-id="n1"]')).toHaveAttribute('transform', 'translate(10, 20)')
    // input + output connector circles: r=6 cursor-crosshair
    expect(container.querySelectorAll('circle.cursor-crosshair')).toHaveLength(2)
  })

  it('START node has no input connector; END node has no output connector', () => {
    const { container: c1 } = render(<WorkflowNodeComponent node={mk({ type: NodeType.START })} />)
    expect(c1.querySelectorAll('circle.cursor-crosshair')).toHaveLength(1)
    expect(c1.textContent).toContain('▶')
    const { container: c2 } = render(<WorkflowNodeComponent node={mk({ type: NodeType.END })} />)
    expect(c2.querySelectorAll('circle.cursor-crosshair')).toHaveLength(1)
    expect(c2.textContent).toContain('■')
  })

  it('falls back to type as description when description absent', () => {
    const { container } = render(<WorkflowNodeComponent node={mk({ description: undefined, type: NodeType.WAIT })} />)
    expect(container.textContent).toContain('wait')
    expect(container.textContent).toContain('⏱')
  })

  it('status indicator renders with status color class', () => {
    const { container } = render(<WorkflowNodeComponent node={mk()} status={NodeStatus.FAILED} />)
    expect(container.querySelector('circle.bg-red-500')).not.toBeNull()
    const { container: c2 } = render(<WorkflowNodeComponent node={mk()} status={NodeStatus.SUCCESS} />)
    expect(c2.querySelector('circle.bg-green-500')).not.toBeNull()
  })

  it('selected renders dashed marker rect and thicker stroke; unselected does not', () => {
    const { container } = render(<WorkflowNodeComponent node={mk()} isSelected />)
    const dashed = Array.from(container.querySelectorAll('rect')).find(r => r.getAttribute('stroke-dasharray') === '4,2')
    expect(dashed).toBeTruthy()
    const { container: c2 } = render(<WorkflowNodeComponent node={mk()} />)
    expect(Array.from(c2.querySelectorAll('rect')).find(r => r.getAttribute('stroke-dasharray') === '4,2')).toBeUndefined()
  })

  it('CONDITION node renders diamond polygon marker', () => {
    const { container } = render(<WorkflowNodeComponent node={mk({ type: NodeType.CONDITION })} />)
    expect(container.querySelector('polygon')).not.toBeNull()
    const { container: c2 } = render(<WorkflowNodeComponent node={mk()} />)
    expect(c2.querySelector('polygon')).toBeNull()
  })

  it('connector mousedown fires callback when not readOnly; suppressed when readOnly', () => {
    const onConn = vi.fn()
    const { container } = render(<WorkflowNodeComponent node={mk()} onConnectorMouseDown={onConn} />)
    fireEvent.mouseDown(container.querySelectorAll('circle.cursor-crosshair')[0])
    expect(onConn).toHaveBeenCalledTimes(1)
    const { container: c2 } = render(<WorkflowNodeComponent node={mk()} onConnectorMouseDown={onConn} readOnly />)
    fireEvent.mouseDown(c2.querySelector('circle.cursor-crosshair')!)
    expect(onConn).toHaveBeenCalledTimes(1) // unchanged
  })

  it('node body mousedown/mouseup bubble to callbacks', () => {
    const down = vi.fn(), up = vi.fn()
    const { container } = render(<WorkflowNodeComponent node={mk()} onMouseDown={down} onMouseUp={up} />)
    const g = container.querySelector('g[data-node-id="n1"]')!
    fireEvent.mouseDown(g); fireEvent.mouseUp(g)
    expect(down).toHaveBeenCalledTimes(1); expect(up).toHaveBeenCalledTimes(1)
  })

  it('LOOP and SUBWORKFLOW icons render', () => {
    const { container } = render(<WorkflowNodeComponent node={mk({ type: NodeType.LOOP })} />)
    expect(container.textContent).toContain('🔄')
    const { container: c2 } = render(<WorkflowNodeComponent node={mk({ type: NodeType.SUBWORKFLOW })} />)
    expect(c2.textContent).toContain('📋')
  })
})

describe('NodeTypeSelector (actual behaviour lock)', () => {
  it('lists 5 types with labels and header', () => {
    render(<NodeTypeSelector onTypeSelect={vi.fn()} />)
    expect(screen.getByText('拖拽添加节点')).toBeTruthy()
    for (const l of ['Agent', '条件', '并行', '等待', '人工']) expect(screen.getByText(l)).toBeTruthy()
  })

  it('DEFECT LOCKED: onTypeSelect is a required prop but NEVER wired — click & dragstart never call it', () => {
    const onTypeSelect = vi.fn()
    const { container } = render(<NodeTypeSelector onTypeSelect={onTypeSelect} />)
    // items are plain divs (no onClick) — clicking does nothing
    const item = Array.from(container.querySelectorAll('div')).find(d => d.textContent?.includes('Agent'))!
    fireEvent.click(item)
    // dragstart only writes dataTransfer, no callback
    fireEvent.dragStart(item)
    expect(onTypeSelect).not.toHaveBeenCalled()
  })

  it('dragstart writes nodeType to dataTransfer', () => {
    render(<NodeTypeSelector onTypeSelect={vi.fn()} />)
    const item = screen.getByText('等待').closest('div')!
    const setData = vi.fn()
    Object.defineProperty(item, 'draggable', { value: true })
    fireEvent.dragStart(item, { dataTransfer: { setData } })
    // React synthetic handler uses the event's dataTransfer
    expect(setData).toHaveBeenCalledWith('nodeType', 'wait')
  })
})
