/**
 * v2 Permissions - Assign Role Tests
 * /api/v2/permissions/assign-role - 为用户分配角色
 *
 * R321-A：原文件有两处语法错误（`it '鉴权失败 403'` / `it '未认证 401'`
 * 缺右括号 → PARSE_ERROR），且从 '../route' 导入了并不存在的
 * POST_assign_role（route.ts 只导出 POST）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
    assignRoleToUser: vi.fn(),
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
import { POST } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
  boundary.repo.assignRoleToUser = vi.fn()
})

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/v2/permissions/assign-role', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('POST /api/v2/permissions/assign-role', () => {
  it('分配成功', async () => {
    boundary.repo.assignRoleToUser.mockResolvedValue(undefined)
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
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

  it('分配成功：带 tenantId 与 expiresAt', async () => {
    boundary.repo.assignRoleToUser.mockResolvedValue(undefined)
    const expiresAt = '2027-01-01T00:00:00.000Z'
    const res = await POST(
      mkPost({ userId: 'u9', roleId: 'r1', tenantId: 't1', expiresAt })
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.repo.assignRoleToUser).toHaveBeenCalledWith(
      'u9',
      'r1',
      'u1',
      't1',
      new Date(expiresAt)
    )
  })

  it('缺少 userId/roleId → 400', async () => {
    const res = await POST(mkPost({ userId: 'u9' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(data.error.message).toBe('userId and roleId are required')
    expect(boundary.repo.assignRoleToUser).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
    expect(res.status).toBe(403)
    expect(boundary.repo.assignRoleToUser).not.toHaveBeenCalled()
  })

  it('未认证 401', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
    expect(res.status).toBe(401)
    expect(boundary.repo.assignRoleToUser).not.toHaveBeenCalled()
  })

  it('仓储异常 → 500 且错误码为 ASSIGN_ROLE_ERROR', async () => {
    boundary.repo.assignRoleToUser.mockRejectedValue(new Error('db down'))
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('ASSIGN_ROLE_ERROR')
    expect(data.error.message).toBe('db down')
  })

  it('参数非法：body 不是 JSON → 500', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/v2/permissions/assign-role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json',
      })
    )
    expect(res.status).toBe(500)
    expect(boundary.repo.assignRoleToUser).not.toHaveBeenCalled()
  })
})
