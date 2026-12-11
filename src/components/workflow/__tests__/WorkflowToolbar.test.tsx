import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'
import React from 'react'
import { WorkflowToolbar, KeyboardShortcuts, WORKFLOW_TEMPLATES } from '../WorkflowToolbar'

// 真实渲染/点击/状态派生；无外部 IO。
const base = () => ({
  zoom: 1.25, snapToGrid: true, onZoomIn: vi.fn(), onZoomOut: vi.fn(), onResetView: vi.fn(),
  onFitToContent: vi.fn(), onToggleSnapToGrid: vi.fn(), onImportTemplate: vi.fn(), onExportJson: vi.fn(),
  onFullscreen: vi.fn(), onSave: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(),
})
const byTitle = (t: string) => screen.getByTitle(t) as HTMLButtonElement
const btn = (t: string) => screen.getByText(t).closest('button')!

describe('WorkflowToolbar 渲染与状态同步', () => {
  it('缩放百分比由 zoom 派生 Math.round(zoom*100)%', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar {...p} />)
    expect(screen.getByText('125%')).toBeTruthy()
    rerender(<WorkflowToolbar {...p} zoom={0.5} />)
    expect(screen.getByText('50%')).toBeTruthy()
    rerender(<WorkflowToolbar {...p} zoom={0.666} />)
    expect(screen.getByText('67%')).toBeTruthy()
  })
  it('snapToGrid=true 显示网格 active 态与关闭标题；false 显示开启标题无 active', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar {...p} />)
    expect(byTitle('关闭网格对齐').className).toContain('bg-blue-50')
    rerender(<WorkflowToolbar {...p} snapToGrid={false} />)
    expect(byTitle('开启网格对齐').className).not.toContain('bg-blue-50')
    expect(btn('网格')).toBeTruthy()
  })
  it('可选按钮（保存/导出/全屏）缺省时不渲染，传入后渲染', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar zoom={1} snapToGrid={false} onZoomIn={p.onZoomIn} onZoomOut={p.onZoomOut} onResetView={p.onResetView} onFitToContent={p.onFitToContent} onToggleSnapToGrid={p.onToggleSnapToGrid} />)
    expect(screen.queryByText('保存')).toBeNull(); expect(screen.queryByText('导出')).toBeNull(); expect(screen.queryByTitle('全屏')).toBeNull()
    rerender(<WorkflowToolbar {...p} />)
    expect(btn('保存')).toBeTruthy(); expect(btn('导出')).toBeTruthy(); expect(byTitle('全屏')).toBeTruthy()
  })
  it('className 透传根容器', () => {
    const { container } = render(<WorkflowToolbar {...base()} className="tb-x" />)
    expect(container.querySelector('.tb-x')).toBeTruthy()
  })
  it('导入模板按钮在菜单开时有 active 态', () => {
    render(<WorkflowToolbar {...base()} />)
    const b = btn('导入模板')
    fireEvent.click(b)
    expect(b.className).toContain('bg-blue-50')
  })
})

describe('WorkflowToolbar 点击回调', () => {
  it('放大/缩小/适应/重置/网格/全屏各回调一次', () => {
    const p = base(); render(<WorkflowToolbar {...p} />)
    fireEvent.click(byTitle('放大')); fireEvent.click(byTitle('缩小')); fireEvent.click(byTitle('适应内容'))
    fireEvent.click(byTitle('重置视图')); fireEvent.click(byTitle('全屏'))
    fireEvent.click(screen.getByTitle('关闭网格对齐')) // snap=true
    expect(p.onZoomIn).toHaveBeenCalledTimes(1); expect(p.onZoomOut).toHaveBeenCalledTimes(1)
    expect(p.onFitToContent).toHaveBeenCalledTimes(1); expect(p.onResetView).toHaveBeenCalledTimes(1)
    expect(p.onFullscreen).toHaveBeenCalledTimes(1); expect(p.onToggleSnapToGrid).toHaveBeenCalledTimes(1)
  })
  it('保存/导出点击回调', () => {
    const p = base(); render(<WorkflowToolbar {...p} />)
    fireEvent.click(btn('保存')); fireEvent.click(btn('导出'))
    expect(p.onSave).toHaveBeenCalledTimes(1); expect(p.onExportJson).toHaveBeenCalledTimes(1)
  })
  it('撤销/重做有回调时启用并触发；无回调时 disabled', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar {...p} />)
    fireEvent.click(btn('撤销')); fireEvent.click(btn('重做'))
    expect(p.onUndo).toHaveBeenCalledTimes(1); expect(p.onRedo).toHaveBeenCalledTimes(1)
    rerender(<WorkflowToolbar {...p} onUndo={undefined} onRedo={undefined} />)
    expect((btn('撤销') as HTMLButtonElement).disabled).toBe(true)
    expect((btn('重做') as HTMLButtonElement).disabled).toBe(true)
  })
  it('readOnly 隐藏撤销/重做编辑区，但视图/文件操作保留', () => {
    const p = base(); render(<WorkflowToolbar {...p} readOnly />)
    expect(screen.queryByText('撤销')).toBeNull(); expect(screen.queryByText('重做')).toBeNull()
    expect(btn('保存')).toBeTruthy(); expect(byTitle('放大')).toBeTruthy()
  })
})

describe('WorkflowToolbar 模板菜单', () => {
  it('WORKFLOW_TEMPLATES 共 4 个且字段正确', () => {
    expect(WORKFLOW_TEMPLATES.map(t => t.id)).toEqual(['simple-agent', 'approval-flow', 'data-processing', 'error-handling'])
    expect(WORKFLOW_TEMPLATES[1]).toMatchObject({ name: '审批流程', category: '工作流' })
  })
  it('点击导入模板展开 4 项（名+描述），点任一项 -> onImportTemplate 且菜单关闭', () => {
    const p = base(); render(<WorkflowToolbar {...p} />)
    fireEvent.click(btn('导入模板'))
    expect(screen.getByText('预设模板')).toBeTruthy()
    for (const t of WORKFLOW_TEMPLATES) { expect(screen.getByText(t.name)).toBeTruthy(); expect(screen.getByText(t.description)).toBeTruthy() }
    fireEvent.click(screen.getByText('简单任务'))
    expect(p.onImportTemplate).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('预设模板')).toBeNull()
  })
  it('再次点击导入模板按钮可收起菜单', () => {
    render(<WorkflowToolbar {...base()} />)
    fireEvent.click(btn('导入模板')); expect(screen.getByText('预设模板')).toBeTruthy()
    fireEvent.click(btn('导入模板')); expect(screen.queryByText('预设模板')).toBeNull()
  })
  it('菜单打开时点击外部关闭，菜单内 mousedown 不关闭', () => {
    const { container } = render(<WorkflowToolbar {...base()} />)
    fireEvent.click(btn('导入模板'))
    const menu = screen.getByText('预设模板').closest('div[class*="absolute"]') as HTMLElement
    fireEvent.mouseDown(menu)
    expect(screen.getByText('预设模板')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByText('预设模板')).toBeNull()
    expect(container).toBeTruthy()
  })
  it('未提供 onImportTemplate 时菜单仍可展开，选模板不抛错而关闭', () => {
    const p = base(); render(<WorkflowToolbar {...p} onImportTemplate={undefined} />)
    fireEvent.click(btn('导入模板'))
    expect(() => fireEvent.click(screen.getByText('错误处理'))).not.toThrow()
    expect(screen.queryByText('预设模板')).toBeNull()
  })
})

describe('KeyboardShortcuts', () => {
  it('渲染 6 条快捷键文字与组合键拆分', () => {
    render(<KeyboardShortcuts />)
    expect(screen.getByText('快捷键')).toBeTruthy()
    for (const a of ['保存工作流', '撤销', '重做', '缩放画布', '删除选中节点', '显示上下文菜单']) expect(screen.getByText(a)).toBeTruthy()
    expect(screen.getAllByText('Ctrl')).toHaveLength(4); expect(screen.getByText('Delete')).toBeTruthy(); expect(screen.getByText('Right Click')).toBeTruthy()
    expect(document.querySelectorAll('kbd')).toHaveLength(10)
  })
})
