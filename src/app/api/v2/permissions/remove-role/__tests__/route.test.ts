/**
 * v2 Permissions - Remove Role Tests
 * /api/v2/permissions/remove-role - 移除用户角色
 *
 * R321-A：原文件从 '../route' 只导入了 POST_REMOVE，
 * 却在前半段（assign-role 那一半）引用了未定义的 POST_ASSIGN
 * → ReferenceError: POST_ASSIGN is not defined。
 * 现拆分为只覆盖 remove-role 路由自身的契约测试。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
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
import { POST } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
  boundary.repo.removeRoleFromUser = vi.fn()
})

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/v2/permissions/remove-role', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('POST /api/v2/permissions/remove-role', () => {
  it('移除成功', async () => {
    boundary.repo.removeRoleFromUser.mockResolvedValue(undefined)
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(boundary.repo.removeRoleFromUser).toHaveBeenCalledWith('u9', 'r1', 'u1')
    expect(boundary.authCalls).toEqual([{ resource: 'user', action: 'manage' }])
  })

  it('缺少 userId/roleId → 400', async () => {
    const res = await POST(mkPost({ roleId: 'r1' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(data.error.message).toBe('userId and roleId are required')
    expect(boundary.repo.removeRoleFromUser).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
    expect(res.status).toBe(403)
    expect(boundary.repo.removeRoleFromUser).not.toHaveBeenCalled()
  })

  it('未认证 401', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
    expect(res.status).toBe(401)
    expect(boundary.repo.removeRoleFromUser).not.toHaveBeenCalled()
  })

  it('仓储异常 → 500 且错误码为 REMOVE_ROLE_ERROR', async () => {
    boundary.repo.removeRoleFromUser.mockRejectedValue(new Error('db down'))
    const res = await POST(mkPost({ userId: 'u9', roleId: 'r1' }))
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('REMOVE_ROLE_ERROR')
    expect(data.error.message).toBe('db down')
  })

  it('参数非法：body 不是 JSON → 500', async () => {
    const res = await POST(
      new NextRequest('http://localhost/api/v2/permissions/remove-role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json',
      })
    )
    expect(res.status).toBe(500)
    expect(boundary.repo.removeRoleFromUser).not.toHaveBeenCalled()
  })
})
