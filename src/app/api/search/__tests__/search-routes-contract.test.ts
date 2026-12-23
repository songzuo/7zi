/**
 * R305-B — 搜索 API 三路由契约测试
 *
 * 覆盖端点：
 *   GET  /api/search/autocomplete
 *   GET|POST|DELETE /api/search/history
 *   GET|POST /api/search/v2
 *
 * 设计原则：
 * - **只 mock 模块边界**：
 *   - `@/lib/auth/service`（authenticateToken）—— 让**真实的** `requireBearerAuth`
 *     门禁逻辑跑起来；这样 401 分支才有回归价值。
 *     （若 mock 掉 `@/lib/auth/require-bearer` 本身，401 断言将退化成自证。）
 *   - `@/lib/search/advanced-search`、`@/lib/search/history-manager`、
 *     `@/lib/search/unified-search` —— 搜索引擎是外部世界，替换成可断言的假实现。
 *   - `@/lib/logger` —— 静默日志噪音。
 * - **不 mock 被测路由本身**（`../autocomplete/route` 等直接 import 真实实现）。
 * - 断言尽量落在「引擎实际收到的参数」上，而不是只看响应体（防假绿）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  authenticateToken: vi.fn(async (_token: string) => null as unknown),
  search: vi.fn(),
  getRecent: vi.fn(),
  getPopular: vi.fn(),
  getTrending: vi.fn(),
  getByTarget: vi.fn(),
  getAll: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
  clear: vi.fn(),
  getAutocompleteSuggestions: vi.fn(),
}))

// --- 模块边界 mock -------------------------------------------------------

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: mocks.authenticateToken,
}))

vi.mock('@/lib/search/advanced-search', () => ({
  getGlobalSearchManager: () => ({
    getAutocompleteSuggestions: mocks.getAutocompleteSuggestions,
  }),
}))

vi.mock('@/lib/search/history-manager', () => ({
  getGlobalHistoryManager: () => ({
    getRecent: mocks.getRecent,
    getPopular: mocks.getPopular,
    getTrending: mocks.getTrending,
    getByTarget: mocks.getByTarget,
    getAll: mocks.getAll,
    add: mocks.add,
    remove: mocks.remove,
    clear: mocks.clear,
  }),
}))

vi.mock('@/lib/search/unified-search', () => ({
  getGlobalUnifiedSearchManager: () => ({
    search: mocks.search,
  }),
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))

// 被测路由（真实实现，未 mock）
import { GET as autocompleteGET } from '../autocomplete/route'
import { GET as historyGET, POST as historyPOST, DELETE as historyDELETE } from '../history/route'
import { GET as v2GET, POST as v2POST } from '../v2/route'

type AnyObj = Record<string, any>

const VALID_TOKEN = 'valid-token'
const AUTH_HEADERS = { authorization: `Bearer ${VALID_TOKEN}` }

function req(url: string, headers?: Record<string, string>): NextRequest {
  return new NextRequest(url, headers ? { headers } : undefined)
}

function entry(i: number): AnyObj {
  return {
    query: `q${i}`,
    resultCount: 1,
    timestamp: Date.now() - i * 1000,
    target: 'tasks',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.authenticateToken.mockImplementation(async (token: string) =>
    token === VALID_TOKEN
      ? { user: { id: 'u-1' }, context: { userId: 'u-1' } }
      : null,
  )
  mocks.search.mockResolvedValue({
    results: [{ item: { id: '1', type: 'task', title: 'alpha' }, score: 0.9 }],
    pagination: { total: 1, page: 1, pageSize: 50, hasMore: false },
    statistics: { totalResults: 1 },
  })
  mocks.getRecent.mockImplementation(async (limit: number) =>
    Array.from({ length: 5 }, (_, i) => entry(i)).slice(0, Math.max(0, limit)),
  )
  mocks.getByTarget.mockResolvedValue(Array.from({ length: 5 }, (_, i) => entry(i)))
  mocks.getPopular.mockResolvedValue([{ query: 'q0', count: 3 }])
  mocks.getTrending.mockResolvedValue([{ query: 'q1', score: 0.5 }])
  mocks.getAll.mockResolvedValue(Array.from({ length: 5 }, (_, i) => entry(i)))
  mocks.getAutocompleteSuggestions.mockResolvedValue(
    Array.from({ length: 15 }, (_, i) => ({
      text: `suggestion-${i}`,
      type: 'entity',
      score: 1 - i / 100,
    })),
  )
})

// ==========================================================================
// 1) 鉴权门禁（三个路由共用 requireBearerAuth）
// ==========================================================================

describe('auth gate (requireBearerAuth) — 三个路由', () => {
  const endpoints: Array<{ name: string; call: (r: NextRequest) => Promise<Response> }> = [
    {
      name: 'GET /api/search/autocomplete',
      call: (r) => autocompleteGET(r),
    },
    {
      name: 'GET /api/search/history',
      call: (r) => historyGET(r),
    },
    {
      name: 'GET /api/search/v2',
      call: (r) => v2GET(r),
    },
  ]

  it.each(endpoints)('$name — 无 Authorization 头 -> 401', async ({ call }) => {
    const res = await call(req('http://localhost/api/search?q=a'))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toMatch(/Missing or invalid Authorization header/)
  })

  it.each(endpoints)('$name — 非 Bearer 前缀 -> 401', async ({ call }) => {
    const res = await call(
      req('http://localhost/api/search?q=a', { authorization: 'Basic dXNlcjpwYXNz' }),
    )
    expect(res.status).toBe(401)
    expect(mocks.search).not.toHaveBeenCalled()
    expect(mocks.getAutocompleteSuggestions).not.toHaveBeenCalled()
  })

  it.each(endpoints)('$name — Bearer 但 token 为空 -> 401', async ({ call }) => {
    const res = await call(
      req('http://localhost/api/search?q=a', { authorization: 'Bearer    ' }),
    )
    expect(res.status).toBe(401)
  })

  it.each(endpoints)('$name — 伪造 token（验签失败）-> 401', async ({ call }) => {
    const res = await call(
      req('http://localhost/api/search?q=a', { authorization: 'Bearer forged.token.value' }),
    )
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toMatch(/Invalid or expired token/)
    expect(mocks.authenticateToken).toHaveBeenCalledWith('forged.token.value')
  })

  it.each(endpoints)('$name — 合法 token -> 200 且不拦截业务', async ({ call }) => {
    const res = await call(req('http://localhost/api/search?q=a', AUTH_HEADERS))
    expect(res.status).toBe(200)
  })
})

describe('auth gate — history 的 POST / DELETE 同样受保护', () => {
  it('POST 无 Authorization -> 401，且不写入历史', async () => {
    const res = await historyPOST(
      new NextRequest('http://localhost/api/search/history', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x' }),
      }),
    )
    expect(res.status).toBe(401)
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('DELETE 无 Authorization -> 401，且不清空历史', async () => {
    const res = await historyDELETE(req('http://localhost/api/search/history'))
    expect(res.status).toBe(401)
    expect(mocks.clear).not.toHaveBeenCalled()
    expect(mocks.remove).not.toHaveBeenCalled()
  })
})

// ==========================================================================
// 2) /api/search/autocomplete 契约
// ==========================================================================

describe('GET /api/search/autocomplete — 契约', () => {
  it('target 非法值 -> 回落 all（indices undefined）并告警', async () => {
    const res = await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&target=bogus', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('a', {
      indices: undefined,
      includeHistory: true,
    })
  })

  it('target 单数别名 task -> 映射为 tasks 索引', async () => {
    await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&target=task', AUTH_HEADERS),
    )
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('a', {
      indices: ['tasks'],
      includeHistory: true,
    })
  })

  it('target 合法复数 -> 直接透传为单元素索引数组', async () => {
    await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&target=projects', AUTH_HEADERS),
    )
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('a', {
      indices: ['projects'],
      includeHistory: true,
    })
  })

  it('limit 超过上限 -> 回落为上限 100（引擎只给 15 条时不受影响，hasMore=false）', async () => {
    const res = await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&limit=999999', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.suggestions).toHaveLength(15)
    expect(body.count).toBe(15)
    // 引擎返回 15 条 < limit(回落后 100) -> 无更多
    expect(body.hasMore).toBe(false)
  })

  it('limit 超过上限时仍把 limit 语义交给 slice（engine 返回 150 条 -> 取 100）', async () => {
    mocks.getAutocompleteSuggestions.mockResolvedValue(
      Array.from({ length: 150 }, (_, i) => ({ text: `s-${i}`, type: 'entity', score: 1 })),
    )
    const res = await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&limit=999999', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(body.suggestions).toHaveLength(100)
    expect(body.hasMore).toBe(true)
  })

  it('limit=0 -> 落到下界 1（非默认 10），负数同样落到 1', async () => {
    const zero = await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&limit=0', AUTH_HEADERS),
    )
    const zeroBody = await zero.json()
    expect(zeroBody.suggestions).toHaveLength(1)
    expect(zeroBody.count).toBe(1)

    vi.clearAllMocks()
    mocks.getAutocompleteSuggestions.mockResolvedValue(
      Array.from({ length: 15 }, (_, i) => ({ text: `s-${i}`, type: 'entity', score: 1 })),
    )
    const neg = await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&limit=-3', AUTH_HEADERS),
    )
    const negBody = await neg.json()
    expect(negBody.suggestions).toHaveLength(1)
  })

  it('limit 非数字 -> 回落默认 10', async () => {
    const res = await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&limit=abc', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(body.count).toBe(10)
  })

  it('history=false -> includeHistory=false 生效', async () => {
    await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a&history=false', AUTH_HEADERS),
    )
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('a', {
      indices: undefined,
      includeHistory: false,
    })
  })

  it('history 参数缺省 -> includeHistory=true', async () => {
    await autocompleteGET(req('http://localhost/api/search/autocomplete?q=a', AUTH_HEADERS))
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('a', {
      indices: undefined,
      includeHistory: true,
    })
  })

  it('q 缺省 -> 空串，且响应回显 query', async () => {
    const res = await autocompleteGET(
      req('http://localhost/api/search/autocomplete', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(body.query).toBe('')
    expect(mocks.getAutocompleteSuggestions).toHaveBeenCalledWith('', expect.anything())
  })

  it('引擎抛错 -> 500 且返回结构化错误', async () => {
    mocks.getAutocompleteSuggestions.mockImplementation(async () => {
      throw new Error('engine down')
    })
    const res = await autocompleteGET(
      req('http://localhost/api/search/autocomplete?q=a', AUTH_HEADERS),
    )
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Failed to get suggestions')
  })
})

// ==========================================================================
// 3) /api/search/history 契约
// ==========================================================================

describe('GET /api/search/history — 契约', () => {
  it('type 非法 -> 回落 recent，并走 getRecent 分支', async () => {
    const res = await historyGET(
      req('http://localhost/api/search/history?type=bogus', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.type).toBe('recent')
    expect(mocks.getRecent).toHaveBeenCalledWith(20)
    expect(mocks.getPopular).not.toHaveBeenCalled()
    expect(mocks.getTrending).not.toHaveBeenCalled()
  })

  it('type=popular -> 走 popular 分支并按 query 回填 history 条目', async () => {
    const res = await historyGET(
      req('http://localhost/api/search/history?type=popular', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(body.data.type).toBe('popular')
    expect(mocks.getPopular).toHaveBeenCalledWith(20)
    expect(mocks.getAll).toHaveBeenCalled()
    expect(body.data.entries).toHaveLength(1)
    expect(body.data.entries[0].query).toBe('q0')
  })

  it('type=trending -> 走 trending 分支', async () => {
    const res = await historyGET(
      req('http://localhost/api/search/history?type=trending', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(body.data.type).toBe('trending')
    expect(mocks.getTrending).toHaveBeenCalledWith(20)
    expect(mocks.getRecent).not.toHaveBeenCalled()
  })

  it('target 非法 -> 视为未传（走 getRecent，不调用 getByTarget）', async () => {
    const res = await historyGET(
      req('http://localhost/api/search/history?target=bogus', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    expect(mocks.getByTarget).not.toHaveBeenCalled()
    expect(mocks.getRecent).toHaveBeenCalledWith(20)
  })

  it('target 合法 -> 走 getByTarget 并按 limit 截断', async () => {
    const res = await historyGET(
      req('http://localhost/api/search/history?target=tasks&limit=2', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(mocks.getByTarget).toHaveBeenCalledWith('tasks')
    expect(body.data.entries).toHaveLength(2)
    expect(body.data.limit).toBe(2)
  })

  it('limit 超过上限 -> 截断到 1000', async () => {
    const res = await historyGET(
      req('http://localhost/api/search/history?limit=999999', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(body.data.limit).toBe(1000)
    expect(mocks.getRecent).toHaveBeenCalledWith(1000)
  })

  it('limit 非数字 -> 回落默认 20', async () => {
    const res = await historyGET(
      req('http://localhost/api/search/history?limit=abc', AUTH_HEADERS),
    )
    const body = await res.json()
    expect(body.data.limit).toBe(20)
  })

  it('响应结构固定为 entries/limit/total/type', async () => {
    const res = await historyGET(req('http://localhost/api/search/history', AUTH_HEADERS))
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(Object.keys(body.data).sort()).toEqual(['entries', 'limit', 'total', 'type'].sort())
    expect(body.data.total).toBe(body.data.entries.length)
  })
})

describe('POST /api/search/history — 契约', () => {
  it('缺 query -> 400 校验错误', async () => {
    const res = await historyPOST(
      new NextRequest('http://localhost/api/search/history', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ resultCount: 1 }),
      }),
    )
    expect(res.status).toBe(400)
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('query 非字符串 -> 400', async () => {
    const res = await historyPOST(
      new NextRequest('http://localhost/api/search/history', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 123 }),
      }),
    )
    expect(res.status).toBe(400)
  })

  it('合法 query -> 200 并写入历史（target 缺省 all）', async () => {
    const res = await historyPOST(
      new NextRequest('http://localhost/api/search/history', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'hello', resultCount: 3 }),
      }),
    )
    expect(res.status).toBe(200)
    expect(mocks.add).toHaveBeenCalledWith({
      query: 'hello',
      resultCount: 3,
      target: 'all',
    })
  })
})

describe('DELETE /api/search/history — 契约', () => {
  it('带 query -> 只删除该条', async () => {
    const res = await historyDELETE(
      req('http://localhost/api/search/history?query=abc', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    expect(mocks.remove).toHaveBeenCalledWith('abc')
    expect(mocks.clear).not.toHaveBeenCalled()
  })

  it('不带 query -> 清空全部', async () => {
    const res = await historyDELETE(req('http://localhost/api/search/history', AUTH_HEADERS))
    expect(res.status).toBe(200)
    expect(mocks.clear).toHaveBeenCalled()
    expect(mocks.remove).not.toHaveBeenCalled()
  })
})

// ==========================================================================
// 4) /api/search/v2 契约
// ==========================================================================

describe('GET /api/search/v2 — 契约', () => {
  it('engine 非法 -> 回落 fuse', async () => {
    const res = await v2GET(
      req('http://localhost/api/search/v2?q=a&engine=bogus', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.engine).toBe('fuse')
    expect(mocks.search.mock.calls[0][0].engine).toBe('fuse')
  })

  it('engine 合法值 -> 原样透传', async () => {
    for (const engine of ['memory', 'fuse', 'sqlite-fts']) {
      vi.clearAllMocks()
      mocks.search.mockResolvedValue({
        results: [],
        pagination: {},
        statistics: {},
      })
      const res = await v2GET(
        req(`http://localhost/api/search/v2?q=a&engine=${engine}`, AUTH_HEADERS),
      )
      const body = await res.json()
      expect(body.data.engine).toBe(engine)
      expect(mocks.search.mock.calls[0][0].engine).toBe(engine)
    }
  })

  it('limit 超过上限 -> 截断到 1000；offset 超过上限 -> 截断到 1000', async () => {
    const res = await v2GET(
      req('http://localhost/api/search/v2?q=a&limit=99999&offset=99999', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    const captured = mocks.search.mock.calls[0][0]
    expect(captured.limit).toBe(1000)
    expect(captured.offset).toBe(1000)
  })

  it('limit=0 -> 落到下界 1；offset=0 -> 0', async () => {
    const res = await v2GET(
      req('http://localhost/api/search/v2?q=a&limit=0&offset=0', AUTH_HEADERS),
    )
    const captured = mocks.search.mock.calls[0][0]
    expect(captured.limit).toBe(1)
    expect(captured.offset).toBe(0)
  })

  it('fuzzyThreshold 越界 -> 钳制到 [0,1]（>1 -> 1，<0 -> 0）', async () => {
    const high = await v2GET(
      req('http://localhost/api/search/v2?q=a&fuzzyThreshold=5', AUTH_HEADERS),
    )
    expect((await high.json()).data).toBeTruthy()
    expect(mocks.search.mock.calls[0][0].fuzzyThreshold).toBe(1)

    vi.clearAllMocks()
    mocks.search.mockResolvedValue({ results: [], pagination: {}, statistics: {} })
    const low = await v2GET(
      req('http://localhost/api/search/v2?q=a&fuzzyThreshold=-1', AUTH_HEADERS),
    )
    expect(low.status).toBe(200)
    expect(mocks.search.mock.calls[0][0].fuzzyThreshold).toBe(0)
  })

  it('fuzzyThreshold 非数字 -> 回落默认 0.3', async () => {
    await v2GET(
      req('http://localhost/api/search/v2?q=a&fuzzyThreshold=abc', AUTH_HEADERS),
    )
    expect(mocks.search.mock.calls[0][0].fuzzyThreshold).toBe(0.3)
  })

  it('sort 缺省 -> relevance；自定义 sort 原样透传给引擎并回显', async () => {
    const def = await v2GET(req('http://localhost/api/search/v2?q=a', AUTH_HEADERS))
    expect((await def.json()).data.sort).toBe('relevance')
    expect(mocks.search.mock.calls[0][0].sort).toBe('relevance')

    vi.clearAllMocks()
    mocks.search.mockResolvedValue({ results: [], pagination: {}, statistics: {} })
    const custom = await v2GET(
      req('http://localhost/api/search/v2?q=a&sort=date-desc', AUTH_HEADERS),
    )
    expect((await custom.json()).data.sort).toBe('date-desc')
    expect(mocks.search.mock.calls[0][0].sort).toBe('date-desc')
  })

  it('sort 非法值 -> 路由层不做白名单（透传，下游 sort-filter 回落 relevance）', async () => {
    const res = await v2GET(
      req('http://localhost/api/search/v2?q=a&sort=not-a-sort', AUTH_HEADERS),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    // 路由层无白名单：回显即原值（越权放行证据）
    expect(body.data.sort).toBe('not-a-sort')
    expect(mocks.search.mock.calls[0][0].sort).toBe('not-a-sort')
  })

  it('targets 逗号分隔 -> 数组；filters 参数按逗号拆分', async () => {
    await v2GET(
      req(
        'http://localhost/api/search/v2?q=a&targets=tasks,projects&status=open,done&priority=high',
        AUTH_HEADERS,
      ),
    )
    const captured = mocks.search.mock.calls[0][0]
    expect(captured.targets).toEqual(['tasks', 'projects'])
    expect(captured.filters).toEqual({ status: ['open', 'done'], priority: ['high'] })
  })

  it('custom 非法 JSON -> 忽略该 filter，不影响其它参数', async () => {
    await v2GET(
      req('http://localhost/api/search/v2?q=a&custom=%7Bnot-json&status=open', AUTH_HEADERS),
    )
    const captured = mocks.search.mock.calls[0][0]
    expect(captured.filters.custom).toBeUndefined()
    expect(captured.filters.status).toEqual(['open'])
  })

  it('引擎抛错 -> 500', async () => {
    mocks.search.mockRejectedValue(new Error('search exploded'))
    const res = await v2GET(req('http://localhost/api/search/v2?q=a', AUTH_HEADERS))
    expect(res.status).toBe(500)
  })
})

describe('POST /api/search/v2 — 契约', () => {
  it('limit=0 -> 落到下界 1（不回落默认 50）', async () => {
    const res = await v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x', limit: 0, offset: 0 }),
      }),
    )
    expect(res.status).toBe(200)
    const captured = mocks.search.mock.calls[0][0]
    expect(captured.limit).toBe(1)
    expect(captured.offset).toBe(0)
  })

  it('limit 超过上限 -> 截断到 1000', async () => {
    await v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x', limit: 99999 }),
      }),
    )
    expect(mocks.search.mock.calls[0][0].limit).toBe(1000)
  })

  it('engine 缺省 -> fuse；显式非法值被路由层收口为 fuse（R318-B D6，与 GET 同口径）', async () => {
    await v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x' }),
      }),
    )
    expect(mocks.search.mock.calls[0][0].engine).toBe('fuse')

    vi.clearAllMocks()
    mocks.search.mockResolvedValue({ results: [], pagination: {}, statistics: {} })
    await v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x', engine: 'bogus' }),
      }),
    )
    // R318-B (D6)：POST 分支补齐与 GET 一致的白名单回落，非法值不再透传。
    expect(mocks.search.mock.calls[0][0].engine).toBe('fuse')
  })

  it('fuzzyThreshold 越界 -> 钳制到 [0,1]；非数字 -> 0.3', async () => {
    await v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x', fuzzyThreshold: 2 }),
      }),
    )
    expect(mocks.search.mock.calls[0][0].fuzzyThreshold).toBe(1)

    vi.clearAllMocks()
    mocks.search.mockResolvedValue({ results: [], pagination: {}, statistics: {} })
    await v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x', fuzzyThreshold: 'abc' }),
      }),
    )
    expect(mocks.search.mock.calls[0][0].fuzzyThreshold).toBe(0.3)
  })

  it('includeHighlights=false / fuzzySearch=false 生效', async () => {
    await v2POST(
      new NextRequest('http://localhost/api/search/v2', {
        method: 'POST',
        headers: { ...AUTH_HEADERS, 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'x', includeHighlights: false, fuzzySearch: false }),
      }),
    )
    const captured = mocks.search.mock.calls[0][0]
    expect(captured.includeHighlights).toBe(false)
    expect(captured.fuzzySearch).toBe(false)
  })
})
