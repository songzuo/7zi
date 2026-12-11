/**
 * T890 — POST /api/auth/change-password 路由直测
 * 鉴权范式与 /api/user/settings 一致（Bearer/cookie -> verify -> sub，IDOR 守卫）；
 * 改密本身委托 auth service.changePassword（此处 mock 服务层，只测路由层契约）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockVerify = vi.fn()
vi.mock('@/lib/auth/jwt', () => ({ verify: (...a: unknown[]) => mockVerify(...a) }))

const mockChangePassword = vi.fn()
vi.mock('@/lib/auth/service', () => ({
  changePassword: (...a: unknown[]) => mockChangePassword(...a),
}))

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))

import { POST } from '../route'

function req(opts: { token?: string | null; body?: unknown; cookie?: string } = {}) {
  const headers = new Headers()
  if (opts.token !== null && opts.token !== undefined) headers.set('authorization', `Bearer ${opts.token}`)
  if (opts.cookie) headers.set('cookie', opts.cookie)
  const init: RequestInit = { method: 'POST', headers }
  if (opts.body !== undefined) {
    headers.set('content-type', 'application/json')
    init.body = JSON.stringify(opts.body)
  }
  return new NextRequest('https://example.test/api/auth/change-password', init)
}

function validTokenFor(sub: string) {
  mockVerify.mockImplementation(async () => ({ valid: true, payload: { sub, type: 'user', roles: [] } }))
  return 'good'
}

describe('POST /api/auth/change-password', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    mockChangePassword.mockResolvedValue({ success: true })
  })

  it('无 token -> 401 且不调用服务', async () => {
    const res = await POST(req({ token: null, body: { currentPassword: 'a', newPassword: 'b' } }))
    expect(res.status).toBe(401)
    expect(mockChangePassword).not.toHaveBeenCalled()
  })

  it('cookie 鉴权可用（auth_token）', async () => {
    validTokenFor('user-1')
    const res = await POST(req({ token: null, cookie: 'auth_token=good', body: { currentPassword: 'old', newPassword: 'NewPass1' } }))
    expect(res.status).toBe(200)
    expect(mockChangePassword).toHaveBeenCalledWith('user-1', 'old', 'NewPass1')
  })

  it('成功 -> 200 {requireReLogin:true}', async () => {
    validTokenFor('user-1')
    const res = await POST(req({ token: 'good', body: { currentPassword: 'old', newPassword: 'NewPass1' } }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ success: true, requireReLogin: true })
  })

  it('当前密码错误 -> 400 透传服务错误文案', async () => {
    validTokenFor('user-1')
    mockChangePassword.mockResolvedValue({ success: false, error: 'Current password is incorrect' })
    const res = await POST(req({ token: 'good', body: { currentPassword: 'wrong', newPassword: 'NewPass1' } }))
    const body = await res.json()
    expect(res.status).toBe(400)
    expect(body.error).toBe('Current password is incorrect')
  })

  it('新密码太弱 -> 400', async () => {
    validTokenFor('user-1')
    mockChangePassword.mockResolvedValue({ success: false, error: 'New password is too weak' })
    const res = await POST(req({ token: 'good', body: { currentPassword: 'old', newPassword: 'weak' } }))
    expect(res.status).toBe(400)
  })

  it('用户不存在 -> 404', async () => {
    validTokenFor('user-9')
    mockChangePassword.mockResolvedValue({ success: false, error: 'User not found' })
    const res = await POST(req({ token: 'good', body: { currentPassword: 'old', newPassword: 'NewPass1' } }))
    expect(res.status).toBe(404)
  })

  it('body.user_id 与 token 主体不一致 -> 403 且不调用服务（IDOR 防护）', async () => {
    validTokenFor('user-1')
    const res = await POST(
      req({ token: 'good', body: { user_id: 'victim', currentPassword: 'old', newPassword: 'NewPass1' } })
    )
    expect(res.status).toBe(403)
    expect(mockChangePassword).not.toHaveBeenCalled()
  })

  it('agent 类型 token -> 403', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'agent-1', type: 'agent', roles: [] } })
    const res = await POST(req({ token: 'good', body: { currentPassword: 'old', newPassword: 'NewPass1' } }))
    expect(res.status).toBe(403)
    expect(mockChangePassword).not.toHaveBeenCalled()
  })

  it('缺 currentPassword/newPassword -> 400（不调用服务）', async () => {
    validTokenFor('user-1')
    const res1 = await POST(req({ token: 'good', body: { newPassword: 'NewPass1' } }))
    expect(res1.status).toBe(400)
    const res2 = await POST(req({ token: 'good', body: { currentPassword: 'old' } }))
    expect(res2.status).toBe(400)
    expect(mockChangePassword).not.toHaveBeenCalled()
  })

  it('非对象 body -> 400', async () => {
    validTokenFor('user-1')
    const res = await POST(req({ token: 'good', body: 'nope' }))
    expect(res.status).toBe(400)
    expect(mockChangePassword).not.toHaveBeenCalled()
  })
})
