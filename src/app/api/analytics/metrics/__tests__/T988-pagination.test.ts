/**
 * T988 — GET /api/analytics/metrics 非法分页 query 参数 -> 400
 *
 * 该端点原有语义：非法分页参数返回 400（createValidationError）。
 * T988 把它迁到 src/lib/api/pagination.ts 的 parseIntParamStrict：
 *  - 非数字 / 尾随垃圾串（"10abc"）/ ±Infinity / 小数 -> NaN -> 400
 *  - 缺失 / 空串 -> 默认值（page=1 / limit=100）-> 200
 *  - 越界（page<1 / limit<1 / limit>1000）-> 400（行为不变）
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { mockQueryRows } = vi.hoisted(() => ({
  mockQueryRows: vi.fn(() => []),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
  },
}))

vi.mock('@/lib/db/connection', () => ({
  getDatabase: () => ({
    queryRows: (...args: unknown[]) => mockQueryRows(...args),
  }),
}))

vi.mock('@/lib/cache/CacheManager', () => ({
  getCacheManager: () => ({
    get: vi.fn(() => null),
    set: vi.fn(),
    invalidate: vi.fn(),
    clear: vi.fn(),
    getHitRate: vi.fn(() => 0),
    getStats: vi.fn(() => ({ hits: 0, misses: 0, size: 0, hitRate: 0 })),
  }),
  CachePresets: { LONG: 300 },
}))

import { GET } from '../route'

function get(query: string) {
  return new NextRequest(`http://localhost/api/analytics/metrics${query}`)
}

describe('T988 GET /api/analytics/metrics — 非法分页参数', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockQueryRows.mockReturnValue([])
  })
  afterEach(() => {
    vi.clearAllMocks()
  })

  const BAD_QUERIES: Array<[string, string]> = [
    ['page=abc', 'page 为非数字字符串'],
    ['page=10abc', 'page 带尾随垃圾串（原 parseInt 会截成 10 放行）'],
    ['page=Infinity', 'page 为 Infinity'],
    ['page=-Infinity', 'page 为 -Infinity'],
    ['page=NaN', 'page 为 NaN 字面量'],
    ['limit=abc', 'limit 为非数字字符串'],
    ['limit=10abc', 'limit 带尾随垃圾串'],
    ['limit=Infinity', 'limit 为 Infinity'],
    ['limit=NaN', 'limit 为 NaN 字面量'],
    ['page=abc&limit=abc', 'page 与 limit 同时非法'],
  ]

  for (const [query, label] of BAD_QUERIES) {
    it(`400：${label}（?${query}）`, async () => {
      const response = await GET(get(`?${query}`))
      expect(response.status).toBe(400)
      const body = await response.json()
      expect(JSON.stringify(body)).toContain('Invalid pagination parameters')
    })
  }

  it('400：page=0 越界（行为保持不变）', async () => {
    const response = await GET(get('?page=0'))
    expect(response.status).toBe(400)
  })

  it('400：limit=0 越界（行为保持不变）', async () => {
    const response = await GET(get('?limit=0'))
    expect(response.status).toBe(400)
  })

  it('400：limit=1001 超上限（行为保持不变）', async () => {
    const response = await GET(get('?limit=1001'))
    expect(response.status).toBe(400)
  })

  it('200：缺省 page/limit 走默认值（page=1 / limit=100）', async () => {
    const response = await GET(get(''))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.pagination.page).toBe(1)
    expect(body.data.pagination.limit).toBe(100)
  })

  it('200：空串 page/limit 视为缺省，不报 400', async () => {
    const response = await GET(get('?page=&limit='))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.pagination.page).toBe(1)
    expect(body.data.pagination.limit).toBe(100)
  })

  it('200：小数 page/limit 沿用原语义（向零截断，与旧 parseInt 一致）', async () => {
    // parseIntParamStrict 对合法小数向零截断（与旧 parseInt 语义一致）。
    // page=1.5 -> 1；limit=1.5 -> 1。属于「保持原语义」，不是 400。
    const response = await GET(get('?page=1.5&limit=1.5'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.pagination.page).toBe(1)
    expect(body.data.pagination.limit).toBe(1)
  })

  it('200：合法 page/limit 生效', async () => {
    const response = await GET(get('?page=2&limit=50'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.pagination.page).toBe(2)
    expect(body.data.pagination.limit).toBe(50)
  })
})
