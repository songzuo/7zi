/**
 * 多模态路由鉴权助手直测（T1119）
 *
 * 被测对象：src/app/api/multimodal/_auth.ts（此前全仓零测试 import）
 *
 * 覆盖目标：
 * - 401 / 403 的各种输入（缺头 / 非 Bearer 前缀 / 空 token / 验签失败 / 无 payload）
 * - fail-closed（request 缺失、headers.get 非函数 → 401，绝不抛 TypeError）
 * - 角色判定矩阵（payload.role / payload.roles / payload.type / 只读角色优先）
 * - 响应体结构固定且**不泄露内部原因**
 * - logger.warn 的调用参数
 *
 * 桩点边界（最小化）：
 * - @/lib/auth/jwt 的 verify（真实签名/issuer/audience 校验不需要在本层重复）
 * - @/lib/logger 的 logger（只桩 warn 记录调用参数）
 * next/server 的 NextRequest / NextResponse 全部用真实实现。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import type { TokenVerifyResult, JwtPayload } from '@/lib/auth/jwt'
import {
  MULTIMODAL_ALLOWED_ROLES,
  MULTIMODAL_READONLY_ROLES,
  requireMultimodalAuth,
} from '../_auth'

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

/** 401/403 响应体形状（NextResponse.json 的产物） */
interface ErrorBody {
  success: boolean
  error: { type: string; message: string }
}

/** 构造一个 NextRequest（真实实现） */
/**
 * 收窄为失败分支（ok: false）。MultimodalAuthResult 是可辨识联合，
 * 成功分支没有 status/response 字段，必须先判别再取值。
 */
function expectAuthFailure(
  result: Awaited<ReturnType<typeof requireMultimodalAuth>>
): asserts result is { ok: false; status: 401 | 403; response: NextResponse } {
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error('期望鉴权失败，但结果为成功')
}

function makeRequest(authHeader?: string): NextRequest {
  const headers = new Headers()
  if (authHeader !== undefined) headers.set('authorization', authHeader)
  return new NextRequest('http://localhost:3000/api/multimodal/image', { headers })
}

/** 构造 JWT payload；overrides 用 unknown 中转以便造出「非数组 roles」等畸形输入 */
function makePayload(overrides: Record<string, unknown> = {}): JwtPayload {
  const base: Record<string, unknown> = {
    sub: 'user-123',
    email: 'demo@7zi.com',
    role: 'member',
    type: 'user',
  }
  return { ...base, ...overrides } as unknown as JwtPayload
}

/** 读取错误响应体 */
async function readErrorBody(response: Response): Promise<ErrorBody> {
  return (await response.json()) as ErrorBody
}

/** 让 verify 返回指定结果 */
function setVerifyResult(result: TokenVerifyResult): void {
  mockedVerify.mockResolvedValue(result)
}

describe('T1119 多模态路由鉴权助手', () => {
  beforeEach(() => {
    mockedVerify.mockReset()
    mockLogger.warn.mockReset()
    mockLogger.info.mockReset()
    mockLogger.debug.mockReset()
    mockLogger.error.mockReset()
    mockLogger.fatal.mockReset()
  })

  // ---------------------------------------------------------------------
  // 一、常量导出面
  // ---------------------------------------------------------------------
  describe('导出常量', () => {
    it('MULTIMODAL_ALLOWED_ROLES 精确包含 admin/manager/member/user/agent/api 六项', () => {
      expect([...MULTIMODAL_ALLOWED_ROLES]).toEqual([
        'admin',
        'manager',
        'member',
        'user',
        'agent',
        'api',
      ])
    })

    it('MULTIMODAL_READONLY_ROLES 精确包含 guest/viewer 两项', () => {
      expect([...MULTIMODAL_READONLY_ROLES]).toEqual(['guest', 'viewer'])
    })

    it('允许角色集合与只读角色集合无交集（否则只读角色会被互相覆盖）', () => {
      const allowed: readonly string[] = MULTIMODAL_ALLOWED_ROLES
      const readonly: readonly string[] = MULTIMODAL_READONLY_ROLES
      expect(allowed.filter(r => readonly.includes(r))).toEqual([])
    })
  })

  // ---------------------------------------------------------------------
  // 二、fail-closed：request 层面的异常输入
  // ---------------------------------------------------------------------
  describe('fail-closed：request 异常输入', () => {
    it('request 为 undefined → 401，且不抛 TypeError', async () => {
      const result = await requireMultimodalAuth(
        undefined as unknown as NextRequest,
        '/api/multimodal/image'
      )
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('request 为 null → 401（!request 短路）', async () => {
      const result = await requireMultimodalAuth(null as unknown as NextRequest, '/api/multimodal/audio')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('request 为空对象 {}（无 headers）→ 401，fail-closed', async () => {
      const result = await requireMultimodalAuth({} as unknown as NextRequest, '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(401)
    })

    it('request.headers.get 不是函数 → 401，不调用 headers.get 之外的任何东西', async () => {
      const fake = { headers: { get: 'not-a-function' } } as unknown as NextRequest
      const result = await requireMultimodalAuth(fake, '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('request.headers 为 null → 401（可选链兜住）', async () => {
      const fake = { headers: null } as unknown as NextRequest
      const result = await requireMultimodalAuth(fake, '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
    })

    it('fail-closed 分支记录 logger.warn 且带 endpoint 上下文', async () => {
      await requireMultimodalAuth(undefined as unknown as NextRequest, '/api/multimodal/audio')
      expect(mockLogger.warn).toHaveBeenCalledTimes(1)
      const [message, meta] = mockLogger.warn.mock.calls[0]
      expect(message).toBe('Unauthorized multimodal access attempt: missing request')
      expect(meta).toMatchObject({ category: 'multimodal', endpoint: '/api/multimodal/audio' })
    })
  })

  // ---------------------------------------------------------------------
  // 三、401：凭证缺失 / 格式错误
  // ---------------------------------------------------------------------
  describe('401：凭证缺失或格式错误', () => {
    it('完全不带 Authorization 头 → 401，且不调用 verify', async () => {
      const result = await requireMultimodalAuth(makeRequest(), '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('Authorization 为空字符串 → 401（视为缺失，不调用 verify）', async () => {
      const result = await requireMultimodalAuth(makeRequest(''), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('Basic 前缀 → 401，verify 不被调用', async () => {
      const result = await requireMultimodalAuth(makeRequest('Basic dXNlcjpwYXNz'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('小写 bearer 前缀 → 401（startsWith 大小写敏感）', async () => {
      const result = await requireMultimodalAuth(makeRequest('bearer token'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('"Bearer" 无空格无 token → 401（不以 "Bearer " 开头）', async () => {
      const result = await requireMultimodalAuth(makeRequest('Bearer'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('"Bearer " 后为空串 → 401，verify 不被调用', async () => {
      const result = await requireMultimodalAuth(makeRequest('Bearer '), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('"Bearer " 后只有空白字符 → trim 后为空 → 401', async () => {
      const result = await requireMultimodalAuth(makeRequest('Bearer    '), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('"BearerXtoken"（无空格，非 "Bearer " 前缀）→ 401', async () => {
      // 注意：'Bearer\ntok' 这类含控制字符的头值会被标准 Headers 直接拒绝
      // （Headers.set 抛 TypeError），构造不出合法 NextRequest，故用无空格变体覆盖同分支。
      const result = await requireMultimodalAuth(makeRequest('BearerXtoken'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('凭证缺失分支记录 logger.warn，文案为 missing credentials', async () => {
      await requireMultimodalAuth(makeRequest(), '/api/multimodal/audio')
      expect(mockLogger.warn).toHaveBeenCalledTimes(1)
      const [message, meta] = mockLogger.warn.mock.calls[0]
      expect(message).toBe('Unauthorized multimodal access attempt: missing credentials')
      expect(meta).toMatchObject({ category: 'multimodal', endpoint: '/api/multimodal/audio' })
    })
  })

  // ---------------------------------------------------------------------
  // 四、401：验签失败
  // ---------------------------------------------------------------------
  describe('401：verify 验签失败', () => {
    it('verify 返回 {valid:false}（无 error）→ 401', async () => {
      setVerifyResult({ valid: false })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(401)
    })

    it('verify 返回 {valid:false, error:"Token expired"} → 401，且错误原因只进日志', async () => {
      setVerifyResult({ valid: false, error: 'Token expired' })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      const body = await readErrorBody(result.ok ? new NextResponse() : result.response)
      expect(body.error.message).toBe('Authentication required')
      expect(JSON.stringify(body)).not.toContain('Token expired')
    })

    it('verify 返回 {valid:false, error:"Invalid signature"} → 401，响应体不含签名错误原文', async () => {
      setVerifyResult({ valid: false, error: 'Invalid signature' })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(401)
      const body = await readErrorBody(result.ok ? new NextResponse() : result.response)
      expect(JSON.stringify(body)).not.toContain('Invalid signature')
    })

    it('verify 返回 {valid:true} 但没有 payload → 401（fail-closed）', async () => {
      setVerifyResult({ valid: true })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(401)
    })

    it('verify 返回 {valid:false, error 含 secret 片段} → 401，响应体不含该 secret', async () => {
      setVerifyResult({ valid: false, error: 'bad signature for secret SUPERSECRET' })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      const body = await readErrorBody(result.ok ? new NextResponse() : result.response)
      expect(JSON.stringify(body)).not.toContain('SUPERSECRET')
    })

    it('验签失败分支把 reason 写进 logger.warn 的 meta', async () => {
      setVerifyResult({ valid: false, error: 'Token expired' })
      await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      const [message, meta] = mockLogger.warn.mock.calls[0]
      expect(message).toBe('Unauthorized multimodal access attempt: invalid token')
      expect(meta).toMatchObject({
        category: 'multimodal',
        endpoint: '/api/multimodal/image',
        reason: 'Token expired',
      })
    })

    it('verify 抛异常时异常向外传播（当前实现没有 try/catch → 路由层会 500）', async () => {
      mockedVerify.mockRejectedValue(new Error('jose exploded'))
      await expect(
        requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      ).rejects.toThrow('jose exploded')
    })
  })

  // ---------------------------------------------------------------------
  // 五、角色判定矩阵
  // ---------------------------------------------------------------------
  describe('角色判定矩阵', () => {
    it('payload.role = admin → 通过，userId 取 payload.sub', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'admin', sub: 'admin-1' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.userId).toBe('admin-1')
      expect(result.role).toBe('admin')
    })

    it('payload.role = manager → 通过', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'manager' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
    })

    it('payload.role = member → 通过', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'member' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
    })

    it('payload.roles 数组含 admin（role 为空）→ 通过，role 回退到 payload.type', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: '', roles: ['admin'] }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.role).toBe('user')
    })

    it('payload.role 与 payload.roles 并存时取并集（roles 含 admin 即通过）', async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: 'guest', roles: ['admin'] }),
      })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      // 只读角色优先：guest 在并集里 → 403（见下方只读优先级用例）
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.role = guest → 403', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'guest' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.role = viewer → 403', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'viewer' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.role = guest 且 payload.type = user → 仍 403（只读角色优先于 type）', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'guest', type: 'user' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.roles = ["viewer"] 且 payload.type = admin → 仍 403（只读优先）', async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: '', roles: ['viewer'], type: 'user' }),
      })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.role = admin 且 payload.roles 含 viewer → 403（只读角色优先于允许角色）', async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: 'admin', roles: ['viewer'] }),
      })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.role 为空、type = user → 通过（走 payload.type 分支）', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: '', type: 'user' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.role).toBe('user')
    })

    it('payload.role 为空、type = agent → 通过', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: '', type: 'agent' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
    })

    it('payload.role 为空、type = api → 通过', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: '', type: 'api' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
    })

    it('payload.role = guest 之外的未知角色（如 hacker）+ type = user → 403（T1126：token 带角色时不得用 type 兜底放行）', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'hacker', type: 'user' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      // 修复后语义（T1126）：token 携带了角色 → 只能按角色判定，
      // payload.type（主体类型 user/agent/api）不得再作为放行依据，
      // 否则 role:'hacker' 的 token 能绕过鉴权烧 provider 额度。
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.role 为空字符串、type 为空字符串、roles 为空数组 → 403（无任何可用身份）', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: '', type: '', roles: [] }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expectAuthFailure(result)
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.roles 不是数组（字符串 "admin"）→ 被忽略，role 为空且 type 非允许值 → 403', async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: '', roles: 'admin', type: '' }),
      })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      // 真实行为：roles 只接受数组，字符串被 Array.isArray 过滤掉
      expectAuthFailure(result)
      expect(result.status).toBe(403)
    })

    it('payload.roles 数组内含空串被 filter(Boolean) 过滤，不影响判定', async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: '', roles: ['', 'admin', ''], type: '' }),
      })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
    })

    it('成功路径返回的 role = primaryRole || payload.type（primaryRole 优先）', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'manager', type: 'user' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('unreachable')
      expect(result.role).toBe('manager')
    })

    it('成功路径不调用 logger.warn', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'admin' }) })
      await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(mockLogger.warn).not.toHaveBeenCalled()
    })
  })

  // ---------------------------------------------------------------------
  // 六、token 提取细节
  // ---------------------------------------------------------------------
  describe('token 提取', () => {
    it('verify 被调用一次，且参数是去掉 "Bearer " 前缀后的 token', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'admin' }) })
      await requireMultimodalAuth(makeRequest('Bearer abc.def.ghi'), '/api/multimodal/image')
      expect(mockedVerify).toHaveBeenCalledTimes(1)
      expect(mockedVerify).toHaveBeenCalledWith('abc.def.ghi')
    })

    it('token 前后空白被 trim（传给 verify 的是干净 token）', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'admin' }) })
      await requireMultimodalAuth(makeRequest('Bearer   abc.def  '), '/api/multimodal/image')
      expect(mockedVerify).toHaveBeenCalledWith('abc.def')
    })

    it('"Bearer" 后带多个空格 → 只去掉前缀与尾部空白，中间 token 保留', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'admin' }) })
      await requireMultimodalAuth(makeRequest('Bearer  tok 1'), '/api/multimodal/image')
      expect(mockedVerify).toHaveBeenCalledWith('tok 1')
    })
  })

  // ---------------------------------------------------------------------
  // 七、响应体结构与信息不泄露
  // ---------------------------------------------------------------------
  describe('响应体结构', () => {
    it('401 响应体为 {success:false, error:{type:"UNAUTHORIZED", message:"Authentication required"}}', async () => {
      const result = await requireMultimodalAuth(makeRequest(), '/api/multimodal/image')
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('unreachable')
      expect(result.response.status).toBe(401)
      const body = await readErrorBody(result.response)
      expect(body).toEqual({
        success: false,
        error: { type: 'UNAUTHORIZED', message: 'Authentication required' },
      })
    })

    it('403 响应体为 {success:false, error:{type:"FORBIDDEN", message:"Insufficient permissions for multimodal API"}}', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'guest' }) })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('unreachable')
      expect(result.response.status).toBe(403)
      const body = await readErrorBody(result.response)
      expect(body).toEqual({
        success: false,
        error: { type: 'FORBIDDEN', message: 'Insufficient permissions for multimodal API' },
      })
    })

    it('401/403 响应均为真实 NextResponse 实例（带 json content-type）', async () => {
      const unauthorized = await requireMultimodalAuth(makeRequest(), '/api/multimodal/image')
      const forbidden = await (async () => {
        setVerifyResult({ valid: true, payload: makePayload({ role: 'guest' }) })
        return requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      })()
      expect(unauthorized.ok).toBe(false)
      expect(forbidden.ok).toBe(false)
      if (unauthorized.ok || forbidden.ok) throw new Error('unreachable')
      expect(unauthorized.response).toBeInstanceOf(NextResponse)
      expect(forbidden.response).toBeInstanceOf(NextResponse)
      expect(unauthorized.response.headers.get('content-type')).toContain('application/json')
    })

    it('403 响应体不含内部角色名 / userId / 角色数组', async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: 'guest', sub: 'secret-user-id', roles: ['guest'] }),
      })
      const result = await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('unreachable')
      const raw = JSON.stringify(await readErrorBody(result.response))
      expect(raw).not.toContain('secret-user-id')
      expect(raw).not.toContain('guest')
    })

    it('401 响应体不含 stack / secret / token 原文', async () => {
      setVerifyResult({ valid: false, error: 'stack: Error at jwt.ts\nsecret=abc' })
      const result = await requireMultimodalAuth(makeRequest('Bearer my-secret-token'), '/api/multimodal/image')
      expect(result.ok).toBe(false)
      if (result.ok) throw new Error('unreachable')
      const raw = JSON.stringify(await readErrorBody(result.response))
      expect(raw).not.toContain('stack')
      expect(raw).not.toContain('secret')
      expect(raw).not.toContain('my-secret-token')
    })

    it('失败结果对象不含 userId 字段（成功语义与失败语义互斥）', async () => {
      const result = await requireMultimodalAuth(makeRequest(), '/api/multimodal/image')
      expect(result.ok).toBe(false)
      expect(Object.keys(result)).toContain('status')
      expect(Object.keys(result)).toContain('response')
      expect(Object.keys(result)).not.toContain('userId')
    })
  })

  // ---------------------------------------------------------------------
  // 八、403 分支的 logger 调用
  // ---------------------------------------------------------------------
  describe('403 分支日志', () => {
    it('角色不足时记录 logger.warn，文案为 insufficient role', async () => {
      setVerifyResult({ valid: true, payload: makePayload({ role: 'viewer', sub: 'u-9' }) })
      await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/audio')
      expect(mockLogger.warn).toHaveBeenCalledTimes(1)
      const [message, meta] = mockLogger.warn.mock.calls[0]
      expect(message).toBe('Forbidden multimodal access attempt: insufficient role')
      expect(meta).toMatchObject({
        category: 'multimodal',
        endpoint: '/api/multimodal/audio',
        userId: 'u-9',
        role: 'viewer',
      })
    })

    it('403 日志里的 role 字段是 payload.role（而非 roles 数组）', async () => {
      setVerifyResult({
        valid: true,
        payload: makePayload({ role: '', roles: ['guest'], sub: 'u-10' }),
      })
      await requireMultimodalAuth(makeRequest('Bearer tok'), '/api/multimodal/image')
      const [, meta] = mockLogger.warn.mock.calls[0]
      expect(meta).toMatchObject({ role: '' })
    })
  })
})
