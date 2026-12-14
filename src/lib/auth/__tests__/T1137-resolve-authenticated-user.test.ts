/**
 * T1137 定向补测 —— `src/lib/auth/resolve-authenticated-user.ts`
 *
 * 该 helper 被 `/api/user/settings` 与 `/api/user/avatar` 共用，但两个路由的既有测试
 * 都把它整个 mock 掉了 → 真实鉴权逻辑此前零覆盖。本文件补齐真实行为断言。
 *
 * 桩点边界：仅桩 `@/lib/auth/jwt` 的 `verify`（唯一的外部边界）。
 * 被测模块内部逻辑（头部/cookie 提取、状态码分支、IDOR 比较）全部真跑。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'
import { resolveAuthenticatedUserId, checkRequestedUserId } from '../resolve-authenticated-user'
import { verify } from '@/lib/auth/jwt'
import type { JwtPayload, TokenVerifyResult } from '@/lib/auth/jwt'

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

const mockVerify = vi.mocked(verify)

/** 构造一个最小可用的 NextRequest 替身（只需要 headers.get 与 cookies.get） */
function makeRequest(opts: { authorization?: string | null; cookie?: string | null } = {}): NextRequest {
  const headers = new Headers()
  if (opts.authorization !== undefined && opts.authorization !== null) {
    headers.set('authorization', opts.authorization)
  }
  const cookies = {
    get: (name: string) =>
      name === 'auth_token' && opts.cookie !== undefined && opts.cookie !== null
        ? { name: 'auth_token', value: opts.cookie }
        : undefined,
  }
  return { headers, cookies } as unknown as NextRequest
}

/** 构造合法 payload（通过 unknown 收窄，不使用 any） */
function payloadOf(sub: string | undefined, type: 'user' | 'agent' | 'api'): JwtPayload {
  return {
    sub: sub as string,
    email: 'u@example.com',
    role: 'user',
    type,
  } as unknown as JwtPayload
}

function verifyResult(result: TokenVerifyResult): void {
  mockVerify.mockResolvedValue(result)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('T1137 resolveAuthenticatedUserId —— 凭证提取与状态码分支', () => {
  it('无 Authorization 头且无 auth_token cookie → 401 Authorization required，且不调用 verify', async () => {
    const r = await resolveAuthenticatedUserId(makeRequest())
    expect(r).toEqual({ ok: false, status: 401, error: 'Authorization required' })
    // 边界：没有凭证时不应触碰 JWT 校验
    expect(mockVerify).not.toHaveBeenCalled()
  })

  it('Authorization 头不是 Bearer 前缀（Basic xxx）且无 cookie → 回落 cookie 分支 → 401 Authorization required', async () => {
    // 怪癖：实现用 startsWith('Bearer ') 判定，非 Bearer 头被静默忽略并回落 cookie
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Basic dXNlcjpwYXNz' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Authorization required' })
    expect(mockVerify).not.toHaveBeenCalled()
  })

  it('Authorization 头为小写 bearer → 同样不命中 Bearer 前缀 → 回落 cookie → 401', async () => {
    // 怪癖：前缀匹配大小写敏感（与 T912 requireBearerAuth 的同类怪癖一致）
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'bearer tok' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Authorization required' })
    expect(mockVerify).not.toHaveBeenCalled()
  })

  it('非 Bearer 头但存在 cookie → 走 cookie 分支，verify 收到 cookie 里的 token', async () => {
    verifyResult({ valid: true, payload: payloadOf('u-cookie', 'user') })
    const r = await resolveAuthenticatedUserId(
      makeRequest({ authorization: 'Basic xxx', cookie: 'cookie-token' })
    )
    expect(r).toEqual({ ok: true, userId: 'u-cookie' })
    expect(mockVerify).toHaveBeenCalledTimes(1)
    expect(mockVerify).toHaveBeenCalledWith('cookie-token')
  })

  it('Bearer 头存在但 token 为空串且无 cookie → 401 Authorization required（空串被当作 falsy）', async () => {
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer ' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Authorization required' })
    expect(mockVerify).not.toHaveBeenCalled()
  })

  it('Bearer 头存在但 token 为空串、同时有 cookie → 回落 cookie 分支', async () => {
    // 怪癖：'Bearer ' 截出空串后 falsy，会回落到 cookie，而不是直接判 401
    verifyResult({ valid: true, payload: payloadOf('u-fallback', 'user') })
    const r = await resolveAuthenticatedUserId(
      makeRequest({ authorization: 'Bearer ', cookie: 'ck' })
    )
    expect(r).toEqual({ ok: true, userId: 'u-fallback' })
    expect(mockVerify).toHaveBeenCalledWith('ck')
  })

  it('token 校验失败（valid:false）→ 401 Invalid token', async () => {
    verifyResult({ valid: false, error: 'Token expired' })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer bad' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Invalid token' })
    // 边界：外层错误文案不透传 verify 的 error 字段
    expect(mockVerify).toHaveBeenCalledWith('bad')
  })

  it('valid:true 但 payload 为 undefined → 401 Invalid token', async () => {
    verifyResult({ valid: true })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: false, status: 401, error: 'Invalid token' })
  })

  it('payload.type === agent → 403 Token is not associated with a user', async () => {
    verifyResult({ valid: true, payload: payloadOf('agent-1', 'agent') })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: false, status: 403, error: 'Token is not associated with a user' })
  })

  it('payload.type 为 api（非 agent）且有 sub → 视为正常用户直接放行', async () => {
    // 怪癖：实现只排除 type==='agent'，api 类型 token 也会被当作用户主体
    verifyResult({ valid: true, payload: payloadOf('api-1', 'api') })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: true, userId: 'api-1' })
  })

  it('payload.type 为 user 但 sub 为空串 → 403 Token is not associated with a user', async () => {
    verifyResult({ valid: true, payload: payloadOf('', 'user') })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: false, status: 403, error: 'Token is not associated with a user' })
  })

  it('payload.type 为 user 但 sub 为 undefined → 403 Token is not associated with a user', async () => {
    verifyResult({ valid: true, payload: payloadOf(undefined, 'user') })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: false, status: 403, error: 'Token is not associated with a user' })
  })

  it('正常用户 → ok:true，userId 原样透传 payload.sub', async () => {
    verifyResult({ valid: true, payload: payloadOf('user-42', 'user') })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: true, userId: 'user-42' })
  })

  it('userId 不做 trim / 大小写归一化：sub 带空格与大小写混合时原样返回', async () => {
    // 怪癖：sub 原样透传，不 trim、不转小写
    verifyResult({ valid: true, payload: payloadOf('  MiXeD-Case  ', 'user') })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer x' }))
    expect(r).toEqual({ ok: true, userId: '  MiXeD-Case  ' })
  })

  it('Authorization 头优先于 cookie：头里 token 无效时不会回落到 cookie', async () => {
    // 怪癖：头里的 token 非空即采用，校验失败直接 401，不尝试 cookie
    verifyResult({ valid: false })
    const r = await resolveAuthenticatedUserId(
      makeRequest({ authorization: 'Bearer bad', cookie: 'good-cookie' })
    )
    expect(r).toEqual({ ok: false, status: 401, error: 'Invalid token' })
    expect(mockVerify).toHaveBeenCalledWith('bad')
    expect(mockVerify).not.toHaveBeenCalledWith('good-cookie')
  })

  it('Bearer 后的 token 含前后空格 → Headers API 会去除尾部空格，substring(7) 得到 " tok"（仅保留前导空格）', async () => {
    // 怪癖：Headers.set() 会去除 header 值的尾部空白（undici 行为），导致 trailing space 丢失
    // substring(7) 仍不做 trim，但传入 verify 的 token 已被 Headers 标准化为 "Bearer  tok"
    verifyResult({ valid: true, payload: payloadOf('u-1', 'user') })
    const r = await resolveAuthenticatedUserId(makeRequest({ authorization: 'Bearer  tok  ' }))
    expect(r).toEqual({ ok: true, userId: 'u-1' })
    expect(mockVerify).toHaveBeenCalledWith(' tok')
  })
})

describe('T1137 checkRequestedUserId —— IDOR 防护', () => {
  it('requested 为 undefined → 放行，返回 null', () => {
    expect(checkRequestedUserId(undefined, 'u-1')).toBeNull()
  })

  it('requested 为 null → 放行，返回 null', () => {
    expect(checkRequestedUserId(null, 'u-1')).toBeNull()
  })

  it('requested 与 userId 相同 → 放行，返回 null', () => {
    expect(checkRequestedUserId('u-1', 'u-1')).toBeNull()
  })

  it('requested 与 userId 不同 → 403 且文案固定为 avatar 场景', () => {
    expect(checkRequestedUserId('u-2', 'u-1')).toEqual({
      ok: false,
      status: 403,
      error: "Forbidden: cannot modify another user's avatar",
    })
  })

  it('requested 为数字 → 走 !== 分支返回 403（非字符串一律拒绝）', () => {
    // 怪癖：仅 undefined/null 被当作「未提供」，数字/布尔/对象一律视为冲突
    expect(checkRequestedUserId(42, 'u-1')).toEqual({
      ok: false,
      status: 403,
      error: "Forbidden: cannot modify another user's avatar",
    })
  })

  it('requested 为布尔值 → 403', () => {
    expect(checkRequestedUserId(true, 'u-1')).toEqual({
      ok: false,
      status: 403,
      error: "Forbidden: cannot modify another user's avatar",
    })
  })

  it('requested 为对象 → 403（对象与字符串恒 !==）', () => {
    expect(checkRequestedUserId({ id: 'u-1' }, 'u-1')).toEqual({
      ok: false,
      status: 403,
      error: "Forbidden: cannot modify another user's avatar",
    })
  })

  it('requested 为数组 → 403', () => {
    expect(checkRequestedUserId(['u-1'], 'u-1')).toEqual({
      ok: false,
      status: 403,
      error: "Forbidden: cannot modify another user's avatar",
    })
  })

  it('requested 与 userId 均为空串 → 判定为「相同」放行', () => {
    // 怪癖：空串 userId + 空串 requested 通过比较（严格相等即放行）
    expect(checkRequestedUserId('', '')).toBeNull()
  })

  it('requested 为空串而 userId 非空 → 403', () => {
    expect(checkRequestedUserId('', 'u-1')).toEqual({
      ok: false,
      status: 403,
      error: "Forbidden: cannot modify another user's avatar",
    })
  })

  it('大小写不同的 userId 视为不同主体 → 403', () => {
    expect(checkRequestedUserId('U-1', 'u-1')).toEqual({
      ok: false,
      status: 403,
      error: "Forbidden: cannot modify another user's avatar",
    })
  })
})
