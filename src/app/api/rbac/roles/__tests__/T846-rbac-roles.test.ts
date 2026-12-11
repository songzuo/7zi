/**
 * T846 安全契约测试 — /api/rbac/roles（GET/POST，admin-only）
 *
 * 真跑：真实 withAdmin 中间件（401/403）、路由校验（必填/系统角色 ID/
 * 重复 409）、权限白名单过滤、状态码与响应体。
 * 只桩外部边界：authenticateToken、权限仓库（DB）。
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

import { GET, POST } from '../route'

const URL = 'http://localhost/api/rbac/roles'
const ADMIN = 'admin-token-123456'
const MEMBER = 'member-token-123456'

function adminCtx() {
  h.mockAuthenticateToken.mockResolvedValue({
    user: { id: 'admin-1' },
    context: { userId: 'admin-1', email: 'admin@x.com', roles: ['admin'] },
  })
  h.mockGetUserPermissionContext.mockResolvedValue({
    userId: 'admin-1', roles: ['admin'], permissions: [],
  })
}
function memberCtx() {
  h.mockAuthenticateToken.mockResolvedValue({
    user: { id: 'user-1' },
    context: { userId: 'user-1', email: 'u@x.com', roles: ['user'] },
  })
  h.mockGetUserPermissionContext.mockResolvedValue({
    userId: 'user-1', roles: ['user'], permissions: ['user:read'],
  })
}

function getReq(token?: string, qs = '') {
  return new NextRequest(`${URL}${qs}`, {
    method: 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}
function postReq(body: unknown, token?: string) {
  return new NextRequest(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockGetAllRoles.mockResolvedValue([
    { id: 'admin', name: 'Administrator', permissions: ['*'], isSystem: true },
  ])
})

describe('GET /api/rbac/roles — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await GET(getReq())
    expect(res.status).toBe(401)
  })

  it('403：普通成员角色无权限', async () => {
    memberCtx()
    const res = await GET(getReq(MEMBER))
    expect(res.status).toBe(403)
  })

  it('200：admin 返回角色清单与计数', async () => {
    adminCtx()
    const res = await GET(getReq(ADMIN))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.count).toBe(1)
    expect(body.data.roles[0].id).toBe('admin')
  })

  it('200：includeCount=true 走带计数查询', async () => {
    adminCtx()
    h.mockGetAllRolesWithCount.mockResolvedValue([
      { id: 'admin', name: 'Administrator', userCount: 2 },
    ])
    const res = await GET(getReq(ADMIN, '?includeCount=true'))
    expect(res.status).toBe(200)
    expect((await res.json()).data.roles[0].userCount).toBe(2)
  })

  it('500：getAllRoles 抛异常', async () => {
    adminCtx()
    h.mockGetAllRoles.mockRejectedValue(new Error('db down'))
    const res = await GET(getReq(ADMIN))
    expect(res.status).toBe(500)
  })
})

describe('POST /api/rbac/roles — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await POST(postReq({ id: 'r1', name: 'R1' }))
    expect(res.status).toBe(401)
  })

  it('403：普通成员不可建角色', async () => {
    memberCtx()
    const res = await POST(postReq({ id: 'r1', name: 'R1' }, MEMBER))
    expect(res.status).toBe(403)
    expect(h.mockCreateRole).not.toHaveBeenCalled()
  })

  it('400：缺 id', async () => {
    adminCtx()
    const res = await POST(postReq({ name: 'NoId' }, ADMIN))
    expect(res.status).toBe(400)
  })

  it('400：缺 name', async () => {
    adminCtx()
    const res = await POST(postReq({ id: 'r1' }, ADMIN))
    expect(res.status).toBe(400)
  })

  it('400：使用系统角色 ID（admin）', async () => {
    adminCtx()
    const res = await POST(postReq({ id: 'admin', name: 'X' }, ADMIN))
    expect(res.status).toBe(400)
    expect((await res.json()).error.message).toMatch(/system role ID/)
  })

  it('重复 ID → 409（T853 修复：createErrorResponse 采用 plain Error 的 statusCode）', async () => {
    adminCtx()
    h.mockGetRoleById.mockResolvedValue({ id: 'dup', name: 'Dup' })
    const res = await POST(postReq({ id: 'dup', name: 'Dup' }, ADMIN))
    expect(res.status).toBe(409)
    expect(h.mockCreateRole).not.toHaveBeenCalled()
  })

  it('201：创建成功，非法权限被白名单过滤', async () => {
    adminCtx()
    h.mockGetRoleById.mockResolvedValue(null)
    h.mockCreateRole.mockImplementation(async (r: unknown) => r)
    const res = await POST(
      postReq({ id: 'newr', name: 'New', permissions: ['user:read', 'hack:all'] }, ADMIN)
    )
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.data.id).toBe('newr')
    expect(body.data.permissions).toEqual(['user:read'])
  })

  it('500：createRole 抛异常', async () => {
    adminCtx()
    h.mockGetRoleById.mockResolvedValue(null)
    h.mockCreateRole.mockRejectedValue(new Error('db down'))
    const res = await POST(postReq({ id: 'errr', name: 'Err' }, ADMIN))
    expect(res.status).toBe(500)
  })
})
