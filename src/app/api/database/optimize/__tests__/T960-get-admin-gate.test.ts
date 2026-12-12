/**
 * T960 — R191-B P2 收口直测：GET /api/database/optimize 必须经管理员门控。
 *
 * 缺陷背景：同文件 POST/PUT 均用 withAdmin，但 GET 直接返回连接池状态、
 * 慢查询与表分析（data.pool / dbAnalysis），无任何鉴权。修复后 GET 与
 * POST/PUT 一致走 withAdmin。
 *
 * 关键坑：全局测试 setup（src/test/vi-mocks.ts）把 middleware-rbac 的
 * withAdmin mock 成无条件放行管理员。证明 GET 真的过门控必须先恢复真实
 * 实现（vi.unmock），否则本测只是在验证 mock。本文件即如此处理：
 * unmock 后断言无凭证/假凭证均拿不到健康载荷。
 */
import { describe, it, expect, vi } from 'vitest'

vi.unmock('@/lib/auth/middleware-rbac')

import { GET } from '../route'
import { createMockNextRequest } from '@/test/utils/mock-request'

describe('T960 GET /api/database/optimize admin gate (R191-B P2)', () => {
  it('rejects unauthenticated GET without leaking pool/dbAnalysis', async () => {
    const request = createMockNextRequest('http://localhost:3000/api/database/optimize')
    const response = await GET(request)
    const body = await response.text()
    expect(response.status).toBeGreaterThanOrEqual(401)
    expect(body).not.toContain('dbAnalysis')
    expect(body).not.toContain('slowQueries')
    expect(body).not.toContain('"pool"')
  })

  it('rejects non-admin bearer token without returning health payload', async () => {
    const request = createMockNextRequest('http://localhost:3000/api/database/optimize', {
      headers: { authorization: 'Bearer not-a-real-admin-token' },
    })
    const response = await GET(request)
    const body = await response.text()
    expect(response.status).not.toBe(200)
    expect(body).not.toContain('dbAnalysis')
  })
})
