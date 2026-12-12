import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({
  sceneData: [] as unknown[],
  sceneRenders: 0,
}))

vi.mock('@/components/LazyComponents', () => ({
  LazyKnowledgeLatticeScene: (props: { data: unknown[] }) => {
    h.sceneData = props.data
    h.sceneRenders += 1
    return <div data-testid="kl-scene" data-count={String(props.data.length)} />
  },
}))

import KnowledgeLatticePage, { metadata } from '../page'

describe('T933 knowledge-lattice/page', () => {
  beforeEach(() => { h.sceneData = []; h.sceneRenders = 0 })

  it('静态 metadata 含标题与描述', () => {
    expect(metadata.title).toContain('知识图谱')
    expect(metadata.description).toContain('3D')
  })

  it('渲染 h1 知识图谱与副标题', () => {
    render(<KnowledgeLatticePage />)
    expect(screen.getByRole('heading', { level: 1, name: '知识图谱' })).toBeInTheDocument()
    expect(screen.getByText(/拖拽旋转查看/)).toBeInTheDocument()
  })

  it('Lazy 场景被渲染且收到 10 条数据', () => {
    render(<KnowledgeLatticePage />)
    const scene = screen.getByTestId('kl-scene')
    expect(scene).toBeInTheDocument()
    expect(scene.getAttribute('data-count')).toBe('10')
    expect(h.sceneData).toHaveLength(10)
  })

  it('场景数据含 React/Three.js 节点且 connections 有效', () => {
    render(<KnowledgeLatticePage />)
    const titles = (h.sceneData as Array<{ title: string }>).map(n => n.title)
    expect(titles).toContain('React')
    expect(titles).toContain('Three.js')
    const ids = new Set((h.sceneData as Array<{ id: string }>).map(n => n.id))
    for (const n of h.sceneData as Array<{ connections: string[] }>) {
      for (const c of n.connections) expect(ids.has(c)).toBe(true)
    }
  })

  it('底部三张信息卡：10+ / 3D / 动态', () => {
    render(<KnowledgeLatticePage />)
    expect(screen.getByText('10+')).toBeInTheDocument()
    expect(screen.getByText('3D')).toBeInTheDocument()
    expect(screen.getByText('动态')).toBeInTheDocument()
    expect(screen.getByText('知识节点')).toBeInTheDocument()
    expect(screen.getByText('交互式视图')).toBeInTheDocument()
    expect(screen.getByText('实时加载')).toBeInTheDocument()
  })

  it('重复渲染场景计数递增（无数据丢失）', () => {
    const { unmount } = render(<KnowledgeLatticePage />)
    unmount()
    render(<KnowledgeLatticePage />)
    expect(h.sceneRenders).toBe(2)
  })

  it('无 locale 参数亦可渲染（不依赖 params）', () => {
    expect(() => render(<KnowledgeLatticePage />)).not.toThrow()
  })

  it('容器有 700px 高度区与渐变背景类', () => {
    const { container } = render(<KnowledgeLatticePage />)
    expect(container.querySelector('[class*="h-[700px]"]')).not.toBeNull()
  })

  it('标题为唯一 h1', () => {
    render(<KnowledgeLatticePage />)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('信息卡为三个圆角块', () => {
    const { container } = render(<KnowledgeLatticePage />)
    expect(container.querySelectorAll('.rounded-xl')).toHaveLength(3)
  })
})
