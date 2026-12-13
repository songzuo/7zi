/**
 * T988 — /api/v2/permissions/roles/[roleId] 路由测试
 * 覆盖：角色详情 GET / 更新 PUT / 删除 DELETE 的参数解析、鉴权分支、
 * 成功响应体、404/400 语义分支，以及数据库异常兜底（500）。
 *
 * 注：该路由目录原名 `[id]`，T986 期间被统一改名为 `[roleId]`
 * （Next.js 不允许同层级动态段命名不一致），本文件随之迁移。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
    getEnhancedRoleById: vi.fn(),
    updateEnhancedRole: vi.fn(),
    deleteEnhancedRole: vi.fn(),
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
import { GET, PUT, DELETE } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
})

const ctx = (roleId = 'r1') => ({ params: Promise.resolve({ roleId }) })

const mkGet = (id = 'r1') =>
  new NextRequest(`http://localhost/api/v2/permissions/roles/${id}`, { method: 'GET' })

const mkPut = (id: string, body: unknown) =>
  new NextRequest(`http://localhost/api/v2/permissions/roles/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const mkPutRaw = (id: string, raw: string) =>
  new NextRequest(`http://localhost/api/v2/permissions/roles/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: raw,
  })

const mkDelete = (id = 'r1') =>
  new NextRequest(`http://localhost/api/v2/permissions/roles/${id}`, { method: 'DELETE' })

describe('GET /api/v2/permissions/roles/[roleId]', () => {
  it('返回角色详情与时间戳', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'r1', name: 'editor' })
    const res = await GET(mkGet('r1'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toEqual({ id: 'r1', name: 'editor' })
    expect(typeof data.meta.timestamp).toBe('string')
    expect(boundary.repo.getEnhancedRoleById).toHaveBeenCalledWith('r1')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('路径参数原样透传给仓储层', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'role_abc' })
    await GET(mkGet('role_abc'), ctx('role_abc'))
    expect(boundary.repo.getEnhancedRoleById).toHaveBeenCalledWith('role_abc')
  })

  it('角色不存在 → 404 NOT_FOUND', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue(null)
    const res = await GET(mkGet('nope'), ctx('nope'))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('NOT_FOUND')
    expect(data.error.message).toBe('Role not found')
  })

  it('鉴权失败 403 → 不查库', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet('r1'), ctx('r1'))

    expect(res.status).toBe(403)
    expect(boundary.repo.getEnhancedRoleById).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不查库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet('r1'), ctx('r1'))

    expect(res.status).toBe(401)
    expect(boundary.repo.getEnhancedRoleById).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 FETCH_ROLE_ERROR', async () => {
    boundary.repo.getEnhancedRoleById.mockRejectedValue(new Error('db down'))
    const res = await GET(mkGet('r1'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('FETCH_ROLE_ERROR')
    expect(data.error.message).toBe('Failed to fetch role')
  })
})

describe('PUT /api/v2/permissions/roles/[roleId]', () => {
  it('更新成功', async () => {
    boundary.repo.updateEnhancedRole.mockResolvedValue({ id: 'r1', name: 'new' })
    const res = await PUT(mkPut('r1', { name: 'new' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.name).toBe('new')
    expect(typeof data.meta.timestamp).toBe('string')
    expect(boundary.repo.updateEnhancedRole).toHaveBeenCalledWith(
      'r1',
      {
        name: 'new',
        description: undefined,
        permissions: undefined,
        inheritsFrom: undefined,
        level: undefined,
      },
      'u1',
      'admin'
    )
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('更新成功：透传全部可更新字段', async () => {
    boundary.repo.updateEnhancedRole.mockResolvedValue({ id: 'r1' })
    await PUT(
      mkPut('r1', {
        name: 'ops',
        description: 'desc',
        permissions: ['p1'],
        inheritsFrom: ['r0'],
        level: 2,
      }),
      ctx('r1')
    )

    expect(boundary.repo.updateEnhancedRole).toHaveBeenCalledWith(
      'r1',
      {
        name: 'ops',
        description: 'desc',
        permissions: ['p1'],
        inheritsFrom: ['r0'],
        level: 2,
      },
      'u1',
      'admin'
    )
  })

  it('操作者角色回退：roles 为空时用 admin', async () => {
    boundary.repo.updateEnhancedRole.mockResolvedValue({ id: 'r1' })
    boundary.userContext = { userId: 'u9', roles: [] }
    await PUT(mkPut('r1', { name: 'x' }), ctx('r1'))

    expect(boundary.repo.updateEnhancedRole).toHaveBeenCalledWith(
      'r1',
      expect.anything(),
      'u9',
      'admin'
    )
  })

  it('角色不存在 → 404 NOT_FOUND', async () => {
    boundary.repo.updateEnhancedRole.mockResolvedValue(null)
    const res = await PUT(mkPut('r1', { name: 'new' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
    expect(data.error.message).toBe('Role not found')
  })

  it('鉴权失败 403 → 不写库', async () => {
    boundary.authMode = 'deny'
    const res = await PUT(mkPut('r1', { name: 'new' }), ctx('r1'))

    expect(res.status).toBe(403)
    expect(boundary.repo.updateEnhancedRole).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不写库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await PUT(mkPut('r1', { name: 'new' }), ctx('r1'))

    expect(res.status).toBe(401)
    expect(boundary.repo.updateEnhancedRole).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 UPDATE_ROLE_ERROR（透传错误信息）', async () => {
    boundary.repo.updateEnhancedRole.mockRejectedValue(new Error('db locked'))
    const res = await PUT(mkPut('r1', { name: 'new' }), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('UPDATE_ROLE_ERROR')
    expect(data.error.message).toBe('db locked')
  })

  it('请求体非法 JSON → 500 UPDATE_ROLE_ERROR（实现层怪癖：未落到 400）', async () => {
    const res = await PUT(mkPutRaw('r1', '{ nope'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('UPDATE_ROLE_ERROR')
    expect(boundary.repo.updateEnhancedRole).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v2/permissions/roles/[roleId]', () => {
  it('删除成功：返回 success + meta，无 data 字段', async () => {
    boundary.repo.deleteEnhancedRole.mockResolvedValue(true)
    const res = await DELETE(mkDelete('r1'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toBeUndefined()
    expect(typeof data.meta.timestamp).toBe('string')
    expect(boundary.repo.deleteEnhancedRole).toHaveBeenCalledWith('r1', 'u1', 'admin')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('系统角色/不存在（仓储返回 false）→ 400 DELETE_FAILED', async () => {
    boundary.repo.deleteEnhancedRole.mockResolvedValue(false)
    const res = await DELETE(mkDelete('r1'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('DELETE_FAILED')
    expect(data.error.message).toBe('Cannot delete system role or role not found')
  })

  it('操作者角色回退：roles 为空时用 admin', async () => {
    boundary.repo.deleteEnhancedRole.mockResolvedValue(true)
    boundary.userContext = { userId: 'u7', roles: [] }
    await DELETE(mkDelete('r1'), ctx('r1'))

    expect(boundary.repo.deleteEnhancedRole).toHaveBeenCalledWith('r1', 'u7', 'admin')
  })

  it('鉴权失败 403 → 不写库', async () => {
    boundary.authMode = 'deny'
    const res = await DELETE(mkDelete('r1'), ctx('r1'))

    expect(res.status).toBe(403)
    expect(boundary.repo.deleteEnhancedRole).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不写库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await DELETE(mkDelete('r1'), ctx('r1'))

    expect(res.status).toBe(401)
    expect(boundary.repo.deleteEnhancedRole).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 DELETE_ROLE_ERROR', async () => {
    boundary.repo.deleteEnhancedRole.mockRejectedValue(new Error('fk constraint'))
    const res = await DELETE(mkDelete('r1'), ctx('r1'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('DELETE_ROLE_ERROR')
    expect(data.error.message).toBe('Failed to delete role')
  })
})
