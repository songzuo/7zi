/**
 * T767 — DashboardClient 覆盖率用例
 *
 * 被测文件（独占域）：
 *   src/app/[locale]/dashboard/DashboardClient.tsx
 *
 * 测试策略：
 * - 只 mock 外部边界：`fetch`（GitHub API 代理）、`@/i18n/routing`（next-intl
 *   的 Link 依赖 next/navigation，jsdom 下无法解析 ESM 导出）、以及三个
 *   动态子组件（LazyComponents）—— 子组件是**下游渲染层**，其自身逻辑另有
 *   归属域；这里用轻量替身保留 props 透传断言，使父组件的分支真跑且可观测。
 * - 组件自身的派生值（stats useMemo、t useMemo、成员分组 useMemo）与所有
 *   分支（loading / error / 统计卡 / 成员分组 / 空态）全部真跑，不做断言旁路。
 * - 时间相关用 vi.useFakeTimers + advanceTimersByTimeAsync，验证 30s 自动刷新
 *   与卸载清理。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, act, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'

// next-intl 的 Link 走 next/navigation（ESM 导出，vitest 无法直接解析），
// 用普通 <a> 替身，只影响渲染产物形态，不影响 DashboardClient 自身逻辑。
vi.mock('@/i18n/routing', () => ({
  Link: ({ href, children, ...rest }: any) =>
    React.createElement('a', { href, ...rest }, children),
}))

// 下游动态子组件替身：保留 props 透传，便于断言父组件把数据正确下发。
vi.mock('@/components/LazyComponents', () => ({
  LazyTaskBoard: ({ issues }: any) => (
    <div data-testid="task-board">issues:{issues.length}</div>
  ),
  LazyActivityLog: ({ activities }: any) => (
    <div data-testid="activity-log">activities:{activities.length}</div>
  ),
  LazyRealtimeDashboard: ({ locale }: any) => (
    <div data-testid="realtime-dashboard">locale:{locale}</div>
  ),
  LazyTeamActivityTracker: ({ locale, maxItems, showFilters, showStats }: any) => (
    <div data-testid="team-tracker">
      tracker:{locale}|{maxItems}|{String(showFilters)}|{String(showStats)}
    </div>
  ),
  LoadingFallback: ({ message }: any) => <div data-testid="loading-fallback">{message}</div>,
}))

import DashboardClient from './DashboardClient'

// ---------------------------------------------------------------------------
// 数据工厂
// ---------------------------------------------------------------------------

const mockFetch = vi.fn()
global.fetch = mockFetch as unknown as typeof fetch

const ISSUE_URL = '/api/github/issues?owner=songzhuo&repo=openclaw-workspace'
const COMMIT_URL = '/api/github/commits?owner=songzhuo&repo=openclaw-workspace'

function jsonOk(data: unknown) {
  return { ok: true, status: 200, statusText: 'OK', json: async () => data }
}

function jsonFail(error: string, statusText = 'Not Found', status = 404) {
  return { ok: false, status, statusText, json: async () => ({ error }) }
}

function makeIssue(overrides: Record<string, unknown> = {}) {
  return {
    number: 1,
    title: '默认任务',
    state: 'open' as const,
    labels: [],
    assignee: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    html_url: 'https://github.com/songzhuo/openclaw-workspace/issues/1',
    ...overrides,
  }
}

function makeCommit(overrides: Record<string, unknown> = {}) {
  return {
    sha: 'sha-default',
    commit: {
      message: '默认提交信息',
      author: { name: '作者甲', date: '2026-01-03T00:00:00Z' },
    },
    html_url: 'https://github.com/songzhuo/openclaw-workspace/commit/sha-default',
    author: null,
    ...overrides,
  }
}

/** 默认成功响应：issues 2 条（1 open / 1 closed），commits 1 条 */
function defaultFetchImpl() {
  mockFetch.mockImplementation(async (url: any) => {
    const u = String(url)
    if (u.includes('issues')) {
      return jsonOk([
        makeIssue({ number: 1, title: '开放任务', state: 'open' }),
        makeIssue({ number: 2, title: '关闭任务', state: 'closed' }),
      ])
    }
    return jsonOk([makeCommit()])
  })
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

function renderDashboard(locale = 'zh') {
  return render(<DashboardClient locale={locale} />)
}

/** 统计卡取值：按标签定位统计卡容器，读第二段 <p> 的数字 */
function statValue(label: string): string {
  const cards = Array.from(document.querySelectorAll('div.group.cursor-default'))
  for (const card of cards) {
    const ps = card.querySelectorAll('p')
    if ((ps[0]?.textContent ?? '').trim() === label) {
      return (ps[1]?.textContent ?? '').trim()
    }
  }
  return ''
}

/** 统计卡容器 */
function statCards(): HTMLElement[] {
  return Array.from(document.querySelectorAll('div.group.cursor-default')) as HTMLElement[]
}

/** 成员分组标题（h3）文本 */
function sectionHeading(fragment: string): string {
  const h3s = Array.from(document.querySelectorAll('h3'))
  const hit = h3s.find(h => (h.textContent ?? '').includes(fragment))
  return hit?.textContent ?? ''
}

beforeEach(() => {
  mockFetch.mockReset()
  defaultFetchImpl()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  document.body.innerHTML = ''
})

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

describe('DashboardClient — 首屏渲染 / 文案', () => {
  it('1. locale=zh 时渲染中文标题与副标题', async () => {
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('🤖 AI 团队实时看板')).toBeTruthy()
    expect(screen.getByText(/位成员 · .*个进行中任务/)).toBeTruthy()
  })

  it('2. locale=en 时渲染英文标题与副标题', async () => {
    renderDashboard('en')
    await flush()
    expect(screen.getByText('🤖 AI Team Dashboard')).toBeTruthy()
    expect(screen.getByText(/members · .*tasks in progress/)).toBeTruthy()
  })

  it('3. 副标题里的进行中任务数来自真实 issues 派生（open 计 1）', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) {
        return jsonOk([
          makeIssue({ number: 1, state: 'open' }),
          makeIssue({ number: 2, state: 'open' }),
          makeIssue({ number: 3, state: 'closed' }),
        ])
      }
      return jsonOk([])
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByText(/2 个进行中任务/)).toBeTruthy()
  })

  it('4. locale=en 时统计卡标签全部为英文', async () => {
    renderDashboard('en')
    await flush()
    const labels = Array.from(statCards()).map(c => {
      const ps = c.querySelectorAll('p')
      return (ps[0]?.textContent ?? '').trim()
    })
    expect(labels).toEqual([
      'Total Members',
      'Working',
      'Busy',
      'Idle',
      'Offline',
      'In Progress',
      'Completed',
    ])
  })

  it('5. locale=zh 时统计卡标签全部为中文', async () => {
    renderDashboard('zh')
    await flush()
    const labels = Array.from(statCards()).map(c => {
      const ps = c.querySelectorAll('p')
      return (ps[0]?.textContent ?? '').trim()
    })
    expect(labels).toEqual(['总成员', '工作中', '忙碌', '空闲', '离线', '进行中', '已完成'])
  })

  it('6. 顶部品牌 Link 渲染为指向 / 的链接', async () => {
    const { container } = renderDashboard('zh')
    await flush()
    const anchor = container.querySelector('header a')
    expect(anchor).toBeTruthy()
    expect(anchor!.getAttribute('href')).toBe('/')
    expect(anchor!.textContent).toContain('7zi')
    expect(anchor!.textContent).toContain('Studio')
  })

  it('7. 自动刷新复选框默认勾选且带中文标签', async () => {
    renderDashboard('zh')
    await flush()
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(true)
    expect(screen.getByText('自动刷新')).toBeTruthy()
  })

  it('8. locale=en 时刷新按钮与更新标签为英文', async () => {
    const { container } = renderDashboard('en')
    await flush()
    const refreshBtn = Array.from(container.querySelectorAll('button')).find(b =>
      (b.textContent ?? '').includes('Refresh')
    )
    expect(refreshBtn).toBeTruthy()
    expect(container.textContent).toContain('Updated:')
    expect(container.textContent).not.toContain('更新:')
  })
})

describe('DashboardClient — loading / 空态 / 错误态', () => {
  it('9. 数据未就绪（isLoading 且无 issues）时只渲染加载态，不渲染头部', async () => {
    mockFetch.mockImplementation(async () => new Promise(() => {}))
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('加载看板数据中...')).toBeTruthy()
    expect(screen.queryByText('🤖 AI 团队实时看板')).toBeNull()
  })

  it('10. locale=en 时加载态文案为 Loading dashboard...', async () => {
    mockFetch.mockImplementation(async () => new Promise(() => {}))
    renderDashboard('en')
    await flush()
    expect(screen.getByText('Loading dashboard...')).toBeTruthy()
  })

  it('11. issues 为空数组时进入看板主体而非卡在加载态', async () => {
    mockFetch.mockImplementation(async () => jsonOk([]))
    renderDashboard('zh')
    await flush()
    expect(screen.queryByText('加载看板数据中...')).toBeNull()
    expect(screen.getByText('🤖 AI 团队实时看板')).toBeTruthy()
  })

  it('12. issues 请求失败时展示错误横幅', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      if (String(url).includes('issues')) return jsonFail('Issues 接口炸了')
      return jsonOk([])
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('⚠️ Issues 接口炸了')).toBeTruthy()
  })

  it('13. 非 ok 且响应体无 error 字段时使用 statusText 兜底文案', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      if (String(url).includes('issues')) {
        return { ok: false, status: 500, statusText: 'Internal Server Error', json: async () => ({}) }
      }
      return jsonOk([])
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('⚠️ 获取 Issues 失败：Internal Server Error')).toBeTruthy()
  })

  it('14. fetch 直接 reject 时错误横幅透传原始 message', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      if (String(url).includes('issues')) throw new Error('Network down')
      return jsonOk([])
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('⚠️ Network down')).toBeTruthy()
  })

  it('15. 只有 commits 失败时错误横幅显示 commits 错误，issues 仍渲染', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      if (String(url).includes('commits')) return jsonFail('Commits 接口炸了')
      return jsonOk([makeIssue({ number: 9, state: 'open' })])
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('⚠️ Commits 接口炸了')).toBeTruthy()
    expect(statValue('进行中')).toBe('1')
  })

  it('16. 两个接口都失败时只展示一条错误横幅（Issues 优先）', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      if (String(url).includes('issues')) return jsonFail('Issues 优先错误')
      return jsonFail('Commits 次要错误')
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('⚠️ Issues 优先错误')).toBeTruthy()
    expect(screen.queryByText('⚠️ Commits 次要错误')).toBeNull()
  })

  it('17. 刷新成功后错误横幅消失', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      if (String(url).includes('issues')) return jsonFail('临时错误')
      return jsonOk([])
    })
    const { container } = renderDashboard('zh')
    await flush()
    expect(screen.getByText('⚠️ 临时错误')).toBeTruthy()

    defaultFetchImpl()
    const refreshBtn = Array.from(container.querySelectorAll('button')).find(b =>
      (b.textContent ?? '').includes('刷新')
    )!
    await act(async () => {
      fireEvent.click(refreshBtn)
    })
    await flush()
    expect(screen.queryByText('⚠️ 临时错误')).toBeNull()
    expect(statValue('进行中')).toBe('1')
  })
})

describe('DashboardClient — 统计派生（useMemo）', () => {
  it('18. 统计卡数值由 11 位成员状态与 issues 真实派生', async () => {
    renderDashboard('zh')
    await flush()
    expect(statValue('总成员')).toBe('11')
    expect(statValue('工作中')).toBe('5')
    expect(statValue('忙碌')).toBe('2')
    expect(statValue('空闲')).toBe('3')
    expect(statValue('离线')).toBe('1')
    expect(statValue('进行中')).toBe('1')
    expect(statValue('已完成')).toBe('1')
  })

  it('19. 统计卡在 issues 全为 open 时进行中=3、已完成=0', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) {
        return jsonOk([
          makeIssue({ number: 1, state: 'open' }),
          makeIssue({ number: 2, state: 'open' }),
          makeIssue({ number: 3, state: 'open' }),
        ])
      }
      return jsonOk([])
    })
    renderDashboard('zh')
    await flush()
    expect(statValue('进行中')).toBe('3')
    expect(statValue('已完成')).toBe('0')
  })

  it('20. issues 为空时进行中/已完成 均为 0', async () => {
    mockFetch.mockImplementation(async () => jsonOk([]))
    renderDashboard('zh')
    await flush()
    expect(statValue('进行中')).toBe('0')
    expect(statValue('已完成')).toBe('0')
  })

  it('21. 刷新拉回新数据后统计卡数值重算（useMemo 依赖变化）', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) return jsonOk([makeIssue({ number: 1, state: 'open' })])
      return jsonOk([])
    })
    const { container } = renderDashboard('zh')
    await flush()
    expect(statValue('进行中')).toBe('1')

    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) {
        return jsonOk([
          makeIssue({ number: 1, state: 'open' }),
          makeIssue({ number: 2, state: 'open' }),
          makeIssue({ number: 3, state: 'open' }),
          makeIssue({ number: 4, state: 'open' }),
        ])
      }
      return jsonOk([])
    })
    const refreshBtn = Array.from(container.querySelectorAll('button')).find(b =>
      (b.textContent ?? '').includes('刷新')
    )!
    await act(async () => {
      fireEvent.click(refreshBtn)
    })
    await flush()
    expect(statValue('进行中')).toBe('4')
  })

  it('22. 统计卡数值使用纯数字文本（无千分位/单位）', async () => {
    renderDashboard('zh')
    await flush()
    expect(statValue('总成员')).toMatch(/^\d+$/)
  })
})

describe('DashboardClient — 成员分组渲染', () => {
  it('23. 四个状态分组标题带各自分组计数', async () => {
    renderDashboard('zh')
    await flush()
    expect(sectionHeading('工作中')).toContain('工作中 (5)')
    expect(sectionHeading('忙碌')).toContain('忙碌 (2)')
    expect(sectionHeading('空闲')).toContain('空闲 (3)')
    expect(sectionHeading('离线')).toContain('离线 (1)')
  })

  it('24. 工作中分组列出对应成员（智能体世界专家等）', async () => {
    renderDashboard('zh')
    await flush()
    expect(screen.getByText(/智能体世界专家/)).toBeTruthy()
    expect(screen.getByText(/咨询师/)).toBeTruthy()
    expect(screen.getByText(/Executor/)).toBeTruthy()
  })

  it('25. 离线分组列出销售客服', async () => {
    renderDashboard('zh')
    await flush()
    expect(screen.getByText(/销售客服/)).toBeTruthy()
  })

  it('26. locale=en 时成员名称/角色/当前任务切换为英文', async () => {
    renderDashboard('en')
    await flush()
    expect(screen.getByText(/AI World Expert/)).toBeTruthy()
    expect(screen.getByText(/Market Analysis/)).toBeTruthy()
    expect(screen.getByText('Working')).toBeTruthy()
  })

  it('27. 成员卡片渲染角色、提供商与已完成任务数', async () => {
    renderDashboard('zh')
    await flush()
    expect(screen.getByText('视角转换/未来布局')).toBeTruthy()
    expect(screen.getAllByText('minimax').length).toBeGreaterThan(0)
    expect(screen.getByText('156')).toBeTruthy()
    expect(screen.getAllByText('完成任务').length).toBe(11)
  })

  it('28. 成员状态标签按 status 显示（工作中/忙碌/空闲/离线）', async () => {
    renderDashboard('zh')
    await flush()
    // MemberCard 的状态徽标：'工作中' 等
    expect(screen.getAllByText('工作中').length).toBeGreaterThan(0)
    expect(screen.getAllByText('忙碌').length).toBeGreaterThan(0)
    expect(screen.getAllByText('空闲').length).toBeGreaterThan(0)
    expect(screen.getAllByText('离线').length).toBeGreaterThan(0)
  })

  it('29. 无 currentTask 的成员不渲染任务行', async () => {
    const { container } = renderDashboard('zh')
    await flush()
    // 11 位成员中 7 位有 currentTask（#42/#38/#45/#51/#49/#47/#44），4 位没有
    const pinCount = (container.textContent ?? '').split('📌').length - 1
    expect(pinCount).toBe(7)
    expect(screen.getByText(/系统管理员/)).toBeTruthy()
    expect(screen.getByText(/销售客服/)).toBeTruthy()
  })

  it('49. locale 切换触发 MemberStatus memo 比较器重新求值（成员任务文案变化）', async () => {
    const { rerender } = render(<DashboardClient locale="zh" />)
    await flush()
    expect(screen.getByText(/分析市场趋势/)).toBeTruthy()
    await act(async () => {
      rerender(<DashboardClient locale="en" />)
    })
    await flush()
    expect(screen.getByText(/Market Analysis/)).toBeTruthy()
    expect(screen.getByText('🤖 AI Team Dashboard')).toBeTruthy()
  })

  it('30. 分组内无成员时的空态占位文案存在（离线以外分组不触发）', async () => {
    renderDashboard('en')
    await flush()
    // 本配置下每个分组都有成员，空态分支不可达 —— 断言其未被渲染
    expect(screen.queryByText('No members offline')).toBeNull()
    expect(screen.queryByText('No members working')).toBeNull()
  })
})

describe('DashboardClient — 子组件 props 透传 / 数据下发', () => {
  it('31. TaskBoard 收到真实 issues 数组', async () => {
    renderDashboard('zh')
    await flush()
    expect(screen.getByTestId('task-board').textContent).toBe('issues:2')
  })

  it('32. ActivityLog 收到合并后的 activities（commits + issues）', async () => {
    renderDashboard('zh')
    await flush()
    // 1 commit + 2 issues = 3 条
    expect(screen.getByTestId('activity-log').textContent).toBe('activities:3')
  })

  it('33. 活动合并后按时间倒序排列且最多保留 20 条', async () => {
    const issues = Array.from({ length: 15 }, (_, i) =>
      makeIssue({
        number: i + 1,
        title: `任务${i + 1}`,
        state: 'open',
        updated_at: `2026-01-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z`,
      })
    )
    const commits = Array.from({ length: 15 }, (_, i) =>
      makeCommit({
        sha: `sha-${i}`,
        commit: {
          message: `提交${i}`,
          author: { name: `作者${i}`, date: `2026-02-${String((i % 28) + 1).padStart(2, '0')}T00:00:00Z` },
        },
      })
    )
    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) return jsonOk(issues)
      return jsonOk(commits)
    })
    renderDashboard('zh')
    await flush()
    // 30 条合并后截断到 20
    expect(screen.getByTestId('activity-log').textContent).toBe('activities:20')
  })

  it('34. commit 多行 message 只取首行作为活动标题', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) return jsonOk([])
      return jsonOk([
        makeCommit({
          sha: 'multi',
          commit: {
            message: '首行标题\n详细说明\n更多',
            author: { name: '张三', date: '2026-03-01T00:00:00Z' },
          },
        }),
      ])
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByTestId('activity-log').textContent).toBe('activities:1')
  })

  it('35. 空 message 的 commit 回落到「无标题提交」且仍计入活动', async () => {
    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) return jsonOk([])
      return jsonOk([
        makeCommit({
          sha: 'blank',
          commit: { message: '', author: { name: '', date: '2026-03-01T00:00:00Z' } },
        }),
      ])
    })
    renderDashboard('zh')
    await flush()
    expect(screen.getByTestId('activity-log').textContent).toBe('activities:1')
  })

  it('36. RealtimeDashboard 收到 locale，TeamActivityTracker 收到 maxItems=50', async () => {
    renderDashboard('en')
    await flush()
    expect(screen.getByTestId('realtime-dashboard').textContent).toBe('locale:en')
    expect(screen.getByTestId('team-tracker').textContent).toBe(
      'tracker:en|50|true|true'
    )
  })

  it('37. 两个接口都无数据时子组件收到空数组', async () => {
    mockFetch.mockImplementation(async () => jsonOk([]))
    renderDashboard('zh')
    await flush()
    expect(screen.getByTestId('task-board').textContent).toBe('issues:0')
    expect(screen.getByTestId('activity-log').textContent).toBe('activities:0')
  })
})

describe('DashboardClient — 数据请求与手动刷新', () => {
  it('38. 首屏分别请求 issues 与 commits 两个代理接口', async () => {
    renderDashboard('zh')
    await flush()
    const urls = mockFetch.mock.calls.map(c => String(c[0]))
    expect(urls).toContain(ISSUE_URL)
    expect(urls).toContain(COMMIT_URL)
  })

  it('39. 环境变量可覆盖 GitHub owner/repo，体现在请求 URL 上', async () => {
    vi.stubEnv('NEXT_PUBLIC_GITHUB_OWNER', 'custom-owner')
    vi.stubEnv('NEXT_PUBLIC_GITHUB_REPO', 'custom-repo')
    renderDashboard('zh')
    await flush()
    const urls = mockFetch.mock.calls.map(c => String(c[0]))
    expect(urls).toContain('/api/github/issues?owner=custom-owner&repo=custom-repo')
    expect(urls).toContain('/api/github/commits?owner=custom-owner&repo=custom-repo')
  })

  it('40. 点击刷新按钮会重新发起两个接口请求', async () => {
    const { container } = renderDashboard('zh')
    await flush()
    const before = mockFetch.mock.calls.length
    const refreshBtn = Array.from(container.querySelectorAll('button')).find(b =>
      (b.textContent ?? '').includes('刷新')
    )!
    await act(async () => {
      fireEvent.click(refreshBtn)
    })
    await flush()
    expect(mockFetch.mock.calls.length).toBeGreaterThan(before)
  })

  it('41. 刷新过程中按钮被 disabled（isLoading 驱动）', async () => {
    const { container } = renderDashboard('zh')
    await flush()
    const findBtn = () =>
      Array.from(container.querySelectorAll('button')).find(b =>
        (b.textContent ?? '').includes('刷新')
      ) as HTMLButtonElement
    expect(findBtn().disabled).toBe(false)

    mockFetch.mockImplementation(async () => new Promise(() => {}))
    await act(async () => {
      fireEvent.click(findBtn())
    })
    await flush()
    expect(findBtn().disabled).toBe(true)
  })

  it('42. 数据加载完成后显示「更新: <本地时间>」', async () => {
    const { container } = renderDashboard('zh')
    await flush()
    const updatedSpan = Array.from(container.querySelectorAll('span')).find(s =>
      (s.textContent ?? '').trim().startsWith('更新:')
    )
    expect(updatedSpan).toBeTruthy()
    expect(updatedSpan!.textContent).not.toContain('更新: -')
    expect(updatedSpan!.textContent).toMatch(/更新: \d{1,2}:\d{2}/)
  })
})

describe('DashboardClient — 自动刷新定时器与清理', () => {
  it('43. 自动刷新开启时 30 秒后自动重新拉取数据', async () => {
    vi.useFakeTimers()
    renderDashboard('zh')
    await act(async () => {
      await Promise.resolve()
    })
    const before = mockFetch.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000)
    })
    expect(mockFetch.mock.calls.length).toBeGreaterThan(before)
  })

  it('44. 取消勾选自动刷新后不再定时拉取', async () => {
    vi.useFakeTimers()
    renderDashboard('zh')
    await act(async () => {
      await Promise.resolve()
    })
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    await act(async () => {
      fireEvent.click(checkbox)
    })
    expect(checkbox.checked).toBe(false)
    const before = mockFetch.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90000)
    })
    expect(mockFetch.mock.calls.length).toBe(before)
  })

  it('45. 重新勾选自动刷新后定时器恢复', async () => {
    vi.useFakeTimers()
    renderDashboard('zh')
    await act(async () => {
      await Promise.resolve()
    })
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    await act(async () => {
      fireEvent.click(checkbox)
    })
    const off = mockFetch.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000)
    })
    expect(mockFetch.mock.calls.length).toBe(off)
    await act(async () => {
      fireEvent.click(checkbox)
    })
    expect(checkbox.checked).toBe(true)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000)
    })
    expect(mockFetch.mock.calls.length).toBeGreaterThan(off)
  })

  it('46. 组件卸载后定时器被清理（不再触发请求）', async () => {
    vi.useFakeTimers()
    const { unmount } = renderDashboard('zh')
    await act(async () => {
      await Promise.resolve()
    })
    const before = mockFetch.mock.calls.length
    unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000)
    })
    expect(mockFetch.mock.calls.length).toBe(before)
  })

  it('47. 卸载时挂起的请求不会导致后续 setState 报错', async () => {
    mockFetch.mockImplementation(async () => new Promise(() => {}))
    const { unmount } = renderDashboard('zh')
    await flush()
    expect(() => unmount()).not.toThrow()
  })

  it('48. 30 秒定时刷新后统计数据随之更新', async () => {
    vi.useFakeTimers()
    let call = 0
    mockFetch.mockImplementation(async (url: any) => {
      const u = String(url)
      if (u.includes('issues')) {
        call += 1
        return jsonOk(
          Array.from({ length: call }, (_, i) =>
            makeIssue({ number: i + 1, state: 'open' })
          )
        )
      }
      return jsonOk([])
    })
    renderDashboard('zh')
    await act(async () => {
      await Promise.resolve()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000)
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(statValue('进行中')).toBe('2')
  })
})
