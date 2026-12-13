/**
 * T985 — regression tests: /api/search must never leak NaN / illegal
 * pagination values into the response (page/pageSize/results).
 *
 * Before the fix the route used bare parseInt(), so:
 *   limit=abc  -> NaN -> arr.slice(0, NaN) === [] and JSON.stringify(NaN) === null
 *                -> response.page / pageSize became null
 *   limit=0    -> pageSize 0 (inconsistent with search/v2 & search/history)
 *   limit=-5   -> negative slice bound
 *   offset=-1  -> negative slice start
 *   limit=999999 -> unbounded page size
 *   fuzzyThreshold=abc/5/-1 -> NaN / out-of-range threshold
 *
 * The route now uses the shared guards in ../params
 * (parseBoundedIntParam / parseBoundedFloatParam), same as search/v2.
 */

import { GET } from '../route'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: vi.fn(async () => ({ ok: true, user: { userId: 'u-test' } })),
}))

// Captured search options so we can assert what was actually passed down.
const searchState = vi.hoisted(() => ({
  lastOptions: null as { limit?: number; config?: { fuzzyThreshold?: number } } | null,
}))

vi.mock('@/lib/search/advanced-search', () => ({
  getGlobalSearchManager: () => ({
    search: vi.fn(async (_query: string, options: unknown) => {
      searchState.lastOptions = options as {
        limit?: number
        config?: { fuzzyThreshold?: number }
      }
      return [
        {
          item: { type: 'task', id: 'task-1', title: 'T1', status: 'pending', priority: 'high' },
          score: 0.95,
        },
        {
          item: { type: 'task', id: 'task-2', title: 'T2', status: 'completed', priority: 'low' },
          score: 0.85,
        },
      ]
    }),
  }),
}))

vi.mock('@/lib/search/history-manager', () => ({
  getGlobalHistoryManager: () => ({
    add: vi.fn(async () => undefined),
    getRecent: vi.fn(async (limit: number) =>
      Array.from({ length: Math.min(limit, 3) }, (_, i) => ({
        query: `search ${i + 1}`,
        resultCount: 10,
        timestamp: new Date(Date.now() - i * 60000).toISOString(),
      }))
    ),
  }),
}))

vi.mock('@/lib/api/error-handler', () => ({
  createSuccessResponse: vi.fn(data => ({
    json: async () => ({ success: true, data }),
    status: 200,
  })) as unknown as (data: unknown) => Response,
  createErrorResponse: vi.fn(error => ({
    json: async () => ({ success: false, error: error.message }),
    status: 500,
  })) as unknown as (error: Error) => Response,
}))

vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}))

async function callSearch(query: string) {
  const request = new NextRequest(`http://localhost/api/search?${query}`, { method: 'GET' })
  const response = await GET(request)
  const body = await response.json()
  return { response, body }
}

describe('T985 /api/search 分页参数守卫', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    searchState.lastOptions = null
  })

  describe('非法参数不得产生 NaN/null', () => {
    it('limit=abc 时 page/pageSize 必须是数字而不是 null', async () => {
      const { body } = await callSearch('q=test&limit=abc')

      expect(body.success).toBe(true)
      expect(body.data.page).toBeTypeOf('number')
      expect(body.data.pageSize).toBeTypeOf('number')
      expect(body.data.pageSize).toBe(50)
      expect(body.data.page).toBe(1)
      expect(searchState.lastOptions?.limit).toBe(50)
    })

    it('offset=abc 时 page/pageSize 必须是数字而不是 null', async () => {
      const { body } = await callSearch('q=test&offset=abc')

      expect(body.data.page).toBeTypeOf('number')
      expect(body.data.pageSize).toBeTypeOf('number')
      expect(body.data.pageSize).toBe(50)
      expect(body.data.page).toBe(1)
    })

    it('limit=abc&offset=abc 同时非法时 page/pageSize 仍为数字', async () => {
      const { body } = await callSearch('q=test&limit=abc&offset=abc')

      expect(body.data.page).toBeTypeOf('number')
      expect(body.data.pageSize).toBeTypeOf('number')
      expect(body.data.page).toBe(1)
      expect(body.data.pageSize).toBe(50)
      expect(Number.isNaN(body.data.page)).toBe(false)
      expect(Number.isNaN(body.data.pageSize)).toBe(false)
      expect(body.data.page).not.toBeNull()
      expect(body.data.pageSize).not.toBeNull()
    })

    it('空串 limit/offset 回落到默认值', async () => {
      const { body } = await callSearch('q=test&limit=&offset=')

      expect(body.data.pageSize).toBe(50)
      expect(body.data.page).toBe(1)
    })

    it('带尾随垃圾的 limit ("10abc") 视为非法并回落默认值', async () => {
      const { body } = await callSearch('q=test&limit=10abc')

      expect(body.data.pageSize).toBe(50)
    })
  })

  describe('越界值被钳制', () => {
    it('limit=0 被钳到下界 1', async () => {
      const { body } = await callSearch('q=test&limit=0')

      expect(body.data.pageSize).toBe(1)
      expect(body.data.page).toBe(1)
      expect(searchState.lastOptions?.limit).toBe(1)
    })

    it('limit=-5 被钳到下界 1', async () => {
      const { body } = await callSearch('q=test&limit=-5')

      expect(body.data.pageSize).toBe(1)
      expect(searchState.lastOptions?.limit).toBe(1)
    })

    it('offset=-1 被钳到下界 0', async () => {
      const { body } = await callSearch('q=test&offset=-1')

      expect(body.data.page).toBe(1)
      expect(body.data.pageSize).toBe(50)
    })

    it('limit=999999 被钳到上界 1000', async () => {
      const { body } = await callSearch('q=test&limit=999999')

      expect(body.data.pageSize).toBe(1000)
      expect(searchState.lastOptions?.limit).toBe(1000)
    })

    it('offset=999999 被钳到上界 1000', async () => {
      const { body } = await callSearch('q=test&offset=999999')

      expect(body.data.page).toBeTypeOf('number')
      expect(body.data.pageSize).toBeTypeOf('number')
      expect(body.data.results.length).toBe(0)
    })
  })

  describe('fuzzyThreshold 守卫', () => {
    it('fuzzyThreshold=abc 回落到默认 0.3', async () => {
      await callSearch('q=test&fuzzyThreshold=abc')

      expect(searchState.lastOptions?.config?.fuzzyThreshold).toBe(0.3)
    })

    it('fuzzyThreshold=5 被钳到上界 1', async () => {
      await callSearch('q=test&fuzzyThreshold=5')

      expect(searchState.lastOptions?.config?.fuzzyThreshold).toBe(1)
    })

    it('fuzzyThreshold=-1 被钳到下界 0', async () => {
      await callSearch('q=test&fuzzyThreshold=-1')

      expect(searchState.lastOptions?.config?.fuzzyThreshold).toBe(0)
    })

    it('fuzzyThreshold 缺省时为 0.3', async () => {
      await callSearch('q=test')

      expect(searchState.lastOptions?.config?.fuzzyThreshold).toBe(0.3)
    })
  })

  describe('响应契约保持不变', () => {
    it('响应字段名与结构保持 results/total/page/pageSize/hasMore', async () => {
      const { body } = await callSearch('q=test&limit=10&offset=0')

      expect(Object.keys(body.data).sort()).toEqual(
        ['hasMore', 'page', 'pageSize', 'results', 'total'].sort()
      )
      expect(body.data.total).toBe(2)
      expect(body.data.page).toBe(1)
      expect(body.data.pageSize).toBe(10)
      expect(body.data.hasMore).toBe(false)
    })
  })
})
