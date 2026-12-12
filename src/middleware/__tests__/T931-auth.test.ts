/**
 * T931 — src/middleware/auth.ts 直测（安全守门层）
 *
 * 覆盖点：
 * - RATE_LIMIT_CONFIG 常量契约
 * - authenticateRequest：无 Authorization 头 / 非 Bearer / 空 token / 短 token /
 *   非法 token / 有效 token / 过期 token（服务层判无效）/ 缺密钥抛错
 * - withAuth：向后兼容的 X-User-* 头注入、缺字段不注入、handler 收到改写请求、
 *   RBAC 层返回错误响应时原样透传
 * - re-export 契约（withUserAuth 等 RBAC 函数来自 @/lib/auth/middleware-rbac）
 *
 * 全程 mock 掉 @/lib/auth/service 与 @/lib/auth/middleware-rbac，禁止真连 DB。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { UserRole, UserStatus } from '@/lib/auth/types'
import { Role } from '@/lib/permissions/types'
import { authenticateToken } from '@/lib/auth/service'
import { withUserAuth } from '@/lib/auth/middleware-rbac'
import { RATE_LIMIT_CONFIG, withAuth, authenticateRequest } from '../auth'

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: vi.fn(),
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

const mockAuthenticateToken = vi.mocked(authenticateToken)
const mockWithUserAuth = vi.mocked(withUserAuth)

function makeRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest('http://localhost:3000/api/protected', { headers })
}

function makeUser() {
  return {
    id: 'user-1',
    email: 'user@example.com',
    password: 'hashed',
    name: 'Test User',
    role: UserRole.ADMIN,
    roles: [Role.ADMIN],
    status: UserStatus.ACTIVE,
    permissions: ['user:read'],
    customPermissions: [],
    metadata: {},
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  }
}

interface ContextOverrides {
  userId?: string
  email?: string
  role?: UserRole
  roles?: Role[]
  permissions?: string[]
  customPermissions?: string[]
  requestId?: string
}

function makeContext(overrides: ContextOverrides = {}) {
  return {
    userId: 'user-1',
    email: 'user@example.com',
    role: UserRole.ADMIN,
    roles: [Role.ADMIN] as Role[],
    permissions: ['user:read'],
    customPermissions: [] as string[],
    requestId: 'req_1',
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('RATE_LIMIT_CONFIG', () => {
  it('暴露固定的限流配额常量（不可变）', () => {
    expect(RATE_LIMIT_CONFIG.requestsPerMinute).toBe(60)
    expect(RATE_LIMIT_CONFIG.authRequestsPerMinute).toBe(5)
    expect(RATE_LIMIT_CONFIG.loginAttemptsPerHour).toBe(10)
    expect(RATE_LIMIT_CONFIG.windowMs).toBe(60_000)
  })
})

describe('authenticateRequest — 缺失/非法凭据', () => {
  it('没有 Authorization 头 → 失败并给出 Missing authorization header', async () => {
    const result = await authenticateRequest(makeRequest())

    expect(result.success).toBe(false)
    expect(result.error).toBe('Missing authorization header')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('Authorization 头不是 Bearer 前缀（Basic）→ 失败，不落到令牌校验', async () => {
    const result = await authenticateRequest(makeRequest({ authorization: 'Basic YWxhZGRpbjpvcA==' }))

    expect(result.success).toBe(false)
    expect(result.error).toBe('Missing authorization header')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('Bearer 后为空 → 怪癖：Headers 会裁掉尾随空格，"Bearer " 变 "Bearer"，落到 Missing 分支', async () => {
    // 锁定当前实际行为：WHATWG Headers 会裁剪首尾空白，
    // 故 'Bearer ' 被规范化成 'Bearer'（无空格）→ 不满足 startsWith('Bearer ')。
    const result = await authenticateRequest(makeRequest({ authorization: 'Bearer ' }))

    expect(result.success).toBe(false)
    expect(result.error).toBe('Missing authorization header')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('Bearer 后只有一个空格以外的分隔（如 "Bearer  x"）→ 提取到的 token 以空格开头，判为格式非法', async () => {
    const result = await authenticateRequest(makeRequest({ authorization: 'Bearer  x' }))

    expect(result.success).toBe(false)
    expect(result.error).toBe('Invalid token format')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('token 长度不足 10 → Invalid token format（短 token 被拒）', async () => {
    const result = await authenticateRequest(makeRequest({ authorization: 'Bearer short' }))

    expect(result.success).toBe(false)
    expect(result.error).toBe('Invalid token format')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('格式非法但长度足够的 token 交给服务层判定 → 服务层判无效时返回 Invalid or expired token', async () => {
    mockAuthenticateToken.mockResolvedValue(null)

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer not-a-real-jwt-token' })
    )

    expect(result.success).toBe(false)
    expect(result.error).toBe('Invalid or expired token')
    expect(mockAuthenticateToken).toHaveBeenCalledTimes(1)
  })

  it('过期 token（服务层返回 null）→ Invalid or expired token', async () => {
    mockAuthenticateToken.mockResolvedValue(null)

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.expired.sig' })
    )

    expect(result.success).toBe(false)
    expect(result.error).toBe('Invalid or expired token')
  })
})

describe('authenticateRequest — 有效 token', () => {
  it('有效 token → success=true 且回传用户上下文', async () => {
    mockAuthenticateToken.mockResolvedValue({ user: makeUser(), context: makeContext() })

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer valid.token.value' })
    )

    expect(result.success).toBe(true)
    expect(result.userId).toBe('user-1')
    expect(result.email).toBe('user@example.com')
    expect(result.role).toBe(UserRole.ADMIN)
    expect(result.roles).toEqual([Role.ADMIN])
    expect(result.permissions).toEqual(['user:read'])
    expect(result.customPermissions).toEqual([])
    expect(result.error).toBeUndefined()
  })

  it('上下文中缺失 roles/permissions 数组时降级为空数组', async () => {
    mockAuthenticateToken.mockResolvedValue({
      user: makeUser(),
      context: makeContext({ roles: undefined, permissions: undefined, customPermissions: undefined }),
    })

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer valid.token.value' })
    )

    expect(result.success).toBe(true)
    expect(result.roles).toEqual([])
    expect(result.permissions).toEqual([])
    expect(result.customPermissions).toEqual([])
  })

  it('多角色上下文的 roles 原样透传（角色边界不被压扁）', async () => {
    mockAuthenticateToken.mockResolvedValue({
      user: makeUser(),
      context: makeContext({ role: UserRole.MEMBER, roles: [Role.ADMIN, Role.MANAGER, Role.MEMBER] }),
    })

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer valid.token.value' })
    )

    expect(result.role).toBe(UserRole.MEMBER)
    expect(result.roles).toEqual([Role.ADMIN, Role.MANAGER, Role.MEMBER])
  })

  it('服务层抛错（缺 JWT_SECRET 等）→ 异常向上冒泡，不被静默吞掉', async () => {
    mockAuthenticateToken.mockRejectedValue(
      new Error('JWT_SECRET environment variable is required in production')
    )

    await expect(
      authenticateRequest(makeRequest({ authorization: 'Bearer valid.token.value' }))
    ).rejects.toThrow('JWT_SECRET environment variable is required in production')
  })
})

describe('withAuth — 向后兼容头注入', () => {
  it('把用户信息以 X-User-* 头注入到下游请求', async () => {
    mockWithUserAuth.mockImplementation(async (request, handler) =>
      handler(request, makeContext({ requestId: 'req_123' }))
    )

    const seen: Headers[] = []
    const handler = vi.fn(async (request: NextRequest) => {
      seen.push(new Headers(request.headers))
      return NextResponse.json({ ok: true })
    })

    const response = await withAuth(makeRequest({ authorization: 'Bearer valid.token.value' }), handler)

    expect(response.status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(seen[0].get('X-User-Id')).toBe('user-1')
    expect(seen[0].get('X-User-Email')).toBe('user@example.com')
    expect(seen[0].get('X-User-Role')).toBe(UserRole.ADMIN)
    expect(seen[0].get('X-Request-Id')).toBe('req_123')
  })

  it('原始 Authorization 头保留在改写后的请求中', async () => {
    mockWithUserAuth.mockImplementation(async (request, handler) =>
      handler(request, makeContext())
    )

    let seenAuthorization: string | null = null
    const handler = vi.fn(async (request: NextRequest) => {
      seenAuthorization = request.headers.get('authorization')
      return NextResponse.json({ ok: true })
    })

    await withAuth(makeRequest({ authorization: 'Bearer valid.token.value' }), handler)

    expect(seenAuthorization).toBe('Bearer valid.token.value')
  })

  it('上下文字段为空串时不写入对应头（不产生空串头）', async () => {
    mockWithUserAuth.mockImplementation(async (request, handler) =>
      handler(request, makeContext({ email: '', requestId: '' }))
    )

    const seen: Headers[] = []
    const handler = vi.fn(async (request: NextRequest) => {
      seen.push(new Headers(request.headers))
      return NextResponse.json({ ok: true })
    })

    await withAuth(makeRequest(), handler)

    expect(seen[0].get('X-User-Id')).toBe('user-1')
    expect(seen[0].get('X-User-Email')).toBeNull()
    expect(seen[0].get('X-Request-Id')).toBeNull()
  })

  it('handler 收到的请求 URL 与方法保持不变', async () => {
    mockWithUserAuth.mockImplementation(async (request, handler) =>
      handler(request, makeContext())
    )

    let seenUrl = ''
    let seenMethod = ''
    const handler = vi.fn(async (request: NextRequest) => {
      seenUrl = request.url
      seenMethod = request.method
      return NextResponse.json({ ok: true })
    })

    await withAuth(makeRequest(), handler)

    expect(seenUrl).toContain('/api/protected')
    expect(seenMethod).toBe('GET')
  })

  it('RBAC 层返回 401 时原样透传错误响应', async () => {
    const denied = NextResponse.json({ success: false, error: { code: 'UNAUTHORIZED' } }, { status: 401 })
    mockWithUserAuth.mockResolvedValue(denied)

    const handler = vi.fn(async () => NextResponse.json({ ok: true }))
    const response = await withAuth(makeRequest(), handler)

    expect(response.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })

  it('RBAC 层抛错时异常向上冒泡（不吞异常）', async () => {
    mockWithUserAuth.mockRejectedValue(new Error('boom'))

    const handler = vi.fn(async () => NextResponse.json({ ok: true }))

    await expect(withAuth(makeRequest(), handler)).rejects.toThrow('boom')
    expect(handler).not.toHaveBeenCalled()
  })

  it('怪癖：Bearer 大小写敏感，小写 bearer 不被识别为凭据', async () => {
    const result = await authenticateRequest(makeRequest({ authorization: 'bearer valid.token.value' }))

    expect(result.success).toBe(false)
    expect(result.error).toBe('Missing authorization header')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('怪癖：Bearer 前有多余空白时 token 会带上空白前缀，仍被交给服务层判无效', async () => {
    mockAuthenticateToken.mockResolvedValue(null)

    const result = await authenticateRequest(makeRequest({ authorization: 'Bearer  abcdefghij' }))

    expect(mockAuthenticateToken).toHaveBeenCalledWith(' abcdefghij')
    expect(result.success).toBe(false)
  })

  it('多角色上下文的 permissions/customPermissions 一并透传（权限边界不被截断）', async () => {
    mockAuthenticateToken.mockResolvedValue({
      user: makeUser(),
      context: makeContext({
        roles: [Role.ADMIN, Role.GUEST],
        permissions: ['user:read', 'system:manage'],
        customPermissions: ['custom:flag'],
      }),
    })

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer valid.token.value' })
    )

    expect(result.permissions).toEqual(['user:read', 'system:manage'])
    expect(result.customPermissions).toEqual(['custom:flag'])
    expect(result.roles).toEqual([Role.ADMIN, Role.GUEST])
  })

  it('【怪癖锁定】长度恰好 10 的 token 通过格式校验，进入服务层校验', async () => {
    mockAuthenticateToken.mockResolvedValue(null)

    const result = await authenticateRequest(makeRequest({ authorization: 'Bearer 1234567890' }))

    expect(mockAuthenticateToken).toHaveBeenCalledWith('1234567890')
    expect(result.error).toBe('Invalid or expired token')
  })

  it('【怪癖锁定】长度 9 的 token 被格式校验拦下（阈值 < 10）', async () => {
    const result = await authenticateRequest(makeRequest({ authorization: 'Bearer 123456789' }))

    expect(result.error).toBe('Invalid token format')
    expect(mockAuthenticateToken).not.toHaveBeenCalled()
  })

  it('【安全风险锁定】authenticateRequest 不校验 token 类型：agent 类凭据同样判成功', async () => {
    // authenticateRequest 只做「凭据有效性」判定，不检查 payload.type，
    // 非 user 的机器凭据同样 success=true，细粒度类型校验需由调用方负责。
    mockAuthenticateToken.mockResolvedValue({
      user: makeUser(),
      context: makeContext(),
    })

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer agent.token.value' })
    )

    expect(result.success).toBe(true)
  })

  it('【怪癖锁定】service 返回的 user 字段被丢弃，只用 context（两者 userId 不一致也不报错）', async () => {
    mockAuthenticateToken.mockResolvedValue({
      user: makeUser(),
      context: makeContext({ userId: 'ctx-user-id' }),
    })

    const result = await authenticateRequest(
      makeRequest({ authorization: 'Bearer valid.token.value' })
    )

    expect(result.userId).toBe('ctx-user-id')
  })
})

describe('re-export 契约', () => {
  it('withUserAuth 与 @/lib/auth/middleware-rbac 是同一实现', async () => {
    const reexported = await import('../auth')
    expect(reexported.withUserAuth).toBe(mockWithUserAuth)
  })

  it('对外暴露全部 RBAC 组合子（兼容层不吞 API）', async () => {
    const mod = await import('../auth')
    expect(typeof mod.withPermissions).toBe('function')
    expect(typeof mod.withAnyPermission).toBe('function')
    expect(typeof mod.withRole).toBe('function')
    expect(typeof mod.withAnyRole).toBe('function')
    expect(typeof mod.withAdmin).toBe('function')
    expect(typeof mod.withManagerOrAdmin).toBe('function')
    expect(typeof mod.withOptionalAuth).toBe('function')
  })
})
