/**
 * optional-auth 测试
 *
 * 被测模块 src/lib/api/optional-auth.ts 此前无任何测试覆盖。
 * 这是公开写接口（ratings/feedback 等）的唯一身份收敛点：
 * 只信任 Authorization: Bearer <JWT> 验签后的 claims，
 * 绝不信任 body.user_id / x-user-id 等自报身份（防冒名、伪造 admin）。
 *
 * 只 mock 验签层（@/lib/auth/jwt 的 verify），header 解析与归属判定走真实代码。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { resolveOptionalAuth, canAccessOwnedRecord } from '../optional-auth'
import type { OptionalAuthIdentity } from '../optional-auth'

const mockVerify = vi.fn()
vi.mock('@/lib/auth/jwt', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
}))

function makeRequest(authHeader?: string, extraHeaders: Record<string, string> = {}): NextRequest {
  const headers = new Headers(extraHeaders)
  if (authHeader !== undefined) headers.set('authorization', authHeader)
  return new NextRequest('http://localhost/api/public/test', { headers })
}

const ANON: OptionalAuthIdentity = { userId: null, isAdmin: false }

describe('resolveOptionalAuth', () => {
  beforeEach(() => {
    mockVerify.mockReset()
  })

  describe('匿名路径（不调用 verify）', () => {
    it('无 Authorization 头 -> 匿名，且不验签', async () => {
      await expect(resolveOptionalAuth(makeRequest())).resolves.toEqual(ANON)
      expect(mockVerify).not.toHaveBeenCalled()
    })

    it('空字符串 Authorization 头 -> 匿名', async () => {
      await expect(resolveOptionalAuth(makeRequest(''))).resolves.toEqual(ANON)
      expect(mockVerify).not.toHaveBeenCalled()
    })

    it('非 Bearer 前缀（Basic）-> 匿名', async () => {
      await expect(resolveOptionalAuth(makeRequest('Basic abc123'))).resolves.toEqual(ANON)
      expect(mockVerify).not.toHaveBeenCalled()
    })

    it('小写 bearer 前缀不被接受（startsWith 大小写敏感）-> 匿名', async () => {
      await expect(resolveOptionalAuth(makeRequest('bearer tok'))).resolves.toEqual(ANON)
      expect(mockVerify).not.toHaveBeenCalled()
    })

    it('"Bearer" 无空格无 token -> 匿名', async () => {
      await expect(resolveOptionalAuth(makeRequest('Bearer'))).resolves.toEqual(ANON)
      expect(mockVerify).not.toHaveBeenCalled()
    })

    it('"Bearer " 只有空格 -> trim 后为空 -> 匿名，不验签', async () => {
      await expect(resolveOptionalAuth(makeRequest('Bearer    '))).resolves.toEqual(ANON)
      expect(mockVerify).not.toHaveBeenCalled()
    })

    it('伪造的 x-user-id: admin 头被忽略（无 token 时仍匿名）', async () => {
      const req = makeRequest(undefined, { 'x-user-id': 'admin' })
      await expect(resolveOptionalAuth(req)).resolves.toEqual(ANON)
      expect(mockVerify).not.toHaveBeenCalled()
    })

    it('伪造的 x-user-id 头在有无效 token 时也不影响结果', async () => {
      mockVerify.mockResolvedValue({ valid: false })
      const req = makeRequest('Bearer bad-token', { 'x-user-id': 'admin', 'x-is-admin': 'true' })
      await expect(resolveOptionalAuth(req)).resolves.toEqual(ANON)
    })
  })

  describe('验签失败路径', () => {
    it('verify 返回 valid:false -> 匿名', async () => {
      mockVerify.mockResolvedValue({ valid: false, error: 'signature mismatch' })
      await expect(resolveOptionalAuth(makeRequest('Bearer bad'))).resolves.toEqual(ANON)
      expect(mockVerify).toHaveBeenCalledWith('bad')
    })

    it('verify 返回 valid:true 但无 payload -> 匿名', async () => {
      mockVerify.mockResolvedValue({ valid: true })
      await expect(resolveOptionalAuth(makeRequest('Bearer tok'))).resolves.toEqual(ANON)
    })

    it('verify 抛错 -> 吞异常返回匿名（不向公开路径抛错）', async () => {
      mockVerify.mockRejectedValue(new Error('jwt malformed'))
      await expect(resolveOptionalAuth(makeRequest('Bearer tok'))).resolves.toEqual(ANON)
    })

    it('token 前后空格被 trim 后再验签', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'u1' } })
      const result = await resolveOptionalAuth(makeRequest('Bearer   tok-with-spaces   '))
      expect(mockVerify).toHaveBeenCalledWith('tok-with-spaces')
      expect(result.userId).toBe('u1')
    })
  })

  describe('验签通过：身份解析', () => {
    it('payload.sub 作为 userId, 普通 role 非管理员', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'user-1', role: 'user' } })
      await expect(resolveOptionalAuth(makeRequest('Bearer tok'))).resolves.toEqual({
        userId: 'user-1',
        isAdmin: false,
      })
    })

    it('role === "admin" -> 管理员', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'root', role: 'admin' } })
      await expect(resolveOptionalAuth(makeRequest('Bearer tok'))).resolves.toEqual({
        userId: 'root',
        isAdmin: true,
      })
    })

    it('roles 数组包含 "admin"（role 非 admin）-> 管理员', async () => {
      mockVerify.mockResolvedValue({
        valid: true,
        payload: { sub: 'u2', role: 'editor', roles: ['editor', 'admin'] },
      })
      const result = await resolveOptionalAuth(makeRequest('Bearer tok'))
      expect(result).toEqual({ userId: 'u2', isAdmin: true })
    })

    it('roles 存在但不含 admin -> 非管理员', async () => {
      mockVerify.mockResolvedValue({
        valid: true,
        payload: { sub: 'u3', role: 'user', roles: ['editor', 'viewer'] },
      })
      const result = await resolveOptionalAuth(makeRequest('Bearer tok'))
      expect(result).toEqual({ userId: 'u3', isAdmin: false })
    })

    it('无 roles 字段（undefined）-> 不抛错，非管理员', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'u4' } })
      await expect(resolveOptionalAuth(makeRequest('Bearer tok'))).resolves.toEqual({
        userId: 'u4',
        isAdmin: false,
      })
    })

    it('role 大小写敏感："Admin" 不算管理员', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'u5', role: 'Admin' } })
      const result = await resolveOptionalAuth(makeRequest('Bearer tok'))
      expect(result.isAdmin).toBe(false)
    })

    it('payload 无 sub（缺失）-> userId 为 null（空串同理经 || 归一）', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { role: 'user' } })
      const result = await resolveOptionalAuth(makeRequest('Bearer tok'))
      expect(result.userId).toBeNull()
      expect(result.isAdmin).toBe(false)
    })

    it('payload.sub 为空字符串 -> userId 为 null', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { sub: '', role: 'admin' } })
      const result = await resolveOptionalAuth(makeRequest('Bearer tok'))
      expect(result).toEqual({ userId: null, isAdmin: true })
    })

    it('管理员判定只来自 claims：JWT 非管理员 + x-user-id header 伪造 admin -> 非管理员', async () => {
      mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'attacker', role: 'user' } })
      const req = makeRequest('Bearer tok', { 'x-user-id': 'victim-admin' })
      const result = await resolveOptionalAuth(req)
      expect(result).toEqual({ userId: 'attacker', isAdmin: false })
    })
  })
})

describe('canAccessOwnedRecord', () => {
  const admin: OptionalAuthIdentity = { userId: 'admin-1', isAdmin: true }
  const owner: OptionalAuthIdentity = { userId: 'user-1', isAdmin: false }
  const other: OptionalAuthIdentity = { userId: 'user-2', isAdmin: false }

  it('管理员对他人记录 -> 允许', () => {
    expect(canAccessOwnedRecord('user-1', admin)).toBe(true)
  })

  it('管理员对匿名记录（null）-> 允许', () => {
    expect(canAccessOwnedRecord(null, admin)).toBe(true)
  })

  it('管理员对空字符串归属记录 -> 允许', () => {
    expect(canAccessOwnedRecord('', admin)).toBe(true)
  })

  it('管理员身份即使 userId 为 null（仅 isAdmin）-> 允许', () => {
    expect(canAccessOwnedRecord('user-1', { userId: null, isAdmin: true })).toBe(true)
  })

  it('本人记录 -> 允许', () => {
    expect(canAccessOwnedRecord('user-1', owner)).toBe(true)
  })

  it('他人记录 -> 拒绝', () => {
    expect(canAccessOwnedRecord('user-2', owner)).toBe(false)
    expect(canAccessOwnedRecord('user-1', other)).toBe(false)
  })

  it('匿名身份对任何记录（包括匿名记录）-> 全部拒绝', () => {
    expect(canAccessOwnedRecord('user-1', ANON)).toBe(false)
    expect(canAccessOwnedRecord(null, ANON)).toBe(false)
    expect(canAccessOwnedRecord('', ANON)).toBe(false)
    expect(canAccessOwnedRecord(undefined, ANON)).toBe(false)
  })

  it('已认证用户对匿名记录（null/空/undefined）-> 拒绝（防删改他人匿名投稿）', () => {
    expect(canAccessOwnedRecord(null, owner)).toBe(false)
    expect(canAccessOwnedRecord('', owner)).toBe(false)
    expect(canAccessOwnedRecord(undefined, owner)).toBe(false)
  })

  it('归属比较大小写敏感：User-1 !== user-1', () => {
    expect(canAccessOwnedRecord('User-1', owner)).toBe(false)
  })

  it('userId 为空字符串时等同匿名 -> 拒绝（即使 recordUserId 也是空串）', () => {
    // identity.userId 为 falsy 时提前返回 false，不会走到相等比较
    expect(canAccessOwnedRecord('', { userId: '', isAdmin: false })).toBe(false)
  })
})
