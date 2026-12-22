/**
 * R306-B — /api/admin/rate-limit/statistics 契约测试
 *
 * 覆盖 GET handler：
 *  - 鉴权门禁（401 / 401 / 401 / 403 / 200）
 *  - 查询参数校验（timeRange 非法 → 400；start+end → 自定义区间；只有 start → 回落默认区间）
 *  - 响应结构（totalRequests / allowedRequests / blockedRequests / blockRate /
 *    topViolators / topPaths / timeSeriesData）
 *
 * 只桩外部边界：JWT 验签（`@/lib/auth/jwt`）、repository 边界
 * （`@/lib/rate-limit-dashboard/database`）、logger（`@/lib/logger`）。
 * **不桩被测路由本身**，也不桩 `@/lib/api/admin-auth` ——
 * 鉴权分流（401 vs 403）由真实实现判定，只把底下的验签换掉。
 *
 * 统计口径由 `repositories.rateLimitEvents.getStatistics(timeRange)` 提供
 * （R306-C 把裸 db SQL 收口进 repository 层），本文件只断言
 * **路由层契约**：参数怎么翻译成时间区间、响应 JSON 长什么样。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { TokenVerifyResult } from '@/lib/auth/jwt'

// ---------------------------------------------------------------------------
// Mocks（只桩模块边界）
// ---------------------------------------------------------------------------

const h = vi.hoisted(() => ({
  mockVerify: vi.fn(),
  mockGetStatistics: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: h.mockVerify,
}))

vi.mock('@/lib/rate-limit-dashboard/database', () => ({
  repositories: {
    rateLimitEvents: {
      getStatistics: h.mockGetStatistics,
    },
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}))

import { GET, OPTIONS } from '../route'

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const URL_STATS = 'http://localhost/api/admin/rate-limit/statistics'
const ADMIN_TOKEN = 'admin.token.value'

type NextRequestInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>

/** 哨兵：显式表示「不带 Authorization 头」 */
const NO_AUTH = Symbol('no-auth')

type AuthArg = string | typeof NO_AUTH

/**
 * 默认带 admin token（大多数用例关心的是参数/响应，不是鉴权）。
 * 要测「缺少 Authorization」就传 NO_AUTH。
 */
function statsReq(
  query?: string,
  auth: AuthArg = `Bearer ${ADMIN_TOKEN}`,
  init?: NextRequestInit,
): NextRequest {
  const headers = new Headers(init?.headers)
  if (auth !== NO_AUTH) headers.set('authorization', auth)
  const url = query ? `${URL_STATS}?${query}` : URL_STATS
  return new NextRequest(url, { ...init, headers })
}

function asAdmin() {
  h.mockVerify.mockResolvedValue({
    valid: true,
    payload: { sub: 'admin-1', email: 'admin@example.com', role: 'admin', roles: ['admin'] },
  } as unknown as TokenVerifyResult)
}

function asNonAdmin() {
  h.mockVerify.mockResolvedValue({
    valid: true,
    payload: { sub: 'user-1', email: 'user@example.com', role: 'user', roles: ['user'] },
  } as unknown as TokenVerifyResult)
}

function asInvalidToken(error = 'Invalid signature') {
  h.mockVerify.mockResolvedValue({ valid: false, error } as unknown as TokenVerifyResult)
}

/** 仓库层返回的完整统计结构（与 `RateLimitStatistics` 类型一致） */
const STATISTICS_FIXTURE = {
  totalRequests: 100,
  allowedRequests: 80,
  blockedRequests: 20,
  blockRate: 0.2,
  topViolators: [
    {
      identifier: '10.0.0.1',
      violations: 60,
      lastViolation: 1700000000000,
      severity: 'medium' as const,
    },
  ],
  topPaths: [
    {
      path: '/api/search',
      requests: 50,
      violations: 10,
      blockRate: 0.2,
    },
  ],
  timeSeriesData: [
    { timestamp: 1700000000000, value: 5, label: '2023-11-14T22:13:20.000Z' },
  ],
}

// ===========================================================================
// 鉴权
// ===========================================================================

describe('GET /api/admin/rate-limit/statistics —— 鉴权', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
    h.mockGetStatistics.mockResolvedValue(STATISTICS_FIXTURE)
  })

  it('缺少 Authorization 头 → 401，且不查询 repository', async () => {
    const res = await GET(statsReq(undefined, NO_AUTH))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.success).toBe(false)
    expect(body.error).toBe('Missing or invalid authorization header')
    expect(h.mockVerify).not.toHaveBeenCalled()
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('Authorization 非 Bearer 前缀 → 401，且不查询 repository', async () => {
    const res = await GET(statsReq(undefined, 'Basic dXNlcjpwYXNz'))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe('Missing or invalid authorization header')
    expect(h.mockVerify).not.toHaveBeenCalled()
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('Bearer 但 token 为空 → 401', async () => {
    const res = await GET(statsReq(undefined, 'Bearer '))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe('Missing or invalid authorization header')
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('伪造 / 验签失败 token → 401，并透传真实错误信息', async () => {
    asInvalidToken('Invalid signature')

    const res = await GET(statsReq(undefined, 'Bearer forged.token.value'))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.success).toBe(false)
    expect(body.error).toBe('Invalid signature')
    expect(h.mockVerify).toHaveBeenCalledWith('forged.token.value')
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('过期 token → 401', async () => {
    asInvalidToken('Token expired')

    const res = await GET(statsReq(undefined, 'Bearer expired.token'))
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe('Token expired')
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('有效 token 但非 admin 角色 → 403，且不查询 repository', async () => {
    asNonAdmin()

    const res = await GET(statsReq(undefined, 'Bearer valid.user.token'))
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.success).toBe(false)
    expect(body.error).toBe('Admin privileges required')
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('admin token → 200', async () => {
    const res = await GET(statsReq(undefined, `Bearer ${ADMIN_TOKEN}`))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
  })

  it('仅凭 roles[] 含 admin 也放行', async () => {
    h.mockVerify.mockResolvedValue({
      valid: true,
      payload: { sub: 'admin-2', role: 'operator', roles: ['operator', 'admin'] },
    } as unknown as TokenVerifyResult)

    const res = await GET(statsReq(undefined, 'Bearer roles.token'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
  })
})

// ===========================================================================
// 参数校验
// ===========================================================================

describe('GET /api/admin/rate-limit/statistics —— 查询参数', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
    h.mockGetStatistics.mockResolvedValue(STATISTICS_FIXTURE)
  })

  it.each(['2h', '1d', '90d', 'abc', ''])('timeRange 非法值（%s）→ 400，且不查询 repository', async (value) => {
    const res = await GET(statsReq(`timeRange=${encodeURIComponent(value)}`))
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('Invalid query parameters')
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('start 非数字 → 400', async () => {
    const res = await GET(statsReq('start=abc&end=1700000000000'))

    expect(res.status).toBe(400)
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('start 为负数 → 400', async () => {
    const res = await GET(statsReq('start=-1&end=1700000000000'))

    expect(res.status).toBe(400)
    expect(h.mockGetStatistics).not.toHaveBeenCalled()
  })

  it('start + end 同时给出 → 使用自定义区间（原样传给 repository）', async () => {
    const start = 1700000000000
    const end = 1700003600000

    const res = await GET(statsReq(`start=${start}&end=${end}`))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(h.mockGetStatistics).toHaveBeenCalledTimes(1)
    expect(h.mockGetStatistics.mock.calls[0][0]).toEqual({ start, end })
    expect(body.success).toBe(true)
  })

  it('start + end 同时给出时，timeRange 被自定义区间覆盖', async () => {
    const start = 1700000000000
    const end = 1700003600000

    await GET(statsReq(`timeRange=1h&start=${start}&end=${end}`))

    expect(h.mockGetStatistics.mock.calls[0][0]).toEqual({ start, end })
  })

  it('只有 start（无 end）→ 回落默认区间（24h），不传半截自定义区间', async () => {
    const before = Date.now()

    await GET(statsReq('start=1700000000000'))

    const range = h.mockGetStatistics.mock.calls[0][0]
    // 默认区间 = now - 24h .. now
    expect(range.start).toBeGreaterThanOrEqual(before - 24 * 60 * 60 * 1000)
    expect(range.end).toBeGreaterThanOrEqual(before)
    expect(range.end - range.start).toBe(24 * 60 * 60 * 1000)
  })

  it('只有 end（无 start）→ 回落默认区间', async () => {
    await GET(statsReq('end=1700003600000'))

    const range = h.mockGetStatistics.mock.calls[0][0]
    expect(range.end - range.start).toBe(24 * 60 * 60 * 1000)
  })

  it.each([
    ['1h', 60 * 60 * 1000],
    ['24h', 24 * 60 * 60 * 1000],
    ['7d', 7 * 24 * 60 * 60 * 1000],
    ['30d', 30 * 24 * 60 * 60 * 1000],
  ])('timeRange=%s → 对应的区间长度', async (value, expected) => {
    await GET(statsReq(`timeRange=${value}`))

    const range = h.mockGetStatistics.mock.calls[0][0]
    expect(range.end - range.start).toBe(expected)
  })

  it('未传 timeRange → 默认 24h 区间', async () => {
    await GET(statsReq())

    const range = h.mockGetStatistics.mock.calls[0][0]
    expect(range.end - range.start).toBe(24 * 60 * 60 * 1000)
  })

  it('未知查询参数被忽略（不导致 400）', async () => {
    const res = await GET(statsReq('foo=bar'))

    expect(res.status).toBe(200)
    expect(h.mockGetStatistics).toHaveBeenCalledTimes(1)
  })
})

// ===========================================================================
// 响应结构
// ===========================================================================

describe('GET /api/admin/rate-limit/statistics —— 响应结构', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asAdmin()
    h.mockGetStatistics.mockResolvedValue(STATISTICS_FIXTURE)
  })

  it('成功响应含 success / data.statistics / timestamp', async () => {
    const res = await GET(statsReq())
    const body = await res.json()

    expect(body.success).toBe(true)
    expect(body.data).toBeDefined()
    expect(body.data.statistics).toBeDefined()
    expect(typeof body.timestamp).toBe('number')
  })

  it('statistics 含 totalRequests / allowedRequests / blockedRequests / blockRate', async () => {
    const res = await GET(statsReq())
    const body = await res.json()
    const stats = body.data.statistics

    expect(stats.totalRequests).toBe(100)
    expect(stats.allowedRequests).toBe(80)
    expect(stats.blockedRequests).toBe(20)
    expect(stats.blockRate).toBe(0.2)
  })

  it('statistics 含 topViolators（identifier / violations / lastViolation / severity）', async () => {
    const res = await GET(statsReq())
    const body = await res.json()
    const violators = body.data.statistics.topViolators

    expect(Array.isArray(violators)).toBe(true)
    expect(violators).toHaveLength(1)
    expect(violators[0]).toEqual({
      identifier: '10.0.0.1',
      violations: 60,
      lastViolation: 1700000000000,
      severity: 'medium',
    })
  })

  it('statistics 含 topPaths（path / requests / violations / blockRate）', async () => {
    const res = await GET(statsReq())
    const body = await res.json()
    const paths = body.data.statistics.topPaths

    expect(Array.isArray(paths)).toBe(true)
    expect(paths[0]).toEqual({
      path: '/api/search',
      requests: 50,
      violations: 10,
      blockRate: 0.2,
    })
  })

  it('statistics 含 timeSeriesData（timestamp / value / label）', async () => {
    const res = await GET(statsReq())
    const body = await res.json()
    const series = body.data.statistics.timeSeriesData

    expect(Array.isArray(series)).toBe(true)
    expect(series[0]).toEqual({
      timestamp: 1700000000000,
      value: 5,
      label: '2023-11-14T22:13:20.000Z',
    })
  })

  it('repository 返回空统计时仍返回 200 与完整结构', async () => {
    h.mockGetStatistics.mockResolvedValue({
      totalRequests: 0,
      allowedRequests: 0,
      blockedRequests: 0,
      blockRate: 0,
      topViolators: [],
      topPaths: [],
      timeSeriesData: [],
    })

    const res = await GET(statsReq())
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.statistics).toEqual({
      totalRequests: 0,
      allowedRequests: 0,
      blockedRequests: 0,
      blockRate: 0,
      topViolators: [],
      topPaths: [],
      timeSeriesData: [],
    })
  })

  it('repository 抛错 → 500（走统一错误响应）', async () => {
    h.mockGetStatistics.mockRejectedValue(new Error('db exploded'))

    const res = await GET(statsReq())
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.success).toBe(false)
    expect(body.error.message).toBe('db exploded')
  })
})

// ===========================================================================
// OPTIONS（CORS）
// ===========================================================================

describe('OPTIONS /api/admin/rate-limit/statistics', () => {
  it('返回 200 与 CORS 允许方法', async () => {
    const res = await OPTIONS()

    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-methods')).toBe('GET, OPTIONS')
    expect(res.headers.get('access-control-allow-headers')).toBe('Content-Type, Authorization')
  })
})
