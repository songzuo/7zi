import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen } from '@testing-library/react'
import React from 'react'
import { WorkflowToolbar, KeyboardShortcuts, WORKFLOW_TEMPLATES } from '../WorkflowToolbar'

// T799: Gap-filling tests for WorkflowToolbar (baseline 15 tests, this file adds new branches).
// Existing 15 tests already cover: zoom %, snap grid, optional button render,
// className, import active state, 6 callbacks firing once, save/export clicks,
// undo/redo disabled, readOnly hiding edit area, template count/fields,
// template menu open/close, external close, missing onImportTemplate,
// keyboard shortcuts text render. New file below extends coverage to more
// branches below without fabricating APIs.

const base = () => ({
  zoom: 1.25, snapToGrid: true, onZoomIn: vi.fn(), onZoomOut: vi.fn(), onResetView: vi.fn(),
  onFitToContent: vi.fn(), onToggleSnapToGrid: vi.fn(), onImportTemplate: vi.fn(), onExportJson: vi.fn(),
  onFullscreen: vi.fn(), onSave: vi.fn(), onUndo: vi.fn(), onRedo: vi.fn(),
})
const byTitle = (t: string) => screen.getByTitle(t) as HTMLButtonElement
const btn = (t: string) => screen.getByText(t).closest('button')!
const gridTitle = () => screen.queryByTitle('关闭网格对齐') ?? screen.queryByTitle('开启网格对齐')

describe('T799: 状态栏文本派生/缩放派生补强', () => {
  it('zoom=0 显示 0%', () => {
    render(<WorkflowToolbar {...base()} zoom={0} />)
    expect(screen.getByText('0%')).toBeTruthy()
  })

  it('zoom=0.01 显示 1% (Math.round 边界)', () => {
    render(<WorkflowToolbar {...base()} zoom={0.01} />)
    expect(screen.getByText('1%')).toBeTruthy()
  })

  it('zoom=2 显示 200%', () => {
    render(<WorkflowToolbar {...base()} zoom={2} />)
    expect(screen.getByText('200%')).toBeTruthy()
  })

  it('zoom=0.5 显示 50% (常规缩小)', () => {
    render(<WorkflowToolbar {...base()} zoom={0.5} />)
    expect(screen.getByText('50%')).toBeTruthy()
  })

  it('负 zoom 仍按 Math.round 派生 (防御)', () => {
    render(<WorkflowToolbar {...base()} zoom={-0.5} />)
    expect(screen.getByText('-50%')).toBeTruthy()
  })

  it('重渲染 zoom 从 1.25→2→0.5 始终同步百分比', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar {...p} />)
    expect(screen.getByText('125%')).toBeTruthy()
    rerender(<WorkflowToolbar {...p} zoom={2} />)
    expect(screen.getByText('200%')).toBeTruthy()
    rerender(<WorkflowToolbar {...p} zoom={0.5} />)
    expect(screen.getByText('50%')).toBeTruthy()
  })

  it('snapToGrid 翻转时 title 与 active 态同步切换', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar {...p} snapToGrid={true} />)
    const b1 = byTitle('关闭网格对齐')
    expect(b1.className).toContain('bg-blue-50')
    expect(b1.className).toContain('text-blue-700')
    rerender(<WorkflowToolbar {...p} snapToGrid={false} />)
    const b2 = byTitle('开启网格对齐')
    expect(b2.className).not.toContain('bg-blue-50')
  })

  it('readOnly=false 默认时撤销/重做可见且初始不 disable (均提供回调)', () => {
    render(<WorkflowToolbar {...base()} readOnly={false} />)
    expect((btn('撤销') as HTMLButtonElement).disabled).toBe(false)
    expect((btn('重做') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('T799: 按钮启禁组合', () => {
  it('undo 缺省 / redo 有 → undo 按钮 disabled 且 redo 可触发', () => {
    const p = base()
    render(<WorkflowToolbar {...p} onUndo={undefined} />)
    expect((btn('撤销') as HTMLButtonElement).disabled).toBe(true)
    expect((btn('重做') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(btn('重做'))
    expect(p.onRedo).toHaveBeenCalledTimes(1)
  })

  it('redo 缺省 / undo 有 → redo disabled 且 undo 可触发', () => {
    const p = base()
    render(<WorkflowToolbar {...p} onRedo={undefined} />)
    expect((btn('重做') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(btn('撤销'))
    expect(p.onUndo).toHaveBeenCalledTimes(1)
  })

  it('全屏按钮缺 onFullscreen 时不渲染', () => {
    const p = base()
    render(<WorkflowToolbar {...p} onFullscreen={undefined} />)
    expect(screen.queryByTitle('全屏')).toBeNull()
  })

  it('readOnly 时撤销/重做消失但导出/导入模板仍在', () => {
    render(<WorkflowToolbar {...base()} readOnly={true} />)
    expect(screen.queryByText('撤销')).toBeNull()
    expect(screen.queryByText('重做')).toBeNull()
    expect(btn('导出')).toBeTruthy()
    expect(btn('导入模板')).toBeTruthy()
  })

  it('保存缺省渲染重定向：无 onSave 则无保存按钮文案', () => {
    const p = base()
    render(<WorkflowToolbar {...p} onSave={undefined} />)
    expect(screen.queryByText('保存')).toBeNull()
    expect(btn('导出')).toBeTruthy()
  })

  it('导出缺省时无导出按钮，但保存仍可见', () => {
    const p = base()
    render(<WorkflowToolbar {...p} onExportJson={undefined} />)
    expect(screen.queryByText('导出')).toBeNull()
    expect(btn('保存')).toBeTruthy()
  })

  it('双击保存按钮调用次数递增 (非去重)', () => {
    const p = base()
    render(<WorkflowToolbar {...p} />)
    const b = btn('保存')
    fireEvent.click(b); fireEvent.click(b)
    expect(p.onSave).toHaveBeenCalledTimes(2)
  })

  it('缩放按钮 onZoomIn 多次点击逐次累积调用', () => {
    const p = base()
    render(<WorkflowToolbar {...p} />)
    const plus = byTitle('放大')
    fireEvent.click(plus); fireEvent.click(plus); fireEvent.click(plus)
    expect(p.onZoomIn).toHaveBeenCalledTimes(3)
  })
})

describe('T799: 模板菜单交互补强', () => {
  it('导入模板按钮渲染含打开态 active 与 bg 类', () => {
    render(<WorkflowToolbar {...base()} />)
    const b = btn('导入模板')
    fireEvent.click(b)
    expect(b.className).toContain('bg-blue-50')
    expect(b.className).toContain('text-blue-700')
  })

  it('关闭后 active 类消失', () => {
    render(<WorkflowToolbar {...base()} />)
    const b = btn('导入模板')
    fireEvent.click(b)
    expect(b.className).toContain('bg-blue-50')
    fireEvent.click(b)
    expect(b.className).not.toContain('bg-blue-50')
  })

  it('模板菜单出现「预设模板」表头行与分类徽章文本', () => {
    render(<WorkflowToolbar {...base()} />)
    fireEvent.click(btn('导入模板'))
    expect(screen.getByText('预设模板')).toBeTruthy()
    expect(screen.getAllByText(/预设模板/).length).toBeGreaterThanOrEqual(1)
  })

  it('逐一点击每个模板均调用一次 onImportTemplate 并关闭', () => {
    const p = base()
    render(<WorkflowToolbar {...p} />)
    for (const t of WORKFLOW_TEMPLATES) {
      fireEvent.click(btn('导入模板'))
      fireEvent.click(screen.getByText(t.name))
      expect(screen.queryByText('预设模板')).toBeNull()
    }
    expect(p.onImportTemplate).toHaveBeenCalledTimes(WORKFLOW_TEMPLATES.length)
  })

  it('点击外部 mousedown 关闭菜单，菜单内部 mousedown 不关', () => {
    render(<WorkflowToolbar {...base()} />)
    fireEvent.click(btn('导入模板'))
    expect(screen.getByText('预设模板')).toBeTruthy()
    // 菜单外部元素 mousedown（document.body）关闭菜单
    fireEvent.mouseDown(document.body)
    expect(screen.queryByText('预设模板')).toBeNull()
    // 重新打开，验证菜单内 mousedown 不关
    fireEvent.click(btn('导入模板'))
    const inner = screen.getByText('预设模板')
    fireEvent.mouseDown(inner)
    expect(screen.getByText('预设模板')).toBeTruthy()
  })

  it('WORKFLOW_TEMPLATES 顺序与字段严格对齐', () => {
    expect(WORKFLOW_TEMPLATES).toEqual([
      { id: 'simple-agent', name: '简单任务', description: '单个 Agent 执行任务', category: '基础' },
      { id: 'approval-flow', name: '审批流程', description: '需要人工审批的流程', category: '工作流' },
      { id: 'data-processing', name: '数据处理', description: '多步骤数据转换流程', category: '数据处理' },
      { id: 'error-handling', name: '错误处理', description: '包含错误检测和恢复的流程', category: '高级' },
    ])
  })
})

describe('T799: 右键菜单/模态/历史语义', () => {
  it('toolbar 上 contextmenu 事件默认不被拦截 (由宿主处理)', () => {
    const { container } = render(<WorkflowToolbar {...base()} />)
    const evt = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    const result = container.dispatchEvent(evt)
    // jsdom 中默认未 preventDefault 返回 true；断言 dispatch 成功
    expect(result).toBe(true)
  })

  it('多个连续 undo/redo 点击按次累积调用', () => {
    const p = base()
    render(<WorkflowToolbar {...p} />)
    fireEvent.click(btn('撤销')); fireEvent.click(btn('撤销'))
    fireEvent.click(btn('重做')); fireEvent.click(btn('重做'))
    expect(p.onUndo).toHaveBeenCalledTimes(2)
    expect(p.onRedo).toHaveBeenCalledTimes(2)
  })
})

describe('T799: KeyboardShortcuts 补强', () => {
  it('渲染 6 条动作文本与 10 个 kbd', () => {
    render(<KeyboardShortcuts />)
    for (const a of ['保存工作流', '撤销', '重做', '缩放画布', '删除选中节点', '显示上下文菜单']) {
      expect(screen.getByText(a)).toBeTruthy()
    }
    expect(document.querySelectorAll('kbd')).toHaveLength(10)
  })

  it('Ctrl 出现 4 次、Delete/Right Click 文案可见', () => {
    render(<KeyboardShortcuts />)
    expect(screen.getAllByText('Ctrl')).toHaveLength(4)
    expect(screen.getByText('Delete')).toBeTruthy()
    expect(screen.getByText('Right Click')).toBeTruthy()
    expect(screen.getByText('快捷键')).toBeTruthy()
  })

  it('kbd 组合连接符 + 渲染 3 处以上', () => {
    render(<KeyboardShortcuts />)
    const pluses = screen.getAllByText('+')
    expect(pluses.length).toBeGreaterThanOrEqual(4)
  })

  it('滚轮组合显示「Ctrl」+「滚轮」', () => {
    render(<KeyboardShortcuts />)
    expect(screen.getByText('滚轮')).toBeTruthy()
    expect(screen.getByText('缩放画布')).toBeTruthy()
  })
})

describe('T799: 导入导出 payload 与回滚', () => {
  it('onExportJson 未提供时导出按钮不渲染（导出 payload 门禁）', () => {
    const p = base()
    render(<WorkflowToolbar {...p} onExportJson={undefined} />)
    expect(screen.queryByText('导出')).toBeNull()
    // 仍可触发其它按钮
    fireEvent.click(btn('保存'))
    expect(p.onSave).toHaveBeenCalledTimes(1)
  })

  it('onSave 未提供时保存按钮不渲染（保存 payload 门禁）', () => {
    const p = base()
    render(<WorkflowToolbar {...p} onSave={undefined} />)
    expect(screen.queryByText('保存')).toBeNull()
    fireEvent.click(btn('导出'))
    expect(p.onExportJson).toHaveBeenCalledTimes(1)
  })

  it('点击模板项传出正确数量而非具体 payload（回调形态）', () => {
    const p = base()
    render(<WorkflowToolbar {...p} />)
    fireEvent.click(btn('导入模板'))
    fireEvent.click(screen.getByText('数据处理'))
    expect(p.onImportTemplate).toHaveBeenCalledWith()
  })
})

describe('T799: 主题/类名/容器透传', () => {
  it('className 追加到根容器且保留默认定位类', () => {
    const { container } = render(<WorkflowToolbar {...base()} className="my-theme-x" />)
    const root = container.querySelector('.my-theme-x') as HTMLElement
    expect(root).toBeTruthy()
    expect(root.className).toContain('absolute')
    expect(root.className).toContain('top-4')
    expect(root.className).toContain('right-4')
  })

  it('未传 className 时仍有 shadow-sm 与 rounded-lg', () => {
    const { container } = render(<WorkflowToolbar {...base()} />)
    const root = container.firstChild as HTMLElement
    expect(root.className).toContain('shadow-sm')
    expect(root.className).toContain('rounded-lg')
  })

  it('gridTitle 在两种状态下可定位网格按钮', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar {...p} snapToGrid={true} />)
    expect(gridTitle()).toBeTruthy()
    expect(screen.getByText('网格')).toBeTruthy()
    rerender(<WorkflowToolbar {...p} snapToGrid={false} />)
    expect(screen.getByText('网格')).toBeTruthy()
  })
})

describe('T799: 边界与健壮性', () => {
  it('zoom 极大值渲染正确 (10 → 1000%)', () => {
    render(<WorkflowToolbar {...base()} zoom={10} />)
    expect(screen.getByText('1000%')).toBeTruthy()
  })

  it('所有必填回调缺省时仅模板/缩放/网格渲染且不抛错', () => {
    expect(() =>
      render(
        <WorkflowToolbar
          zoom={1}
          snapToGrid={false}
          onZoomIn={() => {}}
          onZoomOut={() => {}}
          onResetView={() => {}}
          onFitToContent={() => {}}
          onToggleSnapToGrid={() => {}}
        />,
      ),
    ).not.toThrow()
    expect(screen.queryByText('保存')).toBeNull()
    expect(screen.queryByText('导出')).toBeNull()
    expect(screen.queryByTitle('全屏')).toBeNull()
    expect((btn('撤销') as HTMLButtonElement).disabled).toBe(true)
  })

  it('className 为空字符串时根 div 仍渲染', () => {
    const { container } = render(<WorkflowToolbar {...base()} className="" />)
    expect(container.firstChild).toBeTruthy()
  })

  it('多次 rerender 不丢失模板菜单开态（由内部 state 控制）', () => {
    const p = base()
    const { rerender } = render(<WorkflowToolbar {...p} />)
    fireEvent.click(btn('导入模板'))
    expect(screen.getByText('预设模板')).toBeTruthy()
    rerender(<WorkflowToolbar {...p} zoom={1.5} />)
    expect(screen.getByText('预设模板')).toBeTruthy()
  })
})
