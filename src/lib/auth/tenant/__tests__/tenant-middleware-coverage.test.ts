/**
 * @fileoverview tenant/middleware.ts coverage — T552.
 *
 * Zero prior coverage for tenantAuthMiddleware / extractTenantInfo /
 * requireTenantPermission / requireTenantRole / requireAdminMiddleware /
 * requireOwnerMiddleware / checkUserPermission / getUserTenantContexts
 * (existing tenant-auth.test.ts covers only generate/verifyTenantToken).
 *
 * Real NextRequest + real jose sign/verify (generateTenantToken is used to
 * mint tokens under test); only `tenantService` (the data boundary) is
 * stubbed, mirroring tenant-auth.test.ts. A local vi.mock for
 * '../middleware' (importOriginal) overrides any global stub, keeping the
 * real module.
 *
 * Regression locked here (T552 bug #2): requireTenantPermission accepted
 * `perm_{resource}_write` as a fallback for EVERY action, including
 * `delete`/`execute`. The sibling `checkUserPermission` in the same file
 * already restricts the write fallback to write actions exactly because
 * unconditional fallback grants delete to write-only users. The middleware
 * factory now follows the same rule; "write must not imply delete" below
 * fails against the old code.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const { mockGetTenant, mockGetTenantContext, mockListUserTenants } = vi.hoisted(() => ({
  mockGetTenant: vi.fn(),
  mockGetTenantContext: vi.fn(),
  mockListUserTenants: vi.fn(),
}))

vi.mock('../../../tenant/service', () => ({
  tenantService: {
    getTenant: mockGetTenant,
    getTenantContext: mockGetTenantContext,
    listUserTenants: mockListUserTenants,
  },
}))

vi.mock('../../../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock('../middleware', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../middleware')>()
  return actual
})

import {
  extractTenantInfo,
  generateTenantToken,
  tenantAuthMiddleware,
  requireTenantPermission,
  requireTenantRole,
  requireAdminMiddleware,
  requireOwnerMiddleware,
  checkUserPermission,
  getUserTenantContexts,
} from '../middleware'
import type { TenantUserContext } from '../types'
import { TenantMemberRole, TenantPlan, TenantStatus } from '../../../tenant/types'

const SECRET = 'test-secret-key-for-testing'
const TENANT_ID = 'tenant_123'

function baseContext(overrides: Partial<TenantUserContext> = {}): TenantUserContext {
  return {
    userId: 'user_123',
    email: 'test@example.com',
    role: TenantMemberRole.MEMBER,
    roles: [],
    permissions: ['perm_users_read'],
    customPermissions: [],
    tenantId: TENANT_ID,
    tenantSlug: 'test-tenant',
    tenantPlan: TenantPlan.PROFESSIONAL,
    tenantStatus: TenantStatus.ACTIVE,
    tenantRole: TenantMemberRole.MEMBER,
    isOwner: false,
    isAdmin: false,
    ...overrides,
  }
}

function tenantRowFields() {
  return {
    tenantId: TENANT_ID,
    tenantSlug: 'test-tenant',
    tenantPlan: TenantPlan.PROFESSIONAL,
    tenantStatus: TenantStatus.ACTIVE,
    userId: 'user_123',
  }
}

async function authedRequest(ctx: TenantUserContext, init: RequestInit = {}): Promise<NextRequest> {
  const token = await generateTenantToken(ctx)
  return new NextRequest('http://localhost/api/test', {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.headers as Record<string, string> | undefined) },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.JWT_SECRET = SECRET
  mockGetTenant.mockResolvedValue({ id: TENANT_ID, status: 'active' })
  mockGetTenantContext.mockResolvedValue({
    ...tenantRowFields(),
    userRole: TenantMemberRole.MEMBER,
    permissions: ['perm_users_read'],
  })
  mockListUserTenants.mockResolvedValue([{ id: TENANT_ID }])
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('extractTenantInfo', () => {
  it('prefers x-tenant-id / x-tenant-slug headers', () => {
    const req = new NextRequest('http://acme.example.com/api/v1/tenant/other', {
      headers: { 'x-tenant-id': 't-header', 'x-tenant-slug': 'acme' },
    })
    expect(extractTenantInfo(req)).toEqual({ tenantId: 't-header', tenantSlug: 'acme' })
  })

  it('header id only → slug undefined', () => {
    const req = new NextRequest('http://localhost/api/x', {
      headers: { 'x-tenant-id': 't-only' },
    })
    expect(extractTenantInfo(req)).toEqual({ tenantId: 't-only', tenantSlug: undefined })
  })

  it('falls back to /api/v1/tenant/{id}/ path segment', () => {
    const req = new NextRequest('http://localhost/api/v1/tenant/t-path/members')
    expect(extractTenantInfo(req)).toEqual({ tenantId: 't-path' })
  })

  it('falls back to non-reserved subdomain as slug', () => {
    const req = new NextRequest('http://acme.example.com/dashboard', {
      headers: { host: 'acme.example.com' },
    })
    expect(extractTenantInfo(req)).toEqual({ tenantSlug: 'acme' })
  })

  it('reserved subdomains (www/api/app) yield no slug', () => {
    for (const sub of ['www', 'api', 'app']) {
      const req = new NextRequest(`http://${sub}.example.com/dashboard`, {
        headers: { host: `${sub}.example.com` },
      })
      expect(extractTenantInfo(req)).toEqual({})
    }
  })

  it('returns {} when nothing identifies a tenant', () => {
    const req = new NextRequest('http://localhost/dashboard')
    expect(extractTenantInfo(req)).toEqual({})
  })
})

describe('tenantAuthMiddleware', () => {
  it('401 AUTHENTICATION_REQUIRED without any token', async () => {
    const res = await tenantAuthMiddleware(new NextRequest('http://localhost/api/test'))
    expect(res).toBeInstanceOf(NextResponse)
    expect((res as NextResponse).status).toBe(401)
    expect((await (res as NextResponse).json()).error.code).toBe('AUTHENTICATION_REQUIRED')
    expect(mockGetTenant).not.toHaveBeenCalled()
  })

  it('401 INVALID_TOKEN for a malformed bearer token (tenant lookup not reached)', async () => {
    const req = new NextRequest('http://localhost/api/test', {
      headers: { authorization: 'Bearer not-a-jwt' },
    })
    const res = await tenantAuthMiddleware(req)
    expect((res as NextResponse).status).toBe(401)
    expect((await (res as NextResponse).json()).error.code).toBe('INVALID_TOKEN')
    expect(mockGetTenant).not.toHaveBeenCalled()
  })

  it('accepts token from cookie', async () => {
    const token = await generateTenantToken(baseContext())
    const req = new NextRequest('http://localhost/api/test', {
      headers: { cookie: `token=${token}` },
    })
    const res = await tenantAuthMiddleware(req)
    expect(res).not.toBeInstanceOf(NextResponse)
    expect((res as { context: TenantUserContext }).context.userId).toBe('user_123')
  })

  it('accepts token from query param', async () => {
    const token = await generateTenantToken(baseContext())
    const req = new NextRequest(`http://localhost/api/test?token=${token}`)
    const res = await tenantAuthMiddleware(req)
    expect(res).not.toBeInstanceOf(NextResponse)
  })

  it('Authorization header takes precedence: invalid header token → 401 even with valid cookie', async () => {
    const token = await generateTenantToken(baseContext())
    const req = new NextRequest('http://localhost/api/test', {
      headers: { authorization: 'Bearer garbage.token.here', cookie: `token=${token}` },
    })
    const res = await tenantAuthMiddleware(req)
    expect((res as NextResponse).status).toBe(401)
  })

  it('404 TENANT_NOT_FOUND when tenant row missing', async () => {
    mockGetTenant.mockResolvedValue(null)
    const res = await tenantAuthMiddleware(await authedRequest(baseContext()))
    expect((res as NextResponse).status).toBe(404)
    expect((await (res as NextResponse).json()).error.code).toBe('TENANT_NOT_FOUND')
  })

  it('403 TENANT_INACTIVE when tenant status is not active', async () => {
    mockGetTenant.mockResolvedValue({ id: TENANT_ID, status: 'suspended' })
    const res = await tenantAuthMiddleware(await authedRequest(baseContext()))
    expect((res as NextResponse).status).toBe(403)
    expect((await (res as NextResponse).json()).error.code).toBe('TENANT_INACTIVE')
  })

  it('403 ACCESS_DENIED when user is not a tenant member', async () => {
    mockGetTenantContext.mockResolvedValue(null)
    const res = await tenantAuthMiddleware(await authedRequest(baseContext()))
    expect((res as NextResponse).status).toBe(403)
    expect((await (res as NextResponse).json()).error.code).toBe('ACCESS_DENIED')
  })

  it('success returns context with permissions refreshed from tenant service (DB wins over JWT)', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_fresh_read'],
    })
    const ctx = baseContext({ permissions: ['perm_stale_read'] })
    const res = await tenantAuthMiddleware(await authedRequest(ctx))
    expect(res).not.toBeInstanceOf(NextResponse)
    expect((res as { context: TenantUserContext }).context.permissions).toEqual(['perm_fresh_read'])
    expect(mockGetTenantContext).toHaveBeenCalledWith('user_123', TENANT_ID)
  })
})

describe('requireTenantPermission', () => {
  it('passes (void) when user holds the exact permission', async () => {
    const req = await authedRequest(baseContext())
    const res = await requireTenantPermission('users', 'read')(req)
    expect(res).toBeUndefined()
  })

  it('403 PERMISSION_DENIED when permission missing', async () => {
    const req = await authedRequest(baseContext())
    const res = await requireTenantPermission('users', 'delete')(req)
    expect(res).toBeInstanceOf(NextResponse)
    expect((res as NextResponse).status).toBe(403)
    expect((await (res as NextResponse).json()).error.code).toBe('PERMISSION_DENIED')
  })

  it('BUG-2 REGRESSION: write permission must NOT imply delete', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_users_write'],
    })
    const req = await authedRequest(baseContext({ permissions: ['perm_users_write'] }))
    const res = await requireTenantPermission('users', 'delete')(req)
    expect(res).toBeInstanceOf(NextResponse)
    expect((res as NextResponse).status).toBe(403)
  })

  it('write permission still satisfies a write action (fallback preserved for writes)', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_users_write'],
    })
    const req = await authedRequest(baseContext({ permissions: ['perm_users_write'] }))
    const res = await requireTenantPermission('users', 'write')(req)
    expect(res).toBeUndefined()
  })

  it('wildcard perm_*_* satisfies any action', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_*_*'],
    })
    const req = await authedRequest(baseContext({ permissions: ['perm_*_*'] }))
    const res = await requireTenantPermission('users', 'delete')(req)
    expect(res).toBeUndefined()
  })

  it('propagates auth failure (401) instead of permission check', async () => {
    const res = await requireTenantPermission('users', 'read')(
      new NextRequest('http://localhost/api/test'),
    )
    expect((res as NextResponse).status).toBe(401)
  })
})

describe('requireTenantRole / requireAdminMiddleware / requireOwnerMiddleware', () => {
  it('requireTenantRole passes for allowed role', async () => {
    const req = await authedRequest(baseContext())
    expect(await requireTenantRole(TenantMemberRole.MEMBER)(req)).toBeUndefined()
  })

  it('requireTenantRole 403 ROLE_DENIED for disallowed role', async () => {
    const req = await authedRequest(baseContext())
    const res = await requireTenantRole(TenantMemberRole.ADMIN)(req)
    expect((res as NextResponse).status).toBe(403)
    const body = await (res as NextResponse).json()
    expect(body.error.code).toBe('ROLE_DENIED')
    expect(body.error.current).toBe(TenantMemberRole.MEMBER)
  })

  it('requireAdminMiddleware rejects member, accepts admin, accepts owner (owner ⇒ admin)', async () => {
    const memberReq = await authedRequest(baseContext())
    const denied = await requireAdminMiddleware(memberReq)
    expect((denied as NextResponse).status).toBe(403)
    expect((await (denied as NextResponse).json()).error.code).toBe('ADMIN_REQUIRED')

    const adminReq = await authedRequest(
      baseContext({ tenantRole: TenantMemberRole.ADMIN, role: TenantMemberRole.ADMIN }),
    )
    expect(await requireAdminMiddleware(adminReq)).toBeUndefined()

    const ownerReq = await authedRequest(
      baseContext({ tenantRole: TenantMemberRole.OWNER, role: TenantMemberRole.OWNER }),
    )
    expect(await requireAdminMiddleware(ownerReq)).toBeUndefined()
  })

  it('requireOwnerMiddleware rejects admin, accepts owner', async () => {
    const adminReq = await authedRequest(
      baseContext({ tenantRole: TenantMemberRole.ADMIN, role: TenantMemberRole.ADMIN }),
    )
    const denied = await requireOwnerMiddleware(adminReq)
    expect((denied as NextResponse).status).toBe(403)
    expect((await (denied as NextResponse).json()).error.code).toBe('OWNER_REQUIRED')

    const ownerReq = await authedRequest(
      baseContext({ tenantRole: TenantMemberRole.OWNER, role: TenantMemberRole.OWNER }),
    )
    expect(await requireOwnerMiddleware(ownerReq)).toBeUndefined()
  })
})

describe('checkUserPermission', () => {
  it('true for exact permission', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_users_read'],
    })
    expect(await checkUserPermission('user_123', TENANT_ID, 'users', 'read')).toBe(true)
  })

  it('false for missing permission', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_users_read'],
    })
    expect(await checkUserPermission('user_123', TENANT_ID, 'users', 'delete')).toBe(false)
  })

  it('write fallback applies to write-ish actions (create/update/write/edit)', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_users_write'],
    })
    for (const action of ['create', 'update', 'write', 'edit']) {
      expect(await checkUserPermission('user_123', TENANT_ID, 'users', action)).toBe(true)
    }
  })

  it('write fallback does NOT apply to delete/execute/read', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_users_write'],
    })
    for (const action of ['delete', 'execute', 'read']) {
      expect(await checkUserPermission('user_123', TENANT_ID, 'users', action)).toBe(false)
    }
  })

  it('wildcard perm_*_* grants everything', async () => {
    mockGetTenantContext.mockResolvedValue({
      ...tenantRowFields(),
      userRole: TenantMemberRole.MEMBER,
      permissions: ['perm_*_*'],
    })
    expect(await checkUserPermission('user_123', TENANT_ID, 'users', 'delete')).toBe(true)
  })

  it('false when user has no tenant context', async () => {
    mockGetTenantContext.mockResolvedValue(null)
    expect(await checkUserPermission('user_123', TENANT_ID, 'users', 'read')).toBe(false)
  })

  it('false (fail-closed, no throw) when tenant service throws', async () => {
    mockGetTenantContext.mockRejectedValue(new Error('db down'))
    expect(await checkUserPermission('user_123', TENANT_ID, 'users', 'read')).toBe(false)
  })
})

describe('getUserTenantContexts', () => {
  it('builds a context per tenant, skipping tenants without membership context', async () => {
    mockListUserTenants.mockResolvedValue([{ id: TENANT_ID }, { id: 'tenant_gone' }])
    mockGetTenantContext.mockImplementation(async (_userId: string, tenantId: string) =>
      tenantId === TENANT_ID
        ? {
            ...tenantRowFields(),
            userRole: TenantMemberRole.ADMIN,
            permissions: ['perm_users_read'],
          }
        : null,
    )
    const contexts = await getUserTenantContexts('user_123')
    expect(contexts).toHaveLength(1)
    expect(contexts[0].tenantId).toBe(TENANT_ID)
    expect(contexts[0].isAdmin).toBe(true)
  })

  it('returns [] when user belongs to no tenants', async () => {
    mockListUserTenants.mockResolvedValue([])
    expect(await getUserTenantContexts('user_123')).toEqual([])
  })
})
