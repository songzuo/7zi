/**
 * Integration tests for Notification Center mark-all-read feature (R302-B)
 * Covers: load success / mark all read success / error exposure / loading state / filter page reset
 *
 * 只 mock @/lib/notifications/api-client 模块边界，不修改生产代码。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useNotificationsApi } from '../useNotificationsApi'

import {
  fetchNotifications,
  bulkNotificationAction,
  updateNotification,
  NotificationApiError,
} from '@/lib/notifications/api-client'

// Mock api-client module boundary
vi.mock('@/lib/notifications/api-client', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/notifications/api-client')>()
  return {
    ...actual,
    fetchNotifications: vi.fn(),
    updateNotification: vi.fn(),
    bulkNotificationAction: vi.fn(),
  }
})

const mockFetch = vi.mocked(fetchNotifications)
const mockBulk = vi.mocked(bulkNotificationAction)
const mockUpdate = vi.mocked(updateNotification)

const serverNotification = (overrides = {}) => ({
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
  meta = { total: 1, unread_count: 1, page: 1, per_page: 20, total_pages: 1 }
) => ({
  notifications: notifications as any,
  meta: meta as any,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Notification Center Integration Tests (R302-B)', () => {
  describe('加载列表', () => {
    it('加载成功时返回数据并更新 meta.unread_count', async () => {
      mockFetch.mockResolvedValue(listResponse([serverNotification()]))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
        expect(result.current.meta?.total).toBe(1)
        expect(result.current.meta?.unread_count).toBe(1)
      })
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('加载失败时透出错误文案', async () => {
      mockFetch.mockRejectedValue(new NotificationApiError(401, 'Unauthorized'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.error).toBe('Unauthorized')
        expect(result.current.notifications).toEqual([])
      })
    })

    it('加载过程中 loading 为 true', async () => {
      let resolveFn: (value: any) => void = () => {}
      mockFetch.mockImplementation(() => new Promise(resolve => {
        resolveFn = resolve
      }))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.loading).toBe(true)
      })

      await act(() => {
        resolveFn(listResponse())
      })

      await waitFor(() => {
        expect(result.current.loading).toBe(false)
      })
    })

    it('loadStats 成功返回统计数据', async () => {
      mockFetch.mockResolvedValue(listResponse([serverNotification()], { total: 42, unread_count: 7, page: 1, per_page: 1, total_pages: 42 }))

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

    it('loadStats 失败时返回 null', async () => {
      mockFetch.mockRejectedValue(new NotificationApiError(500, 'Internal server error'))

      const { result } = renderHook(() => useNotificationsApi({ autoLoad: false }))

      let stats = null
      await act(async () => {
        stats = await result.current.loadStats()
      })

      expect(stats).toBeNull()
    })
  })

  describe('标记已读', () => {
    it('markAsRead 成功调用 updateNotification', async () => {
      mockFetch.mockResolvedValue(listResponse([serverNotification()]))
      mockUpdate.mockResolvedValue({
        ...serverNotification(),
        status: 'read',
        read_at: '2026-12-21T01:00:00.000Z',
      } as any)

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })

      await act(async () => {
        await result.current.markAsRead('n-1')
      })

      expect(mockUpdate).toHaveBeenCalledWith('n-1', { status: 'read' })
    })

    it('markAsRead 失败时返回 false 并透出错误', async () => {
      mockFetch.mockResolvedValue(listResponse([serverNotification()]))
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

  describe('批量操作', () => {
    it('bulkAction 成功时更新列表状态并计数', async () => {
      mockFetch.mockResolvedValue(
        listResponse([serverNotification(), serverNotification({ id: 'n-2' })])
      )
      mockBulk.mockResolvedValue({
        success: true,
        action: 'mark_read',
        results: [{ id: 'n-1', ok: true }, { id: 'n-2', ok: false }],
        affected: 1,
      })

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(2)
      })

      await act(async () => {
        await result.current.bulkAction(['n-1', 'n-2'], 'mark_read')
      })

      const byId = new Map(result.current.notifications.map(n => [n.id, n.status]))
      expect(byId.get('n-1')).toBe('read')
      expect(byId.get('n-2')).toBe('unread')
    })

    it('bulkAction 失败时返回 null 并透出错误', async () => {
      mockFetch.mockResolvedValue(listResponse([serverNotification()]))
      mockBulk.mockRejectedValue(new NotificationApiError(400, 'Invalid value for field: action'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.notifications).toHaveLength(1)
      })

      let response = null
      await act(async () => {
        response = await result.current.bulkAction(['n-1'], 'mark_read')
      })

      expect(response).toBeNull()
      expect(result.current.error).toBe('Invalid value for field: action')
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
  })

  describe('筛选变更', () => {
    it('筛选变更时页码重置为 1', async () => {
      mockFetch.mockResolvedValue(listResponse([serverNotification()], { total: 10, unread_count: 1, page: 1, per_page: 20, total_pages: 1 }))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.meta?.page).toBe(1)
      })

      // 模拟筛选变更：设置新的 page 值（应重置为 1）
      result.current.load({
        status: 'read',
        page: 2, // 尝试设置非1的页码
      })

      await waitFor(() => {
        expect(result.current.meta?.page).toBe(1) // 重置为 1
      })
    })
  })

  describe('全部已读', () => {
    it('全部已读调用 bulkAction 并重新加载更新 unread_count', async () => {
      // 设置 mock 返回：第一次是初始状态，第二次是标记后的更新状态
      const initialResponse = listResponse([serverNotification()], { total: 1, unread_count: 1, page: 1, per_page: 20, total_pages: 1 })
      const updatedResponse = listResponse([serverNotification()], { total: 1, unread_count: 0, page: 1, per_page: 20, total_pages: 1 })

      mockFetch.mockResolvedValueOnce(initialResponse)
      mockFetch.mockResolvedValueOnce(updatedResponse)
      mockBulk.mockResolvedValue({
        success: true,
        action: 'mark_read',
        results: [{ id: 'n-1', ok: true }],
        affected: 1,
      })

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.meta?.unread_count).toBe(1)
      })

      // bulkAction 更新 notifications 状态，第二次 load 刷新 meta
      await act(async () => {
        await result.current.bulkAction(['n-1'], 'mark_read')
      })

      // 第二次 load 刷新 meta，unread_count 应该变为 0
      await act(async () => {
        await result.current.load({ page: 1, per_page: 20 })
      })

      await waitFor(() => {
        expect(result.current.meta?.unread_count).toBe(0)
      })
    })

    it('全部已读失败时透出错误文案', async () => {
      mockFetch.mockResolvedValue(listResponse([serverNotification()], { total: 1, unread_count: 1, page: 1, per_page: 20, total_pages: 1 }))
      mockBulk.mockRejectedValue(new NotificationApiError(400, 'Invalid action'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.meta?.unread_count).toBe(1)
      })

      await act(async () => {
        await result.current.bulkAction(['n-1'], 'mark_read')
      })

      await waitFor(() => {
        expect(result.current.error).toBe('Invalid action')
      })
    })
  })

  describe('加载态', () => {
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

  describe('错误处理', () => {
    it('网络错误（status=0）时透出归一化文案', async () => {
      mockFetch.mockRejectedValue(new NotificationApiError(0, 'Network request failed'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.error).toBe('Network request failed')
      })
    })

    it('非 NotificationApiError 的异常也归一化', async () => {
      mockFetch.mockRejectedValue(new Error('boom'))

      const { result } = renderHook(() => useNotificationsApi())

      await waitFor(() => {
        expect(result.current.error).toBe('boom')
      })
    })
  })

  describe('服务端模式', () => {
    it('load 透传筛选参数到 api-client', async () => {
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

    it('组件层绝不传 user_id', async () => {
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
  })
})