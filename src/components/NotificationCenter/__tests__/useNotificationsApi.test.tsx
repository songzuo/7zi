/**
 * @fileoverview R301-A —— useNotificationsApi 组件层 Hook 测试
 * @description
 *
 * 只 mock `api-client` 模块边界（唯一外部依赖），其余逻辑真跑。
 * 覆盖五个动作：加载列表 / 标记已读 / 删除 / 批量操作 / 加载统计，
 * 以及 loading 态与错误文案透出。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

import {
  NotificationApiError,
  bulkNotificationAction,
  deleteNotification,
  fetchNotifications,
  updateNotification,
} from '@/lib/notifications/api-client'

import { useNotificationsApi } from '../useNotificationsApi'

// ---------------------------------------------------------------------------
// Mock: 只 mock api-client 模块边界
// ---------------------------------------------------------------------------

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

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('R301-A useNotificationsApi', () => {
  describe('加载列表', () => {
    it('挂载时自动拉取一次，并写入 notifications 与 meta', async () => {
      mockFetch.mockResolvedValue(listResponse())

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(result.current.notifications[0].id).toBe('n-1')
      expect(result.current.meta?.total).toBe(1)
      expect(result.current.meta?.unread_count).toBe(1)
    })

    it('autoLoad=false 时不发起请求', async () => {
      mockFetch.mockResolvedValue(listResponse())

      const { result } = renderHook(() => useNotificationsApi({ autoLoad: false }))

      await waitFor(() => {
        expect(result.current.loading).toBe(false)
      })
      expect(mockFetch).not.toHaveBeenCalled()
      expect(result.current.notifications).toEqual([])
    })

    it('load() 把筛选与分页参数透传给 api-client', async () => {
      mockFetch.mockResolvedValue(listResponse())

      const { result } = renderHook(() => useNotificationsApi({ autoLoad: false }))

      await act(async () => {
        await result.current.load({
          page: 3,
          per_page: 10,
          status: 'unread',
          type: 'task_assigned',
          priority: 'high',
        })
      })

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(mockFetch).toHaveBeenCalledWith({
        page: 3,
        per_page: 10,
        status: 'unread',
        type: 'task_assigned',
        priority: 'high',
      })
    })

    it('组件层绝不传 user_id（参数对象里没有该键）', async () => {
      mockFetch.mockResolvedValue(listResponse())

      const { result } = renderHook(() =>
        useNotificationsApi({ autoLoad: false, params: { page: 1 } })
      )

      await act(async () => {
        await result.current.load()
      })

      const args = mockFetch.mock.calls[0][0] as Record<string, unknown>
      expect(Object.keys(args)).not.toContain('user_id')
    })

    it('加载成功后 error 为 null、loading 归 false', async () => {
      mockFetch.mockResolvedValue(listResponse())

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.loading).toBe(false)
      })
      expect(result.current.error).toBeNull()
    })

    it('加载失败时透出服务端 error 文案（NotificationApiError）', async () => {
      mockFetch.mockRejectedValue(new NotificationApiError(401, 'Unauthorized'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.error).toBe('Unauthorized')
      })
      expect(result.current.loading).toBe(false)
      expect(result.current.notifications).toEqual([])
    })

    it('网络错误（status=0）时透出归一化文案', async () => {
      mockFetch.mockRejectedValue(new NotificationApiError(0, 'Network request failed'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.error).toBe('Network request failed')
      })
    })

    it('非 NotificationApiError 的异常也归一化成文案（不泄漏原始类型）', async () => {
      mockFetch.mockRejectedValue(new Error('boom'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.error).toBe('boom')
      })
    })

    it('加载过程中 loading 为 true', async () => {
      let resolveFn: (value: ReturnType<typeof listResponse>) => void = () => {}
      mockFetch.mockImplementation(
        () =>
          new Promise(resolve => {
            resolveFn = resolve
          })
      )

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.loading).toBe(true)
      })

      await act(async () => {
        resolveFn(listResponse())
      })

      await waitFor(() => {
        expect(result.current.loading).toBe(false)
      })
    })
  })

  describe('标记已读', () => {
    it('调用 updateNotification 并把状态合并进列表', async () => {
      mockFetch.mockResolvedValue(listResponse())
      mockUpdate.mockResolvedValue({
        ...serverNotification(),
        status: 'read',
        read_at: '2026-12-21T01:00:00.000Z',
      } as never)

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })

      let ok = false
      await act(async () => {
        ok = await result.current.markAsRead('n-1')
      })

      expect(ok).toBe(true)
      expect(mockUpdate).toHaveBeenCalledWith('n-1', { status: 'read' })
      expect(result.current.notifications[0].status).toBe('read')
    })

    it('标记已读后列表项保留原有服务端字段（不被服务端返回体整条覆盖）', async () => {
      mockFetch.mockResolvedValue(listResponse())
      mockUpdate.mockResolvedValue({
        ...serverNotification(),
        title: '服务端改过的标题',
        content: '服务端改过的内容',
        status: 'read',
      } as never)

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })

      await act(async () => {
        await result.current.markAsRead('n-1')
      })

      const item = result.current.notifications[0]
      expect(item.status).toBe('read')
      expect(item.title).toBe('任务已分配')
      expect(item.content).toBe('有一个新任务分配给你')
    })

    it('标记已读失败时 error 透出且返回 false', async () => {
      mockFetch.mockResolvedValue(listResponse())
      mockUpdate.mockRejectedValue(new NotificationApiError(404, 'Not found'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })

      let ok = true
      await act(async () => {
        ok = await result.current.markAsRead('n-1')
      })

      expect(ok).toBe(false)
      expect(result.current.error).toBe('Not found')
    })
  })

  describe('删除', () => {
    it('调用 deleteNotification 并把该条从列表移除', async () => {
      mockFetch.mockResolvedValue(
        listResponse([serverNotification(), serverNotification({ id: 'n-2' })])
      )
      mockDelete.mockResolvedValue({ success: true })

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(2)
      })

      let ok = false
      await act(async () => {
        ok = await result.current.remove('n-1')
      })

      expect(ok).toBe(true)
      expect(mockDelete).toHaveBeenCalledWith('n-1')
      expect(result.current.notifications).toHaveLength(1)
      expect(result.current.notifications[0].id).toBe('n-2')
    })

    it('删除失败时 error 透出且列表保持不变', async () => {
      mockFetch.mockResolvedValue(listResponse())
      mockDelete.mockRejectedValue(new NotificationApiError(500, 'Internal server error'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })

      let ok = true
      await act(async () => {
        ok = await result.current.remove('n-1')
      })

      expect(ok).toBe(false)
      expect(result.current.error).toBe('Internal server error')
      expect(result.current.notifications).toHaveLength(1)
    })
  })

  describe('批量操作', () => {
    it('调用 bulkNotificationAction 并按 results[].ok 更新列表状态', async () => {
      mockFetch.mockResolvedValue(
        listResponse([serverNotification(), serverNotification({ id: 'n-2' })])
      )
      mockBulk.mockResolvedValue({
        success: true,
        action: 'mark_read',
        results: [
          { id: 'n-1', ok: true },
          { id: 'n-2', ok: false },
        ],
        affected: 1,
      })

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(2)
      })

      let response = null
      await act(async () => {
        response = await result.current.bulkAction(['n-1', 'n-2'], 'mark_read')
      })

      expect(mockBulk).toHaveBeenCalledWith(['n-1', 'n-2'], 'mark_read')
      expect(response?.affected).toBe(1)
      const byId = new Map(result.current.notifications.map(n => [n.id, n.status]))
      expect(byId.get('n-1')).toBe('read')
      expect(byId.get('n-2')).toBe('unread')
    })

    it('批量 delete 动作把命中项从列表移除', async () => {
      mockFetch.mockResolvedValue(
        listResponse([serverNotification(), serverNotification({ id: 'n-2' })])
      )
      mockBulk.mockResolvedValue({
        success: true,
        action: 'delete',
        results: [{ id: 'n-1', ok: true }],
        affected: 1,
      })

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(2)
      })

      await act(async () => {
        await result.current.bulkAction(['n-1'], 'delete')
      })

      expect(result.current.notifications).toHaveLength(1)
      expect(result.current.notifications[0].id).toBe('n-2')
    })

    it('空 ids 时不发请求，直接返回 null', async () => {
      const { result } = renderHook(() => useNotificationsApi({ autoLoad: false }))

      let response = 'unset'
      await act(async () => {
        response = await result.current.bulkAction([], 'mark_read')
      })

      expect(response).toBeNull()
      expect(mockBulk).not.toHaveBeenCalled()
    })

    it('批量操作失败时 error 透出并返回 null', async () => {
      mockFetch.mockResolvedValue(listResponse())
      mockBulk.mockRejectedValue(new NotificationApiError(400, 'Invalid value for field: action'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })

      let response = 'unset'
      await act(async () => {
        response = await result.current.bulkAction(['n-1'], 'mark_read')
      })

      expect(response).toBeNull()
      expect(result.current.error).toBe('Invalid value for field: action')
    })
  })

  describe('加载统计', () => {
    it('loadStats 拉取列表并从 meta 派生统计快照', async () => {
      mockFetch.mockResolvedValue(
        listResponse([serverNotification()], {
          total: 42,
          unread_count: 7,
          page: 1,
          per_page: 1,
          total_pages: 42,
        })
      )

      const { result } = renderHook(() => useNotificationsApi({ autoLoad: false }))

      let stats = null
      await act(async () => {
        stats = await result.current.loadStats()
      })

      expect(stats).toEqual({
        total: 42,
        unread: 7,
        page: 1,
        per_page: 1,
        total_pages: 42,
      })
      expect(result.current.stats?.unread).toBe(7)
    })

    it('loadStats 失败时 error 透出并返回 null', async () => {
      mockFetch.mockRejectedValue(new NotificationApiError(401, 'Unauthorized'))

      const { result } = renderHook(() => useNotificationsApi({ autoLoad: false }))

      let stats = 'unset'
      await act(async () => {
        stats = await result.current.loadStats()
      })

      expect(stats).toBeNull()
      expect(result.current.error).toBe('Unauthorized')
    })

    it('clearError 清掉错误文案', async () => {
      mockFetch.mockRejectedValue(new NotificationApiError(401, 'Unauthorized'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.error).toBe('Unauthorized')
      })

      act(() => {
        result.current.clearError()
      })

      expect(result.current.error).toBeNull()
    })
  })
})
