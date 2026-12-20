/**
 * R299-C · /api/notifications 路由边界 / 回归测试
 *
 * 与既有 `src/app/api/notifications/__tests__/route.test.ts` /
 * `src/app/api/notifications/[id]/__tests__/route.test.ts` 的分工：
 * 那两个文件覆盖「正常路径 + 常规错误」，本文件专门钉住**边界**：
 * - GET 分页参数非法（page=0 / per_page=-1 / 超大值 / 非数字）→ 回退默认值，不 400
 * - GET 非法枚举过滤值 → 被忽略，不报错、不 400
 * - GET 认证路径：无令牌 401 / 无效令牌 401 / agent 令牌 403
 * - POST body 校验（缺 type / title 空 / metadata 是数组 …）→ 400
 * - POST body 里的 user_id 被忽略（以令牌主体为准）
 * - **[id] GET/PATCH/DELETE 访问不属于自己的通知 → 404**（最重要的一条防越权回归）
 * - [id] PATCH 非法 JSON → 400
 *
 * 只 mock 外部边界（DB 层 + JWT 校验 + logger），路由本身走真实逻辑。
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
  updateNotification: vi.fn(async () => null),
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
import { GET as GET_ONE, PATCH as PATCH_ONE, DELETE as DELETE_ONE } from '../[id]/route'
import {
  listNotifications,
  createNotification,
  getNotification,
  updateNotification,
  deleteNotification,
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
const mockedGetOne = vi.mocked(getNotification)
const mockedUpdate = vi.mocked(updateNotification)
const mockedDelete = vi.mocked(deleteNotification)
const mockedVerify = vi.mocked(verify)
const mockedValidType = vi.mocked(isValidNotificationType)
const mockedValidPriority = vi.mocked(isValidNotificationPriority)
const mockedValidStatus = vi.mocked(isValidNotificationStatus)

const USER = 'user-1'
const OTHER_USER = 'user-2'
const NOTIF_ID = 'n-1'

const VALID_TYPES = new Set<string>(Object.values(NotificationType))
const VALID_PRIORITIES = new Set<string>(Object.values(NotificationPriority))
const VALID_STATUSES = new Set<string>(Object.values(NotificationStatus))

function makeNotification(overrides: Record<string, unknown> = {}) {
  return {
    id: NOTIF_ID,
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

  mockedList.mockResolvedValue({ notifications: [] as never, total: 0 })
  mockedStats.mockResolvedValue({ total: 0, unread: 0, by_type: {}, by_priority: {} })
  mockedCreate.mockResolvedValue(makeNotification() as never)
})

// ============================================================================
// GET —— 分页参数边界
// ============================================================================

describe('GET /api/notifications 分页边界', () => {
  it('page=0 → 回退默认 page=1（offset=0），不 400', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?page=0', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.page).toBe(1)
    expect(data.meta.per_page).toBe(20)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 20, offset: 0 })
    )
  })

  it('page=0&per_page=10 → offset 回退为 0（不是 -10）', async () => {
    await GET(getReq('http://localhost/api/notifications?page=0&per_page=10', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 10, offset: 0 })
    )
  })

  it('page=-5 → 回退默认 page=1，不 400', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?page=-5', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.page).toBe(1)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 20, offset: 0 })
    )
  })

  it('per_page=-1 → 被钳制到下界 1（不 400、不回退默认）', async () => {
    // 真实行为：parseBoundedIntParam 对**有限数值**只做钳制（min=1），
    // 只有非数字才回退 defaultValue。见报告《需裁决项》第 1 条。
    const res = await GET(getReq('http://localhost/api/notifications?per_page=-1', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.per_page).toBe(1)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 1 })
    )
  })

  it('per_page=0 → 被钳制到下界 1（不 400）', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?per_page=0', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.per_page).toBe(1)
  })

  it('per_page=999999 → 钳制到上限 1000，不 400', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?per_page=999999', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.per_page).toBe(1000)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 1000 })
    )
  })

  it('per_page=abc（非数字）→ 回退默认 20，不 400', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?per_page=abc', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.per_page).toBe(20)
  })

  it('per_page=10abc（尾随垃圾）→ 按非数字处理，回退默认 20', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?per_page=10abc', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.per_page).toBe(20)
  })

  it('per_page=（空串）→ 回退默认 20', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?per_page=', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.per_page).toBe(20)
  })

  it('per_page=12.7 → 向零截断为 12', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?per_page=12.7', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.per_page).toBe(12)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ limit: 12 })
    )
  })

  it('page 超大值 → 被钳制到 100000（不 400、不溢出）', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?page=99999999', AUTH))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.meta.page).toBe(100000)
  })

  it('offset=-1 → 钳制到 0，不 400', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?offset=-1', AUTH))
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ offset: 0 })
    )
  })

  it('offset 非数字 → 回退 0，不 400', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?offset=xyz', AUTH))
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ offset: 0 })
    )
  })

  it('offset 超大值 → 钳制到 100000，不 400', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?offset=999999999', AUTH))
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ offset: 100000 })
    )
  })

  it('显式 offset 优先于 page 推导（page=3&offset=55 → offset=55）', async () => {
    await GET(getReq('http://localhost/api/notifications?page=3&offset=55', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ offset: 55 })
    )
  })

  it('per_page 非法 + page 合法 → 不 400，正常返回列表', async () => {
    mockedList.mockResolvedValue({ notifications: [makeNotification()] as never, total: 1 })
    const res = await GET(
      getReq('http://localhost/api/notifications?page=2&per_page=-9&status=???', AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.notifications).toHaveLength(1)
    expect(data.meta.page).toBe(2)
    expect(data.meta.per_page).toBe(1)
  })
})

// ============================================================================
// GET —— 非法枚举过滤值
// ============================================================================

describe('GET /api/notifications 非法枚举过滤值', () => {
  it('status/type/priority 乱填 → 全部被忽略（200，不透传给 DB 层）', async () => {
    const res = await GET(
      getReq(
        'http://localhost/api/notifications?status=bogus&type=nope&priority=whatever',
        AUTH
      )
    )
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.notifications).toBeDefined()
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: undefined,
        type: undefined,
        priority: undefined,
      })
    )
  })

  it('部分非法部分合法 → 只忽略非法的那个', async () => {
    await GET(
      getReq('http://localhost/api/notifications?status=read&type=nope&priority=high', AUTH)
    )
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({
        status: 'read',
        type: undefined,
        priority: 'high',
      })
    )
  })

  it('枚举值大小写不同 → 视为非法并忽略', async () => {
    const res = await GET(getReq('http://localhost/api/notifications?status=READ', AUTH))
    expect(res.status).toBe(200)
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ status: undefined })
    )
  })

  it('search 前后空白被 trim，非空才透传', async () => {
    await GET(getReq('http://localhost/api/notifications?search=%20%20report%20%20', AUTH))
    expect(mockedList).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ search: 'report' })
    )
  })
})

// ============================================================================
// GET —— 认证路径
// ============================================================================

describe('GET /api/notifications 认证边界', () => {
  it('完全无认证头 → 401 { error: Authorization required }', async () => {
    const res = await GET(getReq('http://localhost/api/notifications'))
    const data = await res.json()

    expect(res.status).toBe(401)
    expect(data).toEqual({ error: 'Authorization required' })
    expect(mockedList).not.toHaveBeenCalled()
    expect(mockedStats).not.toHaveBeenCalled()
  })

  it('空 Bearer 令牌 → 401', async () => {
    const res = await GET(
      getReq('http://localhost/api/notifications', { authorization: 'Bearer ' })
    )
    expect(res.status).toBe(401)
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('非 Bearer 认证头（Basic）→ 落到 cookie 分支 → 无 cookie → 401', async () => {
    const res = await GET(
      getReq('http://localhost/api/notifications', { authorization: 'Basic abcdef' })
    )
    expect(res.status).toBe(401)
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('令牌无效 → 401 { error: Invalid token }', async () => {
    mockedVerify.mockResolvedValue({ valid: false })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    const data = await res.json()

    expect(res.status).toBe(401)
    expect(data).toEqual({ error: 'Invalid token' })
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('令牌有效但 payload 缺失 → 401', async () => {
    mockedVerify.mockResolvedValue({ valid: true })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    expect(res.status).toBe(401)
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('agent 令牌（type=agent）→ 403', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    const data = await res.json()

    expect(res.status).toBe(403)
    expect(data).toEqual({ error: 'Token is not associated with a user' })
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('agent 令牌即使带 sub 也 → 403（type=agent 一律拒绝）', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: 'agent-1', email: '', role: 'agent', type: 'agent' },
    })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    expect(res.status).toBe(403)
    expect(mockedList).not.toHaveBeenCalled()
  })

  it('非 agent 令牌但 sub 为空 → 403', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'user', type: 'user' },
    })
    const res = await GET(getReq('http://localhost/api/notifications', AUTH))
    expect(res.status).toBe(403)
    expect(mockedList).not.toHaveBeenCalled()
  })
})

// ============================================================================
// POST —— body 校验边界
// ============================================================================

describe('POST /api/notifications body 校验边界', () => {
  const validBody = {
    type: NotificationType.TASK_ASSIGNED,
    title: '新任务',
    content: '你被分配了一个任务',
  }

  it('缺 type → 400 且错误指明 type', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { title: 'x', content: 'y' }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('type')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('type 为空串 → 400 指明 type', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, type: '' }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('type')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('title 为空串 → 400 指明 title', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, title: '' }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('title')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('title 只有空白 → 400 指明 title', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, title: '  \t ' }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('title')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('title 为 null → 400 指明 title', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, title: null }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('title')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('metadata 是数组 → 400 指明 metadata', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, metadata: [1, 2] }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('metadata 是数组（空数组）→ 400 指明 metadata', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, metadata: [] }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('metadata 为数字 → 400 指明 metadata', async () => {
    const res = await POST(
      postReq('http://localhost/api/notifications', { ...validBody, metadata: 42 }, AUTH)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('body 是数组 → 400 指明 body', async () => {
    const res = await POST(postReq('http://localhost/api/notifications', [1, 2, 3], AUTH))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('body')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('body 是 null → 400 指明 body', async () => {
    const res = await POST(postReq('http://localhost/api/notifications', null, AUTH))
    expect(res.status).toBe(400)
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('非法 JSON → 400 且错误信息提到 JSON', async () => {
    const res = await POST(postReq('http://localhost/api/notifications', '{not json', AUTH))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('JSON')
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('body 里的 user_id 被忽略 —— DB 层收到的是令牌主体', async () => {
    await POST(
      postReq(
        'http://localhost/api/notifications',
        { ...validBody, user_id: OTHER_USER },
        AUTH
      )
    )
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: USER })
    )
    const input = mockedCreate.mock.calls[0][0] as unknown as Record<string, unknown>
    expect(input.user_id).not.toBe(OTHER_USER)
  })

  it('body 里的 user_id 即使是本用户也不影响其它字段', async () => {
    await POST(
      postReq(
        'http://localhost/api/notifications',
        { ...validBody, user_id: USER, title: '标题甲' },
        AUTH
      )
    )
    expect(mockedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: USER, title: '标题甲' })
    )
  })

  it('无令牌 → 401（不查库）', async () => {
    const res = await POST(postReq('http://localhost/api/notifications', validBody))
    expect(res.status).toBe(401)
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('无效令牌 → 401（不查库）', async () => {
    mockedVerify.mockResolvedValue({ valid: false })
    const res = await POST(postReq('http://localhost/api/notifications', validBody, AUTH))
    expect(res.status).toBe(401)
    expect(mockedCreate).not.toHaveBeenCalled()
  })

  it('agent 令牌 → 403（不查库）', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })
    const res = await POST(postReq('http://localhost/api/notifications', validBody, AUTH))
    expect(res.status).toBe(403)
    expect(mockedCreate).not.toHaveBeenCalled()
  })
})

// ============================================================================
// [id] 路由 —— 越权防回归（最重要的一条）
// ============================================================================

function oneReq(
  id: string,
  method: 'GET' | 'PATCH' | 'DELETE',
  body?: unknown,
  headers: Record<string, string> = AUTH
): NextRequest {
  if (body !== undefined && method === 'PATCH') {
    return new NextRequest(`http://localhost/api/notifications/${id}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  }
  return new NextRequest(`http://localhost/api/notifications/${id}`, {
    method,
    headers,
  })
}

function oneCtx(id: string) {
  return { params: Promise.resolve({ id }) }
}

describe('[id] 路由越权防回归', () => {
  beforeEach(() => {
    mockedGetOne.mockResolvedValue(null)
    mockedUpdate.mockResolvedValue(null)
    mockedDelete.mockResolvedValue(false)
  })

  it('GET 他人的通知 → 404 且响应体只有 error 一个键', async () => {
    const res = await GET_ONE(oneReq('other-uid', 'GET'), oneCtx('other-uid'))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
    expect(Object.keys(data)).toHaveLength(1)
    expect(mockedGetOne).toHaveBeenCalledWith('other-uid', USER)
  })

  it('GET 自己的通知 → 200（对照组：确认 404 不是因为 id 本身无效）', async () => {
    mockedGetOne.mockResolvedValue(makeNotification() as never)
    const res = await GET_ONE(oneReq(NOTIF_ID, 'GET'), oneCtx(NOTIF_ID))

    expect(res.status).toBe(200)
    expect((await res.json()).id).toBe(NOTIF_ID)
  })

  it('PATCH 他人的通知 → 404，且不透传任何 body 里的 user_id', async () => {
    const res = await PATCH_ONE(
      oneReq('other-uid', 'PATCH', { title: '越权改写', user_id: OTHER_USER }),
      oneCtx('other-uid')
    )
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
    expect(Object.keys(data)).toHaveLength(1)
    expect(mockedUpdate).toHaveBeenCalledWith(
      'other-uid',
      USER,
      expect.objectContaining({ title: '越权改写' })
    )
    const updates = mockedUpdate.mock.calls[0][2] as Record<string, unknown>
    expect(updates.user_id).toBeUndefined()
  })

  it('PATCH 自己的通知 → 200（对照组）', async () => {
    mockedUpdate.mockResolvedValue(makeNotification({ title: '新标题' }) as never)
    const res = await PATCH_ONE(oneReq(NOTIF_ID, 'PATCH', { title: '新标题' }), oneCtx(NOTIF_ID))

    expect(res.status).toBe(200)
    expect((await res.json()).title).toBe('新标题')
  })

  it('DELETE 他人的通知 → 404 且不删除', async () => {
    const res = await DELETE_ONE(oneReq('other-uid', 'DELETE'), oneCtx('other-uid'))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
    expect(Object.keys(data)).toHaveLength(1)
    expect(mockedDelete).toHaveBeenCalledWith('other-uid', USER)
  })

  it('DELETE 自己的通知 → 200 { success: true }（对照组）', async () => {
    mockedDelete.mockResolvedValue(true)
    const res = await DELETE_ONE(oneReq(NOTIF_ID, 'DELETE'), oneCtx(NOTIF_ID))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
  })

  it('id 为空字符串 → 404 且完全不查库（GET/PATCH/DELETE 三条路径）', async () => {
    const g = await GET_ONE(oneReq('', 'GET'), oneCtx(''))
    expect(g.status).toBe(404)

    const p = await PATCH_ONE(oneReq('', 'PATCH', { title: 'x' }), oneCtx(''))
    expect(p.status).toBe(404)

    const d = await DELETE_ONE(oneReq('', 'DELETE'), oneCtx(''))
    expect(d.status).toBe(404)

    expect(mockedGetOne).not.toHaveBeenCalled()
    expect(mockedUpdate).not.toHaveBeenCalled()
    expect(mockedDelete).not.toHaveBeenCalled()
  })

  it('PATCH 非法 JSON → 400 且不查库', async () => {
    const res = await PATCH_ONE(oneReq(NOTIF_ID, 'PATCH', '{not json'), oneCtx(NOTIF_ID))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('JSON')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('PATCH 空 body {} → 400（没有可更新字段）且不查库', async () => {
    const res = await PATCH_ONE(oneReq(NOTIF_ID, 'PATCH', {}), oneCtx(NOTIF_ID))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('body')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('PATCH 非法 status → 400 指明 status 且不查库', async () => {
    const res = await PATCH_ONE(
      oneReq(NOTIF_ID, 'PATCH', { status: 'bogus' }),
      oneCtx(NOTIF_ID)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('status')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('PATCH metadata 为数组 → 400 指明 metadata 且不查库', async () => {
    const res = await PATCH_ONE(
      oneReq(NOTIF_ID, 'PATCH', { metadata: [1, 2] }),
      oneCtx(NOTIF_ID)
    )
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('[id] 三条路径都走认证：无令牌 → 401 且不查库', async () => {
    const g = await GET_ONE(oneReq(NOTIF_ID, 'GET', undefined, {}), oneCtx(NOTIF_ID))
    expect(g.status).toBe(401)

    const p = await PATCH_ONE(
      oneReq(NOTIF_ID, 'PATCH', { title: 'x' }, {}),
      oneCtx(NOTIF_ID)
    )
    expect(p.status).toBe(401)

    const d = await DELETE_ONE(oneReq(NOTIF_ID, 'DELETE', undefined, {}), oneCtx(NOTIF_ID))
    expect(d.status).toBe(401)

    expect(mockedGetOne).not.toHaveBeenCalled()
    expect(mockedUpdate).not.toHaveBeenCalled()
    expect(mockedDelete).not.toHaveBeenCalled()
  })

  it('[id] 三条路径都走认证：无效令牌 → 401 且不查库', async () => {
    mockedVerify.mockResolvedValue({ valid: false })

    const g = await GET_ONE(oneReq(NOTIF_ID, 'GET'), oneCtx(NOTIF_ID))
    expect(g.status).toBe(401)

    const p = await PATCH_ONE(oneReq(NOTIF_ID, 'PATCH', { title: 'x' }), oneCtx(NOTIF_ID))
    expect(p.status).toBe(401)

    const d = await DELETE_ONE(oneReq(NOTIF_ID, 'DELETE'), oneCtx(NOTIF_ID))
    expect(d.status).toBe(401)

    expect(mockedGetOne).not.toHaveBeenCalled()
    expect(mockedUpdate).not.toHaveBeenCalled()
    expect(mockedDelete).not.toHaveBeenCalled()
  })

  it('[id] 三条路径都走认证：agent 令牌 → 403 且不查库', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })

    const g = await GET_ONE(oneReq(NOTIF_ID, 'GET'), oneCtx(NOTIF_ID))
    expect(g.status).toBe(403)

    const p = await PATCH_ONE(oneReq(NOTIF_ID, 'PATCH', { title: 'x' }), oneCtx(NOTIF_ID))
    expect(p.status).toBe(403)

    const d = await DELETE_ONE(oneReq(NOTIF_ID, 'DELETE'), oneCtx(NOTIF_ID))
    expect(d.status).toBe(403)

    expect(mockedGetOne).not.toHaveBeenCalled()
    expect(mockedUpdate).not.toHaveBeenCalled()
    expect(mockedDelete).not.toHaveBeenCalled()
  })
})
