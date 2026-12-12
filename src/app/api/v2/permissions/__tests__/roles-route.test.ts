/**
 * T-H3 — /api/v2/permissions/roles 路由测试（角色列表 / 创建角色）
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  repo: {
    getEnhancedRoles: vi.fn(),
    createEnhancedRole: vi.fn(),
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
import { GET, POST } from '../roles/route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
})

const mkGet = () =>
  new NextRequest('http://localhost/api/v2/permissions/roles', { method: 'GET' })

const mkPost = (body: unknown) =>
  new NextRequest('http://localhost/api/v2/permissions/roles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('GET /api/v2/permissions/roles', () => {
  it('返回角色数组 + count', async () => {
    boundary.repo.getEnhancedRoles.mockResolvedValue([{ id: 'r1' }, { id: 'r2' }])
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data).toHaveLength(2)
    expect(data.meta.count).toBe(2)
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('鉴权失败 403 时不查库', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet())
    expect(res.status).toBe(403)
    expect(boundary.repo.getEnhancedRoles).not.toHaveBeenCalled()
  })

  it('未认证 401', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet())
    expect(res.status).toBe(401)
  })
})

describe('POST /api/v2/permissions/roles', () => {
  it('创建成功', async () => {
    boundary.repo.createEnhancedRole.mockResolvedValue({ id: 'r9' })
    const res = await POST(mkPost({ name: 'editor' }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.id).toBe('r9')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('缺少 name → 400', async () => {
    const res = await POST(mkPost({}))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await POST(mkPost({ name: 'editor' }))
    expect(res.status).toBe(403)
    expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })
})
