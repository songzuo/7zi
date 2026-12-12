/**
 * POST /api/feedback 限流回归测试（安全报告 #5）。
 * 公开匿名提交原无限流；现经 withRateLimit 按 IP 每分钟 20 次，
 * 超限应在进入 handler（写库/反垃圾）之前返回 429。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/db/index', () => ({ getDatabaseAsync: vi.fn() }))
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))
vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({})),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))
vi.mock('@/lib/feedback/anti-spam', () => ({
  detectSpam: vi.fn(async () => ({ is_spam: false, score: 0 })),
}))
vi.mock('@/lib/db/query-optimizations', () => ({
  getOptimizedFeedbackStats: vi.fn(async () => ({})),
}))
vi.mock('@/lib/auth/jwt', () => ({ verify: vi.fn() }))
vi.mock('@/lib/api/optional-auth', () => ({
  resolveOptionalAuth: vi.fn(async () => ({ userId: null })),
}))

import { POST } from '../route'
import { getDatabaseAsync } from '@/lib/db/index'

const mDb = vi.mocked(getDatabaseAsync)
const db = { queryRows: vi.fn(), exec: vi.fn() }

const VALID_BODY = {
  type: 'bug',
  rating: 5,
  title: '限流测试反馈',
  description: '用于验证 POST /api/feedback 的 IP 限流行为',
}

function postReq(ip: string) {
  return new NextRequest('http://localhost/api/feedback', {
    method: 'POST',
    body: JSON.stringify(VALID_BODY),
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': ip,
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mDb.mockResolvedValue(db as never)
  db.exec.mockReset()
  db.queryRows.mockReset()
  // handler 尾部回读新反馈行
  db.queryRows.mockReturnValue([{ id: 'fb-new', metadata: null }])
})

describe('POST /api/feedback 限流', () => {
  it('同一 IP 每分钟第 21 次提交返回 429，且不执行 handler 写库', async () => {
    const ip = '203.0.113.77'
    // 前 20 次应放行（mock 回读行存在 → 200）
    for (let i = 0; i < 20; i++) {
      const res = await POST(postReq(ip))
      expect(res.status).toBe(200)
    }
    const execAfter20 = db.exec.mock.calls.length
    expect(execAfter20).toBe(20)

    const limited = await POST(postReq(ip))
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBeTruthy()
    // 超限请求未进入 handler：没有新增 INSERT
    expect(db.exec.mock.calls.length).toBe(execAfter20)
  })

  it('不同 IP 互不干扰：另一 IP 的首次提交仍放行', async () => {
    const ipA = '203.0.113.78'
    const ipB = '203.0.113.79'
    for (let i = 0; i < 20; i++) {
      expect((await POST(postReq(ipA))).status).toBe(200)
    }
    expect((await POST(postReq(ipA))).status).toBe(429)
    expect((await POST(postReq(ipB))).status).toBe(200)
  })
})
