/**
 * Feedback Stats API Tests — GET /api/feedback/stats
 *
 * 契约摘要（读 src/app/api/feedback/stats/route.ts 得到）：
 * - 鉴权：读 request header `x-user-role`（缺省 'user'），非 admin → createForbiddenError('需要管理员权限')
 *   → 403 { success:false, error:{ type:'FORBIDDEN', message:'需要管理员权限', timestamp } }
 * - 成功：createSuccessResponse({ stats })
 *   → 200 { success:true, data:{ stats: {...} }, timestamp }
 *   stats 来自 feedbackStorage.getStats()：total / byType / byPriority / byStatus /
 *   averageRating / resolvedPercentage / pendingCount / inProgressCount
 * - 异常 → createErrorResponse → 500 { success:false, error:{ type:'INTERNAL_ERROR', ... } }
 *
 * Mock 策略：mock '@/lib/db/feedback-storage'（沿用 src/app/api/feedback/__tests__/route.test.ts 的风格）
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getStats = vi.fn()

vi.mock('@/lib/db/feedback-storage', () => {
  const mockStorage = {
    initialize: vi.fn(),
    getStats: (...args: unknown[]) => getStats(...args),
  }
  return {
    feedbackStorage: mockStorage,
    FeedbackStorage: vi.fn().mockImplementation(() => mockStorage),
    createIsolatedFeedbackStorage: vi.fn().mockReturnValue(mockStorage),
  }
})

import { GET } from '../route'

const DEFAULT_STATS = {
  total: 10,
  byType: { bug: 4, feature: 3, improvement: 1, complaint: 1, praise: 1, other: 0 },
  byPriority: { low: 2, medium: 3, high: 4, urgent: 1 },
  byStatus: { pending: 5, in_progress: 2, resolved: 2, closed: 1, rejected: 0 },
  averageRating: 4.2,
  resolvedPercentage: 30,
  pendingCount: 5,
  inProgressCount: 2,
}

function statsReq(headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/feedback/stats', { headers })
}

describe('Feedback Stats API - GET /api/feedback/stats', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getStats.mockReturnValue(DEFAULT_STATS)
  })

  // ---------------- 成功路径 ----------------
  it('管理员应返回 200 且 success=true', async () => {
    const response = await GET(statsReq({ 'x-user-role': 'admin' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
  })

  it('应把统计包裹在 data.stats 中', async () => {
    const response = await GET(statsReq({ 'x-user-role': 'admin' }))
    const data = await response.json()

    expect(data.data.stats).toBeDefined()
    expect(data.data.stats.total).toBe(10)
    expect(data.data.stats.byType.bug).toBe(4)
    expect(data.data.stats.averageRating).toBe(4.2)
    expect(data.data.stats.pendingCount).toBe(5)
  })

  it('应带 timestamp 字段', async () => {
    const response = await GET(statsReq({ 'x-user-role': 'admin' }))
    const data = await response.json()

    expect(typeof data.timestamp).toBe('string')
    expect(Number.isNaN(Date.parse(data.timestamp))).toBe(false)
  })

  it('应只调用一次存储层 getStats', async () => {
    await GET(statsReq({ 'x-user-role': 'admin' }))

    expect(getStats).toHaveBeenCalledTimes(1)
  })

  // ---------------- 鉴权路径 ----------------
  it('普通用户应返回 403 FORBIDDEN', async () => {
    const response = await GET(statsReq({ 'x-user-role': 'user' }))
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('FORBIDDEN')
    expect(data.error.message).toBe('需要管理员权限')
  })

  it('未带 x-user-role（缺省 user）应返回 403', async () => {
    const response = await GET(statsReq())
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.type).toBe('FORBIDDEN')
  })

  it('角色大小写不同（Admin）不应通过鉴权', async () => {
    const response = await GET(statsReq({ 'x-user-role': 'Admin' }))
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(getStats).not.toHaveBeenCalled()
  })

  it('鉴权失败时不应读取存储层', async () => {
    await GET(statsReq({ 'x-user-role': 'user' }))

    expect(getStats).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('空统计对象应原样返回', async () => {
    getStats.mockReturnValue({})

    const response = await GET(statsReq({ 'x-user-role': 'admin' }))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.stats).toEqual({})
  })

  it('存储层抛错时应返回 500 INTERNAL_ERROR', async () => {
    getStats.mockImplementation(() => {
      throw new Error('db down')
    })

    const response = await GET(statsReq({ 'x-user-role': 'admin' }))
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  it('x-user-role 为空字符串应按非 admin 处理（403）', async () => {
    const response = await GET(statsReq({ 'x-user-role': '' }))
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error.type).toBe('FORBIDDEN')
  })

  it('额外无关 header 不影响结果', async () => {
    const response = await GET(
      statsReq({ 'x-user-role': 'admin', 'x-user-id': 'admin-1', 'x-user-name': 'Admin' })
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.stats.total).toBe(10)
  })
})
