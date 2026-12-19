/**
 * R293-A · GET/PATCH/DELETE /api/notifications/[id] 路由测试
 *
 * 只 mock 外部边界（DB 层 + JWT 校验 + logger），路由本身（认证判定、
 * body 校验、越权防护、404 语义）走真实逻辑。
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

import { GET, PATCH, DELETE } from '../route'
import {
  getNotification,
  updateNotification,
  deleteNotification,
  isValidNotificationStatus,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { NotificationPriority, NotificationStatus, NotificationType } from '@/types/notifications'

const mockedGet = vi.mocked(getNotification)
const mockedUpdate = vi.mocked(updateNotification)
const mockedDelete = vi.mocked(deleteNotification)
const mockedVerify = vi.mocked(verify)
const mockedValidStatus = vi.mocked(isValidNotificationStatus)

const USER = 'user-1'
const OTHER_USER = 'user-2'
const NOTIF_ID = 'n-1'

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

const AUTH = { authorization: `Bearer ${'t'.repeat(20)}` }

function getReq(id = NOTIF_ID, headers: Record<string, string> = AUTH): NextRequest {
  return new NextRequest(`http://localhost/api/notifications/${id}`, {
    method: 'GET',
    headers,
  })
}

function patchReq(
  body: unknown,
  id = NOTIF_ID,
  headers: Record<string, string> = AUTH
): NextRequest {
  return new NextRequest(`http://localhost/api/notifications/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function deleteReq(id = NOTIF_ID, headers: Record<string, string> = AUTH): NextRequest {
  return new NextRequest(`http://localhost/api/notifications/${id}`, {
    method: 'DELETE',
    headers,
  })
}

function ctx(id = NOTIF_ID) {
  return { params: Promise.resolve({ id }) }
}

beforeEach(() => {
  vi.clearAllMocks()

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

  mockedGet.mockResolvedValue(makeNotification() as never)
  mockedUpdate.mockResolvedValue(makeNotification() as never)
  mockedDelete.mockResolvedValue(true)
})

// ============================================================================
// GET
// ============================================================================

describe('GET /api/notifications/[id]', () => {
  it('取到通知 → 200 且返回 Notification 对象本身', async () => {
    const res = await GET(getReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.id).toBe(NOTIF_ID)
    expect(data.title).toBe('标题')
  })

  it('传给 DB 层的是路径 id 与令牌主体', async () => {
    await GET(getReq('n-42'), ctx('n-42'))
    expect(mockedGet).toHaveBeenCalledWith('n-42', USER)
  })

  it('无 token → 401 { error: Authorization required }', async () => {
    const res = await GET(getReq(NOTIF_ID, {}), ctx())
    const data = await res.json()
    expect(res.status).toBe(401)
    expect(data).toEqual({ error: 'Authorization required' })
    expect(mockedGet).not.toHaveBeenCalled()
  })

  it('token 无效 → 401 { error: Invalid token }', async () => {
    mockedVerify.mockResolvedValue({ valid: false })
    const res = await GET(getReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(401)
    expect(data).toEqual({ error: 'Invalid token' })
    expect(mockedGet).not.toHaveBeenCalled()
  })

  it('agent token（无 sub）→ 403', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })
    const res = await GET(getReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(403)
    expect(data).toEqual({ error: 'Token is not associated with a user' })
    expect(mockedGet).not.toHaveBeenCalled()
  })

  it('cookie 认证可用（auth_token）', async () => {
    const req = new NextRequest(`http://localhost/api/notifications/${NOTIF_ID}`, {
      headers: { cookie: `auth_token=${'c'.repeat(20)}` },
    })
    const res = await GET(req, ctx())
    expect(res.status).toBe(200)
    expect(mockedGet).toHaveBeenCalledWith(NOTIF_ID, USER)
  })

  it('DB 返回 null（不存在或不属于该用户）→ 404', async () => {
    mockedGet.mockResolvedValue(null)
    const res = await GET(getReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
  })

  it('越权：DB 层返回 null 时不泄露任何通知数据', async () => {
    mockedGet.mockResolvedValue(null)
    const res = await GET(getReq('someone-elses'), ctx('someone-elses'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
    expect(Object.keys(data)).toHaveLength(1)
  })

  it('id 为空字符串 → 404 且不查库', async () => {
    const res = await GET(getReq(''), ctx(''))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
    expect(mockedGet).not.toHaveBeenCalled()
  })

  it('DB 抛异常 → 500 { error: Internal server error }', async () => {
    mockedGet.mockRejectedValue(new Error('db down'))
    const res = await GET(getReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data).toEqual({ error: 'Internal server error' })
  })
})

// ============================================================================
// PATCH
// ============================================================================

describe('PATCH /api/notifications/[id]', () => {
  it('更新成功 → 200 且返回更新后的通知', async () => {
    mockedUpdate.mockResolvedValue(
      makeNotification({ status: NotificationStatus.READ, read_at: '2026-12-20T00:00:00.000Z' }) as never
    )
    const res = await PATCH(patchReq({ status: 'read' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.status).toBe('read')
    expect(data.read_at).toBe('2026-12-20T00:00:00.000Z')
  })

  it('更新 title → 200 且 title 生效', async () => {
    mockedUpdate.mockResolvedValue(makeNotification({ title: '新标题' }) as never)
    const res = await PATCH(patchReq({ title: '新标题' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.title).toBe('新标题')
  })

  it('只更新传入的字段（未传字段不进入 updates）', async () => {
    await PATCH(patchReq({ title: '只改标题' }), ctx())
    expect(mockedUpdate).toHaveBeenCalledWith(NOTIF_ID, USER, { title: '只改标题' })
  })

  it('status=read 传给 DB 层后返回对象带 read_at', async () => {
    mockedUpdate.mockResolvedValue(
      makeNotification({ status: NotificationStatus.READ, read_at: '2026-12-20T01:00:00.000Z' }) as never
    )
    const res = await PATCH(patchReq({ status: 'read' }), ctx())
    const data = await res.json()
    expect(mockedUpdate).toHaveBeenCalledWith(
      NOTIF_ID,
      USER,
      expect.objectContaining({ status: 'read' })
    )
    expect(data.read_at).toBeTruthy()
  })

  it('content 允许空串', async () => {
    const res = await PATCH(patchReq({ content: '' }), ctx())
    expect(res.status).toBe(200)
    expect(mockedUpdate).toHaveBeenCalledWith(
      NOTIF_ID,
      USER,
      expect.objectContaining({ content: '' })
    )
  })

  it('metadata 为普通对象时透传', async () => {
    const res = await PATCH(patchReq({ metadata: { a: 1 } }), ctx())
    expect(res.status).toBe(200)
    expect(mockedUpdate).toHaveBeenCalledWith(
      NOTIF_ID,
      USER,
      expect.objectContaining({ metadata: { a: 1 } })
    )
  })

  it('忽略请求体里的 user_id，DB 层收到的是令牌主体', async () => {
    await PATCH(patchReq({ title: 'x', user_id: 'attacker' }), ctx())
    expect(mockedUpdate).toHaveBeenCalledWith(
      NOTIF_ID,
      USER,
      expect.objectContaining({ title: 'x' })
    )
    const updates = mockedUpdate.mock.calls[0][2] as Record<string, unknown>
    expect(updates.user_id).toBeUndefined()
  })

  it('无 token → 401', async () => {
    const res = await PATCH(patchReq({ title: 'x' }, NOTIF_ID, {}), ctx())
    const data = await res.json()
    expect(res.status).toBe(401)
    expect(data).toEqual({ error: 'Authorization required' })
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('token 无效 → 401', async () => {
    mockedVerify.mockResolvedValue({ valid: false })
    const res = await PATCH(patchReq({ title: 'x' }), ctx())
    expect(res.status).toBe(401)
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('agent token → 403', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })
    const res = await PATCH(patchReq({ title: 'x' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(403)
    expect(data).toEqual({ error: 'Token is not associated with a user' })
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('非法 JSON → 400', async () => {
    const res = await PATCH(patchReq('{not json'), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('JSON')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('body 为数组 → 400', async () => {
    const res = await PATCH(patchReq([1, 2, 3]), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('body')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('body 为字符串 → 400', async () => {
    const res = await PATCH(patchReq('"hello"'), ctx())
    expect(res.status).toBe(400)
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('body 为 null → 400', async () => {
    const res = await PATCH(patchReq(null), ctx())
    expect(res.status).toBe(400)
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('空 body {} → 400（没有可更新字段）', async () => {
    const res = await PATCH(patchReq({}), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('body')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('只给 user_id 也算没有可更新字段 → 400', async () => {
    const res = await PATCH(patchReq({ user_id: OTHER_USER }), ctx())
    expect(res.status).toBe(400)
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('非法 status → 400 且错误信息指明 status', async () => {
    const res = await PATCH(patchReq({ status: 'bogus' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('status')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('status 非字符串 → 400', async () => {
    const res = await PATCH(patchReq({ status: 123 }), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('status')
  })

  it('空 title → 400 指明 title', async () => {
    const res = await PATCH(patchReq({ title: '   ' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('title')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('title 非字符串 → 400 指明 title', async () => {
    const res = await PATCH(patchReq({ title: 123 }), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('title')
  })

  it('content 非字符串 → 400 指明 content', async () => {
    const res = await PATCH(patchReq({ content: { a: 1 } }), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('content')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('metadata 为字符串 → 400 指明 metadata', async () => {
    const res = await PATCH(patchReq({ metadata: 'x' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('metadata 为数组 → 400 指明 metadata', async () => {
    const res = await PATCH(patchReq({ metadata: [1, 2] }), ctx())
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toContain('metadata')
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('DB 返回 null（不存在或不属于该用户）→ 404', async () => {
    mockedUpdate.mockResolvedValue(null)
    const res = await PATCH(patchReq({ title: 'x' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
  })

  it('越权：DB 层返回 null 时不返回任何通知数据', async () => {
    mockedUpdate.mockResolvedValue(null)
    const res = await PATCH(patchReq({ title: 'x' }, 'other-uid'), ctx('other-uid'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(Object.keys(data)).toHaveLength(1)
  })

  it('id 为空字符串 → 404 且不查库', async () => {
    const res = await PATCH(patchReq({ title: 'x' }, ''), ctx(''))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('DB 抛异常 → 500 { error: Internal server error }', async () => {
    mockedUpdate.mockRejectedValue(new Error('db down'))
    const res = await PATCH(patchReq({ title: 'x' }), ctx())
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data).toEqual({ error: 'Internal server error' })
  })
})

// ============================================================================
// DELETE
// ============================================================================

describe('DELETE /api/notifications/[id]', () => {
  it('删除成功 → 200 { success: true }', async () => {
    const res = await DELETE(deleteReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toEqual({ success: true })
  })

  it('传给 DB 层的是路径 id 与令牌主体', async () => {
    await DELETE(deleteReq('n-9'), ctx('n-9'))
    expect(mockedDelete).toHaveBeenCalledWith('n-9', USER)
  })

  it('无 token → 401', async () => {
    const res = await DELETE(deleteReq(NOTIF_ID, {}), ctx())
    const data = await res.json()
    expect(res.status).toBe(401)
    expect(data).toEqual({ error: 'Authorization required' })
    expect(mockedDelete).not.toHaveBeenCalled()
  })

  it('token 无效 → 401', async () => {
    mockedVerify.mockResolvedValue({ valid: false })
    const res = await DELETE(deleteReq(), ctx())
    expect(res.status).toBe(401)
    expect(mockedDelete).not.toHaveBeenCalled()
  })

  it('agent token → 403', async () => {
    mockedVerify.mockResolvedValue({
      valid: true,
      payload: { sub: '', email: '', role: 'agent', type: 'agent' },
    })
    const res = await DELETE(deleteReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(403)
    expect(data).toEqual({ error: 'Token is not associated with a user' })
    expect(mockedDelete).not.toHaveBeenCalled()
  })

  it('cookie 认证可用（auth_token）', async () => {
    const req = new NextRequest(`http://localhost/api/notifications/${NOTIF_ID}`, {
      method: 'DELETE',
      headers: { cookie: `auth_token=${'c'.repeat(20)}` },
    })
    const res = await DELETE(req, ctx())
    expect(res.status).toBe(200)
    expect(mockedDelete).toHaveBeenCalledWith(NOTIF_ID, USER)
  })

  it('DB 返回 false（不存在或不属于该用户）→ 404', async () => {
    mockedDelete.mockResolvedValue(false)
    const res = await DELETE(deleteReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
  })

  it('越权：他人的通知 id → 404（不泄露存在性）', async () => {
    mockedDelete.mockResolvedValue(false)
    const res = await DELETE(deleteReq('other-uid'), ctx('other-uid'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(Object.keys(data)).toHaveLength(1)
  })

  it('id 为空字符串 → 404 且不查库', async () => {
    const res = await DELETE(deleteReq(''), ctx(''))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data).toEqual({ error: 'Notification not found' })
    expect(mockedDelete).not.toHaveBeenCalled()
  })

  it('DB 抛异常 → 500 { error: Internal server error }', async () => {
    mockedDelete.mockRejectedValue(new Error('db down'))
    const res = await DELETE(deleteReq(), ctx())
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data).toEqual({ error: 'Internal server error' })
  })
})
