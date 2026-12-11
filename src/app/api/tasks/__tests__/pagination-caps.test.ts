/**
 * @fileoverview T638 GET /api/tasks 分页上限边界测试
 * @description 覆盖 tasks 路由 GET 的 page/limit 清洗口径
 *              （默认 limit=20、上限 100，page 下限 1）：
 *              - limit 超上限 / 恰上限 / 刚低于上限；
 *              - limit=0、负数、非数字字符串的回落行为（T638 新增非有限值守卫）；
 *              - page=0、负数、非数字、越界页的回落行为。
 *              用参数捕获型 mock DB：断言真正传给 SQL 的 LIMIT/OFFSET，
 *              以及响应体里回显的 page/limit/totalPages 计算。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '../route'
import { getDatabase } from '@/lib/db'

vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(),
}))

vi.mock('@/lib/logger', async importOriginal => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    default: {
      ...(actual.default as object),
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
    },
  }
})

vi.mock('@/lib/errors', async importOriginal => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    createAppError: vi.fn(),
    formatErrorMessage: vi.fn((error: unknown) =>
      error instanceof Error ? error.message : String(error)
    ),
  }
})

vi.mock('@/middleware/auth', () => ({
  withAuth: vi.fn((request: unknown, handler: (r: unknown, u: string) => unknown) => {
    // Simulate authenticated user
    return handler(request, 'user-123')
  }),
}))

const TOTAL = 250

describe('T638 GET /api/tasks 分页上限边界', () => {
  let prepareCalls: Array<{ sql: string; params: unknown[] }>
  let mockDb: { exec: ReturnType<typeof vi.fn>; prepare: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    prepareCalls = []
    mockDb = {
      exec: vi.fn(),
      prepare: vi.fn((sql: string) => ({
        get: vi.fn(() => ({ total: TOTAL })),
        all: vi.fn((...params: unknown[]) => {
          prepareCalls.push({ sql, params })
          return []
        }),
        run: vi.fn(),
      })),
    }
    ;(getDatabase as unknown as ReturnType<typeof vi.fn>).mockReturnValue(mockDb)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  async function getJson(query: string) {
    const request = new NextRequest(`http://localhost:3000/api/tasks?${query}`)
    const response = await GET(request)
    return { response, data: await response.json() }
  }

  /** 取最后一次数据查询绑定的 [LIMIT, OFFSET] */
  function lastLimitOffset(): unknown[] {
    const call = prepareCalls[prepareCalls.length - 1]
    return call.params.slice(-2)
  }

  it('缺省参数：默认 limit=20、page=1，OFFSET=0', async () => {
    const { response, data } = await getJson('')
    expect(response.status).toBe(200)
    expect(data.data.page).toBe(1)
    expect(data.data.limit).toBe(20)
    expect(lastLimitOffset()).toEqual([20, 0])
    expect(data.data.totalPages).toBe(13) // ceil(250/20)
  })

  it('limit=100（上限值本身）原样生效', async () => {
    const { data } = await getJson('limit=100')
    expect(data.data.limit).toBe(100)
    expect(lastLimitOffset()).toEqual([100, 0])
  })

  it('limit=101 / limit=200 超上限被截断到 100', async () => {
    expect((await getJson('limit=101')).data.data.limit).toBe(100)
    expect((await getJson('limit=200')).data.data.limit).toBe(100)
    expect(lastLimitOffset()).toEqual([100, 0])
  })

  it('limit=1 是合法下界', async () => {
    const { data } = await getJson('limit=1')
    expect(data.data.limit).toBe(1)
    expect(data.data.totalPages).toBe(250)
  })

  it('limit=0 / 负数被规整到至少 1', async () => {
    expect((await getJson('limit=0')).data.data.limit).toBe(1)
    expect((await getJson('limit=-5')).data.data.limit).toBe(1)
  })

  it('limit=abc（非数字）回落默认 20，且不把 NaN 传给 LIMIT', async () => {
    const { response, data } = await getJson('limit=abc')
    expect(response.status).toBe(200)
    expect(data.data.limit).toBe(20)
    expect(lastLimitOffset()).toEqual([20, 0])
  })

  it('page=abc（非数字）回落到第 1 页，且不把 NaN 传给 OFFSET', async () => {
    const { response, data } = await getJson('page=abc&limit=10')
    expect(response.status).toBe(200)
    expect(data.data.page).toBe(1)
    expect(lastLimitOffset()).toEqual([10, 0])
  })

  it('page=0 / 负数被规整到第 1 页', async () => {
    expect((await getJson('page=0')).data.data.page).toBe(1)
    expect((await getJson('page=-3')).data.data.page).toBe(1)
    expect(lastLimitOffset()).toEqual([20, 0])
  })

  it('page=2&limit=100：OFFSET=(2-1)*100=100，totalPages/hasNextPage 口径正确', async () => {
    const { data } = await getJson('page=2&limit=100')
    expect(data.data.page).toBe(2)
    expect(lastLimitOffset()).toEqual([100, 100])
    expect(data.data.totalPages).toBe(3) // ceil(250/100)
    expect(data.data.hasNextPage).toBe(true)
    expect(data.data.hasPreviousPage).toBe(true)
  })

  it('越界页：page/hasNextPage 口径不报错（空页由真实 DB 返回空数组）', async () => {
    const { response, data } = await getJson('page=99999&limit=20')
    expect(response.status).toBe(200)
    expect(data.data.page).toBe(99999)
    expect(data.data.hasNextPage).toBe(false)
    expect(data.data.hasPreviousPage).toBe(true)
    expect(lastLimitOffset()).toEqual([20, (99999 - 1) * 20])
  })
})
