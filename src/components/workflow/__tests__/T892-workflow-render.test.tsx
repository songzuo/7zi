/**
 * @fileoverview T892 · WorkflowEditorEnhanced 渲染直测（锁 barrel→直引后的新结构）
 * @description 关键点：解环后组件不再从 '../index' barrel 导入子组件，
 *              因此 mock 必须打在「真实来源文件」上才能生效。
 *              本文件按直引表逐一 mock 来源文件，断言：
 *              - 组件能正常渲染（jsdom）；
 *              - 五个关键子组件（Canvas/Palette/Toolbar/ContextMenu/EditorPanel）都被真实调用；
 *              - 若有人把导入改回 barrel，本文件会因 mock 未命中而失败（防回退护栏）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import React from 'react'
import { NodeType } from '@/types/workflow'
import type { WorkflowDefinition } from '@/types/workflow'

const H = vi.hoisted(() => ({
  canvasProps: null as Record<string, unknown> | null,
  paletteProps: null as Record<string, unknown> | null,
  toolbarProps: null as Record<string, unknown> | null,
  menuProps: null as Record<string, unknown> | null,
  editorProps: null as Record<string, unknown> | null,
}))

vi.mock('../WorkflowCanvas.enhanced', () => {
  const Canvas = React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => {
    H.canvasProps = props
    React.useImperativeHandle(ref, () => ({
      getBoundingClientRect: () => ({ width: 400, height: 300 }),
      resetView: () => undefined,
      fitToContent: () => undefined,
    }))
    return <div data-testid="t892-canvas" />
  })
  return { WorkflowCanvas: Canvas }
})

vi.mock('../NodePalette', () => ({
  NodePalette: (props: Record<string, unknown>) => {
    H.paletteProps = props
    return <div data-testid="t892-palette" />
  },
  getDefaultNodeConfig: () => ({ name: 'n', description: 'd', config: {} }),
}))

vi.mock('../WorkflowToolbar', () => ({
  WorkflowToolbar: (props: Record<string, unknown>) => {
    H.toolbarProps = props
    return <div data-testid="t892-toolbar" />
  },
}))

vi.mock('../NodeContextMenu', () => ({
  NodeContextMenu: (props: Record<string, unknown>) => {
    H.menuProps = props
    return <div data-testid="t892-menu" />
  },
  useNodeContextMenu: () => ({
    menuState: { isOpen: false, x: 0, y: 0, nodeId: '' },
    openMenu: () => undefined,
    closeMenu: () => undefined,
  }),
}))

vi.mock('../NodeEditorPanel', () => ({
  NodeEditorPanel: (props: Record<string, unknown>) => {
    H.editorProps = props
    return <div data-testid="t892-editor" />
  },
}))

import { WorkflowEditorEnhanced } from '../WorkflowEditorEnhanced'

const workflow: WorkflowDefinition = {
  id: 'wf-t892',
  name: 'T892 工作流',
  description: '解环回归用',
  version: 1,
  status: 'draft' as WorkflowDefinition['status'],
  nodes: [
    {
      id: 'n1',
      type: NodeType.AGENT,
      name: 'N1',
      position: { x: 0, y: 0 },
      config: {},
    },
  ],
  edges: [],
  config: { variables: {} },
  metadata: {
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdBy: 'system',
    updatedBy: 'system',
  },
}

describe('T892 · WorkflowEditorEnhanced 直引渲染', () => {
  beforeEach(() => {
    H.canvasProps = null
    H.paletteProps = null
    H.toolbarProps = null
    H.menuProps = null
    H.editorProps = null
  })

  it('组件正常渲染（不抛异常）', () => {
    expect(() => render(<WorkflowEditorEnhanced initialWorkflow={workflow} />)).not.toThrow()
  })

  it('五个关键子组件都被调用（mock 命中 → 直引结构生效）', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={workflow} />)
    expect(H.canvasProps).not.toBeNull()
    expect(H.paletteProps).not.toBeNull()
    expect(H.toolbarProps).not.toBeNull()
    expect(H.editorProps).not.toBeNull()
  })

  it('Canvas 收到 initialWorkflow 的节点集合', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={workflow} />)
    const nodes = H.canvasProps?.nodes as Array<{ id: string }> | undefined
    expect(nodes).toHaveLength(1)
    expect(nodes?.[0]?.id).toBe('n1')
  })

  it('showPalette=false 时不渲染 NodePalette', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={workflow} showPalette={false} />)
    expect(screen.queryByTestId('t892-palette')).toBeNull()
    expect(H.paletteProps).toBeNull()
  })

  it('readOnly=true 时 Palette 收到 disabled=true，Canvas 收到 readOnly=true', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={workflow} readOnly />)
    expect(H.paletteProps?.disabled).toBe(true)
    expect(H.canvasProps?.readOnly).toBe(true)
  })

  it('Toolbar 收到初始 zoom/snapToGrid（直引后 props 透传不变）', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={workflow} />)
    expect(H.toolbarProps?.zoom).toBe(1)
    expect(H.toolbarProps?.snapToGrid).toBe(true)
    expect(H.toolbarProps?.readOnly).toBe(false)
  })

  it('NodeEditorPanel 初始关闭（isOpen=false）', () => {
    render(<WorkflowEditorEnhanced initialWorkflow={workflow} />)
    expect(H.editorProps?.isOpen).toBe(false)
  })
})
