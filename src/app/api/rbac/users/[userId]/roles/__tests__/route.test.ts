/**
 * @fileoverview Fixed authorization tests for
 * /api/rbac/users/[userId]/roles  GET|POST|DELETE  (T648, follow-up to T643 P0).
 *
 * Every verb is wrapped in `withManagerOrAdmin` (route.ts), i.e. the
 * ADMIN-or-MANAGER role gate in `@/lib/auth/middleware-rbac`. There is NO
 * self-service exception here — unlike the sibling permissions endpoint, a
 * plain MEMBER cannot even read their own roles through this route.
 *
 * Strategy (mirrors src/lib/auth/__tests__/middleware-rbac-coverage.test.ts):
 * restore the REAL middleware via importOriginal (the global tests/setup.ts
 * stub would otherwise make every caller pass the gate and fake-green the
 * 403 branch). Only the external boundaries are stubbed:
 *   - authenticateToken          (@/lib/auth/service)
 *   - repository functions       (@/lib/permissions/repository)
 * The real `@/lib/permissions/rbac` helpers run unmocked.
 *
 * Denial assertions are observable: status/code, no `data`, no sentinel
 * role/permission values echoed, and the downstream repository functions
 * (`getUserRoles`, `addRolesToUser`, `removeRolesFromUser`) never called —
 * so a denied write provably cannot mutate role assignments.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockGetUserPermissionContext: vi.fn(),
  mockGetUserRoles: vi.fn(),
  mockAddRolesToUser: vi.fn(),
  mockRemoveRolesFromUser: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.mockAuthenticateToken }))

vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.mockGetUserPermissionContext,
  getUserRoles: h.mockGetUserRoles,
  addRolesToUser: h.mockAddRolesToUser,
  removeRolesFromUser: h.mockRemoveRolesFromUser,
}))

vi.mock('@/lib/auth/middleware-rbac', async (importOriginal) =>
  importOriginal<typeof import('@/lib/auth/middleware-rbac')>(),
)

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { GET, POST, DELETE } from '../route'
import { Role } from '@/lib/permissions/types'

const TOKEN = 'valid-token-value-1234567890'
const TARGET_ID = 'user-target-victim'
// Sentinel permission that must never leak into a denied response.
const SECRET_PERMISSION = 'system:manage'

function authenticateAs(userId: string, roles: Role[]) {
  h.mockAuthenticateToken.mockResolvedValue({
    context: {
      userId,
      email: `${userId}@example.com`,
      role: roles[0],
      roles,
      permissions: [],
      customPermissions: [],
    },
  })
  h.mockGetUserPermissionContext.mockResolvedValue({
    userId,
    roles,
    permissions: [],
    customPermissions: [],
  })
}

type Verb = 'GET' | 'POST' | 'DELETE'
function req(verb: Verb, opts: { bearer?: string | null; body?: unknown; query?: string } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.bearer !== null) headers.authorization = `Bearer ${opts.bearer ?? TOKEN}`
  return new NextRequest(
    `http://localhost/api/rbac/users/${TARGET_ID}/roles${opts.query ?? ''}`,
    {
      method: verb,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    },
  )
}

const params = { params: Promise.resolve({ userId: TARGET_ID }) }
const handlers: Record<Verb, typeof GET> = { GET, POST, DELETE }

beforeEach(() => {
  vi.clearAllMocks()
  authenticateAs('user-member', [Role.MEMBER])
  h.mockGetUserRoles.mockResolvedValue([Role.ADMIN])
  h.mockAddRolesToUser.mockResolvedValue(undefined)
  h.mockRemoveRolesFromUser.mockResolvedValue(undefined)
})

afterEach(() => vi.restoreAllMocks())

describe('/api/rbac/users/[userId]/roles — 401/403 matrix (T648)', () => {
  it.each(['GET', 'POST', 'DELETE'] as Verb[])(
    '401 UNAUTHORIZED: %s without Authorization header; no repository call',
    async (verb) => {
      const res = await handlers[verb](
        req(verb, { bearer: null, body: verb === 'GET' ? undefined : { roles: [Role.MEMBER] } }),
        params,
      )
      expect(res.status).toBe(401)
      expect((await res.json()).error.code).toBe('UNAUTHORIZED')
      expect(h.mockGetUserRoles).not.toHaveBeenCalled()
      expect(h.mockAddRolesToUser).not.toHaveBeenCalled()
      expect(h.mockRemoveRolesFromUser).not.toHaveBeenCalled()
    },
  )

  it.each(['GET', 'POST', 'DELETE'] as Verb[])(
    '401 INVALID_TOKEN: %s with a token authenticateToken rejects',
    async (verb) => {
      h.mockAuthenticateToken.mockResolvedValue(null)
      const res = await handlers[verb](
        req(verb, { body: verb === 'GET' ? undefined : { roles: [Role.MEMBER] } }),
        params,
      )
      expect(res.status).toBe(401)
      expect((await res.json()).error.code).toBe('INVALID_TOKEN')
      expect(h.mockGetUserRoles).not.toHaveBeenCalled()
      expect(h.mockAddRolesToUser).not.toHaveBeenCalled()
      expect(h.mockRemoveRolesFromUser).not.toHaveBeenCalled()
    },
  )

  it.each(['GET', 'POST', 'DELETE'] as Verb[])(
    '403 FORBIDDEN: %s as MEMBER — gate fires before any repository access, nothing leaks, no mutation',
    async (verb) => {
      const res = await handlers[verb](
        req(verb, {
          body: verb === 'GET' ? undefined : { roles: [Role.ADMIN] },
          query: verb === 'GET' ? '?includePermissions=true' : undefined,
        }),
        params,
      )
      expect(res.status).toBe(403)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('FORBIDDEN')
      expect(body.data).toBeUndefined()
      const text = JSON.stringify(body)
      expect(text).not.toContain(Role.ADMIN)
      expect(text).not.toContain(TARGET_ID)
      expect(text).not.toContain(SECRET_PERMISSION)
      expect(h.mockGetUserRoles).not.toHaveBeenCalled()
      expect(h.mockAddRolesToUser).not.toHaveBeenCalled()
      expect(h.mockRemoveRolesFromUser).not.toHaveBeenCalled()
    },
  )

  it('403 for GUEST and VIEWER as well (only ADMIN/MANAGER pass the gate)', async () => {
    for (const role of [Role.GUEST, Role.VIEWER]) {
      authenticateAs(`user-${role}`, [role])
      const res = await GET(req('GET'), params)
      expect(res.status).toBe(403)
    }
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('denied (500 INTERNAL_ERROR) when the caller has NO permission context — pinned actual behaviour, access still denied', async () => {
    // NOTE (T648 finding, see report): withAnyRole returns 500
    // 'Permission context not available' when getUserPermissionContext
    // yields null, instead of a semantically correct 401/403. The request
    // is still denied and no repository call happens, so this is a
    // status-code defect, NOT an authorization bypass. Pinned here so a
    // future fix must update this test deliberately.
    h.mockGetUserPermissionContext.mockResolvedValue(null)
    const res = await GET(req('GET'), params)
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('no self-service exception: MEMBER cannot read even their OWN roles via this route', async () => {
    authenticateAs(TARGET_ID, [Role.MEMBER])
    const res = await GET(req('GET'), params)
    expect(res.status).toBe(403)
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('200 GET as MANAGER (allowed role) returns the target roles', async () => {
    authenticateAs('user-manager', [Role.MANAGER])
    const res = await GET(req('GET'), params)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.userId).toBe(TARGET_ID)
    expect(body.data.roles).toContain(Role.ADMIN)
    expect(h.mockGetUserRoles).toHaveBeenCalledWith(TARGET_ID)
  })

  it('200 GET as ADMIN; includePermissions=true still resolves permissions', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await GET(req('GET', { query: '?includePermissions=true' }), params)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.permissions).toContain(SECRET_PERMISSION)
  })

  it('201 POST as ADMIN adds roles (allowed role reaches the repository)', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await POST(req('POST', { body: { roles: [Role.MEMBER] } }), params)
    expect(res.status).toBe(201)
    expect(h.mockAddRolesToUser).toHaveBeenCalledWith(TARGET_ID, [Role.MEMBER], 'user-admin')
  })

  it('201 POST as MANAGER adds roles', async () => {
    authenticateAs('user-manager', [Role.MANAGER])
    const res = await POST(req('POST', { body: { roles: [Role.MEMBER] } }), params)
    expect(res.status).toBe(201)
    expect(h.mockAddRolesToUser).toHaveBeenCalledTimes(1)
  })

  it('200 DELETE as ADMIN removes roles', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await DELETE(req('DELETE', { body: { roles: [Role.MEMBER] } }), params)
    expect(res.status).toBe(200)
    expect(h.mockRemoveRolesFromUser).toHaveBeenCalledWith(TARGET_ID, [Role.MEMBER])
  })
})
