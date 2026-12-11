/**
 * @fileoverview T721 — undo-redo 组件层测试
 * @description 覆盖 src/components/undo-redo/**（UndoRedo / UndoRedoShortcuts /
 * HistoryViewer / HistoryMiniView / barrel 导出）。
 *
 * 边界策略：外部 store（@/lib/undo-redo 的 useUndoRedo）整体 mock，
 * 组件只负责「读状态 → 渲染 → 派发 undo/redo」，不测 manager 内部实现
 * （manager 由 src/lib/undo-redo/__tests__/ 覆盖）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'

// ---------------------------------------------------------------------------
// 外部 store 边界 mock
// ---------------------------------------------------------------------------

interface MockUndoRedoState {
  undo: ReturnType<typeof vi.fn>
  redo: ReturnType<typeof vi.fn>
  canUndo: boolean
  canRedo: boolean
  history: Array<Record<string, unknown>>
  currentIndex: number
}

const { mockStore } = vi.hoisted(() => {
  const state = {
    undo: vi.fn(),
    redo: vi.fn(),
    canUndo: false,
    canRedo: false,
    history: [] as Array<Record<string, unknown>>,
    currentIndex: -1,
  }
  return { mockStore: { state } }
})

vi.mock('@/lib/undo-redo', () => ({
  useUndoRedo: () => mockStore.state,
}))

import {
  UndoRedo,
  UndoRedoShortcuts,
  HistoryViewer,
  HistoryMiniView,
} from '@/components/undo-redo'
import * as barrel from '@/components/undo-redo'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface EntryOptions {
  id?: string
  type?: string
  description?: string
  timestamp?: Date | string
  userId?: string
  data?: unknown
}

function makeEntry(options: EntryOptions = {}) {
  return {
    id: options.id ?? `e-${Math.random().toString(36).slice(2, 8)}`,
    type: options.type ?? 'update',
    description: options.description ?? '更新标题',
    timestamp: options.timestamp ?? new Date('2026-12-10T08:30:15Z'),
    ...(options.userId !== undefined ? { userId: options.userId } : {}),
    ...(options.data !== undefined ? { data: options.data } : {}),
  }
}

function setState(partial: Partial<MockUndoRedoState>) {
  Object.assign(mockStore.state, partial)
}

function buttons(container: HTMLElement): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll('button'))
}

function iconOf(container: HTMLElement, name: string): HTMLElement | null {
  return container.querySelector(`[data-lucide="${name}"]`)
}

beforeEach(() => {
  mockStore.state.undo = vi.fn()
  mockStore.state.redo = vi.fn()
  mockStore.state.canUndo = false
  mockStore.state.canRedo = false
  mockStore.state.history = []
  mockStore.state.currentIndex = -1
})

// ===========================================================================
// UndoRedo
// ===========================================================================

describe('UndoRedo', () => {
  it('渲染撤销/重做两个按钮', () => {
    const { container } = render(<UndoRedo />)
    const btns = buttons(container)
    expect(btns).toHaveLength(2)
    expect(iconOf(container, 'Undo2')).not.toBeNull()
    expect(iconOf(container, 'Redo2')).not.toBeNull()
  })

  it('canUndo=false 时撤销按钮禁用', () => {
    const { container } = render(<UndoRedo />)
    expect(buttons(container)[0]).toBeDisabled()
  })

  it('canRedo=false 时重做按钮禁用', () => {
    const { container } = render(<UndoRedo />)
    expect(buttons(container)[1]).toBeDisabled()
  })

  it('canUndo=true 时撤销按钮可用', () => {
    setState({ canUndo: true, history: [makeEntry()], currentIndex: 0 })
    const { container } = render(<UndoRedo />)
    expect(buttons(container)[0]).not.toBeDisabled()
  })

  it('canRedo=true 时重做按钮可用', () => {
    setState({ canRedo: true, history: [makeEntry(), makeEntry()], currentIndex: 0 })
    const { container } = render(<UndoRedo />)
    expect(buttons(container)[1]).not.toBeDisabled()
  })

  it('点击撤销按钮调用 store.undo()', () => {
    setState({ canUndo: true, history: [makeEntry()], currentIndex: 0 })
    const { container } = render(<UndoRedo />)
    fireEvent.click(buttons(container)[0])
    expect(mockStore.state.undo).toHaveBeenCalledTimes(1)
    expect(mockStore.state.redo).not.toHaveBeenCalled()
  })

  it('点击重做按钮调用 store.redo()', () => {
    setState({ canRedo: true, history: [makeEntry(), makeEntry()], currentIndex: 0 })
    const { container } = render(<UndoRedo />)
    fireEvent.click(buttons(container)[1])
    expect(mockStore.state.redo).toHaveBeenCalledTimes(1)
    expect(mockStore.state.undo).not.toHaveBeenCalled()
  })

  it('canUndo=true 时显示可撤销数量徽标 (currentIndex+1)', () => {
    setState({ canUndo: true, history: [makeEntry(), makeEntry(), makeEntry()], currentIndex: 1 })
    const { container } = render(<UndoRedo />)
    expect(buttons(container)[0].textContent).toContain('2')
  })

  it('canRedo=true 时显示可重做数量徽标 (history.length-currentIndex-1)', () => {
    setState({ canRedo: true, history: [makeEntry(), makeEntry(), makeEntry()], currentIndex: 0 })
    const { container } = render(<UndoRedo />)
    expect(buttons(container)[1].textContent).toContain('2')
  })

  it('showCount=false 时不渲染数量徽标', () => {
    setState({ canUndo: true, canRedo: true, history: [makeEntry(), makeEntry()], currentIndex: 0 })
    const { container } = render(<UndoRedo showCount={false} />)
    expect(buttons(container)[0].textContent).not.toContain('1')
    expect(buttons(container)[1].textContent).not.toContain('1')
  })

  it('悬停撤销按钮显示默认 tooltip 文案「撤销」', async () => {
    const { container } = render(<UndoRedo />)
    fireEvent.mouseEnter(buttons(container)[0])
    fireEvent.focus(buttons(container)[0])
    await waitFor(() => {
      expect(screen.getByRole('tooltip')).toHaveTextContent('撤销')
    })
  })

  it('悬停重做按钮显示默认 tooltip 文案「重做」', async () => {
    const { container } = render(<UndoRedo />)
    fireEvent.mouseEnter(buttons(container)[1])
    fireEvent.focus(buttons(container)[1])
    await waitFor(() => {
      expect(screen.getByRole('tooltip')).toHaveTextContent('重做')
    })
  })

  it('labels 覆盖默认 tooltip 文案', async () => {
    const { container } = render(<UndoRedo labels={{ undo: '回退一步', redo: '前进一步' }} />)
    fireEvent.mouseEnter(buttons(container)[0])
    fireEvent.focus(buttons(container)[0])
    await waitFor(() => {
      expect(screen.getByRole('tooltip')).toHaveTextContent('回退一步')
    })
  })

  it('showTooltips=false 时不显示 tooltip 文案', async () => {
    const { container } = render(<UndoRedo showTooltips={false} />)
    fireEvent.mouseEnter(buttons(container)[0])
    fireEvent.focus(buttons(container)[0])
    await waitFor(() => {
      expect(screen.queryByText('撤销')).toBeNull()
    })
  })

  it('orientation=vertical 追加 flex-col 类名', () => {
    const { container } = render(<UndoRedo orientation="vertical" />)
    expect(container.firstElementChild?.className).toContain('flex-col')
  })

  it('orientation=horizontal（默认）不含 flex-col', () => {
    const { container } = render(<UndoRedo />)
    expect(container.firstElementChild?.className).not.toContain('flex-col')
  })

  it('自定义 className 透传到根节点', () => {
    const { container } = render(<UndoRedo className="my-undo-bar" />)
    expect(container.firstElementChild?.className).toContain('my-undo-bar')
  })

  it('size / variant 透传到按钮', () => {
    const { container } = render(<UndoRedo size="sm" variant="primary" />)
    const btn = buttons(container)[0]
    expect(btn.className).toContain('px-3')
    expect(btn.className).toContain('bg-blue-600')
  })
})

// ===========================================================================
// UndoRedoShortcuts
// ===========================================================================

describe('UndoRedoShortcuts', () => {
  it('渲染默认快捷键提示', () => {
    render(<UndoRedoShortcuts />)
    expect(screen.getByText('Ctrl+Z')).toBeInTheDocument()
    expect(screen.getByText('Ctrl+Y')).toBeInTheDocument()
  })

  it('渲染「撤销」「重做」文案', () => {
    render(<UndoRedoShortcuts />)
    expect(screen.getByText('撤销')).toBeInTheDocument()
    expect(screen.getByText('重做')).toBeInTheDocument()
  })

  it('自定义快捷键覆盖默认值', () => {
    render(<UndoRedoShortcuts shortcuts={{ undo: 'Alt+U', redo: 'Alt+R' }} />)
    expect(screen.getByText('Alt+U')).toBeInTheDocument()
    expect(screen.getByText('Alt+R')).toBeInTheDocument()
    expect(screen.queryByText('Ctrl+Z')).toBeNull()
  })

  it('字符串快捷键只取第一个渲染', () => {
    render(<UndoRedoShortcuts shortcuts={{ undo: 'Ctrl+Backspace' }} />)
    expect(screen.getByText('Ctrl+Backspace')).toBeInTheDocument()
  })

  it('自定义 className 透传', () => {
    const { container } = render(<UndoRedoShortcuts className="shortcut-hint" />)
    expect(container.firstElementChild?.className).toContain('shortcut-hint')
  })
})

// ===========================================================================
// HistoryViewer
// ===========================================================================

describe('HistoryViewer', () => {
  it('渲染标题「操作历史」', () => {
    render(<HistoryViewer />)
    expect(screen.getByRole('heading', { name: '操作历史' })).toBeInTheDocument()
  })

  it('空历史时显示「暂无操作历史」', () => {
    render(<HistoryViewer />)
    expect(screen.getByText('暂无操作历史')).toBeInTheDocument()
  })

  it('渲染每条历史记录的描述', () => {
    setState({
      history: [makeEntry({ description: '创建任务' }), makeEntry({ description: '删除任务' })],
      currentIndex: 1,
      canUndo: true,
    })
    render(<HistoryViewer />)
    expect(screen.getByText('创建任务')).toBeInTheDocument()
    expect(screen.getByText('删除任务')).toBeInTheDocument()
  })

  it('缺少 description 时回落为「未命名操作」', () => {
    setState({ history: [makeEntry({ description: '' })], currentIndex: 0, canUndo: true })
    render(<HistoryViewer />)
    expect(screen.getByText('未命名操作')).toBeInTheDocument()
  })

  it('当前条目使用 border-primary 高亮', () => {
    setState({ history: [makeEntry({ description: '当前项' })], currentIndex: 0, canUndo: true })
    const { container } = render(<HistoryViewer />)
    const entry = container.querySelector('.group')
    expect(entry?.className).toContain('border-primary')
  })

  it('非当前条目不使用 border-primary 高亮', () => {
    setState({
      history: [makeEntry({ description: '历史项' }), makeEntry({ description: '当前项' })],
      currentIndex: 1,
      canUndo: true,
    })
    const { container } = render(<HistoryViewer />)
    const entries = container.querySelectorAll('.group')
    expect(entries[0].className).not.toContain('border-primary')
    expect(entries[1].className).toContain('border-primary')
  })

  it('已撤销条目（index < currentIndex）显示 Undo2 图标', () => {
    setState({
      history: [makeEntry({ description: 'a' }), makeEntry({ description: 'b' })],
      currentIndex: 1,
      canUndo: true,
    })
    const { container } = render(<HistoryViewer />)
    const entries = container.querySelectorAll('.group')
    // 当前项是 Clock，已撤销项是 Undo2，未来项是 Redo2（只数条目区，头部按钮也有同名图标）
    expect(entries[0].querySelector('[data-lucide="Undo2"]')).not.toBeNull()
    expect(entries[1].querySelector('[data-lucide="Clock"]')).not.toBeNull()
  })

  it('可重做条目（index > currentIndex）显示 Redo2 图标', () => {
    setState({
      history: [makeEntry({ description: 'a' }), makeEntry({ description: 'b' })],
      currentIndex: 0,
      canUndo: true,
      canRedo: true,
    })
    const { container } = render(<HistoryViewer />)
    const entries = container.querySelectorAll('.group')
    expect(entries[1].querySelector('[data-lucide="Redo2"]')).not.toBeNull()
    expect(entries[0].querySelector('[data-lucide="Clock"]')).not.toBeNull()
  })

  it('头部撤销按钮初始禁用', () => {
    render(<HistoryViewer />)
    expect(screen.getByRole('button', { name: '撤销' })).toBeDisabled()
  })

  it('头部重做按钮初始禁用', () => {
    render(<HistoryViewer />)
    expect(screen.getByRole('button', { name: '重做' })).toBeDisabled()
  })

  it('canUndo=true 时头部撤销按钮可用，点击调用 undo()', () => {
    setState({ history: [makeEntry()], currentIndex: 0, canUndo: true })
    render(<HistoryViewer />)
    const btn = screen.getByRole('button', { name: '撤销' })
    expect(btn).not.toBeDisabled()
    fireEvent.click(btn)
    expect(mockStore.state.undo).toHaveBeenCalledTimes(1)
  })

  it('canRedo=true 时头部重做按钮可用，点击调用 redo()', () => {
    setState({ history: [makeEntry(), makeEntry()], currentIndex: 0, canUndo: true, canRedo: true })
    render(<HistoryViewer />)
    const btn = screen.getByRole('button', { name: '重做' })
    expect(btn).not.toBeDisabled()
    fireEvent.click(btn)
    expect(mockStore.state.redo).toHaveBeenCalledTimes(1)
  })

  it('渲染条目类型徽标', () => {
    setState({ history: [makeEntry({ type: 'delete' })], currentIndex: 0, canUndo: true })
    render(<HistoryViewer />)
    expect(screen.getByText('delete')).toBeInTheDocument()
  })

  it('type 缺失时徽标回落为 default', () => {
    setState({ history: [makeEntry({ type: '' })], currentIndex: 0, canUndo: true })
    render(<HistoryViewer />)
    expect(screen.getByText('default')).toBeInTheDocument()
  })

  it('showBadges=false 隐藏类型徽标', () => {
    setState({ history: [makeEntry({ type: 'delete' })], currentIndex: 0, canUndo: true })
    render(<HistoryViewer showBadges={false} />)
    expect(screen.queryByText('delete')).toBeNull()
  })

  it('默认显示时间戳', () => {
    setState({ history: [makeEntry()], currentIndex: 0, canUndo: true })
    const { container } = render(<HistoryViewer />)
    expect(container.textContent).toMatch(/\d{2}:\d{2}:\d{2}/)
  })

  it('showTimestamp=false 隐藏时间戳', () => {
    setState({ history: [makeEntry()], currentIndex: 0, canUndo: true })
    const { container } = render(<HistoryViewer showTimestamp={false} />)
    expect(container.textContent).not.toMatch(/\d{2}:\d{2}:\d{2}/)
  })

  it('默认显示 userId', () => {
    setState({ history: [makeEntry({ userId: 'user-42' })], currentIndex: 0, canUndo: true })
    render(<HistoryViewer />)
    expect(screen.getByText('user-42')).toBeInTheDocument()
  })

  it('showUser=false 隐藏 userId', () => {
    setState({ history: [makeEntry({ userId: 'user-42' })], currentIndex: 0, canUndo: true })
    render(<HistoryViewer showUser={false} />)
    expect(screen.queryByText('user-42')).toBeNull()
  })

  it('compact 模式隐藏元信息行', () => {
    setState({
      history: [makeEntry({ userId: 'user-42' })],
      currentIndex: 0,
      canUndo: true,
    })
    render(<HistoryViewer compact />)
    expect(screen.queryByText('user-42')).toBeNull()
    expect(screen.getByText('update')).toBeInTheDocument()
  })

  it('group 条目显示「N 操作」徽标', () => {
    setState({
      history: [
        makeEntry({
          type: 'group',
          description: '批量操作',
          data: { entries: [makeEntry(), makeEntry(), makeEntry()] },
        }),
      ],
      currentIndex: 0,
      canUndo: true,
    })
    render(<HistoryViewer />)
    expect(screen.getByText('3 操作')).toBeInTheDocument()
  })

  it('group 条目 data 非对象时不显示「N 操作」', () => {
    setState({
      history: [makeEntry({ type: 'group', data: 'not-an-object' })],
      currentIndex: 0,
      canUndo: true,
    })
    render(<HistoryViewer />)
    expect(screen.queryByText(/操作$/)).toBeNull()
  })

  it('group 条目 data.entries 非数组时不显示「N 操作」', () => {
    setState({
      history: [makeEntry({ type: 'group', data: { entries: 'nope' } })],
      currentIndex: 0,
      canUndo: true,
    })
    render(<HistoryViewer />)
    expect(screen.queryByText(/操作$/)).toBeNull()
  })

  it('filter 只渲染匹配的条目', () => {
    setState({
      history: [
        makeEntry({ description: '保留', type: 'update' }),
        makeEntry({ description: '过滤', type: 'delete' }),
      ],
      currentIndex: 1,
      canUndo: true,
    })
    render(<HistoryViewer filter={entry => entry.type === 'update'} />)
    expect(screen.getByText('保留')).toBeInTheDocument()
    expect(screen.queryByText('过滤')).toBeNull()
  })

  it('过滤后为空时显示空态', () => {
    setState({ history: [makeEntry({ type: 'delete' })], currentIndex: 0, canUndo: true })
    render(<HistoryViewer filter={() => false} />)
    expect(screen.getByText('暂无操作历史')).toBeInTheDocument()
  })

  it('页脚显示总条数与已撤销数', () => {
    setState({
      history: [makeEntry(), makeEntry(), makeEntry()],
      currentIndex: 1,
      canUndo: true,
    })
    render(<HistoryViewer />)
    expect(screen.getByText('共 3 条记录')).toBeInTheDocument()
    expect(screen.getByText('已撤销: 2 / 3')).toBeInTheDocument()
  })

  it('onEntryClick 被调用并带上 entry 与 index', () => {
    const entry = makeEntry({ description: '点击我' })
    setState({ history: [entry], currentIndex: 0, canUndo: true })
    const onEntryClick = vi.fn()
    render(<HistoryViewer onEntryClick={onEntryClick} />)
    fireEvent.click(screen.getByText('点击我'))
    expect(onEntryClick).toHaveBeenCalledTimes(1)
    expect(onEntryClick.mock.calls[0][0]).toMatchObject({ description: '点击我' })
    expect(onEntryClick.mock.calls[0][1]).toBe(0)
  })

  it('提供 onEntryClick 时条目带 cursor-pointer', () => {
    setState({ history: [makeEntry()], currentIndex: 0, canUndo: true })
    const { container } = render(<HistoryViewer onEntryClick={vi.fn()} />)
    expect(container.querySelector('.group')?.className).toContain('cursor-pointer')
  })

  it('renderEntry 自定义渲染替代默认渲染', () => {
    setState({ history: [makeEntry({ description: '原始描述' })], currentIndex: 0, canUndo: true })
    render(
      <HistoryViewer
        renderEntry={(entry, index, isCurrent) => (
          <div data-testid="custom-entry">
            {`${entry.description}#${index}:${isCurrent ? 'current' : 'other'}`}
          </div>
        )}
      />
    )
    expect(screen.getByTestId('custom-entry')).toHaveTextContent('原始描述#0:current')
    expect(screen.queryByText('原始描述')).toBeNull()
  })

  it('展开按钮展开条目 JSON 详情', () => {
    setState({
      history: [makeEntry({ description: '带数据', data: { title: '新标题' } })],
      currentIndex: 0,
      canUndo: true,
    })
    const { container } = render(<HistoryViewer />)
    expect(container.querySelector('pre')).toBeNull()
    const toggle = iconOf(container, 'MoreHorizontal')?.closest('button')
    expect(toggle).not.toBeNull()
    fireEvent.click(toggle as HTMLElement)
    expect(container.querySelector('pre')?.textContent).toContain('新标题')
  })

  it('再次点击展开按钮收起详情', () => {
    setState({
      history: [makeEntry({ description: '带数据', data: { title: '新标题' } })],
      currentIndex: 0,
      canUndo: true,
    })
    const { container } = render(<HistoryViewer />)
    const toggle = iconOf(container, 'MoreHorizontal')?.closest('button')
    fireEvent.click(toggle as HTMLElement)
    expect(container.querySelector('pre')).not.toBeNull()
    fireEvent.click(toggle as HTMLElement)
    expect(container.querySelector('pre')).toBeNull()
  })

  it('展开按钮不会冒泡触发 onEntryClick', () => {
    setState({ history: [makeEntry()], currentIndex: 0, canUndo: true })
    const onEntryClick = vi.fn()
    const { container } = render(<HistoryViewer onEntryClick={onEntryClick} />)
    const toggle = iconOf(container, 'MoreHorizontal')?.closest('button')
    fireEvent.click(toggle as HTMLElement)
    expect(onEntryClick).not.toHaveBeenCalled()
  })

  it('maxHeight 透传到列表容器 style', () => {
    const { container } = render(<HistoryViewer maxHeight="250px" />)
    const list = container.querySelector('.overflow-y-auto') as HTMLElement
    expect(list.style.maxHeight).toBe('250px')
  })

  it('maxHeight 默认 400px', () => {
    const { container } = render(<HistoryViewer />)
    const list = container.querySelector('.overflow-y-auto') as HTMLElement
    expect(list.style.maxHeight).toBe('400px')
  })

  it('className 透传到 Card 根节点', () => {
    const { container } = render(<HistoryViewer className="viewer-box" />)
    expect(container.firstElementChild?.className).toContain('viewer-box')
  })
})

// ===========================================================================
// HistoryMiniView
// ===========================================================================

describe('HistoryMiniView', () => {
  it('历史为空时渲染 null', () => {
    const { container } = render(<HistoryMiniView />)
    expect(container.firstChild).toBeNull()
  })

  it('渲染「最近操作:」前缀与条目描述', () => {
    setState({ history: [makeEntry({ description: '迷你项' })], currentIndex: 0 })
    render(<HistoryMiniView />)
    expect(screen.getByText('最近操作:')).toBeInTheDocument()
    expect(screen.getByText('迷你项')).toBeInTheDocument()
  })

  it('limit 截断展示的条目数', () => {
    setState({
      history: [
        makeEntry({ description: '一' }),
        makeEntry({ description: '二' }),
        makeEntry({ description: '三' }),
      ],
      currentIndex: 2,
    })
    render(<HistoryMiniView limit={2} />)
    expect(screen.getByText('一')).toBeInTheDocument()
    expect(screen.getByText('二')).toBeInTheDocument()
    expect(screen.queryByText('三')).toBeNull()
  })

  it('已生效条目 opacity-100，未生效条目 opacity-50', () => {
    setState({
      history: [makeEntry({ description: '旧' }), makeEntry({ description: '新' })],
      currentIndex: 0,
    })
    const { container } = render(<HistoryMiniView />)
    const spans = Array.from(container.querySelectorAll('span.truncate > span'))
    expect(spans[0].className).toContain('opacity-100')
    expect(spans[1].className).toContain('opacity-50')
  })

  it('className 透传到根节点', () => {
    setState({ history: [makeEntry()], currentIndex: 0 })
    const { container } = render(<HistoryMiniView className="mini-box" />)
    expect(container.firstElementChild?.className).toContain('mini-box')
  })
})

// ===========================================================================
// barrel 导出
// ===========================================================================

describe('@/components/undo-redo barrel', () => {
  it('导出全部组件与类型入口', () => {
    const exported = barrel as unknown as Record<string, unknown>
    expect(exported.UndoRedo).toBeTypeOf('function')
    expect(exported.UndoRedoShortcuts).toBeTypeOf('function')
    expect(exported.HistoryViewer).toBeTypeOf('function')
    expect(exported.HistoryMiniView).toBeTypeOf('function')
  })

  it('导出的组件可直接渲染', () => {
    const el: ReactElement = <barrel.UndoRedo />
    expect(render(el).container.firstElementChild).not.toBeNull()
  })
})
