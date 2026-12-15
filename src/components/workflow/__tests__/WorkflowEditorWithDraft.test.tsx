import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import React from 'react'
import { WorkflowStatus } from '@/types/workflow'
import type { WorkflowDefinition } from '@/types/workflow'

// 外部层 mock：内层 WorkflowEditor（子编辑器）与 useWorkflowDraft 存储 hook。
// WithDraft 自身的状态机（恢复提示/列表/确认/删除/保存透传/formatTime 分支）真跑，
// 绝不编造草稿存储 API——仅 mock 源码实际消费的 hook 返回字段。
const H = vi.hoisted(() => ({
  editorProps: null as any,
  hookOpts: null as any,
  state: null as any,
  saveDraft: vi.fn(async () => {}),
  loadDraft: vi.fn(async () => null),
  deleteDraft: vi.fn(async () => {}),
  triggerAutoSave: vi.fn(),
  confirm: vi.fn(() => true),
}))

vi.mock('../WorkflowEditor', () => ({
  WorkflowEditor: (props: any) => {
    H.editorProps = props
    return <div data-testid="inner-editor">{props.initialWorkflow?.name || '(none)'}|{props.initialWorkflow?.id || ''}|ro:{String(props.readOnly)}</div>
  },
}))
vi.mock('@/hooks/useWorkflowDraft', () => ({
  useWorkflowDraft: (opts: any) => {
    H.hookOpts = opts
    return {
      currentDraft: H.state.currentDraft, draftList: H.state.draftList,
      isLoading: H.state.isLoading, isSaving: H.state.isSaving,
      isAvailable: H.state.isAvailable, lastSavedAt: H.state.lastSavedAt,
      saveDraft: H.saveDraft, loadDraft: H.loadDraft,
      deleteDraft: H.deleteDraft, triggerAutoSave: H.triggerAutoSave,
    }
  },
}))

import { WorkflowEditorWithDraft } from '../WorkflowEditorWithDraft'

const wf = (over: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
  id: 'wf-1', name: '初始流', description: '', version: 1, status: WorkflowStatus.DRAFT,
  nodes: [], edges: [], config: {},
  metadata: { createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', createdBy: 'system', updatedBy: 'system' },
  ...over,
})
const meta = (over: any = {}) => ({
  id: 'd1', name: '草稿A', description: '描述A',
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  autoSaved: false, version: 1, ...over,
})
const draft = (over: any = {}) => ({
  ...meta(), workflow: wf({ id: 'wf-draft', name: '草稿流' }), ...over,
})
function setState(over: any = {}) {
  H.state = {
    currentDraft: null, draftList: [], isLoading: false, isSaving: false,
    isAvailable: true, lastSavedAt: null, ...over,
  }
}
const minsAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString()

beforeEach(() => {
  vi.clearAllMocks()
  H.confirm.mockReturnValue(true)
  H.loadDraft.mockResolvedValue(null)
  setState()
  window.confirm = H.confirm as any
})
afterEach(() => vi.restoreAllMocks())

describe('WorkflowEditorWithDraft 草稿 hook 配置与初始化', () => {
  it('传入 hook 的配置为 autoSaveInterval=30000/enableAutoSave=true 且 onAutoSave/onError 可调用不抛', () => {
    render(<WorkflowEditorWithDraft />)
    expect(H.hookOpts.autoSaveInterval).toBe(30_000)
    expect(H.hookOpts.enableAutoSave).toBe(true)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(() => H.hookOpts.onAutoSave({ name: 'X', updatedAt: '2026-01-01' })).not.toThrow()
    expect(() => H.hookOpts.onError(new Error('boom'))).not.toThrow()
    // onAutoSave 为正常路径不再打日志（避免生产控制台噪音），仅断言不抛；onError 仍走 console.error
    expect(log).not.toHaveBeenCalled(); expect(err).toHaveBeenCalled()
  })
  it('initialWorkflow 透传内层编辑器；无时为 undefined；readOnly/className 透传', () => {
    const { rerender } = render(<WorkflowEditorWithDraft initialWorkflow={wf()} readOnly className="wd-x" />)
    expect(H.editorProps.initialWorkflow?.id).toBe('wf-1')
    expect(H.editorProps.readOnly).toBe(true)
    expect(screen.getByText(/ro:true/)).toBeTruthy()
    rerender(<WorkflowEditorWithDraft />)
    // useState(initialWorkflow) 仅初始：rerender 去掉 prop 不清空已保存状态（源码真行为）
    expect(H.editorProps.initialWorkflow?.id).toBe('wf-1')
  })
  it('存储不可用且加载完成：显示「离线存储不可用」，无保存状态条与草稿按钮', () => {
    setState({ isAvailable: false })
    render(<WorkflowEditorWithDraft />)
    expect(screen.getByText('离线存储不可用')).toBeTruthy()
    expect(screen.queryByText(/草稿 \(\d+\)/)).toBeNull()
  })
  it('存储不可用 + 仍在加载：不显示离线提示（降级防闪烁）', () => {
    setState({ isAvailable: false, isLoading: true })
    render(<WorkflowEditorWithDraft />)
    expect(screen.queryByText('离线存储不可用')).toBeNull()
  })
})

describe('WorkflowEditorWithDraft 未保存草稿自动提示（24h 窗口的真跑分支）', () => {
  it('无 initialWorkflow、24h 内草稿、confirm=true → loadDraft 并以草稿 workflow 覆盖内层初始值', async () => {
    const d0 = meta({ updatedAt: minsAgo(60) })
    setState({ draftList: [d0] })
    H.loadDraft.mockResolvedValue(draft())
    render(<WorkflowEditorWithDraft />)
    await waitFor(() => expect(H.loadDraft).toHaveBeenCalledWith('d1'))
    expect(H.confirm).toHaveBeenCalled()
    expect(String(H.confirm.mock.calls[0][0])).toContain('草稿A')
    await waitFor(() => expect(screen.getByText(/草稿流/)).toBeTruthy())
  })
  it('confirm=false：不 loadDraft，保留空初始', async () => {
    H.confirm.mockReturnValue(false)
    setState({ draftList: [meta({ updatedAt: minsAgo(10) })] })
    render(<WorkflowEditorWithDraft />)
    await act(async () => {})
    expect(H.confirm).toHaveBeenCalledTimes(1)
    expect(H.loadDraft).not.toHaveBeenCalled()
    expect(screen.getByTestId('inner-editor').textContent).toContain('(none)')
  })
  it('超过 24h 的旧草稿不提示；恰有 initialWorkflow 时不提示；isLoading 时不提示；列表空不提示', async () => {
    setState({ draftList: [meta({ updatedAt: minsAgo(60 * 25) })] })
    const { unmount } = render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    await act(async () => {})
    expect(H.confirm).not.toHaveBeenCalled(); unmount()

    setState({ draftList: [meta({ updatedAt: minsAgo(5) })] })
    const r2 = render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    await act(async () => {})
    expect(H.confirm).not.toHaveBeenCalled(); r2.unmount()

    setState({ draftList: [meta({ updatedAt: minsAgo(5) })], isLoading: true })
    const r3 = render(<WorkflowEditorWithDraft />)
    await act(async () => {})
    expect(H.confirm).not.toHaveBeenCalled(); r3.unmount()

    setState({ draftList: [] })
    render(<WorkflowEditorWithDraft />)
    await act(async () => {})
    expect(H.confirm).not.toHaveBeenCalled()
  })
  it('损坏/不可解析 updatedAt（Invalid Date → NaN 小时差）：hoursDiff=NaN <24 为 false，不提示且不崩（降级）', async () => {
    setState({ draftList: [meta({ updatedAt: 'not-a-date' })] })
    render(<WorkflowEditorWithDraft />)
    await act(async () => {})
    expect(H.confirm).not.toHaveBeenCalled()
    expect(screen.getByTestId('inner-editor')).toBeTruthy()
  })
  it('loadDraft 返回 null（草稿已不存在/损坏）：确认恢复后 currentWorkflow 保持不变', async () => {
    setState({ draftList: [meta({ updatedAt: minsAgo(30) })] })
    H.loadDraft.mockResolvedValue(null)
    render(<WorkflowEditorWithDraft />)
    await waitFor(() => expect(H.loadDraft).toHaveBeenCalled())
    expect(screen.getByTestId('inner-editor').textContent).toContain('(none)')
  })
})

describe('WorkflowEditorWithDraft 编辑/保存透传与防抖边界（存储 hook 为外部层）', () => {
  it('内层 onChange → triggerAutoSave(workflow) 且 currentWorkflow 更新（可用时）', async () => {
    render(<WorkflowEditorWithDraft />)
    const changed = wf({ id: 'wf-2', name: '改后流' })
    act(() => H.editorProps.onChange(changed))
    expect(H.triggerAutoSave).toHaveBeenCalledWith(changed)
    await waitFor(() => expect(screen.getByText(/改后流/)).toBeTruthy())
  })
  it('存储不可用时 onChange 不触发 triggerAutoSave，但状态仍更新', async () => {
    setState({ isAvailable: false })
    render(<WorkflowEditorWithDraft />)
    act(() => H.editorProps.onChange(wf({ name: '离线改' })))
    expect(H.triggerAutoSave).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByText(/离线改/)).toBeTruthy())
  })
  it('保存流：可用时先 saveDraft(workflow,false) 再 onSave(workflow)（顺序断言）', async () => {
    const order: string[] = []
    H.saveDraft.mockImplementation(async () => { order.push('saveDraft') })
    const onSave = vi.fn(() => { order.push('onSave') })
    render(<WorkflowEditorWithDraft onSave={onSave} />)
    const w = wf({ name: '待发布流' })
    await act(async () => { await H.editorProps.onSave(w) })
    expect(order).toEqual(['saveDraft', 'onSave'])
    expect(H.saveDraft).toHaveBeenCalledWith(w, false)
    expect(onSave).toHaveBeenCalledWith(w)
  })
  it('存储不可用时保存跳过 saveDraft 仍回调 onSave', async () => {
    setState({ isAvailable: false })
    const onSave = vi.fn()
    render(<WorkflowEditorWithDraft onSave={onSave} />)
    const w = wf()
    await act(async () => { await H.editorProps.onSave(w) })
    expect(H.saveDraft).not.toHaveBeenCalled()
    expect(onSave).toHaveBeenCalledWith(w)
  })
  it('saveDraft 抛错时 onSave 不执行（源码 await 在前，异常向上传播）', async () => {
    H.saveDraft.mockRejectedValue(new Error('idb fail'))
    const onSave = vi.fn()
    render(<WorkflowEditorWithDraft onSave={onSave} />)
    await expect(H.editorProps.onSave(wf())).rejects.toThrow('idb fail')
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('WorkflowEditorWithDraft 状态栏、草稿列表、恢复确认与删除', () => {
  it('状态栏：isSaving 显示正在保存；完成后显示上次保存时间；currentDraft.autoSaved 显示自动保存徽标', () => {
    const t = new Date(2026, 0, 2, 3, 4, 5)
    setState({ isSaving: true, lastSavedAt: t, currentDraft: draft({ autoSaved: true }) })
    const { rerender } = render(<WorkflowEditorWithDraft />)
    expect(screen.getByText('正在保存...')).toBeTruthy()
    expect(screen.getByText('自动保存')).toBeTruthy()
    setState({ isSaving: false, lastSavedAt: t })
    rerender(<WorkflowEditorWithDraft />)
    expect(screen.queryByText('正在保存...')).toBeNull()
    expect(screen.getByText(/上次保存:/)).toBeTruthy()
  })
  it('草稿按钮计数并可开关列表：名称/描述/相对时间/自动保存后缀渲染', () => {
    setState({ draftList: [meta({ updatedAt: minsAgo(5) }), meta({ id: 'd2', name: '草稿B', description: undefined, updatedAt: minsAgo(60 * 3), autoSaved: true })] })
    render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('草稿 (2)'))
    expect(screen.getByText('已保存的草稿')).toBeTruthy()
    expect(screen.getByText('草稿A')).toBeTruthy(); expect(screen.getByText('描述A')).toBeTruthy()
    expect(screen.getByText(/5 分钟前/)).toBeTruthy()
    expect(screen.getByText('草稿B')).toBeTruthy()
    expect(screen.getByText(/3 小时前 · 自动保存/)).toBeTruthy()
    fireEvent.click(screen.getByText('草稿 (2)')) // 再点收起
    expect(screen.queryByText('已保存的草稿')).toBeNull()
  })
  it('formatTime 分支：刚刚 / X天前 / ≥7天回落日期字符串', () => {
    setState({
      draftList: [
        meta({ id: 'a', name: '刚刚草', updatedAt: minsAgo(0) }),
        meta({ id: 'b', name: '三天草', updatedAt: minsAgo(60 * 24 * 3) }),
        meta({ id: 'c', name: '十天草', updatedAt: minsAgo(60 * 24 * 10) }),
      ],
    })
    render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('草稿 (3)'))
    expect(screen.getAllByText(/刚刚/).length).toBeGreaterThan(0)
    expect(screen.getByText(/3 天前/)).toBeTruthy()
    const expected = new Date(Date.now() - 10 * 86400000).toLocaleDateString()
    expect(screen.getByText(expected)).toBeTruthy()
  })
  it('点草稿条目 → loadDraft → 恢复确认框（两树文案仅引号差异）；取消不恢复且关框', async () => {
    setState({ draftList: [meta()] })
    H.loadDraft.mockResolvedValue(draft())
    render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('草稿 (1)'))
    fireEvent.click(screen.getByText('草稿A'))
    await waitFor(() => expect(screen.getByText(/确定要恢复草稿/)).toBeTruthy())
    expect(H.loadDraft).toHaveBeenCalledWith('d1')
    fireEvent.click(screen.getByText('取消'))
    await waitFor(() => expect(screen.queryByText(/当前未保存的更改将会丢失/)).toBeNull())
    expect(screen.getByText(/初始流/)).toBeTruthy()
  })
  it('确认恢复：currentWorkflow=草稿.workflow、确认框与列表关闭', async () => {
    setState({ draftList: [meta()] })
    H.loadDraft.mockResolvedValue(draft())
    render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('草稿 (1)'))
    fireEvent.click(screen.getByText('草稿A'))
    await waitFor(() => expect(screen.getByText(/确定要恢复草稿/)).toBeTruthy())
    fireEvent.click(screen.getByText('恢复'))
    await waitFor(() => expect(screen.queryByText('已保存的草稿')).toBeNull())
    expect(screen.queryByText(/确定要恢复草稿/)).toBeNull()
    expect(screen.getByText(/草稿流/)).toBeTruthy()
  })
  it('loadDraft 返回 null 时点草稿不开确认框（损坏降级）', async () => {
    setState({ draftList: [meta()] })
    H.loadDraft.mockResolvedValue(null)
    render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('草稿 (1)'))
    fireEvent.click(screen.getByText('草稿A'))
    await act(async () => {})
    expect(H.loadDraft).toHaveBeenCalledWith('d1')
    expect(screen.queryByText(/确定要恢复草稿/)).toBeNull()
  })
  it('删除：confirm=true 调 deleteDraft(id)；false 不调；confirm 文案含不可撤销', async () => {
    setState({ draftList: [meta()] })
    H.confirm.mockReturnValue(true)
    const { unmount } = render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('草稿 (1)'))
    fireEvent.click(screen.getByText('删除'))
    await waitFor(() => expect(H.deleteDraft).toHaveBeenCalledWith('d1'))
    expect(H.confirm.mock.calls.map((c:any[])=>String(c[0])).join(' ')).toContain('不可撤销')
    unmount()
    vi.clearAllMocks(); H.confirm.mockReturnValue(false)
    setState({ draftList: [meta()] })
    render(<WorkflowEditorWithDraft initialWorkflow={wf()} />)
    fireEvent.click(screen.getByText('草稿 (1)'))
    fireEvent.click(screen.getByText('删除'))
    await act(async () => {})
    expect(H.deleteDraft).not.toHaveBeenCalled()
  })
})
