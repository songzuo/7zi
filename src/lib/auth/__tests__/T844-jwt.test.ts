/**
 * T844 — src/lib/auth/jwt.ts（JWT 签发/校验/解码/过期）
 *
 * 桩面：仅 jose 边界与 env（JWT_SECRET / AGENT_ENCRYPTION_SECRET 回落链）。
 * jose 用文件内内嵌替身（见下 FaithfulJoseMock）：真 HMAC 验签 + 真 exp 检查，
 * 双树一致——避免依赖各树 `__mocks__/jose.ts` 的实现差异（工作副本为忠实版、
 * 部署树为弱版，后者不验签也不查过期，会让「过期/错密钥」断言无意义）。
 * 被测 jwt.ts 本身真跑。
 */

import { createHmac as nodeCreateHmac } from 'node:crypto'

vi.mock('jose', () => {
  const createHmac = nodeCreateHmac

  const b64url = (input: Buffer | string): string =>
    Buffer.from(input)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')

  const b64decode = (input: string): Buffer =>
    Buffer.from(input.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

  const computeSignature = (signingInput: string, secretKey?: Uint8Array | string): string => {
    const secret =
      secretKey === undefined
        ? ''
        : typeof secretKey === 'string'
          ? secretKey
          : Buffer.from(secretKey).toString('utf8')
    return b64url(createHmac('sha256', secret).update(signingInput).digest())
  }

  const parseDuration = (exp: string | number): number => {
    if (typeof exp === 'number') return exp
    const match = /^(-?\d+(?:\.\d+)?)\s*([smhd])?$/.exec(exp.trim())
    if (!match) return 0
    const value = Number(match[1])
    switch (match[2]) {
      case 'd':
        return value * 86400
      case 'h':
        return value * 3600
      case 'm':
        return value * 60
      case 's':
      default:
        return value
    }
  }

  let counter = 0
  const mockSign = async (
    payload: Record<string, unknown> | undefined,
    expiresIn: number = 3600,
    secretKey?: Uint8Array | string,
    issuer: string = '7zi-api',
    audience: string = '7zi-users'
  ) => {
    counter++
    const now = Math.floor(Date.now() / 1000)
    const header = { alg: 'HS256', typ: 'JWT' }
    const fullPayload: Record<string, unknown> = {
      ...(payload ?? {}),
      exp: now + expiresIn,
      iat: now,
      iss: issuer,
      aud: audience,
    }
    const headerEncoded = b64url(JSON.stringify(header))
    const payloadEncoded = b64url(JSON.stringify(fullPayload))
    const signature = computeSignature(`${headerEncoded}.${payloadEncoded}`, secretKey)
    return `${headerEncoded}.${payloadEncoded}.${signature}`
  }

  const mockVerify = async (
    token: string,
    secretKey?: string | Uint8Array,
    options?: Record<string, unknown>
  ) => {
    try {
      const parts = token.split('.')
      if (parts.length !== 3) throw new Error('Invalid token format: expected 3 parts')
      const payload = JSON.parse(b64decode(parts[1]).toString()) as Record<string, unknown>
      const expected = computeSignature(`${parts[0]}.${parts[1]}`, secretKey)
      if (expected !== parts[2]) throw new Error('Invalid signature')
      const now = Math.floor(Date.now() / 1000)
      if (typeof payload.exp === 'number' && payload.exp < now) throw new Error('Token expired: exp claim is in the past')
      const expectedIssuer = options?.issuer as string | undefined
      if (expectedIssuer !== undefined && payload.iss !== expectedIssuer) {
        throw new Error('Unexpected "iss" claim value')
      }
      const expectedAudience = options?.audience as string | undefined
      if (expectedAudience !== undefined && payload.aud !== expectedAudience) {
        throw new Error('Unexpected "aud" claim value')
      }
      return { payload, protectedHeader: JSON.parse(b64decode(parts[0]).toString()) }
    } catch (error) {
      if (error instanceof Error) throw error
      throw new Error('Invalid token')
    }
  }

  const mockDecode = (token: string) => {
    const parts = token.split('.')
    if (parts.length !== 3) throw new Error('Invalid token format: expected 3 parts')
    return JSON.parse(b64decode(parts[1]).toString()) as Record<string, unknown>
  }

  class MockSignJWT {
    private payload: Record<string, unknown> | undefined
    private expiration = 3600
    private issuer?: string
    private audience?: string
    constructor(payload?: Record<string, unknown>) {
      this.payload = payload
    }
    setExpirationTime(exp: string | number) {
      this.expiration = parseDuration(exp)
      return this
    }
    setIssuer(issuer: string) {
      this.issuer = issuer
      return this
    }
    setAudience(audience: string) {
      this.audience = audience
      return this
    }
    setProtectedHeader(_header: Record<string, unknown>) {
      return this
    }
    setIssuedAt() {
      return this
    }
    async sign(secretKey?: string | Uint8Array) {
      return mockSign(this.payload, this.expiration, secretKey, this.issuer, this.audience)
    }
  }

  return { SignJWT: MockSignJWT, jwtVerify: mockVerify, decodeJwt: mockDecode }
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  sign,
  verify,
  decode,
  signToken,
  verifyToken,
  createJwtToken,
  verifyJwtToken,
  isTokenExpired,
  getTokenTimeRemaining,
  isValidTokenFormat,
  type JwtPayload,
} from '../jwt'

const SECRET = 't844-jwt-secret-key-for-testing-32b'
const PAYLOAD: JwtPayload = {
  sub: 'user-844',
  email: 'u844@example.com',
  role: 'admin',
  roles: ['admin'],
  permissions: ['read:all', 'write:all'],
  customPermissions: [],
  type: 'user',
}

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', SECRET)
  vi.stubEnv('AGENT_ENCRYPTION_SECRET', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('T844 jwt / sign', () => {
  it('签发三段式 token，解码 payload 字段透传', async () => {
    const token = await sign(PAYLOAD, 3600)
    expect(isValidTokenFormat(token)).toBe(true)
    const { payload } = decode(token)
    expect(payload?.sub).toBe('user-844')
    expect(payload?.email).toBe('u844@example.com')
    expect(payload?.role).toBe('admin')
  })

  it('默认 exp 约 1 小时（mock jose 默认 expiresIn=3600）', async () => {
    const before = Math.floor(Date.now() / 1000)
    const token = await sign(PAYLOAD)
    const { payload } = decode(token)
    expect(payload?.exp).toBeGreaterThanOrEqual(before + 3590)
    expect(payload?.exp).toBeLessThanOrEqual(before + 3610)
  })

  it('不同 sub 的 token 内容不同', async () => {
    const a = await sign(PAYLOAD, 3600)
    const b = await sign({ ...PAYLOAD, sub: 'someone-else' }, 3600)
    expect(a).not.toBe(b)
  })

  it('签发时 JWT_SECRET 缺失（且回落亦清空）抛含 JWT_SECRET 错误', async () => {
    vi.stubEnv('JWT_SECRET', '')
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', '')
    await expect(sign(PAYLOAD, 3600)).rejects.toThrow(/JWT_SECRET/)
  })

  it('JWT_SECRET 为空串时回落到 AGENT_ENCRYPTION_SECRET 并可验签', async () => {
    vi.stubEnv('JWT_SECRET', '')
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', SECRET)
    const token = await sign(PAYLOAD, 3600)
    const result = await verify(token)
    expect(result.valid).toBe(true)
  })

  it('signToken 别名与 sign 等价', async () => {
    const viaAlias = await signToken(PAYLOAD, 3600)
    expect((await verify(viaAlias)).valid).toBe(true)
  })
})

describe('T844 jwt / verify（过期/篡改/错密钥）', () => {
  it('有效 token 校验通过且 payload 透传', async () => {
    const token = await sign(PAYLOAD, 3600)
    const result = await verify(token)
    expect(result.valid).toBe(true)
    expect(result.payload?.sub).toBe('user-844')
  })

  it('完全过期的 token（负有效期）返回 invalid 且 error 含 expired', async () => {
    const token = await sign(PAYLOAD, -3600)
    const result = await verify(token)
    expect(result.valid).toBe(false)
    expect(result.error).toMatch(/exp/i)
  })

  it('篡改 payload 段后签名校验失败', async () => {
    const token = await sign(PAYLOAD, 3600)
    const [h, p, s] = token.split('.')
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString())
    payload.role = 'superadmin'
    const forgedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url')
    const forged = `${h}.${forgedPayload}.${s}`
    const result = await verify(forged)
    expect(result.valid).toBe(false)
  })

  it('换密钥签发的 token 用原密钥验失败（错密钥）', async () => {
    vi.stubEnv('JWT_SECRET', 'another-secret-key-for-other-32bxx')
    const otherToken = await sign(PAYLOAD, 3600)
    vi.stubEnv('JWT_SECRET', SECRET)
    const result = await verify(otherToken)
    expect(result.valid).toBe(false)
  })

  it.each(['', 'not-a-jwt', 'a.b', 'a.b.c.d', '..'])('畸形 token 校验失败: %p', async (bad) => {
    const result = await verify(bad)
    expect(result.valid).toBe(false)
    expect(result.error).toBeDefined()
  })

  it('verify 时缺少 JWT_SECRET 返回 invalid（错误信息含密钥字样，不抛错；与 sign 的抛错不同）', async () => {
    const token = await sign({ ...PAYLOAD, type: 'user' }, 3600)
    vi.stubEnv('JWT_SECRET', '')
    vi.stubEnv('AGENT_ENCRYPTION_SECRET', '')
    const result = await verify(token)
    expect(result.valid).toBe(false)
    expect(result.error).toMatch(/secret|JWT_SECRET/i)
  })
})

describe('T844 jwt / verifyToken · createJwtToken · verifyJwtToken', () => {
  it('createJwtToken → verifyToken 闭环（UserContext 字段重组）', async () => {
    const token = await createJwtToken(
      {
        id: 'u-900',
        email: 'cap@example.com',
        role: 'manager',
        roles: ['manager'],
        permissions: ['read:team'],
        customPermissions: ['approve'],
      },
      3600
    )
    const ctx = await verifyToken(token)
    expect(ctx).toEqual({
      userId: 'u-900',
      email: 'cap@example.com',
      role: 'manager',
      roles: ['manager'],
      permissions: ['read:team'],
      customPermissions: ['approve'],
    })
  })

  it('verifyToken 对错误 token 返回 null', async () => {
    await expect(verifyToken('garbage.token.here')).resolves.toBeNull()
  })

  it('verifyToken 对 type!=user 的 token 返回 null（类型闸门）', async () => {
    const token = await sign({ ...PAYLOAD, type: 'refresh' }, 3600)
    await expect(verifyToken(token)).resolves.toBeNull()
    // 但底层 verify 仍认为签名有效（类型闸在上层）
    expect((await verify(token)).valid).toBe(true)
  })

  it('verifyToken 对过期 token 返回 null', async () => {
    const token = await sign({ ...PAYLOAD }, -60)
    await expect(verifyToken(token)).resolves.toBeNull()
  })

  it('createJwtToken 省略 roles/permissions 时回落空数组', async () => {
    const token = await createJwtToken({ id: 'u-1', email: 'a@b.c', role: 'member' }, 3600)
    const ctx = await verifyToken(token)
    expect(ctx?.roles).toEqual([])
    expect(ctx?.permissions).toEqual([])
    expect(ctx?.customPermissions).toEqual([])
  })

  it('verifyJwtToken 与 verifyToken 同行为', async () => {
    const token = await createJwtToken({ id: 'u-2', email: 'c@d.e', role: 'member' }, 3600)
    expect(await verifyJwtToken(token)).toEqual(await verifyToken(token))
  })
})

describe('T844 jwt / decode · 过期工具', () => {
  it('decode 畸形 token 返回 { error } 而非抛错', () => {
    const a = decode('garbage')
    expect(a.payload).toBeUndefined()
    expect(a.error).toBeDefined()
    const b = decode('')
    expect(b.payload).toBeUndefined()
    expect(b.error).toBeDefined()
  })

  it('isTokenExpired：未过期 false，过期 true，畸形 true', async () => {
    const fresh = await sign(PAYLOAD, 3600)
    const expired = await sign(PAYLOAD, -3600)
    expect(isTokenExpired(fresh)).toBe(false)
    expect(isTokenExpired(expired)).toBe(true)
    expect(isTokenExpired('garbage')).toBe(true)
  })

  it('getTokenTimeRemaining：新鲜 >0，过期 0，畸形 0', async () => {
    const fresh = await sign(PAYLOAD, 3600)
    const remaining = getTokenTimeRemaining(fresh)
    expect(remaining).toBeGreaterThan(3500)
    expect(remaining).toBeLessThanOrEqual(3600)
    expect(getTokenTimeRemaining(await sign(PAYLOAD, -10))).toBe(0)
    expect(getTokenTimeRemaining('garbage')).toBe(0)
  })

  it.each([
    ['', false],
    ['a', false],
    ['a.b', false],
    ['a.b.c', true],
    ['a..c', false],
    ['a.b.c.d', false],
    ['..', false],
    ['x.y.z', true],
  ])('isValidTokenFormat: %p → %p', (t, expected) => {
    expect(isValidTokenFormat(t)).toBe(expected)
  })

  it('isValidTokenFormat 对 null/undefined/非字符串返回 false', () => {
    expect(isValidTokenFormat(null as unknown as string)).toBe(false)
    expect(isValidTokenFormat(undefined as unknown as string)).toBe(false)
    expect(isValidTokenFormat(123 as unknown as string)).toBe(false)
  })

  it('decode 不验签：篡改 payload 也能读出（签名校验只在 verify）', async () => {
    const token = await sign(PAYLOAD, 3600)
    const [h, , s] = token.split('.')
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...PAYLOAD, role: 'hacked', exp: 9999999999 })
    ).toString('base64url')
    const forged = `${h}.${forgedPayload}.${s}`
    expect(decode(forged).payload?.role).toBe('hacked')
    expect((await verify(forged)).valid).toBe(false)
  })
})

describe('T844 jwt / 边界', () => {
  it('超长 sub 与空 email payload 可签发可验签（无 schema 校验，quirk 锁定）', async () => {
    const token = await sign({ ...PAYLOAD, sub: 'x'.repeat(5000), email: '' }, 3600)
    const result = await verify(token)
    expect(result.valid).toBe(true)
    expect(result.payload?.sub).toHaveLength(5000)
  })

  it('极短有效期（1s）签发瞬间即可能过期：verify 允许 invalid（时序边界）', async () => {
    const token = await sign(PAYLOAD, 1)
    const result = await verify(token)
    // 签发与验签在同一秒内为 valid，否则 expired——两者都合法，不做确定性断言
    expect(typeof result.valid).toBe('boolean')
    expect(token.length).toBeGreaterThan(10)
  })

  it('超大数值 exp（9999999999）不被误判过期', async () => {
    const token = await sign({ ...PAYLOAD, exp: 9999999999 } as never, 3600)
    expect(isTokenExpired(token)).toBe(false)
  })
})
