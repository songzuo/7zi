import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'
import { WorkflowVersionHistory } from '../WorkflowVersionHistory'

// 部署树全局 setup 的 lucide-react mock 缺部分图标（History/Loader2/GitCompare/RotateCcw/Edit3/Minus/AlertCircle），
// 本文件内以 importOriginal 补齐；workspace 树同理无副作用。
vi.mock('lucide-react', async (importOriginal) => {
  const actual: any = await importOriginal()
  const stub = () => null
  for (const n of ['History','RotateCcw','GitCompare','ChevronDown','ChevronUp','Plus','Minus','Edit3','AlertCircle','Check','X','Loader2','Trash2','Settings']) {
    if (!actual[n]) actual[n] = stub
  }
  return actual
})

// 外部层：fetch 边界由 mock 推进；组件内部版本状态机/相对时间派生真跑。
// 时间以外部层 Date.now() 锚点构造 createdAt，组件 formatRelativeTime 真跑。

type Ver = any
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const MIN = 60_000, HOUR = 3600_000, DAY = 86400_000

const makeVersion = (over: any = {}): Ver => ({
  id: 'v1', workflowId: 'wf1', versionNumber: 1, name: 'n', status: 'published',
  nodes: [{ id: 'n1', type: 'task', name: 'A', position: { x: 0, y: 0 } }],
  edges: [], config: {}, changeType: 'create', createdBy: 'alice',
  createdAt: ago(10 * MIN), ...over,
})
const v3 = () => makeVersion({ id: 'v3', versionNumber: 3, changeType: 'update', changeSummary: '改了配置', createdBy: 'bob', createdAt: ago(30 * 1000), nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ id: 'e1' }] })
const v2 = () => makeVersion({ id: 'v2', versionNumber: 2, changeType: 'rollback', changeSummary: '回滚说明', createdBy: 'carol', createdAt: ago(2 * HOUR) })
const v1 = () => makeVersion({ id: 'v1', versionNumber: 1, changeType: 'restore', createdAt: ago(3 * DAY), createdBy: 'dave' })

const okJson = (data: any) => Promise.resolve({ ok: true, json: async () => ({ data }) })
const bad = () => Promise.resolve({ ok: false, json: async () => ({}) })

let settingsData: any
function mockFetch(opts: { versions?: Ver[]; total?: number; versionsFail?: boolean; settingsFail?: boolean; compare?: any; compareFail?: boolean; rollbackFail?: boolean } = {}) {
  const calls: any[] = []
  const fn = vi.fn(async (url: any, init?: any) => {
    calls.push({ url: String(url), init })
    const u = String(url)
    if (u.includes('/compare')) return opts.compareFail ? bad() : okJson(opts.compare)
    if (u.endsWith('/versions/settings')) {
      if (opts.settingsFail) return bad()
      if (init?.method === 'PUT') return okJson({ ...settingsData, ...JSON.parse(init.body) })
      return okJson(settingsData)
    }
    if (u.includes('/rollback')) return opts.rollbackFail ? bad() : okJson({})
    if (opts.versionsFail) return bad()
    return okJson({ versions: opts.versions ?? [v3(), v2(), v1()], total: opts.total ?? 3 })
  })
  vi.stubGlobal('fetch', fn)
  return { fn, calls }
}
const btnByText = (t: string) => screen.getAllByText(t).map(e => e.closest('button') as HTMLButtonElement).filter(Boolean)
const checkboxAt = (i: number) => document.querySelectorAll('input[type="checkbox"]')[i] as HTMLInputElement

beforeEach(() => { settingsData = { workflowId: 'wf1', maxVersions: 20, autoVersionOnUpdate: true, retentionDays: 30 } })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('WorkflowVersionHistory 加载/错误/空态', () => {
  it('加载态：显示加载文案', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    render(<WorkflowVersionHistory workflowId="wf1" />)
    expect(screen.getByText('加载版本历史...')).toBeTruthy()
  })
  it('错误态：版本拉取失败显示错误并可重试成功', async () => {
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async (url: any) => {
      const u = String(url)
      if (u.endsWith('/versions/settings')) return okJson(settingsData)
      n++
      return n === 1 ? bad() : okJson({ versions: [v3()], total: 1 })
    }))
    render(<WorkflowVersionHistory workflowId="wf1" />)
    expect(await screen.findByText('Failed to fetch versions')).toBeTruthy()
    fireEvent.click(screen.getByText('重试'))
    expect(await screen.findByText('v3')).toBeTruthy()
    expect(screen.queryByText('Failed to fetch versions')).toBeNull()
  })
  it('空历史态：暂无版本历史且总数 0', async () => {
    mockFetch({ versions: [], total: 0 })
    render(<WorkflowVersionHistory workflowId="wf1" />)
    expect(await screen.findByText('暂无版本历史')).toBeTruthy()
    expect(screen.getByText('(0 个版本)')).toBeTruthy()
  })
  it('按 workflowId 请求 versions 与 settings URL', async () => {
    const { calls } = mockFetch()
    render(<WorkflowVersionHistory workflowId="wf-XYZ" />)
    await screen.findByText('v3')
    expect(calls.some(c => c.url === '/api/workflow/wf-XYZ/versions')).toBe(true)
    expect(calls.some(c => c.url === '/api/workflow/wf-XYZ/versions/settings')).toBe(true)
  })
})

describe('WorkflowVersionHistory 列表渲染', () => {
  it('渲染版本号、类型标签、最新标记、创建者、节点/连线数与相对时间', async () => {
    mockFetch()
    render(<WorkflowVersionHistory workflowId="wf1" />)
    expect(await screen.findByText('v3')).toBeTruthy()
    expect(screen.getByText('v2')).toBeTruthy(); expect(screen.getByText('v1')).toBeTruthy()
    expect(screen.getByText('更新')).toBeTruthy()
    expect(screen.getAllByText('回滚').length).toBeGreaterThanOrEqual(2) // 类型徽章+回滚按钮
    expect(screen.getByText('恢复')).toBeTruthy()
    expect(screen.queryByText('创建')).toBeNull()
    expect(screen.getByText('最新')).toBeTruthy()
    expect(screen.getByText('改了配置')).toBeTruthy()
    expect(screen.getByText('无变更说明')).toBeTruthy() // v1 无 changeSummary 回退
    expect(screen.getByText(/创建者: bob/)).toBeTruthy()
    expect(screen.getByText(/创建者: carol/)).toBeTruthy()
    expect(screen.getByText(/2 节点 \/ 1 连线/)).toBeTruthy()
    expect(screen.getByText('刚刚')).toBeTruthy()
    expect(screen.getByText('2 小时前')).toBeTruthy()
    expect(screen.getByText('3 天前')).toBeTruthy()
    expect(screen.getByText('(3 个版本)')).toBeTruthy()
    expect(screen.getByText('版本历史')).toBeTruthy()
  })
  it('相对时间各档位派生（分钟/周/月/绝对日期）', async () => {
    const vs = [
      makeVersion({ id: 'a', versionNumber: 6, createdAt: ago(5 * MIN) }),
      makeVersion({ id: 'b', versionNumber: 5, createdAt: ago(14 * DAY) }),
      makeVersion({ id: 'c', versionNumber: 4, createdAt: ago(60 * DAY) }),
      makeVersion({ id: 'd', versionNumber: 3, createdAt: '2020-01-02T00:00:00.000Z' }),
    ]
    mockFetch({ versions: vs, total: 4 })
    render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v6')
    expect(screen.getByText('5 分钟前')).toBeTruthy()
    expect(screen.getByText('2 周前')).toBeTruthy()
    expect(screen.getByText('2 个月前')).toBeTruthy()
    expect(screen.getByText(new Date('2020-01-02T00:00:00.000Z').toLocaleDateString('zh-CN'))).toBeTruthy()
  })
  it('create 类型标签渲染', async () => {
    mockFetch({ versions: [makeVersion({ changeType: 'create' })], total: 1 })
    render(<WorkflowVersionHistory workflowId="wf1" />)
    expect(await screen.findByText('创建')).toBeTruthy()
  })
  it('无 onCreateVersion 时不渲染保存版本按钮；有则点击回调', async () => {
    mockFetch(); const onCreate = vi.fn()
    const { rerender } = render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v3')
    expect(screen.queryByText('保存版本')).toBeNull()
    rerender(<WorkflowVersionHistory workflowId="wf1" onCreateVersion={onCreate} />)
    fireEvent.click(screen.getByText('保存版本'))
    expect(onCreate).toHaveBeenCalledTimes(1)
  })
})

describe('WorkflowVersionHistory 设置面板', () => {
  it('切换设置面板显示 maxVersions/retentionDays/autoVersion 且可收起', async () => {
    mockFetch()
    render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v3')
    expect(screen.queryByText('最大版本数')).toBeNull()
    // 设置齿轮按钮为 header 区第二个按钮（保存版本缺省时第一个操作按钮）
    const gear = screen.getByText('v3').closest('.space-y-6')!.querySelectorAll('button')[0]
    fireEvent.click(gear)
    expect(await screen.findByText('最大版本数')).toBeTruthy()
    expect(screen.getByDisplayValue('20')).toBeTruthy()
    expect(screen.getByDisplayValue('30')).toBeTruthy()
    expect(screen.getByText('更新时自动创建版本')).toBeTruthy()
    fireEvent.click(gear)
    await waitFor(() => expect(screen.queryByText('最大版本数')).toBeNull())
  })
  it('修改最大版本数触发 PUT {maxVersions} 并更新显示', async () => {
    const { calls } = mockFetch()
    render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('版本历史')
    fireEvent.click(document.querySelectorAll('.space-y-6 button')[0])
    const input = screen.getByDisplayValue('20') as HTMLInputElement
    // jsdom change: 设值并触发
    fireEvent.change(input, { target: { value: '42' } })
    await waitFor(() => expect(calls.some(c => c.init?.method === 'PUT' && JSON.parse(c.init.body).maxVersions === 42)).toBe(true))
  })
  it('切换自动创建版本复选框触发 PUT {autoVersionOnUpdate:false}', async () => {
    const { calls } = mockFetch()
    render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('版本历史')
    fireEvent.click(document.querySelectorAll('.space-y-6 button')[0])
    await screen.findByText('更新时自动创建版本')
    const cb = document.getElementById('autoVersion') as HTMLInputElement
    expect(cb.checked).toBe(true)
    fireEvent.click(cb)
    await waitFor(() => expect(calls.some(c => c.init?.method === 'PUT' && JSON.parse(c.init.body).autoVersionOnUpdate === false)).toBe(true))
  })
  it('设置拉取失败时面板不渲染（settings 为 null）且列表不受影响', async () => {
    mockFetch({ settingsFail: true })
    render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v3')
    fireEvent.click(document.querySelectorAll('.space-y-6 button')[0])
    expect(screen.queryByText('最大版本数')).toBeNull()
    expect(screen.getByText('v3')).toBeTruthy()
  })
})

describe('WorkflowVersionHistory 选择与对比', () => {
  const diffData = {
    id: 'd1', workflowId: 'wf1', fromVersionId: 'v2', toVersionId: 'v3', totalChanges: 7, computedAt: '',
    nodesAdded: [{ id: 'x' }], nodesRemoved: ['y'], nodesModified: [{ nodeId: 'n1', before: {}, after: {}, changes: ['名称变更', '位置变更'] }],
    edgesAdded: [{ id: 'e9' }], edgesRemoved: [], edgesModified: [{ edgeId: 'e1', before: {}, after: {}, changes: ['c'] }],
    configChanged: { theme: { before: 'a', after: 'b' }, lang: { before: 1, after: 2 } },
  }
  async function selectTwo() {
    await screen.findByText('v3')
    fireEvent.click(checkboxAt(0)); fireEvent.click(checkboxAt(1))
  }
  it('选中 <2 时无对比按钮，=2 时出现', async () => {
    mockFetch(); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v3')
    expect(screen.queryByText('对比选中的版本')).toBeNull()
    fireEvent.click(checkboxAt(0))
    expect(screen.queryByText('对比选中的版本')).toBeNull()
    fireEvent.click(checkboxAt(1))
    expect(await screen.findByText('对比选中的版本')).toBeTruthy()
  })
  it('选第三个时按源码 [prev[1], new] 滚动替换最旧选中', async () => {
    const { calls } = mockFetch({ compare: diffData })
    render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v3')
    fireEvent.click(checkboxAt(0)); fireEvent.click(checkboxAt(1)); fireEvent.click(checkboxAt(2))
    fireEvent.click(await screen.findByText('对比选中的版本'))
    await waitFor(() => expect(calls.some(c => c.url.includes('/compare'))).toBe(true))
    const cmp = calls.find(c => c.url.includes('/compare'))
    expect(cmp.url).toContain('fromVersionId=v2'); expect(cmp.url).toContain('toVersionId=v1')
  })
  it('对比成功渲染总变更数、三类计数与修改节点明细', async () => {
    mockFetch({ compare: diffData }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await selectTwo()
    fireEvent.click(await screen.findByText('对比选中的版本'))
    expect(await screen.findByText('版本对比结果 (7 处变更)')).toBeTruthy()
    expect(screen.getByText('新增 1 个')).toBeTruthy()
    expect(screen.getByText('删除 1 个')).toBeTruthy()
    expect(screen.getByText('修改 1 个')).toBeTruthy()
    expect(screen.getByText('新增 1 条')).toBeTruthy()
    expect(screen.getByText('修改 1 条')).toBeTruthy()
    expect(screen.getByText('2 项配置')).toBeTruthy()
    expect(screen.getByText('修改的节点')).toBeTruthy()
    expect(screen.getByText('名称变更')).toBeTruthy()
    expect(screen.getByText('位置变更')).toBeTruthy()
  })
  it('对比空变更时三栏均显示无变更', async () => {
    const empty = { ...diffData, totalChanges: 0, nodesAdded: [], nodesRemoved: [], nodesModified: [], edgesAdded: [], edgesRemoved: [], edgesModified: [], configChanged: {} }
    mockFetch({ compare: empty }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await selectTwo()
    fireEvent.click(await screen.findByText('对比选中的版本'))
    expect(await screen.findByText('版本对比结果 (0 处变更)')).toBeTruthy()
    expect(screen.getAllByText('无变更')).toHaveLength(3)
  })
  it('再次点击已选版本取消选中并清除已显示 diff', async () => {
    mockFetch({ compare: diffData }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await selectTwo()
    fireEvent.click(await screen.findByText('对比选中的版本'))
    expect(await screen.findByText('版本对比结果 (7 处变更)')).toBeTruthy()
    fireEvent.click(checkboxAt(0))
    await waitFor(() => expect(screen.queryByText('版本对比结果 (7 处变更)')).toBeNull())
    expect(screen.queryByText('对比选中的版本')).toBeNull()
  })
  it('对比请求失败显示错误态', async () => {
    mockFetch({ compareFail: true }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await selectTwo()
    fireEvent.click(await screen.findByText('对比选中的版本'))
    expect(await screen.findByText('Failed to compare versions')).toBeTruthy()
  })
})

describe('WorkflowVersionHistory 回滚', () => {
  it('最新版本回滚按钮禁用且 title 正确', async () => {
    mockFetch(); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v3')
    const btns = btnByText('回滚')
    expect((btns[0] as HTMLButtonElement).disabled).toBe(true)
    expect(btns[0].getAttribute('title')).toBe('已是最新版本')
    expect((btns[1] as HTMLButtonElement).disabled).toBe(false)
    expect(btns[1].getAttribute('title')).toBe('回滚到此版本')
  })
  it('确认回滚：POST payload {userId}、onRollback 收到完整版本对象、列表重拉', async () => {
    const { calls } = mockFetch(); const onRollback = vi.fn()
    render(<WorkflowVersionHistory workflowId="wf1" onRollback={onRollback} />)
    await screen.findByText('v3')
    fireEvent.click(btnByText('回滚')[1])
    expect(await screen.findByText('确认')).toBeTruthy()
    fireEvent.click(screen.getByText('确认'))
    await waitFor(() => expect(onRollback).toHaveBeenCalledTimes(1))
    expect(onRollback.mock.calls[0][0].id).toBe('v2')
    expect(onRollback.mock.calls[0][0].versionNumber).toBe(2)
    const rb = calls.find(c => c.url.includes('/rollback'))
    expect(rb.url).toBe('/api/workflow/wf1/versions/v2/rollback')
    expect(rb.init.method).toBe('POST')
    expect(JSON.parse(rb.init.body)).toEqual({ userId: 'current-user' })
    expect(calls.filter(c => c.url.endsWith('/versions')).length).toBeGreaterThanOrEqual(2)
  })
  it('取消回滚确认不发请求且恢复回滚按钮', async () => {
    const { calls } = mockFetch(); const onRollback = vi.fn()
    render(<WorkflowVersionHistory workflowId="wf1" onRollback={onRollback} />)
    await screen.findByText('v3')
    fireEvent.click(btnByText('回滚')[1])
    const confirmBtn = await screen.findByText('确认')
    // 取消按钮是确认按钮旁的图标按钮
    const cancel = confirmBtn.closest('div')!.querySelectorAll('button')[1]
    fireEvent.click(cancel)
    await waitFor(() => expect(screen.queryByText('确认')).toBeNull())
    expect(onRollback).not.toHaveBeenCalled()
    expect(calls.some(c => c.url.includes('/rollback'))).toBe(false)
  })
  it('回滚失败显示错误态且不回调', async () => {
    mockFetch({ rollbackFail: true }); const onRollback = vi.fn()
    render(<WorkflowVersionHistory workflowId="wf1" onRollback={onRollback} />)
    await screen.findByText('v3')
    fireEvent.click(btnByText('回滚')[1])
    fireEvent.click(await screen.findByText('确认'))
    expect(await screen.findByText('Failed to rollback')).toBeTruthy()
    expect(onRollback).not.toHaveBeenCalled()
  })
  it('无 onRollback 时回滚仍成功不抛错', async () => {
    mockFetch(); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v3')
    fireEvent.click(btnByText('回滚')[1])
    fireEvent.click(await screen.findByText('确认'))
    await waitFor(() => expect(screen.queryByText('确认')).toBeNull())
  })
})
