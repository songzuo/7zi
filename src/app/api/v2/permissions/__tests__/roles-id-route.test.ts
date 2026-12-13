/**
 * T-H3 — /api/v2/permissions/roles/[roleId] 路由测试（角色详情 / 更新 / 删除）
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
import { GET, PUT, DELETE } from '../roles/[roleId]/route'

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

const mkDelete = (id = 'r1') =>
  new NextRequest(`http://localhost/api/v2/permissions/roles/${id}`, { method: 'DELETE' })

describe('GET /api/v2/permissions/roles/[roleId]', () => {
  it('返回角色详情', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'r1', name: 'editor' })
    const res = await GET(mkGet('r1'), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.name).toBe('editor')
    expect(boundary.repo.getEnhancedRoleById).toHaveBeenCalledWith('r1')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('角色不存在 → 404', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue(null)
    const res = await GET(mkGet('nope'), ctx('nope'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet('r1'), ctx('r1'))
    expect(res.status).toBe(403)
    expect(boundary.repo.getEnhancedRoleById).not.toHaveBeenCalled()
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
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('角色不存在 → 404', async () => {
    boundary.repo.updateEnhancedRole.mockResolvedValue(null)
    const res = await PUT(mkPut('r1', { name: 'new' }), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await PUT(mkPut('r1', { name: 'new' }), ctx('r1'))
    expect(res.status).toBe(403)
    expect(boundary.repo.updateEnhancedRole).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/v2/permissions/roles/[roleId]', () => {
  it('删除成功', async () => {
    boundary.repo.deleteEnhancedRole.mockResolvedValue(true)
    const res = await DELETE(mkDelete('r1'), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.repo.deleteEnhancedRole).toHaveBeenCalledWith('r1', 'u1', 'admin')
  })

  it('系统角色/不存在 → 400', async () => {
    boundary.repo.deleteEnhancedRole.mockResolvedValue(false)
    const res = await DELETE(mkDelete('r1'), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('DELETE_FAILED')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await DELETE(mkDelete('r1'), ctx('r1'))
    expect(res.status).toBe(403)
    expect(boundary.repo.deleteEnhancedRole).not.toHaveBeenCalled()
  })
})
