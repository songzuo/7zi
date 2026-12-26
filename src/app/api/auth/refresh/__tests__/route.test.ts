/**
 * R317-A — POST /api/auth/refresh 契约测试
 *
 * 实现要点（以 src/app/api/auth/refresh/route.ts 为准）：
 * - 顺序：解析 JSON body → refreshToken 必填 → 长度 < 10 → verifyJwtToken → refreshToken 服务。
 * - 缺 refreshToken → 400（VALIDATION）；长度不足 → 400（VALIDATION，'Invalid refresh token format'）。
 * - verifyJwtToken 返回 null → 401（UNAUTHORIZED）。
 * - 服务返回 success=false → 401 + clearAuthCookies（不 setAuthCookies）。
 * - 成功 → createSuccessResponse({ token, refreshToken, expiresAt: ISO 字符串 }) + setAuthCookies。
 * - 服务抛错 → 500（INTERNAL_ERROR），响应体不得回显 token 值。
 *
 * mock 边界：@/lib/auth/service（verifyJwtToken / refreshToken）、@/lib/api/utils（cookie 写入）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  verifyJwtToken: vi.fn(),
  refreshToken: vi.fn(),
  setAuthCookies: vi.fn(),
  clearAuthCookies: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    api: vi.fn(),
  },
  default: { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/auth/service', () => ({
  verifyJwtToken: (...a: unknown[]) => h.verifyJwtToken(...a),
  refreshToken: (...a: unknown[]) => h.refreshToken(...a),
}))

vi.mock('@/lib/api/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/utils')>()
  return {
    ...actual,
    setAuthCookies: (...a: unknown[]) => h.setAuthCookies(...a),
    clearAuthCookies: (...a: unknown[]) => h.clearAuthCookies(...a),
  }
})

import { POST } from '../route'

const VALID_REFRESH = 'refresh-token-abcdefghij'

function refreshReq(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  h.verifyJwtToken.mockResolvedValue({ userId: 'user-1' })
  h.refreshToken.mockResolvedValue({
    success: true,
    token: 'new-access-token',
    refreshToken: 'new-refresh-token',
    expiresAt: new Date('2030-01-01T00:00:00Z'),
  })
})

describe('POST /api/auth/refresh —— 成功路径', () => {
  it('轮换成功 → 200，回显新 token 对与 ISO 过期时间，并写 cookie', async () => {
    const res = await POST(refreshReq({ refreshToken: VALID_REFRESH }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.token).toBe('new-access-token')
    expect(body.data.refreshToken).toBe('new-refresh-token')
    expect(body.data.expiresAt).toBe('2030-01-01T00:00:00.000Z')
    expect(h.refreshToken).toHaveBeenCalledWith({ refreshToken: VALID_REFRESH })
    expect(h.setAuthCookies).toHaveBeenCalledWith(
      expect.anything(),
      'new-access-token',
      'new-refresh-token',
      false
    )
    expect(h.clearAuthCookies).not.toHaveBeenCalled()
  })

  it('expiresAt 缺省 → data.expiresAt 为 undefined（不抛错）', async () => {
    h.refreshToken.mockResolvedValue({
      success: true,
      token: 't',
      refreshToken: 'r',
    })
    const res = await POST(refreshReq({ refreshToken: VALID_REFRESH }))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.expiresAt).toBeUndefined()
  })
})

describe('POST /api/auth/refresh —— 参数非法', () => {
  it('缺 refreshToken 字段 → 400 且不进入服务层', async () => {
    const res = await POST(refreshReq({}))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(h.refreshToken).not.toHaveBeenCalled()
  })

  it('refreshToken 为空字符串 → 400（falsy 判定）', async () => {
    const res = await POST(refreshReq({ refreshToken: '' }))
    expect(res.status).toBe(400)
    expect(h.refreshToken).not.toHaveBeenCalled()
  })

  it('refreshToken 长度不足 10 位 → 400 且不验签', async () => {
    const res = await POST(refreshReq({ refreshToken: 'short' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.message).toBe('Invalid refresh token format')
    expect(h.verifyJwtToken).not.toHaveBeenCalled()
    expect(h.refreshToken).not.toHaveBeenCalled()
  })

  it('R324-B：body 非合法 JSON → 400（客户端错误，非 500）', async () => {
    const req = new NextRequest('http://localhost:3000/api/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
  })
})

describe('POST /api/auth/refresh —— 鉴权失败', () => {
  it('JWT 验签失败（verifyJwtToken=null）→ 401 且不调服务层', async () => {
    h.verifyJwtToken.mockResolvedValue(null)
    const res = await POST(refreshReq({ refreshToken: VALID_REFRESH }))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('UNAUTHORIZED')
    expect(h.refreshToken).not.toHaveBeenCalled()
  })

  it('服务层拒绝（success=false）→ 401 且清 cookie、不写 cookie', async () => {
    h.refreshToken.mockResolvedValue({ success: false, error: 'REFRESH_TOKEN_REVOKED' })
    const res = await POST(refreshReq({ refreshToken: VALID_REFRESH }))
    expect(res.status).toBe(401)
    expect(h.clearAuthCookies).toHaveBeenCalledTimes(1)
    expect(h.setAuthCookies).not.toHaveBeenCalled()
  })

  it('服务层抛错 → 500，响应体不得回显 refresh token 值', async () => {
    h.refreshToken.mockRejectedValue(new Error('db down'))
    const res = await POST(refreshReq({ refreshToken: VALID_REFRESH }))
    const raw = JSON.stringify(await res.json())
    expect(res.status).toBe(500)
    expect(raw).not.toContain(VALID_REFRESH)
    expect(h.setAuthCookies).not.toHaveBeenCalled()
  })
})
