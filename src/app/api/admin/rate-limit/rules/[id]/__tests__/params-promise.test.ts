/**
 * R306-A — Next 16 动态路由 `params` Promise 迁移回归保护
 *
 * 背景：Next 16.5.1 运行时传入的 `params` 是 Promise
 * （node_modules/next/dist/server/request/params.js:441 `Promise.resolve(underlyingParams)`）。
 * 迁移前路由把 `params` 当普通对象读，`params.id` 恒为 undefined，
 * 于是合法 id 也被判成「Invalid rule ID format」→ 永远 400，功能不可用。
 *
 * 本测试证明：传入 Promise 形态的 params 后，
 * 合法格式 id 能走到 404（不存在）/ 200（存在），非法格式仍为 400。
 *
 * 只桩外部边界（JWT 验签 / repository / logger），不桩被测路由本身。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockFindById: vi.fn(),
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
  mockAuditCreate: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({ verify: h.mockVerify }))

vi.mock('@/lib/rate-limit-dashboard/database', () => ({
  repositories: {
    rateLimitRules: {
      findById: h.mockFindById,
      update: h.mockUpdate,
      delete: h.mockDelete,
    },
    auditLog: { create: h.mockAuditCreate },
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { GET, PUT, DELETE } from '../route'

// 合法格式：13 位时间戳 + '-' + 9 位小写字母数字
const VALID_ID = '1700000000000-abc123xyz'
const INVALID_ID = 'not-a-valid-id'

const URL = `http://localhost/api/admin/rate-limit/rules/${VALID_ID}`
const ADMIN_TOKEN = 'admin-token-123456'

function asAdmin() {
  h.mockVerify.mockResolvedValue({
    valid: true,
    payload: { sub: 'admin-1', role: 'admin', roles: ['admin'] },
  })
}

function getReq(token: string | undefined = ADMIN_TOKEN): NextRequest {
  return new NextRequest(URL, {
    method: 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

function putReq(body: unknown, token: string | undefined = ADMIN_TOKEN): NextRequest {
  return new NextRequest(URL, {
    method: 'PUT',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

function delReq(token: string | undefined = ADMIN_TOKEN): NextRequest {
  return new NextRequest(URL, {
    method: 'DELETE',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

// Next 16 真实运行时形态
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

describe('R306-A GET /api/admin/rate-limit/rules/[id] — params Promise 迁移', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
  })

  it('合法 id 且规则不存在 → 404（不再是 400 Invalid format）', async () => {
    h.mockFindById.mockResolvedValue(undefined)

    const res = await GET(getReq(), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body?.success).not.toBe(true)
    // 关键回归点：repository 收到了真实 id，而不是 undefined
    expect(h.mockFindById).toHaveBeenCalledWith(VALID_ID)
  })

  it('合法 id 且规则存在 → 200，且返回该规则', async () => {
    const rule = { id: VALID_ID, name: 'rule-a', pattern: '^/api/x' }
    h.mockFindById.mockResolvedValue(rule)

    const res = await GET(getReq(), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.rule).toEqual(rule)
  })

  it('非法 id 格式 → 400 Invalid rule ID format', async () => {
    const res = await GET(getReq(), ctx(INVALID_ID))

    expect(res.status).toBe(400)
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('未授权 → 401，不触碰 repository', async () => {
    h.mockVerify.mockResolvedValue({ valid: false, error: 'Invalid token' })

    const res = await GET(getReq('bad-token'), ctx(VALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('非 admin → 403，不触碰 repository', async () => {
    h.mockVerify.mockResolvedValue({
      valid: true,
      payload: { sub: 'user-1', role: 'user', roles: ['user'] },
    })

    const res = await GET(getReq(), ctx(VALID_ID))

    expect(res.status).toBe(403)
    expect(h.mockFindById).not.toHaveBeenCalled()
  })
})

describe('R306-A PUT /api/admin/rate-limit/rules/[id] — params Promise 迁移', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
  })

  it('合法 id 且规则存在 → 200，update 收到真实 id', async () => {
    const existing = { id: VALID_ID, name: 'rule-a', pattern: '^/api/x' }
    const updated = { ...existing, name: 'rule-b' }
    h.mockFindById.mockResolvedValue(existing)
    h.mockUpdate.mockResolvedValue(updated)

    const res = await PUT(putReq({ name: 'rule-b' }), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(h.mockUpdate).toHaveBeenCalledWith(VALID_ID, { name: 'rule-b' })
  })

  it('合法 id 且规则不存在 → 404（不再是 400）', async () => {
    h.mockFindById.mockResolvedValue(undefined)

    const res = await PUT(putReq({ name: 'rule-b' }), ctx(VALID_ID))

    expect(res.status).toBe(404)
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it('非法 id → 400，不触碰 repository', async () => {
    const res = await PUT(putReq({ name: 'rule-b' }), ctx(INVALID_ID))

    expect(res.status).toBe(400)
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('合法 id 但 body 非法 → 400', async () => {
    h.mockFindById.mockResolvedValue({ id: VALID_ID, name: 'rule-a' })

    const res = await PUT(putReq({ maxRequests: 0 }), ctx(VALID_ID))

    expect(res.status).toBe(400)
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })
})

describe('R306-A DELETE /api/admin/rate-limit/rules/[id] — params Promise 迁移', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
  })

  it('合法 id 且规则存在 → 200，delete 收到真实 id', async () => {
    h.mockFindById.mockResolvedValue({ id: VALID_ID, name: 'rule-a' })
    h.mockDelete.mockResolvedValue(true)

    const res = await DELETE(delReq(), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(h.mockDelete).toHaveBeenCalledWith(VALID_ID)
  })

  it('合法 id 且规则不存在 → 404（不再是 400）', async () => {
    h.mockFindById.mockResolvedValue(undefined)

    const res = await DELETE(delReq(), ctx(VALID_ID))

    expect(res.status).toBe(404)
    expect(h.mockDelete).not.toHaveBeenCalled()
  })

  it('非法 id → 400，不触碰 repository', async () => {
    const res = await DELETE(delReq(), ctx(INVALID_ID))

    expect(res.status).toBe(400)
    expect(h.mockFindById).not.toHaveBeenCalled()
  })
})
