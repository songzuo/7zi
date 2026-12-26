/**
 * R327-B 契约测试 —— POST /api/projects 的请求体解析守卫
 *
 * 背景：src/app/api/projects/route.ts 原先直接 `await request.json()`，
 * 本轮收敛到公共 helper `readJsonBody`（@/app/api/_lib/read-json-body，只读不改）。
 *
 * 收敛后的对外契约（与改造前逐条一致）：
 * - 非法 JSON（语法错误 / 空 body）→ 400，底层错误消息 'Invalid JSON'（helper reason = invalid-json）
 * - JSON 合法但不是对象（null / 数组 / 标量）→ 400，底层错误消息 'Invalid request body'（reason = invalid-body）
 * - 鉴权顺序不变：401（未知用户）在 body 解析之前生效；403（无 project:create 权限）
 *   由控制器装饰器在 body 解析之后检查（本轮未改动该顺序）
 * - 成功路径：201 { success: true, data: {...} }（不回归）
 *
 * 说明：createErrorResponse 对普通 Error 会把对外 message 统一改写为
 * 'An internal error occurred'，原始消息仅在 NODE_ENV=development 时以
 * details.originalMessage 暴露。因此本文件以状态码 / success 字段为主断言，
 * 并在 development 环境下额外断言原始文案。
 *
 * Mock 策略：与既有 route.test.ts 一致 —— CSRF 与速率限制直通（vi.mock 会被提升，
 * 对同文件所有测试生效）。
 */

import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'

import { GET, POST } from '../route'

// Mock CSRF middleware to bypass token validation in tests
vi.mock('@/lib/middleware/csrf', () => ({
  withCSRF: (handler: Function) => handler, // Bypass CSRF validation
  generateCSRFToken: vi.fn(),
  getCSRFToken: vi.fn(),
  requiresCSRFProtection: vi.fn(() => false),
  extractCSRFToken: vi.fn(() => ({})),
}))

// Mock rate-limit/limiter with proper class constructor
vi.mock('@/lib/rate-limit/limiter', () => {
  return {
    getClientIP: vi.fn(() => '127.0.0.1'),
    RateLimiter: vi.fn().mockImplementation(() => ({
      checkLimit: vi
        .fn()
        .mockResolvedValue({ allowed: true, remaining: 5, resetTime: Date.now() + 60000 }),
    })),
    formatRateLimitHeaders: vi.fn().mockReturnValue(new Headers()),
  }
})

// Mock api-rate-limit to bypass rate limiting
vi.mock('@/lib/api-rate-limit', () => ({
  withRateLimit: (config: unknown, handler: Function) => handler, // Bypass rate limiting
  RATE_LIMIT_PRESETS: {
    strict: { windowMs: 60000, maxRequests: 5 },
  },
}))

/** 构造 POST 请求（原始 body + 用户 id） */
function postRequest(raw: string, userId = 'user-2') {
  return new NextRequest('http://localhost:3000/api/projects', {
    method: 'POST',
    headers: {
      'x-user-id': userId,
      'Content-Type': 'application/json',
    },
    body: raw,
  })
}

/** 若处于 development 环境，返回底层原始错误消息 */
function originalMessage(data: { error?: { details?: { originalMessage?: string } } }) {
  return data.error?.details?.originalMessage
}

describe('R327-B: POST /api/projects 请求体解析守卫', () => {
  // ---------------- 非法 JSON → 400 ----------------
  it('非法 JSON（语法错误）应返回 400', async () => {
    const response = await POST(postRequest('invalid json'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)

    if (process.env.NODE_ENV === 'development') {
      expect(originalMessage(data)).toBe('Invalid JSON')
    }
  })

  it('非法 JSON（截断的对象字面量）应返回 400', async () => {
    const response = await POST(postRequest('{"name": "x"'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)

    if (process.env.NODE_ENV === 'development') {
      expect(originalMessage(data)).toBe('Invalid JSON')
    }
  })

  it('空 body 应返回 400', async () => {
    const response = await POST(postRequest(''))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)

    if (process.env.NODE_ENV === 'development') {
      expect(originalMessage(data)).toBe('Invalid JSON')
    }
  })

  // ---------------- null / 非对象 → 400 ----------------
  it('JSON null body 应返回 400', async () => {
    const response = await POST(postRequest('null'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)

    if (process.env.NODE_ENV === 'development') {
      expect(originalMessage(data)).toBe('Invalid request body')
    }
  })

  it('JSON 数组 body 应返回 400', async () => {
    const response = await POST(postRequest('[1,2,3]'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)

    if (process.env.NODE_ENV === 'development') {
      expect(originalMessage(data)).toBe('Invalid request body')
    }
  })

  it('JSON 标量 body（字符串）应返回 400', async () => {
    const response = await POST(postRequest('"hello"'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)

    if (process.env.NODE_ENV === 'development') {
      expect(originalMessage(data)).toBe('Invalid request body')
    }
  })

  // ---------------- 鉴权顺序不变 ----------------
  it('未知用户（鉴权失败）应在 body 解析之前返回 401', async () => {
    const response = await POST(postRequest('invalid json', 'non-existent'))
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error?.type).toBe('UNAUTHORIZED')
  })

  it('无 project:create 权限的用户 + 非法 JSON → 400（权限检查在控制器内，晚于 body 解析，与改造前一致）', async () => {
    const response = await POST(postRequest('invalid json', 'user-3'))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('无 project:create 权限的用户 + 合法 body → 403（权限检查语义不回归）', async () => {
    const response = await POST(
      postRequest(JSON.stringify({ name: 'Forbidden Project' }), 'user-3')
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.success).toBe(false)
    expect(data.error?.type).toBe('FORBIDDEN')
  })

  // ---------------- 成功路径不回归 ----------------
  it('合法 body 应返回 201 且创建成功', async () => {
    const response = await POST(
      postRequest(JSON.stringify({ name: 'R327-B Project', description: 'ok' }))
    )
    const data = await response.json()

    expect(response.status).toBe(201)
    expect(data.success).toBe(true)
    expect(data.data.name).toBe('R327-B Project')
    expect(data.data.ownerId).toBe('user-2')
  })

  it('合法 body 缺少 name 仍返回 400（不回归）', async () => {
    const response = await POST(postRequest(JSON.stringify({ description: 'no name' })))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('GET 列表路径不回归', async () => {
    const request = new NextRequest('http://localhost:3000/api/projects', {
      headers: { 'x-user-id': 'user-1' },
    })
    const response = await GET(request)
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })
})
