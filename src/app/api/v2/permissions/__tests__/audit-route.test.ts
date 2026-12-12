/**
 * T-H3 — /api/v2/permissions/audit 与 /audit/export 路由测试
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  authMode: 'pass' as 'pass' | 'deny' | 'unauthorized',
  authCalls: [] as Array<{ resource: string; action: string }>,
  userContext: { userId: 'u1', roles: ['admin'] } as { userId: string; roles: string[] },
  audit: {
    queryLogs: vi.fn(),
    exportLogs: vi.fn(),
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

vi.mock('@/lib/permissions/v2/repository-v2', () => ({
  getPermissions: vi.fn(async () => []),
}))
vi.mock('@/lib/permissions/v2/audit', () => ({
  defaultAuditLogManager: boundary.audit,
  createAuditLogManager: () => boundary.audit,
}))

import { NextRequest } from 'next/server'
import { GET } from '../audit/route'
import { GET as GET_EXPORT } from '../audit/export/route'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.authMode = 'pass'
  boundary.authCalls.length = 0
  boundary.userContext = { userId: 'u1', roles: ['admin'] }
})

const mkGet = (qs = '') =>
  new NextRequest(`http://localhost/api/v2/permissions/audit${qs}`, { method: 'GET' })

describe('GET /api/v2/permissions/audit', () => {
  it('返回日志数组 + count', async () => {
    boundary.audit.queryLogs.mockResolvedValue([
      { id: 'a1', changeType: 'role_created' },
      { id: 'a2', changeType: 'role_updated' },
    ])
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data).toHaveLength(2)
    expect(data.data[0].changeType).toBe('role_created')
    expect(data.meta.count).toBe(2)
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'read' }])
  })

  it('透传 changeType/startDate/endDate/limit/offset 过滤条件', async () => {
    boundary.audit.queryLogs.mockResolvedValue([])
    await GET(
      mkGet('?changeType=role_created&startDate=2026-12-01&endDate=2026-12-31&limit=50&offset=10')
    )
    const filters = boundary.audit.queryLogs.mock.calls[0][0]
    expect(filters.changeType).toBe('role_created')
    expect(filters.startDate).toBeInstanceOf(Date)
    expect(filters.endDate).toBeInstanceOf(Date)
    expect(filters.limit).toBe(50)
    expect(filters.offset).toBe(10)
  })

  it('非法 startDate → 400', async () => {
    const res = await GET(mkGet('?startDate=not-a-date'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.audit.queryLogs).not.toHaveBeenCalled()
  })

  it('非法 limit → 400', async () => {
    const res = await GET(mkGet('?limit=99999'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await GET(mkGet())
    expect(res.status).toBe(403)
    expect(boundary.audit.queryLogs).not.toHaveBeenCalled()
  })

  it('未认证 401', async () => {
    boundary.authMode = 'unauthorized'
    const res = await GET(mkGet())
    expect(res.status).toBe(401)
  })
})

describe('GET /api/v2/permissions/audit/export', () => {
  const mkExport = (qs = '') =>
    new NextRequest(`http://localhost/api/v2/permissions/audit/export${qs}`, {
      method: 'GET',
    })

  it('默认 json 格式返回字符串内容', async () => {
    boundary.audit.exportLogs.mockResolvedValue('[]')
    const res = await GET_EXPORT(mkExport())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(typeof data.data).toBe('string')
    expect(boundary.audit.exportLogs).toHaveBeenCalledWith(expect.any(Object), 'json')
    expect(boundary.authCalls).toEqual([{ resource: 'system', action: 'export' }])
  })

  it('format=csv 透传', async () => {
    boundary.audit.exportLogs.mockResolvedValue('id,timestamp')
    const res = await GET_EXPORT(mkExport('?format=csv&changeType=role_created'))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.data).toBe('id,timestamp')
    const [filters, format] = boundary.audit.exportLogs.mock.calls[0]
    expect(format).toBe('csv')
    expect(filters.changeType).toBe('role_created')
  })

  it('非法 format → 400', async () => {
    const res = await GET_EXPORT(mkExport('?format=xml'))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error.code).toBe('VALIDATION_ERROR')
    expect(boundary.audit.exportLogs).not.toHaveBeenCalled()
  })

  it('鉴权失败 403', async () => {
    boundary.authMode = 'deny'
    const res = await GET_EXPORT(mkExport())
    expect(res.status).toBe(403)
    expect(boundary.audit.exportLogs).not.toHaveBeenCalled()
  })
})
