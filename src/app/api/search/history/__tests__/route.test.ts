/**
 * R317-A — GET/POST/DELETE /api/search/history 契约测试
 *
 * 实现要点（以 src/app/api/search/history/route.ts 为准）：
 * - 三个方法都先走 requireBearerAuth：无/非 Bearer/空 token → 401；token 无效 → 401。
 * - GET：limit 默认 20，min 1，max SEARCH_LIST_MAX_LIMIT(1000)；type ∈ {recent,popular,trending}，
 *   非法 type 回落 recent；target ∈ {all,tasks,projects,members,agents}，非法 target 视为未传。
 *   popular/trending 分支会把 query 映射回历史条目（找不到的丢弃）。
 *   成功 → createSuccessResponse({ entries, type, limit, total: entries.length })。
 * - POST：body.query 必填且必须是字符串，否则 400（VALIDATION_ERROR）；成功写入历史并回显。
 * - DELETE：带 query → 移除单条；不带 → 清空全部。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
  getGlobalHistoryManager: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: (...a: unknown[]) => h.authenticateToken(...a),
}))

vi.mock('@/lib/search/history-manager', () => ({
  getGlobalHistoryManager: (...a: unknown[]) => h.getGlobalHistoryManager(...a),
}))

import { GET, POST, DELETE } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function histReq(qs = '', token?: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/search/history${qs}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

function postReq(body: unknown, token?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/search/history', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

function delReq(qs = '', token?: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/search/history${qs}`, {
    method: 'DELETE',
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const entry = (query: string, target = 'all') => ({ query, target, resultCount: 1, timestamp: Date.now() })

const makeManager = (over: Record<string, unknown> = {}) => ({
  getRecent: vi.fn(async () => [entry('a')]),
  getAll: vi.fn(async () => [entry('a'), entry('b')]),
  getByTarget: vi.fn(async () => [entry('a', 'tasks')]),
  getPopular: vi.fn(async () => [{ query: 'a', count: 3 }]),
  getTrending: vi.fn(async () => [{ query: 'b', score: 1 }]),
  add: vi.fn(),
  remove: vi.fn(async () => undefined),
  clear: vi.fn(async () => undefined),
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  h.authenticateToken.mockResolvedValue({
    user: { id: 'user-1' },
    context: { userId: 'user-1', email: 'a@b.c', role: 'user', roles: ['user'], permissions: [] },
  })
  h.getGlobalHistoryManager.mockReturnValue(makeManager())
})

describe('GET /api/search/history —— 成功路径', () => {
  it('默认 → recent 分支，回显 entries/type/limit/total', async () => {
    const res = await GET(histReq('', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.type).toBe('recent')
    expect(body.data.limit).toBe(20)
    expect(body.data.total).toBe(body.data.entries.length)
    expect(body.data.entries).toHaveLength(1)
  })

  it('type=popular → 走 getPopular 并把 query 映射回历史条目', async () => {
    const res = await GET(histReq('?type=popular', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.type).toBe('popular')
    expect(body.data.entries).toHaveLength(1)
    expect(body.data.entries[0].query).toBe('a')
  })

  it('type=trending → 走 getTrending 并映射回历史条目', async () => {
    const res = await GET(histReq('?type=trending', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.type).toBe('trending')
    expect(body.data.entries[0].query).toBe('b')
  })

  it('target 合法 → 走 getByTarget 并切片到 limit', async () => {
    const res = await GET(histReq('?target=tasks&limit=1', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    const manager = h.getGlobalHistoryManager.mock.results[0].value
    expect(manager.getByTarget).toHaveBeenCalledWith('tasks')
    expect(body.data.limit).toBe(1)
  })
})

describe('GET /api/search/history —— 鉴权失败', () => {
  it('无 Authorization → 401 且不触碰历史管理器', async () => {
    const res = await GET(histReq())
    expect(res.status).toBe(401)
    expect(h.getGlobalHistoryManager).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/search/history', {
        headers: { authorization: 'Token abcdefghij' },
      })
    )
    expect(res.status).toBe(401)
    expect(h.getGlobalHistoryManager).not.toHaveBeenCalled()
  })

  it('token 校验失败 → 401', async () => {
    h.authenticateToken.mockResolvedValue(null)
    const res = await GET(histReq('', VALID_TOKEN))
    expect(res.status).toBe(401)
    expect(h.getGlobalHistoryManager).not.toHaveBeenCalled()
  })

  it('POST 无 Authorization → 401', async () => {
    const res = await POST(postReq({ query: 'x' }))
    expect(res.status).toBe(401)
  })

  it('DELETE 无 Authorization → 401 且不清理历史', async () => {
    const res = await DELETE(delReq())
    expect(res.status).toBe(401)
    expect(h.getGlobalHistoryManager).not.toHaveBeenCalled()
  })
})

describe('GET /api/search/history —— 参数边界', () => {
  it('非法 type → 回落 recent（不 400）', async () => {
    const res = await GET(histReq('?type=bogus', VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.data.type).toBe('recent')
  })

  it('非法 target → 视为未传（走 getRecent，不走 getByTarget）', async () => {
    const res = await GET(histReq('?target=bogus', VALID_TOKEN))
    expect(res.status).toBe(200)
    const manager = h.getGlobalHistoryManager.mock.results[0].value
    expect(manager.getByTarget).not.toHaveBeenCalled()
    expect(manager.getRecent).toHaveBeenCalled()
  })

  it('limit 超上限 → 钳制到 1000', async () => {
    const res = await GET(histReq('?limit=99999', VALID_TOKEN))
    const body = await res.json()
    expect(body.data.limit).toBe(1000)
  })

  it('limit 非法（abc）→ 回落默认 20', async () => {
    const res = await GET(histReq('?limit=abc', VALID_TOKEN))
    const body = await res.json()
    expect(body.data.limit).toBe(20)
  })

  it('limit 下限 → 钳制到 1', async () => {
    const res = await GET(histReq('?limit=0', VALID_TOKEN))
    const body = await res.json()
    expect(body.data.limit).toBe(1)
  })

  it('历史管理器抛错 → 500（createErrorResponse）', async () => {
    h.getGlobalHistoryManager.mockReturnValue(
      makeManager({
        getRecent: vi.fn(async () => {
          throw new Error('store down')
        }),
      })
    )
    const res = await GET(histReq('', VALID_TOKEN))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('INTERNAL_ERROR')
  })
})

describe('POST /api/search/history —— 写入', () => {
  it('合法 body → 200，写入历史并回显 message/entry', async () => {
    const res = await POST(postReq({ query: 'hello', resultCount: 5, target: 'tasks' }, VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.message).toBe('Search added to history')
    expect(body.data.entry).toEqual({ query: 'hello', resultCount: 5, target: 'tasks' })
    const manager = h.getGlobalHistoryManager.mock.results[0].value
    expect(manager.add).toHaveBeenCalledWith({ query: 'hello', resultCount: 5, target: 'tasks' })
  })

  it('缺 query → 400（VALIDATION_ERROR）且不写入', async () => {
    const res = await POST(postReq({}, VALID_TOKEN))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.type).toBe('VALIDATION_ERROR')
    // 校验发生在取管理器之前 —— 管理器根本没被构造
    expect(h.getGlobalHistoryManager).not.toHaveBeenCalled()
  })

  it('query 非字符串（数字）→ 400 且不写入', async () => {
    const res = await POST(postReq({ query: 123 }, VALID_TOKEN))
    expect(res.status).toBe(400)
    expect(h.getGlobalHistoryManager).not.toHaveBeenCalled()
  })

  it('resultCount / target 缺省 → 落库用 0 / "all"，回显仍为原值（undefined）', async () => {
    const res = await POST(postReq({ query: 'only' }, VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    const manager = h.getGlobalHistoryManager.mock.results[0].value
    expect(manager.add).toHaveBeenCalledWith({ query: 'only', resultCount: 0, target: 'all' })
    expect(body.data.entry.resultCount).toBeUndefined()
    expect(body.data.entry.target).toBeUndefined()
  })

  // 契约依据：docs/API-ENDPOINTS.md 附录 B「通用请求体语义」——
  // 非法 JSON 属于客户端输入错误 → 400（不是 500）。
  it('body 非法 JSON → 400（客户端错误，非 500）', async () => {
    const req = new NextRequest('http://localhost:3000/api/search/history', {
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

describe('DELETE /api/search/history —— 清理', () => {
  it('带 query → 只移除该条', async () => {
    const res = await DELETE(delReq('?query=abc', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.message).toBe('Search "abc" removed from history')
    const manager = h.getGlobalHistoryManager.mock.results[0].value
    expect(manager.remove).toHaveBeenCalledWith('abc')
    expect(manager.clear).not.toHaveBeenCalled()
  })

  it('不带 query → 清空全部', async () => {
    const res = await DELETE(delReq('', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.message).toBe('Search history cleared')
    const manager = h.getGlobalHistoryManager.mock.results[0].value
    expect(manager.clear).toHaveBeenCalled()
    expect(manager.remove).not.toHaveBeenCalled()
  })

  it('query 为空串 → 视为未传，走清空全量', async () => {
    const res = await DELETE(delReq('?query=', VALID_TOKEN))
    expect(res.status).toBe(200)
    const manager = h.getGlobalHistoryManager.mock.results[0].value
    expect(manager.clear).toHaveBeenCalled()
    expect(manager.remove).not.toHaveBeenCalled()
  })

  it('清理抛错 → 500', async () => {
    h.getGlobalHistoryManager.mockReturnValue(
      makeManager({
        clear: vi.fn(async () => {
          throw new Error('store down')
        }),
      })
    )
    const res = await DELETE(delReq('', VALID_TOKEN))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.success).toBe(false)
  })
})
