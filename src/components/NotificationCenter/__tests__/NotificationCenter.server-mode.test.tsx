/**
 * @fileoverview R301-A —— NotificationCenter 服务端模式接线测试
 * @description
 *
 * 只 mock `api-client` 模块边界，验证组件与数据层的接线：
 * 首屏拉取、筛选/分页走服务端参数、标记已读/删除/批量操作打到服务端、
 * loading 与错误文案透出、组件层不传 user_id。
 *
 * 受控模式（传 `notifications`）的行为由既有的
 * `src/components/NotificationCenter/NotificationCenter.test.tsx` 覆盖。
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
const mockUpdate = vi.mocked(updateNotification)
const mockDelete = vi.mocked(deleteNotification)
const mockBulk = vi.mocked(bulkNotificationAction)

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

beforeEach(() => {
  vi.clearAllMocks()
  mockFetch.mockResolvedValue(listResponse())
})

describe('R301-A NotificationCenter 服务端模式', () => {
  it('首屏自动拉取列表并渲染服务端数据', async () => {
    mockFetch.mockResolvedValue(
      listResponse([serverNotification({ title: '服务端标题', content: '服务端内容' })])
    )

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    await waitFor(() => {
      expect(screen.getByText('服务端标题')).toBeInTheDocument()
    })
    expect(screen.getByText('服务端内容')).toBeInTheDocument()
  })

  it('组件层不下发 user_id（首屏请求参数里没有该键）', async () => {
    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    const args = mockFetch.mock.calls[0][0] as Record<string, unknown>
    expect(Object.keys(args)).not.toContain('user_id')
  })

  it('未读徽章使用服务端 unread_count', async () => {
    mockFetch.mockResolvedValue(
      listResponse([serverNotification()], {
        total: 30,
        unread_count: 9,
        page: 1,
        per_page: 20,
        total_pages: 2,
      })
    )

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(screen.getByLabelText('9 条未读通知')).toBeInTheDocument()
    })
  })

  it('加载失败时把错误文案透出到面板', async () => {
    mockFetch.mockRejectedValue(new NotificationApiError(401, 'Unauthorized'))

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    openPanel()
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Unauthorized')
    })
  })

  it('加载中显示加载态提示', async () => {
    let resolveFn: (v: ReturnType<typeof listResponse>) => void = () => {}
    mockFetch.mockImplementation(
      () =>
        new Promise(resolve => {
          resolveFn = resolve
        })
    )

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    openPanel()
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent('加载中')
    })

    await act_resolve(resolveFn)
  })

  it('按状态筛选时把 status 作为服务端参数下发', async () => {
    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    fireEvent.change(screen.getByLabelText('按状态筛选'), { target: { value: 'read' } })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
    expect(mockFetch.mock.calls[1][0]).toMatchObject({
      page: 1,
      status: 'read',
    })
  })

  it('按类型筛选时把 type 作为服务端参数下发', async () => {
    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    const typeSelect = screen.getByLabelText('按状态筛选').parentElement
      ?.querySelectorAll('select')[1] as HTMLSelectElement
    fireEvent.change(typeSelect, { target: { value: 'meeting_started' } })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
    expect(mockFetch.mock.calls[1][0]).toMatchObject({
      page: 1,
      type: 'meeting_started',
    })
  })

  it('分页时把 page 作为服务端参数下发', async () => {
    mockFetch.mockResolvedValue(
      listResponse([serverNotification()], {
        total: 50,
        unread_count: 1,
        page: 1,
        per_page: 20,
        total_pages: 3,
      })
    )

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    fireEvent.click(screen.getByText('下一页'))

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })
    expect(mockFetch.mock.calls[1][0]).toMatchObject({ page: 2 })
  })

  it('标记已读调用 PATCH 并刷新列表', async () => {
    mockUpdate.mockResolvedValue({
      ...serverNotification(),
      status: 'read',
    } as never)

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    fireEvent.click(await screen.findByLabelText('标记已读'))

    await waitFor(() => {
      expect(mockUpdate).toHaveBeenCalledWith('n-1', { status: 'read' })
    })
  })

  it('删除调用 DELETE 并刷新列表', async () => {
    mockDelete.mockResolvedValue({ success: true })

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    fireEvent.click(await screen.findByLabelText('删除通知'))

    await waitFor(() => {
      expect(mockDelete).toHaveBeenCalledWith('n-1')
    })
  })

  it('批量操作走 bulk 端点', async () => {
    mockBulk.mockResolvedValue({
      success: true,
      action: 'mark_read',
      results: [{ id: 'n-1', ok: true }],
      affected: 1,
    })

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    fireEvent.click(await screen.findByLabelText('选择通知 任务已分配'))
    fireEvent.click(screen.getByText('批量已读'))

    await waitFor(() => {
      expect(mockBulk).toHaveBeenCalledWith(['n-1'], 'mark_read')
    })
  })

  it('全部已读走 bulk mark_read', async () => {
    mockBulk.mockResolvedValue({
      success: true,
      action: 'mark_read',
      results: [{ id: 'n-1', ok: true }],
      affected: 1,
    })

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(screen.getByLabelText('1 条未读通知')).toBeInTheDocument()
    })

    openPanel()
    fireEvent.click(screen.getByText('全部已读'))

    await waitFor(() => {
      expect(mockBulk).toHaveBeenCalledWith(['n-1'], 'mark_read')
    })
  })

  it('清空走 bulk delete', async () => {
    mockBulk.mockResolvedValue({
      success: true,
      action: 'delete',
      results: [{ id: 'n-1', ok: true }],
      affected: 1,
    })

    render(<NotificationCenter />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    openPanel()
    fireEvent.click(screen.getByText('清空'))

    await waitFor(() => {
      expect(mockBulk).toHaveBeenCalledWith(['n-1'], 'delete')
    })
  })

  it('受控模式（传 notifications）不发起服务端请求', async () => {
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

    await waitFor(() => {
      expect(mockFetch).not.toHaveBeenCalled()
    })

    openPanel()
    await waitFor(() => {
      expect(screen.getByText('受控标题')).toBeInTheDocument()
    })
  })
})

/** 辅助：让挂起的 promise 结算。 */
async function act_resolve(
  resolveFn: (v: ReturnType<typeof listResponse>) => void
): Promise<void> {
  resolveFn(listResponse())
  await waitFor(() => {
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
}
