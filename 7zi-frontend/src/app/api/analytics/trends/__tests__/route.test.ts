/**
 * Analytics Trends API Tests — GET /api/analytics/trends
 *
 * 契约摘要（读 src/app/api/analytics/trends/route.ts 得到）：
 * - 鉴权：authenticateJWT(request)；未认证 → createUnauthorizedError('Authentication required')
 *   → 401 { success:false, error:{ type:'UNAUTHORIZED', message:'Authentication required', timestamp } }
 * - query 参数：days（Number(...)，非数字/0 → 回落 7）、status（'all' | 'success' | 'failed'，缺省 'all'）
 * - 成功：createSuccessResponse(trends) → 200 { success:true, data: WorkflowTrendData[], timestamp }
 * - 异常 → 500 INTERNAL_ERROR
 *
 * Mock 策略：mock '@/lib/auth/api-auth' 与 '@/lib/analytics/service'
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getWorkflowTrends = vi.fn()

vi.mock('@/lib/auth/api-auth', () => ({
  authenticateJWT: vi.fn(async (request: NextRequest) => {
    const userId = request.headers.get('x-mock-user-id')
    if (!userId) {
      return { authenticated: false, error: 'No JWT token provided' }
    }
    return { authenticated: true, userId, role: 'user', authMethod: 'jwt' }
  }),
}))

vi.mock('@/lib/analytics/service', () => ({
  analyticsService: {
    getWorkflowTrends: (...args: unknown[]) => getWorkflowTrends(...args),
  },
}))

import { GET } from '../route'

const TRENDS = [
  { date: '2026-01-01', total: 10, success: 8, failed: 2, avgDuration: 120 },
]

function trendsReq(query = '', headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000/api/analytics/trends${query}`, { headers })
}

describe('Analytics Trends API - GET /api/analytics/trends', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getWorkflowTrends.mockResolvedValue(TRENDS)
  })

  // ---------------- 成功路径 ----------------
  it('已认证用户应返回 200 且 success=true', async () => {
    const response = await GET(trendsReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应返回趋势数组', async () => {
    const response = await GET(trendsReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data[0].total).toBe(10)
  })

  it('缺省参数应传 days=7 status=all', async () => {
    await GET(trendsReq('', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: 7, status: 'all' })
  })

  it('days=30 应透传', async () => {
    await GET(trendsReq('?days=30', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: 30, status: 'all' })
  })

  it('status=failed 应透传', async () => {
    await GET(trendsReq('?status=failed', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: 7, status: 'failed' })
  })

  // ---------------- 鉴权路径 ----------------
  it('未认证应返回 401 UNAUTHORIZED', async () => {
    const response = await GET(trendsReq())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.error.type).toBe('UNAUTHORIZED')
    expect(data.error.message).toBe('Authentication required')
  })

  it('未认证时不应调用 service', async () => {
    await GET(trendsReq())

    expect(getWorkflowTrends).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('days=abc 应回落为 7', async () => {
    await GET(trendsReq('?days=abc', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: 7, status: 'all' })
  })

  it('days=0 应回落为 7（|| 兜底）', async () => {
    await GET(trendsReq('?days=0', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: 7, status: 'all' })
  })

  it('days=-3 应透传负数（无下限校验）', async () => {
    await GET(trendsReq('?days=-3', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: -3, status: 'all' })
  })

  it('status 任意值都原样透传（无枚举校验）', async () => {
    await GET(trendsReq('?status=bogus', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: 7, status: 'bogus' })
  })

  it('空 status 参数应回落为 all', async () => {
    await GET(trendsReq('?status=', { 'x-mock-user-id': 'user-1' }))

    expect(getWorkflowTrends).toHaveBeenCalledWith({ days: 7, status: 'all' })
  })

  it('service 返回空数组时应返回 200 且 data 为 []', async () => {
    getWorkflowTrends.mockResolvedValue([])

    const response = await GET(trendsReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data).toEqual([])
  })

  it('service 抛错时应返回 500 INTERNAL_ERROR', async () => {
    getWorkflowTrends.mockRejectedValue(new Error('analytics down'))

    const response = await GET(trendsReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })
})
