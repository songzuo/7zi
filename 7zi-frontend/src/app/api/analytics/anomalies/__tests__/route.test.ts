/**
 * Analytics Anomalies API Tests — GET /api/analytics/anomalies
 *
 * 契约摘要（读 src/app/api/analytics/anomalies/route.ts 得到）：
 * - 鉴权：authenticateJWT(request)；未认证 → createUnauthorizedError('Authentication required')
 *   → 401 { success:false, error:{ type:'UNAUTHORIZED', message:'Authentication required' } }
 * - query：startDate / endDate（缺省为 undefined），原样透传给 analyticsService.getAllMetrics
 * - 成功 → 200 { success:true, data:<anomalies 数组>, timestamp }
 *   - anomalies 每项：{ timestamp, type:'performance'|'error'|'resource',
 *     severity:'low'|'medium'|'high'|'critical', message, value, threshold }
 * - service 抛错 → withErrorHandling 兜底 → 500 INTERNAL_ERROR
 *
 * Mock 策略：mock '@/lib/auth/api-auth'（按 x-mock-user-id 判定鉴权）与
 * '@/lib/analytics/service'（可控 getAllMetrics）。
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

const getAllMetrics = vi.fn()

vi.mock('@/lib/analytics/service', () => ({
  analyticsService: {
    getAllMetrics: (...args: unknown[]) => getAllMetrics(...args),
  },
}))

import { GET } from '../route'

const ANOMALIES = [
  {
    timestamp: '2026-01-01T00:00:00.000Z',
    type: 'performance',
    severity: 'high',
    message: '执行耗时异常',
    value: 9999,
    threshold: 3000,
  },
  {
    timestamp: '2026-01-02T00:00:00.000Z',
    type: 'error',
    severity: 'low',
    message: '失败率略高',
    value: 12,
    threshold: 10,
  },
]

function anomaliesReq(query = '', headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000/api/analytics/anomalies${query}`, { headers })
}

beforeEach(() => {
  vi.clearAllMocks()
  getAllMetrics.mockResolvedValue({
    overview: {},
    workflowTrends: [],
    nodePerformance: [],
    resourceUsage: [],
    anomalies: ANOMALIES,
  })
})

describe('Analytics Anomalies API - GET /api/analytics/anomalies', () => {
  // ---------------- 成功路径 ----------------
  it('已认证用户应返回 200 且 success=true', async () => {
    const response = await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('data 应为 anomalies 数组', async () => {
    const response = await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data).toHaveLength(2)
  })

  it('每个 anomaly 应含 timestamp/type/severity/message/value/threshold', async () => {
    const response = await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()
    const anomaly = data.data[0]

    expect(typeof anomaly.timestamp).toBe('string')
    expect(['performance', 'error', 'resource']).toContain(anomaly.type)
    expect(['low', 'medium', 'high', 'critical']).toContain(anomaly.severity)
    expect(typeof anomaly.message).toBe('string')
    expect(typeof anomaly.value).toBe('number')
    expect(typeof anomaly.threshold).toBe('number')
  })

  it('成功响应应带 timestamp', async () => {
    const response = await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(typeof data.timestamp).toBe('string')
  })

  it('应调用一次 analyticsService.getAllMetrics', async () => {
    await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))

    expect(getAllMetrics).toHaveBeenCalledTimes(1)
  })

  it('startDate/endDate 应透传给 service', async () => {
    await GET(
      anomaliesReq('?startDate=2026-01-01&endDate=2026-01-31', { 'x-mock-user-id': 'user-1' })
    )

    expect(getAllMetrics).toHaveBeenCalledWith({
      startDate: '2026-01-01',
      endDate: '2026-01-31',
    })
  })

  it('缺省 startDate/endDate 时应传 undefined', async () => {
    await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))

    expect(getAllMetrics).toHaveBeenCalledWith({
      startDate: undefined,
      endDate: undefined,
    })
  })

  // ---------------- 鉴权路径 ----------------
  it('未认证应返回 401 UNAUTHORIZED', async () => {
    const response = await GET(anomaliesReq())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('UNAUTHORIZED')
    expect(data.error.message).toBe('Authentication required')
  })

  it('未认证时不应调用 service', async () => {
    await GET(anomaliesReq())

    expect(getAllMetrics).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('service 抛错时应返回 500 INTERNAL_ERROR', async () => {
    getAllMetrics.mockRejectedValue(new Error('analytics down'))

    const response = await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('无异常时应返回空数组而非报错', async () => {
    getAllMetrics.mockResolvedValue({ anomalies: [] })

    const response = await GET(anomaliesReq('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data).toEqual([])
  })

  it('非法日期字符串应原样透传而非 400', async () => {
    await GET(
      anomaliesReq('?startDate=not-a-date&endDate=2026-13-99', { 'x-mock-user-id': 'user-1' })
    )

    expect(getAllMetrics).toHaveBeenCalledWith({
      startDate: 'not-a-date',
      endDate: '2026-13-99',
    })
  })

  it('只带 startDate 时 endDate 应为 undefined', async () => {
    await GET(anomaliesReq('?startDate=2026-01-01', { 'x-mock-user-id': 'user-1' }))

    expect(getAllMetrics).toHaveBeenCalledWith({
      startDate: '2026-01-01',
      endDate: undefined,
    })
  })

  it('携带无关 query 参数不应影响结果', async () => {
    const response = await GET(
      anomaliesReq('?foo=bar', { 'x-mock-user-id': 'user-1' })
    )

    expect(response.status).toBe(200)
  })
})
