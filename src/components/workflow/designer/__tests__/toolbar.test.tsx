import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { DesignerToolbar, NodeToolbar, PropertyPanel } from '../toolbar'

const base = {
  zoom: 1.5, snapToGrid: true,
  onZoomIn: vi.fn(), onZoomOut: vi.fn(), onFitToScreen: vi.fn(), onToggleSnapToGrid: vi.fn(),
}

describe('DesignerToolbar', () => {
  it('shows zoom percentage (rounded)', () => {
    render(<DesignerToolbar {...base} />)
    expect(screen.getByText('150%')).toBeTruthy()
    const { unmount } = render(<DesignerToolbar {...base} zoom={0.666} />)
    expect(screen.getAllByText('67%').length).toBeGreaterThan(0)
    unmount()
  })

  it('zoom in/out buttons invoke callbacks', () => {
    const onZoomIn = vi.fn(), onZoomOut = vi.fn()
    render(<DesignerToolbar {...base} onZoomIn={onZoomIn} onZoomOut={onZoomOut} />)
    fireEvent.click(screen.getByTitle('放大 (Ctrl + 滚轮)'))
    fireEvent.click(screen.getByTitle('缩小 (Ctrl + 滚轮)'))
    expect(onZoomIn).toHaveBeenCalledTimes(1); expect(onZoomOut).toHaveBeenCalledTimes(1)
  })

  it('fit-to-screen and snap toggle buttons invoke callbacks; snap active styling', () => {
    const onFitToScreen = vi.fn(), onToggleSnapToGrid = vi.fn()
    const { container } = render(<DesignerToolbar {...base} onFitToScreen={onFitToScreen} onToggleSnapToGrid={onToggleSnapToGrid} />)
    fireEvent.click(screen.getByTitle('适应屏幕'))
    const snapBtn = screen.getByTitle('对齐网格')
    fireEvent.click(snapBtn)
    expect(onFitToScreen).toHaveBeenCalledTimes(1); expect(onToggleSnapToGrid).toHaveBeenCalledTimes(1)
    expect(snapBtn.className).toContain('bg-blue-50')
    expect(container.textContent).toContain('网格')
  })

  it('snap inactive styling when snapToGrid=false', () => {
    render(<DesignerToolbar {...base} snapToGrid={false} />)
    expect(screen.getByTitle('对齐网格').className).not.toContain('bg-blue-50')
  })

  it('export button only rendered when onExportImage provided', () => {
    const onExportImage = vi.fn()
    const { rerender } = render(<DesignerToolbar {...base} />)
    expect(screen.queryByText('导出')).toBeNull()
    rerender(<DesignerToolbar {...base} onExportImage={onExportImage} />)
    fireEvent.click(screen.getByText('导出'))
    expect(onExportImage).toHaveBeenCalledTimes(1)
  })
})

describe('NodeToolbar', () => {
  it('lists 5 node types with descriptions', () => {
    render(<NodeToolbar onNodeAdd={vi.fn()} />)
    expect(screen.getByText('添加节点')).toBeTruthy()
    for (const [label, desc] of [['Agent', '执行 Agent 任务'], ['条件', '基于条件分支'], ['并行', '并行执行多个分支'], ['等待', '等待指定时间'], ['人工', '等待人工输入']] as const) {
      expect(screen.getByText(label)).toBeTruthy(); expect(screen.getByText(desc)).toBeTruthy()
    }
    expect(screen.getByText('拖拽节点到画布或点击添加')).toBeTruthy()
  })

  it('clicking calls onNodeAdd with type string', () => {
    const onNodeAdd = vi.fn()
    render(<NodeToolbar onNodeAdd={onNodeAdd} />)
    fireEvent.click(screen.getByText('Agent').closest('button')!)
    expect(onNodeAdd).toHaveBeenCalledWith('agent')
    fireEvent.click(screen.getByText('等待').closest('button')!)
    expect(onNodeAdd).toHaveBeenCalledWith('wait')
  })

  it('dragstart sets nodeType dataTransfer and buttons are draggable', () => {
    render(<NodeToolbar onNodeAdd={vi.fn()} />)
    const btn = screen.getByText('并行').closest('button')!
    expect(btn.getAttribute('draggable')).toBe('true')
    const setData = vi.fn()
    fireEvent.dragStart(btn, { dataTransfer: { setData } })
    expect(setData).toHaveBeenCalledWith('nodeType', 'parallel')
  })
})

describe('PropertyPanel', () => {
  it('empty state when no selectedNode', () => {
    render(<PropertyPanel />)
    expect(screen.getByText('选择节点查看属性')).toBeTruthy()
  })

  it('renders name/type; name edit calls onNodeUpdate(id,{name})', () => {
    const onNodeUpdate = vi.fn()
    render(<PropertyPanel selectedNode={{ id: 'n9', name: '旧名', type: 'agent' }} onNodeUpdate={onNodeUpdate} />)
    const input = screen.getByDisplayValue('旧名')
    fireEvent.change(input, { target: { value: '新名' } })
    expect(onNodeUpdate).toHaveBeenCalledWith('n9', { name: '新名' })
    expect(screen.getByText('agent')).toBeTruthy()
    expect(screen.getByText('节点属性')).toBeTruthy()
  })

  it('agent fields: Agent ID + prompt edits merge into config (preserving other keys)', () => {
    const onNodeUpdate = vi.fn()
    render(<PropertyPanel selectedNode={{ id: 'a1', name: 'A', type: 'agent', config: { agentId: 'bot-1', prompt: 'hi', keep: 1 } }} onNodeUpdate={onNodeUpdate} />)
    fireEvent.change(screen.getByDisplayValue('bot-1'), { target: { value: 'bot-2' } })
    expect(onNodeUpdate).toHaveBeenCalledWith('a1', { config: { agentId: 'bot-2', prompt: 'hi', keep: 1 } })
    fireEvent.change(screen.getByDisplayValue('hi'), { target: { value: 'new prompt' } })
    expect(onNodeUpdate).toHaveBeenCalledWith('a1', { config: { agentId: 'bot-1', prompt: 'new prompt', keep: 1 } }) // controlled: props unchanged by mock parent
  })

  it('condition field edits expression', () => {
    const onNodeUpdate = vi.fn()
    render(<PropertyPanel selectedNode={{ id: 'c1', name: 'C', type: 'condition', config: { expression: 'x>1' } }} onNodeUpdate={onNodeUpdate} />)
    fireEvent.change(screen.getByDisplayValue('x>1'), { target: { value: 'x>2' } })
    expect(onNodeUpdate).toHaveBeenCalledWith('c1', { config: { expression: 'x>2' } })
  })

  it('wait field defaults to 10 when duration unset and parses int on edit', () => {
    const onNodeUpdate = vi.fn()
    const { container } = render(<PropertyPanel selectedNode={{ id: 'w1', name: 'W', type: 'wait' }} onNodeUpdate={onNodeUpdate} />)
    const input = container.querySelector('input[type="number"]') as HTMLInputElement
    expect(input.value).toBe('10')
    fireEvent.change(input, { target: { value: '42' } })
    expect(onNodeUpdate).toHaveBeenCalledWith('w1', { config: { duration: 42 } })
  })

  it('non-agent/condition/wait type shows only name+type (no extra fields)', () => {
    const { container } = render(<PropertyPanel selectedNode={{ id: 'p1', name: 'P', type: 'parallel' }} onNodeUpdate={vi.fn()} />)
    expect(container.querySelector('textarea')).toBeNull()
    expect(container.querySelector('input[type="number"]')).toBeNull()
  })

  it('no close button exists (actual behaviour: panel has no dismiss control)', () => {
    render(<PropertyPanel selectedNode={{ id: 'x', name: 'X', type: 'agent' }} onNodeUpdate={vi.fn()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
