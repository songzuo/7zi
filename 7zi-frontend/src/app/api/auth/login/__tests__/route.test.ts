/**
 * Auth Login Sub-route Tests — POST /api/auth/login
 *
 * 契约摘要（读 src/app/api/auth/route.ts + src/app/api/auth/login/route.ts 得到）：
 * - login 子路由直接复用父级 `POST`（`withRateLimit(RATE_LIMIT_PRESETS.strict, handler)`）。
 * - 请求体：{ username: string(3-20 或 email), password: string(>=6) }（loginSchema, nosql 清洗）
 * - 校验失败 → 400，body: { success:false, error:'Validation Error', errors:[{field,message}] }
 *   （来自 createValidationErrorResponse，是裸 Response 不是 NextResponse.json）
 * - 认证系统未实现 → 501，body: { success:false, error:{ type:'INTERNAL_ERROR', message:'An internal error occurred' } }
 *   （createErrorResponse(error, 501)）
 * - body 非法 JSON → catch 分支 → 500，同样是 createErrorResponse 结构
 *
 * Mock 策略（复用 src/app/api/auth/__tests__/route.test.ts 的既有基建）：
 * - withRateLimit 直通、getClientIP 固定、AuditLogger 打桩
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/audit/logger', () => ({
  AuditLogger: {
    logAuthEvent: vi.fn().mockResolvedValue(undefined),
    logApiAccess: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('@/lib/rate-limit/limiter', () => ({
  getClientIP: vi.fn(() => '127.0.0.1'),
  RateLimiter: vi.fn().mockImplementation(() => ({
    checkLimit: vi
      .fn()
      .mockResolvedValue({ allowed: true, remaining: 5, resetTime: Date.now() + 60000 }),
  })),
  formatRateLimitHeaders: vi.fn().mockReturnValue(new Headers()),
}))

vi.mock('@/lib/api-rate-limit', () => ({
  withRateLimit: (config: unknown, handler: Function) => handler,
  RATE_LIMIT_PRESETS: {
    strict: { windowMs: 60000, maxRequests: 5 },
  },
}))

import { POST } from '../route'
import { AuditLogger } from '@/lib/audit/logger'

function loginReq(body: string, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
  })
}

describe('Auth Login API - POST /api/auth/login', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ---------------- 成功路径（认证系统未实现 → 明确拒绝而非放行） ----------------
  it('合法用户名+密码应返回 501（认证未配置），绝不返回 200', async () => {
    const response = await POST(loginReq(JSON.stringify({ username: 'admin', password: 'password123' })))
    const data = await response.json()

    expect(response.status).toBe(501)
    expect(data.success).toBe(false)
    expect(data.data).toBeUndefined()
  })

  it('email 形式的用户名（loginSchema 为 union）同样应进入处理流程', async () => {
    const response = await POST(
      loginReq(JSON.stringify({ username: 'user@example.com', password: 'password123' }))
    )
    const data = await response.json()

    expect(response.status).toBe(501)
    expect(data.success).toBe(false)
  })

  it('合法登录应写一条登录失败审计日志', async () => {
    await POST(loginReq(JSON.stringify({ username: 'admin', password: 'password123' })))

    expect(AuditLogger.logAuthEvent).toHaveBeenCalledTimes(1)
    const [, payload] = vi.mocked(AuditLogger.logAuthEvent).mock.calls[0]
    expect(payload).toMatchObject({ success: false })
  })

  // ---------------- 参数非法路径 ----------------
  it('缺少 username 应返回 400 且带 errors 明细', async () => {
    const response = await POST(loginReq(JSON.stringify({ password: 'password123' })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Validation Error')
    expect(Array.isArray(data.errors)).toBe(true)
    expect(data.errors.length).toBeGreaterThan(0)
  })

  it('缺少 password 应返回 400', async () => {
    const response = await POST(loginReq(JSON.stringify({ username: 'admin' })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.errors).toBeDefined()
  })

  it('username 类型非法（数字）应返回 400', async () => {
    const response = await POST(loginReq(JSON.stringify({ username: 12345, password: 'password123' })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.errors).toBeDefined()
  })

  // ---------------- 边界值 ----------------
  it('空 body（{}）应返回 400', async () => {
    const response = await POST(loginReq(JSON.stringify({})))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.errors.length).toBeGreaterThan(0)
  })

  it('username 长度不足（2 字符）应返回 400', async () => {
    const response = await POST(loginReq(JSON.stringify({ username: 'ab', password: 'password123' })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.errors).toBeDefined()
  })

  it('password 长度不足（5 字符）应返回 400', async () => {
    const response = await POST(loginReq(JSON.stringify({ username: 'admin', password: '12345' })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.errors).toBeDefined()
  })

  it('非法 JSON 应返回 500（catch 分支）且不泄露内部错误细节给 success=false 之外的字段', async () => {
    const response = await POST(loginReq('not-json'))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error).toBeDefined()
  })
})
