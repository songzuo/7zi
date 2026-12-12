/**
 * T-H3 — /api/v2/permissions/[permissionId] 路由测试（更新 / 删除权限）
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
    getPermissionById: vi.fn(),
    updatePermission: vi.fn(),
    deletePermission: vi.fn(),
  },
}))

vi.mock('@/lib/permissions/v2', async () => {
  const { NextResponse } = await import('next/server')
  return {
    ResourceType: { SYSTEM: 'system', USER: 'user' },
    ActionType: { READ: 'read', MANAGE: 'manage', EXPORT: 'export' },
    withFineGrainedPermission: (resource: string, action: string) => {
      boundary.authCalls.push({ resource, action })
      return async (req: unknown, handler: (r: unknown, u: unknown) => Promise<unknown>) => {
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
  defaultAuditLogManager: { queryLogs: vi.fn(), exportLogs: vi.fn() },
  createAuditLogManager: () => ({ queryLogs: vi.fn(), exportLogs: vi.fn() }),
}))

import { NextRequest } from 'next/server'
import { PUT, DELETE } from '../[permissionId]/route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
})

const ctx = (permissionId = 'p1') => ({ params: Promise.resolve({ permissionId }) })

const mkPut = (id: string, body: unknown) =>
  new NextRequest(`http://localhost/api/v2/permissions/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const mkDelete = (id = 'p1') =>
  new NextRequest(`http://localhost/api/v2/permissions/${id}`, { method: 'DELETE' })

describe('PUT /api/v2/permissions/[permissionId]', () => {
  it('更新成功返回 permission', async () => {
    boundary.repo.getPermissionById.mockResolvedValue({ id: 'p1' })
    boundary.repo.updatePermission.mockResolvedValue({ id: 'p1', name: 'new' })
    const res = await PUT(mkPut('p1', { name: 'new' }), ctx('p1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.name).toBe('new')
    expect(boundary.repo.updatePermission).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ name: 'new' }),
      'u1',
      'admin'
    )
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('权限不存在 → 404', async () => {
    boundary.repo.getPermissionById.mockResolvedValue(null)
    const res = await PUT(mkPut('p1', { name: 'new' }), ctx('p1'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
    expect(boundary.repo.updatePermission).not.toHaveBeenCalled()
  })

  it('name 超长 → 400', async () => {
    const res = await PUT(mkPut('p1', { name: 'x'.repeat(300) }), ctx('p1'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.updatePermission).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await PUT(mkPut('p1', { name: 'new' }), ctx('p1'))
    expect(res.status).toBe(403)
    expect(boundary.repo.updatePermission).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v2/permissions/[permissionId]', () => {
  it('删除成功', async () => {
    boundary.repo.deletePermission.mockResolvedValue(true)
    const res = await DELETE(mkDelete('p1'), ctx('p1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.repo.deletePermission).toHaveBeenCalledWith('p1', 'u1', 'admin')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('权限不存在 → 404', async () => {
    boundary.repo.deletePermission.mockResolvedValue(false)
    const res = await DELETE(mkDelete('p1'), ctx('p1'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await DELETE(mkDelete('p1'), ctx('p1'))
    expect(res.status).toBe(403)
    expect(boundary.repo.deletePermission).not.toHaveBeenCalled()
  })

  it('未认证 401', async () => {
    boundary.authMode = 'unauthorized'
    const res = await DELETE(mkDelete('p1'), ctx('p1'))
    expect(res.status).toBe(401)
  })
})
