// @ts-nocheck
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render } from '@testing-library/react'
import KnowledgeLatticeScene from './KnowledgeLatticeScene'

// Capture props handed to the drawing layer (external boundary only)
const cap = vi.hoisted(() => ({ lines: [] as any[], texts: [] as any[], canvases: [] as any[], controls: [] as any[] }))

vi.mock('three', () => ({
  Vector3: class Vector3 {
    x: number; y: number; z: number
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z }
  },
}))
vi.mock('@react-three/fiber', () => ({
  Canvas: (props: any) => { cap.canvases.push(props); return <div data-testid="kls-canvas">{props.children}</div> },
}))
vi.mock('@react-three/drei', () => ({
  OrbitControls: (props: any) => { cap.controls.push(props); return <div data-testid="kls-controls" /> },
  Text: (props: any) => { cap.texts.push(props); return <span data-testid="kls-text">{props.children}</span> },
  Line: (props: any) => { cap.lines.push(props); return <span data-testid="kls-line" /> },
}))

const node = (id: string, title = id, category = '技术', connections: string[] = []) => ({ id, title, category, connections })
const approx = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)
function expectedPos(i: number, n: number): [number, number, number] {
  const theta = (i / n) * Math.PI * 2
  const phi = Math.acos(2 * (i / n) - 1)
  const r = 3
  return [r * Math.sin(phi) * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi)]
}
function groups(container: HTMLElement) {
  return Array.from(container.querySelectorAll('group')).map(g => (g.getAttribute('position') || '').split(',').map(Number))
}
function colors(container: HTMLElement) {
  return Array.from(container.querySelectorAll('meshstandardmaterial')).map(m => m.getAttribute('color'))
}
function texts() { return cap.texts.map(t => String(t.children)) }

describe('KnowledgeLatticeScene (real import, drawing layer stubbed)', () => {
  beforeEach(() => { cap.lines.length = 0; cap.texts.length = 0; cap.canvases.length = 0; cap.controls.length = 0 })

  it('1 default (no props) renders the 5 sample node titles in order', () => {
    render(<KnowledgeLatticeScene />)
    expect(texts()).toEqual(['React', 'Three.js', 'UI设计', '3D可视化', '用户体验'])
  })

  it('2 explicit empty data falls back to sample data', () => {
    render(<KnowledgeLatticeScene data={[]} />)
    expect(texts()).toEqual(['React', 'Three.js', 'UI设计', '3D可视化', '用户体验'])
  })

  it('3 sample data yields 8 edges (2+2+2+2... actually 2+2+2+2+2 minus dupes by conn)=10 directed edges', () => {
    render(<KnowledgeLatticeScene />)
    // sample connections: 1->[2,3] 2->[1,4] 3->[1,5] 4->[2,5] 5->[3,4] = 10
    expect(cap.lines).toHaveLength(10)
  })

  it('4 sample node colors follow category map (技术 cyan, 设计 purple, 产品 pink)', () => {
    const { container } = render(<KnowledgeLatticeScene />)
    expect(colors(container)).toEqual(['#06b6d4', '#06b6d4', '#a855f7', '#a855f7', '#ec4899'])
  })

  it('5 category 技术 -> cyan sphere', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a', 'A', '技术')]} />)
    expect(colors(container)).toEqual(['#06b6d4'])
  })

  it('6 category 设计 -> purple sphere', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a', 'A', '设计')]} />)
    expect(colors(container)).toEqual(['#a855f7'])
  })

  it('7 category 产品 -> pink sphere', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a', 'A', '产品')]} />)
    expect(colors(container)).toEqual(['#ec4899'])
  })

  it('8 category 营销 -> amber sphere', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a', 'A', '营销')]} />)
    expect(colors(container)).toEqual(['#f59e0b'])
  })

  it('9 unknown category falls back to gray #6b7280', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a', 'A', '其他')]} />)
    expect(colors(container)).toEqual(['#6b7280'])
  })

  it('10 empty category falls back to gray', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a', 'A', '')]} />)
    expect(colors(container)).toEqual(['#6b7280'])
  })

  it('11 category matching is exact (TECH / 技术+space fall back)', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a', 'A', 'TECH'), node('b', 'B', '技术 ')]} />)
    expect(colors(container)).toEqual(['#6b7280', '#6b7280'])
  })

  it('12 Text label props: fontSize .15, color #000, centered anchors, offset position', () => {
    render(<KnowledgeLatticeScene data={[node('a', 'Hello', '技术')]} />)
    expect(cap.texts).toHaveLength(1)
    expect(cap.texts[0].fontSize).toBe(0.15)
    expect(cap.texts[0].color).toBe('#000000')
    expect(cap.texts[0].anchorX).toBe('center')
    expect(cap.texts[0].anchorY).toBe('middle')
    expect(cap.texts[0].position).toEqual([0, 0.5, 0])
    expect(cap.texts[0].children).toBe('Hello')
  })

  it('13 sphere geometry args are [0.3, 32, 32] for every node', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a'), node('b')]} />)
    const geos = Array.from(container.querySelectorAll('spheregeometry')).map(g => g.getAttribute('args'))
    expect(geos).toEqual(['0.3,32,32', '0.3,32,32'])
  })

  it('14 single node position is [~0,~0,-3] (i=0,n=1: phi=pi)', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a')]} />)
    const [p] = groups(container)
    approx(p[0], 0); approx(p[1], 0); approx(p[2], -3)
  })

  it('15 first of 2 nodes at [~0,~0,-3], second at [-3,~0,~0]', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a'), node('b')]} />)
    const gs = groups(container)
    expect(gs).toHaveLength(2)
    approx(gs[0][2], -3)
    approx(gs[1][0], -3); approx(gs[1][1], 0); approx(gs[1][2], 0)
  })

  it('16 all node positions lie on radius-3 sphere and match Fibonacci-sphere formula (n=4)', () => {
    const data = [node('a'), node('b'), node('c'), node('d')]
    const { container } = render(<KnowledgeLatticeScene data={data} />)
    const gs = groups(container)
    gs.forEach((p, i) => {
      const e = expectedPos(i, 4)
      approx(Math.hypot(p[0], p[1], p[2]), 3)
      approx(p[0], e[0]); approx(p[1], e[1]); approx(p[2], e[2])
    })
  })

  it('17 ten nodes: 10 texts, 10 spheres, all positions distinct & radius 3', () => {
    const data = Array.from({ length: 10 }, (_, i) => node(`n${i}`, `T${i}`))
    const { container } = render(<KnowledgeLatticeScene data={data} />)
    expect(texts()).toEqual(data.map(d => d.title))
    expect(container.querySelectorAll('spheregeometry')).toHaveLength(10)
    const gs = groups(container)
    const keys = new Set(gs.map(p => p.map(v => v.toFixed(4)).join(',')))
    expect(keys.size).toBe(10)
    gs.forEach(p => approx(Math.hypot(p[0], p[1], p[2]), 3))
  })

  it('18 valid connections produce Line with Vector3 endpoints equal to node positions', () => {
    const data = [node('a', 'A', '技术', ['b']), node('b', 'B', '技术', [])]
    render(<KnowledgeLatticeScene data={data} />)
    expect(cap.lines).toHaveLength(1)
    const pts = cap.lines[0].points
    const ea = expectedPos(0, 2), eb = expectedPos(1, 2)
    approx(pts[0].x, ea[0]); approx(pts[0].y, ea[1]); approx(pts[0].z, ea[2])
    approx(pts[1].x, eb[0]); approx(pts[1].y, eb[1]); approx(pts[1].z, eb[2])
  })

  it('19 Line props: color #6b7280, opacity 0.5, transparent true', () => {
    render(<KnowledgeLatticeScene data={[node('a', 'A', '技术', ['b']), node('b')]} />)
    expect(cap.lines[0].color).toBe('#6b7280')
    expect(cap.lines[0].opacity).toBe(0.5)
    expect(cap.lines[0].transparent).toBe(true)
  })

  it('20 dangling connection id is skipped (no Line, no crash)', () => {
    render(<KnowledgeLatticeScene data={[node('a', 'A', '技术', ['missing', 'b']), node('b')]} />)
    expect(cap.lines).toHaveLength(1)
  })

  it('21 node with empty connections yields nodes but zero lines', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a'), node('b')]} />)
    expect(cap.lines).toHaveLength(0)
    expect(container.querySelectorAll('spheregeometry')).toHaveLength(2)
  })

  it('22 self-connection yields a degenerate Line (start == end)', () => {
    render(<KnowledgeLatticeScene data={[node('a', 'A', '技术', ['a'])]} />)
    expect(cap.lines).toHaveLength(1)
    const [s, e] = cap.lines[0].points
    expect([s.x, s.y, s.z]).toEqual([e.x, e.y, e.z])
  })

  it('23 duplicate connections produce duplicate Lines', () => {
    render(<KnowledgeLatticeScene data={[node('a', 'A', '技术', ['b', 'b']), node('b')]} />)
    expect(cap.lines).toHaveLength(2)
  })

  it('24 bidirectional connections produce 2 directed Lines with swapped endpoints', () => {
    render(<KnowledgeLatticeScene data={[node('a', 'A', '技术', ['b']), node('b', 'B', '技术', ['a'])]} />)
    expect(cap.lines).toHaveLength(2)
    approx(cap.lines[0].points[0].x, cap.lines[1].points[1].x)
    approx(cap.lines[0].points[1].x, cap.lines[1].points[0].x)
  })

  it('25 Canvas camera prop is {position:[0,0,8], fov:75} and wrapper div is h-full w-full', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a')]} />)
    expect(cap.canvases).toHaveLength(1)
    expect(cap.canvases[0].camera).toEqual({ position: [0, 0, 8], fov: 75 })
    expect(container.firstElementChild?.getAttribute('class')).toBe('h-full w-full')
  })

  it('26 OrbitControls enabled zoom/pan/rotate all true', () => {
    render(<KnowledgeLatticeScene data={[node('a')]} />)
    expect(cap.controls).toHaveLength(1)
    expect(cap.controls[0]).toMatchObject({ enableZoom: true, enablePan: true, enableRotate: true })
  })

  it('27 lights: ambient intensity 0.5 and two point lights at [10,10,10] / [-10,-10,-10]', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('a')]} />)
    expect(container.querySelector('ambientlight')?.getAttribute('intensity')).toBe('0.5')
    const pls = Array.from(container.querySelectorAll('pointlight')).map(p => p.getAttribute('position'))
    expect(pls).toEqual(['10,10,10', '-10,-10,-10'])
  })

  it('28 rerender with new data replaces titles and edge count', () => {
    const { rerender, container } = render(<KnowledgeLatticeScene data={[node('a', 'Old', '技术', ['b']), node('b', 'B2')]} />)
    expect(texts()).toEqual(['Old', 'B2']); expect(cap.lines).toHaveLength(1)
    cap.texts.length = 0; cap.lines.length = 0
    rerender(<KnowledgeLatticeScene data={[node('x', 'New', '设计')]} />)
    expect(texts()).toEqual(['New']); expect(cap.lines).toHaveLength(0)
    expect(colors(container)).toEqual(['#a855f7'])
  })

  it('29 rerender to empty data restores sample fallback', () => {
    const { rerender } = render(<KnowledgeLatticeScene data={[node('a', 'Only')]} />)
    expect(texts()).toEqual(['Only'])
    cap.texts.length = 0
    rerender(<KnowledgeLatticeScene data={[]} />)
    expect(texts()).toEqual(['React', 'Three.js', 'UI设计', '3D可视化', '用户体验'])
  })

  it('30 rerender changing category updates sphere color (useMemo dep)', () => {
    const { rerender, container } = render(<KnowledgeLatticeScene data={[node('a', 'A', '技术')]} />)
    expect(colors(container)).toEqual(['#06b6d4'])
    rerender(<KnowledgeLatticeScene data={[node('a', 'A', '产品')]} />)
    expect(colors(container)).toEqual(['#ec4899'])
  })

  it('31 duplicate node ids: both rendered at last-computed position (record overwrite)', () => {
    const { container } = render(<KnowledgeLatticeScene data={[node('dup', 'First'), node('dup', 'Second')]} />)
    expect(texts()).toEqual(['First', 'Second'])
    const gs = groups(container)
    expect(gs).toHaveLength(2)
    expect(gs[0]).toEqual(gs[1])
    const e = expectedPos(1, 2)
    approx(gs[0][0], e[0]); approx(gs[0][1], e[1]); approx(gs[0][2], e[2])
  })

  it('32 special characters in title pass through to Text children verbatim', () => {
    render(<KnowledgeLatticeScene data={[node('a', 'A&B <x> "引号" 🎉')]} />)
    expect(cap.texts[0].children).toBe('A&B <x> "引号" 🎉')
  })

  it('33 mixed valid+dangling+empty connections edge count equals valid count only', () => {
    const data = [node('a', 'A', '技术', ['b', 'nope']), node('b', 'B', '技术', []), node('c', 'C', '技术', ['a', 'b', 'gone'])]
    render(<KnowledgeLatticeScene data={data} />)
    expect(cap.lines).toHaveLength(3)
  })
})
