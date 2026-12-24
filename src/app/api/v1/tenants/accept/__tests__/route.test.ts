/**
 * @fileoverview POST /api/v1/tenants/accept — 端点层分支固化 (T649)。
 *
 * 真实实现（src/app/api/v1/tenants/accept/route.ts）：
 *   - L13  : `const body = await request.json()`
 *   - L16  : `if (!body.token)` → 400 INVALID_REQUEST
 *   - L30-42: 自行读 `authorization` header，必须 `Bearer ` 前缀，否则 401 UNAUTHORIZED
 *            （注意：这个端点**没有**用 tenantAuthMiddleware，是手写的 header 检查）
 *   - L45  : `tenantAuthService.verifyAndGetContext(token)`
 *   - L47-58: context 为 null → 401 INVALID_TOKEN
 *   - L61  : `tenantAuthService.acceptInvite(context.userId, body.token)`
 *   - L63-65: result.success === false → 400（body 直接回显 result）
 *   - L67  : 成功 → 200
 *   - L68-80: 任何异常 → 500 INTERNAL_ERROR
 *
 * 边界选择：本文件只桩**外部边界** `@/lib/auth/tenant`（tenantAuthService），
 * 让端点层的状态码/响应体分支被真实验证。跨租户隔离的真实语义
 * （源/目标租户成员校验、isAdmin）在
 * src/lib/auth/tenant/__tests__/cross-tenant.test.ts 里对真实实现断言。
 *
 * 拒绝路径均额外断言下游桩函数**未被调用**，防止假绿。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockVerifyAndGetContext: vi.fn(),
  mockAcceptInvite: vi.fn(),
}))

vi.mock('@/lib/auth/tenant', () => ({
  tenantAuthService: {
    verifyAndGetContext: h.mockVerifyAndGetContext,
    acceptInvite: h.mockAcceptInvite,
  },
}))

import { POST } from '../route'

const INVITE_TOKEN = 'invite-token-abcdef123456'
const USER_ID = 'user-invitee-001'
// 哨兵值：拒绝路径的响应体里绝不能出现
const SECRET_INVITE_EMAIL = 'secret-invitee@example.com'

function req(opts: { bearer?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.bearer !== null) headers.authorization = `Bearer ${opts.bearer ?? 'valid-jwt-token'}`
  return new NextRequest('http://localhost/api/v1/tenants/accept', {
    method: 'POST',
    headers,
    body: JSON.stringify(opts.body ?? { token: INVITE_TOKEN }),
  })
}

const OK_CONTEXT = {
  userId: USER_ID,
  email: 'invitee@example.com',
  tenantId: 'tenant-abc',
  tenantSlug: 'abc',
  tenantRole: 'member',
  roles: [],
  permissions: [],
  customPermissions: [],
  isOwner: false,
  isAdmin: false,
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockVerifyAndGetContext.mockResolvedValue(OK_CONTEXT)
  h.mockAcceptInvite.mockResolvedValue({ success: true })
})

describe('POST /api/v1/tenants/accept — 端点分支 (T649)', () => {
  describe('401 拒绝路径（未登录 / 无效凭据）', () => {
    it('401 UNAUTHORIZED: 没有 Authorization header —— 不调用任何下游', async () => {
      const res = await POST(req({ bearer: null }))
      expect(res.status).toBe(401)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('UNAUTHORIZED')
      expect(body.error.message).toBe('Authentication required')
      // 拒绝路径：下游服务函数一次都不能被调用
      expect(h.mockVerifyAndGetContext).not.toHaveBeenCalled()
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })

    it('401 UNAUTHORIZED: Authorization 不是 Bearer 前缀 —— 不调用任何下游', async () => {
      const headers = { 'Content-Type': 'application/json', authorization: 'Basic dXNlcjpwYXNz' }
      const request = new NextRequest('http://localhost/api/v1/tenants/accept', {
        method: 'POST',
        headers,
        body: JSON.stringify({ token: INVITE_TOKEN }),
      })
      const res = await POST(request)
      expect(res.status).toBe(401)
      expect((await res.json()).error.code).toBe('UNAUTHORIZED')
      expect(h.mockVerifyAndGetContext).not.toHaveBeenCalled()
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })

    it('401 INVALID_TOKEN: Bearer token 校验不通过（context 为 null）', async () => {
      h.mockVerifyAndGetContext.mockResolvedValue(null)
      const res = await POST(req())
      expect(res.status).toBe(401)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('INVALID_TOKEN')
      expect(body.error.message).toBe('Invalid or expired token')
      // 关键：无效 token 时绝不进入 acceptInvite
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })
  })

  describe('400 参数校验与业务拒绝', () => {
    it('400 INVALID_REQUEST: 缺 token 字段 —— 不触碰鉴权与下游', async () => {
      const res = await POST(req({ body: {} }))
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('INVALID_REQUEST')
      expect(body.error.message).toBe('token is required')
      expect(h.mockVerifyAndGetContext).not.toHaveBeenCalled()
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })

    it('400 INVALID_REQUEST: token 为空字符串 —— 同样被拦下', async () => {
      const res = await POST(req({ body: { token: '' } }))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })

    it('400: 邀请被业务层拒绝时回显业务错误，且不泄露邀请邮箱', async () => {
      h.mockAcceptInvite.mockResolvedValue({
        success: false,
        error: 'Invite email does not match your email',
      })
      const res = await POST(req())
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error).toBe('Invite email does not match your email')
      // 拒绝响应里不得回显受保护的邀请信息
      expect(JSON.stringify(body)).not.toContain(SECRET_INVITE_EMAIL)
      expect(JSON.stringify(body)).not.toContain(INVITE_TOKEN)
    })

    it('400: 过期邀请被拒绝，业务错误原样透出', async () => {
      h.mockAcceptInvite.mockResolvedValue({ success: false, error: 'Invite has expired' })
      const res = await POST(req())
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('Invite has expired')
    })
  })

  describe('200 合法路径', () => {
    it('200: 合法调用方接受邀请成功，acceptInvite 收到 (userId, token)', async () => {
      const res = await POST(req())
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(h.mockVerifyAndGetContext).toHaveBeenCalledWith('valid-jwt-token')
      expect(h.mockAcceptInvite).toHaveBeenCalledWith(USER_ID, INVITE_TOKEN)
      expect(h.mockAcceptInvite).toHaveBeenCalledTimes(1)
    })

    it('200: body 里带 token 但用户上下文来自无效 token 时仍走 401 分支', async () => {
      h.mockVerifyAndGetContext.mockResolvedValue(null)
      const res = await POST(req({ bearer: 'stale-token' }))
      expect(res.status).toBe(401)
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })
  })

  describe('500 内部错误', () => {
    it('500 INTERNAL_ERROR: 鉴权服务抛异常时兜底', async () => {
      h.mockVerifyAndGetContext.mockRejectedValue(new Error('db down'))
      const res = await POST(req())
      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('INTERNAL_ERROR')
      expect(body.error.message).toBe('Internal server error')
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })

    it('500 INTERNAL_ERROR: acceptInvite 抛异常时兜底，且不回显异常内容', async () => {
      h.mockAcceptInvite.mockRejectedValue(new Error('secret-internal-detail'))
      const res = await POST(req())
      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.error.code).toBe('INTERNAL_ERROR')
      expect(JSON.stringify(body)).not.toContain('secret-internal-detail')
    })

    it('400 INVALID_REQUEST: 请求体不是合法 JSON（R323-B：客户端错误，非 500）', async () => {
      const request = new NextRequest('http://localhost/api/v1/tenants/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', authorization: 'Bearer valid-jwt-token' },
        body: '{not-json',
      })
      const res = await POST(request)
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.mockAcceptInvite).not.toHaveBeenCalled()
    })
  })
})
