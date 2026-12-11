/**
 * @fileoverview Fixed authorization tests for
 * GET /api/rbac/users/[userId]/permissions  (T648, follow-up to T643 P0).
 *
 * The endpoint itself is the guard: `withUserAuth` only authenticates, then
 * the handler 403s when `context.userId !== userId` and the caller is not an
 * ADMIN (route.ts:24-38). The pre-existing sibling suites
 * (rbac/permissions, rbac/roles) mock the middleware with an always-admin
 * bypass, so this branch had zero coverage.
 *
 * Strategy (mirrors src/lib/auth/__tests__/middleware-rbac-coverage.test.ts):
 * restore the REAL middleware via importOriginal (the global tests/setup.ts
 * stub would otherwise make every caller an admin and fake-green the 403
 * branch). Only the two external boundaries are stubbed:
 *   - authenticateToken          (@/lib/auth/service)
 *   - repository functions       (@/lib/permissions/repository)
 * The real `@/lib/permissions/rbac` helpers (`getPermissionsForRoles`,
 * `hasAnyPermission`, ...) run unmocked.
 *
 * Denial assertions are observable, not just cosmetic:
 *   - status 403 and error.code FORBIDDEN
 *   - response body carries neither a `data` block nor the target user's
 *     roles/permissions (leak check against sentinel values)
 *   - `getUserRoles` (the downstream permission lookup) is never called
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockGetUserPermissionContext: vi.fn(),
  mockGetUserRoles: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.mockAuthenticateToken }))

vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.mockGetUserPermissionContext,
  getUserRoles: h.mockGetUserRoles,
}))

vi.mock('@/lib/auth/middleware-rbac', async (importOriginal) =>
  importOriginal<typeof import('@/lib/auth/middleware-rbac')>(),
)

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { GET, POST } from '../route'
import { Role } from '@/lib/permissions/types'

const TOKEN = 'valid-token-value-1234567890'
const SELF_ID = 'user-self'
const TARGET_ID = 'user-target-victim'
// Sentinel values that must never appear in a denied response body.
const SECRET_ROLE = Role.MANAGER
const SECRET_PERMISSION = 'system:manage'

function ctxFor(overrides: Record<string, unknown> = {}) {
  return {
    context: {
      userId: SELF_ID,
      email: 'self@example.com',
      role: Role.MEMBER,
      roles: [Role.MEMBER],
      permissions: [],
      customPermissions: [],
      ...overrides,
    },
  }
}

function authenticateAs(userId: string, roles: Role[]) {
  h.mockAuthenticateToken.mockResolvedValue(ctxFor({ userId, roles }))
  h.mockGetUserPermissionContext.mockResolvedValue({
    userId,
    roles,
    permissions: [],
    customPermissions: [],
  })
}

function req(url: string, init: { bearer?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (init.bearer !== null) headers.authorization = `Bearer ${init.bearer ?? TOKEN}`
  return new NextRequest(url, {
    method: init.body !== undefined ? 'POST' : 'GET',
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  })
}

const params = (userId: string) => ({ params: Promise.resolve({ userId }) })

beforeEach(() => {
  vi.clearAllMocks()
  authenticateAs(SELF_ID, [Role.MEMBER])
  // The target user's *real* roles — used by the success paths, and by the
  // leak assertions which prove they are not echoed on denial.
  h.mockGetUserRoles.mockResolvedValue([SECRET_ROLE, Role.MEMBER])
})

afterEach(() => vi.restoreAllMocks())

describe('GET /api/rbac/users/[userId]/permissions — 401/403 matrix (T648)', () => {
  const url = (id: string) => `http://localhost/api/rbac/users/${id}/permissions`

  it('401 UNAUTHORIZED without Authorization header; downstream lookup never runs', async () => {
    const res = await GET(req(url(TARGET_ID), { bearer: null }), params(TARGET_ID))
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('UNAUTHORIZED')
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('401 INVALID_TOKEN with a short bearer token; authenticateToken is not even consulted', async () => {
    const res = await GET(req(url(TARGET_ID), { bearer: 'short' }), params(TARGET_ID))
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('INVALID_TOKEN')
    expect(h.mockAuthenticateToken).not.toHaveBeenCalled()
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('401 INVALID_TOKEN when authenticateToken rejects the token', async () => {
    h.mockAuthenticateToken.mockResolvedValue(null)
    const res = await GET(req(url(TARGET_ID)), params(TARGET_ID))
    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('INVALID_TOKEN')
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('403 FORBIDDEN when a non-admin member reads ANOTHER user — no data, no downstream lookup', async () => {
    const res = await GET(req(url(TARGET_ID)), params(TARGET_ID))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.data).toBeUndefined()
    const text = JSON.stringify(body)
    expect(text).not.toContain(SECRET_ROLE)
    expect(text).not.toContain(SECRET_PERMISSION)
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('403 also when the caller has NO permission context at all (repository returns null)', async () => {
    h.mockGetUserPermissionContext.mockResolvedValue(null)
    const res = await GET(req(url(TARGET_ID)), params(TARGET_ID))
    expect(res.status).toBe(403)
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('200 self-service: a user may read their OWN permissions', async () => {
    const res = await GET(req(url(SELF_ID)), params(SELF_ID))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.userId).toBe(SELF_ID)
    expect(body.data.roles).toContain(SECRET_ROLE)
    expect(h.mockGetUserRoles).toHaveBeenCalledWith(SELF_ID)
  })

  it('200 admin override: an ADMIN may read ANY user\'s permissions', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await GET(req(url(TARGET_ID)), params(TARGET_ID))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.userId).toBe(TARGET_ID)
    expect(body.data.roles).toContain(SECRET_ROLE)
    expect(h.mockGetUserRoles).toHaveBeenCalledWith(TARGET_ID)
  })

  it('403 (not 200) for a MANAGER reading another user — only ADMIN overrides self-read', async () => {
    authenticateAs('user-manager', [Role.MANAGER])
    const res = await GET(req(url(TARGET_ID)), params(TARGET_ID))
    expect(res.status).toBe(403)
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })
})

describe('POST /api/rbac/users/[userId]/permissions (check) — same guard (T648)', () => {
  it('401 without Authorization header', async () => {
    const res = await POST(
      req('http://localhost/api/rbac/users/x/permissions', {
        bearer: null,
        body: { permissions: ['user:read'] },
      }),
      params(TARGET_ID),
    )
    expect(res.status).toBe(401)
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('403 FORBIDDEN for a non-admin member checking ANOTHER user; no lookup, no leak', async () => {
    const res = await POST(
      req(`http://localhost/api/rbac/users/${TARGET_ID}/permissions`, {
        body: { permissions: ['user:read'] },
      }),
      params(TARGET_ID),
    )
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error.code).toBe('FORBIDDEN')
    expect(body.data).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain(SECRET_ROLE)
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('200 self-check still works for the owner', async () => {
    const res = await POST(
      req(`http://localhost/api/rbac/users/${SELF_ID}/permissions`, {
        body: { permissions: ['user:read'] },
      }),
      params(SELF_ID),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.userId).toBe(SELF_ID)
    expect(h.mockGetUserRoles).toHaveBeenCalledWith(SELF_ID)
  })

  it('200 admin check on another user still works', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await POST(
      req(`http://localhost/api/rbac/users/${TARGET_ID}/permissions`, {
        body: { permissions: ['user:read'] },
      }),
      params(TARGET_ID),
    )
    expect(res.status).toBe(200)
    expect((await res.json()).data.userId).toBe(TARGET_ID)
  })
})
