/**
 * 临时自测（R299-B）：端到端 —— 真实 SQLite + 真实路由
 * 证明越权批量操作真的不生效（另一用户的 id 状态不变）。
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.unmock('@/lib/db/connection')
vi.unmock('@/lib/db')

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({ valid: false })),
}))

import { closeDatabase } from '@/lib/db/connection'
import {
  initializeNotificationsTable,
  createNotification,
  getNotification,
} from '@/lib/db/notifications'
import { verify } from '@/lib/auth/jwt'
import { NotificationPriority, NotificationStatus, NotificationType } from '@/types/notifications'
import { POST } from '../route'

const USER_A = 'user-a'
const USER_B = 'user-b'

const mockedVerify = vi.mocked(verify)

beforeAll(async () => {
  closeDatabase()
  process.env.DATABASE_PATH = ':memory:'
  await initializeNotificationsTable()
})

afterAll(() => {
  closeDatabase()
  delete process.env.DATABASE_PATH
})

beforeEach(() => {
  vi.clearAllMocks()
  mockedVerify.mockImplementation(async () => ({
    valid: true,
    payload: { sub: USER_A, email: 'a@example.com', role: 'user', type: 'user' },
  }))
})

async function seed(userId: string, title: string) {
  return createNotification({
    user_id: userId,
    type: NotificationType.TASK_ASSIGNED,
    title,
    content: '内容',
    priority: NotificationPriority.NORMAL,
  })
}

function postReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/notifications/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', authorization: 'Bearer token-abc' },
    body: JSON.stringify(body),
  })
}

describe('R299-B bulk route + 真实 DB 端到端', () => {
  it('合法批量 mark_read 生效', async () => {
    const a1 = await seed(USER_A, 'E2E-A1')
    const a2 = await seed(USER_A, 'E2E-A2')

    const res = await POST(postReq({ notification_ids: [a1.id, a2.id], action: 'mark_read' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.affected).toBe(2)
    expect(body.results.every((r: { ok: boolean }) => r.ok)).toBe(true)

    expect((await getNotification(a1.id, USER_A))?.status).toBe(NotificationStatus.READ)
    expect((await getNotification(a2.id, USER_A))?.status).toBe(NotificationStatus.READ)
  })

  it('越权：用另一用户的 id 不生效', async () => {
    const b = await seed(USER_B, 'E2E-B')

    const res = await POST(postReq({ notification_ids: [b.id], action: 'mark_read' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.affected).toBe(0)
    expect(body.results).toEqual([{ id: b.id, ok: false }])

    const still = await getNotification(b.id, USER_B)
    expect(still?.status).toBe(NotificationStatus.UNREAD)
    expect(still?.read_at).toBeUndefined()
  })

  it('越权 delete 不删别人的通知', async () => {
    const b = await seed(USER_B, 'E2E-B2')
    const res = await POST(postReq({ notification_ids: [b.id], action: 'delete' }))
    expect(res.status).toBe(200)
    expect((await res.json()).affected).toBe(0)
    expect(await getNotification(b.id, USER_B)).not.toBeNull()
  })

  it('混合批次：自己的成功、他人的 ok:false', async () => {
    const a = await seed(USER_A, 'E2E-MIX-A')
    const b = await seed(USER_B, 'E2E-MIX-B')
    const res = await POST(postReq({ notification_ids: [a.id, b.id], action: 'archive' }))
    const body = await res.json()
    expect(body.affected).toBe(1)
    expect(body.results).toEqual([
      { id: a.id, ok: true },
      { id: b.id, ok: false },
    ])
    expect((await getNotification(a.id, USER_A))?.status).toBe(NotificationStatus.ARCHIVED)
    expect((await getNotification(b.id, USER_B))?.status).toBe(NotificationStatus.UNREAD)
  })

  it('无令牌 → 401；非法 action → 400', async () => {
    const noAuth = new NextRequest('http://localhost:3000/api/notifications/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notification_ids: ['x'], action: 'mark_read' }),
    })
    expect((await POST(noAuth)).status).toBe(401)

    const badAction = await POST(postReq({ notification_ids: ['x'], action: 'nope' }))
    expect(badAction.status).toBe(400)
  })
})
