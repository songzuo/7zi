/**
 * T-H3 — /api/v2/permissions 路由族测试（根路径：权限列表 / 创建权限）
 * 外部边界 mock：@/lib/permissions/v2 (鉴权 HOF)、repository-v2、audit。
 * 被测对象：src/app/api/v2/permissions/route.ts
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
    getPermissions: vi.fn(),
    createPermission: vi.fn(),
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
import { GET, POST } from '../route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
})

const mkGet = () =>
  new NextRequest('http://localhost/api/v2/permissions', { method: 'GET' })

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/v2/permissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('GET /api/v2/permissions', () => {
  it('返回权限数组 + count', async () => {
    boundary.repo.getPermissions.mockResolvedValue([{ id: 'p1' }, { id: 'p2' }])
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data).toHaveLength(2)
    expect(data.meta.count).toBe(2)
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('空列表仍是 success', async () => {
    boundary.repo.getPermissions.mockResolvedValue([])
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data).toEqual([])
    expect(data.meta.count).toBe(0)
  })

  it('鉴权失败 403 时不查库', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet())
    expect(res.status).toBe(403)
    expect(boundary.repo.getPermissions).not.toHaveBeenCalled()
  })

  it('未认证 401', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet())
    expect(res.status).toBe(401)
  })
})

describe('POST /api/v2/permissions', () => {
  it('创建成功返回 permission', async () => {
    boundary.repo.createPermission.mockResolvedValue({ id: 'p9' })
    const res = await POST(
      mkPost({ name: 'x', resourceType: 'system', action: 'read' })
    )
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.id).toBe('p9')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('缺少必填字段 → 400 且不写库', async () => {
    const res = await POST(mkPost({ name: 'x' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.createPermission).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await POST(
      mkPost({ name: 'x', resourceType: 'system', action: 'read' })
    )
    expect(res.status).toBe(403)
    expect(boundary.repo.createPermission).not.toHaveBeenCalled()
  })
})
