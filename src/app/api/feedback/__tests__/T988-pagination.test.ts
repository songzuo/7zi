/**
 * T988 — GET /api/feedback 非法 query 参数
 *
 * 覆盖本次迁到 src/lib/api/pagination.ts 的两条路径：
 *  1) 分页参数 page / per_page：非法 -> 回落到默认值（保持原语义：非 400）
 *  2) rating_min / rating_max：非法 -> 视为未提供（NaN / "10abc" 不再进 SQL）
 *
 * 只桩外部边界（数据库 / logger / 错误信封），路由逻辑真跑。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}))

vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({ path: '/api/feedback', method: 'GET' })),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))

vi.mock('@/lib/db/query-optimizations', () => ({
  getOptimizedFeedbackStats: vi.fn(() =>
    Promise.resolve({
      average: 3.5,
      total: 50,
      byStatus: { pending: 10, reviewed: 20, resolved: 20 },
      byType: { bug: 15, feature: 20, improvement: 15 },
    })
  ),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async () => ({
    valid: true,
    payload: { sub: 'admin-1', role: 'admin', roles: ['admin'] },
  })),
}))

const mockDb = {
  get: vi.fn(),
  query: vi.fn(),
  queryRows: vi.fn(),
  exec: vi.fn(),
  prepare: vi.fn(),
  pragma: vi.fn(),
  batch: vi.fn(),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  isInTransaction: vi.fn().mockReturnValue(false),
}

const { getDatabaseAsync } = await import('@/lib/db/index')
const { GET } = await import('../route')

function get(query: string) {
  return new NextRequest(`http://localhost/api/feedback${query}`)
}

/** 取出第二次 queryRows 调用（列表查询）的参数数组 */
function listSqlParams() {
  const calls = mockDb.queryRows.mock.calls
  const listCall = calls.find((c) => String(c[0]).includes('LIMIT ? OFFSET ?'))
  return listCall?.[1] as unknown[] | undefined
}
function allSql() {
  return mockDb.queryRows.mock.calls.map((c) => String(c[0])).join('\n')
}

describe('T988 GET /api/feedback — 非法 query 参数', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDb)
    mockDb.queryRows.mockReturnValueOnce([{ total: 0 }]).mockReturnValueOnce([])
  })

  describe('分页参数非法 -> 回落到默认值（保持原语义，不报 400）', () => {
    const BAD: Array<[string, string]> = [
      ['?page=abc', 'page 非数字'],
      ['?page=10abc', 'page 带尾随垃圾串'],
      ['?page=Infinity', 'page 为 Infinity'],
      ['?page=-Infinity', 'page 为 -Infinity'],
      ['?page=NaN', 'page 为 NaN 字面量'],
      ['?per_page=abc', 'per_page 非数字'],
      ['?per_page=10abc', 'per_page 带尾随垃圾串'],
      ['?per_page=Infinity', 'per_page 为 Infinity'],
      ['?per_page=NaN', 'per_page 为 NaN 字面量'],
      ['?page=abc&per_page=abc', 'page 与 per_page 同时非法'],
    ]

    for (const [query, label] of BAD) {
      it(`200：${label}（${query}）-> 默认 page=1 / per_page=20`, async () => {
        const response = await GET(get(query))
        expect(response.status).toBe(200)
        const body = await response.json()
        expect(body.data.meta.page).toBe(1)
        expect(body.data.meta.per_page).toBe(20)
        // SQL 里不能出现 NaN
        const params = listSqlParams() ?? []
        expect(params.some((p) => typeof p === 'number' && !Number.isFinite(p))).toBe(false)
      })
    }
  })

  it('200：page=0 / per_page=0 回落到默认（保持原语义）', async () => {
    const response = await GET(get('?page=0&per_page=0'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.meta.page).toBe(1)
    expect(body.data.meta.per_page).toBe(20)
  })

  it('200：per_page 超上限 100 时钳制到 100（保持原语义）', async () => {
    const response = await GET(get('?per_page=200'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.meta.per_page).toBe(100)
  })

  it('200：合法 page/per_page 生效', async () => {
    const response = await GET(get('?page=3&per_page=20'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.meta.page).toBe(3)
    expect(body.data.meta.per_page).toBe(20)
  })

  describe('rating 边界参数非法 -> 视为未提供，不进 SQL', () => {
    const BAD: Array<[string, string]> = [
      ['?rating_min=abc', 'rating_min 非数字'],
      ['?rating_min=10abc', 'rating_min 带尾随垃圾串'],
      ['?rating_min=Infinity', 'rating_min 为 Infinity'],
      ['?rating_max=abc', 'rating_max 非数字'],
      ['?rating_max=10abc', 'rating_max 带尾随垃圾串'],
      ['?rating_max=NaN', 'rating_max 为 NaN 字面量'],
    ]

    for (const [query, label] of BAD) {
      it(`200：${label}（${query}）-> 不施加该过滤条件`, async () => {
        const response = await GET(get(query))
        expect(response.status).toBe(200)
        const params = listSqlParams() ?? []
        expect(params.some((p) => typeof p === 'number' && !Number.isFinite(p))).toBe(false)
        // 非法 rating 不应生成 rating 比较条件（count 与 list 两条查询都不应含）
        expect(allSql()).not.toContain('rating >= ?')
        expect(allSql()).not.toContain('rating <= ?')
      })
    }
  })

  it('200：合法 rating_min / rating_max 进 SQL', async () => {
    const response = await GET(get('?rating_min=2&rating_max=5'))
    expect(response.status).toBe(200)
    expect(mockDb.queryRows).toHaveBeenCalledWith(
      expect.stringContaining('rating >= ?'),
      expect.arrayContaining([2])
    )
    expect(mockDb.queryRows).toHaveBeenCalledWith(
      expect.stringContaining('rating <= ?'),
      expect.arrayContaining([5])
    )
  })
})
