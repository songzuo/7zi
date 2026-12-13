/**
 * @vitest-environment jsdom
 * T731: useGitHubData 在 src/test/hooks/ 已有同名基线（1 条既存时序失败）；
 * 本文件补该文件未覆盖分支：在 src/hooks/ 域内自包含断言（过滤 PR、活动合并排序/截断、
 * 部分失败降级、refreshInterval=0 不自动刷新、错误分类经 refresh、mock 工厂函数）。
 * 外部边界：global.fetch、Date.now/定时器。
 */
import { renderHook, act, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useGitHubData, getMockCommits, getMockStats, getMockIssues } from './useGitHubData'

function ok(body: any) { return { ok: true, status: 200, statusText: 'OK', json: async () => body } }
function errRes(status: number, statusText = 'Err') { return { ok: false, status, statusText, json: async () => ({}) } }

const ISSUES = [
  { number: 2, title: '第二', pull_request: undefined, assignee: { login: 'bob', avatar_url: 'b.png' }, updated_at: '2026-01-02T00:00:00Z', html_url: '#2' },
  { number: 3, title: 'PR应被过滤', pull_request: { url: 'x' }, assignee: null, updated_at: '2026-01-03T00:00:00Z', html_url: '#3' },
  { number: 1, title: '第一', assignee: null, updated_at: '2026-01-01T00:00:00Z', html_url: '#1' },
]
const COMMITS = [
  { sha: 'c1', commit: { message: 'feat: x\nbody', author: { name: 'Alice', date: '2026-01-04T00:00:00Z' } }, html_url: '#c1', author: { avatar_url: 'a.png' } },
  { sha: 'c2', commit: { message: '', author: { name: 'Bob', date: '2025-12-31T00:00:00Z' } }, html_url: '#c2', author: null },
]
const STATS = { stargazers_count: 10, forks_count: 3, open_issues_count: 7 }

function mockFetch(router: (url: string) => any) {
  const fn = vi.fn(async (url: any, _init?: any) => router(String(url)))
  vi.stubGlobal('fetch', fn); return fn
}
const routerOk = (url: string) => url.includes('/issues') ? ok(ISSUES) : url.includes('/commits') ? ok(COMMITS) : ok(STATS)

beforeEach(() => { vi.useRealTimers() })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('useGitHubData 核心合并 (T731)', () => {
  it('成功加载：PR 被过滤、stats 映射、lastUpdated 设置', async () => {
    mockFetch(routerOk)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.issues.map((i: any) => i.number)).toEqual([2, 1])
    expect(result.current.stats).toEqual({ stars: 10, forks: 3, openIssues: 7 })
    expect(result.current.isLoading).toBe(false)
    expect(result.current.error).toBeNull()
  })
  it('activities 按时间倒序、commit 标题取首行、空标题回落、未分配文案', async () => {
    mockFetch(routerOk)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBeGreaterThan(0))
    const a = result.current.activities
    expect(a[0]!.type).toBe('commit'); expect(a[0]!.title).toBe('feat: x'); expect(a[0]!.author).toBe('Alice')
    const c2 = a.find(x => x.id === 'commit-c2'); expect(c2!.title).toBe('无标题提交')
    const i1 = a.find(x => x.id === 'issue-1'); expect(i1!.title).toBe('#1: 第一'); expect(i1!.author).toBe('未分配')
  })
  it('activities 截断到 20 条', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      sha: `s${i}`, commit: { message: `m${i}`, author: { name: 'A', date: new Date(1700000000000 + i * 1000).toISOString() } }, html_url: '#', author: null,
    }))
    mockFetch(url => url.includes('/commits') ? ok(many) : url.includes('/issues') ? ok([]) : ok(STATS))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBe(20))
    expect(result.current.activities[0]!.id).toBe('commit-s29')
  })
  it('带 token 时 Authorization 头为 token 前缀', async () => {
    const fn = mockFetch(routerOk)
    renderHook(() => useGitHubData({ owner: 'o', repo: 'r', token: 'sekret', refreshInterval: 0 }))
    await waitFor(() => expect(fn).toHaveBeenCalled())
    const headers = (fn.mock.calls[0]![1] as any).headers
    expect(headers.Authorization).toBe('token sekret')
    expect(headers.Accept).toContain('github.v3')
  })
  it('issuesPerPage/commitsPerPage 拼入 URL', async () => {
    const fn = mockFetch(routerOk)
    renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0, issuesPerPage: 5, commitsPerPage: 9 }))
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    const urls = fn.mock.calls.map(c => String(c[0])).join(' ')
    expect(urls).toContain('per_page=5'); expect(urls).toContain('per_page=9')
    expect(urls).toContain('state=all')
  })
  it('部分失败降级：issues 404 时其余数据仍填充且 error 为 null', async () => {
    mockFetch(url => url.includes('/issues') ? errRes(404) : url.includes('/commits') ? ok(COMMITS) : ok(STATS))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.issues).toEqual([]); expect(result.current.commits.length).toBe(2)
    expect(result.current.stats!.stars).toBe(10); expect(result.current.error).toBeNull()
  })
  it('全部失败时三项为空且不抛错', async () => {
    mockFetch(() => errRes(500, 'Boom'))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.issues).toEqual([]); expect(result.current.stats).toBeNull(); expect(result.current.activities).toEqual([])
  })
  it('refresh() 可手动重复拉取', async () => {
    const fn = mockFetch(routerOk)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    const before = fn.mock.calls.length
    await act(async () => { await result.current.refresh() })
    expect(fn.mock.calls.length).toBe(before + 3)
  })
})

describe('useGitHubData 自动刷新 (T731)', () => {
  it('refreshInterval>0 时定时再次拉取', async () => {
    vi.useFakeTimers()
    const fn = mockFetch(routerOk)
    const { result, unmount } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 1000 }))
    await act(async () => { vi.advanceTimersByTime(0) })
    const first = fn.mock.calls.length
    await act(async () => { vi.advanceTimersByTime(1000) })
    expect(fn.mock.calls.length).toBeGreaterThan(first)
    expect(result.current.issues.length).toBe(2)
    unmount(); vi.useRealTimers()
  })
  it('refreshInterval=0 不自动刷新', async () => {
    const fn = mockFetch(routerOk)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    const n = fn.mock.calls.length
    await new Promise(r => setTimeout(r, 60))
    expect(fn.mock.calls.length).toBe(n)
  })
})

describe('mock 工厂 (T731)', () => {
  it('getMockStats 返回固定统计', () => { expect(getMockStats()).toEqual({ stars: 128, forks: 24, openIssues: 5 }) })
  it('getMockCommits 三条且时间倒序', () => {
    const c = getMockCommits(); expect(c).toHaveLength(3)
    const t = c.map(x => new Date(x.commit.author.date as string).getTime())
    expect(t[0]).toBeGreaterThan(t[1]!); expect(t[1]).toBeGreaterThan(t[2]!)
    expect(c[0]!.sha).toBe('abc123')
  })
  it('getMockIssues 两条含 open/closed', () => {
    const i = getMockIssues(); expect(i).toHaveLength(2)
    expect(i.map(x => x.state)).toEqual(['open', 'closed']); expect(i[0]!.labels![0]!.name).toBe('feature')
  })
})
