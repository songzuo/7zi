/**
 * R306-B — /api/admin/rate-limit/rules/[id] 契约测试
 *
 * 覆盖 GET / PUT / DELETE 三个 handler：
 *  - 鉴权门禁（401 / 401 / 401 / 403 / 200）
 *  - rule id 格式校验（合法格式不再 400，走 404 / 200；非法格式 400）
 *  - PUT body 校验 + repository 更新调用
 *  - DELETE 存在 / 不存在分支
 *
 * 关键回归点：**params 以 `Promise.resolve({ id })` 传入**
 * （Next 16 运行时真实形态，见 node_modules/next/dist/server/request/params.js:441
 *   `Promise.resolve(underlyingParams)`）。
 * 迁移前路由把 params 当普通对象读 → `params.id` 恒为 undefined → 合法 id 也被判
 * 「Invalid rule ID format」→ 永远 400，功能不可用。
 *
 * 只桩外部边界（JWT 验签 / repository / logger），**不桩被测路由本身**。
 * 鉴权链路刻意保留真实的 `@/lib/api/admin-auth`（只桩它底下的 `@/lib/auth/jwt` 验签），
 * 这样 401/403 的分流语义由真实实现判定，而不是被桩函数写死。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { TokenVerifyResult } from '@/lib/auth/jwt'

// ---------------------------------------------------------------------------
// Mocks（只桩模块边界）
// ---------------------------------------------------------------------------

const h = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockFindById: vi.fn(),
  mockUpdate: vi.fn(),
  mockDelete: vi.fn(),
  mockAuditCreate: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: h.mockVerify,
}))

vi.mock('@/lib/rate-limit-dashboard/database', () => ({
  repositories: {
    rateLimitRules: {
      findById: h.mockFindById,
      update: h.mockUpdate,
      delete: h.mockDelete,
    },
    auditLog: {
      create: h.mockAuditCreate,
    },
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}))

import { GET, PUT, DELETE, OPTIONS } from '../route'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** 合法 rule id：13 位时间戳 + '-' + 9 位小写字母数字 */
const VALID_ID = '1700000000000-abc123xyz'
/** 另一个合法 id（多 id 场景用） */
const VALID_ID_2 = '1700000000001-def456uvw'
const INVALID_ID = 'not-a-valid-id'

const BASE_URL = 'http://localhost/api/admin/rate-limit/rules'
const ADMIN_TOKEN = 'admin.token.value'

type NextRequestInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>

function urlFor(id: string): string {
  return `${BASE_URL}/${id}`
}

function req(id: string, init?: NextRequestInit): NextRequest {
  const headers = new Headers(init?.headers)
  return new NextRequest(urlFor(id), { ...init, headers })
}

/** 哨兵：显式表示「不带 Authorization 头」 */
const NO_AUTH = Symbol('no-auth')

type AuthArg = string | typeof NO_AUTH

function authHeaderOf(arg: AuthArg = `Bearer ${ADMIN_TOKEN}`): string | undefined {
  return arg === NO_AUTH ? undefined : arg
}

function getReq(id: string, auth: AuthArg = `Bearer ${ADMIN_TOKEN}`): NextRequest {
  const headers = new Headers()
  const header = authHeaderOf(auth)
  if (header !== undefined) headers.set('authorization', header)
  return req(id, { method: 'GET', headers })
}

function putReq(id: string, body: unknown, auth: AuthArg = `Bearer ${ADMIN_TOKEN}`): NextRequest {
  const headers = new Headers({ 'content-type': 'application/json' })
  const header = authHeaderOf(auth)
  if (header !== undefined) headers.set('authorization', header)
  return req(id, { method: 'PUT', headers, body: JSON.stringify(body) })
}

function delReq(id: string, auth: AuthArg = `Bearer ${ADMIN_TOKEN}`): NextRequest {
  const headers = new Headers()
  const header = authHeaderOf(auth)
  if (header !== undefined) headers.set('authorization', header)
  return req(id, { method: 'DELETE', headers })
}

/**
 * Next 16 真实运行时形态：params 是 Promise。
 * 传普通对象 `{}` 在真实运行时拿到的 `params.id` 会是 undefined。
 */
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

function asAdmin() {
  h.mockVerify.mockResolvedValue({
    valid: true,
    payload: { sub: 'admin-1', email: 'admin@example.com', role: 'admin', roles: ['admin'] },
  } as unknown as TokenVerifyResult)
}

function asNonAdmin() {
  h.mockVerify.mockResolvedValue({
    valid: true,
    payload: { sub: 'user-1', email: 'user@example.com', role: 'user', roles: ['user'] },
  } as unknown as TokenVerifyResult)
}

function asInvalidToken(error = 'Invalid signature') {
  h.mockVerify.mockResolvedValue({ valid: false, error } as unknown as TokenVerifyResult)
}

const EXISTING_RULE = {
  id: VALID_ID,
  name: 'api-limit',
  description: '每分钟 100 次',
  pattern: '^/api/.*',
  algorithm: 'sliding-window',
  windowMs: 60000,
  maxRequests: 100,
  keyType: 'ip',
  priority: 10,
  enabled: true,
  createdAt: 1700000000000,
  updatedAt: 1700000000000,
}

// ===========================================================================
// GET
// ===========================================================================

describe('GET /api/admin/rate-limit/rules/[id] — 鉴权', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
  })

  it('缺少 Authorization 头 → 401，且不触碰 repository', async () => {
    const res = await GET(getReq(VALID_ID, NO_AUTH), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.success).toBe(false)
    expect(body.error).toBe('Missing or invalid authorization header')
    expect(h.mockVerify).not.toHaveBeenCalled()
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('Authorization 非 Bearer 前缀 → 401，且不触碰 repository', async () => {
    const res = await GET(getReq(VALID_ID, 'Basic dXNlcjpwYXNz'), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe('Missing or invalid authorization header')
    expect(h.mockVerify).not.toHaveBeenCalled()
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('Bearer 但 token 为空 → 401', async () => {
    const res = await GET(getReq(VALID_ID, 'Bearer '), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe('Missing or invalid authorization header')
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('伪造 / 验签失败 token → 401，并透传真实错误信息', async () => {
    asInvalidToken('Invalid signature')

    const res = await GET(getReq(VALID_ID, 'Bearer forged.token.value'), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe('Invalid signature')
    expect(h.mockVerify).toHaveBeenCalledWith('forged.token.value')
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('过期 token → 401', async () => {
    asInvalidToken('Token expired')

    const res = await GET(getReq(VALID_ID, 'Bearer expired.token'), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe('Token expired')
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('有效 token 但非 admin 角色 → 403，且不触碰 repository', async () => {
    asNonAdmin()

    const res = await GET(getReq(VALID_ID, 'Bearer valid.user.token'), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.success).toBe(false)
    expect(body.error).toBe('Admin privileges required')
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('admin token → 200', async () => {
    h.mockFindById.mockResolvedValue(EXISTING_RULE)

    const res = await GET(getReq(VALID_ID, `Bearer ${ADMIN_TOKEN}`), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
  })
})

// ===========================================================================
// GET —— id 格式（Next 16 params Promise 迁移的核心回归保护）
// ===========================================================================

describe('GET /api/admin/rate-limit/rules/[id] —— id 格式校验', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
  })

  it('合法 id + 规则不存在 → 404（不再是 400），repository 收到真实 id', async () => {
    h.mockFindById.mockResolvedValue(null)

    const res = await GET(getReq(VALID_ID), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.success).toBe(false)
    // 关键回归点：params 是 Promise 时，repository 收到的是真实 id 而不是 undefined
    expect(h.mockFindById).toHaveBeenCalledWith(VALID_ID)
  })

  it('合法 id + 规则存在 → 200，并返回该规则', async () => {
    h.mockFindById.mockResolvedValue(EXISTING_RULE)

    const res = await GET(getReq(VALID_ID), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.rule).toEqual(EXISTING_RULE)
    expect(typeof body.timestamp).toBe('number')
  })

  it('非法 id 格式 → 400，且不查询 repository', async () => {
    const res = await GET(getReq(INVALID_ID), ctx(INVALID_ID))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('Invalid rule ID format')
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it.each([
    ['位数不足的时间戳', '170000000000-abc123xyz'],
    ['随机段位数不足', '1700000000000-abc123'],
    ['随机段含大写', '1700000000000-ABC123xyz'],
    ['缺少分隔符', '1700000000000abc123xyz'],
    ['含非法字符', '1700000000000-abc123xy!'],
  ])('非法 id（%s）→ 400', async (_label, id) => {
    const res = await GET(getReq(id), ctx(id))

    expect(res.status).toBe(400)
    expect(h.mockFindById).not.toHaveBeenCalled()
  })

  it('鉴权失败优先于 id 校验 → 401（非法 id 也不泄露）', async () => {
    asInvalidToken()

    const res = await GET(getReq(INVALID_ID, 'Bearer bad.token'), ctx(INVALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockFindById).not.toHaveBeenCalled()
  })
})

// ===========================================================================
// PUT
// ===========================================================================

describe('PUT /api/admin/rate-limit/rules/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
    h.mockFindById.mockResolvedValue(EXISTING_RULE)
    h.mockUpdate.mockResolvedValue({ ...EXISTING_RULE, name: 'renamed' })
  })

  it('缺少 Authorization → 401，不触碰 repository', async () => {
    const res = await PUT(putReq(VALID_ID, { name: 'x' }, NO_AUTH), ctx(VALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockFindById).not.toHaveBeenCalled()
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401，不触碰 repository', async () => {
    const res = await PUT(putReq(VALID_ID, { name: 'x' }, 'Basic abc'), ctx(VALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it('伪造 token → 401，不触碰 repository', async () => {
    asInvalidToken()

    const res = await PUT(putReq(VALID_ID, { name: 'x' }, 'Bearer forged'), ctx(VALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it('非 admin → 403，不触碰 repository', async () => {
    asNonAdmin()

    const res = await PUT(putReq(VALID_ID, { name: 'x' }, 'Bearer user.token'), ctx(VALID_ID))

    expect(res.status).toBe(403)
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it('非法 id → 400，不查询也不更新', async () => {
    const res = await PUT(putReq(INVALID_ID, { name: 'x' }), ctx(INVALID_ID))

    expect(res.status).toBe(400)
    expect(h.mockFindById).not.toHaveBeenCalled()
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it('合法 id 但规则不存在 → 404，不调用 update', async () => {
    h.mockFindById.mockResolvedValue(null)

    const res = await PUT(putReq(VALID_ID, { name: 'x' }), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.success).toBe(false)
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it.each([
    ['maxRequests 低于下限', { maxRequests: 0 }],
    ['maxRequests 高于上限', { maxRequests: 10001 }],
    ['windowMs 低于下限', { windowMs: 999 }],
    ['windowMs 高于上限', { windowMs: 86400001 }],
    ['priority 越界', { priority: 101 }],
    ['algorithm 非法枚举', { algorithm: 'leaky-bucket' }],
    ['keyType 非法枚举', { keyType: 'fingerprint' }],
    ['name 为空串', { name: '' }],
    ['pattern 为空串', { pattern: '' }],
    ['name 类型错误', { name: 123 }],
  ])('非法 body（%s）→ 400，且不调用 update', async (_label, body) => {
    const res = await PUT(putReq(VALID_ID, body), ctx(VALID_ID))
    const json = await res.json()

    expect(res.status).toBe(400)
    expect(json.success).toBe(false)
    expect(json.error.message).toBe('Invalid request body')
    expect(h.mockUpdate).not.toHaveBeenCalled()
  })

  it('合法 body → 200，update 收到真实 id 与变更字段', async () => {
    const res = await PUT(putReq(VALID_ID, { name: 'renamed', maxRequests: 250 }), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.rule.name).toBe('renamed')
    expect(h.mockUpdate).toHaveBeenCalledTimes(1)
    expect(h.mockUpdate).toHaveBeenCalledWith(VALID_ID, { name: 'renamed', maxRequests: 250 })
  })

  it('合法 body → 200，并写审计日志（action / userId / resourceId）', async () => {
    await PUT(putReq(VALID_ID, { name: 'renamed' }), ctx(VALID_ID))

    expect(h.mockAuditCreate).toHaveBeenCalledTimes(1)
    const audit = h.mockAuditCreate.mock.calls[0][0]
    expect(audit).toMatchObject({
      action: 'UPDATE_RATE_LIMIT_RULE',
      userId: 'admin-1',
      resource: 'rate-limit-rule',
      resourceId: VALID_ID,
    })
  })

  it('update 返回 null（并发删除）→ 404', async () => {
    h.mockUpdate.mockResolvedValue(null)

    const res = await PUT(putReq(VALID_ID, { name: 'renamed' }), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.success).toBe(false)
  })
})

// ===========================================================================
// DELETE
// ===========================================================================

describe('DELETE /api/admin/rate-limit/rules/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
    h.mockFindById.mockResolvedValue(EXISTING_RULE)
    h.mockDelete.mockResolvedValue(true)
  })

  it('缺少 Authorization → 401，不触碰 repository', async () => {
    const res = await DELETE(delReq(VALID_ID, NO_AUTH), ctx(VALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockFindById).not.toHaveBeenCalled()
    expect(h.mockDelete).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401，不触碰 repository', async () => {
    const res = await DELETE(delReq(VALID_ID, 'Basic abc'), ctx(VALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockDelete).not.toHaveBeenCalled()
  })

  it('伪造 token → 401，不触碰 repository', async () => {
    asInvalidToken()

    const res = await DELETE(delReq(VALID_ID, 'Bearer forged'), ctx(VALID_ID))

    expect(res.status).toBe(401)
    expect(h.mockDelete).not.toHaveBeenCalled()
  })

  it('非 admin → 403，不触碰 repository', async () => {
    asNonAdmin()

    const res = await DELETE(delReq(VALID_ID, 'Bearer user.token'), ctx(VALID_ID))

    expect(res.status).toBe(403)
    expect(h.mockDelete).not.toHaveBeenCalled()
  })

  it('非法 id → 400，不查询也不删除', async () => {
    const res = await DELETE(delReq(INVALID_ID), ctx(INVALID_ID))

    expect(res.status).toBe(400)
    expect(h.mockFindById).not.toHaveBeenCalled()
    expect(h.mockDelete).not.toHaveBeenCalled()
  })

  it('合法 id + 规则不存在 → 404（不再是 400），不调用 delete', async () => {
    h.mockFindById.mockResolvedValue(null)

    const res = await DELETE(delReq(VALID_ID), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.success).toBe(false)
    expect(h.mockFindById).toHaveBeenCalledWith(VALID_ID)
    expect(h.mockDelete).not.toHaveBeenCalled()
  })

  it('合法 id + 规则存在 → 200，delete 收到真实 id', async () => {
    const res = await DELETE(delReq(VALID_ID), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.message).toBe('Rate limit rule deleted successfully')
    expect(h.mockDelete).toHaveBeenCalledTimes(1)
    expect(h.mockDelete).toHaveBeenCalledWith(VALID_ID)
  })

  it('合法 id + 规则存在 → 200，并写审计日志', async () => {
    await DELETE(delReq(VALID_ID), ctx(VALID_ID))

    expect(h.mockAuditCreate).toHaveBeenCalledTimes(1)
    expect(h.mockAuditCreate.mock.calls[0][0]).toMatchObject({
      action: 'DELETE_RATE_LIMIT_RULE',
      userId: 'admin-1',
      resourceId: VALID_ID,
    })
  })

  it('delete 返回 false（并发已被删除）→ 404', async () => {
    h.mockDelete.mockResolvedValue(false)

    const res = await DELETE(delReq(VALID_ID), ctx(VALID_ID))
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.success).toBe(false)
  })

  it('第二个合法 id 同样能走到 200（params 不是硬编码的）', async () => {
    h.mockFindById.mockResolvedValue({ ...EXISTING_RULE, id: VALID_ID_2 })

    const res = await DELETE(delReq(VALID_ID_2), ctx(VALID_ID_2))

    expect(res.status).toBe(200)
    expect(h.mockFindById).toHaveBeenCalledWith(VALID_ID_2)
    expect(h.mockDelete).toHaveBeenCalledWith(VALID_ID_2)
  })
})

// ===========================================================================
// OPTIONS（CORS）
// ===========================================================================

describe('OPTIONS /api/admin/rate-limit/rules/[id]', () => {
  it('返回 200 与 CORS 允许方法', async () => {
    const res = await OPTIONS()

    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, PUT, DELETE, OPTIONS')
    expect(res.headers.get('access-control-allow-headers')).toBe('Content-Type, Authorization')
  })
})
