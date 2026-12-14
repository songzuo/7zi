/**
 * 多模态鉴权「角色判定被 payload.type 架空」修复回归（T1126）
 *
 * 被测对象：src/app/api/multimodal/_auth.ts → requireMultimodalAuth 的角色判定段
 *
 * 缺陷（修复前）：
 *   允许判定式为
 *     allRoles.some(allowed.includes) || allowed.includes(payload.type)
 *   把 JWT **主体类型**（user/agent/api）与**角色**混在同一套判定里，
 *   而 MULTIMODAL_ALLOWED_ROLES 恰好含 'user'。
 *   于是 verify 返回 {valid:true, payload:{role:'hacker', type:'user'}} → **被放行**，
 *   任何签发 type:'user' 的 JWT（哪怕 role 是不在 Role 枚举里的值）
 *   都能调用 /api/multimodal/image、/api/multimodal/audio 烧 provider 额度。
 *
 * 修复后语义（本次锁定）：
 *   1. token 携带了角色（role 非空 或 roles 非空数组）→ **只能按角色判定**，
 *      不得用 payload.type 兜底放行；
 *   2. token 完全没有角色信息 → 才允许用 payload.type 兜底（保持普通登录用户可用）；
 *   3. 只读角色（guest/viewer）→ 403，优先级最高（行为不变）。
 *
 * 桩点边界（最小化）：
 *   - @/lib/auth/jwt 的 verify（真实签名/issuer/audience 校验不在本层重复）
 *   - @/lib/logger 的 logger（只桩 warn）
 *   next/server 的 NextRequest / NextResponse 全部真实实现。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { TokenVerifyResult, JwtPayload } from '@/lib/auth/jwt'
import { requireMultimodalAuth } from '../_auth'

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

const { mockLogger } = vi.hoisted(() => ({
  mockLogger: {
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: mockLogger,
  default: mockLogger,
}))

const { verify } = await import('@/lib/auth/jwt')
const mockedVerify = vi.mocked(verify)

type AuthResult = Awaited<ReturnType<typeof requireMultimodalAuth>>

/** 收窄为失败分支（ok: false） */
function expectAuthFailure(
  result: AuthResult
): asserts result is { ok: false; status: 401 | 403; response: NextResponse } {
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error('期望鉴权失败，但结果为成功')
}

/** 收窄为成功分支（ok: true） */
function expectAuthSuccess(
  result: AuthResult
): asserts result is { ok: true; userId: string; role: string } {
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('期望鉴权成功，但结果为失败')
}

function makeRequest(authHeader?: string): NextRequest {
  const headers = new Headers()
  if (authHeader !== undefined) headers.set('authorization', authHeader)
  return new NextRequest('http://localhost:3000/api/multimodal/image', { headers })
}

/** 构造 JWT payload；overrides 用 unknown 中转以便造出畸形输入 */
function makePayload(overrides: Record<string, unknown> = {}): JwtPayload {
  const base: Record<string, unknown> = {
    sub: 'user-123',
    email: 'demo@7zi.com',
    role: 'member',
    type: 'user',
  }
  return { ...base, ...overrides } as unknown as JwtPayload
}

function setVerifyResult(result: TokenVerifyResult): void {
  mockedVerify.mockResolvedValue(result)
}

/** 断言：给定 payload 必须被 403 拒绝 */
async function expectForbidden(payload: Record<string, unknown>): Promise<void> {
  setVerifyResult({ valid: true, payload: makePayload(payload) })
  const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
  expectAuthFailure(result)
  expect(result.status).toBe(403)
}

/** 断言：给定 payload 必须被放行 */
async function expectAllowed(payload: Record<string, unknown>): Promise<AuthResult> {
  setVerifyResult({ valid: true, payload: makePayload(payload) })
  const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
  expectAuthSuccess(result)
  return result
}

describe('T1126 多模态鉴权：角色判定不得被 payload.type 架空', () => {
  beforeEach(() => {
    mockedVerify.mockReset()
    mockLogger.warn.mockReset()
    mockLogger.info.mockReset()
    mockLogger.debug.mockReset()
    mockLogger.error.mockReset()
    mockLogger.fatal.mockReset()
  })

  // ---------------------------------------------------------------------
  // 一、核心缺陷：带角色的 token 一律按角色判定
  // ---------------------------------------------------------------------
  describe('核心缺陷：role/roles 存在时禁止用 payload.type 兜底', () => {
    it("role:'hacker' + type:'user' → 403（修复前会被放行）", async () => {
      await expectForbidden({ role: 'hacker', type: 'user' })
    })

    it("role:'hacker' + type:'agent' → 403", async () => {
      await expectForbidden({ role: 'hacker', type: 'agent' })
    })

    it("role:'hacker' + type:'api' → 403", async () => {
      await expectForbidden({ role: 'hacker', type: 'api' })
    })

    it("role:'hacker' + 无 type 字段 → 403", async () => {
      await expectForbidden({ role: 'hacker', type: undefined })
    })

    it("roles:['hacker'] + type:'user' → 403（roles 数组同样不得被 type 架空）", async () => {
      await expectForbidden({ role: '', roles: ['hacker'], type: 'user' })
    })

    it("roles:['hacker'] + type:'api' → 403", async () => {
      await expectForbidden({ role: '', roles: ['hacker'], type: 'api' })
    })

    it("role:'' + roles:['hacker','ghost'] + type:'user' → 403（多角色全部未知）", async () => {
      await expectForbidden({ role: '', roles: ['hacker', 'ghost'], type: 'user' })
    })

    it("role:'hacker' + roles:['viewer'] → 403（只读优先）", async () => {
      await expectForbidden({ role: 'hacker', roles: ['viewer'], type: 'user' })
    })

    it("role:'user' 显式写在 role 字段 + type:'user' → 放行（'user' 本身在允许角色列表）", async () => {
      const result = await expectAllowed({ role: 'user', type: 'user' })
      expect(result.role).toBe('user')
    })

    it("role:'agent' 显式写在 role 字段 + type:'user' → 放行（'agent' 在允许角色列表）", async () => {
      await expectAllowed({ role: 'agent', type: 'user' })
    })

    it("role:'api' 显式写在 role 字段 + type:'user' → 放行（'api' 在允许角色列表）", async () => {
      await expectAllowed({ role: 'api', type: 'user' })
    })

    it("role:'admin' + roles:['guest'] → 403（只读角色只在其为唯一角色时才不拒，此处并集含 guest）", async () => {
      // 与既有实现语义一致：只读角色只要出现在角色并集里就 403（优先级最高）
      await expectForbidden({ role: 'admin', roles: ['guest'], type: 'user' })
    })

    it("role:'admin' + roles:['manager'] + type:'hacker' → 放行（有合法角色即可，type 不参与）", async () => {
      await expectAllowed({ role: 'admin', roles: ['manager'], type: 'hacker' })
    })

    it("role:'manager' + type:'user' → 放行", async () => {
      await expectAllowed({ role: 'manager', type: 'user' })
    })

    it("role:'member' + type:'user' → 放行", async () => {
      await expectAllowed({ role: 'member', type: 'user' })
    })

    it("role:'admin' → 放行，userId 取 payload.sub", async () => {
      const result = await expectAllowed({ role: 'admin', sub: 'admin-1' })
      expect(result.userId).toBe('admin-1')
      expect(result.role).toBe('admin')
    })
  })

  // ---------------------------------------------------------------------
  // 二、无角色信息时才允许 payload.type 兜底
  // ---------------------------------------------------------------------
  describe('无角色信息：payload.type 兜底仍然放行（保持普通登录用户可用）', () => {
    it("role 为空 + 无 roles + type:'user' → 放行", async () => {
      const result = await expectAllowed({ role: '', roles: undefined, type: 'user' })
      expect(result.role).toBe('user')
    })

    it("role 为空 + roles 为空数组 + type:'user' → 放行", async () => {
      await expectAllowed({ role: '', roles: [], type: 'user' })
    })

    it("role 为空 + 无 roles + type:'agent' → 放行", async () => {
      await expectAllowed({ role: '', roles: undefined, type: 'agent' })
    })

    it("role 为空 + 无 roles + type:'api' → 放行", async () => {
      await expectAllowed({ role: '', roles: undefined, type: 'api' })
    })

    it("role 为空 + 无 roles + type 为空串 → 403（无任何可用身份）", async () => {
      await expectForbidden({ role: '', roles: undefined, type: '' })
    })

    it("role 为空 + 无 roles + type 缺失 → 403", async () => {
      await expectForbidden({ role: '', roles: undefined, type: undefined })
    })

    it("roles 为非数组（字符串 'admin'）+ type:'user' → 403（畸形 roles 不算角色信息，但 role 为空 → 走 type 兜底仍放行）", async () => {
      // 说明：roles 非数组时被忽略 → 等价于「没有角色信息」→ 允许用 type 兜底
      await expectAllowed({ role: '', roles: 'admin', type: 'user' })
    })

    it("role 为非字符串（数字 123）+ type:'user' → 按无角色信息处理 → 放行", async () => {
      await expectAllowed({ role: 123, roles: undefined, type: 'user' })
    })
  })

  // ---------------------------------------------------------------------
  // 三、只读角色优先级最高（行为保持不变）
  // ---------------------------------------------------------------------
  describe('只读角色优先级最高', () => {
    it("role:'guest' + type:'user' → 403", async () => {
      await expectForbidden({ role: 'guest', type: 'user' })
    })

    it("role:'viewer' + type:'user' → 403", async () => {
      await expectForbidden({ role: 'viewer', type: 'user' })
    })

    it("roles:['guest'] + type:'user' → 403", async () => {
      await expectForbidden({ role: '', roles: ['guest'], type: 'user' })
    })

    it("role:'admin' + roles:['viewer'] → 403（只读优先于允许角色）", async () => {
      await expectForbidden({ role: 'admin', roles: ['viewer'], type: 'user' })
    })
  })

  // ---------------------------------------------------------------------
  // 四、响应体结构与信息不泄露（403 结构不变）
  // ---------------------------------------------------------------------
  describe('403 响应体结构与信息不泄露', () => {
    it("role:'hacker' → 403 响应体结构与既有 403 完全一致", async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'hacker', type: 'user' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.response.status).toBe(403)
      const body = (await result.response.json()) as {
        success: boolean
        error: { type: string; message: string }
      }
      expect(body).toEqual({
        success: false,
        error: { type: 'FORBIDDEN', message: 'Insufficient permissions for multimodal API' },
      })
    })

    it("403 响应体不含角色名 / userId / 主体类型", async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: 'hacker', type: 'user', sub: 'secret-user-id' }),
      })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      const raw = JSON.stringify(await result.response.json())
      expect(raw).not.toContain('hacker')
      expect(raw).not.toContain('secret-user-id')
    })

    it('401 响应体结构不受本次修复影响（缺凭证）', async () => {
      const result = await requireMultimodalAuth(makeRequest(), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      const body = (await result.response.json()) as {
        success: boolean
        error: { type: string; message: string }
      }
      expect(body).toEqual({
        success: false,
        error: { type: 'UNAUTHORIZED', message: 'Authentication required' },
      })
    })
  })

  // ---------------------------------------------------------------------
  // 五、日志行为
  // ---------------------------------------------------------------------
  describe('日志行为', () => {
    it("403 分支记录 logger.warn 且带 userId / role 上下文", async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'hacker', sub: 'u-77' }) })
      await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/audio')
      expect(mockLogger.warn).toHaveBeenCalledTimes(1)
      const [message, meta] = mockLogger.warn.mock.calls[0]
      expect(message).toBe('Forbidden multimodal access attempt: insufficient role')
      expect(meta).toMatchObject({
        category: 'multimodal',
        endpoint: '/api/multimodal/audio',
        userId: 'u-77',
        role: 'hacker',
      })
    })

    it('放行路径不记录 logger.warn', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'admin' }) })
      await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(mockLogger.warn).not.toHaveBeenCalled()
    })
  })
})
