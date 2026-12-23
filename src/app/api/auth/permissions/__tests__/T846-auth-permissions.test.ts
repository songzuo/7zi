/**
 * T846 安全契约测试 — GET /api/auth/permissions
 *
 * 真跑：路由的 Bearer 头解析、verify 结果分支、resource/action 判定分支、
 * 汇总与分组逻辑、500 错误码。
 * 只桩外部边界：verify（@/lib/auth/jwt）、enhanced-permissions 三件套
 * （含 DB）、logAuditEvent。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockGetEntityPermissions: vi.fn(),
  mockGetPermissionSummary: vi.fn(),
  mockCheckPermission: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({ verify: h.mockVerify }))
// R312-A：路由 src/app/api/auth/permissions/route.ts:83-85 会读
// PermissionResource / PermissionAction 两个枚举做白名单校验，之前的 mock 只桩了
// 三件套函数、漏了枚举导出 → 访问 undefined[...] 抛错 → 500。
// 这里用 importOriginal 部分 mock：函数仍被桩掉，枚举取真实值（不瞎编）。
vi.mock('@/lib/auth/enhanced-permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/enhanced-permissions')>()
  return {
    ...actual,
    getEntityPermissions: h.mockGetEntityPermissions,
    getPermissionSummary: h.mockGetPermissionSummary,
    checkPermission: h.mockCheckPermission,
  }
})
vi.mock('@/lib/auth/audit-logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/audit-logger')>()
  return { ...actual, logAuditEvent: vi.fn().mockResolvedValue(undefined) }
})

import { GET } from '../route'

const URL = 'http://localhost/api/auth/permissions'
function req(headers: Record<string, string> = {}, qs = '') {
  return new NextRequest(`${URL}${qs}`, { method: 'GET', headers })
}

function validPayload(over: Record<string, unknown> = {}) {
  return {
    valid: true,
    payload: {
      sub: 'u-1', type: 'user', role: 'admin', roles: ['admin'],
      permissions: ['user:read'], ...over,
    },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('GET /api/auth/permissions — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe('Authorization required')
  })

  it('401：Authorization 格式错误（非 Bearer）', async () => {
    const res = await GET(req({ authorization: 'Token abc' }))
    expect(res.status).toBe(401)
  })

  it('401：token 验签失败', async () => {
    h.mockVerify.mockResolvedValue({ valid: false, payload: null, error: 'bad sig' })
    const res = await GET(req({ authorization: 'Bearer bad-token-123456' }))
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe('Invalid token')
  })

  // R312-A：鉴权拒绝分支 —— 断言 401 之后下游权限服务完全未被触达。
  it('401：缺少 Authorization 头 → 不触达下游权限服务', async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
    expect(h.mockGetEntityPermissions).not.toHaveBeenCalled()
    expect(h.mockGetPermissionSummary).not.toHaveBeenCalled()
    expect(h.mockCheckPermission).not.toHaveBeenCalled()
  })

  it('401：Authorization 格式错误 → 不触达下游权限服务', async () => {
    const res = await GET(req({ authorization: 'Token abc' }))
    expect(res.status).toBe(401)
    expect(h.mockGetEntityPermissions).not.toHaveBeenCalled()
    expect(h.mockGetPermissionSummary).not.toHaveBeenCalled()
    expect(h.mockCheckPermission).not.toHaveBeenCalled()
  })

  it('401：token 验签失败 → 不触达下游权限服务', async () => {
    h.mockVerify.mockResolvedValue({ valid: false, payload: null, error: 'bad sig' })
    const res = await GET(req({ authorization: 'Bearer bad-token-123456' }))
    expect(res.status).toBe(401)
    expect(h.mockGetEntityPermissions).not.toHaveBeenCalled()
    expect(h.mockGetPermissionSummary).not.toHaveBeenCalled()
    expect(h.mockCheckPermission).not.toHaveBeenCalled()
  })

  it('401：resource+action 查询模式下验签失败 → 不调用 checkPermission', async () => {
    h.mockVerify.mockResolvedValue({ valid: false, payload: null, error: 'bad sig' })
    const res = await GET(req({ authorization: 'Bearer bad-token-123456' }, '?resource=user&action=read'))
    expect(res.status).toBe(401)
    expect(h.mockCheckPermission).not.toHaveBeenCalled()
  })

  it('200：返回完整权限清单与汇总（password 已剥离语义：仅声明字段）', async () => {
    h.mockVerify.mockResolvedValue(validPayload())
    h.mockGetEntityPermissions.mockResolvedValue([
      { resource: 'user', action: 'read' },
      { resource: 'user', action: 'create' },
      { resource: 'task', action: 'read' },
    ])
    h.mockGetPermissionSummary.mockResolvedValue({
      totalPermissions: 3, byResource: { user: 2, task: 1 }, byAction: { read: 2 }, hasWildcard: false, hasAdmin: true,
    })
    const res = await GET(req({ authorization: 'Bearer good-token-123456' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.userId).toBe('u-1')
    expect(body.role).toBe('admin')
    expect(body.resourcePermissions).toEqual(
      expect.arrayContaining([
        { resource: 'user', actions: expect.arrayContaining(['read', 'create']) },
      ])
    )
    expect(body.summary.totalPermissions).toBe(3)
  })

  it('200：resource+action 判定 allowed=true', async () => {
    h.mockVerify.mockResolvedValue(validPayload())
    h.mockCheckPermission.mockResolvedValue({ allowed: true, reason: 'role admin' })
    const res = await GET(req({ authorization: 'Bearer good-token-123456' }, '?resource=user&action=read'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.allowed).toBe(true)
    expect(body.resource).toBe('user')
  })

  it('200：resource+action 判定 allowed=false（无 403：端点只回判定结果）', async () => {
    h.mockVerify.mockResolvedValue(validPayload())
    h.mockCheckPermission.mockResolvedValue({ allowed: false, reason: 'missing permission' })
    const res = await GET(req({ authorization: 'Bearer good-token-123456' }, '?resource=user&action=delete'))
    expect(res.status).toBe(200)
    expect((await res.json()).allowed).toBe(false)
  })

  it('500：getEntityPermissions 抛异常 → INTERNAL 500', async () => {
    h.mockVerify.mockResolvedValue(validPayload())
    h.mockGetEntityPermissions.mockRejectedValue(new Error('db down'))
    const res = await GET(req({ authorization: 'Bearer good-token-123456' }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('Failed to retrieve permissions')
  })
})
