import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import React from 'react'
import { WorkflowCanvas, WorkflowCanvasRef } from '../canvas'
import { NodeType, EdgeType, WorkflowNode, WorkflowEdge } from '@/types/workflow'

const nodes: WorkflowNode[] = [
  { id: 'a', type: NodeType.START, name: '开始A', position: { x: 100, y: 100 } },
  { id: 'b', type: NodeType.AGENT, name: '任务B', position: { x: 400, y: 100 } },
]
const edges: WorkflowEdge[] = [{ id: 'e1', source: 'a', target: 'b', type: EdgeType.SEQUENCE }]

beforeEach(() => {
  // jsdom geometry stub (external boundary only)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => {},
  } as DOMRect)
})
afterEach(() => vi.restoreAllMocks())

const pat = (c: HTMLElement) => c.querySelector('pattern')!
const zoomLabel = (c: HTMLElement) =>
  Array.from(c.querySelectorAll('div')).map(d => d.textContent).find(t => /^\d+%$/.test(t?.trim() ?? ''))

describe('WorkflowCanvas rendering', () => {
  it('renders nodes and edges count; svg transform initial scale(1)', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(2)
    expect(container.querySelectorAll('path[marker-end]')).toHaveLength(1)
    expect(pat(container).getAttribute('width')).toBe('20') // grid 20 * zoom 1 (jsdom drops svg style)
    expect(zoomLabel(container)).toBe('100%')
  })

  it('empty workflow renders no nodes/edges but toolbar present', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(0)
    expect(screen.getByText('适应')).toBeTruthy()
  })

  it('edges referencing missing nodes are skipped', () => {
    const bad: WorkflowEdge[] = [{ id: 'e9', source: 'a', target: 'ghost', type: EdgeType.SEQUENCE }]
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={bad} />)
    expect(container.querySelectorAll('path[marker-end]')).toHaveLength(0)
  })

  it('className passthrough on root', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} className="my-canvas-x" />)
    expect(container.firstElementChild!.className).toContain('my-canvas-x')
  })

  it('selectedNodeId marks selected node (dashed rect present)', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="b" />)
    expect(Array.from(container.querySelectorAll('rect')).some(r => r.getAttribute('stroke-dasharray') === '4,2')).toBe(true)
  })
})

describe('WorkflowCanvas ref API: zoomIn/zoomOut/fitToScreen/exportAsImage', () => {
  it('zoomIn x2 => 144%; zoomOut restores toward 120%', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={edges} />)
    act(() => ref.current!.zoomIn()); expect(zoomLabel(container)).toBe('120%')
    act(() => ref.current!.zoomIn()); expect(zoomLabel(container)).toBe('144%')
    act(() => ref.current!.zoomOut()); expect(zoomLabel(container)).toBe('120%')
  })

  it('zoomIn clamps at 300% (max 3)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} />)
    act(() => { for (let i = 0; i < 20; i++) ref.current!.zoomIn() })
    expect(zoomLabel(container)).toBe('300%')
  })

  it('zoomOut clamps at 30% (min 0.3)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} />)
    act(() => { for (let i = 0; i < 20; i++) ref.current!.zoomOut() })
    expect(zoomLabel(container)).toBe('30%')
  })

  it('fitToScreen computes zoom from stubbed bounds vs node extent and sets pan transform', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} />)
    act(() => ref.current!.fitToScreen())
    // content: x 100..600 (w500), y 100..200 (h100); bounds 1000x800 pad50 =>
    // zoom=min(900/500,700/100,1)=1 ; pan=(1000-500)/2-100=150, (800-100)/2-100=250
    expect(pat(container).getAttribute('x')).toBe('10'); expect(pat(container).getAttribute('y')).toBe('10') // pan(150,250) mod grid20
  })

  it('fitToScreen with no nodes is a no-op (transform unchanged)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={[]} edges={[]} />)
    act(() => ref.current!.fitToScreen())
    expect(pat(container).getAttribute('x')).toBe('0'); expect(pat(container).getAttribute('y')).toBe('0')
  })

  it('exportAsImage returns null (unimplemented placeholder locked)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} />)
    expect(ref.current!.exportAsImage()).toBeNull()
  })

  it('toolbar +/- buttons drive same zoom state as ref', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    fireEvent.click(screen.getByTitle('放大 (Ctrl + 滚轮)'))
    expect(zoomLabel(container)).toBe('120%')
    fireEvent.click(screen.getByTitle('缩小 (Ctrl + 滚轮)'))
    expect(zoomLabel(container)).toBe('100%')
  })

  it('Ctrl+wheel zooms in/out (deltaY sign), plain wheel does not', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    const area = container.querySelector('.cursor-grab')!
    fireEvent.wheel(area, { deltaY: -100 }) // no ctrl
    expect(zoomLabel(container)).toBe('100%')
    fireEvent.wheel(area, { deltaY: -100, ctrlKey: true })
    expect(zoomLabel(container)).toBe('110%')
    fireEvent.wheel(area, { deltaY: 100, ctrlKey: true })
    expect(zoomLabel(container)).toBe('99%')
  })
})

describe('WorkflowCanvas interactions', () => {
  it('clicking empty canvas calls onNodeSelect(undefined)', () => {
    const onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(container.querySelector('.cursor-grab')!, { button: 0, clientX: 10, clientY: 10 })
    expect(onNodeSelect).toHaveBeenCalledWith(undefined)
  })

  it('Alt+left drag pans canvas (transform translate changes)', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    const area = container.querySelector('.cursor-grab')!
    fireEvent.mouseDown(area, { button: 0, altKey: true, clientX: 100, clientY: 100 })
    fireEvent.mouseMove(area, { clientX: 183, clientY: 147 }) // pan=(83,47)
    expect(pat(container).getAttribute('x')).toBe('3'); expect(pat(container).getAttribute('y')).toBe('7') // pan mod grid20
    fireEvent.mouseUp(area)
  })

  it('dragging a node calls onNodeMove with grid-snapped position (grid 20)', () => {
    const onNodeMove = vi.fn(), onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} onNodeSelect={onNodeSelect} />)
    const nodeG = container.querySelector('[data-node-id="b"]')!
    // node b at (400,100), zoom1 pan0: mousedown at 410,110 => offset (10,10)
    fireEvent.mouseDown(nodeG, { button: 0, clientX: 410, clientY: 110 })
    expect(onNodeSelect).toHaveBeenCalledWith('b')
    // move to 523,217 => raw (513,207) snapped to (520,200)
    fireEvent.mouseMove(container.querySelector('.cursor-grab')!, { clientX: 523, clientY: 217 })
    expect(onNodeMove).toHaveBeenCalledWith('b', { x: 520, y: 200 })
  })

  it('toggling snap off via toolbar stops snapping (raw position)', () => {
    const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} />)
    fireEvent.click(screen.getByTitle('对齐网格'))
    const nodeG = container.querySelector('[data-node-id="b"]')!
    fireEvent.mouseDown(nodeG, { button: 0, clientX: 400, clientY: 100 }) // offset 0
    fireEvent.mouseMove(container.querySelector('.cursor-grab')!, { clientX: 513, clientY: 207 })
    expect(onNodeMove).toHaveBeenCalledWith('b', { x: 513, y: 207 })
  })

  it('readOnly: node drag does not select/move', () => {
    const onNodeMove = vi.fn(), onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly onNodeMove={onNodeMove} onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(container.querySelector('[data-node-id="b"]')!, { button: 0, clientX: 400, clientY: 100 })
    fireEvent.mouseMove(container.querySelector('.cursor-grab')!, { clientX: 500, clientY: 200 })
    expect(onNodeSelect).not.toHaveBeenCalled(); expect(onNodeMove).not.toHaveBeenCalled()
  })

  it('connector drag: mousedown on connector then mouseup on target node calls onEdgeAdd', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    const aConnectors = container.querySelectorAll('[data-node-id="a"] circle.cursor-crosshair')
    // START node a: only output connector
    fireEvent.mouseDown(aConnectors[0], { button: 0 })
    // drawing line appears
    expect(container.querySelector('line[stroke="#3b82f6"]')).not.toBeNull()
    fireEvent.mouseUp(container.querySelector('[data-node-id="b"]')!)
    expect(onEdgeAdd).toHaveBeenCalledWith('a', 'b')
    expect(container.querySelector('line[stroke="#3b82f6"]')).toBeNull()
  })

  it('connecting to same node does not add edge', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    fireEvent.mouseDown(container.querySelectorAll('[data-node-id="b"] circle.cursor-crosshair')[1], { button: 0 })
    fireEvent.mouseUp(container.querySelector('[data-node-id="b"]')!)
    expect(onEdgeAdd).not.toHaveBeenCalled()
  })

  it('Delete key deletes selected node; no-op without selection or readOnly', () => {
    const onNodeDelete = vi.fn()
    const { rerender } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="b" onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(onNodeDelete).toHaveBeenCalledWith('b')
    onNodeDelete.mockClear()
    rerender(<WorkflowCanvas nodes={nodes} edges={[]} readOnly selectedNodeId="b" onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(onNodeDelete).not.toHaveBeenCalled()
    rerender(<WorkflowCanvas nodes={nodes} edges={[]} onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, { key: 'Delete' })
    expect(onNodeDelete).not.toHaveBeenCalled()
  })
})
