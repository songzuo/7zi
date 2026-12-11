/**
 * @fileoverview Fixed authorization tests for
 * /api/rbac/roles/[roleId]/permissions  GET|POST|DELETE  (T648, T643 P0).
 *
 * Every verb sits behind `withAdmin` — i.e. ADMIN role only
 * (`withRole(Role.ADMIN)` in `@/lib/auth/middleware-rbac`). MANAGER, which
 * passes the users/[userId]/roles gate, is deliberately NOT enough here.
 *
 * Strategy (mirrors src/lib/auth/__tests__/middleware-rbac-coverage.test.ts):
 * restore the REAL middleware via importOriginal (the global tests/setup.ts
 * stub would otherwise make every caller an admin and fake-green the 403
 * branch). Only the external boundaries are stubbed:
 *   - authenticateToken          (@/lib/auth/service)
 *   - repository functions       (@/lib/permissions/repository)
 * The real `@/lib/permissions/rbac` helpers run unmocked.
 *
 * Denial assertions are observable: status/code, no `data`, no sentinel
 * permission values echoed, and the downstream repository functions
 * (`getRoleById`, `getPermissionsByRole`, `assignPermissionsToRole`,
 * `removePermissionsFromRole`) never called — so a denied write provably
 * cannot mutate a role's permission set.
 *
 * Note the second, unrelated 403 in this route: POST/DELETE against a
 * system role return 403 SYSTEM_ROLE_PROTECTED *after* the admin gate.
 * That branch is pinned too, so the two 403s stay distinguishable by code.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockGetUserPermissionContext: vi.fn(),
  mockGetRoleById: vi.fn(),
  mockGetPermissionsByRole: vi.fn(),
  mockAssignPermissionsToRole: vi.fn(),
  mockRemovePermissionsFromRole: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.mockAuthenticateToken }))

vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.mockGetUserPermissionContext,
  getRoleById: h.mockGetRoleById,
  getPermissionsByRole: h.mockGetPermissionsByRole,
  assignPermissionsToRole: h.mockAssignPermissionsToRole,
  removePermissionsFromRole: h.mockRemovePermissionsFromRole,
}))

vi.mock('@/lib/auth/middleware-rbac', async (importOriginal) =>
  importOriginal<typeof import('@/lib/auth/middleware-rbac')>(),
)

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { GET, POST, DELETE } from '../route'
import { Permission, Role } from '@/lib/permissions/types'

const TOKEN = 'valid-token-value-1234567890'
const ROLE_ID = Role.MEMBER
// Sentinel permission that must never leak into a denied response.
const SECRET_PERMISSION = Permission.SYSTEM_MANAGE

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
function req(verb: Verb, opts: { bearer?: string | null; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (opts.bearer !== null) headers.authorization = `Bearer ${opts.bearer ?? TOKEN}`
  return new NextRequest(`http://localhost/api/rbac/roles/${ROLE_ID}/permissions`, {
    method: verb,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  })
}

const params = { params: Promise.resolve({ roleId: ROLE_ID }) }
const handlers: Record<Verb, typeof GET> = { GET, POST, DELETE }
const writeBody = { permissions: [Permission.USER_READ] }

function expectNoRepositoryCall() {
  expect(h.mockGetRoleById).not.toHaveBeenCalled()
  expect(h.mockGetPermissionsByRole).not.toHaveBeenCalled()
  expect(h.mockAssignPermissionsToRole).not.toHaveBeenCalled()
  expect(h.mockRemovePermissionsFromRole).not.toHaveBeenCalled()
}

beforeEach(() => {
  vi.clearAllMocks()
  authenticateAs('user-member', [Role.MEMBER])
  h.mockGetRoleById.mockResolvedValue({
    id: ROLE_ID,
    name: 'Member',
    permissions: [SECRET_PERMISSION],
    isSystem: false,
  })
  h.mockGetPermissionsByRole.mockResolvedValue([SECRET_PERMISSION])
  h.mockAssignPermissionsToRole.mockResolvedValue(undefined)
  h.mockRemovePermissionsFromRole.mockResolvedValue(undefined)
})

afterEach(() => vi.restoreAllMocks())

describe('/api/rbac/roles/[roleId]/permissions — 401/403 matrix (T648)', () => {
  it.each(['GET', 'POST', 'DELETE'] as Verb[])(
    '401 UNAUTHORIZED: %s without Authorization header; no repository call',
    async (verb) => {
      const res = await handlers[verb](
        req(verb, { bearer: null, body: verb === 'GET' ? undefined : writeBody }),
        params,
      )
      expect(res.status).toBe(401)
      expect((await res.json()).error.code).toBe('UNAUTHORIZED')
      expectNoRepositoryCall()
    },
  )

  it.each(['GET', 'POST', 'DELETE'] as Verb[])(
    '401 INVALID_TOKEN: %s with a token authenticateToken rejects',
    async (verb) => {
      h.mockAuthenticateToken.mockResolvedValue(null)
      const res = await handlers[verb](
        req(verb, { body: verb === 'GET' ? undefined : writeBody }),
        params,
      )
      expect(res.status).toBe(401)
      expect((await res.json()).error.code).toBe('INVALID_TOKEN')
      expectNoRepositoryCall()
    },
  )

  it.each(['GET', 'POST', 'DELETE'] as Verb[])(
    '403 FORBIDDEN: %s as MEMBER — admin gate fires before any repository access, nothing leaks',
    async (verb) => {
      const res = await handlers[verb](
        req(verb, { body: verb === 'GET' ? undefined : writeBody }),
        params,
      )
      expect(res.status).toBe(403)
      const body = await res.json()
      expect(body.success).toBe(false)
      expect(body.error.code).toBe('FORBIDDEN')
      expect(body.data).toBeUndefined()
      expect(JSON.stringify(body)).not.toContain(SECRET_PERMISSION)
      expectNoRepositoryCall()
    },
  )

  it('403 for MANAGER too — this route is ADMIN-only, unlike users/[userId]/roles', async () => {
    authenticateAs('user-manager', [Role.MANAGER])
    for (const verb of ['GET', 'POST', 'DELETE'] as Verb[]) {
      const res = await handlers[verb](
        req(verb, { body: verb === 'GET' ? undefined : writeBody }),
        params,
      )
      expect(res.status).toBe(403)
    }
    expectNoRepositoryCall()
  })

  it('denied (500 INTERNAL_ERROR) when the caller has NO permission context — pinned actual behaviour, access still denied', async () => {
    // NOTE (T648 finding, see report): withRole returns 500
    // 'Permission context not available' when getUserPermissionContext
    // yields null, instead of a semantically correct 401/403. The request
    // is still denied and no repository call happens, so this is a
    // status-code defect, NOT an authorization bypass. Pinned here so a
    // future fix must update this test deliberately.
    h.mockGetUserPermissionContext.mockResolvedValue(null)
    const res = await GET(req('GET'), params)
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
    expectNoRepositoryCall()
  })

  it('200 GET as ADMIN returns the role permissions', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await GET(req('GET'), params)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.roleId).toBe(ROLE_ID)
    expect(body.data.permissions).toContain(SECRET_PERMISSION)
    expect(h.mockGetRoleById).toHaveBeenCalledWith(ROLE_ID)
    expect(h.mockGetPermissionsByRole).toHaveBeenCalledWith(ROLE_ID)
  })

  it('200 POST as ADMIN assigns permissions to a non-system role', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await POST(req('POST', { body: writeBody }), params)
    expect(res.status).toBe(200)
    expect(h.mockAssignPermissionsToRole).toHaveBeenCalledWith(
      ROLE_ID,
      [Permission.USER_READ],
      'user-admin',
    )
  })

  it('200 DELETE as ADMIN removes permissions', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    const res = await DELETE(req('DELETE', { body: writeBody }), params)
    expect(res.status).toBe(200)
    expect(h.mockRemovePermissionsFromRole).toHaveBeenCalledWith(ROLE_ID, [Permission.USER_READ])
  })

  it('distinct 403: ADMIN POST to a SYSTEM role → 403 SYSTEM_ROLE_PROTECTED, no mutation', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    h.mockGetRoleById.mockResolvedValue({
      id: ROLE_ID,
      name: 'Member',
      permissions: [],
      isSystem: true,
    })
    const res = await POST(req('POST', { body: writeBody }), params)
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('SYSTEM_ROLE_PROTECTED')
    expect(h.mockAssignPermissionsToRole).not.toHaveBeenCalled()
  })

  it('distinct 403: ADMIN DELETE from a SYSTEM role → 403 SYSTEM_ROLE_PROTECTED, no mutation', async () => {
    authenticateAs('user-admin', [Role.ADMIN])
    h.mockGetRoleById.mockResolvedValue({
      id: ROLE_ID,
      name: 'Member',
      permissions: [],
      isSystem: true,
    })
    const res = await DELETE(req('DELETE', { body: writeBody }), params)
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('SYSTEM_ROLE_PROTECTED')
    expect(h.mockRemovePermissionsFromRole).not.toHaveBeenCalled()
  })
})
