import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { WorkflowEdgeComponent, EdgeTypeSelector } from '../edge'
import { EdgeType, WorkflowEdge } from '@/types/workflow'

const src = { x: 200, y: 40 }, tgt = { x: 400, y: 40 }
const mk = (patch: Partial<WorkflowEdge> = {}): WorkflowEdge =>
  ({ id: 'e1', source: 'a', target: 'b', type: EdgeType.SEQUENCE, ...patch })

const mainPath = (c: HTMLElement) => c.querySelector('path[marker-end]') as SVGPathElement

describe('WorkflowEdgeComponent paths & styles', () => {
  it('SEQUENCE: straight line path, solid grey #6b7280', () => {
    const { container } = render(<WorkflowEdgeComponent edge={mk()} sourcePosition={src} targetPosition={tgt} />)
    const p = mainPath(container)
    expect(p.getAttribute('d')).toBe('M 200 40 L 400 40')
    expect(p.getAttribute('stroke')).toBe('#6b7280')
    expect(p.getAttribute('stroke-dasharray')).toBeNull()
  })

  it('CONDITION: bezier path with control points, red when condition!=true', () => {
    const { container } = render(<WorkflowEdgeComponent edge={mk({ type: EdgeType.CONDITION, conditionConfig: { condition: 'false', label: '否分支' } })} sourcePosition={src} targetPosition={tgt} />)
    const p = mainPath(container)
    // offset = |200|*0.5+50=150 => cp1(350,40) cp2(250,40)
    expect(p.getAttribute('d')).toBe('M 200 40 C 350 40, 250 40, 400 40')
    expect(p.getAttribute('stroke')).toBe('#ef4444')
    expect(screen.getByText('否分支')).toBeTruthy()
  })

  it('CONDITION true branch is green #10b981', () => {
    const { container } = render(<WorkflowEdgeComponent edge={mk({ type: EdgeType.CONDITION, conditionConfig: { condition: 'true', label: '是' } })} sourcePosition={src} targetPosition={tgt} />)
    expect(mainPath(container).getAttribute('stroke')).toBe('#10b981')
  })

  it('PARALLEL: bezier, purple dashed', () => {
    const { container } = render(<WorkflowEdgeComponent edge={mk({ type: EdgeType.PARALLEL })} sourcePosition={src} targetPosition={tgt} />)
    const p = mainPath(container)
    expect(p.getAttribute('d')).toContain(' C ')
    expect(p.getAttribute('stroke')).toBe('#8b5cf6')
    expect(p.getAttribute('stroke-dasharray')).toBe('5,5')
  })

  it('DEFAULT: straight line, grey, dashed, shows 默认 label', () => {
    const { container } = render(<WorkflowEdgeComponent edge={mk({ type: EdgeType.DEFAULT })} sourcePosition={{ x: 0, y: 0 }} targetPosition={{ x: 100, y: 80 }} />)
    const p = mainPath(container)
    expect(p.getAttribute('d')).toBe('M 0 0 L 100 80')
    expect(p.getAttribute('stroke')).toBe('#9ca3af')
    expect(p.getAttribute('stroke-dasharray')).toBe('5,5')
    expect(container.textContent).toContain('默认')
  })

  it('arrow marker id = arrow-<edgeId>, markerEnd references it, fill matches stroke color', () => {
    const { container } = render(<WorkflowEdgeComponent edge={mk({ id: 'e99', type: EdgeType.PARALLEL })} sourcePosition={src} targetPosition={tgt} />)
    const marker = container.querySelector('marker#arrow-e99')
    expect(marker).not.toBeNull()
    expect(mainPath(container).getAttribute('marker-end')).toBe('url(#arrow-e99)')
    expect(marker!.querySelector('path')!.getAttribute('fill')).toBe('#8b5cf6')
  })

  it('vertical edge keeps bezier control offsets based on dx', () => {
    const { container } = render(<WorkflowEdgeComponent edge={mk({ type: EdgeType.CONDITION, conditionConfig: { condition: 'true' } })} sourcePosition={{ x: 100, y: 0 }} targetPosition={{ x: 100, y: 200 }} />)
    // dx=0 => offset=50 => cp1(150,0) cp2(50,200)
    expect(mainPath(container).getAttribute('d')).toBe('M 100 0 C 150 0, 50 200, 100 200')
  })

  it('delete affordance (×) present when !readOnly && onDelete; absent readOnly or no handler', () => {
    const onDelete = vi.fn()
    const { container } = render(<WorkflowEdgeComponent edge={mk()} sourcePosition={src} targetPosition={tgt} onDelete={onDelete} />)
    expect(container.textContent).toContain('×')
    const { container: c2 } = render(<WorkflowEdgeComponent edge={mk()} sourcePosition={src} targetPosition={tgt} onDelete={onDelete} readOnly />)
    expect(c2.textContent).not.toContain('×')
    const { container: c3 } = render(<WorkflowEdgeComponent edge={mk()} sourcePosition={src} targetPosition={tgt} />)
    expect(c3.textContent).not.toContain('×')
  })
})

describe('EdgeTypeSelector', () => {
  it('lists 4 types with descriptions and highlights current', () => {
    const { container } = render(<EdgeTypeSelector currentType={EdgeType.CONDITION} onTypeChange={vi.fn()} />)
    for (const l of ['顺序', '条件', '并行', '默认']) expect(screen.getByText(l)).toBeTruthy()
    const active = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.includes('条件'))!
    expect(active.className).toContain('bg-blue-50')
  })

  it('clicking an item calls onTypeChange with that EdgeType', () => {
    const onTypeChange = vi.fn()
    render(<EdgeTypeSelector currentType={EdgeType.SEQUENCE} onTypeChange={onTypeChange} />)
    fireEvent.click(screen.getByText('并行'))
    expect(onTypeChange).toHaveBeenCalledWith(EdgeType.PARALLEL)
    fireEvent.click(screen.getByText('顺序'))
    expect(onTypeChange).toHaveBeenCalledWith(EdgeType.SEQUENCE)
  })
})
