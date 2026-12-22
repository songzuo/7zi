/**
 * Tests for Ratings API routes
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { GET, POST, GET_RATING, DELETE_RATING } from '@/app/api/ratings/route'
// R310-A：原先 `POST_HELPFUL` 具名导出（死代码，Next.js 从不绑定）已删除；
// 「有用」投票的唯一权威实现是路由文件里的 POST。
import { POST as POST_HELPFUL } from '@/app/api/ratings/[id]/helpful/route'
import { NextRequest } from 'next/server'
import type { DatabaseConnection } from '@/lib/db/index'

// Mock dependencies
vi.mock('@/lib/feedback/anti-spam', () => ({
  detectSpam: vi.fn(() => Promise.resolve({ is_spam: false, reason: '', score: 0 })),
}))

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({
  logger: { auth: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}))

vi.mock('@/lib/api/api-logger', () => ({
  logRequestStart: vi.fn(() => ({ path: '/api/ratings', method: 'GET' })),
  logRequestComplete: vi.fn(),
  logRequestError: vi.fn(),
}))

vi.mock('@/lib/api/error-handler', () => ({
  createSuccessResponse: vi.fn((data, status = 200) => {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
  createErrorResponse: vi.fn(error => {
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
  createValidationError: vi.fn(message => {
    return new Response(JSON.stringify({ error: message }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
  createUnauthorizedError: vi.fn(message => {
    return new Response(JSON.stringify({ error: message }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
  createForbiddenError: vi.fn(message => {
    return new Response(JSON.stringify({ error: message }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
  createNotFoundError: vi.fn(message => {
    return new Response(JSON.stringify({ error: message }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })
  }),
}))

vi.mock('@/lib/db/query-optimizations', () => ({
  getOptimizedRatingStats: vi.fn(() =>
    Promise.resolve({
      average: 3.5,
      total: 100,
      distribution: { 1: 10, 2: 15, 3: 30, 4: 30, 5: 15 },
    })
  ),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(async (token: string) => {
    if (token === 'user1-token') {
      return { valid: true, payload: { sub: 'user1', role: 'user', roles: [] } }
    }
    if (token === 'admin-token') {
      return { valid: true, payload: { sub: 'admin-user', role: 'admin', roles: ['admin'] } }
    }
    if (token === 'user2-token') {
      return { valid: true, payload: { sub: 'user2', role: 'user', roles: [] } }
    }
    return { valid: false, error: 'Invalid token' }
  }),
}))

// 路由真实身份通道是 resolveOptionalAuth（只认 Bearer 验签结果）；
// 按 token 映射确定性身份，避免真实模块与 jwt mock 的二次验签漂移与队列污染。
vi.mock('@/lib/api/optional-auth', () => ({
  resolveOptionalAuth: vi.fn(async (request: NextRequest) => {
    const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim()
    if (token === 'user1-token') return { userId: 'user1', isAdmin: false }
    if (token === 'admin-token') return { userId: 'admin-user', isAdmin: true }
    if (token === 'user2-token') return { userId: 'user2', isAdmin: false }
    return { userId: null, isAdmin: false }
  }),
  canAccessOwnedRecord: vi.fn((recordUserId: string | null | undefined, identity: { userId?: string | null; isAdmin?: boolean }) => {
    if (identity.isAdmin) return true
    if (!identity.userId) return false
    return !!recordUserId && recordUserId === identity.userId
  }),
}))

const mockDb = {
  query: vi.fn(),
  queryRows: vi.fn(),
  prepare: vi.fn(),
  exec: vi.fn(),
  batch: vi.fn(),
  pragma: vi.fn(),
  getConnection: vi.fn(),
  beginTransaction: vi.fn(),
  commit: vi.fn(),
  rollback: vi.fn(),
  isInTransaction: vi.fn().mockReturnValue(false),
}
// Single adapter: mockDb is a partial vi.fn() stub, not a real DatabaseConnection
// (src/lib/db/connection.ts:229-246 requires typed query/get/prepare/batch...).
// Route only calls queryRows/exec (ratings/route.ts), so cast once here and reuse.
const mockDbConnection = mockDb as unknown as DatabaseConnection

// Get the mocked function
const { getDatabaseAsync } = await import('@/lib/db/index')

describe('GET /api/ratings', () => {
  beforeEach(() => {
    // mockReset 必须清掉上一例残留的 mockReturnValueOnce 队列；
    // ratings 路由还有模块级 LRU 列表缓存，用例间数据互串会让
    // “不存在”用例命中缓存假 200、分页用例拿到旧 meta。
    vi.resetAllMocks()
    mockDb.queryRows.mockReset()
    mockDb.exec.mockReset()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDbConnection)
  })

  it('should return ratings list', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 5 }]).mockReturnValueOnce([
      {
        id: '1',
        user_id: 'user1',
        target_type: 'agent',
        target_id: 'agent1',
        rating: 5,
        title: 'Great!',
        description: 'Excellent work',
        metadata: JSON.stringify({ tags: ['awesome'] }),
        helpful_count: 10,
        not_helpful_count: 1,
        verified: 1,
        created_at: '2024-01-01',
        updated_at: '2024-01-01',
      },
    ])

    const request = new NextRequest('http://localhost/api/ratings')
    const response = await GET(request)

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(Array.isArray(data.ratings)).toBe(true)
    expect(data.meta).toBeDefined()
    expect(data.stats).toBeDefined()
  })

  it('should apply filters', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 1 }]).mockReturnValueOnce([])

    const request = new NextRequest(
      'http://localhost/api/ratings?user_id=user1&rating_min=4&status=approved'
    )
    const response = await GET(request)

    expect(response.status).toBe(200)
  })

  it('T1005：非法 target_type/status → 忽略过滤', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 0 }]).mockReturnValueOnce([])
    const request = new NextRequest('http://localhost/api/ratings?target_type=bogus&status=banana')
    const response = await GET(request)
    expect(response.status).toBe(200)
    const joined = JSON.stringify(mockDb.queryRows.mock.calls)
    expect(joined).not.toContain('bogus')
  })

  it('should handle pagination', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 100 }]).mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/ratings?page=2&per_page=10')
    const response = await GET(request)

    const data = await response.json()
    expect(data.meta.page).toBe(2)
    expect(data.meta.per_page).toBe(10)
    expect(data.meta.total_pages).toBe(10)
  })

  it('should limit per_page to maximum 100', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 0 }]).mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/ratings?per_page=200')
    const response = await GET(request)

    expect(response.status).toBe(200)
    expect(mockDb.queryRows).toHaveBeenCalledWith(
      expect.any(String),
      expect.arrayContaining([100, expect.any(Number)])
    )
  })
})

describe('POST /api/ratings', () => {
  beforeEach(() => {
    // mockReset 必须清掉上一例残留的 mockReturnValueOnce 队列；
    // ratings 路由还有模块级 LRU 列表缓存，用例间数据互串会让
    // “不存在”用例命中缓存假 200、分页用例拿到旧 meta。
    vi.resetAllMocks()
    mockDb.queryRows.mockReset()
    mockDb.exec.mockReset()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDbConnection)
  })

  it('should create a new rating', async () => {
    mockDb.queryRows.mockReturnValueOnce([]).mockReturnValueOnce([{id:'new',user_id:'anonymous',metadata:null,verified:0}])

    const ratingData = {
      target_type: 'agent',
      target_id: 'agent1',
      rating: 5,
      title: 'Excellent',
      description: 'Great work!',
    }

    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify(ratingData),
    })

    const response = await POST(request)

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalled()
  })

  it('should validate required fields', async () => {
    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify({ rating: 5 }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should validate rating range', async () => {
    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify({
        target_type: 'agent',
        target_id: 'agent1',
        rating: 6,
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should validate target_type', async () => {
    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify({
        target_type: 'invalid',
        target_id: 'agent1',
        rating: 5,
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should validate title length', async () => {
    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify({
        target_type: 'agent',
        target_id: 'agent1',
        rating: 5,
        title: 'a'.repeat(101),
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should validate description length', async () => {
    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify({
        target_type: 'agent',
        target_id: 'agent1',
        rating: 5,
        title: 'Test',
        description: 'a'.repeat(1001),
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should detect spam', async () => {
    const { detectSpam } = await import('@/lib/feedback/anti-spam')
    vi.mocked(detectSpam).mockResolvedValueOnce({ is_spam: true, reason: 'Too many submissions', score: 0.9 })

    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify({
        target_type: 'agent',
        target_id: 'agent1',
        rating: 5,
        title: 'Spam title',
        description: 'Spam description',
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(401)
  })

  it('should update existing rating', async () => {
    mockDb.queryRows.mockReturnValueOnce([{
      id: '1',
      user_id: 'anonymous',
      target_type: 'agent',
      target_id: 'agent1',
      rating: 4, metadata: null,
    }]).mockReturnValueOnce([{id:'1',user_id:'anonymous',metadata:null,verified:0}])

    const ratingData = {
      target_type: 'agent',
      target_id: 'agent1',
      rating: 5,
      title: 'Updated',
    }

    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify(ratingData),
    })

    const response = await POST(request)

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE ratings'),
      expect.arrayContaining([
        5,
        'Updated',
        null,
        expect.any(String),
        expect.any(String),
        expect.anything(),
      ])
    )
  })

  it('should handle errors', async () => {
    mockDb.queryRows.mockImplementationOnce(() => {
      throw new Error('Database error')
    })

    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      body: JSON.stringify({
        target_type: 'agent',
        target_id: 'agent1',
        rating: 5,
        title: 'Test',
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(500)
  })
})

describe('GET_RATING /api/ratings/[id]', () => {
  beforeEach(() => {
    // mockReset 必须清掉上一例残留的 mockReturnValueOnce 队列；
    // ratings 路由还有模块级 LRU 列表缓存，用例间数据互串会让
    // “不存在”用例命中缓存假 200、分页用例拿到旧 meta。
    vi.resetAllMocks()
    mockDb.queryRows.mockReset()
    mockDb.exec.mockReset()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDbConnection)
  })

  it('should return single rating', async () => {
    mockDb.queryRows.mockReturnValueOnce([{id:'1',rating:5,metadata:JSON.stringify({tags:['great']}),verified:1}])

    const request = new NextRequest('http://localhost/api/ratings/1')
    const response = await GET_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should return 404 for non-existent rating', async () => {
    mockDb.queryRows.mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/ratings/999')
    const response = await GET_RATING(request, { params: Promise.resolve({ id: '999' }) })

    expect(response.status).toBe(404)
  })
})

describe('DELETE_RATING /api/ratings/[id]', () => {
  beforeEach(() => {
    // mockReset 必须清掉上一例残留的 mockReturnValueOnce 队列；
    // ratings 路由还有模块级 LRU 列表缓存，用例间数据互串会让
    // “不存在”用例命中缓存假 200、分页用例拿到旧 meta。
    vi.resetAllMocks()
    mockDb.queryRows.mockReset()
    mockDb.exec.mockReset()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDbConnection)
  })

  it('should delete rating owned by user', async () => {
    mockDb.queryRows.mockReturnValueOnce([{id:'1',user_id:'user1',rating:5}])

    const request = new NextRequest('http://localhost/api/ratings/1', {
      headers: { authorization: 'Bearer user1-token' },
    })

    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalledWith('DELETE FROM ratings WHERE id = ?', ['1'])
  })

  it('should allow admin to delete any rating', async () => {
    mockDb.queryRows.mockReturnValueOnce([{id:'1',user_id:'user1',rating:5}])

    const request = new NextRequest('http://localhost/api/ratings/1', {
      headers: { authorization: 'Bearer admin-token' },
    })

    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should forbid deletion of other users ratings', async () => {
    mockDb.queryRows.mockReturnValueOnce([{id:'1',user_id:'user1',rating:5}])

    const request = new NextRequest('http://localhost/api/ratings/1', {
      headers: { authorization: 'Bearer user2-token' },
    })

    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(403)
  })

  it('should return 404 for non-existent rating', async () => {
    mockDb.queryRows.mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/ratings/999', {
      headers: { authorization: 'Bearer user1-token' },
    })

    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '999' }) })

    expect(response.status).toBe(404)
  })

  it('should ignore forged x-user-id admin header', async () => {
    mockDb.queryRows.mockReturnValueOnce([{id:'1',user_id:'user1',rating:5}])

    const request = new NextRequest('http://localhost/api/ratings/1', {
      headers: { 'x-user-id': 'admin' },
    })

    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(403)
    expect(mockDb.exec).not.toHaveBeenCalledWith('DELETE FROM ratings WHERE id = ?', ['1'])
  })
})

describe('POST_HELPFUL /api/ratings/[id]/helpful', () => {
  beforeEach(() => {
    // mockReset 必须清掉上一例残留的 mockReturnValueOnce 队列；
    // ratings 路由还有模块级 LRU 列表缓存，用例间数据互串会让
    // “不存在”用例命中缓存假 200、分页用例拿到旧 meta。
    vi.resetAllMocks()
    mockDb.queryRows.mockReset()
    mockDb.exec.mockReset()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDbConnection)
  })

  it('should mark rating as helpful', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{id:'1',helpful_count:10,not_helpful_count:1}])
      .mockReturnValueOnce([])
      .mockReturnValueOnce([{id:'1',helpful_count:11,not_helpful_count:1}])

    const request = new NextRequest('http://localhost/api/ratings/1/helpful', {
      method: 'POST',
      body: JSON.stringify({ is_helpful: true }),
      headers: { authorization: 'Bearer user1-token' },
    })

    const response = await POST_HELPFUL(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should mark rating as not helpful', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{id:'1',helpful_count:10,not_helpful_count:1}])
      .mockReturnValueOnce([])
      .mockReturnValueOnce([{id:'1',helpful_count:10,not_helpful_count:2}])

    const request = new NextRequest('http://localhost/api/ratings/1/helpful', {
      method: 'POST',
      body: JSON.stringify({ is_helpful: false }),
      headers: { authorization: 'Bearer user1-token' },
    })

    const response = await POST_HELPFUL(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should update existing vote', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{id:'1',helpful_count:10,not_helpful_count:1}])
      .mockReturnValueOnce([{rating_id:'1',user_id:'user1',is_helpful:1}])
      .mockReturnValueOnce([{id:'1',helpful_count:9,not_helpful_count:2}])

    const request = new NextRequest('http://localhost/api/ratings/1/helpful', {
      method: 'POST',
      body: JSON.stringify({ is_helpful: false }),
      headers: { authorization: 'Bearer user1-token' },
    })

    const response = await POST_HELPFUL(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should validate is_helpful parameter', async () => {
    const request = new NextRequest('http://localhost/api/ratings/1/helpful', {
      method: 'POST',
      body: JSON.stringify({ is_helpful: 'not-a-boolean' }),
    })

    const response = await POST_HELPFUL(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(400)
  })

  it('should return 404 for non-existent rating', async () => {
    mockDb.queryRows.mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/ratings/999/helpful', {
      method: 'POST',
      body: JSON.stringify({ is_helpful: true }),
    })

    const response = await POST_HELPFUL(request, { params: Promise.resolve({ id: '999' }) })

    expect(response.status).toBe(404)
  })
})
