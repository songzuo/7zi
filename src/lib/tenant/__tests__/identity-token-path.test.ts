/**
 * tenant/identity.ts 补测：Bearer-token 路径与 requireIdentity
 *
 * security-regression.test.ts 已覆盖「无 token 时代理头默认不信任」，
 * T901 用 mock 掉了整个 identity 模块。以下路径此前无真实覆盖：
 * 1. 有效 Bearer token → source='token'，且优先于代理头
 * 2. token 的 tenantId 与 requiredTenantId 不符 → null（防跨租户）
 * 3. token 无效 → null，且**不得**回退到 x-user-id 头绕过
 * 4. requireIdentity：成功返回身份，失败返回 401 NextResponse
 * 5. extractBearerToken 的边界（大小写/空格/非 Bearer）
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const M = vi.hoisted(() => ({
  verifyTenantToken: vi.fn(),
}))

vi.mock('@/lib/auth/tenant/middleware', () => ({
  verifyTenantToken: M.verifyTenantToken,
}))

import { resolveIdentity, requireIdentity } from '../identity'

function req(headers: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost/api/v1/tenants', { headers })
}

describe('resolveIdentity: Bearer token 路径', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.TRUST_PROXY_IDENTITY_HEADERS
    M.verifyTenantToken.mockImplementation(async (token: string) => {
      if (token === 'good-token') return { userId: 'user-1', tenantId: 'tenant-1' }
      if (token === 'other-tenant-token') return { userId: 'user-2', tenantId: 'tenant-2' }
      return null
    })
  })

  afterEach(() => {
    delete process.env.TRUST_PROXY_IDENTITY_HEADERS
  })

  it('有效 token 返回 source=token 的身份', async () => {
    const id = await resolveIdentity(req({ authorization: 'Bearer good-token' }))
    expect(id).toEqual({ userId: 'user-1', tenantId: 'tenant-1', source: 'token' })
    expect(M.verifyTenantToken).toHaveBeenCalledWith('good-token')
  })

  it('有效 token 且租户匹配 requiredTenantId 时放行', async () => {
    const id = await resolveIdentity(req({ authorization: 'Bearer good-token' }), 'tenant-1')
    expect(id?.userId).toBe('user-1')
  })

  it('token 租户与 requiredTenantId 不符时返回 null（防跨租户）', async () => {
    const id = await resolveIdentity(
      req({ authorization: 'Bearer other-tenant-token' }),
      'tenant-1',
    )
    expect(id).toBeNull()
  })

  it('无效 token 不得回退到 x-user-id 代理头绕过', async () => {
    process.env.TRUST_PROXY_IDENTITY_HEADERS = 'true'
    const id = await resolveIdentity(
      req({ authorization: 'Bearer bad-token', 'x-user-id': 'attacker', 'x-tenant-id': 'tenant-1' }),
    )
    expect(id).toBeNull()
  })

  it('有效 token 优先于代理头身份', async () => {
    process.env.TRUST_PROXY_IDENTITY_HEADERS = 'true'
    const id = await resolveIdentity(
      req({ authorization: 'Bearer good-token', 'x-user-id': 'proxy-user' }),
    )
    expect(id?.source).toBe('token')
    expect(id?.userId).toBe('user-1')
  })

  it('Bearer 大小写不敏感且容忍多空格/首尾空白', async () => {
    const id = await resolveIdentity(req({ authorization: '  bEaReR   good-token  ' }))
    expect(id?.userId).toBe('user-1')
  })

  it('非 Bearer 的 Authorization 头不被当作 token', async () => {
    const id = await resolveIdentity(req({ authorization: 'Basic good-token' }))
    expect(id).toBeNull()
    expect(M.verifyTenantToken).not.toHaveBeenCalled()
  })

  it('空 Bearer（仅空格）不调用验签、按无 token 处理', async () => {
    const id = await resolveIdentity(req({ authorization: 'Bearer    ' }))
    expect(id).toBeNull()
    expect(M.verifyTenantToken).not.toHaveBeenCalled()
  })

  it('无任何身份头时返回 null', async () => {
    expect(await resolveIdentity(req({}))).toBeNull()
    expect(M.verifyTenantToken).not.toHaveBeenCalled()
  })
})

describe('resolveIdentity: 代理头边界（受信开启时）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    M.verifyTenantToken.mockResolvedValue(null)
  })

  afterEach(() => {
    delete process.env.TRUST_PROXY_IDENTITY_HEADERS
  })

  it('开启后带 x-user-id 但无 x-tenant-id：tenantId 为 undefined', async () => {
    process.env.TRUST_PROXY_IDENTITY_HEADERS = 'true'
    const id = await resolveIdentity(req({ 'x-user-id': 'proxy-user' }))
    expect(id).toEqual({ userId: 'proxy-user', tenantId: undefined, source: 'proxy-header' })
  })

  it('开启后无租户头又要求租户时拒绝', async () => {
    process.env.TRUST_PROXY_IDENTITY_HEADERS = 'true'
    expect(await resolveIdentity(req({ 'x-user-id': 'proxy-user' }), 'tenant-1')).toBeNull()
  })

  it('开启后无 x-user-id 时返回 null', async () => {
    process.env.TRUST_PROXY_IDENTITY_HEADERS = 'true'
    expect(await resolveIdentity(req({ 'x-tenant-id': 'tenant-1' }))).toBeNull()
  })

  it.each(['TRUE', '1', 'yes', ' true'])(
    '环境变量值 %j（非精确 "true"）不信任代理头',
    async (value) => {
      process.env.TRUST_PROXY_IDENTITY_HEADERS = value
      expect(await resolveIdentity(req({ 'x-user-id': 'attacker' }))).toBeNull()
    },
  )
})

describe('requireIdentity', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.TRUST_PROXY_IDENTITY_HEADERS
    M.verifyTenantToken.mockImplementation(async (token: string) =>
      token === 'good-token' ? { userId: 'user-1', tenantId: 'tenant-1' } : null,
    )
  })

  afterEach(() => {
    delete process.env.TRUST_PROXY_IDENTITY_HEADERS
  })

  it('认证成功时返回身份对象而非响应', async () => {
    const result = await requireIdentity(req({ authorization: 'Bearer good-token' }))
    expect(result).not.toBeInstanceOf(NextResponse)
    expect(result).toMatchObject({ userId: 'user-1', source: 'token' })
  })

  it('认证失败时返回 401 NextResponse，body.code 为 UNAUTHORIZED', async () => {
    const result = await requireIdentity(req({}))
    expect(result).toBeInstanceOf(NextResponse)
    const res = result as NextResponse
    expect(res.status).toBe(401)
    const body = await res.clone().json()
    expect(body.success).toBe(false)
    expect(body.error).toEqual({
      code: 'UNAUTHORIZED',
      message: 'Authentication required',
    })
  })

  it('租户不符时同样返回 401（不泄漏租户存在性）', async () => {
    const result = await requireIdentity(
      req({ authorization: 'Bearer good-token' }),
      'tenant-other',
    )
    expect(result).toBeInstanceOf(NextResponse)
    expect((result as NextResponse).status).toBe(401)
  })
})
