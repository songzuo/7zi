/**
 * T-H3 — /api/v2/permissions/assign-role 与 /remove-role 路由测试
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
    assignRoleToUser: vi.fn(),
    removeRoleFromUser: vi.fn(),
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
import { POST as POST_ASSIGN } from '../assign-role/route'
import { POST as POST_REMOVE } from '../remove-role/route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
})

const mkPost = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('POST /api/v2/permissions/assign-role', () => {
  it('分配成功', async () => {
    boundary.repo.assignRoleToUser.mockResolvedValue(undefined)
    const res = await POST_ASSIGN(
      mkPost('/api/v2/permissions/assign-role', { userId: 'u9', roleId: 'r1' })
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.repo.assignRoleToUser).toHaveBeenCalledWith(
      'u9',
      'r1',
      'u1',
      undefined,
      undefined
    )
    expect(boundary.authCalls).toEqual([{ resource: 'user', action: 'manage' }])
  })

  it('缺少 userId/roleId → 400', async () => {
    const res = await POST_ASSIGN(
      mkPost('/api/v2/permissions/assign-role', { userId: 'u9' })
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.assignRoleToUser).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await POST_ASSIGN(
      mkPost('/api/v2/permissions/assign-role', { userId: 'u9', roleId: 'r1' })
    )
    expect(res.status).toBe(403)
    expect(boundary.repo.assignRoleToUser).not.toHaveBeenCalled()
  })
})

describe('POST /api/v2/permissions/remove-role', () => {
  it('移除成功', async () => {
    boundary.repo.removeRoleFromUser.mockResolvedValue(undefined)
    const res = await POST_REMOVE(
      mkPost('/api/v2/permissions/remove-role', { userId: 'u9', roleId: 'r1' })
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.repo.removeRoleFromUser).toHaveBeenCalledWith('u9', 'r1', 'u1')
    expect(boundary.authCalls).toEqual([{ resource: 'user', action: 'manage' }])
  })

  it('缺少 userId/roleId → 400', async () => {
    const res = await POST_REMOVE(
      mkPost('/api/v2/permissions/remove-role', { roleId: 'r1' })
    )
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.removeRoleFromUser).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await POST_REMOVE(
      mkPost('/api/v2/permissions/remove-role', { userId: 'u9', roleId: 'r1' })
    )
    expect(res.status).toBe(403)
    expect(boundary.repo.removeRoleFromUser).not.toHaveBeenCalled()
  })
})
