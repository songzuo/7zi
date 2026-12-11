/**
 * T846 安全契约测试 — /api/admin/security/blacklist（GET/POST，管理员）
 *
 * 真跑：路由内真实 checkAdminAuth（基于真实 verify 判定 401/403）、
 * zod 校验（400）、仓库调用、状态码与响应体。
 * 只桩外部边界：verify（JWT 验签，admin-auth 内部调用）、repositories（DB）。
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
    blacklist: { findAll: h.mockFindAll, create: h.mockCreate },
    auditLog: { create: h.mockAuditCreate },
  },
}))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { GET, POST } from '../route'

const URL = 'http://localhost/api/admin/security/blacklist'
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

beforeEach(() => {
  vi.clearAllMocks()
  h.mockFindAll.mockResolvedValue({
    items: [{ id: 'b1', value: '1.2.3.4', type: 'ip' }],
    meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
  })
  h.mockCreate.mockResolvedValue({ id: 'b-new', value: '5.6.7.8', type: 'ip' })
  h.mockAuditCreate.mockResolvedValue(undefined)
})

describe('GET /api/admin/security/blacklist — 安全契约 (T846)', () => {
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
  })

  it('400：非法 type 查询参数', async () => {
    asAdmin()
    const res = await GET(getReq(ADMIN, '?type=whatever'))
    expect(res.status).toBe(400)
  })

  it('200：admin 成功列出黑名单', async () => {
    asAdmin()
    const res = await GET(getReq(ADMIN))
    expect(res.status).toBe(200)
    expect((await res.json()).data.entries[0].value).toBe('1.2.3.4')
  })

  it('500：findAll 抛异常', async () => {
    asAdmin()
    h.mockFindAll.mockRejectedValue(new Error('db down'))
    const res = await GET(getReq(ADMIN))
    expect(res.status).toBe(500)
  })
})

describe('POST /api/admin/security/blacklist — 安全契约 (T846)', () => {
  it('401：无 Authorization 头', async () => {
    const res = await POST(postReq({ value: '5.6.7.8', type: 'ip' }))
    expect(res.status).toBe(401)
  })

  it('403：非 admin 不可新增', async () => {
    asMember()
    const res = await POST(postReq({ value: '5.6.7.8', type: 'ip' }, MEMBER))
    expect(res.status).toBe(403)
    expect(h.mockCreate).not.toHaveBeenCalled()
  })

  it('400：非法请求体（type 非法）', async () => {
    asAdmin()
    const res = await POST(postReq({ value: '5.6.7.8', type: 'nope' }, ADMIN))
    expect(res.status).toBe(400)
  })

  it('400：非法请求体（缺 value）', async () => {
    asAdmin()
    const res = await POST(postReq({ type: 'ip' }, ADMIN))
    expect(res.status).toBe(400)
  })

  it('201：新增成功并写审计日志', async () => {
    asAdmin()
    const res = await POST(postReq({ value: '5.6.7.8', type: 'ip', reason: 'abuse' }, ADMIN))
    expect(res.status).toBe(201)
    expect((await res.json()).data.entry.id).toBe('b-new')
    expect(h.mockAuditCreate).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADD_TO_BLACKLIST' })
    )
  })

  it('500：create 抛异常', async () => {
    asAdmin()
    h.mockCreate.mockRejectedValue(new Error('db down'))
    const res = await POST(postReq({ value: '5.6.7.8', type: 'ip' }, ADMIN))
    expect(res.status).toBe(500)
  })
})
