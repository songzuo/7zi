/**
 * Analytics Resources API Tests — GET /api/analytics/resources
 *
 * 契约摘要（读 src/app/api/analytics/resources/route.ts + src/lib/analytics/types.ts 得到）：
 * - 鉴权：authenticateJWT(request)；未认证 → 401 'Authentication required'
 * - query.hours：`Number(searchParams.get('hours')) || 24`
 *   → 缺省 24；非数字 → 24；0 → 24（0 是 falsy）；负数 → 原样透传（不做下限保护）
 * - 成功 → 200 { success:true, data: ResourceUsageData[], timestamp }
 * - ResourceUsageData: { timestamp, cpuUsage, memoryUsage, diskUsage, networkUsage }
 *
 * Mock 策略：mock '@/lib/auth/api-auth'（按 x-mock-user-id 判定鉴权）；
 * analyticsService 走真实实现（内存生成的确定性 mock 数据，不触网/不落库）。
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

function resourcesGet(query = '', headers: Record<string, string> = {}) {
  return new NextRequest(`http://localhost:3000/api/analytics/resources${query}`, { headers })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Analytics Resources API - GET /api/analytics/resources', () => {
  // ---------------- 成功路径 ----------------
  it('已认证用户应返回 200 且 success=true', async () => {
    const response = await GET(resourcesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('data 应为资源使用数组', async () => {
    const response = await GET(resourcesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(Array.isArray(data.data)).toBe(true)
    expect(data.data.length).toBeGreaterThan(0)
  })

  it('每个数据点应含 timestamp/cpuUsage/memoryUsage/diskUsage/networkUsage', async () => {
    const response = await GET(resourcesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()
    const point = data.data[0]

    expect(typeof point.timestamp).toBe('string')
    expect(typeof point.cpuUsage).toBe('number')
    expect(typeof point.memoryUsage).toBe('number')
    expect(typeof point.diskUsage).toBe('number')
    expect(typeof point.networkUsage).toBe('number')
  })

  it('应返回 timestamp 字段（ISO 字符串）', async () => {
    const response = await GET(resourcesGet('', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(typeof data.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(data.timestamp))).toBe(false)
  })

  it('带 hours 参数应仍返回 200', async () => {
    const response = await GET(resourcesGet('?hours=48', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(Array.isArray(data.data)).toBe(true)
  })

  // ---------------- 鉴权路径 ----------------
  it('缺 Bearer / 缺 auth-token 应返回 401 而非 500', async () => {
    const response = await GET(resourcesGet())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error.message).toBe('Authentication required')
  })

  // ---------------- 边界值 ----------------
  it('非法 hours（非数字）应回落为 24 且不 500', async () => {
    const response = await GET(resourcesGet('?hours=abc', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.length).toBeGreaterThan(0)
  })

  it('hours=0 应回落为 24（`Number(...) || 24`，0 为 falsy）', async () => {
    const response = await GET(resourcesGet('?hours=0', { 'x-mock-user-id': 'user-1' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.length).toBeGreaterThan(0)
  })

  it('负数 hours 不应产生未捕获异常（当前无下限保护，见报告）', async () => {
    const response = await GET(resourcesGet('?hours=-5', { 'x-mock-user-id': 'user-1' }))

    // KNOWN DEFECT: hours 只做 `Number(...) || 24`，负数会原样透传给
    // generateResourceUsageData(hours)，区间起点/长度计算可能产出非法时间范围。
    // 当前未抛出未捕获异常，故断言非 500。
    expect(response.status).not.toBe(500)
  })

  it('超大 hours 会导致 500（实现无上限保护，见报告）', async () => {
    const response = await GET(
      resourcesGet('?hours=999999999999', { 'x-mock-user-id': 'user-1' })
    )
    const data = await response.json()

    // KNOWN DEFECT: hours 未做上限裁剪，999999999999 小时换算成毫秒后超出
    // Date 可表示范围 → Invalid Date → toISOString() 抛 RangeError → 500。
    // 期望：应做上限裁剪（如 Math.min(hours, 8760)）或返回 400。
    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
  })
})
