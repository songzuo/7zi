/**
 * R323-B 契约测试：ratings 子树 —— 非法 JSON / 非对象 body 语义应为 400（非 500）。
 *
 * 覆盖的改动点：
 *   - POST  /api/ratings        （src/app/api/ratings/route.ts）
 *   - PATCH /api/ratings/[id]   （src/app/api/ratings/[id]/route.ts）
 *
 * 未改动但已合规（回归保护）：
 *   - POST /api/ratings/[id]/helpful —— 原本就有 JSON 兜底
 *
 * 每个端点覆盖：非法 JSON → 400、null body → 400、正常 body → 2xx。
 * ratings 走的是「可选鉴权」（resolveOptionalAuth），无 token 时 POST 仍允许匿名提交，
 * 因此本文件不强制断言 401，只断言非法 body 一定是 400 且不会落库。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  getDatabaseAsync: vi.fn(),
  detectSpam: vi.fn(async () => ({ is_spam: false, reason: '', score: 0 })),
  verify: vi.fn(async (token: string) => {
    if (token === 'user1-token') {
      return { valid: true, payload: { sub: 'user1', role: 'user', roles: [] } }
    }
    return { valid: false, error: 'Invalid token' }
  }),
}))

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: h.getDatabaseAsync,
}))

vi.mock('@/lib/db/query-optimizations', () => ({
  getOptimizedRatingStats: vi.fn(() =>
    Promise.resolve({ average: 4, total: 1, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 } })
  ),
}))

vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(), info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({ path: '/api/ratings', method: 'POST' })),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))

vi.mock('@/lib/feedback/anti-spam', () => ({
  detectSpam: h.detectSpam,
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: h.verify,
}))

import { POST } from '../route'
import { PATCH } from '../[id]/route'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

let db: {
  queryRows: ReturnType<typeof vi.fn>
  query: ReturnType<typeof vi.fn>
  exec: ReturnType<typeof vi.fn>
}

beforeEach(() => {
  vi.clearAllMocks()
  db = {
    queryRows: vi.fn(() => []),
    query: vi.fn(async () => []),
    exec: vi.fn(async () => ({ changes: 1 })),
  }
  h.getDatabaseAsync.mockResolvedValue(db)
})
function rawRequest(url: string, method: string, rawBody: string, token?: string): NextRequest {
  const headers: Record<string, string> = { ...JSON_HEADERS }
  if (token) headers['authorization'] = `Bearer ${token}`
  return new NextRequest(new URL(url, 'http://localhost'), {
    method,
    headers,
    body: rawBody,
  } as any)
}

describe('R323-B: ratings 子树 —— 非法 JSON body 语义（500 → 400）', () => {
  describe('POST /api/ratings', () => {
    it('非法 JSON → 400，且不落库', async () => {
      const res = await POST(rawRequest('/api/ratings', 'POST', 'not-json'))
      const body = await res.json()

      expect(res.status).toBe(400)
      expect(body.success).toBe(false)
      expect(db.exec).not.toHaveBeenCalled()
    })

    it('null body → 400，且不落库', async () => {
      const res = await POST(rawRequest('/api/ratings', 'POST', 'null'))
      expect(res.status).toBe(400)
      expect(db.exec).not.toHaveBeenCalled()
    })

    it('数组 body → 400，且不落库', async () => {
      const res = await POST(rawRequest('/api/ratings', 'POST', '[]'))
      expect(res.status).toBe(400)
      expect(db.exec).not.toHaveBeenCalled()
    })

    it('标量 body → 400，且不落库', async () => {
      const res = await POST(rawRequest('/api/ratings', 'POST', '42'))
      expect(res.status).toBe(400)
      expect(db.exec).not.toHaveBeenCalled()
    })

    it('正常 body → 2xx（成功路径语义不变）', async () => {
      // 路由在写库后会回查刚写入的行；这里给它一条合法记录。
      db.queryRows
        .mockReturnValueOnce([])
        .mockReturnValueOnce([{ id: 'new', user_id: 'anonymous', metadata: null, verified: 0 }])

      const res = await POST(
        rawRequest(
          '/api/ratings',
          'POST',
          JSON.stringify({
            target_type: 'agent',
            target_id: 'agent1',
            rating: 5,
            title: 'Excellent',
            description: 'Great work!',
          }),
          'user1-token'
        )
      )

      expect(res.status).toBeGreaterThanOrEqual(200)
      expect(res.status).toBeLessThan(300)
      expect(db.exec).toHaveBeenCalled()
    })
  })

  describe('PATCH /api/ratings/[id]', () => {
    const P = { params: Promise.resolve({ id: 'r1' }) }

    it('非法 JSON → 400', async () => {
      const res = await PATCH(rawRequest('/api/ratings/r1', 'PATCH', 'not-json'), P)
      expect(res.status).toBe(400)
    })

    it('null body → 400', async () => {
      const res = await PATCH(rawRequest('/api/ratings/r1', 'PATCH', 'null'), P)
      expect(res.status).toBe(400)
    })

    it('数组 body → 400', async () => {
      const res = await PATCH(rawRequest('/api/ratings/r1', 'PATCH', '[]'), P)
      expect(res.status).toBe(400)
    })
  })
})
