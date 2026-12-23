/**
 * Analytics Overview API Tests — GET /api/analytics/overview
 *
 * 契约摘要（读 src/app/api/analytics/overview/route.ts 得到）：
 * - 鉴权：authenticateJWT(request)；未认证 → createUnauthorizedError('Authentication required')
 *   → 401 { success:false, error:{ type:'UNAUTHORIZED', message:'Authentication required', timestamp } }
 * - 成功：createSuccessResponse(metrics) → 200 { success:true, data:<OverviewMetrics>, timestamp }
 * - 异常 → createErrorResponse(error, 500) → 500 INTERNAL_ERROR
 *
 * Mock 策略：mock '@/lib/auth/api-auth' 与 '@/lib/analytics/service'
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getOverviewMetrics = vi.fn()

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
    getOverviewMetrics: (...args: unknown[]) => getOverviewMetrics(...args),
  },
}))

import { GET } from '../route'

const OVERVIEW = {
  totalWorkflows: 12,
  totalExecutions: 340,
  successRate: 98.5,
  avgExecutionTime: 1200,
  activeWorkflows: 4,
}

function overviewReq(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/analytics/overview', { headers })
}

describe('Analytics Overview API - GET /api/analytics/overview', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getOverviewMetrics.mockResolvedValue(OVERVIEW)
  })

  // ---------------- 成功路径 ----------------
  it('已认证用户应返回 200 且 success=true', async () => {
    const response = await GET(overviewReq({ 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应把指标放在 data 中并带 timestamp', async () => {
    const response = await GET(overviewReq({ 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(data.data.totalWorkflows).toBe(12)
    expect(data.data.successRate).toBe(98.5)
    expect(typeof data.timestamp).toBe('string')
  })

  it('应调用一次 analyticsService.getOverviewMetrics', async () => {
    await GET(overviewReq({ 'x-mock-user-id': 'user-1' }))

    expect(getOverviewMetrics).toHaveBeenCalledTimes(1)
  })

  // ---------------- 鉴权路径 ----------------
  it('未认证应返回 401 UNAUTHORIZED', async () => {
    const response = await GET(overviewReq())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('UNAUTHORIZED')
    expect(data.error.message).toBe('Authentication required')
  })

  it('未认证时不应调用 service', async () => {
    await GET(overviewReq())

    expect(getOverviewMetrics).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('service 返回空对象时应原样返回', async () => {
    getOverviewMetrics.mockResolvedValue({})

    const response = await GET(overviewReq({ 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data).toEqual({})
  })

  it('service 抛错时应返回 500 INTERNAL_ERROR', async () => {
    getOverviewMetrics.mockRejectedValue(new Error('analytics down'))

    const response = await GET(overviewReq({ 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('service 返回非对象（null）时应仍返回 200 且 data 为 null', async () => {
    getOverviewMetrics.mockResolvedValue(null)

    const response = await GET(overviewReq({ 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data).toBeNull()
  })

  it('携带无关 query 参数不应影响结果', async () => {
    const request = new NextRequest(
      'http://localhost:3000/api/analytics/overview?foo=bar',
      { headers: { 'x-mock-user-id': 'user-1' } }
    )
    const response = await GET(request)

    expect(response.status).toBe(200)
  })
})
