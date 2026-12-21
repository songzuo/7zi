/**
 * R301-B · GET/POST /api/notifications 方法级契约测试
 *
 * 只 mock 两个外部边界：
 *   - '@/lib/db/notifications' —— 只覆盖数据函数（list/create/stats），保留真实
 *     isValidNotificationType / isValidNotificationPriority / isValidNotificationStatus
 *     校验实现（importOriginal 展开）。
 *   - '@/lib/auth/jwt' —— verify。
 *
 * 路由内部逻辑（鉴权口径、分页钳制、枚举归一化、body 校验、user_id 越权防护）全真跑。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/db/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/notifications')>()
  return {
    ...actual,
    listNotifications: vi.fn(async () => ({ notifications: [], total: 0 })),
    createNotification: vi.fn(async () => ({})),
    getNotificationStats: vi.fn(async () => ({
      total: 0,
      unread: 0,
      by_type: {},
      by_priority: {},
    })),
  }
})

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({ valid: false })),
}))

import { GET, POST } from '../route'
import {
  listNotifications,
  createNotification,
  getNotificationStats,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { API_MAX_LIMIT } from '@/lib/api/pagination'
import {
  NotificationPriority,
  NotificationStatus,
  NotificationType,
} from '@/types/notifications'

const mockedList = vi.mocked(listNotifications)
const mockedCreate = vi.mocked(createNotification)
const mockedStats = vi.mocked(getNotificationStats)
const mockedVerify = vi.mocked(verify)

const USER = 'user-token-subject'
const OTHER_USER = 'attacker-user-id'

function authRequest(url: string, init?: RequestInit) {
  return new NextRequest(new URL(url, 'http://localhost:3000'), {
    ...init,
    headers: {
      Authorization: 'Bearer valid-token',
      ...(init?.headers as Record<string, string> | undefined),
    },
  })
}

function jsonRequest(url: string, body: unknown) {
  return authRequest(url, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('R301-B contract · GET /api/notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: {
        sub: USER,
        email: 'u@example.com',
        role: 'user',
        type: 'user',
      },
    })
    mockedList.mockResolvedValue({ notifications: [], total: 0 })
    mockedStats.mockResolvedValue({ total: 0, unread: 0, by_type: {}, by_priority: {} })
  })

  it('默认分页为 page=1 / per_page=20，offset=0', async () => {
    const res = await GET(authRequest('/api/notifications'))
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledTimes(1)
    expect(mockedList).toHaveBeenCalledWith(USER, {
      limit: 20,
      offset: 0,
      status: undefined,
      type: undefined,
      priority: undefined,
      search: undefined,
    })
    const body = await res.json()
    expect(body.meta).toEqual({
      total: 0,
      unread_count: 0,
      page: 1,
      per_page: 20,
      total_pages: 0,
    })
  })

  it('page + per_page 推导 offset=(page-1)*per_page', async () => {
    const res = await GET(authRequest('/api/notifications?page=3&per_page=10'))
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 10, offset: 20 })
    )
    const body = await res.json()
    expect(body.meta.page).toBe(3)
    expect(body.meta.per_page).toBe(10)
  })

  it('显式 offset 优先于 page 推导值', async () => {
    await GET(authRequest('/api/notifications?page=4&per_page=10&offset=7'))
    expect(mockedList).toHaveBeenCalledWith(USER, expect.objectContaining({ offset: 7 }))
  })

  it('非法 per_page 回退到默认值 20', async () => {
    await GET(authRequest('/api/notifications?per_page=abc'))
    expect(mockedList).toHaveBeenCalledWith(USER, expect.objectContaining({ limit: 20 }))
  })

  it('超上限 per_page 被钳制到 API_MAX_LIMIT(1000)', async () => {
    await GET(authRequest('/api/notifications?per_page=999999'))
    expect(mockedList).toHaveBeenCalledWith(USER, expect.objectContaining({ limit: API_MAX_LIMIT }))
  })

  it('非法 status/type/priority 枚举被忽略（不 400，参数为 undefined）', async () => {
    const res = await GET(
      authRequest('/api/notifications?status=bogus&type=bogus&priority=bogus')
    )
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: undefined,
        type: undefined,
        priority: undefined,
      })
    )
  })

  it('合法枚举透传给 DB 层', async () => {
    await GET(
      authRequest(
        `/api/notifications?status=${NotificationStatus.READ}&type=${NotificationType.TASK_ASSIGNED}&priority=${NotificationPriority.HIGH}`
      )
    )
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: NotificationStatus.READ,
        type: NotificationType.TASK_ASSIGNED,
        priority: NotificationPriority.HIGH,
      })
    )
  })

  it('search 透传并 trim', async () => {
    await GET(authRequest('/api/notifications?search=%20%20hello%20world%20'))
    expect(mockedList).toHaveBeenCalledWith(USER, expect.objectContaining({ search: 'hello world' }))
  })

  it('空白 search 被视为未传（undefined）', async () => {
    await GET(authRequest('/api/notifications?search=%20%20'))
    expect(mockedList).toHaveBeenCalledWith(USER, expect.objectContaining({ search: undefined }))
  })

  it('unread_count 来自 stats.unread', async () => {
    mockedStats.mockResolvedValue({
      total: 12,
      unread: 5,
      by_type: {},
      by_priority: {},
    })
    mockedList.mockResolvedValue({ notifications: [], total: 42 })
    const res = await GET(authRequest('/api/notifications'))
    const body = await res.json()
    expect(body.meta.unread_count).toBe(5)
    expect(body.meta.total).toBe(42)
    expect(body.meta.total_pages).toBe(3)
  })
})

describe('R301-B contract · POST /api/notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: {
        sub: USER,
        email: 'u@example.com',
        role: 'user',
        type: 'user',
      },
    })
    mockedCreate.mockResolvedValue({
      id: 'n-created',
      user_id: USER,
      type: NotificationType.TASK_ASSIGNED,
      title: '标题',
      content: '内容',
      priority: NotificationPriority.NORMAL,
      status: NotificationStatus.UNREAD,
      metadata: {},
      created_at: '2026-12-21T00:00:00.000Z',
      updated_at: '2026-12-21T00:00:00.000Z',
    } as never)
  })

  it('非法 JSON → 400 且文案明确', async () => {
    const req = authRequest('/api/notifications', {
      method: 'POST',
      body: '{not-json',
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'Invalid request body: body must be valid JSON',
    })
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('缺 title → 400，错误文案指明字段 title', async () => {
    const res = await POST(jsonRequest('/api/notifications', { type: NotificationType.TASK_ASSIGNED }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: title' })
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('非法 type → 400，错误文案指明字段 type', async () => {
    const res = await POST(jsonRequest('/api/notifications', { type: 'not-a-type', title: 't' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: type' })
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('非法 priority → 400，错误文案指明字段 priority', async () => {
    const res = await POST(
      jsonRequest('/api/notifications', {
        type: NotificationType.TASK_ASSIGNED,
        title: 't',
        priority: 'super-high',
      })
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: priority' })
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('body 里的 user_id 被忽略：DB 层收到令牌主体', async () => {
    await POST(
      jsonRequest('/api/notifications', {
        type: NotificationType.TASK_ASSIGNED,
        title: '标题',
        content: '内容',
        user_id: OTHER_USER,
      })
    )
    expect(mockedCreate).toHaveBeenCalledTimes(1)
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: USER, title: '标题', content: '内容' })
    )
    const arg = mockedCreate.mock.calls[0][0] as Record<string, unknown>
    expect(arg.user_id).not.toBe(OTHER_USER)
  })

  it('创建成功 → 201 并返回通知对象', async () => {
    const res = await POST(
      jsonRequest('/api/notifications', {
        type: NotificationType.TASK_ASSIGNED,
        title: '标题',
        content: '内容',
      })
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({ id: 'n-created', user_id: USER, title: '标题' })
  })
})
