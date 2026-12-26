/**
 * R317-A — GET/POST /api/search/v2 契约测试
 *
 * 实现要点（以 src/app/api/search/v2/route.ts 为准）：
 * - 两个方法都先走 requireBearerAuth：无/非 Bearer/空 token → 401；token 无效 → 401。
 * - GET：q 缺失 → 空串；limit 默认 50 / min 1 / max 1000；offset 默认 0 / min 0 / max 1000；
 *   engine 白名单 {memory, fuse, sqlite-fts}，非法值回落 fuse（只 warn）；sort 默认 'relevance'；
 *   highlights !== 'false' → includeHighlights=true；fuzzy !== 'false' → fuzzySearch=true；
 *   fuzzyThreshold 默认 0.3，钳制到 [0,1]；custom 非合法 JSON → 只 warn，不报错。
 * - POST：body 字段解析；limit/offset 走 parseBoundedIntParam（body.limit=0 → 钳制到 1，
 *   不是回落 50）；fuzzyThreshold 钳制到 [0,1]；engine 走与 GET 同一套白名单
 *   （非法值回落 fuse，R318-B D6 修复后口径）。
 * - 成功 → createSuccessResponse({ results, pagination, statistics, query, filters, sort, engine })。
 * - 异常 → 500（createErrorResponse，error.type=INTERNAL_ERROR）。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
  getGlobalUnifiedSearchManager: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: (...a: unknown[]) => h.authenticateToken(...a),
}))

vi.mock('@/lib/search/unified-search', () => ({
  getGlobalUnifiedSearchManager: (...a: unknown[]) => h.getGlobalUnifiedSearchManager(...a),
}))

import { GET, POST } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function searchReq(qs = '', token?: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/search/v2${qs}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

function postReq(body: unknown, token?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/search/v2', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

const makeManager = (over: Record<string, unknown> = {}) => ({
  search: vi.fn(async () => ({
    results: [{ id: 'r1', title: 'hello' }],
    pagination: { total: 1, page: 1, pageSize: 50, totalPages: 1 },
    statistics: { took: 3 },
  })),
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  h.authenticateToken.mockResolvedValue({
    user: { id: 'user-1' },
    context: { userId: 'user-1', email: 'a@b.c', role: 'user', roles: ['user'], permissions: [] },
  })
  h.getGlobalUnifiedSearchManager.mockReturnValue(makeManager())
})

describe('GET /api/search/v2 —— 成功路径', () => {
  it('基础查询 → 200，回显 results/pagination/statistics/query/sort/engine', async () => {
    const res = await GET(searchReq('?q=hello', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.query).toBe('hello')
    expect(body.data.results).toHaveLength(1)
    expect(body.data.pagination.total).toBe(1)
    expect(body.data.statistics).toEqual({ took: 3 })
    expect(body.data.sort).toBe('relevance')
    expect(body.data.engine).toBe('fuse')
  })

  it('搜索参数透传：targets/limit/offset/engine/sort', async () => {
    await GET(searchReq('?q=x&targets=tasks,projects&limit=10&offset=5&engine=memory&sort=createdAt', VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.query).toBe('x')
    expect(opts.targets).toEqual(['tasks', 'projects'])
    expect(opts.limit).toBe(10)
    expect(opts.offset).toBe(5)
    expect(opts.engine).toBe('memory')
    expect(opts.sort).toBe('createdAt')
  })

  it('过滤条件解析进 filters（status/priority/labels/assignees/日期）', async () => {
    await GET(
      searchReq(
        '?q=x&status=todo,done&priority=high&labels=bug&assignees=ann&createdAfter=2026-01-01&updatedBefore=2026-02-01',
        VALID_TOKEN
      )
    )
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.filters.status).toEqual(['todo', 'done'])
    expect(opts.filters.priority).toEqual(['high'])
    expect(opts.filters.labels).toEqual(['bug'])
    expect(opts.filters.assignees).toEqual(['ann'])
    expect(opts.filters.createdAfter).toBe('2026-01-01')
    expect(opts.filters.updatedBefore).toBe('2026-02-01')
  })

  it('highlights=false / fuzzy=false → 对应开关置 false', async () => {
    await GET(searchReq('?q=x&highlights=false&fuzzy=false', VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.includeHighlights).toBe(false)
    expect(opts.fuzzySearch).toBe(false)
  })
})

describe('GET /api/search/v2 —— 鉴权失败', () => {
  it('无 Authorization → 401 且不搜索', async () => {
    const res = await GET(searchReq('?q=x'))
    expect(res.status).toBe(401)
    expect(h.getGlobalUnifiedSearchManager).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/search/v2?q=x', {
        headers: { authorization: 'Token abcdefghij' },
      })
    )
    expect(res.status).toBe(401)
    expect(h.getGlobalUnifiedSearchManager).not.toHaveBeenCalled()
  })

  it('token 校验失败 → 401', async () => {
    h.authenticateToken.mockResolvedValue(null)
    const res = await GET(searchReq('?q=x', VALID_TOKEN))
    expect(res.status).toBe(401)
    expect(h.getGlobalUnifiedSearchManager).not.toHaveBeenCalled()
  })

  it('POST 无 Authorization → 401', async () => {
    const res = await POST(postReq({ query: 'x' }))
    expect(res.status).toBe(401)
    expect(h.getGlobalUnifiedSearchManager).not.toHaveBeenCalled()
  })
})

describe('GET /api/search/v2 —— 参数边界', () => {
  it('缺 q → query 为空串，仍 200', async () => {
    const res = await GET(searchReq('', VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.query).toBe('')
  })

  it('limit/offset 超上限 → 钳制到 1000/1000', async () => {
    await GET(searchReq('?q=x&limit=99999&offset=99999', VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.limit).toBe(1000)
    expect(opts.offset).toBe(1000)
  })

  it('limit 下限 → 钳制到 1；offset 负数 → 0', async () => {
    await GET(searchReq('?q=x&limit=0&offset=-3', VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.limit).toBe(1)
    expect(opts.offset).toBe(0)
  })

  it('limit 非法（abc）→ 回落默认 50', async () => {
    await GET(searchReq('?q=x&limit=abc', VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    expect(manager.search.mock.calls[0][0].limit).toBe(50)
  })

  it('非法 engine → 回落 fuse（不 400）', async () => {
    const res = await GET(searchReq('?q=x&engine=not_an_engine', VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.engine).toBe('fuse')
  })

  it('fuzzyThreshold 钳制到 [0,1]；非法值回落 0.3', async () => {
    await GET(searchReq('?q=x&fuzzyThreshold=5', VALID_TOKEN))
    const m1 = h.getGlobalUnifiedSearchManager.mock.results[0].value
    expect(m1.search.mock.calls[0][0].fuzzyThreshold).toBe(1)

    h.getGlobalUnifiedSearchManager.mockClear()
    h.getGlobalUnifiedSearchManager.mockReturnValue(makeManager())
    await GET(searchReq('?q=x&fuzzyThreshold=abc', VALID_TOKEN))
    const m2 = h.getGlobalUnifiedSearchManager.mock.results[0].value
    expect(m2.search.mock.calls[0][0].fuzzyThreshold).toBe(0.3)
  })

  it('custom 非法 JSON → 只 warn，filters.custom 不写入，请求仍然成功', async () => {
    const res = await GET(searchReq('?q=x&custom=not-json', VALID_TOKEN))
    expect(res.status).toBe(200)
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.filters?.custom).toBeUndefined()
  })

  it('custom 合法 JSON → 写入 filters.custom', async () => {
    await GET(searchReq('?q=x&custom=' + encodeURIComponent('{"team":"core"}'), VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.filters.custom).toEqual({ team: 'core' })
  })

  it('搜索引擎抛错 → 500', async () => {
    h.getGlobalUnifiedSearchManager.mockReturnValue(
      makeManager({
        search: vi.fn(async () => {
          throw new Error('engine down')
        }),
      })
    )
    const res = await GET(searchReq('?q=x', VALID_TOKEN))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })
})

describe('POST /api/search/v2 —— 成功路径与边界', () => {
  it('body 完整 → 200，参数按 body 透传', async () => {
    const res = await POST(
      postReq(
        {
          query: 'hello',
          targets: ['tasks'],
          filters: { status: ['todo'] },
          sort: 'createdAt',
          limit: 10,
          offset: 2,
          engine: 'memory',
          includeHighlights: false,
          fuzzySearch: false,
          fuzzyThreshold: 0.8,
        },
        VALID_TOKEN
      )
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.query).toBe('hello')
    expect(body.data.sort).toBe('createdAt')
    expect(body.data.engine).toBe('memory')
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.targets).toEqual(['tasks'])
    expect(opts.filters).toEqual({ status: ['todo'] })
    expect(opts.limit).toBe(10)
    expect(opts.offset).toBe(2)
    expect(opts.includeHighlights).toBe(false)
    expect(opts.fuzzySearch).toBe(false)
    expect(opts.fuzzyThreshold).toBe(0.8)
  })

  it('空 body → query 空串、limit 默认 50、offset 0、engine fuse', async () => {
    const res = await POST(postReq({}, VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.query).toBe('')
    expect(body.data.engine).toBe('fuse')
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.limit).toBe(50)
    expect(opts.offset).toBe(0)
  })

  it('body.limit=0 → 钳制到 1（不是回落 50）', async () => {
    await POST(postReq({ query: 'x', limit: 0 }, VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    expect(manager.search.mock.calls[0][0].limit).toBe(1)
  })

  it('body.limit 超上限 → 钳制 1000；body.fuzzyThreshold 超界 → 1', async () => {
    await POST(postReq({ query: 'x', limit: 99999, fuzzyThreshold: 9 }, VALID_TOKEN))
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    const opts = manager.search.mock.calls[0][0]
    expect(opts.limit).toBe(1000)
    expect(opts.fuzzyThreshold).toBe(1)
  })

  it('【修复后】body.engine 非法 → 回落 fuse（与 GET 口径一致，不透传未知值）', async () => {
    const res = await POST(postReq({ query: 'x', engine: 'not_an_engine' }, VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.engine).toBe('fuse')
    const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
    expect(manager.search.mock.calls[0][0].engine).toBe('fuse')
  })

  it('【修复后】body.engine 合法值原样透传（memory / sqlite-fts）', async () => {
    for (const engine of ['memory', 'sqlite-fts']) {
      h.getGlobalUnifiedSearchManager.mockClear()
      h.getGlobalUnifiedSearchManager.mockReturnValue(makeManager())
      const res = await POST(postReq({ query: 'x', engine }, VALID_TOKEN))
      const body = await res.json()
      expect(body.status).toBeUndefined()
      expect(body.data.engine).toBe(engine)
      const manager = h.getGlobalUnifiedSearchManager.mock.results[0].value
      expect(manager.search.mock.calls[0][0].engine).toBe(engine)
    }
  })

  // 契约依据：docs/API-ENDPOINTS.md 附录 B「通用请求体语义」——
  // 非法 JSON 属于客户端输入错误 → 400（不是 500）。
  it('body 非法 JSON → 400（客户端错误，非 500）', async () => {
    const req = new NextRequest('http://localhost:3000/api/search/v2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: `Bearer ${VALID_TOKEN}` },
      body: 'not-json',
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.success).toBe(false)
  })
})
