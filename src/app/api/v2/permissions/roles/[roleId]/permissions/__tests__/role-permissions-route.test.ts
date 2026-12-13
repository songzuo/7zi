/**
 * T988 — /api/v2/permissions/roles/[roleId]/permissions 路由测试
 * 覆盖：读取角色权限 GET / 授予权限 POST / 撤销权限 DELETE 的参数校验、
 * 鉴权分支、成功响应体、404 语义分支与数据库异常兜底（500）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
    getEnhancedRoleById: vi.fn(),
    getRolePermissionIds: vi.fn(),
    assignPermissionToRole: vi.fn(),
    removePermissionFromRole: vi.fn(),
  },
}))

vi.mock('@/lib/permissions/v2', async () => {
  const { NextResponse } = await import('next/server')
  return {
    ResourceType: { SYSTEM: 'system', USER: 'user' },
    ActionType: { READ: 'read', MANAGE: 'manage', EXPORT: 'export' },
    withFineGrainedPermission: (resource: string, action: string) => {
      boundary.authCalls.push({ resource, action })
      return async (
        req: unknown,
        handler: (r: unknown, u: unknown) => Promise<unknown>
      ) => {
        if (boundary.authMode === 'deny') {
          return NextResponse.json(
            { success: false, error: { code: 'FORBIDDEN', message: 'Permission denied' } },
            { status: 403 }
          )
        }
        if (boundary.authMode === 'unauthorized') {
          return NextResponse.json(
            { success: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } },
            { status: 401 }
          )
        }
        return handler(req, boundary.userContext)
      }
    },
  }
})

vi.mock('@/lib/permissions/v2/repository-v2', () => boundary.repo)
vi.mock('@/lib/permissions/v2/audit', () => ({
  defaultAuditLogManager: { queryLogs: vi.fn(), exportLogs: vi.fn(), logCheck: vi.fn() },
  createAuditLogManager: () => ({ queryLogs: vi.fn(), exportLogs: vi.fn(), logCheck: vi.fn() }),
}))

import { NextRequest } from 'next/server'
import { GET, POST, DELETE } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
})

const ctx = (roleId = 'r1') => ({ params: Promise.resolve({ roleId }) })
const base = 'http://localhost/api/v2/permissions/roles/r1/permissions'

const mkGet = () => new NextRequest(base, { method: 'GET' })

const mkBody = (method: string, body: unknown) =>
  new NextRequest(base, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const mkRaw = (method: string, raw: string) =>
  new NextRequest(base, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: raw,
  })

describe('GET /api/v2/permissions/roles/[roleId]/permissions', () => {
  it('返回权限 ID 数组，meta.count 与长度一致', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'r1' })
    boundary.repo.getRolePermissionIds.mockResolvedValue(['p1', 'p2'])
    const res = await GET(mkGet(), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toEqual(['p1', 'p2'])
    expect(data.meta.count).toBe(2)
    expect(typeof data.meta.timestamp).toBe('string')
    expect(boundary.repo.getRolePermissionIds).toHaveBeenCalledWith('r1')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('角色无权限 → 200 空数组且 count 为 0', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'r1' })
    boundary.repo.getRolePermissionIds.mockResolvedValue([])
    const res = await GET(mkGet(), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data).toEqual([])
    expect(data.meta.count).toBe(0)
  })

  it('角色不存在 → 404 且不查权限列表', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue(null)
    const res = await GET(mkGet(), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
    expect(data.error.message).toBe('Role not found')
    expect(boundary.repo.getRolePermissionIds).not.toHaveBeenCalled()
  })

  it('鉴权失败 403 → 不查库', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet(), ctx('r1'))

    expect(res.status).toBe(403)
    expect(boundary.repo.getEnhancedRoleById).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不查库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet(), ctx('r1'))

    expect(res.status).toBe(401)
    expect(boundary.repo.getEnhancedRoleById).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 FETCH_ROLE_PERMISSIONS_ERROR', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'r1' })
    boundary.repo.getRolePermissionIds.mockRejectedValue(new Error('db down'))
    const res = await GET(mkGet(), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('FETCH_ROLE_PERMISSIONS_ERROR')
    expect(data.error.message).toBe('Failed to fetch role permissions')
  })
})

describe('POST /api/v2/permissions/roles/[roleId]/permissions', () => {
  it('授予成功：返回 success + meta，无 data 字段', async () => {
    boundary.repo.assignPermissionToRole.mockResolvedValue(true)
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeUndefined()
    expect(typeof data.meta.timestamp).toBe('string')
    expect(boundary.repo.assignPermissionToRole).toHaveBeenCalledWith('r1', 'p1', 'u1', 'admin')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('操作者角色回退：roles 为空时用 admin', async () => {
    boundary.repo.assignPermissionToRole.mockResolvedValue(true)
    boundary.userContext = { userId: 'u5', roles: [] }
    await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))

    expect(boundary.repo.assignPermissionToRole).toHaveBeenCalledWith('r1', 'p1', 'u5', 'admin')
  })

  it('缺少 permissionId → 400 VALIDATION_ERROR 且不写库', async () => {
    const res = await POST(mkBody('POST', {}), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(data.error.message).toBe('permissionId is required')
    expect(boundary.repo.assignPermissionToRole).not.toHaveBeenCalled()
  })

  it('permissionId 非字符串（数字）→ 400', async () => {
    const res = await POST(mkBody('POST', { permissionId: 123 }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.assignPermissionToRole).not.toHaveBeenCalled()
  })

  it('角色或权限不存在（仓储返回 false）→ 404', async () => {
    boundary.repo.assignPermissionToRole.mockResolvedValue(false)
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
    expect(data.error.message).toBe('Role or permission not found')
  })

  it('鉴权失败 403 → 不写库', async () => {
    boundary.authMode = 'deny'
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))

    expect(res.status).toBe(403)
    expect(boundary.repo.assignPermissionToRole).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不写库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))

    expect(res.status).toBe(401)
    expect(boundary.repo.assignPermissionToRole).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 ASSIGN_PERMISSION_ERROR（透传错误信息）', async () => {
    boundary.repo.assignPermissionToRole.mockRejectedValue(new Error('db locked'))
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('ASSIGN_PERMISSION_ERROR')
    expect(data.error.message).toBe('db locked')
  })

  it('请求体非法 JSON → 500 ASSIGN_PERMISSION_ERROR（实现层怪癖：未落到 400）', async () => {
    const res = await POST(mkRaw('POST', '{ nope'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('ASSIGN_PERMISSION_ERROR')
    expect(boundary.repo.assignPermissionToRole).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v2/permissions/roles/[roleId]/permissions', () => {
  it('撤销成功', async () => {
    boundary.repo.removePermissionFromRole.mockResolvedValue(true)
    const res = await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeUndefined()
    expect(typeof data.meta.timestamp).toBe('string')
    expect(boundary.repo.removePermissionFromRole).toHaveBeenCalledWith('r1', 'p1', 'u1', 'admin')
  })

  it('操作者角色回退：roles 为空时用 admin', async () => {
    boundary.repo.removePermissionFromRole.mockResolvedValue(true)
    boundary.userContext = { userId: 'u6', roles: [] }
    await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))

    expect(boundary.repo.removePermissionFromRole).toHaveBeenCalledWith('r1', 'p1', 'u6', 'admin')
  })

  it('缺少 permissionId → 400 VALIDATION_ERROR 且不写库', async () => {
    const res = await DELETE(mkBody('DELETE', {}), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(data.error.message).toBe('permissionId is required')
    expect(boundary.repo.removePermissionFromRole).not.toHaveBeenCalled()
  })

  it('映射不存在（仓储返回 false）→ 404', async () => {
    boundary.repo.removePermissionFromRole.mockResolvedValue(false)
    const res = await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
    expect(data.error.message).toBe('Role permission not found')
  })

  it('鉴权失败 403 → 不写库', async () => {
    boundary.authMode = 'deny'
    const res = await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))

    expect(res.status).toBe(403)
    expect(boundary.repo.removePermissionFromRole).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不写库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))

    expect(res.status).toBe(401)
    expect(boundary.repo.removePermissionFromRole).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 REVOKE_PERMISSION_ERROR', async () => {
    boundary.repo.removePermissionFromRole.mockRejectedValue(new Error('db down'))
    const res = await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('REVOKE_PERMISSION_ERROR')
    expect(data.error.message).toBe('Failed to revoke permission')
  })

  it('请求体非法 JSON → 400（DELETE 分支已兜底解析异常，怪癖：与其他方法不一致）', async () => {
    const res = await DELETE(mkRaw('DELETE', '{ nope'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.removePermissionFromRole).not.toHaveBeenCalled()
  })
})
