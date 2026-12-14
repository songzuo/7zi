/**
 * T951 — POST /api/notifications/test 回归（R184-B F1）
 * 覆盖：未登录 401、缺省标题正文、显式字段透传、非法类型 400、非管理员越权 403、非法 JSON 400。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { notify, authenticateJWT } = vi.hoisted(() => ({
  notify: vi.fn(),
  authenticateJWT: vi.fn(),
}))
vi.mock('@/lib/services/notification', () => ({
  notificationService: { notify },
  NotificationType: { INFO: 'info', SUCCESS: 'success', WARNING: 'warning', ERROR: 'error' },
  NotificationPriority: { LOW: 'low', MEDIUM: 'medium', HIGH: 'high', URGENT: 'urgent' },
}))
vi.mock('@/lib/middleware/csrf', () => ({ withCSRF: (h: Function) => h }))
vi.mock('@/lib/auth/api-auth', () => ({ authenticateJWT }))

import { POST } from '../route'

function req(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/notifications/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ?? JSON.stringify(body),
  })
}
const asUser = (over: Record<string, unknown> = {}) =>
  authenticateJWT.mockResolvedValue({ authenticated: true, userId: 'u1', role: 'user', ...over })

describe('T951 POST /api/notifications/test', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    notify.mockReturnValue('n1')
  })

  it('rejects unauthenticated requests with 401', async () => {
    authenticateJWT.mockResolvedValue({ authenticated: false, error: 'no token' })
    const res = await POST(req({ title: 't', message: 'm' }))
    expect(res.status).toBe(401)
    expect(notify).not.toHaveBeenCalled()
  })

  it('applies default title/message/type/priority when omitted', async () => {
    asUser()
    const res = await POST(req({}))
    expect(res.status).toBe(201)
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Test Notification',
        message: 'This is a test notification',
        type: 'info',
        priority: 'medium',
      })
    )
  })

  it('passes explicit fields through and returns the created id', async () => {
    asUser()
    const res = await POST(
      req({
        title: 'T',
        message: 'M',
        type: 'warning',
        priority: 'high',
        userId: 'u1',
        teamId: 'tm',
        taskId: 'tk',
        expiresAt: 999,
      })
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.data).toMatchObject({ id: 'n1', test: true })
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'warning',
        priority: 'high',
        userId: 'u1',
        teamId: 'tm',
        taskId: 'tk',
        expiresAt: 999,
      })
    )
  })

  it('rejects invalid type/priority with 400', async () => {
    asUser()
    expect((await POST(req({ type: 'bogus' }))).status).toBe(400)
    expect((await POST(req({ priority: 'bogus' }))).status).toBe(400)
    expect(notify).not.toHaveBeenCalled()
  })

  it('forbids non-admin sending to another user with 403', async () => {
    asUser()
    const res = await POST(req({ userId: 'someone-else' }))
    expect(res.status).toBe(403)
    expect(notify).not.toHaveBeenCalled()
  })

  it('allows admin sending to another user', async () => {
    asUser({ role: 'admin', userId: 'admin1' })
    const res = await POST(req({ userId: 'someone-else' }))
    expect(res.status).toBe(201)
  })

  it('rejects malformed JSON body with 400', async () => {
    asUser()
    const res = await POST(req(null, '{not json'))
    expect(res.status).toBe(400)
  })
})
