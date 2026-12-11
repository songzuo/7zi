import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import React from 'react'
import { WorkflowCanvas, WorkflowCanvasRef, WorkflowNodeData, WorkflowEdgeData } from '../WorkflowCanvas'

// Geometry boundary only: jsdom has no layout; real zoom/pan/drag math in component runs.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => {},
  } as DOMRect)
  // SVGSVGElement inherits from Element; its getBoundingClientRect called via container ref (div). Also stub for svg if needed.
  vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => {},
  } as DOMRect)
})
afterEach(() => vi.restoreAllMocks())

const nodes: WorkflowNodeData[] = [
  { id: 'n1', type: 'start', label: '开始节点', position: { x: 100, y: 100 }, state: 'completed' },
  { id: 'n2', type: 'task', label: '执行任务', description: 'desc', position: { x: 400, y: 100 }, state: 'running' },
  { id: 'n3', type: 'end', label: '结束节点', position: { x: 700, y: 100 }, state: 'failed' },
]
const edges: WorkflowEdgeData[] = [
  { id: 'e1', source: 'n1', target: 'n2', label: '下一步' },
  { id: 'e2', source: 'n2', target: 'n3' },
]
const zoomLabel = (c: HTMLElement) => Array.from(c.querySelectorAll('div')).map(d => d.textContent?.trim()).find(t => /^\d+%$/.test(t ?? ''))
const nodeG = (c: HTMLElement, id: string) => c.querySelector(`[data-node-id="${id}"]`)!
const svgEl = (c: HTMLElement) => c.querySelector('svg')!
const patternEl = (c: HTMLElement) => c.querySelector('pattern')!

describe('rendering: nodes/edges derived from props', () => {
  it('renders 3 nodes with labels and types', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(3)
    expect(container.textContent).toContain('开始节点')
    expect(container.textContent).toContain('执行任务')
    expect(container.textContent).toContain('结束节点')
    expect(container.textContent).toContain('start')
    expect(container.textContent).toContain('task')
    expect(container.textContent).toContain('end')
  })
  it('node transform reflects position (NODE 180x80 rect)', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    expect(nodeG(container, 'n2').getAttribute('transform')).toBe('translate(400, 100)')
    const rect = nodeG(container, 'n2').querySelector('rect')!
    expect(rect.getAttribute('width')).toBe('180'); expect(rect.getAttribute('height')).toBe('80')
    expect(rect.getAttribute('rx')).toBe('8')
  })
  it('all six node types get distinct border colors from NODE_COLORS', () => {
    const all: WorkflowNodeData[] = (['start','end','task','condition','parallel','merge'] as const).map((t,i)=>({id:`t${i}`,type:t,label:t,position:{x:i*200,y:0}}))
    const { container } = render(<WorkflowCanvas nodes={all} edges={[]} />)
    const strokes = all.map((_,i)=> nodeG(container,`t${i}`).querySelector('rect')!.getAttribute('stroke'))
    expect(new Set(strokes).size).toBe(6)
    expect(strokes).toContain('#16a34a'); expect(strokes).toContain('#dc2626'); expect(strokes).toContain('#2563eb')
    expect(strokes).toContain('#ca8a04'); expect(strokes).toContain('#9333ea'); expect(strokes).toContain('#4f46e5')
  })
  it('state indicator colors: completed/running/failed/pending default', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    expect(nodeG(container,'n1').querySelector('circle')!.getAttribute('fill')).toBe('#22c55e')
    expect(nodeG(container,'n2').querySelector('circle')!.getAttribute('fill')).toBe('#3b82f6')
    expect(nodeG(container,'n3').querySelector('circle')!.getAttribute('fill')).toBe('#ef4444')
    const { container: c2 } = render(<WorkflowCanvas nodes={[{id:'p',type:'task',label:'P',position:{x:0,y:0}}]} edges={[]} />)
    expect(nodeG(c2,'p').querySelector('circle')!.getAttribute('fill')).toBe('#9ca3af') // pending default
  })
  it('renders 2 edges with bezier path derived from node positions', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    expect(container.querySelectorAll('.workflow-edge')).toHaveLength(2)
    const paths = container.querySelectorAll('path.edge-path')
    // e1: start 100+180=280,50? startY=100+40=140; endX=400,endY=140; offset=60
    expect(paths[0].getAttribute('d')).toBe('M 280 140 C 340 140, 340 140, 400 140')
    expect(paths[1].getAttribute('d')).toBe('M 580 140 C 640 140, 640 140, 700 140')
    expect(paths[0].getAttribute('stroke')).toBe('#9ca3af'); expect(paths[0].getAttribute('stroke-width')).toBe('2')
  })
  it('edge label rendered only when present, centred midpoint-10', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    const texts = Array.from(container.querySelectorAll('.workflow-edge text'))
    expect(texts).toHaveLength(1); expect(texts[0].textContent).toBe('下一步')
    expect(texts[0].getAttribute('x')).toBe('340'); expect(texts[0].getAttribute('y')).toBe('130') // (280+400)/2, 140-10
  })
  it('edge referencing missing node is skipped (null return)', () => {
    const bad: WorkflowEdgeData[] = [{id:'ex',source:'n1',target:'ghost'},{id:'ey',source:'ghost',target:'n2'}]
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={bad} />)
    expect(container.querySelectorAll('.workflow-edge')).toHaveLength(0)
  })
  it('empty canvas: no nodes/edges, grid pattern + toolbar + 100% still present', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    expect(container.querySelectorAll('[data-node-id]')).toHaveLength(0)
    expect(container.querySelectorAll('.workflow-edge')).toHaveLength(0)
    expect(patternEl(container).getAttribute('id')).toBe('workflow-grid')
    expect(container.querySelectorAll('button')).toHaveLength(5)
    expect(zoomLabel(container)).toBe('100%')
  })
  it('className passthrough and width/height style on container', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} className="wc-custom" width={800} height={600} />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain('workflow-canvas'); expect(root.className).toContain('wc-custom')
    expect(root.style.width).toBe('800px'); expect(root.style.height).toBe('600px')
    expect(root.style.cursor).toBe('grab')
  })
  it('selected node gets blue stroke width 3, unselected width 2', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="n2" />)
    const sel = nodeG(container,'n2').querySelector('rect')!
    const unsel = nodeG(container,'n1').querySelector('rect')!
    expect(sel.getAttribute('stroke')).toBe('#3b82f6'); expect(sel.getAttribute('stroke-width')).toBe('3')
    expect(unsel.getAttribute('stroke-width')).toBe('2'); expect(unsel.getAttribute('stroke')).not.toBe('#3b82f6')
  })
  it('grid pattern size = gridSize(20)*zoom initially, updates after zoomIn', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={[]} edges={[]} />)
    expect(patternEl(container).getAttribute('width')).toBe('20')
    act(()=>ref.current!.zoomIn())
    expect(patternEl(container).getAttribute('width')).toBe('24') // 20*1.2
  })
  it('readOnly hides connector circles and cursor default; writable shows crosshair connectors', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    // connectors are circles with crosshair cursor (r=6)
    const conns = Array.from(container.querySelectorAll('[data-node-id] circle')).filter(c=>c.getAttribute('r')==='6')
    expect(conns).toHaveLength(3)
    expect(nodeG(container,'n1').style.cursor).toBe('move')
    const { container: c2 } = render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly />)
    expect(Array.from(c2.querySelectorAll('[data-node-id] circle')).filter(c=>c.getAttribute('r')==='6')).toHaveLength(0)
    expect(nodeG(c2,'n1').style.cursor).toBe('default')
  })
  it('toolbar buttons have expected titles', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    const titles = Array.from(container.querySelectorAll('button')).map(b=>b.getAttribute('title'))
    expect(titles).toEqual(['放大','缩小','适应内容','重置视图','关闭网格对齐'])
  })
})

describe('selection / drag / pan (real geometry, snap 20)', () => {
  it('node mousedown calls onNodeSelect with id', () => {
    const onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(nodeG(container,'n2'), {clientX:450, clientY:120, button:0})
    expect(onNodeSelect).toHaveBeenCalledWith('n2')
  })
  it('node drag: mousemove on container calls onNodeMove snapped to grid 20', () => {
    const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} />)
    // mousedown at 450,120 on n2(400,100): offset 50,20
    fireEvent.mouseDown(nodeG(container,'n2'), {clientX:450, clientY:120, button:0})
    // mousemove to 500,170 -> raw 450,150 -> snapped 460? round(450/20)*20=460? 450/20=22.5 round=23=>460 ; 150=>160
    fireEvent.mouseMove(container.firstElementChild!, {clientX:500, clientY:170})
    expect(onNodeMove).toHaveBeenCalledWith('n2', {x:460, y:160})
  })
  it('drag with snap disabled (toggle button) does not snap', () => {
    const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} />)
    fireEvent.click(container.querySelectorAll('button')[4]) // ⊞ toggle snap off
    fireEvent.mouseDown(nodeG(container,'n1'), {clientX:110, clientY:110, button:0}) // offset 10,10
    fireEvent.mouseMove(container.firstElementChild!, {clientX:123, clientY:117})
    expect(onNodeMove).toHaveBeenCalledWith('n1', {x:113, y:107})
  })
  it('mouseUp ends drag: subsequent mousemove does not call onNodeMove', () => {
    const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} />)
    fireEvent.mouseDown(nodeG(container,'n1'), {clientX:110, clientY:110, button:0})
    fireEvent.mouseUp(container.firstElementChild!, {clientX:110, clientY:110})
    onNodeMove.mockClear()
    fireEvent.mouseMove(container.firstElementChild!, {clientX:300, clientY:300})
    expect(onNodeMove).not.toHaveBeenCalled()
  })
  it('right-button node mousedown does not select/drag (button!==0 guard)', () => {
    const onNodeSelect = vi.fn(); const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeSelect={onNodeSelect} onNodeMove={onNodeMove} />)
    fireEvent.mouseDown(nodeG(container,'n1'), {clientX:110, clientY:110, button:2})
    expect(onNodeSelect).not.toHaveBeenCalled()
  })
  it('readOnly node mousedown does not select', () => {
    const onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(nodeG(container,'n1'), {clientX:110, clientY:110, button:0})
    expect(onNodeSelect).not.toHaveBeenCalled()
  })
  it('clicking svg background (target===svg) clears selection with undefined', () => {
    const onNodeSelect = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeSelect={onNodeSelect} />)
    fireEvent.mouseDown(svgEl(container), {clientX:10, clientY:10, button:0})
    expect(onNodeSelect).toHaveBeenCalledWith(undefined)
  })
  it('middle-button pan: mousemove updates svg transform pan, cursor grabbing', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    // panStart = client - pan(0) ; mousedown middle at 100,100 then move to 150,130 => pan 50,30
    fireEvent.mouseDown(container.firstElementChild!, {clientX:100, clientY:100, button:1})
    fireEvent.mouseMove(container.firstElementChild!, {clientX:150, clientY:130})
    const svg = svgEl(container) as unknown as SVGSVGElement
    // jsdom may retain style.transform
    expect((svg.style as CSSStyleDeclaration).transform).toContain('translate(50px, 30px)')
    expect((container.firstElementChild as HTMLElement).style.cursor).toBe('grabbing')
  })
  it('Alt+left pans canvas (alternative trigger)', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    fireEvent.mouseDown(container.firstElementChild!, {clientX:100, clientY:100, button:0, altKey:true})
    expect((container.firstElementChild as HTMLElement).style.cursor).toBe('grabbing')
    fireEvent.mouseMove(container.firstElementChild!, {clientX:80, clientY:90})
    expect((svgEl(container).style as CSSStyleDeclaration).transform).toContain('translate(-20px, -10px)')
  })
})

describe('zoom / view ref API + toolbar + wheel', () => {
  it('ref zoomIn 1.2x stepwise and clamps at 300%', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={[]} edges={[]} />)
    act(()=>ref.current!.zoomIn()); expect(zoomLabel(container)).toBe('120%')
    act(()=>ref.current!.zoomIn()); expect(zoomLabel(container)).toBe('144%')
    act(()=>{ for(let i=0;i<20;i++) ref.current!.zoomIn() }); expect(zoomLabel(container)).toBe('300%')
  })
  it('ref zoomOut divides 1.2 and clamps at 30%', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={[]} edges={[]} />)
    act(()=>{ for(let i=0;i<20;i++) ref.current!.zoomOut() }); expect(zoomLabel(container)).toBe('30%')
  })
  it('resetView restores 100% after zoom/pan', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} />)
    act(()=>ref.current!.zoomIn()); act(()=>ref.current!.zoomIn()); expect(zoomLabel(container)).toBe('144%')
    act(()=>ref.current!.resetView()); expect(zoomLabel(container)).toBe('100%')
  })
  it('toolbar zoomIn/zoomOut buttons work', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    fireEvent.click(container.querySelectorAll('button')[0]); expect(zoomLabel(container)).toBe('120%')
    fireEvent.click(container.querySelectorAll('button')[1]); expect(zoomLabel(container)).toBe('100%')
  })
  it('toolbar reset button restores 100%', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    fireEvent.click(container.querySelectorAll('button')[0]); fireEvent.click(container.querySelectorAll('button')[0])
    fireEvent.click(container.querySelectorAll('button')[3]); expect(zoomLabel(container)).toBe('100%')
  })
  it('ctrl+wheel zoom in (deltaY<0 => *1.1) and out (*0.9)', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    fireEvent.wheel(container.firstElementChild!, {deltaY:-100, ctrlKey:true}); expect(zoomLabel(container)).toBe('110%')
    fireEvent.wheel(container.firstElementChild!, {deltaY:100, ctrlKey:true}); expect(zoomLabel(container)).toBe('99%') // 110*0.9
  })
  it('wheel without ctrl/meta does not zoom', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    fireEvent.wheel(container.firstElementChild!, {deltaY:-100}); expect(zoomLabel(container)).toBe('100%')
  })
  it('meta+wheel zooms; wheel zoom clamps 0.3..3', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    fireEvent.wheel(container.firstElementChild!, {deltaY:-1, metaKey:true}); expect(zoomLabel(container)).toBe('110%')
    for(let i=0;i<30;i++) fireEvent.wheel(container.firstElementChild!, {deltaY:100, ctrlKey:true})
    expect(zoomLabel(container)).toBe('30%')
  })
  it('fitToContent with 1000x800 container: computes zoom <=1 from node extent', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} />)
    // extent: min 100,100 max 700+180=880,180 => content 880? width=780+100=880 height=80+100=180 zoom=min(1000/880,800/180,1)=1
    act(()=>ref.current!.fitToContent()); expect(zoomLabel(container)).toBe('100%')
    expect((svgEl(container).style as CSSStyleDeclaration).transform).toContain('scale(1)')
  })
  it('fitToContent widens: far nodes force zoom<1', () => {
    const far: WorkflowNodeData[] = [{id:'a',type:'task',label:'A',position:{x:0,y:0}},{id:'b',type:'task',label:'B',position:{x:5000,y:0}}]
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={far} edges={[]} />)
    act(()=>ref.current!.fitToContent())
    const z = parseInt(zoomLabel(container)!.replace('%',''),10)
    expect(z).toBeLessThan(100); expect(z).toBeGreaterThan(0)
    // contentWidth = 5180-0+100=5280 zoom=1000/5280=0.189 => 19%
    expect(zoomLabel(container)).toBe('19%')
  })
  it('fitToContent on empty nodes is no-op (stays 100%)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={[]} edges={[]} />)
    act(()=>ref.current!.fitToContent()); expect(zoomLabel(container)).toBe('100%')
  })
  it('toolbar fit button triggers fitToContent', () => {
    const far: WorkflowNodeData[] = [{id:'a',type:'task',label:'A',position:{x:0,y:0}},{id:'b',type:'task',label:'B',position:{x:5000,y:0}}]
    const { container } = render(<WorkflowCanvas nodes={far} edges={[]} />)
    fireEvent.click(container.querySelectorAll('button')[2]); expect(zoomLabel(container)).toBe('19%')
  })
  it('getSelectedNodes returns [selected] or []', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    render(<WorkflowCanvas ref={ref} nodes={nodes} edges={[]} selectedNodeId="n3" />)
    expect(ref.current!.getSelectedNodes()).toEqual(['n3'])
    const ref2 = React.createRef<WorkflowCanvasRef>()
    render(<WorkflowCanvas ref={ref2} nodes={nodes} edges={[]} />)
    expect(ref2.current!.getSelectedNodes()).toEqual([])
  })
  it('exportToSVG returns serialized svg string containing node labels', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    render(<WorkflowCanvas ref={ref} nodes={nodes} edges={edges} />)
    const out = ref.current!.exportToSVG()
    expect(typeof out).toBe('string'); expect(out.length).toBeGreaterThan(0)
    expect(out).toContain('开始节点'); expect(out).toContain('<svg')
  })
  it('snap toggle button title flips and bg changes after click', () => {
    const { container } = render(<WorkflowCanvas nodes={[]} edges={[]} />)
    const btn = container.querySelectorAll('button')[4]
    expect(btn.getAttribute('title')).toBe('关闭网格对齐')
    fireEvent.click(btn); expect(btn.getAttribute('title')).toBe('开启网格对齐')
    fireEvent.click(btn); expect(btn.getAttribute('title')).toBe('关闭网格对齐')
  })
})

describe('edge create/delete + node delete keyboard', () => {
  it('clicking edge path calls onEdgeDelete with edge id', () => {
    const onEdgeDelete = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} onEdgeDelete={onEdgeDelete} />)
    fireEvent.click(container.querySelectorAll('path.edge-path')[1])
    expect(onEdgeDelete).toHaveBeenCalledWith('e2')
  })
  it('connector mousedown starts connecting line (dashed line appears)', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} />)
    const conn = Array.from(nodeG(container,'n1').querySelectorAll('circle')).find(c=>c.getAttribute('r')==='6')!
    fireEvent.mouseDown(conn, {clientX:280, clientY:140, button:0})
    const line = container.querySelector('.edges-layer line')
    expect(line).toBeTruthy(); expect(line!.getAttribute('stroke')).toBe('#3b82f6'); expect(line!.getAttribute('stroke-dasharray')).toBe('5,5')
    // start = n1 right centre 280,140
    expect(line!.getAttribute('x1')).toBe('280'); expect(line!.getAttribute('y1')).toBe('140')
  })
  it('connecting: mousemove updates target, mouseup on other node calls onEdgeAdd(source,target)', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    const conn = Array.from(nodeG(container,'n1').querySelectorAll('circle')).find(c=>c.getAttribute('r')==='6')!
    fireEvent.mouseDown(conn, {clientX:280, clientY:140, button:0})
    fireEvent.mouseMove(container.firstElementChild!, {clientX:430, clientY:120})
    const line = container.querySelector('.edges-layer line')!
    expect(line.getAttribute('x2')).toBe('430'); expect(line.getAttribute('y2')).toBe('120')
    fireEvent.mouseUp(nodeG(container,'n2'), {clientX:430, clientY:120})
    expect(onEdgeAdd).toHaveBeenCalledWith('n1','n2')
  })
  it('connecting mouseup on same node does not add edge (self-loop guard)', () => {
    const onEdgeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onEdgeAdd={onEdgeAdd} />)
    const conn = Array.from(nodeG(container,'n1').querySelectorAll('circle')).find(c=>c.getAttribute('r')==='6')!
    fireEvent.mouseDown(conn, {clientX:280, clientY:140, button:0})
    fireEvent.mouseUp(nodeG(container,'n1'), {clientX:150, clientY:110})
    expect(onEdgeAdd).not.toHaveBeenCalled()
  })
  it('connector mousedown in readOnly does nothing (no connecting line)', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly />)
    // no connectors rendered in readOnly, so line absent even after node mousedown
    fireEvent.mouseDown(nodeG(container,'n1'), {clientX:280, clientY:140, button:0})
    expect(container.querySelector('.edges-layer line')).toBeFalsy()
  })
  it('Delete key calls onNodeDelete(selectedNodeId)', () => {
    const onNodeDelete = vi.fn()
    render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="n2" onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, {key:'Delete'}); expect(onNodeDelete).toHaveBeenCalledWith('n2')
  })
  it('Backspace key also deletes selected node', () => {
    const onNodeDelete = vi.fn()
    render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="n1" onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, {key:'Backspace'}); expect(onNodeDelete).toHaveBeenCalledWith('n1')
  })
  it('Delete with no selection does nothing', () => {
    const onNodeDelete = vi.fn()
    render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, {key:'Delete'}); expect(onNodeDelete).not.toHaveBeenCalled()
  })
  it('Delete in readOnly does nothing', () => {
    const onNodeDelete = vi.fn()
    render(<WorkflowCanvas nodes={nodes} edges={[]} readOnly selectedNodeId="n1" onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, {key:'Delete'}); expect(onNodeDelete).not.toHaveBeenCalled()
  })
  it('non-Delete key does not delete', () => {
    const onNodeDelete = vi.fn()
    render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="n1" onNodeDelete={onNodeDelete} />)
    fireEvent.keyDown(window, {key:'Enter'}); expect(onNodeDelete).not.toHaveBeenCalled()
  })
  it('unmount removes keydown listener (no call after unmount)', () => {
    const onNodeDelete = vi.fn()
    const { unmount } = render(<WorkflowCanvas nodes={nodes} edges={[]} selectedNodeId="n1" onNodeDelete={onNodeDelete} />)
    unmount(); fireEvent.keyDown(window, {key:'Delete'}); expect(onNodeDelete).not.toHaveBeenCalled()
  })
})

describe('locked / unwired behaviour (source truth)', () => {
  it('no loading prop/UI in source: renders toolbar only, no spinner text', () => {
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={edges} />)
    expect(container.textContent).not.toContain('loading'); expect(container.textContent).not.toContain('加载中')
  })
  it('onNodeAdd prop is destructured as _onNodeAdd (unwired): double-click / drag-add absence locked - no element triggers it', () => {
    // Source: onNodeAdd renamed _onNodeAdd and never invoked. Assert component renders normally when passed.
    const onNodeAdd = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeAdd={onNodeAdd} />)
    fireEvent.doubleClick(container.firstElementChild!, {clientX:200, clientY:200})
    fireEvent.mouseDown(svgEl(container), {clientX:200, clientY:200, button:0})
    expect(onNodeAdd).not.toHaveBeenCalled()
  })
  it('no exported layout pure functions: module exports only component + types (checked via keys)', async () => {
    const mod = await import('../WorkflowCanvas')
    // runtime keys: WorkflowCanvas + default only; NODE_WIDTH etc are private constants
    expect(Object.keys(mod).sort()).toEqual(['WorkflowCanvas','default'])
  })
  it('missing callbacks do not crash interactions (optional chaining)', () => {
    const ref = React.createRef<WorkflowCanvasRef>()
    const { container } = render(<WorkflowCanvas ref={ref} nodes={nodes} edges={edges} />)
    expect(()=> {
      fireEvent.mouseDown(nodeG(container,'n1'), {clientX:110, clientY:110, button:0})
      fireEvent.mouseMove(container.firstElementChild!, {clientX:200, clientY:200})
      fireEvent.mouseUp(container.firstElementChild!, {clientX:200, clientY:200})
      fireEvent.click(container.querySelectorAll('path.edge-path')[0])
      fireEvent.keyDown(window, {key:'Delete'}) // no selectedNodeId -> guarded
      act(()=>ref.current!.zoomIn())
    }).not.toThrow()
  })
  it('mouseLeave on container ends drag/connect (mouseUp handler bound)', () => {
    const onNodeMove = vi.fn()
    const { container } = render(<WorkflowCanvas nodes={nodes} edges={[]} onNodeMove={onNodeMove} />)
    fireEvent.mouseDown(nodeG(container,'n1'), {clientX:110, clientY:110, button:0})
    fireEvent.mouseLeave(container.firstElementChild!)
    onNodeMove.mockClear()
    fireEvent.mouseMove(container.firstElementChild!, {clientX:300, clientY:300})
    expect(onNodeMove).not.toHaveBeenCalled()
  })
})
