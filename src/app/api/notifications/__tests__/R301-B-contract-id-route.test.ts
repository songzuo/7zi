/**
 * R301-B · PATCH/DELETE /api/notifications/[id] 方法级契约测试
 *
 * 只 mock 两个外部边界：DB 数据函数（保留真实 isValidNotificationStatus）与 jwt.verify。
 * 路由内部逻辑（body 校验、user_id 越权防护、404 语义）全真跑。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/db/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/db/notifications')>()
  return {
    ...actual,
    getNotification: vi.fn(async () => null),
    updateNotification: vi.fn(async () => null),
    deleteNotification: vi.fn(async () => false),
  }
})

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({ valid: false })),
}))

import { PATCH, DELETE } from '../[id]/route'
import {
  getNotification,
  updateNotification,
  deleteNotification,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { NotificationStatus, NotificationType } from '@/types/notifications'

const mockedGet = vi.mocked(getNotification)
const mockedUpdate = vi.mocked(updateNotification)
const mockedDelete = vi.mocked(deleteNotification)
const mockedVerify = vi.mocked(verify)

const USER = 'user-token-subject'
const OTHER_USER = 'attacker-user-id'
const ID = 'n-1'

function authRequest(method: string, body?: string) {
  return new NextRequest(new URL(`/api/notifications/${ID}`, 'http://localhost:3000'), {
    method,
    headers: {
      Authorization: 'Bearer valid-token',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body } : {}),
  })
}

function params(id = ID) {
  return { params: Promise.resolve({ id }) }
}

const UPDATED_NOTIFICATION = {
  id: ID,
  user_id: USER,
  type: NotificationType.TASK_ASSIGNED,
  title: '新标题',
  content: '内容',
  priority: 'normal',
  status: NotificationStatus.READ,
  metadata: {},
  created_at: '2026-12-21T00:00:00.000Z',
  updated_at: '2026-12-21T00:00:00.000Z',
}

describe('R301-B contract · PATCH /api/notifications/[id]', () => {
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
    mockedGet.mockResolvedValue(null)
    mockedUpdate.mockResolvedValue(null)
  })

  it('空 body（{}）→ 400，错误文案指明字段 body', async () => {
    const res = await PATCH(authRequest('PATCH', '{}'), params())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: body' })
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('只有 user_id 的 body → 400（无可更新字段）', async () => {
    const res = await PATCH(authRequest('PATCH', JSON.stringify({ user_id: OTHER_USER })), params())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: body' })
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('非法 status → 400，错误文案指明字段 status', async () => {
    const res = await PATCH(authRequest('PATCH', JSON.stringify({ status: 'nope' })), params())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Invalid value for field: status' })
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('非法 JSON → 400，错误文案明确', async () => {
    const res = await PATCH(authRequest('PATCH', '{oops'), params())
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'Invalid request body: body must be valid JSON',
    })
    expect(mockedUpdate).not.toHaveBeenCalled()
  })

  it('他人 id → 404（不泄露存在性）', async () => {
    mockedUpdate.mockResolvedValue(null)
    const res = await PATCH(authRequest('PATCH', JSON.stringify({ status: NotificationStatus.READ })), params())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Notification not found' })
  })

  it('更新成功 → 200 并返回更新后的对象', async () => {
    mockedUpdate.mockResolvedValue(UPDATED_NOTIFICATION as never)
    const res = await PATCH(authRequest('PATCH', JSON.stringify({ status: NotificationStatus.READ })), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ id: ID, status: NotificationStatus.READ })
  })

  it('body 里的 user_id 被忽略：DB 层收到令牌主体', async () => {
    mockedUpdate.mockResolvedValue(UPDATED_NOTIFICATION as never)
    await PATCH(
      authRequest('PATCH', JSON.stringify({ status: NotificationStatus.READ, user_id: OTHER_USER })),
      params()
    )
    expect(mockedUpdate).toHaveBeenCalledTimes(1)
    expect(mockedUpdate).toHaveBeenCalledWith(ID, USER, { status: NotificationStatus.READ })
    const args = mockedUpdate.mock.calls[0]
    expect(args[1]).not.toBe(OTHER_USER)
  })
})

describe('R301-B contract · DELETE /api/notifications/[id]', () => {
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
    mockedGet.mockResolvedValue(null)
    mockedDelete.mockResolvedValue(false)
  })

  it('他人 id → 404', async () => {
    const res = await DELETE(authRequest('DELETE'), params())
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'Notification not found' })
    expect(mockedDelete).toHaveBeenCalledWith(ID, USER)
  })

  it('删除成功 → 200 { success: true }', async () => {
    mockedDelete.mockResolvedValue(true)
    const res = await DELETE(authRequest('DELETE'), params())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(mockedDelete).toHaveBeenCalledWith(ID, USER)
  })
})
