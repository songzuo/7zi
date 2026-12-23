/**
 * Analytics Nodes API Tests — GET /api/analytics/nodes
 *
 * 契约摘要（读 src/app/api/analytics/nodes/route.ts + src/lib/analytics/types.ts 得到）：
 * - 鉴权：authenticateJWT(request)；未认证 → 401 'Authentication required'
 * - query.workflowId 缺省 → undefined（全部节点）
 * - 成功 → 200 { success:true, data: NodePerformanceData[], timestamp }
 * - NodePerformanceData: { nodeType, avgExecutionTime, successRate, p50, p95, p99, errorTypes }
 *
 * Mock 策略：mock '@/lib/auth/api-auth'（按 x-mock-user-id 判定鉴权）；
 * analyticsService 走真实实现（数据为内存生成的确定性 mock 数据，不触网/不落库）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth/api-auth', () => ({
  authenticateJWT: vi.fn(async (request: NextRequest) => {
    const userId = request.headers.get('x-mock-user-id')
    if (!userId) {
      return { authenticated: false, error: 'No JWT token provided' }
    }
    return { authenticated: true, userId, role: 'user', authMethod: 'jwt' }
  }),
}))

import { GET } from '../route'

function nodesGet(query = '', headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000/api/analytics/nodes${query}`, { headers })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Analytics Nodes API - GET /api/analytics/nodes', () => {
  // ---------------- 成功路径 ----------------
  it('已认证用户应返回 200 且 success=true', async () => {
    const response = await GET(nodesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('data 应为节点性能数组', async () => {
    const response = await GET(nodesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data.length).toBeGreaterThan(0)
  })

  it('每个节点应含 nodeType/avgExecutionTime/successRate/p50/p95/p99/errorTypes', async () => {
    const response = await GET(nodesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()
    const node = data.data[0]

    expect(typeof node.nodeType).toBe('string')
    expect(typeof node.avgExecutionTime).toBe('number')
    expect(typeof node.successRate).toBe('number')
    expect(typeof node.p50).toBe('number')
    expect(typeof node.p95).toBe('number')
    expect(typeof node.p99).toBe('number')
    expect(typeof node.errorTypes).toBe('object')
  })

  it('应返回 timestamp 字段（ISO 字符串）', async () => {
    const response = await GET(nodesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(typeof data.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(data.timestamp))).toBe(false)
  })

  it('带 workflowId 参数应仍返回 200', async () => {
    const response = await GET(
      nodesGet('?workflowId=wf-1', { 'x-mock-user-id': 'user-1' })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data)).toBe(true)
  })

  // ---------------- 鉴权路径 ----------------
  it('缺 Bearer / 缺 auth-token 应返回 401 而非 500', async () => {
    const response = await GET(nodesGet())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error.message).toBe('Authentication required')
  })

  // ---------------- 边界值 ----------------
  it('空 workflowId 参数应回落为全部节点', async () => {
    const response = await GET(
      nodesGet('?workflowId=', { 'x-mock-user-id': 'user-1' })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.length).toBeGreaterThan(0)
  })

  it('超长 workflowId 不应产生未捕获异常', async () => {
    const response = await GET(
      nodesGet(`?workflowId=${'x'.repeat(5000)}`, { 'x-mock-user-id': 'user-1' })
    )

    expect(response.status).toBe(200)
  })
})
