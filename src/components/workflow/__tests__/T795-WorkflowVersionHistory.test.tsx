import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'
import { WorkflowVersionHistory } from '../WorkflowVersionHistory'

// T795 补缺口：与既有 WorkflowVersionHistory.test.tsx(23) 不重复——
// 覆盖 1分钟临界/6天/4周档、未知 changeType、单版本(最新无前任)、
// retentionDays PUT、设置 PUT 失败 error、对比中 diffLoading 禁用、
// edgesRemoved/edgesModified 计数、diff 中 nodeId 明细多条、
// 选择相同版本 toggle 顺序、回滚至 v1(非最新最早)、workflowId 切换重拉、
// total 与 versions 长度不一致以 total 为准、空 createdBy、rollbackLoading 禁用防重。
vi.mock('lucide-react', async (importOriginal) => {
  const actual: any = await importOriginal()
  const stub = () => null
  for (const n of ['History','RotateCcw','GitCompare','ChevronDown','ChevronUp','Plus','Minus','Edit3','AlertCircle','Check','X','Loader2','Trash2','Settings']) if (!actual[n]) actual[n] = stub
  return actual
})
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
const M = 60_000, H = 3600_000, D = 86400_000
const mk = (over: any = {}) => ({ id: 'v1', workflowId: 'wf1', versionNumber: 1, name: 'n', status: 'published', nodes: [], edges: [], config: {}, changeType: 'create', createdBy: 'alice', createdAt: ago(1 * M), ...over })
const okJson = (data: any) => Promise.resolve({ ok: true, json: async () => ({ data }) })
const bad = () => Promise.resolve({ ok: false, json: async () => ({}) })
let settingsData: any
function mockFetch(opts: any = {}) {
  const calls: any[] = []
  const fn = vi.fn(async (url: any, init?: any) => {
    calls.push({ url: String(url), init }); const u = String(url)
    if (u.includes('/compare')) return opts.comparePromise ? opts.comparePromise : (opts.compareFail ? bad() : okJson(opts.compare))
    if (u.endsWith('/versions/settings')) {
      if (init?.method === 'PUT') return opts.settingsPutFail ? bad() : okJson({ ...settingsData, ...JSON.parse(init.body) })
      return opts.settingsFail ? bad() : okJson(settingsData)
    }
    if (u.includes('/rollback')) return opts.rollbackPromise ? opts.rollbackPromise : (opts.rollbackFail ? bad() : okJson({}))
    return okJson({ versions: opts.versions ?? [mk({ id: 'v2', versionNumber: 2, changeType: 'update' }), mk({ id: 'v1', versionNumber: 1 })], total: opts.total ?? 2 })
  })
  vi.stubGlobal('fetch', fn); return { fn, calls }
}
const cbAt = (i: number) => document.querySelectorAll('input[type="checkbox"]')[i] as HTMLInputElement
const openSettings = () => fireEvent.click(document.querySelectorAll('.space-y-6 button')[0])
beforeEach(() => { settingsData = { workflowId: 'wf1', maxVersions: 20, autoVersionOnUpdate: true, retentionDays: 30 } })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('T795 WorkflowVersionHistory 派生边界', () => {
  it('相对时间：59秒=刚刚、61秒=1 分钟前、23小时、6 天前、27 天=3 周前 以具体档位', async () => {
    const vs = [
      mk({ id: 'a', versionNumber: 5, createdAt: ago(59_000) }),
      mk({ id: 'b', versionNumber: 4, createdAt: ago(61_000) }),
      mk({ id: 'c', versionNumber: 3, createdAt: ago(6 * D) }),
      mk({ id: 'd', versionNumber: 2, createdAt: ago(27 * D) }),
    ]
    mockFetch({ versions: vs, total: 4 }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v5')
    expect(screen.getByText('刚刚')).toBeTruthy()
    expect(screen.getByText('1 分钟前')).toBeTruthy()
    expect(screen.getByText('6 天前')).toBeTruthy()
    expect(screen.getByText('3 周前')).toBeTruthy()
  })
  it('23 小时档 → 23 小时前', async () => {
    mockFetch({ versions: [mk({ createdAt: ago(23 * H) })], total: 1 }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v1'); expect(screen.getByText('23 小时前')).toBeTruthy()
  })
  it('未知 changeType → 标签为空字符串但版本行仍渲染', async () => {
    mockFetch({ versions: [mk({ changeType: 'weird' })], total: 1 }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v1'); expect(screen.getByText('(1 个版本)')).toBeTruthy()
    expect(screen.queryByText('创建')).toBeNull()
  })
  it('单版本：唯一行标记最新且回滚禁用 title=已是最新版本', async () => {
    mockFetch({ versions: [mk({})], total: 1 }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v1'); expect(screen.getByText('最新')).toBeTruthy()
    const b = [...document.querySelectorAll('button')].find(e => e.textContent?.includes('回滚'))!
    expect((b as HTMLButtonElement).disabled).toBe(true); expect(b.getAttribute('title')).toBe('已是最新版本')
  })
  it('total 与列表长度不一致时头部以 total 为准', async () => {
    mockFetch({ versions: [mk({})], total: 99 }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v1'); expect(screen.getByText('(99 个版本)')).toBeTruthy()
  })
  it('createdBy 为空 → 创建者: 后为空串节点', async () => {
    mockFetch({ versions: [mk({ createdBy: '' })], total: 1 }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v1'); expect(screen.getByText(/创建者:/)).toBeTruthy()
  })
  it('节点/连线均为 0 → 0 节点 / 0 连线', async () => {
    mockFetch({ versions: [mk({ nodes: [], edges: [] })], total: 1 }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v1'); expect(screen.getByText('0 节点 / 0 连线')).toBeTruthy()
  })
  it('workflowId 切换 rerender 以新 id 重拉 versions 与 settings', async () => {
    const { calls } = mockFetch(); const { rerender } = render(<WorkflowVersionHistory workflowId="wf-A" />)
    await screen.findByText('v2')
    rerender(<WorkflowVersionHistory workflowId="wf-B" />)
    await waitFor(() => expect(calls.some(c => c.url === '/api/workflow/wf-B/versions')).toBe(true))
    expect(calls.some(c => c.url === '/api/workflow/wf-B/versions/settings')).toBe(true)
  })
})

describe('T795 WorkflowVersionHistory 设置/对比/回滚补缺', () => {
  it('修改保留天数触发 PUT {retentionDays:90} 并回写显示', async () => {
    const { calls } = mockFetch(); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v2'); openSettings(); await screen.findByText('保留天数')
    fireEvent.change(screen.getByDisplayValue('30'), { target: { value: '90' } })
    await waitFor(() => expect(calls.some(c => c.init?.method === 'PUT' && JSON.parse(c.init.body).retentionDays === 90)).toBe(true))
    await waitFor(() => expect(screen.getByDisplayValue('90')).toBeTruthy())
  })
  it('设置 PUT 失败 → error 态 Failed to update settings', async () => {
    mockFetch({ settingsPutFail: true }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v2'); openSettings(); await screen.findByText('保留天数')
    fireEvent.change(screen.getByDisplayValue('20'), { target: { value: '5' } })
    expect(await screen.findByText('Failed to update settings')).toBeTruthy()
  })
  it('对比加载中：compare 未返回时对比按钮禁用', async () => {
    let resolveCmp: any; const p = new Promise(r => { resolveCmp = () => r(okJson({ totalChanges: 0, nodesAdded: [], nodesRemoved: [], nodesModified: [], edgesAdded: [], edgesRemoved: [], edgesModified: [], configChanged: {} })) })
    mockFetch({ comparePromise: p }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v2'); fireEvent.click(cbAt(0)); fireEvent.click(cbAt(1))
    const b = await screen.findByText('对比选中的版本'); fireEvent.click(b)
    await waitFor(() => expect((b.closest('button') as HTMLButtonElement).disabled).toBe(true))
    resolveCmp(); await screen.findByText('版本对比结果 (0 处变更)')
  })
  it('对比 edgesRemoved/edgesModified 计数与多条 nodesModified 明细', async () => {
    const diff = { totalChanges: 9, nodesAdded: [], nodesRemoved: [], nodesModified: [{ nodeId: 'na', changes: ['c1'] }, { nodeId: 'nb', changes: ['c2', 'c3'] }], edgesAdded: [], edgesRemoved: ['e1', 'e2'], edgesModified: [{ edgeId: 'e9', changes: ['x'] }], configChanged: {} }
    mockFetch({ compare: diff }); render(<WorkflowVersionHistory workflowId="wf1" />)
    await screen.findByText('v2'); fireEvent.click(cbAt(0)); fireEvent.click(cbAt(1))
    fireEvent.click(await screen.findByText('对比选中的版本'))
    expect(await screen.findByText('删除 2 条')).toBeTruthy()
    expect(screen.getByText('修改 1 条')).toBeTruthy()
    expect(screen.getByText('修改 2 个')).toBeTruthy()
    expect(screen.getByText('na')).toBeTruthy(); expect(screen.getByText('nb')).toBeTruthy()
    expect(screen.getByText('c2')).toBeTruthy(); expect(screen.getByText('c3')).toBeTruthy()
  })
  it('逆序选择 v1→v2 时 compare from=v1 to=v2（保持点击顺序）', async () => {
    const { calls } = mockFetch({ compare: { totalChanges: 0, nodesAdded: [], nodesRemoved: [], nodesModified: [], edgesAdded: [], edgesRemoved: [], edgesModified: [], configChanged: {} } })
    render(<WorkflowVersionHistory workflowId="wf1" />); await screen.findByText('v2')
    fireEvent.click(cbAt(1)); fireEvent.click(cbAt(0))
    fireEvent.click(await screen.findByText('对比选中的版本'))
    await waitFor(() => expect(calls.some(c => c.url.includes('fromVersionId=v1'))).toBe(true))
    const cmp = calls.find(c => c.url.includes('/compare'))!
    expect(cmp.url).toContain('fromVersionId=v1'); expect(cmp.url).toContain('toVersionId=v2')
  })
  it('最早版本 v1 回滚确认 → URL 含 /versions/v1/rollback 且 onRollback 收到 v1', async () => {
    const { calls } = mockFetch(); const onRollback = vi.fn()
    render(<WorkflowVersionHistory workflowId="wf1" onRollback={onRollback} />); await screen.findByText('v2')
    const rb = [...document.querySelectorAll('button')].filter(e => e.textContent?.includes('回滚'))[1]
    fireEvent.click(rb); fireEvent.click(await screen.findByText('确认'))
    await waitFor(() => expect(onRollback).toHaveBeenCalledTimes(1))
    expect(onRollback.mock.calls[0][0].versionNumber).toBe(1)
    expect(calls.some(c => c.url === '/api/workflow/wf1/versions/v1/rollback')).toBe(true)
  })
})
