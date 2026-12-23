/**
 * @fileoverview middleware-rbac.ts coverage — T552.
 *
 * Zero prior coverage for this module. Real NextRequest objects and the real
 * middleware logic are exercised; only the two external boundaries are
 * stubbed: `authenticateToken` (service boundary) and
 * `getUserPermissionContext` (repository boundary). The rbac helpers from
 * `@/lib/permissions/rbac` are NOT mocked — they are the code under test's
 * collaborator and run for real.
 *
 * Regression locked here (T552 bug #1): `hasAllPermissions` in
 * `@/lib/permissions/rbac` returns a `PermissionCheckResult` object
 * (`{ allowed, missingPermissions?, reason? }`), which is always truthy.
 * middleware-rbac used `if (!hasAllPermissions(...))` — never true — so
 * `withPermissions` NEVER returned 403 and any authenticated user passed
 * every permission gate. The fix reads `.allowed`; the "missing permission
 * must be 403" case below fails against the old code.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const { mockAuthenticateToken, mockGetUserPermissionContext } = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockGetUserPermissionContext: vi.fn(),
}))

vi.mock('../service', () => ({
  authenticateToken: mockAuthenticateToken,
}))

vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: mockGetUserPermissionContext,
}))

// tests/setup.ts -> src/test/vi-mocks.ts globally replaces
// '../lib/auth/middleware-rbac' with an always-admin bypass stub for
// non-auth suites. This suite targets the REAL middleware, so restore the
// actual module here (importOriginal bypasses the global stub) while keeping
// the two boundary mocks above. Real `@/lib/permissions/rbac` helpers run.
vi.mock('../middleware-rbac', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../middleware-rbac')>()
  return actual
})

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import {
  withUserAuth,
  withPermissions,
  withAnyPermission,
  withRole,
  withAnyRole,
  withAdmin,
  withManagerOrAdmin,
  withOptionalAuth,
  type RBACUserContext,
} from '../middleware-rbac'
import { Permission, Role } from '@/lib/permissions/types'

const LONG_TOKEN = 'valid-token-value-1234567890'

function makeRequest(authHeader?: string): NextRequest {
  const headers: Record<string, string> = {}
  if (authHeader !== undefined) headers.authorization = authHeader
  return new NextRequest('http://localhost/api/test', { headers })
}

function okHandler() {
  // 声明真实的 handler 签名 (request, context)：
  // 零参实现会让 mock 元组被推断为 []，访问 mock.calls[0][1] 报 TS2493，
  // 且 context 会被判为 possibly undefined（TS18048/TS2532）。
  // context 声明为 `RBACUserContext | null`：withOptionalAuth 的签名允许 null，
  // withUserAuth 则传入非 null 值——两者都能匹配该 mock 类型。
  return vi.fn(async (_request: NextRequest, _context: RBACUserContext | null) =>
    NextResponse.json({ ok: true }, { status: 200 })
  )
}

async function bodyOf(res: NextResponse) {
  return res.json()
}

function authContext(overrides: Record<string, unknown> = {}) {
  return {
    user: { id: 'user-1' },
    context: {
      userId: 'user-1',
      email: 'u@example.com',
      role: Role.MEMBER,
      roles: [Role.MEMBER],
      permissions: [],
      customPermissions: [],
      ...overrides,
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateToken.mockResolvedValue(authContext())
  mockGetUserPermissionContext.mockResolvedValue({
    userId: 'user-1',
    roles: [Role.MEMBER],
    permissions: [Permission.USER_READ],
    customPermissions: [],
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('withUserAuth', () => {
  it('401 when Authorization header is missing', async () => {
    const handler = okHandler()
    const res = await withUserAuth(makeRequest(), handler)
    expect(res.status).toBe(401)
    expect((await bodyOf(res)).error.code).toBe('UNAUTHORIZED')
    expect(handler).not.toHaveBeenCalled()
  })

  it('401 when Authorization scheme is not Bearer', async () => {
    const res = await withUserAuth(makeRequest(`Basic ${LONG_TOKEN}`), okHandler())
    expect(res.status).toBe(401)
  })

  it('401 INVALID_TOKEN when bearer token is shorter than 10 chars', async () => {
    const res = await withUserAuth(makeRequest('Bearer short'), okHandler())
    expect(res.status).toBe(401)
    expect((await bodyOf(res)).error.code).toBe('INVALID_TOKEN')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('401 INVALID_TOKEN when authenticateToken rejects the token', async () => {
    mockAuthenticateToken.mockResolvedValue(null)
    const handler = okHandler()
    const res = await withUserAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(401)
    expect((await bodyOf(res)).error.code).toBe('INVALID_TOKEN')
    expect(handler).not.toHaveBeenCalled()
    expect(mockAuthenticateToken).toHaveBeenCalledWith(LONG_TOKEN)
  })

  it('passes RBAC context to handler on success', async () => {
    const handler = okHandler()
    const res = await withUserAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    const ctx = handler.mock.calls[0]![1]!
    expect(ctx.userId).toBe('user-1')
    expect(ctx.requestId).toMatch(/^req_/)
    expect(ctx.permissionContext!.roles).toEqual([Role.MEMBER])
    expect(ctx.permissionContext!.permissions).toEqual([Permission.USER_READ])
  })

  it('permissionContext is undefined when repository returns null (handler still runs)', async () => {
    mockGetUserPermissionContext.mockResolvedValue(null)
    const handler = okHandler()
    const res = await withUserAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(200)
    expect(handler.mock.calls[0]![1]!.permissionContext).toBeUndefined()
  })

  it('【修复后】degrades to 200 (permissionContext undefined) when permission repository throws', async () => {
    // R318-B (D3): the RBAC permission context is enhancement information, not
    // the authentication decision. A broken RBAC store must not turn a valid
    // token into a 500 — the request degrades to permissionContext=undefined.
    mockGetUserPermissionContext.mockRejectedValue(new Error('database exploded'))
    const handler = okHandler()
    const res = await withUserAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0]![1]!.permissionContext).toBeUndefined()
    expect(handler.mock.calls[0]![1]!.userId).toBe('user-1')
  })

  it('【修复后】degradation does not weaken the auth gate: invalid token still 401', async () => {
    mockGetUserPermissionContext.mockRejectedValue(new Error('database exploded'))
    mockAuthenticateToken.mockResolvedValue(null)
    const handler = okHandler()
    const res = await withUserAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(401)
    expect((await bodyOf(res)).error.code).toBe('INVALID_TOKEN')
    expect(handler).not.toHaveBeenCalled()
  })

  it('401 UNAUTHORIZED when thrown error looks like an auth/token error', async () => {
    mockAuthenticateToken.mockRejectedValue(new Error('JWT signature verification failed'))
    const res = await withUserAuth(makeRequest(`Bearer ${LONG_TOKEN}`), okHandler())
    expect(res.status).toBe(401)
    expect((await bodyOf(res)).error.code).toBe('UNAUTHORIZED')
  })
})

describe('withPermissions (REGRESSION: must actually enforce)', () => {
  it('allows handler when user has the required permission', async () => {
    const handler = okHandler()
    const res = await withPermissions(Permission.USER_READ)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      handler,
    )
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('BUG-1 REGRESSION: 403 when user lacks the required permission', async () => {
    // Context has only USER_READ; require USER_DELETE.
    const handler = okHandler()
    const res = await withPermissions(Permission.USER_DELETE)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      handler,
    )
    expect(res.status).toBe(403)
    expect((await bodyOf(res)).error.code).toBe('FORBIDDEN')
    expect(handler).not.toHaveBeenCalled()
  })

  it('403 when user has one of two required permissions (ALL semantics)', async () => {
    const handler = okHandler()
    const res = await withPermissions(Permission.USER_READ, Permission.TASK_READ)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      handler,
    )
    expect(res.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })

  it('500 when permissionContext is unavailable', async () => {
    mockGetUserPermissionContext.mockResolvedValue(null)
    const res = await withPermissions(Permission.USER_READ)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      okHandler(),
    )
    expect(res.status).toBe(500)
    expect((await bodyOf(res)).error.code).toBe('INTERNAL_ERROR')
  })

  it('401 (not 403) when unauthenticated — auth runs before permission gate', async () => {
    mockAuthenticateToken.mockResolvedValue(null)
    const res = await withPermissions(Permission.USER_DELETE)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      okHandler(),
    )
    expect(res.status).toBe(401)
  })
})

describe('withAnyPermission', () => {
  it('allows when user has at least one required permission', async () => {
    const handler = okHandler()
    const res = await withAnyPermission(Permission.TASK_READ, Permission.USER_READ)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      handler,
    )
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('403 when user has none of the required permissions', async () => {
    const handler = okHandler()
    const res = await withAnyPermission(Permission.TASK_READ, Permission.USER_DELETE)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      handler,
    )
    expect(res.status).toBe(403)
    expect((await bodyOf(res)).error.code).toBe('FORBIDDEN')
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('withRole / withAnyRole / withAdmin / withManagerOrAdmin', () => {
  it('withRole allows matching role', async () => {
    const handler = okHandler()
    const res = await withRole(Role.MEMBER)(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('withRole 403 for non-matching role', async () => {
    const handler = okHandler()
    const res = await withRole(Role.ADMIN)(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(403)
    expect((await bodyOf(res)).error.code).toBe('FORBIDDEN')
    expect(handler).not.toHaveBeenCalled()
  })

  it('withRole 403 for unknown role string (not a Role enum value)', async () => {
    const res = await withRole('superuser')(makeRequest(`Bearer ${LONG_TOKEN}`), okHandler())
    expect(res.status).toBe(403)
  })

  it('withAnyRole allows when one listed role matches', async () => {
    const handler = okHandler()
    const res = await withAnyRole(Role.ADMIN, Role.MEMBER)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      handler,
    )
    expect(res.status).toBe(200)
  })

  it('withAnyRole 403 when no listed role matches', async () => {
    const res = await withAnyRole(Role.ADMIN, Role.GUEST)(
      makeRequest(`Bearer ${LONG_TOKEN}`),
      okHandler(),
    )
    expect(res.status).toBe(403)
  })

  it('withAdmin rejects plain member with 403', async () => {
    const handler = okHandler()
    const res = await withAdmin(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
  })

  it('withManagerOrAdmin allows manager', async () => {
    mockGetUserPermissionContext.mockResolvedValue({
      userId: 'user-1',
      roles: [Role.MANAGER],
      permissions: [],
      customPermissions: [],
    })
    const handler = okHandler()
    const res = await withManagerOrAdmin(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('withManagerOrAdmin rejects member with 403', async () => {
    const res = await withManagerOrAdmin(makeRequest(`Bearer ${LONG_TOKEN}`), okHandler())
    expect(res.status).toBe(403)
  })
})

describe('withOptionalAuth', () => {
  it('handler receives null context when no Authorization header', async () => {
    const handler = okHandler()
    const res = await withOptionalAuth(makeRequest(), handler)
    expect(res.status).toBe(200)
    expect(handler.mock.calls[0]![1]).toBeNull()
  })

  it('handler receives null context for short token without calling authenticateToken', async () => {
    const handler = okHandler()
    await withOptionalAuth(makeRequest('Bearer abc'), handler)
    expect(handler.mock.calls[0]![1]).toBeNull()
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('handler receives null context when token is invalid', async () => {
    mockAuthenticateToken.mockResolvedValue(null)
    const handler = okHandler()
    await withOptionalAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(handler.mock.calls[0]![1]).toBeNull()
  })

  it('handler receives real context for valid token', async () => {
    const handler = okHandler()
    const res = await withOptionalAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(200)
    expect(handler.mock.calls[0]![1]!.userId).toBe('user-1')
    expect(handler.mock.calls[0]![1]!.permissionContext!.roles).toEqual([Role.MEMBER])
  })

  it('handler receives null (never throws/401) when authenticateToken throws', async () => {
    mockAuthenticateToken.mockRejectedValue(new Error('boom'))
    const handler = okHandler()
    const res = await withOptionalAuth(makeRequest(`Bearer ${LONG_TOKEN}`), handler)
    expect(res.status).toBe(200)
    expect(handler.mock.calls[0]![1]).toBeNull()
  })
})
