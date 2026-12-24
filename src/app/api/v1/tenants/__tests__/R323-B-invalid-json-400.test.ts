/**
 * R323-B 契约测试：v1/tenants 子树 —— 非法 JSON / 非对象 body 语义应为 400（非 500）。
 *
 * 覆盖的改动点：
 *   - POST /api/v1/tenants                （src/app/api/v1/tenants/route.ts）
 *   - PUT  /api/v1/tenants/[id]           （src/app/api/v1/tenants/[id]/route.ts）
 *   - POST /api/v1/tenants/accept         （.../accept/route.ts）
 *   - POST /api/v1/tenants/switch         （.../switch/route.ts）
 *   - POST /api/v1/tenants/login          （.../login/route.ts）
 *   - POST /api/v1/tenants/invite         （.../invite/route.ts）
 *   - POST /api/v1/tenants/transfer       （.../transfer/route.ts）
 *
 * 每个端点覆盖：非法 JSON → 400、null body → 400、数组 body → 400、
 *               正常 body → 2xx、鉴权失败 → 401/403（若有鉴权）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const h = vi.hoisted(() => ({
  // tenants 列表 / 单条
  createTenant: vi.fn(),
  updateTenant: vi.fn(),
  getTenant: vi.fn(),
  listUserTenants: vi.fn(),
  auditLog: vi.fn(),
  auditLogDataChange: vi.fn(),
  identity: null as unknown,
  permissionResult: null as NextResponse | null,
  // tenant auth
  verifyAndGetContext: vi.fn(),
  acceptInvite: vi.fn(),
  switchTenant: vi.fn(),
  login: vi.fn(),
  inviteToTenant: vi.fn(),
  transferUser: vi.fn(),
  authMiddlewareResult: null as unknown,
}))

vi.mock('@/lib/tenant/service', () => ({
  tenantService: {
    createTenant: h.createTenant,
    updateTenant: h.updateTenant,
    getTenant: h.getTenant,
    listUserTenants: h.listUserTenants,
  },
}))

vi.mock('@/lib/security/audit', () => ({
  auditService: { log: h.auditLog, logDataChange: h.auditLogDataChange },
}))

vi.mock('@/lib/tenant/middleware', () => ({
  requirePermission: () => async () => h.permissionResult ?? undefined,
}))

vi.mock('@/lib/tenant/identity', () => ({
  requireIdentity: async () => h.identity,
}))

vi.mock('@/lib/auth/tenant', () => ({
  tenantAuthService: {
    verifyAndGetContext: h.verifyAndGetContext,
    acceptInvite: h.acceptInvite,
    switchTenant: h.switchTenant,
    login: h.login,
    inviteToTenant: h.inviteToTenant,
    transferUser: h.transferUser,
  },
  tenantAuthMiddleware: async () => h.authMiddlewareResult,
}))

vi.mock('@/lib/auth/tenant/service', () => ({
  tenantAuthService: {
    login: h.login,
  },
}))

import { POST as POST_TENANTS } from '../route'
import { PUT as PUT_TENANT } from '../[id]/route'
import { POST as POST_ACCEPT } from '../accept/route'
import { POST as POST_SWITCH } from '../switch/route'
import { POST as POST_LOGIN } from '../login/route'
import { POST as POST_INVITE } from '../invite/route'
import { POST as POST_TRANSFER } from '../transfer/route'

const JSON_HEADERS = { 'Content-Type': 'application/json' }
const USER = { userId: 'user-001', tenantId: 't-1', source: 'token' as const }
const TENANT = { id: 't-1', name: 'Acme', slug: 'acme', plan: 'pro', status: 'active' }

function rawRequest(url: string, rawBody: string, token?: string): NextRequest {
  const headers: Record<string, string> = { ...JSON_HEADERS }
  if (token) headers['authorization'] = `Bearer ${token}`
  return new NextRequest(new URL(url, 'http://localhost'), {
    method: 'POST',
    headers,
    body: rawBody,
  } as any)
}

function jsonRequest(url: string, body: unknown, token?: string): NextRequest {
  return rawRequest(url, JSON.stringify(body), token)
}

beforeEach(() => {
  vi.clearAllMocks()
  h.identity = { ...USER }
  h.permissionResult = null
  h.authMiddlewareResult = { context: { userId: 'user-001', tenantId: 't-1' } }
  h.createTenant.mockResolvedValue(TENANT)
  h.updateTenant.mockResolvedValue(TENANT)
  h.getTenant.mockResolvedValue(TENANT)
  h.listUserTenants.mockResolvedValue([TENANT])
  h.auditLog.mockResolvedValue(undefined)
  h.auditLogDataChange.mockResolvedValue(undefined)
  h.verifyAndGetContext.mockResolvedValue({ userId: 'user-001', tenantId: 't-1' })
  h.acceptInvite.mockResolvedValue({ success: true, tenantId: 't-1' })
  h.switchTenant.mockResolvedValue({ success: true, token: 'new-token' })
  h.login.mockResolvedValue({ success: true, token: 'new-token' })
  h.inviteToTenant.mockResolvedValue({ success: true, invitationId: 'inv_1' })
  h.transferUser.mockResolvedValue({ success: true })
})

describe('R323-B: v1/tenants 子树 —— 非法 JSON body 语义（500 → 400）', () => {
  describe('POST /api/v1/tenants', () => {
    it('非法 JSON → 400，且不创建租户', async () => {
      const res = await POST_TENANTS(rawRequest('/api/v1/tenants', 'not-json'))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('VALIDATION_ERROR')
      expect(h.createTenant).not.toHaveBeenCalled()
    })

    it('null body → 400，且不创建租户', async () => {
      const res = await POST_TENANTS(rawRequest('/api/v1/tenants', 'null'))
      expect(res.status).toBe(400)
      expect(h.createTenant).not.toHaveBeenCalled()
    })

    it('数组 body → 400，且不创建租户', async () => {
      const res = await POST_TENANTS(rawRequest('/api/v1/tenants', '[]'))
      expect(res.status).toBe(400)
      expect(h.createTenant).not.toHaveBeenCalled()
    })

    it('正常 body → 201（成功路径语义不变）', async () => {
      const res = await POST_TENANTS(
        jsonRequest('/api/v1/tenants', {
          name: 'Acme',
          slug: 'acme',
          plan: 'pro',
          isolationMode: 'shared',
        })
      )
      expect(res.status).toBe(201)
      expect(h.createTenant).toHaveBeenCalled()
    })

    it('鉴权失败 → 401（维持既有语义）', async () => {
      h.identity = NextResponse.json({ success: false }, { status: 401 })
      const res = await POST_TENANTS(rawRequest('/api/v1/tenants', 'not-json'))
      expect(res.status).toBe(401)
      expect(h.createTenant).not.toHaveBeenCalled()
    })
  })

  describe('PUT /api/v1/tenants/[id]', () => {
    const P = { params: Promise.resolve({ id: 't-1' }) }

    it('非法 JSON → 400，且不更新租户', async () => {
      const res = await PUT_TENANT(rawRequest('/api/v1/tenants/t-1', 'not-json'), P)
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('VALIDATION_ERROR')
      expect(h.updateTenant).not.toHaveBeenCalled()
    })

    it('null body → 400，且不更新租户', async () => {
      const res = await PUT_TENANT(rawRequest('/api/v1/tenants/t-1', 'null'), P)
      expect(res.status).toBe(400)
      expect(h.updateTenant).not.toHaveBeenCalled()
    })

    it('正常 body → 200（成功路径语义不变）', async () => {
      const res = await PUT_TENANT(jsonRequest('/api/v1/tenants/t-1', { name: 'Acme 2' }), P)
      expect(res.status).toBe(200)
      expect(h.updateTenant).toHaveBeenCalled()
    })
  })

  describe('POST /api/v1/tenants/accept', () => {
    it('非法 JSON → 400，且不受理', async () => {
      const res = await POST_ACCEPT(rawRequest('/api/v1/tenants/accept', 'not-json', 'tok'))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.acceptInvite).not.toHaveBeenCalled()
    })

    it('null body → 400，且不受理', async () => {
      const res = await POST_ACCEPT(rawRequest('/api/v1/tenants/accept', 'null', 'tok'))
      expect(res.status).toBe(400)
      expect(h.acceptInvite).not.toHaveBeenCalled()
    })

    it('正常 body → 2xx（成功路径语义不变）', async () => {
      const res = await POST_ACCEPT(
        jsonRequest('/api/v1/tenants/accept', { token: 'invite-token' }, 'tok')
      )
      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(300)
      expect(h.acceptInvite).toHaveBeenCalled()
    })

    it('鉴权失败 → 401（维持既有语义）', async () => {
      const res = await POST_ACCEPT(
        jsonRequest('/api/v1/tenants/accept', { token: 'invite-token' })
      )
      expect(res.status).toBe(401)
      expect(h.acceptInvite).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/v1/tenants/switch', () => {
    it('非法 JSON → 400，且不切换', async () => {
      const res = await POST_SWITCH(rawRequest('/api/v1/tenants/switch', 'not-json', 'tok'))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.switchTenant).not.toHaveBeenCalled()
    })

    it('null body → 400，且不切换', async () => {
      const res = await POST_SWITCH(rawRequest('/api/v1/tenants/switch', 'null', 'tok'))
      expect(res.status).toBe(400)
      expect(h.switchTenant).not.toHaveBeenCalled()
    })

    it('正常 body → 2xx（成功路径语义不变）', async () => {
      const res = await POST_SWITCH(
        jsonRequest('/api/v1/tenants/switch', { targetTenantId: 't-1' }, 'tok')
      )
      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(300)
      expect(h.switchTenant).toHaveBeenCalled()
    })

    it('鉴权失败 → 401（维持既有语义）', async () => {
      h.authMiddlewareResult = NextResponse.json({ success: false }, { status: 401 })
      const res = await POST_SWITCH(rawRequest('/api/v1/tenants/switch', 'not-json', 'tok'))
      expect(res.status).toBe(401)
      expect(h.switchTenant).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/v1/tenants/login', () => {
    it('非法 JSON → 400，且不登录', async () => {
      const res = await POST_LOGIN(rawRequest('/api/v1/tenants/login', 'not-json'))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.login).not.toHaveBeenCalled()
    })

    it('null body → 400，且不登录', async () => {
      const res = await POST_LOGIN(rawRequest('/api/v1/tenants/login', 'null'))
      expect(res.status).toBe(400)
      expect(h.login).not.toHaveBeenCalled()
    })

    it('正常 body → 2xx（成功路径语义不变）', async () => {
      const res = await POST_LOGIN(
        jsonRequest('/api/v1/tenants/login', { email: 'a@b.c', password: 'pw' })
      )
      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(300)
      expect(h.login).toHaveBeenCalled()
    })
  })

  describe('POST /api/v1/tenants/invite', () => {
    it('非法 JSON → 400，且不邀请', async () => {
      const res = await POST_INVITE(rawRequest('/api/v1/tenants/invite', 'not-json', 'tok'))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.inviteToTenant).not.toHaveBeenCalled()
    })

    it('null body → 400，且不邀请', async () => {
      const res = await POST_INVITE(rawRequest('/api/v1/tenants/invite', 'null', 'tok'))
      expect(res.status).toBe(400)
      expect(h.inviteToTenant).not.toHaveBeenCalled()
    })

    it('正常 body → 2xx（成功路径语义不变）', async () => {
      const res = await POST_INVITE(
        jsonRequest(
          '/api/v1/tenants/invite',
          { targetTenantId: 't-1', email: 'x@y.z', role: 'member' },
          'tok'
        )
      )
      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(300)
      expect(h.inviteToTenant).toHaveBeenCalled()
    })

    it('鉴权失败 → 401（维持既有语义）', async () => {
      h.authMiddlewareResult = NextResponse.json({ success: false }, { status: 401 })
      const res = await POST_INVITE(rawRequest('/api/v1/tenants/invite', 'not-json', 'tok'))
      expect(res.status).toBe(401)
      expect(h.inviteToTenant).not.toHaveBeenCalled()
    })
  })

  describe('POST /api/v1/tenants/transfer', () => {
    it('非法 JSON → 400，且不转移', async () => {
      const res = await POST_TRANSFER(rawRequest('/api/v1/tenants/transfer', 'not-json', 'tok'))
      expect(res.status).toBe(400)
      expect((await res.json()).error.code).toBe('INVALID_REQUEST')
      expect(h.transferUser).not.toHaveBeenCalled()
    })

    it('null body → 400，且不转移', async () => {
      const res = await POST_TRANSFER(rawRequest('/api/v1/tenants/transfer', 'null', 'tok'))
      expect(res.status).toBe(400)
      expect(h.transferUser).not.toHaveBeenCalled()
    })

    it('正常 body → 2xx（成功路径语义不变）', async () => {
      const res = await POST_TRANSFER(
        jsonRequest(
          '/api/v1/tenants/transfer',
          {
            userId: 'u-2',
            sourceTenantId: 't-1',
            targetTenantId: 't-2',
            targetRole: 'member',
          },
          'tok'
        )
      )
      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(300)
      expect(h.transferUser).toHaveBeenCalled()
    })

    it('鉴权失败 → 401（维持既有语义）', async () => {
      h.authMiddlewareResult = NextResponse.json({ success: false }, { status: 401 })
      const res = await POST_TRANSFER(rawRequest('/api/v1/tenants/transfer', 'not-json', 'tok'))
      expect(res.status).toBe(401)
      expect(h.transferUser).not.toHaveBeenCalled()
    })
  })
})
