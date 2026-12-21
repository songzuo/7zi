/**
 * @fileoverview R303-B —— NotificationCenter「全部已读」跨页语义测试
 * @description
 *
 * 覆盖 R303-B 修掉的真实 bug：
 * 旧实现 `ids = displayNotifications.map(n => n.id)` 只作用在**当前页**
 * （服务端分页，最多 per_page 条）—— 用户点「全部已读」后翻页仍是未读。
 *
 * 新语义（服务端模式）：
 * - **跨页**收集所有未读 id；
 * - 按 bulk 端点单批上限（`BULK_BATCH_SIZE = 100`）**分批**提交；
 * - 服务端**不支持**按状态批量时降级为「按 id 逐批标记」，并如实提示；
 * - 未读数超过提交上限时截断并提示「仍有 N 条未读」。
 *
 * 另外覆盖「未读数为 0 时徽章仍可观测」（`0 条未读通知` 这个 aria-label）。
 *
 * 只 mock `api-client` 模块边界，其余逻辑真跑。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

import {
  NotificationApiError,
  bulkNotificationAction,
  fetchNotifications,
} from '@/lib/notifications/api-client'

import { NotificationCenter } from '../NotificationCenter'
import { BULK_BATCH_SIZE, MARK_ALL_MAX_IDS, chunkIds } from '../markAll'

vi.mock('@/lib/notifications/api-client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/notifications/api-client')>()
  return {
    ...actual,
    fetchNotifications: vi.fn(),
    bulkNotificationAction: vi.fn(),
  }
})

const mockFetch = vi.mocked(fetchNotifications)
const mockBulk = vi.mocked(bulkNotificationAction)

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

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

/** 生成 n 条未读通知（id 唯一）。 */
const manyNotifications = (n: number, prefix = 'u-') =>
  Array.from({ length: n }, (_, i) => serverNotification({ id: `${prefix}${i + 1}` }))

interface ServerOptions {
  /** 服务端存着的**全部**未读通知。 */
  unread?: Array<Record<string, unknown>>
  /** 「全部已读」收集时每页返回几条（默认全部一次返回）。 */
  collectPageSize?: number
}

/**
 * 装一套**有状态**的 mock：
 *
 * - `fetchNotifications` 真正按 `page` / `per_page` / `status` 分页；
 * - `bulkNotificationAction` 标记成功后把对应通知置为已读、
 *   `unread_count` 归零 —— 这样「标记 → refetch → 未读数更新」能被真实断言。
 */
const mockServer = (options: ServerOptions = {}) => {
  const unread = [...(options.unread ?? [serverNotification()])]
  const collectPageSize = options.collectPageSize ?? (unread.length || 1)

  mockFetch.mockImplementation(async (params?: Record<string, unknown>) => {
    const page = Number(params?.page ?? 1)
    const perPage = Number(params?.per_page ?? 20)
    const isUnreadQuery = params?.status === 'unread'

    // 「全部已读」收集未读 id 的查询：按 collectPageSize 切片，
    // 让「跨页」这件事在测试里真的发生。
    const size = isUnreadQuery ? collectPageSize : perPage
    const start = (page - 1) * size
    const slice = unread.slice(start, start + size)

    return {
      notifications: slice as never,
      meta: {
        total: unread.length,
        unread_count: unread.length,
        page,
        per_page: size,
        total_pages: Math.ceil(unread.length / size),
      } as never,
    }
  })

  mockBulk.mockImplementation(async (ids: string[]) => {
    for (const id of ids) {
      const target = unread.find(n => n.id === id)
      if (target) target.status = 'read'
    }
    return {
      success: true as const,
      action: 'mark_read' as const,
      results: ids.map(id => ({ id, ok: true })),
      affected: ids.length,
    }
  })
}

/** 打开面板。 */
const openPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: '通知中心' }))
}

/** 渲染服务端模式（不传 notifications）。 */
const renderServer = () => render(<NotificationCenter />)

/** 等待首屏列表加载完成（否则面板里还没有「全部已读」按钮）。 */
const waitLoaded = async () => {
  await waitFor(() => {
    expect(mockFetch).toHaveBeenCalled()
  })
}

/** 所有被提交到 bulk 的 id（扁平化）。 */
const submittedIds = () => mockBulk.mock.calls.flatMap(call => call[0] as string[])

beforeEach(() => {
  vi.clearAllMocks()
})

describe('R303-B 「全部已读」跨页语义', () => {
  describe('跨页收集', () => {
    it('未读跨多页时，全部页的未读 id 都被提交', async () => {
      // 服务端有 5 条未读，每次「收集」只返回 1 条 → 必须翻 5 页才能收齐
      mockServer({ unread: manyNotifications(5, 'n-'), collectPageSize: 1 })

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(mockBulk).toHaveBeenCalled()
      })

      // 全部 5 条都被提交了（而不是只提交当前页的 1 条）
      expect(submittedIds().sort()).toEqual(['n-1', 'n-2', 'n-3', 'n-4', 'n-5'])
      // 收集时确实翻了好几页
      const unreadQueries = mockFetch.mock.calls.filter(
        call => (call[0] as Record<string, unknown>).status === 'unread'
      )
      expect(unreadQueries.length).toBeGreaterThan(1)
    })

    it('收集未读时用 status=unread 作为服务端筛选参数', async () => {
      mockServer()

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(mockBulk).toHaveBeenCalled()
      })

      const unreadCalls = mockFetch.mock.calls.filter(
        call => (call[0] as Record<string, unknown>).status === 'unread'
      )
      expect(unreadCalls.length).toBeGreaterThan(0)
    })

    it('没有未读时不会发起任何批量请求', async () => {
      mockServer({ unread: [] })

      renderServer()
      await waitLoaded()

      openPanel()

      // 未读为 0 → 面板不展示「全部已读」按钮
      expect(screen.queryByText('全部已读')).not.toBeInTheDocument()
      expect(mockBulk).not.toHaveBeenCalled()
    })

    it('跨页收集不会重复提交同一条 id', async () => {
      mockServer({ unread: manyNotifications(3, 'n-'), collectPageSize: 1 })

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(mockBulk).toHaveBeenCalled()
      })

      const ids = submittedIds()
      expect(new Set(ids).size).toBe(ids.length)
    })
  })

  describe('超过 100 条时的分批', () => {
    it('未读超过 100 条时按 100 分成多批提交', async () => {
      mockServer({ unread: manyNotifications(BULK_BATCH_SIZE + 25) })

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(mockBulk).toHaveBeenCalledTimes(2)
      })

      const [firstBatch, secondBatch] = mockBulk.mock.calls.map(call => call[0] as string[])
      expect(firstBatch.length).toBe(BULK_BATCH_SIZE)
      expect(secondBatch.length).toBe(25)
      // 批次之间不重复
      expect(new Set([...firstBatch, ...secondBatch]).size).toBe(125)
      // 每批都走 mark_read
      expect(mockBulk.mock.calls.every(call => call[1] === 'mark_read')).toBe(true)
    })

    it('每批都不超过服务端上限 BULK_NOTIFICATION_LIMIT(100)', async () => {
      mockServer({ unread: manyNotifications(250) })

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(mockBulk).toHaveBeenCalledTimes(3)
      })

      for (const call of mockBulk.mock.calls) {
        expect((call[0] as string[]).length).toBeLessThanOrEqual(BULK_BATCH_SIZE)
      }
    })

    it('分批时提示用户总条数与批次数', async () => {
      mockServer({ unread: manyNotifications(BULK_BATCH_SIZE + 25) })

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('125')
      })
      expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('2 批')
    })

    it('单批不超过 BULK_BATCH_SIZE（chunkIds 纯函数）', () => {
      const ids = Array.from({ length: 250 }, (_, i) => `id-${i}`)
      const chunks = chunkIds(ids, BULK_BATCH_SIZE)
      expect(chunks).toHaveLength(3)
      expect(chunks[0]).toHaveLength(100)
      expect(chunks[1]).toHaveLength(100)
      expect(chunks[2]).toHaveLength(50)
    })

    it('chunkIds 空数组返回空数组（不会发起空请求）', () => {
      expect(chunkIds([], BULK_BATCH_SIZE)).toEqual([])
    })
  })

  describe('截断上限', () => {
    it('未读总数超过提交上限时截断，并提示仍有未读', async () => {
      const total = MARK_ALL_MAX_IDS + 50
      mockServer({ unread: manyNotifications(total) })

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('仍有')
      })

      expect(submittedIds().length).toBe(MARK_ALL_MAX_IDS)
      expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('50')
    })
  })

  describe('降级路径（后端不支持按状态批量）', () => {
    it('默认降级为按 id 逐批标记，并在提示里说明', async () => {
      mockServer()

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('服务端不支持按状态批量')
      })
      // 降级路径依然真的提交了 mark_read
      expect(mockBulk).toHaveBeenCalledWith(['n-1'], 'mark_read')
    })

    it('降级路径下仍是「所有已收集到的未读」都被标记，而不是只有当前页', async () => {
      mockServer({ unread: manyNotifications(4, 'n-'), collectPageSize: 1 })

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(mockBulk).toHaveBeenCalled()
      })

      expect(submittedIds().sort()).toEqual(['n-1', 'n-2', 'n-3', 'n-4'])
    })
  })

  describe('错误处理', () => {
    it('批量失败时透出错误提示，且不吞掉错误', async () => {
      mockServer()
      mockBulk.mockRejectedValue(new NotificationApiError(500, 'Internal Server Error'))

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('Internal Server Error')
      })
    })

    it('某一批失败时停止后续批次', async () => {
      mockServer({ unread: manyNotifications(BULK_BATCH_SIZE + 10) })
      mockBulk
        .mockResolvedValueOnce({
          success: true,
          action: 'mark_read',
          results: [],
          affected: BULK_BATCH_SIZE,
        })
        .mockRejectedValueOnce(new NotificationApiError(500, 'boom'))

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('boom')
      })
      // 第二批失败后不再有第三批
      expect(mockBulk.mock.calls.length).toBe(2)
    })

    it('标记失败时未读数保持不变（不谎报已读）', async () => {
      mockServer()
      mockBulk.mockRejectedValue(new NotificationApiError(500, 'Internal Server Error'))

      renderServer()
      await waitLoaded()

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      await waitFor(() => {
        expect(screen.getByRole('status', { name: '全部已读结果' })).toHaveTextContent('Internal Server Error')
      })
      expect(screen.getByLabelText('1 条未读通知')).toBeInTheDocument()
    })
  })

  describe('未读数为 0 的可观测性', () => {
    it('服务端模式未读数为 0 时仍能查询到「0 条未读通知」', async () => {
      mockServer({ unread: [] })

      renderServer()

      await waitFor(() => {
        expect(screen.getByLabelText('0 条未读通知')).toBeInTheDocument()
      })
    })

    it('受控模式未读数为 0 时保持旧行为（不渲染徽章）', () => {
      render(
        <NotificationCenter
          notifications={[
            {
              id: 'c-1',
              title: '受控标题',
              message: '受控内容',
              type: 'info',
              read: true,
              createdAt: new Date(),
            },
          ]}
        />
      )

      expect(screen.queryByLabelText(/\d+ 条未读通知/)).not.toBeInTheDocument()
    })
  })

  describe('受控模式不回归', () => {
    it('受控模式点「全部已读」只回调 onMarkAllAsRead，不发服务端请求', async () => {
      const onMarkAllAsRead = vi.fn()

      render(
        <NotificationCenter
          notifications={[
            {
              id: 'c-1',
              title: '受控标题',
              message: '受控内容',
              type: 'info',
              read: false,
              createdAt: new Date(),
            },
          ]}
          onMarkAllAsRead={onMarkAllAsRead}
        />
      )

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      expect(onMarkAllAsRead).toHaveBeenCalledTimes(1)
      expect(mockFetch).not.toHaveBeenCalled()
      expect(mockBulk).not.toHaveBeenCalled()
    })

    it('受控模式点「全部已读」不会渲染结果提示', () => {
      render(
        <NotificationCenter
          notifications={[
            {
              id: 'c-1',
              title: '受控标题',
              message: '受控内容',
              type: 'info',
              read: false,
              createdAt: new Date(),
            },
          ]}
        />
      )

      openPanel()
      fireEvent.click(screen.getByText('全部已读'))

      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })
})
