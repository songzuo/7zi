/**
 * T988 — /api/v2/permissions/roles 路由测试（角色列表 GET / 创建角色 POST）
 *
 * 覆盖：请求解析、参数校验、鉴权分支（401/403）、成功响应体结构、
 * 数据库异常兜底（500）、以及实现层的真实怪癖（如非法 JSON 落到 500）。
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
import { GET, POST } from '../route'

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

const mkPostRaw = (raw: string) =>
  new NextRequest('http://localhost/api/v2/permissions/roles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw,
  })

describe('GET /api/v2/permissions/roles', () => {
  it('返回角色数组，meta.count 与数组长度一致', async () => {
    boundary.repo.getEnhancedRoles.mockResolvedValue([
      { id: 'r1', name: 'admin' },
      { id: 'r2', name: 'editor' },
    ])
    const res = await GET(mkGet())
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data).toHaveLength(2)
    expect(data.data[0]).toEqual({ id: 'r1', name: 'admin' })
    expect(data.meta.count).toBe(2)
    expect(typeof data.meta.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(data.meta.timestamp))).toBe(false)
  })

  it('空列表 → 200 且 count 为 0', async () => {
    boundary.repo.getEnhancedRoles.mockResolvedValue([])
    const res = await GET(mkGet())
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data).toEqual([])
    expect(data.meta.count).toBe(0)
  })

  it('使用 SYSTEM/READ 权限检查', async () => {
    boundary.repo.getEnhancedRoles.mockResolvedValue([])
    await GET(mkGet())
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('鉴权失败 403 → 不查库', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet())
    const data = await res.json()

    expect(res.status).toBe(403)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('FORBIDDEN')
    expect(boundary.repo.getEnhancedRoles).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不查库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet())
    const data = await res.json()

    expect(res.status).toBe(401)
    expect(data.error.code).toBe('UNAUTHORIZED')
    expect(boundary.repo.getEnhancedRoles).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 FETCH_ROLES_ERROR', async () => {
    boundary.repo.getEnhancedRoles.mockRejectedValue(new Error('db down'))
    const res = await GET(mkGet())
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('FETCH_ROLES_ERROR')
    expect(data.error.message).toBe('Failed to fetch roles')
  })
})

describe('POST /api/v2/permissions/roles', () => {
  it('创建成功：只传 name 时用默认权限/继承/层级', async () => {
    boundary.repo.createEnhancedRole.mockResolvedValue({ id: 'r9', name: 'editor' })
    const res = await POST(mkPost({ name: 'editor' }))
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.id).toBe('r9')
    expect(typeof data.meta.timestamp).toBe('string')

    expect(boundary.repo.createEnhancedRole).toHaveBeenCalledWith(
      {
        name: 'editor',
        description: undefined,
        permissions: [],
        inheritsFrom: [],
        level: 0,
        isSystem: false,
        inheritanceDepth: 0,
      },
      'u1',
      'admin'
    )
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'manage' }])
  })

  it('创建成功：透传 description/permissions/inheritsFrom/level', async () => {
    boundary.repo.createEnhancedRole.mockResolvedValue({ id: 'r10' })
    const res = await POST(
      mkPost({
        name: 'ops',
        description: '运营',
        permissions: ['p1', 'p2'],
        inheritsFrom: ['r1'],
        level: 3,
      })
    )
    const data = await res.json()

    expect(res.status).toBe(200)
    expect(data.data.id).toBe('r10')
    expect(boundary.repo.createEnhancedRole).toHaveBeenCalledWith(
      {
        name: 'ops',
        description: '运营',
        permissions: ['p1', 'p2'],
        inheritsFrom: ['r1'],
        level: 3,
        isSystem: false,
        inheritanceDepth: 0,
      },
      'u1',
      'admin'
    )
  })

  it('操作者角色取 userContext.roles[0]；为空时回退 admin', async () => {
    boundary.repo.createEnhancedRole.mockResolvedValue({ id: 'r11' })
    boundary.userContext = { userId: 'u2', roles: ['auditor'] }
    await POST(mkPost({ name: 'x' }))
    expect(boundary.repo.createEnhancedRole).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'x' }),
      'u2',
      'auditor'
    )

    boundary.repo.createEnhancedRole.mockClear()
    boundary.userContext = { userId: 'u3', roles: [] }
    await POST(mkPost({ name: 'y' }))
    expect(boundary.repo.createEnhancedRole).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'y' }),
      'u3',
      'admin'
    )
  })

  it('缺少 name → 400 VALIDATION_ERROR 且不写库', async () => {
    const res = await POST(mkPost({}))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(data.error.message).toBe('Role name is required')
    expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })

  it('name 为空字符串 → 400', async () => {
    const res = await POST(mkPost({ name: '' }))
    const data = await res.json()

    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })

  it('鉴权失败 403 → 不写库', async () => {
    boundary.authMode = 'deny'
    const res = await POST(mkPost({ name: 'editor' }))
    const data = await res.json()

    expect(res.status).toBe(403)
    expect(data.error.code).toBe('FORBIDDEN')
    expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })

  it('未认证 401 → 不写库', async () => {
    boundary.authMode = 'unauthorized'
    const res = await POST(mkPost({ name: 'editor' }))

    expect(res.status).toBe(401)
    expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })

  it('数据库抛异常 → 500 CREATE_ROLE_ERROR（透传错误信息）', async () => {
    boundary.repo.createEnhancedRole.mockRejectedValue(new Error('UNIQUE constraint failed'))
    const res = await POST(mkPost({ name: 'dup' }))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('CREATE_ROLE_ERROR')
    expect(data.error.message).toBe('UNIQUE constraint failed')
  })

  it('非 Error 异常 → 500 且用兜底文案', async () => {
    boundary.repo.createEnhancedRole.mockRejectedValue('boom')
    const res = await POST(mkPost({ name: 'dup' }))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('CREATE_ROLE_ERROR')
    expect(data.error.message).toBe('Failed to create role')
  })

  it('请求体非法 JSON → 500 CREATE_ROLE_ERROR（实现层怪癖：未落到 400）', async () => {
    const res = await POST(mkPostRaw('{ not json'))
    const data = await res.json()

    expect(res.status).toBe(500)
    expect(data.error.code).toBe('CREATE_ROLE_ERROR')
    expect(boundary.repo.createEnhancedRole).not.toHaveBeenCalled()
  })
})
