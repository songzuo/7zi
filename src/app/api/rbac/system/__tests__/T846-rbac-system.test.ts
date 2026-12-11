/**
 * T846 安全契约测试 — GET /api/rbac/system（admin-only）
 *
 * 真跑：真实 withAdmin 中间件（401/403）、路由状态组装、状态码。
 * 只桩外部边界：authenticateToken、权限仓库（DB）、seed 模块（DB 初始化）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockGetUserPermissionContext: vi.fn(),
  mockGetSeedingStats: vi.fn(),
}))

vi.mock('@/lib/auth/middleware-rbac', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/middleware-rbac')>()
  return actual
})
vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.mockAuthenticateToken }))
vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.mockGetUserPermissionContext,
  getAllPermissions: vi.fn().mockResolvedValue([]),
  getAllRoles: vi.fn().mockResolvedValue([]),
  getAllRolesWithCount: vi.fn().mockResolvedValue([]),
  getRoleById: vi.fn().mockResolvedValue(null),
  createRole: vi.fn(),
  getUserRoles: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/lib/permissions/seed', () => ({
  getSeedingStats: h.mockGetSeedingStats,
  needsSeeding: vi.fn().mockResolvedValue(false),
  seedDefaultRolesAndPermissions: vi.fn().mockResolvedValue({ success: true }),
  resetToDefaults: vi.fn().mockResolvedValue({ success: true }),
}))

import { GET } from '../route'

const URL = 'http://localhost/api/rbac/system'
function req(token?: string) {
  return new NextRequest(URL, {
    method: 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

beforeEach(() => vi.clearAllMocks())

describe('GET /api/rbac/system — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
  })

  it('403：普通成员角色无权限', async () => {
    h.mockAuthenticateToken.mockResolvedValue({
      user: { id: 'user-1' },
      context: { userId: 'user-1', email: 'u@x.com', roles: ['user'] },
    })
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'user-1', roles: ['user'], permissions: [],
    })
    const res = await GET(req('member-token-123456'))
    expect(res.status).toBe(403)
  })

  it('200：admin 返回系统初始化状态', async () => {
    h.mockAuthenticateToken.mockResolvedValue({
      user: { id: 'admin-1' },
      context: { userId: 'admin-1', email: 'admin@x.com', roles: ['admin'] },
    })
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'admin-1', roles: ['admin'], permissions: [],
    })
    h.mockGetSeedingStats.mockResolvedValue({
      rolesInDb: 5, permissionsInDb: 40, defaultRolesCount: 5, needsSeeding: false,
    })
    const res = await GET(req('admin-token-123456'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.systemInitialized).toBe(true)
    expect(body.data.rolesInDb).toBe(5)
  })

  it('500：getSeedingStats 抛异常', async () => {
    h.mockAuthenticateToken.mockResolvedValue({
      user: { id: 'admin-1' },
      context: { userId: 'admin-1', email: 'admin@x.com', roles: ['admin'] },
    })
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'admin-1', roles: ['admin'], permissions: [],
    })
    h.mockGetSeedingStats.mockRejectedValue(new Error('db down'))
    const res = await GET(req('admin-token-123456'))
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
  })
})
