/**
 * R330-B · 契约测试 — POST /api/auth/register
 *
 * 背景（为什么要有这个文件）：
 *   同目录既有的 `route.test.ts`（本仓既有文件，本任务未改动）**没有 import 本路由**，
 *   而是在测试文件内部重新实现了一份 handler（用的是 `username` 字段，而真实路由要求
 *   `name`）。也就是说真实路由 `src/app/api/auth/register/route.ts` 至今 **0 覆盖**，
 *   审计脚本只看「同级/子目录是否存在测试文件」，因此把它记成了「已覆盖」——假绿灯。
 *
 * 本文件是真正 import 路由模块的契约测试，锁定：
 *   - 方法契约（只暴露 POST；GET/PUT/DELETE 未导出）
 *   - 入参校验契约（缺 email/password/name → 400 VALIDATION_ERROR；非法 email → 400）
 *   - 请求体解析契约（非法 JSON / 非对象 body → 400）
 *   - 弱口令契约（→ 400 WEAK_PASSWORD）
 *   - 邮箱冲突契约（registerUser 返回 "Email already registered" → 409 CONFLICT）
 *   - 注册失败契约（其它业务失败 → 400 REGISTRATION_FAILED）
 *   - 成功路径契约（→ 201 + {success,data,timestamp} + auth_token / refresh_token cookie）
 *   - 未分类异常契约（→ 500 INTERNAL_ERROR，不泄露内部细节）
 *
 * 依赖 mock 策略（与同目录既有测试风格一致）：
 *   - `@/lib/auth/service`：只 mock `registerUser`（真实实现会连库）
 *   - `@/lib/middleware/security`：把 `withAuthSecurity` 换成直通包装。
 *     原因：真实 `withAuthSecurity` 带 10 次/分钟的**进程内**限流 + 5 次失败锁定，
 *     属于中间件自身的契约（已由 T846/T852 覆盖），会让本文件因执行顺序而随机 429。
 *     这里只测**路由自身**的契约。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// ---- mocks（vitest 会 hoist 到 import 之前）----
const mockRegisterUser = vi.fn()

vi.mock('@/lib/auth/service', () => ({
  registerUser: (...args: unknown[]) => mockRegisterUser(...args),
}))

vi.mock('@/lib/middleware/security', () => ({
  withAuthSecurity:
    (handler: (req: NextRequest) => Promise<Response>) =>
    async (req: NextRequest) =>
      handler(req),
}))

// logger 由 tests/setup.ts → src/test/vi-mocks.ts 全局 mock（logger.auth 是函数），
// 这里不要重复 mock，避免 alias 路径不同导致两个 mock 不去重、形状不匹配。

vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({ requestId: 'test-request-id' })),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))

import { POST } from '../route'

// ---- helpers ----
const ROUTE_PATH = '/api/auth/register'

function makeRequest(body?: unknown): NextRequest {
  return new NextRequest(`http://localhost:3000${ROUTE_PATH}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const VALID_BODY = {
  email: 'newuser@example.com',
  password: 'SecurePass123',
  name: 'John Doe',
}

describe('POST /api/auth/register · 契约', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRegisterUser.mockResolvedValue({
      success: true,
      user: { id: 'user-1', email: VALID_BODY.email, name: VALID_BODY.name, role: 'user' },
      token: 'access-token-123',
      refreshToken: 'refresh-token-123',
      expiresAt: 1893456000000,
    })
  })

  // ---------- 方法契约 ----------
  it('只导出 POST：GET/PUT/DELETE 未实现（避免被误当成公开读接口）', () => {
    expect(typeof POST).toBe('function')
    expect((POST as unknown as { GET?: unknown }).GET).toBeUndefined()
    expect((POST as unknown as { PUT?: unknown }).PUT).toBeUndefined()
    expect((POST as unknown as { DELETE?: unknown }).DELETE).toBeUndefined()
  })

  // ---------- 成功路径 ----------
  it('注册成功 → 201，响应体为 {success,data,timestamp} 且 data 含 user/token/refreshToken', async () => {
    const res = await POST(makeRequest(VALID_BODY))
    expect(res.status).toBe(201)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.user.email).toBe(VALID_BODY.email)
    expect(body.data.user.role).toBe('user')
    expect(body.data.token).toBe('access-token-123')
    expect(body.data.refreshToken).toBe('refresh-token-123')
    expect(body.data.expiresAt).toBe(1893456000000)
    expect(typeof body.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false)
  })

  it('注册成功 → 写入 auth_token / refresh_token cookie（HttpOnly + SameSite=strict）', async () => {
    const res = await POST(makeRequest(VALID_BODY))
    expect(res.status).toBe(201)

    const cookies = res.headers.getSetCookie?.() ?? []
    const authCookie = cookies.find((c) => c.startsWith('auth_token='))
    expect(authCookie).toBeDefined()
    expect(authCookie).toContain('HttpOnly')
    expect(authCookie).toContain('SameSite=strict')

    const refreshCookie = cookies.find((c) => c.startsWith('refresh_token='))
    expect(refreshCookie).toBeDefined()
    expect(refreshCookie).toContain('HttpOnly')
  })

  it('注册成功 → 调用 registerUser 时透传 email/password/name', async () => {
    await POST(makeRequest(VALID_BODY))

    expect(mockRegisterUser).toHaveBeenCalledTimes(1)
    const args = mockRegisterUser.mock.calls[0][0] as Record<string, unknown>
    expect(args.email).toBe(VALID_BODY.email)
    expect(args.password).toBe(VALID_BODY.password)
    expect(args.name).toBe(VALID_BODY.name)
  })

  // ---------- 入参校验契约 ----------
  it('缺少 email → 400 VALIDATION_ERROR，且不落库', async () => {
    const res = await POST(makeRequest({ password: VALID_BODY.password, name: VALID_BODY.name }))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(mockRegisterUser).not.toHaveBeenCalled()
  })

  it('缺少 password → 400 VALIDATION_ERROR，且不落库', async () => {
    const res = await POST(makeRequest({ email: VALID_BODY.email, name: VALID_BODY.name }))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(mockRegisterUser).not.toHaveBeenCalled()
  })

  it('缺少 name → 400 VALIDATION_ERROR，且不落库', async () => {
    const res = await POST(makeRequest({ email: VALID_BODY.email, password: VALID_BODY.password }))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(mockRegisterUser).not.toHaveBeenCalled()
  })

  it('email 格式非法 → 400 VALIDATION_ERROR，且不落库', async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, email: 'not-an-email' }))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('VALIDATION_ERROR')
    expect(mockRegisterUser).not.toHaveBeenCalled()
  })

  it('请求体不是合法 JSON → 400，且不落库', async () => {
    const res = await POST(makeRequest('{ this is not json'))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(mockRegisterUser).not.toHaveBeenCalled()
  })

  it('请求体是数组而非对象 → 400，且不落库', async () => {
    const res = await POST(makeRequest([VALID_BODY]))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(mockRegisterUser).not.toHaveBeenCalled()
  })

  // ---------- 弱口令契约 ----------
  it('密码过弱 → 400 WEAK_PASSWORD，且不落库', async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, password: 'weak' }))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('WEAK_PASSWORD')
    expect(mockRegisterUser).not.toHaveBeenCalled()
  })

  // ---------- 冲突契约 ----------
  it('邮箱已存在（registerUser 返回 "Email already registered"）→ 409 CONFLICT', async () => {
    mockRegisterUser.mockResolvedValue({ success: false, error: 'Email already registered' })

    const res = await POST(makeRequest(VALID_BODY))
    expect(res.status).toBe(409)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('CONFLICT')
  })

  it('其它注册失败（error 不含 already/exists）→ 400 REGISTRATION_FAILED', async () => {
    mockRegisterUser.mockResolvedValue({ success: false, error: 'Password is too weak' })

    const res = await POST(makeRequest(VALID_BODY))
    expect(res.status).toBe(400)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('REGISTRATION_FAILED')
  })

  // ---------- 未分类异常契约 ----------
  it('registerUser 抛出未分类异常 → 500 INTERNAL_ERROR（不把内部细节返回给客户端）', async () => {
    mockRegisterUser.mockRejectedValue(new Error('db connection refused on 10.0.0.5'))

    const res = await POST(makeRequest(VALID_BODY))
    expect(res.status).toBe(500)

    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })
})
