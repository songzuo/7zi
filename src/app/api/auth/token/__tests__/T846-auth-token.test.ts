/**
 * T846 安全契约测试 — POST /api/auth/token（OAuth2 token 端点）
 *
 * 真跑：路由的 grant_type 分支、zod 校验前置过滤、错误码与响应体。
 * 只桩外部边界：loginUser、authenticateAgent、logAuditEvent、logger。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  mockLoginUser: vi.fn(),
  mockAuthenticateAgent: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({ loginUser: h.mockLoginUser }))
vi.mock('@/lib/agents/core/auth-service', () => ({ authenticateAgent: h.mockAuthenticateAgent }))
vi.mock('@/lib/auth/audit-logger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth/audit-logger')>()
  return { ...actual, logAuditEvent: vi.fn().mockResolvedValue(undefined) }
})
vi.mock('@/lib/logger', () => ({ logger: { auth: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { POST } from '../route'

function req(body: unknown) {
  return new NextRequest('http://localhost/api/auth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => vi.clearAllMocks())

describe('POST /api/auth/token — 安全契约 (T846)', () => {
  it('400 invalid_request：grant_type 非法', async () => {
    const res = await POST(req({ grant_type: 'implicit' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_request')
  })

  it('400 invalid_grant：password 模式缺少 username/password', async () => {
    const res = await POST(req({ grant_type: 'password' }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe('invalid_grant')
    expect(body.error_description).toMatch(/required/i)
  })

  it('401 invalid_grant：口令错误', async () => {
    h.mockLoginUser.mockResolvedValue({ success: false, error: 'Invalid credentials' })
    const res = await POST(req({ grant_type: 'password', username: 'a@b.com', password: 'x' }))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('invalid_grant')
    expect(body.error_description).toBe('Invalid credentials')
  })

  it('200 成功（password 模式）：签发 access/refresh token', async () => {
    h.mockLoginUser.mockResolvedValue({
      success: true,
      user: { id: 'u-1' },
      token: 'tok-abc',
      refreshToken: 'ref-def',
      expiresAt: new Date(Date.now() + 3600_000),
    })
    const res = await POST(req({ grant_type: 'password', username: 'a@b.com', password: 'x', scope: 'read' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.access_token).toBe('tok-abc')
    expect(body.token_type).toBe('Bearer')
    expect(body.refresh_token).toBe('ref-def')
    expect(body.expires_in).toBeGreaterThan(0)
  })

  it('400 invalid_grant：api_key 模式缺少 api_key', async () => {
    const res = await POST(req({ grant_type: 'api_key', agent_id: 'ag-1' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_grant')
  })

  it('400 invalid_grant：api_key 模式缺少 agent_id', async () => {
    const res = await POST(req({ grant_type: 'api_key', api_key: 'k' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_grant')
  })

  it('401 invalid_grant：API key 无效', async () => {
    h.mockAuthenticateAgent.mockResolvedValue(null)
    const res = await POST(req({ grant_type: 'api_key', api_key: 'bad', agent_id: 'ag-1' }))
    expect(res.status).toBe(401)
    expect((await res.json()).error_description).toBe('Invalid API key')
  })

  it('200 成功（api_key 模式）', async () => {
    h.mockAuthenticateAgent.mockResolvedValue({
      agent: { id: 'ag-1' },
      token: { token: 'agtok', refreshToken: 'agref', expiresAt: new Date(Date.now() + 3600_000) },
    })
    const res = await POST(req({ grant_type: 'api_key', api_key: 'good', agent_id: 'ag-1' }))
    expect(res.status).toBe(200)
    expect((await res.json()).access_token).toBe('agtok')
  })

  it('400 unsupported_grant_type：client_credentials 未实现', async () => {
    const res = await POST(req({ grant_type: 'client_credentials' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('unsupported_grant_type')
  })

  it('500 server_error：loginUser 抛异常', async () => {
    h.mockLoginUser.mockRejectedValue(new Error('boom'))
    const res = await POST(req({ grant_type: 'password', username: 'a@b.com', password: 'x' }))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toBe('server_error')
  })
})
