/**
 * T-H3 — /api/v2/permissions/roles/[roleId]/permissions 路由测试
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
import { GET, POST, DELETE } from '../roles/[roleId]/permissions/route'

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

describe('GET /api/v2/permissions/roles/[roleId]/permissions', () => {
  it('返回权限 ID 数组', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue({ id: 'r1' })
    boundary.repo.getRolePermissionIds.mockResolvedValue(['p1', 'p2'])
    const res = await GET(mkGet(), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data).toEqual(['p1', 'p2'])
    expect(data.meta.count).toBe(2)
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('角色不存在 → 404', async () => {
    boundary.repo.getEnhancedRoleById.mockResolvedValue(null)
    const res = await GET(mkGet(), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet(), ctx('r1'))
    expect(res.status).toBe(403)
    expect(boundary.repo.getRolePermissionIds).not.toHaveBeenCalled()
  })
})

describe('POST /api/v2/permissions/roles/[roleId]/permissions', () => {
  it('授予成功', async () => {
    boundary.repo.assignPermissionToRole.mockResolvedValue(true)
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.repo.assignPermissionToRole).toHaveBeenCalledWith('r1', 'p1', 'u1', 'admin')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('缺少 permissionId → 400', async () => {
    const res = await POST(mkBody('POST', {}), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.assignPermissionToRole).not.toHaveBeenCalled()
  })

  it('角色或权限不存在 → 404', async () => {
    boundary.repo.assignPermissionToRole.mockResolvedValue(false)
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await POST(mkBody('POST', { permissionId: 'p1' }), ctx('r1'))
    expect(res.status).toBe(403)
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
    expect(boundary.repo.removePermissionFromRole).toHaveBeenCalledWith('r1', 'p1', 'u1', 'admin')
  })

  it('缺少 permissionId → 400', async () => {
    const res = await DELETE(mkBody('DELETE', {}), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
  })

  it('映射不存在 → 404', async () => {
    boundary.repo.removePermissionFromRole.mockResolvedValue(false)
    const res = await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))
    const data = await res.json()
    expect(res.status).toBe(404)
    expect(data.error.code).toBe('NOT_FOUND')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await DELETE(mkBody('DELETE', { permissionId: 'p1' }), ctx('r1'))
    expect(res.status).toBe(403)
    expect(boundary.repo.removePermissionFromRole).not.toHaveBeenCalled()
  })
})
