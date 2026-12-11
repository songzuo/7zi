/**
 * T846 安全契约测试 — GET/POST /api/rbac/users/[userId]/permissions
 *
 * 真跑：真实 withUserAuth 中间件（401）、路由越权判定（403，仅本人或 admin）、
 * 权限/角色检查逻辑、状态码。
 * 只桩外部边界：authenticateToken（session）、getUserRoles（DB）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockGetUserPermissionContext: vi.fn(),
  mockGetUserRoles: vi.fn(),
}))

vi.mock('@/lib/auth/middleware-rbac', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/middleware-rbac')>()
  return actual
})
vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.mockAuthenticateToken }))
vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.mockGetUserPermissionContext,
  getUserRoles: h.mockGetUserRoles,
  getAllPermissions: vi.fn().mockResolvedValue([]),
  getAllRoles: vi.fn().mockResolvedValue([]),
  getAllRolesWithCount: vi.fn().mockResolvedValue([]),
  getRoleById: vi.fn().mockResolvedValue(null),
  createRole: vi.fn(),
}))

import { GET, POST } from '../route'

const BASE = 'http://localhost/api/rbac/users'
const ME = 'me-token-1234567890'
const ADMIN = 'admin-token-123456'

function ctx(userId: string, roles: string[]) {
  h.mockAuthenticateToken.mockResolvedValue({
    user: { id: userId },
    context: { userId, email: `${userId}@x.com`, roles },
  })
  h.mockGetUserPermissionContext.mockResolvedValue({
    userId, roles, permissions: roles.includes('admin') ? ['user:read'] : ['user:read'],
  })
}

function getReq(userId: string, token?: string) {
  return new NextRequest(`${BASE}/${userId}/permissions`, {
    method: 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}
function postReq(userId: string, body: unknown, token?: string) {
  return new NextRequest(`${BASE}/${userId}/permissions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}
const params = (userId: string) => ({ params: Promise.resolve({ userId }) })

beforeEach(() => vi.clearAllMocks())

describe('GET /api/rbac/users/[userId]/permissions — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await GET(getReq('user-a'), params('user-a'))
    expect(res.status).toBe(401)
  })

  it('403 FORBIDDEN：普通用户查看他人权限（越权）', async () => {
    ctx('user-a', ['user'])
    const res = await GET(getReq('user-b', ME), params('user-b'))
    expect(res.status).toBe(403)
    expect((await res.json()).error.code).toBe('FORBIDDEN')
    expect(h.mockGetUserRoles).not.toHaveBeenCalled()
  })

  it('200：查看本人权限', async () => {
    ctx('user-a', ['user'])
    h.mockGetUserRoles.mockResolvedValue(['user'])
    const res = await GET(getReq('user-a', ME), params('user-a'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.userId).toBe('user-a')
    expect(body.data.roles).toEqual(['user'])
  })

  it('200：admin 查看他人权限', async () => {
    ctx('admin-1', ['admin'])
    h.mockGetUserRoles.mockResolvedValue(['manager'])
    const res = await GET(getReq('user-b', ADMIN), params('user-b'))
    expect(res.status).toBe(200)
    expect((await res.json()).data.roles).toEqual(['manager'])
  })

  it('500：getUserRoles 抛异常', async () => {
    ctx('user-a', ['user'])
    h.mockGetUserRoles.mockRejectedValue(new Error('db down'))
    const res = await GET(getReq('user-a', ME), params('user-a'))
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
  })
})

describe('POST /api/rbac/users/[userId]/permissions/check — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await POST(postReq('user-a', { permissions: ['user:read'] }), params('user-a'))
    expect(res.status).toBe(401)
  })

  it('403：检查他人权限被拒', async () => {
    ctx('user-a', ['user'])
    const res = await POST(postReq('user-b', { permissions: ['user:read'] }, ME), params('user-b'))
    expect(res.status).toBe(403)
  })

  it('200：本人权限与角色校验结果', async () => {
    ctx('user-a', ['user'])
    h.mockGetUserRoles.mockResolvedValue(['user'])
    const res = await POST(
      postReq('user-a', { permissions: ['user:read'], roles: ['user'] }, ME),
      params('user-a')
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.permissions).toEqual(['user:read'])
    expect(body.data.roles).toEqual(['user'])
  })

  it('500：getUserRoles 抛异常', async () => {
    ctx('user-a', ['user'])
    h.mockGetUserRoles.mockRejectedValue(new Error('db down'))
    const res = await POST(postReq('user-a', { permissions: [] }, ME), params('user-a'))
    expect(res.status).toBe(500)
  })
})
