/**
 * T846 安全契约测试 — GET /api/rbac/permissions（admin-only）
 *
 * 真跑：真实 withAdmin 中间件（401/403 分支）、groupBy 分组逻辑、状态码。
 * 只桩外部边界：authenticateToken（session/JWT 校验）、
 * getUserPermissionContext 与权限仓库（DB）。全局 mock 的
 * middleware-rbac 被本文件用 importOriginal 还原为真实实现。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockAuthenticateToken: vi.fn(),
  mockGetUserPermissionContext: vi.fn(),
  mockGetAllPermissions: vi.fn(),
  mockGetAllRoles: vi.fn(),
  mockGetAllRolesWithCount: vi.fn(),
  mockGetRoleById: vi.fn(),
  mockCreateRole: vi.fn(),
}))

vi.mock('@/lib/auth/middleware-rbac', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/middleware-rbac')>()
  return actual
})

vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.mockAuthenticateToken }))

vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.mockGetUserPermissionContext,
  getAllPermissions: h.mockGetAllPermissions,
  getAllRoles: h.mockGetAllRoles,
  getAllRolesWithCount: h.mockGetAllRolesWithCount,
  getRoleById: h.mockGetRoleById,
  createRole: h.mockCreateRole,
  getUserRoles: vi.fn().mockResolvedValue([]),
}))

import { GET } from '../route'

const URL = 'http://localhost/api/rbac/permissions'

function adminCtx() {
  return {
    user: { id: 'admin-1' },
    context: { userId: 'admin-1', email: 'admin@x.com', roles: ['admin'] },
  }
}
function memberCtx() {
  return {
    user: { id: 'user-1' },
    context: { userId: 'user-1', email: 'u@x.com', roles: ['user'] },
  }
}

function req(token?: string, qs = '') {
  return new NextRequest(`${URL}${qs}`, {
    method: 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockGetAllPermissions.mockResolvedValue(['user:read', 'user:create', 'task:read'])
})

describe('GET /api/rbac/permissions — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
  })

  it('401：token 格式过短', async () => {
    const res = await GET(req('short'))
    expect(res.status).toBe(401)
  })

  it('401：authenticateToken 返回 null（token 无效/过期）', async () => {
    h.mockAuthenticateToken.mockResolvedValue(null)
    const res = await GET(req('invalid-token-123456'))
    expect(res.status).toBe(401)
  })

  it('403 FORBIDDEN：已登录但非 admin 角色', async () => {
    h.mockAuthenticateToken.mockResolvedValue(memberCtx())
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'user-1', roles: ['user'], permissions: ['user:read'],
    })
    const res = await GET(req('member-token-123456'))
    expect(res.status).toBe(403)
    expect((await res.json()).error.message).toMatch(/Insufficient permissions/)
  })

  it('200：admin 成功返回权限全量清单', async () => {
    h.mockAuthenticateToken.mockResolvedValue(adminCtx())
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'admin-1', roles: ['admin'], permissions: ['user:read'],
    })
    const res = await GET(req('admin-token-123456'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    // createSuccessResponse({data, count}) → body.data.data 为权限数组
    expect(body.data.data).toEqual(['user:read', 'user:create', 'task:read'])
    expect(body.data.count).toBe(3)
  })

  it('200：groupBy=resource 按资源分组', async () => {
    h.mockAuthenticateToken.mockResolvedValue(adminCtx())
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'admin-1', roles: ['admin'], permissions: [],
    })
    const res = await GET(req('admin-token-123456', '?groupBy=resource'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.data.user).toEqual(expect.arrayContaining(['user:read', 'user:create']))
    expect(body.data.data.task).toEqual(['task:read'])
  })

  it('200：groupBy=action 按动作分组', async () => {
    h.mockAuthenticateToken.mockResolvedValue(adminCtx())
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'admin-1', roles: ['admin'], permissions: [],
    })
    const res = await GET(req('admin-token-123456', '?groupBy=action'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.data.read).toEqual(expect.arrayContaining(['user:read', 'task:read']))
  })

  it('500：getAllPermissions 抛异常 → createErrorResponse 500', async () => {
    h.mockAuthenticateToken.mockResolvedValue(adminCtx())
    h.mockGetUserPermissionContext.mockResolvedValue({
      userId: 'admin-1', roles: ['admin'], permissions: [],
    })
    h.mockGetAllPermissions.mockRejectedValue(new Error('db down'))
    const res = await GET(req('admin-token-123456'))
    expect(res.status).toBe(500)
    expect((await res.json()).success).toBe(false)
  })
})
