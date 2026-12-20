/**
 * 临时自测（R299-B）：POST /api/notifications/bulk 路由层
 * mock DB 层 + JWT 校验，路由本身（认证判定、body 校验、越权防护）走真实逻辑。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/db/notifications', () => ({
  initializeNotificationsTable: vi.fn(async () => undefined),
  findOwnedNotificationIds: vi.fn(async () => []),
  bulkMarkNotifications: vi.fn(async () => 0),
  bulkDeleteNotifications: vi.fn(async () => 0),
  BULK_NOTIFICATION_LIMIT: 100,
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({ valid: false })),
}))

import { POST } from '../route'
import {
  findOwnedNotificationIds,
  bulkMarkNotifications,
  bulkDeleteNotifications,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { NotificationStatus } from '@/types/notifications'

const mockedOwned = vi.mocked(findOwnedNotificationIds)
const mockedMark = vi.mocked(bulkMarkNotifications)
const mockedDelete = vi.mocked(bulkDeleteNotifications)
const mockedVerify = vi.mocked(verify)

const USER = 'user-1'

function postReq(body: unknown, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost:3000/api/notifications/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const AUTH = { authorization: `Bearer ${'t'.repeat(20)}` }

beforeEach(() => {
  vi.clearAllMocks()
  mockedVerify.mockImplementation(async () => ({
    valid: true,
    payload: { sub: USER, email: 'u@example.com', role: 'user', type: 'user' },
  }))
  mockedOwned.mockImplementation(async (ids: string[], userId: string) =>
    userId === USER ? ids : []
  )
  mockedMark.mockImplementation(async () => 1)
  mockedDelete.mockImplementation(async () => 1)
})

describe('R299-B bulk route', () => {
  it('无令牌 → 401', async () => {
    const res = await POST(postReq({ notification_ids: ['a'], action: 'mark_read' }))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('Authorization required')
  })

  it('令牌无效 → 401', async () => {
    mockedVerify.mockImplementation(async () => ({ valid: false }))
    const res = await POST(
      postReq({ notification_ids: ['a'], action: 'mark_read' }, AUTH)
    )
    expect(res.status).toBe(401)
  })

  it('agent 令牌 → 403', async () => {
    mockedVerify.mockImplementation(async () => ({
      valid: true,
      payload: { type: 'agent' },
    }))
    const res = await POST(
      postReq({ notification_ids: ['a'], action: 'mark_read' }, AUTH)
    )
    expect(res.status).toBe(403)
  })

  it('非法 action → 400', async () => {
    const res = await POST(
      postReq({ notification_ids: ['a'], action: 'nope' }, AUTH)
    )
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toContain('action')
    expect(mockedMark).not.toHaveBeenCalled()
  })

  it('body 为数组 / 空 / 非对象 → 400', async () => {
    for (const bad of [[], 'x', 42, null]) {
      const res = await POST(postReq(bad, AUTH))
      expect(res.status).toBe(400)
    }
  })

  it('notification_ids 为空数组 / 非字符串元素 → 400', async () => {
    expect((await POST(postReq({ notification_ids: [], action: 'mark_read' }, AUTH))).status).toBe(400)
    expect(
      (await POST(postReq({ notification_ids: [1, 2], action: 'mark_read' }, AUTH))).status
    ).toBe(400)
    expect(
      (await POST(postReq({ notification_ids: ['a', ''], action: 'mark_read' }, AUTH))).status
    ).toBe(400)
  })

  it('notification_ids 超过 100 → 400', async () => {
    const ids = Array.from({ length: 101 }, (_, i) => `n${i}`)
    const res = await POST(postReq({ notification_ids: ids, action: 'mark_read' }, AUTH))
    expect(res.status).toBe(400)
  })

  it('合法 mark_read → 200，user_id 取令牌主体', async () => {
    const res = await POST(
      postReq(
        { notification_ids: ['a', 'b'], action: 'mark_read', user_id: 'attacker' },
        AUTH
      )
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.action).toBe('mark_read')
    expect(body.affected).toBe(1)
    expect(body.results).toEqual([
      { id: 'a', ok: true },
      { id: 'b', ok: true },
    ])
    expect(mockedMark).toHaveBeenCalledWith(['a', 'b'], USER, NotificationStatus.READ)
  })

  it('越权 id → ok:false 且不参与更新', async () => {
    // owned 只返回属于当前用户的 id
    mockedOwned.mockImplementation(async () => ['a'])
    const res = await POST(
      postReq({ notification_ids: ['a', 'other-users-id'], action: 'mark_read' }, AUTH)
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.results).toEqual([
      { id: 'a', ok: true },
      { id: 'other-users-id', ok: false },
    ])
    expect(mockedMark).toHaveBeenCalledWith(['a'], USER, NotificationStatus.READ)
  })

  it('mark_unread → unread 状态', async () => {
    await POST(postReq({ notification_ids: ['a'], action: 'mark_unread' }, AUTH))
    expect(mockedMark).toHaveBeenCalledWith(['a'], USER, NotificationStatus.UNREAD)
  })

  it('archive → archived 状态', async () => {
    await POST(postReq({ notification_ids: ['a'], action: 'archive' }, AUTH))
    expect(mockedMark).toHaveBeenCalledWith(['a'], USER, NotificationStatus.ARCHIVED)
  })

  it('delete → 走删除分支', async () => {
    const res = await POST(postReq({ notification_ids: ['a'], action: 'delete' }, AUTH))
    expect(res.status).toBe(200)
    expect(mockedDelete).toHaveBeenCalledWith(['a'], USER)
    expect(mockedMark).not.toHaveBeenCalled()
  })

  it('cookie auth_token 也能通过', async () => {
    const req = new NextRequest('http://localhost:3000/api/notifications/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notification_ids: ['a'], action: 'mark_read' }),
    })
    // NextRequest 的 cookies 需要通过 header 注入
    const req2 = new NextRequest('http://localhost:3000/api/notifications/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'auth_token=abc123' },
      body: JSON.stringify({ notification_ids: ['a'], action: 'mark_read' }),
    })
    const res = await POST(req2)
    expect(res.status).toBe(200)
    expect(req).toBeTruthy()
  })

  it('非法 JSON → 400', async () => {
    const res = await POST(postReq('{not json', AUTH))
    expect(res.status).toBe(400)
  })
})
