/**
 * T931 — src/middleware/auth.middleware.ts 直测（安全守门层）
 *
 * 覆盖点：
 * - authMiddleware：鉴权失败 401（缺头/格式非法/token 无效）、成功 200 的响应结构
 * - 错误消息透传与缺省消息
 * - withAuth / authenticateRequest / RATE_LIMIT_CONFIG 的再导出契约
 * - RBAC 组合子的再导出契约
 * - 动态 import 行为（./auth 被 mock 后仍走 mock 实现）
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { UserRole } from '@/lib/auth/types'
import { Role } from '@/lib/permissions/types'
import { authenticateRequest } from '../auth'
import { authMiddleware } from '../auth.middleware'

vi.mock('../auth', () => ({
  authenticateRequest: vi.fn(),
  withAuth: vi.fn(),
  RATE_LIMIT_CONFIG: {
    requestsPerMinute: 60,
    authRequestsPerMinute: 5,
    loginAttemptsPerHour: 10,
    windowMs: 60_000,
  },
}))

vi.mock('@/lib/auth/middleware-rbac', () => ({
  withUserAuth: vi.fn(),
  withPermissions: vi.fn(),
  withAnyPermission: vi.fn(),
  withRole: vi.fn(),
  withAnyRole: vi.fn(),
  withAdmin: vi.fn(),
  withManagerOrAdmin: vi.fn(),
  withOptionalAuth: vi.fn(),
}))

const mockAuthenticateRequest = vi.mocked(authenticateRequest)

function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost:3000/api/protected', { headers })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('authMiddleware — 失败路径', () => {
  it('鉴权失败 → 401 且响应体只含 error 字段', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: false,
      error: 'Missing authorization header',
    })

    const response = await authMiddleware(makeRequest())

    expect(response.status).toBe(401)
    const body = await response.json()
    expect(body).toEqual({ error: 'Missing authorization header' })
    expect(body.success).toBeUndefined()
  })

  it('鉴权失败但没有 error 文案 → 缺省为 Authentication failed', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: false })

    const response = await authMiddleware(makeRequest())

    expect(response.status).toBe(401)
    const body = await response.json()
    expect(body).toEqual({ error: 'Authentication failed' })
  })

  it('token 格式非法 → 401 并透传 Invalid token format', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: false, error: 'Invalid token format' })

    const response = await authMiddleware(makeRequest({ authorization: 'Bearer short' }))

    expect(response.status).toBe(401)
    expect((await response.json()).error).toBe('Invalid token format')
  })

  it('token 过期/无效 → 401 并透传 Invalid or expired token', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: false, error: 'Invalid or expired token' })

    const response = await authMiddleware(makeRequest({ authorization: 'Bearer bad.token.value' }))

    expect(response.status).toBe(401)
    expect((await response.json()).error).toBe('Invalid or expired token')
  })

  it('鉴权层抛异常 → 异常向上冒泡（不返回 500 掩盖）', async () => {
    mockAuthenticateRequest.mockRejectedValue(new Error('JWT_SECRET environment variable is required'))

    await expect(authMiddleware(makeRequest())).rejects.toThrow(
      'JWT_SECRET environment variable is required'
    )
  })
})

describe('authMiddleware — 成功路径', () => {
  it('鉴权成功 → 200 且返回用户信息信封', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      userId: 'user-1',
      email: 'user@example.com',
      role: UserRole.ADMIN,
      roles: [Role.ADMIN],
      permissions: ['user:read'],
    })

    const response = await authMiddleware(makeRequest({ authorization: 'Bearer valid.token.value' }))

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.userId).toBe('user-1')
    expect(body.email).toBe('user@example.com')
    expect(body.role).toBe(UserRole.ADMIN)
    expect(body.roles).toEqual([Role.ADMIN])
    expect(body.permissions).toEqual(['user:read'])
  })

  it('鉴权成功但上下文字段缺失 → 200 且字段为 undefined（不编造默认值）', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: true, userId: 'user-1' })

    const response = await authMiddleware(makeRequest())

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.userId).toBe('user-1')
    expect(body.email).toBeUndefined()
    expect(body.role).toBeUndefined()
    expect(body.roles).toBeUndefined()
    expect(body.permissions).toBeUndefined()
  })

  it('【安全风险锁定】authMiddleware 不校验 token 类型：agent 类凭据同样 200', async () => {
    // 复用 authenticateRequest，其不检查 payload.type → 非 user 凭据也判成功。
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      userId: 'agent-1',
      email: 'agent@example.com',
      role: UserRole.MEMBER,
    })

    const res = await authMiddleware(
      makeRequest({ authorization: 'Bearer agent.token.value' })
    )

    expect(res.status).toBe(200)
    expect((await res.json()).userId).toBe('agent-1')
  })

  it('【怪癖锁定】authMiddleware 成功响应不含 customPermissions 字段', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      success: true,
      userId: 'user-1',
      email: 'user@example.com',
      role: UserRole.ADMIN,
      roles: [Role.ADMIN],
      permissions: ['user:read'],
      customPermissions: ['custom:flag'],
    })

    const res = await authMiddleware(makeRequest())
    const body = await res.json()

    expect(body.customPermissions).toBeUndefined()
    expect(body.permissions).toEqual(['user:read'])
  })

  it('鉴权成功时不返回任何 X-User-* 头（头由调用方自行添加）', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: true, userId: 'user-1' })

    const response = await authMiddleware(makeRequest())

    expect(response.headers.get('X-User-Id')).toBeNull()
    expect(response.headers.get('X-User-Role')).toBeNull()
  })
})

describe('再导出契约', () => {
  it('withAuth / authenticateRequest / RATE_LIMIT_CONFIG 均从 ./auth 再导出', async () => {
    const mod = await import('../auth.middleware')
    const auth = await import('../auth')

    expect(mod.authenticateRequest).toBe(auth.authenticateRequest)
    expect(mod.withAuth).toBe(auth.withAuth)
    expect(mod.RATE_LIMIT_CONFIG).toBe(auth.RATE_LIMIT_CONFIG)
  })

  it('RBAC 组合子再导出且为函数', async () => {
    const mod = await import('../auth.middleware')

    expect(typeof mod.withUserAuth).toBe('function')
    expect(typeof mod.withPermissions).toBe('function')
    expect(typeof mod.withAnyPermission).toBe('function')
    expect(typeof mod.withRole).toBe('function')
    expect(typeof mod.withAnyRole).toBe('function')
    expect(typeof mod.withAdmin).toBe('function')
    expect(typeof mod.withManagerOrAdmin).toBe('function')
    expect(typeof mod.withOptionalAuth).toBe('function')
  })

  it('authMiddleware 通过动态 import 使用 ./auth 的实现（mock 可拦截）', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: true, userId: 'dynamic-user' })

    const response = await authMiddleware(makeRequest())

    expect(response.status).toBe(200)
    expect(mockAuthenticateRequest).toHaveBeenCalledTimes(1)
  })

  it('authMiddleware 把原始请求传给 authenticateRequest', async () => {
    mockAuthenticateRequest.mockResolvedValue({ success: true, userId: 'user-1' })
    const request = makeRequest({ authorization: 'Bearer valid.token.value' })

    await authMiddleware(request)

    expect(mockAuthenticateRequest).toHaveBeenCalledWith(request)
  })
})
