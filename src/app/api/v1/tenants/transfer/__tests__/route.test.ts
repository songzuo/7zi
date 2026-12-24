/**
 * @fileoverview POST /api/v1/tenants/transfer — 端点层 + 真实中间件分支固化 (T649)。
 *
 * 真实实现（src/app/api/v1/tenants/transfer/route.ts）：
 *   - L15 : `tenantAuthMiddleware(request)`（真实中间件，src/lib/auth/tenant/middleware.ts:163）
 *   - L16-18: 中间件返回 NextResponse 时**直接透传**（401/403/404 均由此产生）
 *   - L21 : `const body = await request.json()`
 *   - L24-35: 缺 userId/sourceTenantId/targetTenantId/targetRole → 400 INVALID_REQUEST
 *   - L38 : `tenantAuthService.transferUser(context, body)`
 *   - L40-42: result.success === false → 400
 *   - L44 : 成功 → 200
 *   - L45-57: 异常 → 500 INTERNAL_ERROR
 *
 * 中间件真实语义（src/lib/auth/tenant/middleware.ts）：
 *   - L167-179 无 token → 401 AUTHENTICATION_REQUIRED
 *   - L182-194 token 非法 → 401 INVALID_TOKEN
 *   - L197-209 租户不存在 → 404 TENANT_NOT_FOUND
 *   - L211-222 租户非 active → 403 TENANT_INACTIVE
 *   - L225-241 调用者不是该租户成员 → 403 ACCESS_DENIED（租户隔离）
 *
 * 边界策略（对齐 T648 的做法）：
 *   - `@/lib/auth/tenant` 用 importOriginal 恢复**真实** tenantAuthMiddleware /
 *     generateTenantToken，只把 `tenantAuthService.transferUser` 换成可控桩
 *     （避免在端点单里重建 cross-tenant 的源/目标租户成员校验与 isAdmin 逻辑，
 *      那部分由 src/lib/auth/tenant/__tests__/cross-tenant.test.ts 覆盖）。
 *   - `@/lib/tenant/service` 是外部边界（DB），整体桩掉。
 *   - 全局 tests/setup.ts 里没有租户中间件的 always-admin 桩，但仍显式
 *     importOriginal 以免将来 setup 增加桩后本文件假绿。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockGetTenant: vi.fn(),
  mockGetTenantContext: vi.fn(),
  mockTransferUser: vi.fn(),
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: {
    getTenant: h.mockGetTenant,
    getTenantContext: h.mockGetTenantContext,
    listUserTenants: vi.fn().mockResolvedValue([]),
  },
}))

vi.mock('@/lib/auth/tenant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/tenant')>()
  return {
    ...actual,
    tenantAuthService: {
      ...actual.tenantAuthService,
      transferUser: h.mockTransferUser,
    },
  }
})

import { POST } from '../route'
import { generateTenantToken } from '@/lib/auth/tenant'

const TENANT_ID = 'tenant-src-001'
const TARGET_TENANT_ID = 'tenant-dst-002'
const TRANSFEREE = 'user-being-transferred'
const SENTINEL_ROLE = 'superadmin'

const BASE_BODY = {
  userId: TRANSFEREE,
  sourceTenantId: TENANT_ID,
  targetTenantId: TARGET_TENANT_ID,
  targetRole: 'member',
}

/** 生成真实中间件可验证的租户 JWT（jose 在全局 vi-mocks 里是可控替身） */
async function issueToken(overrides: Partial<Record<string, unknown>> = {}) {
  return generateTenantToken(
    {
      userId: 'user-admin-001',
      email: 'admin@example.com',
      tenantId: TENANT_ID,
      tenantSlug: 'src',
      tenantPlan: 'professional',
      tenantStatus: 'active',
      tenantRole: 'owner',
      role: 'owner',
      roles: [],
      permissions: [],
      customPermissions: [],
      isOwner: true,
      isAdmin: true,
      ...overrides,
    } as never,
    3600,
  )
}

function req(opts: { bearer?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.bearer !== null) headers.authorization = `Bearer ${opts.bearer ?? 'real-token'}`
  return new NextRequest('http://localhost/api/v1/tenants/transfer', {
    method: 'POST',
    headers,
    body: JSON.stringify(opts.body ?? BASE_BODY),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockGetTenant.mockResolvedValue({ id: TENANT_ID, status: 'active' })
  h.mockGetTenantContext.mockResolvedValue({
    userId: 'user-admin-001',
    tenantId: TENANT_ID,
    tenantSlug: 'src',
    tenantPlan: 'professional',
    tenantStatus: 'active',
    userRole: 'owner',
    permissions: [],
  })
  h.mockTransferUser.mockResolvedValue({ success: true })
})

describe('POST /api/v1/tenants/transfer — 端点分支 (T649)', () => {
  describe('401 未登录 / 无效凭据（真实中间件）', () => {
    it('401 AUTHENTICATION_REQUIRED: 无 Authorization header —— 不触发下游', async () => {
      const res = await POST(req({ bearer: null }))
      expect(res.status).toBe(401)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('AUTHENTICATION_REQUIRED')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
      expect(h.mockGetTenant).not.toHaveBeenCalled()
    })

    it('401 INVALID_TOKEN: 伪造/非法 JWT —— 不触发下游', async () => {
      const res = await POST(req({ bearer: 'not-a-jwt' }))
      expect(res.status).toBe(401)
      const body = await res.json()
      expect(body.error.code).toBe('INVALID_TOKEN')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })
  })

  describe('租户隔离拒绝路径（真实中间件）', () => {
    it('404 TENANT_NOT_FOUND: token 里的租户不存在', async () => {
      const token = await issueToken()
      h.mockGetTenant.mockResolvedValue(null)
      const res = await POST(req({ bearer: token }))
      expect(res.status).toBe(404)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('TENANT_NOT_FOUND')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })

    it('403 TENANT_INACTIVE: 租户状态非 active', async () => {
      const token = await issueToken()
      h.mockGetTenant.mockResolvedValue({ id: TENANT_ID, status: 'suspended' })
      const res = await POST(req({ bearer: token }))
      expect(res.status).toBe(403)
      const body = await res.json()
      expect(body.error.code).toBe('TENANT_INACTIVE')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })

    it('403 ACCESS_DENIED: 调用者不是该租户成员 —— 拒绝且不触碰下游', async () => {
      const token = await issueToken()
      h.mockGetTenantContext.mockResolvedValue(null)
      const res = await POST(req({ bearer: token }))
      expect(res.status).toBe(403)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('ACCESS_DENIED')
      expect(body.error.message).toBe('Access denied to this tenant')
      // 越权拒绝后不得有任何转移动作
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })

    it('403 ACCESS_DENIED: 拒绝响应不泄露目标用户与角色信息', async () => {
      const token = await issueToken()
      h.mockGetTenantContext.mockResolvedValue(null)
      const res = await POST(req({ bearer: token }))
      const text = JSON.stringify(await res.json())
      expect(text).not.toContain(TRANSFEREE)
      expect(text).not.toContain(TARGET_TENANT_ID)
      expect(text).not.toContain(SENTINEL_ROLE)
    })
  })

  describe('400 参数校验与业务拒绝', () => {
    it('400 INVALID_REQUEST: 缺 userId', async () => {
      const token = await issueToken()
      const res = await POST(req({ bearer: token, body: { ...BASE_BODY, userId: undefined } }))
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error.code).toBe('INVALID_REQUEST')
      expect(body.error.message).toContain('userId')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })

    it('400 INVALID_REQUEST: 缺 sourceTenantId', async () => {
      const token = await issueToken()
      const res = await POST(req({ bearer: token, body: { ...BASE_BODY, sourceTenantId: '' } }))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })

    it('400 INVALID_REQUEST: 缺 targetTenantId', async () => {
      const token = await issueToken()
      const res = await POST(req({ bearer: token, body: { ...BASE_BODY, targetTenantId: undefined } }))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })

    it('400 INVALID_REQUEST: 缺 targetRole', async () => {
      const token = await issueToken()
      const res = await POST(req({ bearer: token, body: { ...BASE_BODY, targetRole: '' } }))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })

    it('400: 业务层拒绝（非管理员/非双租户成员）时回显业务错误', async () => {
      const token = await issueToken()
      h.mockTransferUser.mockResolvedValue({
        success: false,
        error: 'Admin privileges required in both tenants',
      })
      const res = await POST(req({ bearer: token }))
      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error).toBe('Admin privileges required in both tenants')
    })
  })

  describe('200 合法路径', () => {
    it('200: 合法管理员转移成功，transferUser 收到 (context, body)', async () => {
      const token = await issueToken()
      const res = await POST(req({ bearer: token }))
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.success).toBe(true)
      expect(h.mockTransferUser).toHaveBeenCalledTimes(1)
      const [ctx, reqBody] = h.mockTransferUser.mock.calls[0]
      expect(ctx.userId).toBe('user-admin-001')
      expect(ctx.tenantId).toBe(TENANT_ID)
      expect(reqBody).toMatchObject(BASE_BODY)
    })

    it('200: 业务拒绝但 success=false 时是 400 而非 200', async () => {
      const token = await issueToken()
      h.mockTransferUser.mockResolvedValue({
        success: false,
        error: 'User is not a member of the source tenant',
      })
      const res = await POST(req({ bearer: token }))
      expect(res.status).toBe(400)
    })
  })

  describe('500 内部错误', () => {
    it('500 INTERNAL_ERROR: transferUser 抛异常时兜底且不回显异常细节', async () => {
      const token = await issueToken()
      h.mockTransferUser.mockRejectedValue(new Error('boom-detail-xyz'))
      const res = await POST(req({ bearer: token }))
      expect(res.status).toBe(500)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('INTERNAL_ERROR')
      expect(JSON.stringify(body)).not.toContain('boom-detail-xyz')
    })

    it('400 INVALID_REQUEST: 请求体非 JSON（R323-B：客户端错误，非 500）', async () => {
      const token = await issueToken()
      const request = new NextRequest('http://localhost/api/v1/tenants/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', authorization: `Bearer ${token}` },
        body: '{not-json',
      })
      const res = await POST(request)
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.mockTransferUser).not.toHaveBeenCalled()
    })
  })
})
