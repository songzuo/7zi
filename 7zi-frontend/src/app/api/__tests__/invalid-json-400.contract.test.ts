/**
 * API 请求体 JSON 契约测试（R323-C）
 *
 * 目标：全仓 `src/app/api/**` 路由在收到「客户端发来的非法 JSON body」时，
 * 必须返回 **400（客户端输入错误）**，而不是被外层 catch 兜成 500。
 *
 * 覆盖三类输入：
 * 1. 非法 JSON（'not-json' / 空串）      → 400
 * 2. null / 数组 / 标量 body             → 400
 * 3. 正常 body                           → 既有成功路径语义不变
 *
 * 本文件只做「跨路由抽样契约」验证，各路由更细的断言见各自 `__tests__/`。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

// ---- 通用 mock，避免各路由的外部依赖干扰 ----
vi.mock('@/lib/audit/logger', () => ({
  AuditLogger: {
    logAuthEvent: vi.fn().mockResolvedValue(undefined),
    logRegistration: vi.fn().mockResolvedValue(undefined),
    logPasswordReset: vi.fn().mockResolvedValue(undefined),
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

vi.mock('@/lib/middleware/csrf', () => ({
  withCSRF: (handler: Function) => handler,
  generateCSRFToken: vi.fn(),
  getCSRFToken: vi.fn(),
  requiresCSRFProtection: vi.fn(() => false),
  extractCSRFToken: vi.fn(() => ({})),
}))

vi.mock('@/lib/api-rate-limit', () => ({
  withRateLimit: (_config: unknown, handler: Function) => handler,
  RATE_LIMIT_PRESETS: {
    relaxed: { windowMs: 60000, maxRequests: 100 },
    strict: { windowMs: 60000, maxRequests: 5 },
  },
}))

vi.mock('@/lib/auth/api-auth', () => ({
  authenticateJWT: vi.fn().mockResolvedValue({
    authenticated: true,
    user: { id: 'user-1', email: 'user-1@example.com' },
  }),
  authenticateAPIKey: vi.fn().mockReturnValue({ authenticated: true }),
  getMCPCORSHeaders: vi.fn(() => ({})),
  requireAuth: vi.fn(() => ({ authenticated: true })),
}))

/** 构造一个 body 为原始字符串的 POST 请求 */
function rawPost(url: string, raw: string, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: raw,
  })
}

/** 构造一个 body 为 JSON 的 POST 请求 */
function jsonPost(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('R323-C：非法 JSON body → 400（抽样覆盖各子树）', () => {
  it('ai/chat：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/ai/chat/route')
    const res = await POST(rawPost('http://localhost:3000/api/ai/chat', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('ai/chat：null body → 400', async () => {
    const { POST } = await import('@/app/api/ai/chat/route')
    const res = await POST(rawPost('http://localhost:3000/api/ai/chat', 'null'))

    expect(res.status).toBe(400)
  })

  it('ai/chat：数组 body → 400', async () => {
    const { POST } = await import('@/app/api/ai/chat/route')
    const res = await POST(rawPost('http://localhost:3000/api/ai/chat', '[]'))

    expect(res.status).toBe(400)
  })

  it('ai/chat/stream：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/ai/chat/stream/route')
    const res = await POST(rawPost('http://localhost:3000/api/ai/chat/stream', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('ai/suggestions：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/ai/suggestions/route')
    const res = await POST(rawPost('http://localhost:3000/api/ai/suggestions', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('rooms：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/rooms/route')
    const res = await POST(rawPost('http://localhost:3000/api/rooms', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('rooms：null body → 400', async () => {
    const { POST } = await import('@/app/api/rooms/route')
    const res = await POST(rawPost('http://localhost:3000/api/rooms', 'null'))

    expect(res.status).toBe(400)
  })

  it('reports：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/reports/route')
    const res = await POST(rawPost('http://localhost:3000/api/reports', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('reports：标量 body → 400', async () => {
    const { POST } = await import('@/app/api/reports/route')
    const res = await POST(rawPost('http://localhost:3000/api/reports', '"oops"'))

    expect(res.status).toBe(400)
  })

  it('performance/cache：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/performance/cache/route')
    const res = await POST(rawPost('http://localhost:3000/api/performance/cache', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('performance/alerts：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/performance/alerts/route')
    const res = await POST(rawPost('http://localhost:3000/api/performance/alerts', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('performance/queries：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/performance/queries/route')
    const res = await POST(rawPost('http://localhost:3000/api/performance/queries', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('workflows rollback：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/workflows/[workflowId]/rollback/route')
    const res = await POST(rawPost('http://localhost:3000/api/workflows/wf-1/rollback', 'not-json'), {
      params: Promise.resolve({ workflowId: 'wf-1' }),
    })

    expect(res.status).toBe(400)
  })

  it('mcp/rpc：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/mcp/rpc/route')
    const res = await POST(rawPost('http://localhost:3000/api/mcp/rpc', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('a2a/jsonrpc：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/a2a/jsonrpc/route')
    const res = await POST(rawPost('http://localhost:3000/api/a2a/jsonrpc', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('auth：非法 JSON → 400（而非 500）', async () => {
    const { POST } = await import('@/app/api/auth/route')
    const res = await POST(rawPost('http://localhost:3000/api/auth', 'not-json'))

    expect(res.status).toBe(400)
  })

  it('data/import：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/data/import/route')
    const res = await POST(
      rawPost('http://localhost:3000/api/data/import', 'not-json', { 'x-user-id': 'user-1' })
    )

    expect(res.status).toBe(400)
  })

  it('users：非法 JSON → 400（而非 500）', async () => {
    const { POST } = await import('@/app/api/users/route')
    const res = await POST(
      rawPost('http://localhost:3000/api/users', 'not-json', { 'x-user-id': 'user-1' })
    )

    expect(res.status).toBe(400)
  })

  it('feedback/response：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/feedback/response/route')
    const res = await POST(
      rawPost('http://localhost:3000/api/feedback/response', 'not-json', {
        'x-user-id': 'admin-1',
        'x-user-role': 'admin',
      })
    )

    expect(res.status).toBe(400)
  })

  it('pwa：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/pwa/route')
    const res = await POST(
      rawPost('http://localhost:3000/api/pwa?action=subscribe', 'not-json')
    )

    expect(res.status).toBe(400)
  })

  it('email：非法 JSON → 400', async () => {
    const { POST } = await import('@/app/api/email/route')
    const res = await POST(rawPost('http://localhost:3000/api/email', 'not-json'))

    expect(res.status).toBe(400)
  })
})

describe('R323-C：正常 body 不回归', () => {
  it('reports：正常 body 仍走既有成功/校验路径（非 400-非法 JSON）', async () => {
    const { POST } = await import('@/app/api/reports/route')
    const res = await POST(
      jsonPost('http://localhost:3000/api/reports', { type: 'summary', timeRange: 'week' })
    )

    expect(res.status).not.toBe(500)
  })

  it('performance/cache：正常 body 仍为 200', async () => {
    const { POST } = await import('@/app/api/performance/cache/route')
    const res = await POST(jsonPost('http://localhost:3000/api/performance/cache', { items: [] }))

    expect(res.status).toBe(200)
  })

  it('mcp/rpc：合法 JSON-RPC 请求仍为 200', async () => {
    const { POST } = await import('@/app/api/mcp/rpc/route')
    const res = await POST(
      jsonPost('http://localhost:3000/api/mcp/rpc', {
        jsonrpc: '2.0',
        method: 'tools/list',
        id: 1,
      })
    )

    expect(res.status).toBe(200)
  })
})
