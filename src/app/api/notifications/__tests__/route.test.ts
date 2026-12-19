/**
 * R291-C · GET/POST /api/notifications 路由测试
 *
 * 只 mock 外部边界（DB 层 + JWT 校验），路由本身（认证判定、分页钳制、
 * 过滤归一化、body 校验、越权防护）走真实逻辑。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
  default: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  },
}))

vi.mock('@/lib/db/notifications', () => ({
  initializeNotificationsTable: vi.fn(async () => undefined),
  createNotification: vi.fn(async () => ({})),
  listNotifications: vi.fn(async () => ({ notifications: [], total: 0 })),
  getNotification: vi.fn(async () => null),
  markNotificationRead: vi.fn(async () => false),
  deleteNotification: vi.fn(async () => false),
  getNotificationStats: vi.fn(async () => ({ total: 0, unread: 0, by_type: {}, by_priority: {} })),
  isValidNotificationType: vi.fn(),
  isValidNotificationPriority: vi.fn(),
  isValidNotificationStatus: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({ valid: false })),
}))

import { GET, POST } from '../route'
import {
  listNotifications,
  createNotification,
  getNotificationStats,
  isValidNotificationType,
  isValidNotificationPriority,
  isValidNotificationStatus,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { NotificationPriority, NotificationStatus, NotificationType } from '@/types/notifications'

const mockedList = vi.mocked(listNotifications)
const mockedCreate = vi.mocked(createNotification)
const mockedStats = vi.mocked(getNotificationStats)
const mockedVerify = vi.mocked(verify)
const mockedValidType = vi.mocked(isValidNotificationType)
const mockedValidPriority = vi.mocked(isValidNotificationPriority)
const mockedValidStatus = vi.mocked(isValidNotificationStatus)

const USER = 'user-1'

const VALID_TYPES = new Set<string>(Object.values(NotificationType))
const VALID_PRIORITIES = new Set<string>(Object.values(NotificationPriority))
const VALID_STATUSES = new Set<string>(Object.values(NotificationStatus))

function makeNotification(overrides: Record<string, unknown> = {}) {
  return {
    id: 'n-1',
    user_id: USER,
    type: NotificationType.TASK_ASSIGNED,
    title: '标题',
    content: '内容',
    priority: NotificationPriority.NORMAL,
    status: NotificationStatus.UNREAD,
    metadata: {},
    created_at: '2026-12-19T00:00:00.000Z',
    updated_at: '2026-12-19T00:00:00.000Z',
    ...overrides,
  }
}

function getReq(url: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(url, { method: 'GET', headers })
}

function postReq(
  url: string,
  body: unknown,
  headers: Record<string, string> = {}
): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const AUTH = { authorization: `Bearer ${'t'.repeat(20)}` }

beforeEach(() => {
  vi.clearAllMocks()

  mockedValidType.mockImplementation((value): value is NotificationType =>
    typeof value === 'string' && VALID_TYPES.has(value)
  )
  mockedValidPriority.mockImplementation((value): value is NotificationPriority =>
    typeof value === 'string' && VALID_PRIORITIES.has(value)
  )
  mockedValidStatus.mockImplementation((value): value is NotificationStatus =>
    typeof value === 'string' && VALID_STATUSES.has(value)
  )

  mockedVerify.mockImplementation(async () => ({
    valid: true,
    payload: {
      sub: USER,
      email: 'u@example.com',
      role: 'user',
      type: 'user',
    },
  }))

  mockedList.mockResolvedValue({ notifications: [makeNotification()] as never, total: 1 })
  mockedStats.mockResolvedValue({
    total: 3,
    unread: 2,
    by_type: {},
    by_priority: {},
  })
  mockedCreate.mockResolvedValue(makeNotification() as never)
})

describe('GET /api/notifications', () => {
  it('返回列表与完整 meta', async () => {
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.notifications).toHaveLength(1)
    expect(data.meta).toEqual({
      total: 1,
      unread_count: 2,
      page: 1,
      per_page: 20,
      total_pages: 1,
    })
  })

  it('meta.total 来自 listNotifications 的 total（过滤后）', async () => {
    mockedList.mockResolvedValue({ notifications: [] as never, total: 45 })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    const data = await res.json()
    expect(data.meta.total).toBe(45)
    expect(data.meta.total_pages).toBe(3)
  })

  it('total_pages 向上取整', async () => {
    mockedList.mockResolvedValue({ notifications: [] as never, total: 21 })
    const res = await GET(getReq('http://localhost/api/notifications?per_page=10', AUTH))
    const data = await res.json()
    expect(data.meta.total_pages).toBe(3)
  })

  it('unread_count 取自 getNotificationStats().unread', async () => {
    mockedStats.mockResolvedValue({ total: 10, unread: 7, by_type: {}, by_priority: {} })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    const data = await res.json()
    expect(data.meta.unread_count).toBe(7)
  })

  it('统计接口异常时未读数降级为 0，列表仍 200', async () => {
    mockedStats.mockRejectedValue(new Error('stats boom'))
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.meta.unread_count).toBe(0)
  })

  it('默认分页参数：page=1、per_page=20、offset=0', async () => {
    await GET(getReq('http://localhost/api/notifications', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 20, offset: 0 })
    )
  })

  it('per_page 超过上限被钳制到 API_MAX_LIMIT(1000)', async () => {
    await GET(getReq('http://localhost/api/notifications?per_page=99999', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 1000 })
    )
  })

  it('非法 per_page 回退默认值 20（不 400）', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?per_page=abc', AUTH))
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 20 })
    )
  })

  it('page 参与 offset 计算（page=3, per_page=10 → offset=20）', async () => {
    await GET(getReq('http://localhost/api/notifications?page=3&per_page=10', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 10, offset: 20 })
    )
  })

  it('显式 offset 透传给 DB 层', async () => {
    await GET(getReq('http://localhost/api/notifications?offset=55', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ offset: 55 })
    )
  })

  it('offset 超过上限被钳制到 API_MAX_OFFSET(100000)', async () => {
    await GET(getReq('http://localhost/api/notifications?offset=99999999', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ offset: 100000 })
    )
  })

  it('status / type / priority 过滤透传给 DB 层', async () => {
    await GET(
      getReq(
        'http://localhost/api/notifications?status=unread&type=task_assigned&priority=high',
        AUTH
      )
    )
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: 'unread',
        type: 'task_assigned',
        priority: 'high',
      })
    )
  })

  it('非法枚举过滤值被忽略（不报错、不透传）', async () => {
    const res = await GET(
      getReq(
        'http://localhost/api/notifications?status=bogus&type=nope&priority=whatever',
        AUTH
      )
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

  it('search 透传给 DB 层（trim 后）', async () => {
    await GET(getReq('http://localhost/api/notifications?search=%20report%20', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ search: 'report' })
    )
  })

  it('空 search 不透传', async () => {
    await GET(getReq('http://localhost/api/notifications?search=%20%20', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ search: undefined })
    )
  })

  it('无 token → 401', async () => {
    const res = await GET(getReq('http://localhost/api/notifications'))
    expect(res.status).toBe(401)
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('token 无效 → 401', async () => {
    mockedVerify.mockResolvedValue({ valid: false })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    expect(res.status).toBe(401)
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('agent token（无 sub）→ 403', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    expect(res.status).toBe(403)
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('cookie 认证可用（auth_token）', async () => {
    const req = new NextRequest('http://localhost/api/notifications', {
      headers: { cookie: `auth_token=${'c'.repeat(20)}` },
    })
    const res = await GET(req)
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(USER, expect.anything())
  })

  it('数据库异常 → 500 { error: Internal server error }', async () => {
    mockedList.mockRejectedValue(new Error('db down'))
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data).toEqual({ error: 'Internal server error' })
  })
})

describe('POST /api/notifications', () => {
  const validBody = {
    type: NotificationType.TASK_ASSIGNED,
    title: '新任务',
    content: '你被分配了一个任务',
  }

  it('创建成功 → 201 且返回 Notification 对象本身', async () => {
    const res = await POST(postReq('http://localhost/api/notifications', validBody, AUTH))
    const data = await res.json()
    expect(res.status).toBe(201)
    expect(data.id).toBe('n-1')
    expect(data.title).toBe('标题')
  })

  it('忽略请求体里的 user_id，DB 层收到的是令牌主体', async () => {
    await POST(
      postReq(
        'http://localhost/api/notifications',
        { ...validBody, user_id: 'attacker' },
        AUTH
      )
    )
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: USER })
    )
  })

  it('缺 token → 401', async () => {
    const res = await POST(postReq('http://localhost/api/notifications', validBody))
    expect(res.status).toBe(401)
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('token 无效 → 401', async () => {
    mockedVerify.mockResolvedValue({ valid: false })
    const res = await POST(postReq('http://localhost/api/notifications', validBody, AUTH))
    expect(res.status).toBe(401)
  })

  it('agent token → 403', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })
    const res = await POST(postReq('http://localhost/api/notifications', validBody, AUTH))
    expect(res.status).toBe(403)
  })

  it('非法 type → 400 且错误信息指明 type', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, type: 'nope' }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('type')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('缺 type → 400 指明 type', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { title: 'x', content: 'y' }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('type')
  })

  it('空 title → 400 指明 title', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, title: '   ' }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('title')
  })

  it('title 非字符串 → 400 指明 title', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, title: 123 }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('title')
  })

  it('content 非字符串 → 400 指明 content', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, content: { a: 1 } }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('content')
  })

  it('缺 content → 视为空串，创建成功', async () => {
    const res = await POST(
      postReq(
        'http://localhost/api/notifications',
        { type: NotificationType.TASK_ASSIGNED, title: '只有标题' },
        AUTH
      )
    )
    expect(res.status).toBe(201)
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ content: '' })
    )
  })

  it('非法 priority → 400 指明 priority', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, priority: 'super' }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('priority')
  })

  it('metadata 非对象 → 400 指明 metadata', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, metadata: 'x' }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
  })

  it('metadata 数组 → 400 指明 metadata', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, metadata: [1, 2] }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
  })

  it('group_id 非字符串 → 400 指明 group_id', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, group_id: 5 }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('group_id')
  })

  it('related_id 非字符串 → 400 指明 related_id', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, related_id: true }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('related_id')
  })

  it('related_type 非字符串 → 400 指明 related_type', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, related_type: [] }, AUTH)
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('related_type')
  })

  it('非法 JSON body → 400', async () => {
    const res = await POST(postReq('http://localhost/api/notifications', '{not json', AUTH))
    expect(res.status).toBe(400)
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('数据库异常 → 500 { error: Internal server error }', async () => {
    mockedCreate.mockRejectedValue(new Error('db down'))
    const res = await POST(postReq('http://localhost/api/notifications', validBody, AUTH))
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data).toEqual({ error: 'Internal server error' })
  })
})
