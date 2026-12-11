// @vitest-environment node
/**
 * T617 回归补测：真实 JWT 验签下的鉴权绕过防护
 *
 * 探查结论（重要）：根 setup（tests/setup.ts → src/test/vi-mocks.ts）
 * 把 jose 整体 mock 成回环假实现 —— 其 jwtVerify 不查 exp/nbf，
 * 且签名比对依赖进程内 token→secret 表：篡改过的 token 查不到
 * signingSecret 就直接放行；数字 exp 还被当相对时长叠加。
 * 也就是说在默认测试环境里「过期 / 篡改」根本验不出来，
 * 既有 user-rate-limit 测试把 jwtVerify 再 mock 一层也只能测字段映射。
 *
 * 本文件用 vi.doUnmock('jose') + 动态 import 加载**真实 jose**，
 * 并对验签模块做隔离动态 import，断言：
 * - getUserIdFromToken 对过期、错密钥、错 issuer、篡改 payload 一律 null
 * - 合法 token（userId / sub）正常提取（含 nested user.role）
 * - getUserIdentifier 伪造 JWT 不产生身份；伪造 Bearer + 独立合法
 *   X-API-Key 时只能拿到 API Key 身份（不被伪造 JWT 顶替）
 * - checkAdminAuth 对过期/错签/大小写伪装 admin 一律 401/403
 *
 * 前提：jsdom 环境真实 jose 是否可用以探针测试先行确认；
 * 若真实 jose 在本环境不可用，探针与本文件核心用例都会失败并在汇报中明示。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

// 关键：先取消全局 jose mock，再动态 import 真实实现
vi.doUnmock('jose')

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

const SECRET = new TextEncoder().encode(process.env.JWT_SECRET || 'test-jwt-secret-key')
const PAST_EXP = Math.floor(Date.now() / 1000) - 3600

async function forgeToken(
  payload: Record<string, unknown>,
  opts: {
    secret?: Uint8Array
    issuer?: string
    audience?: string
    expiresIn?: string | number | Date
    alg?: string
  } = {}
): Promise<string> {
  const { SignJWT } = await import('jose')
  const builder = new SignJWT(payload)
    .setProtectedHeader({ alg: opts.alg ?? 'HS256' })
    .setIssuedAt()
    .setIssuer(opts.issuer ?? '7zi-api')
    .setAudience(opts.audience ?? '7zi-users')
  if (opts.expiresIn !== undefined) {
    builder.setExpirationTime(opts.expiresIn as never)
  }
  return builder.sign(opts.secret ?? SECRET)
}

function reqWithHeaders(headers: Record<string, string>): NextRequest {
  return new NextRequest('http://localhost:3000/api/test', { headers })
}

describe('T617 探针：真实 jose 可用性（jsdom 回环 mock 之外）', () => {
  it('真实 jose 能签出三段 token 且 decodeJwt 可读 exp', async () => {
    const { decodeJwt } = await import('jose')
    const token = await forgeToken({ userId: 'probe' }, { expiresIn: PAST_EXP })
    expect(token.split('.')).toHaveLength(3)
    const decoded = decodeJwt(token)
    expect(decoded.exp).toBe(PAST_EXP)
  })

  it('真实 jwtVerify 对过期 token 抛 JWTExpired', async () => {
    const { jwtVerify } = await import('jose')
    const token = await forgeToken({ userId: 'probe' }, { expiresIn: PAST_EXP })
    await expect(
      jwtVerify(token, SECRET, { issuer: '7zi-api', audience: '7zi-users' })
    ).rejects.toThrow(/exp|expired/i)
  })

  it('真实 jwtVerify 对篡改 payload 抛签名错误', async () => {
    const { jwtVerify } = await import('jose')
    const genuine = await forgeToken({ userId: 'victim' }, { expiresIn: '1h' })
    const [header, , signature] = genuine.split('.')
    const forgedPayload = Buffer.from(
      JSON.stringify({
        userId: 'admin-attacker',
        role: 'admin',
        iss: '7zi-api',
        aud: '7zi-users',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url')
    await expect(
      jwtVerify(`${header}.${forgedPayload}.${signature}`, SECRET, {
        issuer: '7zi-api',
        audience: '7zi-users',
      })
    ).rejects.toThrow()
  })
})

describe('T617 真实验签：getUserIdFromToken 绕过防护', () => {
  let mod: typeof import('../user-rate-limit')

  beforeEach(async () => {
    mod = await import('../user-rate-limit')
    mod.clearAllUserRateLimits()
  })

  afterEach(async () => {
    mod.clearAllUserRateLimits()
  })

  it('合法 token（userId+role）→ 提取成功', async () => {
    const token = await forgeToken({ userId: 'real-user-1', role: 'admin' }, { expiresIn: '1h' })
    await expect(mod.getUserIdFromToken(token)).resolves.toEqual({
      userId: 'real-user-1',
      role: 'admin',
    })
  })

  it('合法 token（sub + nested user.role）→ 提取成功', async () => {
    const token = await forgeToken(
      { sub: 'real-user-2', user: { role: 'moderator' } },
      { expiresIn: '1h' }
    )
    await expect(mod.getUserIdFromToken(token)).resolves.toEqual({
      userId: 'real-user-2',
      role: 'moderator',
    })
  })

  it('过期 token → null', async () => {
    const token = await forgeToken({ userId: 'expired-user' }, { expiresIn: PAST_EXP })
    await expect(mod.getUserIdFromToken(token)).resolves.toBeNull()
  })

  it('错密钥签名 → null', async () => {
    const token = await forgeToken(
      { userId: 'attacker' },
      { secret: new TextEncoder().encode('attacker-controlled-secret'), expiresIn: '1h' }
    )
    await expect(mod.getUserIdFromToken(token)).resolves.toBeNull()
  })

  it('错 issuer → null', async () => {
    const token = await forgeToken(
      { userId: 'evil-issuer-user' },
      { issuer: 'evil-issuer', expiresIn: '1h' }
    )
    await expect(mod.getUserIdFromToken(token)).resolves.toBeNull()
  })

  it('错 audience → null', async () => {
    const token = await forgeToken(
      { userId: 'wrong-aud-user' },
      { audience: 'someone-else', expiresIn: '1h' }
    )
    await expect(mod.getUserIdFromToken(token)).resolves.toBeNull()
  })

  it('篡改 payload（改 userId/role 后不重签）→ null', async () => {
    const genuine = await forgeToken({ userId: 'victim' }, { expiresIn: '1h' })
    const [header, , signature] = genuine.split('.')
    const forgedPayload = Buffer.from(
      JSON.stringify({
        userId: 'admin-attacker',
        role: 'admin',
        iss: '7zi-api',
        aud: '7zi-users',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url')
    await expect(
      mod.getUserIdFromToken(`${header}.${forgedPayload}.${signature}`)
    ).resolves.toBeNull()
  })

  it('垃圾字符串 / 空串 → null 且不抛异常', async () => {
    await expect(mod.getUserIdFromToken('not-a-jwt')).resolves.toBeNull()
    await expect(mod.getUserIdFromToken('')).resolves.toBeNull()
    await expect(mod.getUserIdFromToken('a.b.c')).resolves.toBeNull()
  })
})

describe('T617 真实验签：getUserIdentifier 组合头绕过防护', () => {
  let mod: typeof import('../user-rate-limit')

  beforeEach(async () => {
    mod = await import('../user-rate-limit')
    mod.clearAllUserRateLimits()
  })

  it('伪造 JWT（错签）单独出现 → 无身份', async () => {
    const forged = await forgeToken(
      { userId: 'attacker', role: 'admin' },
      { secret: new TextEncoder().encode('wrong-secret'), expiresIn: '1h' }
    )
    const result = await mod.getUserIdentifier(
      reqWithHeaders({ authorization: `Bearer ${forged}` })
    )
    expect(result).toEqual({ userId: null, source: 'none' })
  })

  it('伪造 JWT + 独立 X-API-Key → 只能拿到 API Key 身份且无 role', async () => {
    const forged = await forgeToken(
      { userId: 'attacker', role: 'admin' },
      { secret: new TextEncoder().encode('wrong-secret'), expiresIn: '1h' }
    )
    const result = await mod.getUserIdentifier(
      reqWithHeaders({
        authorization: `Bearer ${forged}`,
        'x-api-key': 'sk_agent_legit-agent-9',
      })
    )
    expect(result.userId).toBe('legit-agent-9')
    expect(result.userId).not.toBe('attacker')
    expect(result.role).toBeUndefined()
    expect(result.source).toBe('apikey')
  })

  it('过期 JWT + X-API-Key → 回退 API Key 身份', async () => {
    const expired = await forgeToken({ userId: 'stale-user' }, { expiresIn: PAST_EXP })
    const result = await mod.getUserIdentifier(
      reqWithHeaders({
        authorization: `Bearer ${expired}`,
        'x-api-key': 'sk_agent_agent-42',
      })
    )
    expect(result).toEqual({ userId: 'agent-42', source: 'apikey' })
  })
})

describe('T617 真实验签：checkAdminAuth 管理员绕过防护', () => {
  let checkAdminAuth: (typeof import('@/lib/api/admin-auth'))['checkAdminAuth']

  beforeEach(async () => {
    ;({ checkAdminAuth } = await import('@/lib/api/admin-auth'))
  })

  it('真实合法 admin token（roles 含 admin）→ 通过', async () => {
    const token = await forgeToken(
      { sub: 'root-1', role: 'user', roles: ['admin'] },
      { expiresIn: '1h' }
    )
    const result = await checkAdminAuth(reqWithHeaders({ authorization: `Bearer ${token}` }))
    expect(result.success).toBe(true)
    expect(result.userId).toBe('root-1')
  })

  it('过期 admin token → 401', async () => {
    const token = await forgeToken({ sub: 'root-2', role: 'admin' }, { expiresIn: PAST_EXP })
    const result = await checkAdminAuth(reqWithHeaders({ authorization: `Bearer ${token}` }))
    expect(result.success).toBe(false)
    expect(result.status).toBe(401)
  })

  it('错密钥伪造 admin token → 401', async () => {
    const token = await forgeToken(
      { sub: 'attacker', role: 'admin' },
      { secret: new TextEncoder().encode('attacker-secret'), expiresIn: '1h' }
    )
    const result = await checkAdminAuth(reqWithHeaders({ authorization: `Bearer ${token}` }))
    expect(result.success).toBe(false)
    expect(result.status).toBe(401)
  })

  it('篡改 payload 伪造 admin（不重签）→ 401', async () => {
    const genuine = await forgeToken({ sub: 'plain-user', role: 'user' }, { expiresIn: '1h' })
    const [header, , signature] = genuine.split('.')
    const forgedPayload = Buffer.from(
      JSON.stringify({
        sub: 'plain-user',
        role: 'admin',
        iss: '7zi-api',
        aud: '7zi-users',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      })
    ).toString('base64url')
    const result = await checkAdminAuth(
      reqWithHeaders({ authorization: `Bearer ${header}.${forgedPayload}.${signature}` })
    )
    expect(result.success).toBe(false)
    expect(result.status).toBe(401)
  })

  it('已认证但角色大小写伪装（Admin ≠ admin）→ 403', async () => {
    const token = await forgeToken({ sub: 'sneaky', role: 'Admin' }, { expiresIn: '1h' })
    const result = await checkAdminAuth(reqWithHeaders({ authorization: `Bearer ${token}` }))
    expect(result.success).toBe(false)
    expect(result.status).toBe(403)
  })

  it('已认证普通用户 → 403', async () => {
    const token = await forgeToken({ sub: 'plain-user', role: 'user' }, { expiresIn: '1h' })
    const result = await checkAdminAuth(reqWithHeaders({ authorization: `Bearer ${token}` }))
    expect(result.success).toBe(false)
    expect(result.status).toBe(403)
  })
})
