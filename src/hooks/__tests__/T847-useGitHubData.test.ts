/**
 * @vitest-environment jsdom
 * T847: useGitHubData 补测 (R155)。
 * 分工: src/test/hooks/useGitHubData.test.ts = 基础成功/失败/手动refresh/自动刷新冒烟(fake timers,顺序mock);
 *       src/hooks/useGitHubData.coverage2.test.ts (T731) = PR过滤/活动排序截断/token头/分页URL/部分失败/手动重复拉取/mock工厂概览;
 *       本文件 = 默认参数(50/30/5min)、无token头缺席、rerender 选项变化重取、活动逐字段精确映射、
 *                单端点独立失败矩阵、空数据活动、interval 启停/清理、mock 工厂逐字段与确定性。
 * 桩点: 仅 global.fetch (URL 路由)。正向等待一律 waitFor/act 轮询, 无真实 sleep。
 * 已知源码现状锁定: refresh 内每端点 .catch 吞错 → error 恒为 null(除非 catch 本身抛), lastUpdated 仍设置;
 *                    fetchStats 非404/403 也走 statusText 分支但同样被吞; issues 过滤 pull_request 真值。
 */
import { renderHook, act, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useGitHubData, getMockCommits, getMockStats, getMockIssues } from '../useGitHubData'

function ok(body: any) { return { ok: true, status: 200, statusText: 'OK', json: async () => body } }
function errRes(status: number, statusText = 'Err') { return { ok: false, status, statusText, json: async () => ({}) } }

const ISSUE_A: any = { number: 7, title: '登录失败', state: 'open', assignee: { login: 'carol', avatar_url: 'c.png' }, updated_at: '2026-02-02T00:00:00Z', html_url: 'https://gh/i/7', labels: [] }
const ISSUE_B: any = { number: 8, title: '新 issue', state: 'open', assignee: null, updated_at: '2026-02-03T00:00:00Z', html_url: 'https://gh/i/8', labels: [] }
const COMMIT_A: any = { sha: 'deadbeef', commit: { message: 'fix: 空指针\n\n正文行', author: { name: 'Dave', date: '2026-02-01T00:00:00Z' } }, html_url: 'https://gh/c/deadbeef', author: { avatar_url: 'd.png', login: 'dave' } }
const COMMIT_B: any = { sha: 'cafe01', commit: { message: 'docs: 更新 README', author: { name: 'Erin', date: '2026-02-04T00:00:00Z' } }, html_url: 'https://gh/c/cafe01', author: null }
const STATS = { stargazers_count: 42, forks_count: 9, open_issues_count: 3 }
const defaultRouter = (url: string) =>
  url.includes('/issues') ? ok([ISSUE_A, ISSUE_B]) : url.includes('/commits') ? ok([COMMIT_A, COMMIT_B]) : ok(STATS)

function mockFetch(router: (url: string, init?: any) => any) {
  const fn = vi.fn(async (url: any, init?: any) => router(String(url), init))
  vi.stubGlobal('fetch', fn); return fn
}
const urls = (fn: any) => (fn.mock.calls as Array<[string, ...unknown[]]>).map((c) => String(c[0]))

beforeEach(() => { vi.useRealTimers() })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('T847 默认参数与请求形状', () => {
  it('默认 issuesPerPage=50 commitsPerPage=30 且 URL 含 state=all 与 owner/repo', async () => {
    const fn = mockFetch(defaultRouter)
    renderHook(() => useGitHubData({ owner: 'acme', repo: 'widget', refreshInterval: 0 }))
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    const u = urls(fn)
    expect(u.some(x => x === 'https://api.github.com/repos/acme/widget/issues?state=all&per_page=50')).toBe(true)
    expect(u.some(x => x === 'https://api.github.com/repos/acme/widget/commits?per_page=30')).toBe(true)
    expect(u).toContain('https://api.github.com/repos/acme/widget')
  })
  it('无 token 时三请求均无 Authorization 头', async () => {
    const fn = mockFetch(defaultRouter)
    renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    for (const c of fn.mock.calls.slice(0, 3)) {
      expect((c[1] as any).headers.Authorization).toBeUndefined()
      expect((c[1] as any).headers.Accept).toBe('application/vnd.github.v3+json')
      expect((c[1] as any).headers['Content-Type']).toBe('application/json')
    }
  })
  it('token=null 与 token=undefined 均不加 Authorization 头', async () => {
    const fn = mockFetch(defaultRouter)
    const { rerender } = renderHook((p: any) => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0, token: p.token }), { initialProps: { token: null as string | null | undefined } })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    expect((fn.mock.calls[0][1] as any).headers.Authorization).toBeUndefined()
    rerender({ token: undefined })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(6))
    expect((fn.mock.calls[3][1] as any).headers.Authorization).toBeUndefined()
  })
  it('空字符串 token 属 falsy 也不加头 (锁定现状 getHeaders if(token))', async () => {
    const fn = mockFetch(defaultRouter)
    renderHook(() => useGitHubData({ owner: 'o', repo: 'r', token: '', refreshInterval: 0 }))
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    expect((fn.mock.calls[0][1] as any).headers.Authorization).toBeUndefined()
  })
  it('自定义分页 1 与 100 原样拼入 URL', async () => {
    const fn = mockFetch(defaultRouter)
    renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0, issuesPerPage: 1, commitsPerPage: 100 }))
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    const u = urls(fn).join(' ')
    expect(u).toContain('per_page=1'); expect(u).toContain('per_page=100')
  })
})

describe('T847 活动合并逐字段', () => {
  it('commit 活动字段精确: id 前缀/sha、首行标题、作者名、avatar、timestamp、url', async () => {
    mockFetch(defaultRouter)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBe(4))
    const a = result.current.activities.find(x => x.id === 'commit-deadbeef')!
    expect(a).toEqual({ id: 'commit-deadbeef', type: 'commit', title: 'fix: 空指针', author: 'Dave', avatar: 'd.png', timestamp: '2026-02-01T00:00:00Z', url: 'https://gh/c/deadbeef' })
  })
  it('commit author 为 null 时 avatar 为 undefined (可选链)', async () => {
    mockFetch(defaultRouter)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBe(4))
    const a = result.current.activities.find(x => x.id === 'commit-cafe01')!
    expect(a.avatar).toBeUndefined(); expect(a.author).toBe('Erin')
  })
  it('issue 活动字段精确: #number 标题、有 assignee 取 login/avatar', async () => {
    mockFetch(defaultRouter)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBe(4))
    const a = result.current.activities.find(x => x.id === 'issue-7')!
    expect(a).toEqual({ id: 'issue-7', type: 'issue', title: '#7: 登录失败', author: 'carol', avatar: 'c.png', timestamp: '2026-02-02T00:00:00Z', url: 'https://gh/i/7' })
  })
  it('issue assignee=null 时 author=未分配 avatar=undefined', async () => {
    mockFetch(defaultRouter)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBe(4))
    const a = result.current.activities.find(x => x.id === 'issue-8')!
    expect(a.author).toBe('未分配'); expect(a.avatar).toBeUndefined(); expect(a.title).toBe('#8: 新 issue')
  })
  it('整体按 timestamp 倒序排列 ids 顺序', async () => {
    mockFetch(defaultRouter)
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBe(4))
    expect(result.current.activities.map(a => a.id)).toEqual(['commit-cafe01', 'issue-8', 'issue-7', 'commit-deadbeef'])
  })
  it('空 issues+空 commits → activities 空数组但 stats/lastUpdated 正常', async () => {
    mockFetch(url => url.includes('/issues') ? ok([]) : url.includes('/commits') ? ok([]) : ok(STATS))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.activities).toEqual([]); expect(result.current.stats).toEqual({ stars: 42, forks: 9, openIssues: 3 })
  })
  it('commit message 纯换行首行空 → 回落无标题提交', async () => {
    const c = { sha: 'nl1', commit: { message: '\nsecond', author: { name: 'X', date: '2026-03-01T00:00:00Z' } }, html_url: '#', author: null }
    mockFetch(url => url.includes('/commits') ? ok([c]) : url.includes('/issues') ? ok([]) : ok(STATS))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.activities.length).toBe(1))
    expect(result.current.activities[0]!.title).toBe('无标题提交')
  })
})

describe('T847 单端点失败矩阵 (error 恒 null 锁定)', () => {
  it('仅 commits 500 → commits 空、issues/stats 正常、error null', async () => {
    mockFetch(url => url.includes('/commits') ? errRes(500, 'ISE') : defaultRouter(url))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.commits).toEqual([]); expect(result.current.issues).toHaveLength(2)
    expect(result.current.stats?.stars).toBe(42); expect(result.current.error).toBeNull()
    expect(result.current.activities.map(a => a.type)).toEqual(['issue', 'issue'])
  })
  it('仅 stats 403 → stats null、其余正常 (stats 无 403 专用分支, 同样吞错)', async () => {
    mockFetch(url => !url.includes('/issues') && !url.includes('/commits') ? errRes(403, 'Forbidden') : defaultRouter(url))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.stats).toBeNull(); expect(result.current.issues).toHaveLength(2); expect(result.current.error).toBeNull()
  })
  it('仅 issues 网络 reject → issues 空、activities 仅 commits、error null', async () => {
    mockFetch(url => { if (url.includes('/issues')) throw new Error('ECONNRESET'); return defaultRouter(url) })
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.issues).toEqual([]); expect(result.current.commits).toHaveLength(2); expect(result.current.error).toBeNull()
  })
  it('三端点全 reject → 全空但 lastUpdated 仍设置、isLoading false、error null (锁定吞错现状)', async () => {
    mockFetch(() => { throw new Error('offline') })
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.issues).toEqual([]); expect(result.current.commits).toEqual([])
    expect(result.current.stats).toBeNull(); expect(result.current.activities).toEqual([])
    expect(result.current.isLoading).toBe(false); expect(result.current.error).toBeNull()
  })
  it('issues 403 与 404 均被吞为错误 null 的空数组 (两分支均不可见, 锁定)', async () => {
    for (const st of [403, 404]) {
      vi.stubGlobal('fetch', vi.fn(async () => errRes(st, 'X')))
      const { result, unmount } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
      await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
      expect(result.current.issues).toEqual([]); expect(result.current.error).toBeNull()
      unmount()
    }
  })
  it('stats 字段缺失时映射为 undefined (stargazers_count 等原样透传)', async () => {
    mockFetch(url => url.includes('/issues') ? ok([]) : url.includes('/commits') ? ok([]) : ok({}))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.stats).toEqual({ stars: undefined, forks: undefined, openIssues: undefined })
  })
})

describe('T847 options 变化与重取', () => {
  it('rerender 改 owner → 以新 owner URL 重新拉取', async () => {
    const fn = mockFetch(defaultRouter)
    const { rerender } = renderHook((p: any) => useGitHubData({ owner: p.owner, repo: 'r', refreshInterval: 0 }), { initialProps: { owner: 'old' } })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    const n = fn.mock.calls.length
    rerender({ owner: 'newowner' })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThan(n))
    expect(urls(fn).slice(n).some(u => u.includes('/repos/newowner/r/'))).toBe(true)
  })
  it('rerender 改 repo → 新 repo URL', async () => {
    const fn = mockFetch(defaultRouter)
    const { rerender } = renderHook((p: any) => useGitHubData({ owner: 'o', repo: p.repo, refreshInterval: 0 }), { initialProps: { repo: 'r1' } })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    const n = fn.mock.calls.length
    rerender({ repo: 'r2' })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThan(n))
    expect(urls(fn).slice(n).some(u => u.includes('/repos/o/r2/'))).toBe(true)
  })
  it('rerender 改 token → 后续请求带新 Authorization 头', async () => {
    const fn = mockFetch(defaultRouter)
    const { rerender } = renderHook((p: any) => useGitHubData({ owner: 'o', repo: 'r', token: p.token, refreshInterval: 0 }), { initialProps: { token: 'aaa' } })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    const n = fn.mock.calls.length
    rerender({ token: 'bbb' })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThan(n + 2))
    expect((fn.mock.calls[n][1] as any).headers.Authorization).toBe('token bbb')
  })
  it('rerender 改分页参数 → URL per_page 更新', async () => {
    const fn = mockFetch(defaultRouter)
    const { rerender } = renderHook((p: any) => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0, issuesPerPage: p.n, commitsPerPage: p.n }), { initialProps: { n: 3 } })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(3))
    const n = fn.mock.calls.length
    rerender({ n: 77 })
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThan(n + 2))
    expect(urls(fn).slice(n).join(' ')).toContain('per_page=77')
  })
  it('refresh 后数据被第二轮响应覆盖 (可编程返回)', async () => {
    let round = 0
    mockFetch(url => {
      if (url.includes('/issues')) return ok(round === 0 ? [ISSUE_A] : [ISSUE_B])
      if (url.includes('/commits')) return ok([])
      return ok(round === 0 ? { stargazers_count: 1, forks_count: 1, open_issues_count: 1 } : { stargazers_count: 999, forks_count: 2, open_issues_count: 2 })
    })
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.issues.map((i: any) => i.number)).toEqual([7]))
    round = 1
    await act(async () => { await result.current.refresh() })
    expect(result.current.issues.map((i: any) => i.number)).toEqual([8])
    expect(result.current.stats?.stars).toBe(999)
  })
})

describe('T847 自动刷新生命周期', () => {
  it('interval 触发的第二轮使用当前 fetch 路由数据', async () => {
    vi.useFakeTimers()
    const fn = mockFetch(defaultRouter)
    const { result, unmount } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 2000 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(result.current.lastUpdated).not.toBeNull()
    const n = fn.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    expect(fn.mock.calls.length).toBeGreaterThan(n)
    unmount()
  })
  it('unmount 后 interval 清理: 推进时间不再拉取', async () => {
    vi.useFakeTimers()
    const fn = mockFetch(defaultRouter)
    const { result, unmount } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 1000 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(result.current.lastUpdated).not.toBeNull()
    unmount()
    const n = fn.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(fn.mock.calls.length).toBe(n)
  })
  it('refreshInterval=0 时即便推进假时间也不自动拉取 (fake timers)', async () => {
    vi.useFakeTimers()
    const fn = mockFetch(defaultRouter)
    const { result, unmount } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(result.current.lastUpdated).not.toBeNull()
    const n = fn.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(600000) })
    expect(fn.mock.calls.length).toBe(n)
    unmount()
  })
})

describe('T847 mock 工厂逐字段', () => {
  it('getMockStats 精确值且两次深相等、新引用', () => {
    const a = getMockStats(), b = getMockStats()
    expect(a).toEqual({ stars: 128, forks: 24, openIssues: 5 }); expect(b).toEqual(a); expect(b).not.toBe(a)
  })
  it('getMockCommits 逐条 sha/message/author/html_url/author 字段', () => {
    const c = getMockCommits()
    expect(c.map(x => x.sha)).toEqual(['abc123', 'def456', 'ghi789'])
    expect(c.map(x => x.commit.message)).toEqual(['feat: 添加 AI 聊天组件和团队状态展示', 'feat: 实现暗色/亮色模式切换', 'fix: 优化响应式布局和动画效果'])
    expect(c.map(x => x.commit.author.name)).toEqual(['Executor', '设计师', '架构师'])
    expect(c.map(x => x.html_url)).toEqual(['#', '#', '#'])
    expect(c.map(x => x.author?.login)).toEqual(['executor', 'designer', 'architect'])
    expect(c.every(x => x.author?.avatar_url === undefined)).toBe(true)
  })
  it('getMockCommits 时间间隔约 1h/2h 且单调递减 (容忍执行抖动)', () => {
    const before = Date.now()
    const c = getMockCommits()
    const t = c.map(x => new Date(x.commit.author.date as string).getTime())
    expect(Math.abs(t[1]! - (t[0]! - 3600000))).toBeLessThan(1000)
    expect(Math.abs(t[2]! - (t[0]! - 7200000))).toBeLessThan(1000)
    expect(t[0]).toBeLessThanOrEqual(before + 1000)
  })
  it('getMockCommits 两次调用非时间字段深相等', () => {
    const strip = (cs: any[]) => cs.map(c => ({ sha: c.sha, msg: c.commit.message, name: c.commit.author.name, login: c.author?.login }))
    expect(strip(getMockCommits() as any)).toEqual(strip(getMockCommits() as any))
  })
  it('getMockIssues 逐条字段: number/title/state/labels/assignee/url', () => {
    const i = getMockIssues()
    expect(i).toHaveLength(2)
    expect(i[0]).toMatchObject({ number: 1, title: '实现用户认证系统', state: 'open', html_url: '#', assignee: { login: 'executor', avatar_url: '' } })
    expect(i[0]!.labels).toEqual([{ name: 'feature', color: '3B82F6' }])
    expect(i[1]).toMatchObject({ number: 2, title: '优化首页加载性能', state: 'closed', html_url: '#', assignee: { login: 'architect', avatar_url: '' } })
    expect(i[1]!.labels).toEqual([{ name: 'performance', color: '10B981' }])
  })
  it('getMockIssues 时间: #1 created≈updated≈now, #2 created=now-24h updated=now-1h', () => {
    const i = getMockIssues()
    const c1 = new Date(i[0]!.created_at as string).getTime(), u1 = new Date(i[0]!.updated_at as string).getTime()
    expect(Math.abs(c1 - u1)).toBeLessThan(1000); expect(Math.abs(c1 - Date.now())).toBeLessThan(5000)
    expect(Math.abs(new Date(i[1]!.created_at as string).getTime() - (c1 - 86400000))).toBeLessThan(2000)
    expect(Math.abs(new Date(i[1]!.updated_at as string).getTime() - (c1 - 3600000))).toBeLessThan(2000)
  })
  it('getMockIssues 两次调用返回独立数组与独立元素引用', () => {
    const a = getMockIssues(), b = getMockIssues()
    expect(a).not.toBe(b); expect(a[0]).not.toBe(b[0]); expect(a[0]!.labels).not.toBe(b[0]!.labels)
  })
  it('pull_request 为 falsy (null/undefined/0) 的 issue 保留, 真值过滤', async () => {
    const list = [
      { ...ISSUE_A, number: 11, pull_request: null },
      { ...ISSUE_A, number: 12, pull_request: 0 },
      { ...ISSUE_A, number: 13, pull_request: { url: 'pr' } },
      { ...ISSUE_A, number: 14 },
    ]
    mockFetch(url => url.includes('/issues') ? ok(list) : url.includes('/commits') ? ok([]) : ok(STATS))
    const { result } = renderHook(() => useGitHubData({ owner: 'o', repo: 'r', refreshInterval: 0 }))
    await waitFor(() => expect(result.current.lastUpdated).not.toBeNull())
    expect(result.current.issues.map((i: any) => i.number)).toEqual([11, 12, 14])
  })
})
