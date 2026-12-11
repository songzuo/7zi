/**
 * T846 安全契约测试 — /api/admin/rate-limit/rules（GET/POST，管理员）
 *
 * 真跑：路由内真实 checkAuth（基于真实 verify 判定 401/403）、zod 校验
 * （400）、仓库调用、状态码与响应体。
 * 只桩外部边界：verify（JWT 验签）、repositories（better-sqlite DB）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockFindAll: vi.fn(),
  mockCreate: vi.fn(),
  mockAuditCreate: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({ verify: h.mockVerify }))
vi.mock('@/lib/rate-limit-dashboard/database', () => ({
  repositories: {
    rateLimitRules: { findAll: h.mockFindAll, create: h.mockCreate },
    auditLog: { create: h.mockAuditCreate },
  },
}))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { GET, POST } from '../route'

const URL = 'http://localhost/api/admin/rate-limit/rules'
const ADMIN = 'admin-token-123456'
const MEMBER = 'member-token-123456'

function asAdmin() {
  h.mockVerify.mockResolvedValue({
    valid: true,
    payload: { sub: 'admin-1', role: 'admin', roles: ['admin'] },
  })
}
function asMember() {
  h.mockVerify.mockResolvedValue({
    valid: true,
    payload: { sub: 'user-1', role: 'user', roles: ['user'] },
  })
}

function getReq(token?: string, qs = '') {
  return new NextRequest(`${URL}${qs}`, {
    method: 'GET',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}
function postReq(body: unknown, token?: string) {
  return new NextRequest(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

const VALID_RULE = {
  name: 'rule-1', pattern: '/api/x', algorithm: 'sliding-window',
  windowMs: 60000, maxRequests: 100, keyType: 'ip',
}

beforeEach(() => {
  vi.clearAllMocks()
  h.mockFindAll.mockResolvedValue({
    items: [{ id: 'r1', name: 'rule-1' }],
    meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
  })
  h.mockCreate.mockResolvedValue({ id: 'r-new', ...VALID_RULE })
  h.mockAuditCreate.mockResolvedValue(undefined)
})

describe('GET /api/admin/rate-limit/rules — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await GET(getReq())
    expect(res.status).toBe(401)
  })

  it('401：token 验签失败', async () => {
    h.mockVerify.mockResolvedValue({ valid: false, payload: null, error: 'expired' })
    const res = await GET(getReq('bad-token-123456'))
    expect(res.status).toBe(401)
  })

  it('403：已登录但非 admin', async () => {
    asMember()
    const res = await GET(getReq(MEMBER))
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/Admin privileges required/)
  })

  it('400：非法查询参数（page=0）', async () => {
    asAdmin()
    const res = await GET(getReq(ADMIN, '?page=0'))
    expect(res.status).toBe(400)
    expect(h.mockFindAll).not.toHaveBeenCalled()
  })

  it('200：admin 成功列出规则', async () => {
    asAdmin()
    const res = await GET(getReq(ADMIN))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.rules[0].id).toBe('r1')
  })

  it('500：findAll 抛异常', async () => {
    asAdmin()
    h.mockFindAll.mockRejectedValue(new Error('db down'))
    const res = await GET(getReq(ADMIN))
    expect(res.status).toBe(500)
  })
})

describe('POST /api/admin/rate-limit/rules — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await POST(postReq(VALID_RULE))
    expect(res.status).toBe(401)
  })

  it('403：非 admin 不可创建', async () => {
    asMember()
    const res = await POST(postReq(VALID_RULE, MEMBER))
    expect(res.status).toBe(403)
    expect(h.mockCreate).not.toHaveBeenCalled()
  })

  it('400：非法请求体（algorithm 非法）', async () => {
    asAdmin()
    const res = await POST(postReq({ ...VALID_RULE, algorithm: 'nope' }, ADMIN))
    expect(res.status).toBe(400)
    expect(h.mockCreate).not.toHaveBeenCalled()
  })

  it('400：非法请求体（maxRequests 超限）', async () => {
    asAdmin()
    const res = await POST(postReq({ ...VALID_RULE, maxRequests: 99999 }, ADMIN))
    expect(res.status).toBe(400)
  })

  it('201：创建规则成功并写审计日志（userId 取自 payload.sub）', async () => {
    asAdmin()
    const res = await POST(postReq(VALID_RULE, ADMIN))
    expect(res.status).toBe(201)
    expect((await res.json()).data.rule.id).toBe('r-new')
    expect(h.mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'CREATE_RATE_LIMIT_RULE', userId: 'admin-1' })
    )
  })

  it('500：create 抛异常', async () => {
    asAdmin()
    h.mockCreate.mockRejectedValue(new Error('db down'))
    const res = await POST(postReq(VALID_RULE, ADMIN))
    expect(res.status).toBe(500)
  })
})
