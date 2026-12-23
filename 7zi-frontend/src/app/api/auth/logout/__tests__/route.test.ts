/**
 * Auth Logout Sub-route Tests — POST /api/auth/logout
 *
 * 契约摘要（读 src/app/api/auth/route.ts 的 handleLogout + src/app/api/auth/logout/route.ts 得到）：
 * - logout 子路由复用父级导出的 `LOGOUT`（= withRateLimit(strict, handleLogout)）
 * - 无鉴权：不校验 token，任何请求都应成功（前端 fire-and-forget）
 * - 成功响应：createSuccessResponse({ message: 'Logged out successfully' })
 *   → 200 { success:true, data:{ message:'Logged out successfully' }, timestamp: ISO }
 * - 审计日志失败不得阻断登出（handleLogout 内 try/catch）
 *
 * Mock 策略：withRateLimit 直通、getClientIP 固定、AuditLogger 打桩
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const logApiAccess = vi.fn().mockResolvedValue(undefined)

vi.mock('@/lib/audit/logger', () => ({
  AuditLogger: {
    logApiAccess: (...args: unknown[]) => logApiAccess(...args),
    logAuthEvent: vi.fn().mockResolvedValue(undefined),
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

function logoutReq(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/auth/logout', {
    method: 'POST',
    headers,
  })
}

describe('Auth Logout API - POST /api/auth/logout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    logApiAccess.mockResolvedValue(undefined)
  })

  // ---------------- 成功路径 ----------------
  it('应返回 200 且 message 为 Logged out successfully', async () => {
    const response = await POST(logoutReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.message).toBe('Logged out successfully')
    expect(typeof data.timestamp).toBe('string')
  })

  it('不应写入任何用户数据到响应（登出无服务端会话）', async () => {
    const response = await POST(logoutReq())
    const data = await response.json()

    expect(data.data).toEqual({ message: 'Logged out successfully' })
  })

  it('应记录一条成功的 API 访问审计日志', async () => {
    await POST(logoutReq())

    expect(logApiAccess).toHaveBeenCalledTimes(1)
    expect(logApiAccess.mock.calls[0][0]).toMatchObject({
      path: '/api/auth/logout',
      method: 'POST',
      success: true,
    })
  })

  // ---------------- 鉴权/异常路径 ----------------
  it('无 Authorization 头也必须成功（该端点不鉴权）', async () => {
    const response = await POST(logoutReq())
    expect(response.status).toBe(200)
  })

  it('携带无效 token 时仍应成功（不校验 token）', async () => {
    const response = await POST(logoutReq({ authorization: 'Bearer not-a-real-jwt' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('审计日志抛错时不应阻断登出（仍返回 200）', async () => {
    logApiAccess.mockRejectedValueOnce(new Error('audit down'))

    const response = await POST(logoutReq())
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  // ---------------- 边界值 ----------------
  it('空 body（无 body 的 POST）应正常返回 200', async () => {
    const request = new NextRequest('http://localhost:3000/api/auth/logout', { method: 'POST' })
    const response = await POST(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('带任意多余 header 不应影响结果', async () => {
    const response = await POST(
      logoutReq({ 'x-user-id': 'user-1', 'x-user-role': 'admin', 'content-length': '0' })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.message).toBe('Logged out successfully')
  })
})
