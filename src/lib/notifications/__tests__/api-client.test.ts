/**
 * R300-C —— 通知 API 客户端层测试
 *
 * 覆盖：
 * - 每个方法的 URL / method / body / headers（credentials: 'include'、Content-Type）
 * - 2xx 解析结果
 * - 4xx / 5xx 抛 NotificationApiError 且 status 正确
 * - fetch reject（网络异常）被归一化成 NotificationApiError（status = 0）
 * - 批量接口的 ids 与 action 原样透传（不夹带 user_id）
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

import {
  fetchNotifications,
  createNotification,
  updateNotification,
  deleteNotification,
  bulkNotificationAction,
  NotificationApiError,
} from '../api-client'
import {
  NotificationPriority,
  NotificationStatus,
  NotificationType,
} from '@/types/notifications'
import type { Notification } from '@/types/notifications'

const fetchMock = vi.fn()

/** 构造一个最小可用的 Notification 对象。 */
function makeNotification(over: Partial<Notification> = {}): Notification {
  return {
    id: 'n-1',
    user_id: 'u-1',
    type: NotificationType.TASK_ASSIGNED,
    title: '标题',
    content: '正文',
    priority: NotificationPriority.NORMAL,
    status: NotificationStatus.UNREAD,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...over,
  }
}

/** 构造一个 Response 替身。 */
function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** 取出发起调用时的第 0 个参数（url, init）。 */
function callArgs(index = 0): [string, RequestInit] {
  const args = fetchMock.mock.calls[index]
  expect(args, 'fetch 应被调用').toBeDefined()
  const [url, init] = args as [string, RequestInit]
  return [url, init]
}

// ============================================================================
// fetchNotifications
// ============================================================================

describe('fetchNotifications', () => {
  it('GET /api/notifications，无参数时不带 query string', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        notifications: [makeNotification()],
        meta: {
          total: 1,
          unread_count: 1,
          page: 1,
          per_page: 20,
          total_pages: 1,
        },
      })
    )

    const result = await fetchNotifications()

    const [url, init] = callArgs()
    expect(url).toBe('/api/notifications')
    expect(init.method).toBe('GET')
    expect(init.credentials).toBe('include')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    )
    expect(init.body).toBeUndefined()

    expect(result.notifications).toHaveLength(1)
    expect(result.notifications[0].id).toBe('n-1')
    expect(result.meta.total).toBe(1)
    expect(result.meta.unread_count).toBe(1)
  })

  it('分页/过滤参数原样透传到 query string', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        notifications: [],
        meta: {
          total: 0,
          unread_count: 0,
          page: 3,
          per_page: 5,
          total_pages: 0,
        },
      })
    )

    await fetchNotifications({
      page: 3,
      per_page: 5,
      offset: 10,
      status: NotificationStatus.UNREAD,
      type: NotificationType.TASK_ASSIGNED,
      priority: NotificationPriority.HIGH,
      search: 'deploy',
    })

    const [url] = callArgs()
    const parsed = new URL(url, 'http://localhost')
    expect(parsed.pathname).toBe('/api/notifications')
    expect(parsed.searchParams.get('page')).toBe('3')
    expect(parsed.searchParams.get('per_page')).toBe('5')
    expect(parsed.searchParams.get('offset')).toBe('10')
    expect(parsed.searchParams.get('status')).toBe('unread')
    expect(parsed.searchParams.get('type')).toBe('task_assigned')
    expect(parsed.searchParams.get('priority')).toBe('high')
    expect(parsed.searchParams.get('search')).toBe('deploy')
  })

  it('未传的参数不会出现在 query string 里', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        notifications: [],
        meta: {
          total: 0,
          unread_count: 0,
          page: 1,
          per_page: 20,
          total_pages: 0,
        },
      })
    )

    await fetchNotifications({ page: 2 })

    const [url] = callArgs()
    const parsed = new URL(url, 'http://localhost')
    expect(parsed.searchParams.get('page')).toBe('2')
    expect(parsed.searchParams.has('per_page')).toBe(false)
    expect(parsed.searchParams.has('status')).toBe(false)
    expect(parsed.searchParams.has('search')).toBe(false)
  })

  it('401 抛 NotificationApiError 且 status 正确', async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { error: 'Invalid token' }))

    await expect(fetchNotifications()).rejects.toBeInstanceOf(
      NotificationApiError
    )

    try {
      await fetchNotifications()
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError).toBeInstanceOf(NotificationApiError)
      expect(apiError.status).toBe(401)
      expect(apiError.error).toBe('Invalid token')
      expect(apiError.message).toBe('Invalid token')
      expect(apiError.isNetworkError).toBe(false)
    }
  })

  it('500 抛 NotificationApiError 且 status 正确', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(500, { error: 'Internal server error' })
    )

    try {
      await fetchNotifications()
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError).toBeInstanceOf(NotificationApiError)
      expect(apiError.status).toBe(500)
      expect(apiError.error).toBe('Internal server error')
    }
  })
})

// ============================================================================
// createNotification
// ============================================================================

describe('createNotification', () => {
  it('POST /api/notifications，body 不含 user_id，headers 正确', async () => {
    const created = makeNotification({ id: 'n-new', title: '新通知' })
    fetchMock.mockResolvedValue(jsonResponse(201, created))

    const result = await createNotification({
      type: NotificationType.TASK_ASSIGNED,
      title: '新通知',
      content: '正文',
      priority: NotificationPriority.HIGH,
      metadata: { source: 'test' },
    })

    const [url, init] = callArgs()
    expect(url).toBe('/api/notifications')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    )

    const body = JSON.parse(init.body as string) as Record<string, unknown>
    expect(body.type).toBe('task_assigned')
    expect(body.title).toBe('新通知')
    expect(body.content).toBe('正文')
    expect(body.priority).toBe('high')
    expect(body.metadata).toEqual({ source: 'test' })
    expect(Object.prototype.hasOwnProperty.call(body, 'user_id')).toBe(false)

    expect(result.id).toBe('n-new')
    expect(result.title).toBe('新通知')
  })

  it('400 抛 NotificationApiError 且 status 正确', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, { error: 'Invalid value for field: title' })
    )

    try {
      await createNotification({
        type: NotificationType.TASK_ASSIGNED,
        title: '',
        content: '',
      })
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError).toBeInstanceOf(NotificationApiError)
      expect(apiError.status).toBe(400)
      expect(apiError.error).toBe('Invalid value for field: title')
    }
  })
})

// ============================================================================
// updateNotification
// ============================================================================

describe('updateNotification', () => {
  it('PATCH /api/notifications/[id]，body 为 updates 且不含 user_id', async () => {
    const updated = makeNotification({
      id: 'n-9',
      status: NotificationStatus.READ,
      read_at: '2026-12-02T00:00:00.000Z',
    })
    fetchMock.mockResolvedValue(jsonResponse(200, updated))

    const result = await updateNotification('n-9', {
      status: NotificationStatus.READ,
    })

    const [url, init] = callArgs()
    expect(url).toBe('/api/notifications/n-9')
    expect(init.method).toBe('PATCH')
    expect(init.credentials).toBe('include')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    )

    const body = JSON.parse(init.body as string) as Record<string, unknown>
    expect(body).toEqual({ status: 'read' })
    expect(Object.prototype.hasOwnProperty.call(body, 'user_id')).toBe(false)

    expect(result.status).toBe('read')
    expect(result.read_at).toBe('2026-12-02T00:00:00.000Z')
  })

  it('id 会被 URL 编码', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, makeNotification()))

    await updateNotification('a b/c', { title: 'x' })

    const [url] = callArgs()
    expect(url).toBe('/api/notifications/a%20b%2Fc')
  })

  it('404 抛 NotificationApiError 且 status 正确', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(404, { error: 'Notification not found' })
    )

    try {
      await updateNotification('missing', { title: 'x' })
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError).toBeInstanceOf(NotificationApiError)
      expect(apiError.status).toBe(404)
      expect(apiError.error).toBe('Notification not found')
    }
  })
})

// ============================================================================
// deleteNotification
// ============================================================================

describe('deleteNotification', () => {
  it('DELETE /api/notifications/[id]，无 body，headers 正确', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, { success: true }))

    const result = await deleteNotification('n-7')

    const [url, init] = callArgs()
    expect(url).toBe('/api/notifications/n-7')
    expect(init.method).toBe('DELETE')
    expect(init.credentials).toBe('include')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    )
    expect(init.body).toBeUndefined()

    expect(result).toEqual({ success: true })
  })

  it('404 抛 NotificationApiError 且 status 正确', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(404, { error: 'Notification not found' })
    )

    try {
      await deleteNotification('missing')
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError).toBeInstanceOf(NotificationApiError)
      expect(apiError.status).toBe(404)
      expect(apiError.error).toBe('Notification not found')
    }
  })
})

// ============================================================================
// bulkNotificationAction
// ============================================================================

describe('bulkNotificationAction', () => {
  it('POST /api/notifications/bulk，ids 与 action 原样透传且不夹带 user_id', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        action: 'mark_read',
        results: [
          { id: 'a', ok: true },
          { id: 'b', ok: false },
        ],
        affected: 1,
      })
    )

    const ids = ['a', 'b']
    const result = await bulkNotificationAction(ids, 'mark_read')

    const [url, init] = callArgs()
    expect(url).toBe('/api/notifications/bulk')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('include')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json'
    )

    const body = JSON.parse(init.body as string) as Record<string, unknown>
    expect(body.notification_ids).toEqual(['a', 'b'])
    expect(body.action).toBe('mark_read')
    expect(Object.prototype.hasOwnProperty.call(body, 'user_id')).toBe(false)
    expect(Object.keys(body).sort()).toEqual(['action', 'notification_ids'])

    expect(result.success).toBe(true)
    expect(result.action).toBe('mark_read')
    expect(result.affected).toBe(1)
    expect(result.results).toEqual([
      { id: 'a', ok: true },
      { id: 'b', ok: false },
    ])
  })

  it('四种 action 均原样透传', async () => {
    const actions = ['mark_read', 'mark_unread', 'archive', 'delete'] as const

    for (const action of actions) {
      fetchMock.mockResolvedValue(
        jsonResponse(200, {
          success: true,
          action,
          results: [],
          affected: 0,
        })
      )

      await bulkNotificationAction(['x'], action)

      const [, init] = callArgs(fetchMock.mock.calls.length - 1)
      const body = JSON.parse(init.body as string) as Record<string, unknown>
      expect(body.action).toBe(action)
      expect(body.notification_ids).toEqual(['x'])
    }
  })

  it('ids 顺序与重复项不被本地改写', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        action: 'archive',
        results: [],
        affected: 0,
      })
    )

    await bulkNotificationAction(['b', 'a', 'b'], 'archive')

    const [, init] = callArgs()
    const body = JSON.parse(init.body as string) as Record<string, unknown>
    expect(body.notification_ids).toEqual(['b', 'a', 'b'])
  })

  it('400 抛 NotificationApiError 且 status 正确', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(400, { error: 'Invalid value for field: action' })
    )

    try {
      await bulkNotificationAction(['a'], 'mark_read')
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError).toBeInstanceOf(NotificationApiError)
      expect(apiError.status).toBe(400)
      expect(apiError.error).toBe('Invalid value for field: action')
    }
  })
})

// ============================================================================
// 网络异常归一化
// ============================================================================

describe('网络异常归一化', () => {
  const cases: Array<[string, () => Promise<unknown>]> = [
    ['fetchNotifications', () => fetchNotifications()],
    [
      'createNotification',
      () =>
        createNotification({
          type: NotificationType.TASK_ASSIGNED,
          title: 't',
          content: 'c',
        }),
    ],
    ['updateNotification', () => updateNotification('n-1', { title: 't' })],
    ['deleteNotification', () => deleteNotification('n-1')],
    ['bulkNotificationAction', () => bulkNotificationAction(['n-1'], 'delete')],
  ]

  it('每个方法的 fetch reject 都被归一化成 NotificationApiError（status 0）', async () => {
    for (const [name, run] of cases) {
      fetchMock.mockReset()
      fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

      let caught: unknown
      try {
        await run()
      } catch (error) {
        caught = error
      }

      expect(caught, `${name} 应当抛出异常`).toBeInstanceOf(
        NotificationApiError
      )
      const apiError = caught as NotificationApiError
      expect(apiError.status, `${name} status`).toBe(0)
      expect(apiError.error).toBe('Network request failed')
      expect(apiError.isNetworkError).toBe(true)
      // 原始异常类型不泄漏到外层
      expect(apiError).not.toBeInstanceOf(TypeError)
      expect(apiError.name).toBe('NotificationApiError')
      // 但仍保留在 cause 里供诊断
      expect(apiError.cause).toBeInstanceOf(TypeError)
    }
  })

  it('2xx 但响应体不是合法 JSON 时也归一化成 NotificationApiError', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => 'not-json{',
    } as unknown as Response)

    try {
      await fetchNotifications()
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError).toBeInstanceOf(NotificationApiError)
      expect(apiError.status).toBe(0)
      expect(apiError.isNetworkError).toBe(true)
    }
  })

  it('非 2xx 且响应体无 error 字段时使用兜底文案', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ message: 'nope' }),
    } as unknown as Response)

    try {
      await fetchNotifications()
      expect.unreachable('应当抛出 NotificationApiError')
    } catch (error) {
      const apiError = error as NotificationApiError
      expect(apiError.status).toBe(503)
      expect(apiError.error).toBe(
        'Notification API request failed with status 503'
      )
    }
  })
})
