/**
 * R317-A — GET /api/search/autocomplete 契约测试
 *
 * 实现要点（以 src/app/api/search/autocomplete/route.ts 为准）：
 * - 鉴权走 requireBearerAuth：无/非 Bearer/空 token → 401；authenticateToken 失败 → 401。
 * - query = searchParams.get('q') || ''（缺失即空串，不报错）。
 * - target：'all'/缺省 → all；单数别名 task/project/member → tasks/projects/members；
 *   合法复数透传；其他非法值回落 all（只 warn，不报错）。
 * - limit：parseBoundedIntParam，默认 10，min 1，max AUTOCOMPLETE_MAX_LIMIT(=100)。
 * - history 参数 !== 'false' 时 includeHistory=true。
 * - 成功 → { suggestions, query, count, hasMore }；
 *   hasMore 按「切片前长度 >= limit」判定（R318-B D5 修复后口径）。
 * - 异常 → 500 { error: 'Failed to get suggestions', message }。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
  getGlobalSearchManager: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({
  authenticateToken: (...a: unknown[]) => h.authenticateToken(...a),
}))

vi.mock('@/lib/search/advanced-search', () => ({
  getGlobalSearchManager: (...a: unknown[]) => h.getGlobalSearchManager(...a),
}))

import { GET } from '../route'

const VALID_TOKEN = 'valid-token-123456'

function acReq(qs = '', token?: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/search/autocomplete${qs}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
}

const makeManager = (suggestions: Array<{ text: string }> = []) => ({
  getAutocompleteSuggestions: vi.fn(async () => suggestions),
})

beforeEach(() => {
  vi.clearAllMocks()
  h.authenticateToken.mockResolvedValue({
    user: { id: 'user-1' },
    context: { userId: 'user-1', email: 'a@b.c', role: 'user', roles: ['user'], permissions: [] },
  })
  h.getGlobalSearchManager.mockReturnValue(makeManager([{ text: 'alpha' }, { text: 'beta' }]))
})

describe('GET /api/search/autocomplete —— 成功路径', () => {
  it('带 q 查询 → 200，回显 suggestions/query/count/hasMore', async () => {
    const res = await GET(acReq('?q=al', VALID_TOKEN))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.query).toBe('al')
    expect(body.count).toBe(2)
    expect(body.suggestions).toHaveLength(2)
    expect(body.hasMore).toBe(false)
  })

  it('引擎参数透传：q + indices（target 映射后）', async () => {
    const res = await GET(acReq('?q=al&target=task', VALID_TOKEN))
    expect(res.status).toBe(200)
    const manager = h.getGlobalSearchManager.mock.results[0].value
    expect(manager.getAutocompleteSuggestions).toHaveBeenCalledWith('al', {
      indices: ['tasks'],
      includeHistory: true,
    })
  })

  it('target=all（默认）→ indices 为 undefined（不限定索引）', async () => {
    await GET(acReq('?q=al', VALID_TOKEN))
    const manager = h.getGlobalSearchManager.mock.results[0].value
    expect(manager.getAutocompleteSuggestions).toHaveBeenCalledWith('al', {
      indices: undefined,
      includeHistory: true,
    })
  })

  it('history=false → includeHistory=false', async () => {
    await GET(acReq('?q=al&history=false', VALID_TOKEN))
    const manager = h.getGlobalSearchManager.mock.results[0].value
    expect(manager.getAutocompleteSuggestions).toHaveBeenCalledWith('al', {
      indices: undefined,
      includeHistory: false,
    })
  })
})

describe('GET /api/search/autocomplete —— 鉴权失败', () => {
  it('无 Authorization → 401 且不调用搜索引擎', async () => {
    const res = await GET(acReq('?q=al'))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(h.getGlobalSearchManager).not.toHaveBeenCalled()
  })

  it('非 Bearer 前缀 → 401', async () => {
    const res = await GET(
      new NextRequest('http://localhost:3000/api/search/autocomplete?q=al', {
        headers: { authorization: 'Token abcdefghij' },
      })
    )
    expect(res.status).toBe(401)
    expect(h.getGlobalSearchManager).not.toHaveBeenCalled()
  })

  it('Bearer 后为空串 → 401', async () => {
    const res = await GET(acReq('?q=al', '   '))
    expect(res.status).toBe(401)
    expect(h.getGlobalSearchManager).not.toHaveBeenCalled()
  })

  it('token 校验失败（authenticateToken=null）→ 401', async () => {
    h.authenticateToken.mockResolvedValue(null)
    const res = await GET(acReq('?q=al', VALID_TOKEN))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toBe('Invalid or expired token')
    expect(h.getGlobalSearchManager).not.toHaveBeenCalled()
  })
})

describe('GET /api/search/autocomplete —— 参数边界', () => {
  it('缺 q → query 为空串，仍返回 200（不报错）', async () => {
    const res = await GET(acReq('', VALID_TOKEN))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.query).toBe('')
  })

  it('limit 超上限 → 钳制到 100（AUTOCOMPLETE_MAX_LIMIT）', async () => {
    const many = Array.from({ length: 150 }, (_, i) => ({ text: `s${i}` }))
    h.getGlobalSearchManager.mockReturnValue(makeManager(many))
    const res = await GET(acReq('?q=al&limit=9999', VALID_TOKEN))
    const body = await res.json()
    expect(body.count).toBe(100)
    expect(body.suggestions).toHaveLength(100)
    expect(body.hasMore).toBe(true)
  })

  it('limit 非法（abc / 空串）→ 回落默认 10', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ text: `s${i}` }))
    h.getGlobalSearchManager.mockReturnValue(makeManager(many))

    const res = await GET(acReq('?q=al&limit=abc', VALID_TOKEN))
    expect((await res.json()).count).toBe(10)

    h.getGlobalSearchManager.mockReturnValue(makeManager(many))
    const res2 = await GET(acReq('?q=al&limit=', VALID_TOKEN))
    expect((await res2.json()).count).toBe(10)
  })

  it('limit 下限 → 钳制到 1', async () => {
    const res = await GET(acReq('?q=al&limit=0', VALID_TOKEN))
    const body = await res.json()
    expect(body.count).toBe(1)
  })

  it('小数 limit 向零截断', async () => {
    const res = await GET(acReq('?q=al&limit=2.9', VALID_TOKEN))
    const body = await res.json()
    expect(body.count).toBe(2)
  })

  it('非法 target → 回落 all（不 400）', async () => {
    const res = await GET(acReq('?q=al&target=not_a_target', VALID_TOKEN))
    expect(res.status).toBe(200)
    const manager = h.getGlobalSearchManager.mock.results[0].value
    expect(manager.getAutocompleteSuggestions).toHaveBeenCalledWith('al', {
      indices: undefined,
      includeHistory: true,
    })
  })

  it('target 单数别名映射：project→projects，member→members', async () => {
    await GET(acReq('?q=al&target=project', VALID_TOKEN))
    const m1 = h.getGlobalSearchManager.mock.results[0].value
    expect(m1.getAutocompleteSuggestions.mock.calls[0][1].indices).toEqual(['projects'])

    h.getGlobalSearchManager.mockClear()
    h.getGlobalSearchManager.mockReturnValue(makeManager())
    await GET(acReq('?q=al&target=member', VALID_TOKEN))
    const m2 = h.getGlobalSearchManager.mock.results[0].value
    expect(m2.getAutocompleteSuggestions.mock.calls[0][1].indices).toEqual(['members'])
  })

  it('【修复后】hasMore 口径：引擎返回满页（>= limit）即认为还有更多', async () => {
    // R318-B (D5)：旧口径 `allSuggestions.length > suggestions.length` 在引擎
    // 恰好返回 limit 条时为 false —— 客户端以为没有更多。修复后按「满页即可能还有」。
    h.getGlobalSearchManager.mockReturnValue(
      makeManager([{ text: 'a' }, { text: 'b' }])
    )
    const res = await GET(acReq('?q=al&limit=2', VALID_TOKEN))
    const body = await res.json()
    expect(body.count).toBe(2)
    expect(body.hasMore).toBe(true)
  })

  it('【修复后】hasMore=false：引擎返回条数少于 limit', async () => {
    h.getGlobalSearchManager.mockReturnValue(
      makeManager([{ text: 'a' }, { text: 'b' }])
    )
    const res = await GET(acReq('?q=al&limit=5', VALID_TOKEN))
    const body = await res.json()
    expect(body.count).toBe(2)
    expect(body.hasMore).toBe(false)
  })

  it('【修复后】hasMore=false：无任何建议', async () => {
    h.getGlobalSearchManager.mockReturnValue(makeManager([]))
    const res = await GET(acReq('?q=al&limit=10', VALID_TOKEN))
    const body = await res.json()
    expect(body.count).toBe(0)
    expect(body.hasMore).toBe(false)
  })

  it('搜索引擎抛错 → 500 且返回固定错误结构', async () => {
    h.getGlobalSearchManager.mockReturnValue({
      getAutocompleteSuggestions: vi.fn(async () => {
        throw new Error('engine down')
      }),
    })
    const res = await GET(acReq('?q=al', VALID_TOKEN))
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error).toBe('Failed to get suggestions')
    expect(body.message).toBe('engine down')
  })
})
