/**
 * @fileoverview R302-A —— NotificationCenter 新增批量「标记全部已读」测试
 * @description
 *
 * 只 mock `api-client` 模块边界，验证以下场景（服务端模式：不传 `notifications`）：
 * - 加载成功
 * - 「全部已读」批量标记成功（调用 bulkAction → 重新拉取 → 未读数更新）
 * - 失败透出错误（验证 bulkAction 被调用）
 * - 加载中态
 * - 未读数统计使用服务端 meta.unread_count
 * - 筛选变更时页码重置为 1
 * - 批量操作后重新拉取当前页
 * - 空列表边界情况
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

import {
  NotificationApiError,
  bulkNotificationAction,
  deleteNotification,
  fetchNotifications,
  updateNotification,
} from '@/lib/notifications/api-client'

import { NotificationCenter } from '../NotificationCenter'

vi.mock('@/lib/notifications/api-client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/notifications/api-client')>()
  return {
    ...actual,
    fetchNotifications: vi.fn(),
    updateNotification: vi.fn(),
    deleteNotification: vi.fn(),
    bulkNotificationAction: vi.fn(),
  }
})

const mockFetch = vi.mocked(fetchNotifications)
const mockBulk = vi.mocked(bulkNotificationAction)

/** 默认的 bulk 成功响应（可被单个用例覆盖）。 */
const bulkOk = (ids: string[] = ['n-1']) => ({
  success: true as const,
  action: 'mark_read' as const,
  results: ids.map(id => ({ id, ok: true })),
  affected: ids.length,
})

const serverNotification = (overrides: Record<string, unknown> = {}) => ({
  id: 'n-1',
  user_id: 'u-1',
  type: 'task_assigned',
  title: '任务已分配',
  content: '有一个新任务分配给你',
  priority: 'high',
  status: 'unread',
  created_at: '2026-12-21T00:00:00.000Z',
  updated_at: '2026-12-21T00:00:00.000Z',
  ...overrides,
})

const listResponse = (
  notifications = [serverNotification()],
  meta: Record<string, number> = {
    total: 1,
    unread_count: 1,
    page: 1,
    per_page: 20,
    total_pages: 1,
  }
) => ({
  notifications: notifications as never,
  meta: meta as never,
})

/** 打开面板。 */
const openPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: '通知中心' }))
}

/** 渲染服务端模式（不传 notifications）。 */
const renderServer = () => render(<NotificationCenter />)

// ---------------------------------------------------------------------------
// 服务端状态模拟（R303-B 清理：把散落各处的 mockResolvedValue 收拢到一处）
// ---------------------------------------------------------------------------

interface ServerStateOptions {
  /** 列表里的通知（默认 1 条未读）。 */
  notifications?: Array<Record<string, unknown>>
  /** 服务端 meta.unread_count（默认等于通知条数）。 */
  unreadCount?: number
  /** 总页数（默认 1）。 */
  totalPages?: number
}

/**
 * 装一套**有状态**的 mock：
 *
 * - `fetchNotifications` 按查询参数返回列表 / 未读子集；
 * - `bulkNotificationAction` 标记成功后把「未读数」置 0 —— 这样
 *   「标记 → refetch → 未读数更新」这条链路可以被真实地断言，
 *   而不是靠写死一个恒定的 unread_count。
 */
const mockServer = (options: ServerStateOptions = {}) => {
  const notifications = options.notifications ?? [serverNotification()]
  const unreadCount = options.unreadCount ?? notifications.length
  const totalPages = options.totalPages ?? 1
  let marked = false

  mockFetch.mockImplementation(async (params?: Record<string, unknown>) => {
    const page = Number(params?.page ?? 1)
    const perPage = Number(params?.per_page ?? 20)
    const isUnreadQuery = params?.status === 'unread'

    if (isUnreadQuery) {
      // 「全部已读」收集未读 id 用的查询
      const unread = marked ? [] : notifications.filter(n => n.status === 'unread')
      return listResponse(unread, {
        total: unread.length,
        unread_count: marked ? 0 : unread.length,
        page,
        per_page: perPage,
        total_pages: unread.length === 0 ? 0 : Math.ceil(unread.length / perPage),
      })
    }

    return listResponse(notifications, {
      total: notifications.length,
      unread_count: marked ? 0 : unreadCount,
      page,
      per_page: perPage,
      total_pages: totalPages,
    })
  })

  mockBulk.mockImplementation(async (ids: string[]) => {
    marked = true
    return bulkOk(ids)
  })
}

/** 等待首屏列表加载完成（否则面板里还没有「全部已读」按钮）。 */
const waitLoaded = async () => {
  await waitFor(() => {
    expect(mockFetch).toHaveBeenCalled()
  })
}

describe('R302-A NotificationCenter 批量标记全部已读', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockServer()
  })

  it('加载成功 - 首屏自动拉取列表', async () => {
    renderServer()

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })
  })

  it('加载成功 - 渲染通知列表', async () => {
    renderServer()

    await waitFor(() => {
      expect(screen.getByLabelText('1 条未读通知')).toBeInTheDocument()
    })
  })

  it('批量标记全部已读成功 - 调用 bulkAction(ids, mark_read)', async () => {
    renderServer()

    await waitFor(() => {
      expect(screen.getByLabelText('1 条未读通知')).toBeInTheDocument()
    })

    openPanel()
    fireEvent.click(screen.getByText('全部已读'))

    await waitFor(() => {
      expect(mockBulk).toHaveBeenCalledWith(['n-1'], 'mark_read')
    })
  })

  it('批量标记全部已读成功 - refetch 后未读数更新', async () => {
    // R303-B 修复：夹具原先**恒定**返回 unread_count=1（与「标记后应为 0」的断言
    // 自相矛盾）。现在夹具有状态：bulk 成功后未读数置 0，refetch 才真的返回 0。
    mockServer()

    renderServer()

    await waitFor(() => {
      expect(screen.getByLabelText('1 条未读通知')).toBeInTheDocument()
    })

    openPanel()
    fireEvent.click(screen.getByText('全部已读'))

    await waitFor(() => {
      expect(mockBulk).toHaveBeenCalledWith(['n-1'], 'mark_read')
    })

    // refetch 后，未读数应更新为 0
    await waitFor(() => {
      expect(screen.getByLabelText('0 条未读通知')).toBeInTheDocument()
    })
  })

  it('批量标记全部已读失败时 bulkAction 被调用', async () => {
    mockBulk.mockRejectedValue(new NotificationApiError(500, 'Internal Server Error'))

    renderServer()

    // R303-B 修复：原先**未等首屏加载完**就点按钮 → 列表为空 → 面板里连
    // 「全部已读」按钮都还没渲染 → bulkAction 根本没被调用。
    await waitLoaded()
    await waitFor(() => {
      expect(screen.getByLabelText('1 条未读通知')).toBeInTheDocument()
    })

    openPanel()
    fireEvent.click(screen.getByText('全部已读'))

    await waitFor(() => {
      expect(mockBulk).toHaveBeenCalledWith(['n-1'], 'mark_read')
    })
  })

  it('显示加载中态', async () => {
    let resolveFn: () => void = () => {}
    mockFetch.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveFn = resolve
        })
    )

    renderServer()

    openPanel()

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('加载中')
    })

    resolveFn(listResponse())
    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })

  it('未读数统计使用服务端 meta.unread_count', async () => {
    mockFetch.mockResolvedValue(
      listResponse([serverNotification()], {
        total: 30,
        unread_count: 9,
        page: 1,
        per_page: 20,
        total_pages: 2,
      })
    )

    renderServer()

    await waitFor(() => {
      expect(screen.getByLabelText('9 条未读通知')).toBeInTheDocument()
    })
  })

  it('筛选变更时页码重置为 1', async () => {
    renderServer()

    openPanel()

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    fireEvent.change(screen.getByLabelText('按状态筛选'), { target: { value: 'read' } })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
    expect(mockFetch.mock.calls[1][0]).toMatchObject({ page: 1, status: 'read' })
  })

  it('批量操作后重新拉取当前页', async () => {
    renderServer()

    await waitFor(() => {
      expect(screen.getByLabelText('1 条未读通知')).toBeInTheDocument()
    })

    openPanel()
    fireEvent.click(screen.getByText('全部已读'))

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
    expect(mockFetch.mock.calls[1][0]).toMatchObject({ page: 1 })
  })

  it('空列表时不显示错误', async () => {
    mockFetch.mockResolvedValue(listResponse([], { total: 0, unread_count: 0 }))

    renderServer()

    openPanel()

    await waitFor(() => {
      expect(screen.getByText('暂无通知')).toBeInTheDocument()
    })

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('批量标记全部已读包含当前页全部 ids', async () => {
    // R303-B 修复：原先夹具恒返回 1 条 / unread_count=1，却断言「2 条未读通知」
    // —— 夹具与断言自相矛盾。现在夹具真的返回 2 条未读。
    mockServer({
      notifications: [serverNotification(), serverNotification({ id: 'n-2' })],
      unreadCount: 2,
    })

    renderServer()

    await waitFor(() => {
      expect(screen.getByLabelText('2 条未读通知')).toBeInTheDocument()
    })

    openPanel()
    fireEvent.click(screen.getByText('全部已读'))

    await waitFor(() => {
      expect(mockBulk).toHaveBeenCalledWith(['n-1', 'n-2'], 'mark_read')
    })
  })
})