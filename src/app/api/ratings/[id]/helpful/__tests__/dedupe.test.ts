/**
 * @fileoverview /api/ratings/[id]/helpful —— 投票去重 / 改票抵消的确定性测试（R310-A）
 *
 * 覆盖 `src/app/api/ratings/[id]/helpful/route.ts`（唯一权威实现）：
 * - 首次投票 → 计数 +1 且写入 `helpful_votes`
 * - 同 user 同方向重复投票 → 幂等，计数不变（不重复 +1）
 * - 同 user 反向投票 → 旧方向 -1、新方向 +1（净额正确）
 * - 匿名投票 → 落 'anonymous' 桶且仍然去重
 * - 缺字段 / 非布尔 → 400（error.type 为 VALIDATION_ERROR，不是 INTERNAL_ERROR）
 * - rating 不存在 → 404
 * - 计数不会减成负数（SQL 用 MAX(0, ...)）
 * - 同时接受 `helpful` 与 `is_helpful` 两个字段名（向后兼容）
 *
 * 与已有的 `route.test.ts`（宽松断言、依赖真实 DB）互补：不删除原有用例，
 * 本文件以 mock 化的 db 层提供**确定性**断言。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({
  getDatabaseAsync: vi.fn(),
}))

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: h.getDatabaseAsync,
}))

vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({
    requestId: 'test-request-id',
    method: 'POST',
    url: '/api/ratings/1/helpful',
    timestamp: new Date().toISOString(),
  })),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))

// 身份通道只桩外部边界（@/lib/auth/jwt 的验签），保留真实 resolveOptionalAuth 逻辑，
// 以验证“身份只来自已验签 token、匿名落 'anonymous' 桶”的真实行为。
vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async (token: string) => {
    if (token === 'user1-token') {
      return { valid: true, payload: { sub: 'user1', role: 'user', roles: [] } }
    }
    if (token === 'user2-token') {
      return { valid: true, payload: { sub: 'user2', role: 'user', roles: [] } }
    }
    return { valid: false, error: 'Invalid token' }
  }),
}))

import { POST } from '../route'

interface FakeRating {
  id: string
  helpful_count: number
  not_helpful_count: number
  metadata: string | null
  verified: number
}

interface FakeVote {
  rating_id: string
  user_id: string
  is_helpful: number
  created_at: string
}

interface FakeDbState {
  ratings: Map<string, FakeRating>
  votes: FakeVote[]
  execCalls: Array<{ sql: string; params: unknown[] }>
  queryRowsCalls: Array<{ sql: string; params: unknown[] }>
}

/**
 * 一个**行为等价**于 SQLite 的最小内存 db 桩：
 * - `SELECT * FROM ratings WHERE id = ?` → 该 rating 行
 * - `SELECT * FROM helpful_votes WHERE rating_id = ? AND user_id = ?` → 该用户的票
 * - `UPDATE ratings SET helpful_count = helpful_count + 1 WHERE id = ?` / `MAX(0, ... - 1)` → 改计数
 * - `INSERT INTO helpful_votes ...` / `UPDATE helpful_votes SET is_helpful = ? ...` → 改票
 */
function createFakeDb(state: FakeDbState) {
  const exec = (sql: string, params: unknown[] = []) => {
    state.execCalls.push({ sql, params })

    const inc = sql.match(
      /UPDATE ratings SET helpful_count = helpful_count \+ 1 WHERE id = \?/
    )
    if (inc) {
      const r = state.ratings.get(params[0] as string)
      if (r) r.helpful_count += 1
      return { changes: 1 }
    }

    const dec = sql.match(
      /UPDATE ratings SET helpful_count = MAX\(0, helpful_count - 1\) WHERE id = \?/
    )
    if (dec) {
      const r = state.ratings.get(params[0] as string)
      if (r) r.helpful_count = Math.max(0, r.helpful_count - 1)
      return { changes: 1 }
    }

    const incNot = sql.match(
      /UPDATE ratings SET not_helpful_count = not_helpful_count \+ 1 WHERE id = \?/
    )
    if (incNot) {
      const r = state.ratings.get(params[0] as string)
      if (r) r.not_helpful_count += 1
      return { changes: 1 }
    }

    const decNot = sql.match(
      /UPDATE ratings SET not_helpful_count = MAX\(0, not_helpful_count - 1\) WHERE id = \?/
    )
    if (decNot) {
      const r = state.ratings.get(params[0] as string)
      if (r) r.not_helpful_count = Math.max(0, r.not_helpful_count - 1)
      return { changes: 1 }
    }

    if (/INSERT INTO helpful_votes/.test(sql)) {
      const [id, ratingId, userId, isHelpful, createdAt] = params as [
        string,
        string,
        string,
        number,
        string,
      ]
      state.votes.push({
        rating_id: ratingId,
        user_id: userId,
        is_helpful: isHelpful,
        created_at: createdAt,
      })
      return { changes: 1 }
    }

    if (/UPDATE helpful_votes SET is_helpful = \?/.test(sql)) {
      const [isHelpful, ratingId, userId] = params as [number, string, string]
      const vote = state.votes.find(
        (v) => v.rating_id === ratingId && v.user_id === userId
      )
      if (vote) vote.is_helpful = isHelpful
      return { changes: 1 }
    }

    return { changes: 0 }
  }

  const queryRows = (sql: string, params: unknown[] = []) => {
    state.queryRowsCalls.push({ sql, params })

    if (/FROM ratings WHERE id = \?/.test(sql)) {
      const r = state.ratings.get(params[0] as string)
      return r ? [{ ...r }] : []
    }

    if (/FROM helpful_votes WHERE rating_id = \? AND user_id = \?/.test(sql)) {
      const vote = state.votes.find(
        (v) => v.rating_id === params[0] && v.user_id === params[1]
      )
      return vote ? [{ ...vote }] : []
    }

    return []
  }

  return { exec, queryRows, query: vi.fn(), prepare: vi.fn(), batch: vi.fn(), pragma: vi.fn() }
}

function createState(
  overrides: Partial<{ rating: FakeRating }> = {}
): FakeDbState {
  const rating: FakeRating = overrides.rating ?? {
    id: 'r1',
    helpful_count: 0,
    not_helpful_count: 0,
    metadata: null,
    verified: 0,
  }
  return {
    ratings: new Map([[rating.id, rating]]),
    votes: [],
    execCalls: [],
    queryRowsCalls: [],
  }
}

function post(body: unknown, token?: string) {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  return new NextRequest('http://localhost/api/ratings/r1/helpful', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers,
  })
}

describe('/api/ratings/[id]/helpful —— 投票去重（R310-A）', () => {
  let state: FakeDbState

  beforeEach(() => {
    vi.clearAllMocks()
    state = createState()
    h.getDatabaseAsync.mockResolvedValue(createFakeDb(state) as never)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('首次投票：计数 +1 且写入 helpful_votes', async () => {
    const response = await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })

    expect(response.status).toBe(200)
    expect(state.ratings.get('r1')!.helpful_count).toBe(1)
    expect(state.ratings.get('r1')!.not_helpful_count).toBe(0)
    expect(state.votes).toHaveLength(1)
    expect(state.votes[0]).toMatchObject({
      rating_id: 'r1',
      user_id: 'user1',
      is_helpful: 1,
    })
  })

  it('同 user 同方向重复投票：幂等，计数不变', async () => {
    await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })
    const second = await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })

    expect(second.status).toBe(200)
    expect(state.ratings.get('r1')!.helpful_count).toBe(1)
    expect(state.votes).toHaveLength(1)
    // 第二次不应再执行任何计数更新语句
    const countUpdates = state.execCalls.filter((c) => /UPDATE ratings SET/.test(c.sql))
    expect(countUpdates).toHaveLength(1)
  })

  it('同 user 反向投票：旧方向 -1、新方向 +1（净额正确）', async () => {
    await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })
    const flip = await POST(post({ helpful: false }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })

    expect(flip.status).toBe(200)
    expect(state.ratings.get('r1')!.helpful_count).toBe(0)
    expect(state.ratings.get('r1')!.not_helpful_count).toBe(1)
    // 票被更新，而不是新增第二条
    expect(state.votes).toHaveLength(1)
    expect(state.votes[0].is_helpful).toBe(0)
  })

  it('改票时旧方向减法带 MAX(0, ...)，计数不会被减成负数', async () => {
    // 预置：user1 投过 not_helpful，但库里的 not_helpful_count 已是 0（历史脏数据）
    state.votes.push({ rating_id: 'r1', user_id: 'user1', is_helpful: 0, created_at: 'x' })
    state.ratings.get('r1')!.not_helpful_count = 0

    const response = await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })

    expect(response.status).toBe(200)
    expect(state.ratings.get('r1')!.not_helpful_count).toBe(0)
    expect(state.ratings.get('r1')!.helpful_count).toBe(1)
    const decrement = state.execCalls.find((c) => /MAX\(0, not_helpful_count - 1\)/.test(c.sql))
    expect(decrement).toBeDefined()
  })

  it('不同 user 各自计一票（去重键是 rating_id + user_id）', async () => {
    await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })
    await POST(post({ helpful: true }, 'user2-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })

    expect(state.ratings.get('r1')!.helpful_count).toBe(2)
    expect(state.votes).toHaveLength(2)
  })

  it('匿名投票：落 anonymous 桶，且匿名之间仍然去重', async () => {
    const first = await POST(post({ helpful: true }), {
      params: Promise.resolve({ id: 'r1' }),
    })
    expect(first.status).toBe(200)
    expect(state.votes[0].user_id).toBe('anonymous')

    const second = await POST(post({ helpful: true }), {
      params: Promise.resolve({ id: 'r1' }),
    })
    expect(second.status).toBe(200)
    expect(state.ratings.get('r1')!.helpful_count).toBe(1)
    expect(state.votes).toHaveLength(1)
  })

  it('无效 token 视为匿名（不伪造他人身份）', async () => {
    await POST(post({ helpful: true }, 'bogus-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })
    expect(state.votes[0].user_id).toBe('anonymous')
  })

  it('缺少 helpful / is_helpful → 400 且 error.type 为 VALIDATION_ERROR', async () => {
    const response = await POST(post({}), { params: Promise.resolve({ id: 'r1' }) })
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('VALIDATION_ERROR')
    expect(state.votes).toHaveLength(0)
  })

  it('helpful 为非布尔 → 400', async () => {
    const response = await POST(post({ helpful: 'yes' }), {
      params: Promise.resolve({ id: 'r1' }),
    })
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.type).toBe('VALIDATION_ERROR')
    expect(state.votes).toHaveLength(0)
  })

  it('is_helpful 为非布尔 → 400', async () => {
    const response = await POST(post({ is_helpful: 1 }), {
      params: Promise.resolve({ id: 'r1' }),
    })
    expect(response.status).toBe(400)
    expect(state.votes).toHaveLength(0)
  })

  it('同时接受 is_helpful 字段名（向后兼容）', async () => {
    const response = await POST(post({ is_helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })

    expect(response.status).toBe(200)
    expect(state.ratings.get('r1')!.helpful_count).toBe(1)
    expect(state.votes[0]).toMatchObject({ user_id: 'user1', is_helpful: 1 })
  })

  it('两个字段同时给出时以 helpful 为准', async () => {
    const response = await POST(
      post({ helpful: true, is_helpful: false }, 'user1-token'),
      { params: Promise.resolve({ id: 'r1' }) }
    )

    expect(response.status).toBe(200)
    expect(state.ratings.get('r1')!.helpful_count).toBe(1)
    expect(state.ratings.get('r1')!.not_helpful_count).toBe(0)
  })

  it('rating 不存在 → 404', async () => {
    const response = await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'missing' }),
    })
    const data = await response.json()

    expect(response.status).toBe(404)
    expect(data.error.type).toBe('NOT_FOUND')
    expect(state.votes).toHaveLength(0)
  })

  it('非法 JSON → 400', async () => {
    const response = await POST(post('{invalid json}'), {
      params: Promise.resolve({ id: 'r1' }),
    })
    expect(response.status).toBe(400)
  })

  it('成功响应包含更新后的计数与 user_vote', async () => {
    const response = await POST(post({ helpful: true }, 'user1-token'), {
      params: Promise.resolve({ id: 'r1' }),
    })
    const data = await response.json()

    expect(data.success).toBe(true)
    expect(data.data.helpful_count).toBe(1)
    expect(data.data.not_helpful_count).toBe(0)
    expect(data.data.user_vote).toBe(true)
  })
})
