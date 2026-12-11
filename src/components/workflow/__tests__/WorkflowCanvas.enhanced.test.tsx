import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import React from 'react'
import { WorkflowCanvas, WorkflowCanvasRef } from '../WorkflowCanvas.enhanced'
import { NodeType, EdgeType, WorkflowNode, WorkflowEdge } from '@/types/workflow'

// Geometry boundary only (T753口径): jsdom has no layout; real zoom/pan/drag/snap math runs.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => {},
  } as DOMRect)
})
afterEach(() => vi.restoreAllMocks())

const nodes: WorkflowNode[] = [
  { id: 'n1', type: NodeType.START, name: '开始', position: { x: 100, y: 100 } },
  { id: 'c1', type: NodeType.CONDITION, name: '判断', position: { x: 400, y: 100 } },
  { id: 'n3', type: NodeType.END, name: '结束', position: { x: 700, y: 100 } },
]
const edges: WorkflowEdge[] = [
  { id: 'e1', source: 'n1', target: 'c1', type: EdgeType.SEQUENCE },
  { id: 'e2', source: 'c1', target: 'n3', type: EdgeType.CONDITION, conditionConfig: { condition: 'x>0', label: '是' } },
  { id: 'e3', source: 'c1', target: 'n3', type: EdgeType.PARALLEL },
]
const zoomLabel = (c: HTMLElement) => Array.from(c.querySelectorAll('div')).map(d => d.textContent?.trim()).find(t => /^\d+%$/.test(t ?? ''))
const nodeG = (c: HTMLElement, id: string) => c.querySelector(`[data-node-id="${id}"]`)!
const rootEl = (c: HTMLElement) => c.firstElementChild as HTMLElement
const connectors = (c: HTMLElement, id: string) => Array.from(nodeG(c, id).querySelectorAll('circle')).filter(x => x.getAttribute('stroke-width') === '2' && x.getAttribute('r'))

describe('rendering: nodes/edges derived from props', () => {
  it('renders 3 nodes with name + type text and transforms', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(3)
    expect(container.textContent).toContain('开始'); expect(container.textContent).toContain('判断'); expect(container.textContent).toContain('结束')
    expect(container.textContent).toContain('start'); expect(container.textContent).toContain('condition'); expect(container.textContent).toContain('end')
    expect(nodeG(container, 'c1').getAttribute('transform')).toBe('translate(400, 100)')
  })
  it('node rect 180x80 rx8 with per-type bg/border/text colors', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    const r1 = nodeG(container, 'n1').querySelector('rect')!
    expect(r1.getAttribute('width')).toBe('180'); expect(r1.getAttribute('height')).toBe('80'); expect(r1.getAttribute('rx')).toBe('8')
    expect(r1.getAttribute('fill')).toBe('#dcfce7'); expect(r1.getAttribute('stroke')).toBe('#16a34a')
    expect(nodeG(container, 'c1').querySelector('rect')!.getAttribute('fill')).toBe('#fef9c3')
    expect(nodeG(container, 'n3').querySelector('rect')!.getAttribute('stroke')).toBe('#dc2626')
  })
  it('all 9 NodeType colors distinct borders', () => {
    const types = Object.values(NodeType)
    const all: WorkflowNode[] = types.map((t, i) => ({ id: `t${i}`, type: t, name: t, position: { x: i * 200, y: 0 } }))
    const { container } = render(<WorkflowCanvas nodes={all} edges={[]} />)
    const strokes = types.map((_, i) => nodeG(container, `t${i}`).querySelector('rect')!.getAttribute('stroke'))
    expect(new Set(strokes).size).toBe(9)
    expect(strokes).toContain('#2563eb'); expect(strokes).toContain('#9333ea'); expect(strokes).toContain('#db2777'); expect(strokes).toContain('#0891b2')
  })
  it('renders edges: bezier path geometry, per-type stroke color', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    expect(container.querySelectorAll('.workflow-edge')).toHaveLength(3)
    const paths = container.querySelectorAll('path.edge-path')
    expect(paths[0].getAttribute('d')).toBe('M 280 140 C 340 140, 340 140, 400 140')
    expect(paths[0].getAttribute('stroke')).toBe('#9ca3af')
    expect(paths[1].getAttribute('stroke')).toBe('#f59e0b') // CONDITION
    expect(paths[2].getAttribute('stroke')).toBe('#8b5cf6') // PARALLEL
    expect(paths[0].getAttribute('stroke-width')).toBe('2')
  })
  it('edge conditionConfig.label rendered at midpoint-10; unlabelled edges have no text', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    const texts = Array.from(container.querySelectorAll('.workflow-edge text'))
    expect(texts).toHaveLength(1); expect(texts[0].textContent).toBe('是')
    // c1(400+180=580,140)->n3(700,140): x=(580+700)/2=640 y=130
    expect(texts[0].getAttribute('x')).toBe('640'); expect(texts[0].getAttribute('y')).toBe('130')
  })
  it('edge referencing missing node skipped', () => {
    const bad: WorkflowEdge[] = [{ id: 'ex', source: 'n1', target: 'ghost', type: EdgeType.SEQUENCE }]
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={bad} />)
    expect(container.querySelectorAll('.workflow-edge')).toHaveLength(0)
  })
  it('empty canvas: no nodes/edges/connecting line, grid + 100% present, no toolbar buttons (enhanced differs from plain)', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(0)
    expect(container.querySelectorAll('button')).toHaveLength(0) // plain版有5个工具栏按钮，enhanced无
    expect(container.querySelector('pattern')!.getAttribute('id')).toBe('workflow-grid')
    expect(zoomLabel(container)).toBe('100%')
  })
  it('className passthrough and width/height styles', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} className="enh-custom" width={800} height={600} />)
    expect(rootEl(container).className).toContain('workflow-canvas'); expect(rootEl(container).className).toContain('enh-custom')
    expect(rootEl(container).style.width).toBe('800px'); expect(rootEl(container).style.height).toBe('600px')
  })
  it('selected node blue stroke w3 + drop-shadow; unselected w2 type border', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="c1" />)
    const sel = nodeG(container, 'c1').querySelector('rect')!
    expect(sel.getAttribute('stroke')).toBe('#3b82f6'); expect(sel.getAttribute('stroke-width')).toBe('3')
    expect(sel.style.filter).toContain('drop-shadow')
    const unsel = nodeG(container, 'n1').querySelector('rect')!
    expect(unsel.getAttribute('stroke-width')).toBe('2'); expect(unsel.getAttribute('stroke')).toBe('#16a34a')
  })
  it('grid 20*zoom initially, 24 after ref zoomIn', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={[]} edges={[]} />)
    expect(container.querySelector('pattern')!.getAttribute('width')).toBe('20')
    act(() => ref.current!.zoomIn())
    expect(container.querySelector('pattern')!.getAttribute('width')).toBe('24')
  })
})

describe('enhanced-only branches: YES/NO ports, selected actions, double-click', () => {
  it('condition node renders YES(green)/NO(red) ports, non-condition single default port', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    const c = nodeG(container, 'c1')
    expect(c.textContent).toContain('YES'); expect(c.textContent).toContain('NO')
    const circles = Array.from(c.querySelectorAll('circle'))
    expect(circles).toHaveLength(2)
    expect(circles[0].getAttribute('stroke')).toBe('#22c55e'); expect(circles[0].getAttribute('cy')).toBe(String(80 / 3))
    expect(circles[1].getAttribute('stroke')).toBe('#ef4444')
    expect(Array.from(nodeG(container, 'n1').querySelectorAll('circle'))).toHaveLength(1)
    expect(nodeG(container, 'n1').querySelector('circle')!.getAttribute('stroke')).toBe('#9ca3af')
  })
  it('readOnly hides all ports and selected action buttons, cursor default', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly selectedNodeId="n1" />)
    expect(container.querySelectorAll('[data-node-id] circle')).toHaveLength(0)
    expect(nodeG(container, 'n1').style.cursor).toBe('default')
    expect(container.textContent).not.toContain('×')
  })
  it('hover YES port enlarges r 6->8, mouseLeave restores', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    const yes = Array.from(nodeG(container, 'c1').querySelectorAll('circle'))[0]
    expect(yes.getAttribute('r')).toBe('6')
    fireEvent.mouseEnter(yes); expect(yes.getAttribute('r')).toBe('8')
    fireEvent.mouseLeave(yes); expect(yes.getAttribute('r')).toBe('6')
  })
  it('selected writable node shows ×(delete)/+(copy) buttons calling callbacks', () => {
    const onNodeDelete = vi.fn(); const onNodeCopy = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="n1" onNodeDelete={onNodeDelete} onNodeCopy={onNodeCopy} />)
    const g = nodeG(container, 'n1'); expect(g.textContent).toContain('×'); expect(g.textContent).toContain('+')
    const btns = Array.from(g.querySelectorAll('g'))
    // first inner g = delete (translate 160,5), second = copy (140,5)
    fireEvent.click(btns[0]); expect(onNodeDelete).toHaveBeenCalledWith('n1')
    fireEvent.click(btns[1]); expect(onNodeCopy).toHaveBeenCalledWith('n1')
  })
  it('unselected node shows no action buttons', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    expect(nodeG(container, 'n1').textContent).not.toContain('×')
  })
  it('double-click node calls onNodeDoubleClick (enhanced-only)', () => {
    const f = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeDoubleClick={f} />)
    fireEvent.doubleClick(nodeG(container, 'c1'))
    expect(f).toHaveBeenCalledWith('c1')
  })
  it('YES port connection: mouseup on target calls onEdgeAdd CONDITION/true, line green dashed', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    const yes = Array.from(nodeG(container, 'c1').querySelectorAll('circle'))[0]
    fireEvent.mouseDown(yes, { clientX: 580, clientY: 127, button: 0 })
    const line = container.querySelector('.edges-layer line')!
    expect(line).toBeTruthy(); expect(line.getAttribute('stroke')).toBe('#22c55e'); expect(line.getAttribute('stroke-dasharray')).toBe('5,5')
    expect(line.getAttribute('x1')).toBe('580')
    fireEvent.mouseUp(nodeG(container, 'n3'), { clientX: 700, clientY: 140 })
    expect(onEdgeAdd).toHaveBeenCalledWith('c1', 'n3', EdgeType.CONDITION, 'true')
  })
  it('NO port connection: red line, onEdgeAdd CONDITION/false', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    const no = Array.from(nodeG(container, 'c1').querySelectorAll('circle'))[1]
    fireEvent.mouseDown(no, { clientX: 580, clientY: 153, button: 0 })
    expect(container.querySelector('.edges-layer line')!.getAttribute('stroke')).toBe('#ef4444')
    fireEvent.mouseUp(nodeG(container, 'n3'), { clientX: 700, clientY: 140 })
    expect(onEdgeAdd).toHaveBeenCalledWith('c1', 'n3', EdgeType.CONDITION, 'false')
  })
  it('default port connection: blue line, SEQUENCE/undefined', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    fireEvent.mouseDown(connectors(container, 'n1')[0], { clientX: 280, clientY: 140, button: 0 })
    expect(container.querySelector('.edges-layer line')!.getAttribute('stroke')).toBe('#3b82f6')
    fireEvent.mouseUp(nodeG(container, 'n3'), { clientX: 700, clientY: 140 })
    expect(onEdgeAdd).toHaveBeenCalledWith('n1', 'n3', EdgeType.SEQUENCE, undefined)
  })
  it('connecting mousemove updates line end via getCanvasPosition', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    fireEvent.mouseDown(connectors(container, 'n1')[0], { clientX: 280, clientY: 140, button: 0 })
    fireEvent.mouseMove(rootEl(container), { clientX: 430, clientY: 120 })
    const line = container.querySelector('.edges-layer line')!
    expect(line.getAttribute('x2')).toBe('430'); expect(line.getAttribute('y2')).toBe('120')
  })
  it('connect mouseup on same node / on empty svg does not add edge', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    fireEvent.mouseDown(connectors(container, 'n1')[0], { clientX: 280, clientY: 140, button: 0 })
    fireEvent.mouseUp(nodeG(container, 'n1'), { clientX: 150, clientY: 110 })
    expect(onEdgeAdd).not.toHaveBeenCalled()
    fireEvent.mouseDown(connectors(container, 'n1')[0], { clientX: 280, clientY: 140, button: 0 })
    fireEvent.mouseUp(container.querySelector('svg')!, { clientX: 900, clientY: 700 })
    expect(onEdgeAdd).not.toHaveBeenCalled()
  })
})

describe('drop-add / drag / pan / wheel / keyboard (real geometry, snap 20 always-on)', () => {
  it('drop from palette: onNodeAdd(type, snapped centred pos) — enhanced wired, plain unwired', () => {
    const onNodeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} onNodeAdd={onNodeAdd} />)
    const dt = { getData: vi.fn(() => 'agent'), dropEffect: '' }
    const ev = new MouseEvent('drop', { bubbles: true, cancelable: true, clientX: 205, clientY: 107 })
    Object.defineProperty(ev, 'dataTransfer', { value: dt })
    rootEl(container).dispatchEvent(ev)
    // pos 205,107 minus half 90,40 => 115,67 snapped => 120,60
    expect(onNodeAdd).toHaveBeenCalledWith('agent', { x: 120, y: 60 })
  })
  it('drop with empty node-type or no onNodeAdd does nothing / no crash', () => {
    const onNodeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} onNodeAdd={onNodeAdd} />)
    fireEvent.drop(rootEl(container), { clientX: 200, clientY: 200, dataTransfer: { getData: () => '' } })
    expect(onNodeAdd).not.toHaveBeenCalled()
    const { container: c2 } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    expect(() => fireEvent.drop(rootEl(c2), { clientX: 200, clientY: 200, dataTransfer: { getData: () => 'agent' } })).not.toThrow()
  })
  it('dragover preventDefault sets dropEffect copy', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    const dt = { dropEffect: '' }
    fireEvent.dragOver(rootEl(container), { dataTransfer: dt })
    expect(dt.dropEffect).toBe('copy')
  })
  it('node mousedown selects; drag mousemove snapped 20', () => {
    const onNodeSelect = vi.fn(); const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeSelect={onNodeSelect} onNodeMove={onNodeMove} />)
    fireEvent.mouseDown(nodeG(container, 'c1'), { clientX: 450, clientY: 120, button: 0 }) // offset 50,20
    expect(onNodeSelect).toHaveBeenCalledWith('c1')
    fireEvent.mouseMove(rootEl(container), { clientX: 503, clientY: 173 }) // raw 453,153 -> 460,160
    expect(onNodeMove).toHaveBeenCalledWith('c1', { x: 460, y: 160 })
  })
  it('snap always on (no toggle in enhanced): odd coords snapped, contrast plain toggle-off case', () => {
    const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} />)
    fireEvent.mouseDown(nodeG(container, 'n1'), { clientX: 110, clientY: 110, button: 0 })
    fireEvent.mouseMove(rootEl(container), { clientX: 123, clientY: 117 }) // raw113,107 -> 120,100
    expect(onNodeMove).toHaveBeenCalledWith('n1', { x: 120, y: 100 })
  })
  it('mouseUp / mouseLeave ends drag', () => {
    const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} />)
    fireEvent.mouseDown(nodeG(container, 'n1'), { clientX: 110, clientY: 110, button: 0 })
    fireEvent.mouseUp(rootEl(container), { clientX: 110, clientY: 110 })
    onNodeMove.mockClear()
    fireEvent.mouseMove(rootEl(container), { clientX: 300, clientY: 300 })
    expect(onNodeMove).not.toHaveBeenCalled()
    fireEvent.mouseDown(nodeG(container, 'n1'), { clientX: 110, clientY: 110, button: 0 })
    fireEvent.mouseLeave(rootEl(container))
    onNodeMove.mockClear()
    fireEvent.mouseMove(rootEl(container), { clientX: 300, clientY: 300 })
    expect(onNodeMove).not.toHaveBeenCalled()
  })
  it('right-button drag pans canvas (enhanced primary pan), cursor grabbing -> default on up', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    fireEvent.mouseDown(rootEl(container), { clientX: 100, clientY: 100, button: 2 })
    expect(rootEl(container).style.cursor).toBe('grabbing')
    fireEvent.mouseMove(rootEl(container), { clientX: 150, clientY: 130 })
    expect((container.querySelector('svg') as unknown as HTMLElement).style.transform).toContain('translate(50px, 30px)')
    fireEvent.mouseUp(rootEl(container), { clientX: 150, clientY: 130 })
    expect(rootEl(container).style.cursor).toBe('default')
  })
  it('space+left pans; space alone cursor grab; keyup releases', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    fireEvent.keyDown(window, { key: ' ' })
    expect(rootEl(container).style.cursor).toBe('grab')
    fireEvent.mouseDown(rootEl(container), { clientX: 100, clientY: 100, button: 0 })
    fireEvent.mouseMove(rootEl(container), { clientX: 130, clientY: 90 })
    expect((container.querySelector('svg') as unknown as HTMLElement).style.transform).toContain('translate(30px, -10px)')
    fireEvent.keyUp(window, { key: ' ' })
    fireEvent.mouseUp(rootEl(container), { clientX: 130, clientY: 90 })
    expect(rootEl(container).style.cursor).toBe('default')
  })
  it('plain left-drag on container does NOT pan (no alt/middle trigger in enhanced); svg-bg click clears selection', () => {
    const onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(container.querySelector('svg')!, { clientX: 10, clientY: 10, button: 0 })
    expect(onNodeSelect).toHaveBeenCalledWith(undefined)
    expect(rootEl(container).style.cursor).toBe('default')
  })
  it('readOnly / right-button node mousedown does not select', () => {
    const onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(nodeG(container, 'n1'), { clientX: 110, clientY: 110, button: 0 })
    expect(onNodeSelect).not.toHaveBeenCalled()
    const on2 = vi.fn()
    const { container: c2 } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeSelect={on2} />)
    fireEvent.mouseDown(nodeG(c2, 'n1'), { clientX: 110, clientY: 110, button: 2 })
    expect(on2).not.toHaveBeenCalled()
  })
  it('Delete/Backspace delete selected; no-select/readOnly/other-key no-op; unmount removes listener', () => {
    const f = vi.fn()
    const { unmount } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="c1" onNodeDelete={f} />)
    fireEvent.keyDown(window, { key: 'Delete' }); expect(f).toHaveBeenCalledWith('c1')
    fireEvent.keyDown(window, { key: 'Backspace' }); expect(f).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(window, { key: 'Enter' }); expect(f).toHaveBeenCalledTimes(2)
    unmount(); fireEvent.keyDown(window, { key: 'Delete' }); expect(f).toHaveBeenCalledTimes(2)
    const f2 = vi.fn()
    render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly selectedNodeId="n1" onNodeDelete={f2} />)
    fireEvent.keyDown(window, { key: 'Delete' }); expect(f2).not.toHaveBeenCalled()
  })
  it('contextmenu prevented', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    rootEl(container).dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(true)
  })
  it('ctrl+wheel zoom 110%/99%, no-ctrl no zoom, clamp 30..300', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    fireEvent.wheel(rootEl(container), { deltaY: -100, ctrlKey: true }); expect(zoomLabel(container)).toBe('110%')
    fireEvent.wheel(rootEl(container), { deltaY: 100, ctrlKey: true }); expect(zoomLabel(container)).toBe('99%')
    fireEvent.wheel(rootEl(container), { deltaY: -100 }); expect(zoomLabel(container)).toBe('99%')
    for (let i = 0; i < 40; i++) fireEvent.wheel(rootEl(container), { deltaY: 100, metaKey: true })
    expect(zoomLabel(container)).toBe('30%')
  })
})

describe('ref API + locked/unwired truth', () => {
  it('zoomIn/Out stepwise clamp 300/30 via ref (no toolbar in enhanced)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={[]} edges={[]} />)
    act(() => ref.current!.zoomIn()); expect(zoomLabel(container)).toBe('120%')
    act(() => { for (let i = 0; i < 20; i++) ref.current!.zoomIn() }); expect(zoomLabel(container)).toBe('300%')
    act(() => { for (let i = 0; i < 30; i++) ref.current!.zoomOut() }); expect(zoomLabel(container)).toBe('30%')
  })
  it('resetView restores zoom1 pan0', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} />)
    act(() => ref.current!.zoomIn())
    fireEvent.mouseDown(rootEl(container), { clientX: 100, clientY: 100, button: 2 })
    fireEvent.mouseMove(rootEl(container), { clientX: 160, clientY: 140 })
    act(() => ref.current!.resetView())
    expect(zoomLabel(container)).toBe('100%')
    expect((container.querySelector('svg') as unknown as HTMLElement).style.transform).toContain('translate(0px, 0px) scale(1)')
  })
  it('fitToContent far nodes -> 19%, empty no-op', () => {
    const far: WorkflowNode[] = [{ id: 'a', type: NodeType.AGENT, name: 'A', position: { x: 0, y: 0 } }, { id: 'b', type: NodeType.AGENT, name: 'B', position: { x: 5000, y: 0 } }]
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={far} edges={[]} />)
    act(() => ref.current!.fitToContent()); expect(zoomLabel(container)).toBe('19%')
    const ref2 = React.createRef<WorkflowCanvasRef>()
    const { container: c2 } = render(<WorkflowCanvas ref={ref2} nodes={[]} edges={[]} />)
    act(() => ref2.current!.fitToContent()); expect(zoomLabel(c2)).toBe('100%')
  })
  it('getSelectedNodes + exportToSVG (contains labels, <svg)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    render(<WorkflowCanvas ref={ref} nodes={nodes} edges={edges} selectedNodeId="c1" />)
    expect(ref.current!.getSelectedNodes()).toEqual(['c1'])
    const out = ref.current!.exportToSVG()
    expect(out).toContain('<svg'); expect(out).toContain('判断'); expect(out).toContain('YES')
  })
  it('edge path click calls onEdgeDelete', () => {
    const f = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} onEdgeDelete={f} />)
    fireEvent.click(container.querySelectorAll('path.edge-path')[1])
    expect(f).toHaveBeenCalledWith('e2')
  })
  it('LOCKED unwired: onNodeSetStart never invoked in source (destructured only, workspace renamed _onNodeSetStart)', () => {
    const f = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="n1" onNodeSetStart={f} />)
    fireEvent.mouseDown(nodeG(container, 'n1'), { clientX: 110, clientY: 110, button: 0 })
    fireEvent.doubleClick(nodeG(container, 'n1'))
    fireEvent.click(Array.from(nodeG(container, 'n1').querySelectorAll('g'))[0])
    expect(f).not.toHaveBeenCalled()
  })
  it('LOCKED: no loading prop/UI, no snap toggle, module exports only component+default', async () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    expect(container.textContent).not.toContain('加载中')
    expect(container.querySelectorAll('button')).toHaveLength(0)
    const mod = await import('../WorkflowCanvas.enhanced')
    expect(Object.keys(mod).sort()).toEqual(['WorkflowCanvas', 'default'])
    expect(mod.default).toBe(mod.WorkflowCanvas)
  })
  it('missing optional callbacks: full interaction sweep does not throw', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={edges} selectedNodeId="n1" />)
    expect(() => {
      fireEvent.mouseDown(nodeG(container, 'n1'), { clientX: 110, clientY: 110, button: 0 })
      fireEvent.mouseMove(rootEl(container), { clientX: 200, clientY: 200 })
      fireEvent.mouseUp(nodeG(container, 'n3'), { clientX: 700, clientY: 100 })
      fireEvent.click(container.querySelectorAll('path.edge-path')[0])
      fireEvent.doubleClick(nodeG(container, 'n1'))
      fireEvent.keyDown(window, { key: 'Delete' })
      act(() => ref.current!.zoomIn())
    }).not.toThrow()
  })
})
