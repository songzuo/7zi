/**
 * T747 — FeedbackManagementPanel 覆盖
 *
 * 【mock 边界】仅 mock 外部层：global fetch（网络）、confirm/alert（浏览器
 * 对话框）。组件的派生渲染（stats 卡、筛选器、列表行、详情弹窗的状态/优先级
 * select 枚举、删除后本地列表过滤）全部真跑。
 * 注意：两树差异 —— project 树 useEffect 直接 fetchFeedbacks()；
 * workspace 树 queueMicrotask 包裹后调用。findBy 与 waitFor 对两者均成立。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { FeedbackManagementPanel } from '../FeedbackManagementPanel'

const FB = [
  {
    id: 'fb1',
    user_id: 'user_alice',
    email: 'alice@example.com',
    type: 'bug',
    rating: 4,
    title: '登录页崩溃',
    description: '点击登录按钮无响应',
    status: 'pending',
    priority: 'urgent',
    helpful_count: 3,
    not_helpful_count: 0,
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
  },
  {
    id: 'fb2',
    user_id: 'user_bob',
    type: 'feature',
    rating: 5,
    title: '希望支持深色模式',
    description: '夜间使用太刺眼',
    status: 'resolved',
    priority: 'low',
    helpful_count: 10,
    not_helpful_count: 1,
    created_at: '2026-12-02T09:30:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
  },
]
const STATS = {
  total: 42,
  average_rating: 4.26,
  by_status: { pending: 7, reviewed: 3, approved: 5, rejected: 2, resolved: 25 },
  by_type: {},
  by_priority: {},
  rating_distribution: {},
}

function okList() {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      data: { feedbacks: FB, stats: STATS, pagination: { page: 1, per_page: 20, total: 42 } },
    }),
  }
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const id = String(url).split('/').pop()
      const fb = FB.find(f => f.id === id) ?? FB[0]
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: { ...fb, ...(JSON.parse(String(init.body ?? '{}')) as object) } }),
      }
    }
    if (init?.method === 'DELETE') {
      return { ok: true, status: 200, json: async () => ({ success: true, data: {} }) }
    }
    return okList()
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('confirm', vi.fn(() => true))
  vi.stubGlobal('alert', vi.fn())
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function renderReady() {
  const utils = render(<FeedbackManagementPanel />)
  await screen.findByText('登录页崩溃')
  return utils
}

describe('T747 FeedbackManagementPanel 列表与统计', () => {
  it('加载态先行（spinner 容器），数据到达后渲染列表行', async () => {
    const { container } = render(<FeedbackManagementPanel />)
    expect(container.querySelector('.animate-spin')).toBeTruthy()
    await screen.findByText('登录页崩溃')
    expect(screen.getByText('希望支持深色模式')).toBeTruthy()
  })

  it('首屏以默认 filters（page=1/per_page=20/sort_by/sort_order）请求 /api/feedback', async () => {
    await renderReady()
    const url = String(fetchMock.mock.calls[0][0])
    expect(url.startsWith('/api/feedback?')).toBe(true)
    expect(url).toContain('page=1')
    expect(url).toContain('per_page=20')
    expect(url).toContain('sort_by=created_at')
    expect(url).toContain('sort_order=desc')
  })

  it('stats 卡：总数/平均评分(1位小数)/待处理/已解决', async () => {
    await renderReady()
    expect(screen.getByText('总反馈数')).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText('平均评分')).toBeTruthy()
    expect(screen.getByText('4.3')).toBeTruthy() // 4.26.toFixed(1)
    expect(screen.getByText('待处理')).toBeTruthy()
    expect(screen.getByText('7')).toBeTruthy()
    expect(screen.getByText('已解决')).toBeTruthy()
    expect(screen.getByText('25')).toBeTruthy()
  })

  it('行渲染：标题/描述/类型/评分/状态/优先级徽章', async () => {
    await renderReady()
    expect(screen.getAllByText('bug').length).toBeGreaterThan(0)
    expect(screen.getAllByText('feature').length).toBeGreaterThan(0)
    expect(screen.getAllByText('pending').length).toBeGreaterThan(0)
    expect(screen.getAllByText('resolved').length).toBeGreaterThan(0)
    expect(screen.getAllByText('urgent').length).toBeGreaterThan(0)
    expect(screen.getAllByText('low').length).toBeGreaterThan(0)
  })

  it('空列表：无行但筛选区与表头仍在（无空态文案，源码如实）', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: { feedbacks: [], stats: STATS } }),
    })
    render(<FeedbackManagementPanel />)
    await screen.findByText('总反馈数')
    expect(screen.getByText('操作')).toBeTruthy()
    expect(screen.queryByText('登录页崩溃')).toBeNull()
  })

  it('fetch 抛错：loading 结束、无 stats 卡（错误仅 console，源码如实）', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))
    const { container } = render(<FeedbackManagementPanel />)
    await waitFor(() => expect(container.querySelector('.animate-spin')).toBeNull())
    expect(screen.queryByText('总反馈数')).toBeNull()
  })

  it('success=false 响应：不渲染 stats（源码仅 success 时 setState）', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: false, data: null }),
    })
    const { container } = render(<FeedbackManagementPanel />)
    await waitFor(() => expect(container.querySelector('.animate-spin')).toBeNull())
    expect(screen.queryByText('总反馈数')).toBeNull()
  })
})

describe('T747 FeedbackManagementPanel 筛选', () => {
  it('筛选下拉包含源码枚举全值（type 7 / status 5 / priority 4）', async () => {
    await renderReady()
    const selects = document.querySelectorAll('select')
    expect(selects.length).toBeGreaterThanOrEqual(3)
    const texts = Array.from(document.querySelectorAll('option')).map(o => o.textContent)
    for (const v of ['general', 'bug', 'feature', 'suggestion', 'complaint', 'compliment', 'other'])
      expect(texts).toContain(v)
    for (const v of ['pending', 'reviewed', 'approved', 'rejected', 'resolved']) expect(texts).toContain(v)
    for (const v of ['low', 'medium', 'high', 'urgent']) expect(texts).toContain(v)
  })

  it('状态筛选变更 → 以 status 参数重新请求', async () => {
    await renderReady()
    const selects = document.querySelectorAll('select')
    fireEvent.change(selects[1], { target: { value: 'resolved' } })
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(c => String(c[0]))
      expect(urls.some(u => u.includes('status=resolved'))).toBe(true)
    })
  })

  it('类型筛选变更 → 以 type 参数重新请求', async () => {
    await renderReady()
    const selects = document.querySelectorAll('select')
    fireEvent.change(selects[0], { target: { value: 'bug' } })
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(c => String(c[0]))
      expect(urls.some(u => u.includes('type=bug'))).toBe(true)
    })
  })

  it('优先级筛选变更 → 以 priority 参数重新请求', async () => {
    await renderReady()
    const selects = document.querySelectorAll('select')
    fireEvent.change(selects[2], { target: { value: 'high' } })
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(c => String(c[0]))
      expect(urls.some(u => u.includes('priority=high'))).toBe(true)
    })
  })

  it('搜索框输入 → 以 search 参数重新请求', async () => {
    await renderReady()
    fireEvent.change(screen.getByPlaceholderText('标题或描述...'), {
      target: { value: '登录' },
    })
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(c => String(c[0]))
      expect(urls.some(u => u.includes('search='))).toBe(true)
    })
  })
})

describe('T747 FeedbackManagementPanel 详情与流转', () => {
  it('点击行 → 详情弹窗（用户/邮箱/内容/备注区）', async () => {
    await renderReady()
    fireEvent.click(screen.getByText('登录页崩溃'))
    expect(await screen.findByText('反馈详情')).toBeTruthy()
    expect(screen.getByText('用户ID: user_alice')).toBeTruthy()
    expect(screen.getByText('alice@example.com')).toBeTruthy()
    expect(screen.getAllByText('点击登录按钮无响应').length).toBeGreaterThanOrEqual(2)
  })

  it('详情内状态 select 全枚举，变更 → PATCH {status}', async () => {
    await renderReady()
    fireEvent.click(screen.getByText('登录页崩溃'))
    await screen.findByText('反馈详情')
    const dialog = screen.getByRole('dialog')
    const selects = dialog.querySelectorAll('select')
    expect(selects.length).toBe(2) // 状态 + 优先级
    fireEvent.change(selects[0], { target: { value: 'approved' } })
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(c => (c[1] as RequestInit)?.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(String(patch![0])).toContain('/api/feedback/fb1')
      expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({ status: 'approved' })
    })
  })

  it('详情内优先级 select 变更 → PATCH {priority}', async () => {
    await renderReady()
    fireEvent.click(screen.getByText('登录页崩溃'))
    await screen.findByText('反馈详情')
    const dialog = screen.getByRole('dialog')
    const selects = dialog.querySelectorAll('select')
    fireEvent.change(selects[1], { target: { value: 'medium' } })
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(c => (c[1] as RequestInit)?.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({ priority: 'medium' })
    })
  })

  it('管理员备注：输入后点保存 → PATCH {admin_notes}', async () => {
    await renderReady()
    fireEvent.click(screen.getByText('登录页崩溃'))
    await screen.findByText('反馈详情')
    fireEvent.change(screen.getByPlaceholderText('添加管理员备注...'), {
      target: { value: '已复现，安排修复' },
    })
    fireEvent.click(screen.getByText('保存备注'))
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(c => (c[1] as RequestInit)?.method === 'PATCH')
      expect(patch).toBeTruthy()
      expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({
        admin_notes: '已复现，安排修复',
      })
    })
  })

  it('PATCH 失败抛错 → alert(更新失败)', async () => {
    await renderReady()
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') throw new Error('patch boom')
      return okList()
    })
    fireEvent.click(screen.getByText('登录页崩溃'))
    await screen.findByText('反馈详情')
    const dialog = screen.getByRole('dialog')
    fireEvent.change(dialog.querySelectorAll('select')[0], { target: { value: 'rejected' } })
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('更新失败'))
  })

  it('详情关闭按钮 → 弹窗消失', async () => {
    await renderReady()
    fireEvent.click(screen.getByText('登录页崩溃'))
    await screen.findByText('反馈详情')
    fireEvent.click(screen.getByText('关闭'))
    await waitFor(() => expect(screen.queryByText('反馈详情')).toBeNull())
  })
})

describe('T747 FeedbackManagementPanel 删除', () => {
  it('行内删除（stopPropagation 不打开弹窗）+ confirm → DELETE 且本地列表移除该行', async () => {
    await renderReady()
    const delBtns = screen.getAllByText('删除')
    fireEvent.click(delBtns[0])
    expect(window.confirm).toHaveBeenCalled()
    await waitFor(() => {
      const del = fetchMock.mock.calls.find(c => (c[1] as RequestInit)?.method === 'DELETE')
      expect(del).toBeTruthy()
      expect(String(del![0])).toContain('/api/feedback/fb1')
    })
    await waitFor(() => expect(screen.queryByText('登录页崩溃')).toBeNull())
    expect(screen.queryByText('反馈详情')).toBeNull()
  })

  it('confirm 取消 → 不发 DELETE', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false))
    await renderReady()
    fireEvent.click(screen.getAllByText('删除')[0])
    expect(
      fetchMock.mock.calls.some(c => (c[1] as RequestInit)?.method === 'DELETE')
    ).toBe(false)
    expect(screen.getByText('登录页崩溃')).toBeTruthy()
  })

  it('详情内删除且为当前选中 → DELETE 后弹窗关闭', async () => {
    await renderReady()
    fireEvent.click(screen.getByText('登录页崩溃'))
    await screen.findByText('反馈详情')
    const dialog = screen.getByRole('dialog')
    const delBtn = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === '删除')
    fireEvent.click(delBtn!)
    await waitFor(() => expect(screen.queryByText('反馈详情')).toBeNull())
  })

  it('DELETE 抛错 → alert(删除失败)', async () => {
    await renderReady()
    fetchMock.mockImplementation(async (_u: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') throw new Error('del boom')
      return okList()
    })
    fireEvent.click(screen.getAllByText('删除')[0])
    await waitFor(() => expect(window.alert).toHaveBeenCalledWith('删除失败'))
  })
})
