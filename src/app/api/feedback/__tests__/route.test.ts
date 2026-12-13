/**
 * Tests for Feedback API routes
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST, GET_FEEDBACK, PATCH, DELETE_FEEDBACK } from '@/app/api/feedback/route'
import { NextRequest } from 'next/server'

// Mock dependencies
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
  logRequestStart: vi.fn(() => ({ path: '/api/feedback', method: 'GET' })),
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
    payload: { sub: 'user-1', role: 'user', roles: [] },
  })),
}))

vi.mock('@/lib/feedback/anti-spam', () => ({
  detectSpam: vi.fn(async () => ({ is_spam: false, reason: '', score: 0 })),
}))

vi.mock('@/lib/api/optional-auth', () => ({
  resolveOptionalAuth: vi.fn(async () => ({ userId: null, isAdmin: false })),
  canAccessOwnedRecord: vi.fn(() => false),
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

// Get the mocked function
const { getDatabaseAsync } = await import('@/lib/db/index')

describe('GET /api/feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDb)
  })

  it('should return feedbacks list', async () => {
    // 真实 GET 依次查询：COUNT、列表、附件批量查询（第三段不能为空实现）
    mockDb.queryRows
      .mockReturnValueOnce([{ total: 3 }])
      .mockReturnValueOnce([
      {
        id: '1',
        user_id: 'user1',
        type: 'bug',
        rating: 2,
        title: 'Bug report',
        description: 'Something is broken',
        metadata: JSON.stringify({ severity: 'high' }),
        created_at: '2024-01-01',
        updated_at: '2024-01-01',
      },
      ])
      .mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/feedback')
    const response = await GET(request)

    expect(response.status).toBe(200)
    const data = await response.json()
    expect(Array.isArray(data.feedbacks)).toBe(true)
    expect(data.meta).toBeDefined()
    expect(data.stats).toBeDefined()
  })

  it('should apply filters', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 1 }]).mockReturnValueOnce([])

    const request = new NextRequest(
      'http://localhost/api/feedback?type=bug&status=pending&priority=high'
    )
    const response = await GET(request)

    expect(response.status).toBe(200)
  })

  it('T1005：非法 type/status/priority → 忽略过滤，SQL 不含非法值', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 0 }]).mockReturnValueOnce([])
    const request = new NextRequest(
      'http://localhost/api/feedback?type=bogus&status=banana&priority=critical-ish'
    )
    const response = await GET(request)
    expect(response.status).toBe(200)
    const whereSql = String(mockDb.queryRows.mock.calls.at(-1)?.[0] ?? '')
    expect(whereSql).not.toContain('bogus')
    expect(whereSql).not.toContain('banana')
    expect(whereSql).not.toContain('critical-ish')
  })

  it('should handle search query', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 1 }]).mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/feedback?search=crash')
    const response = await GET(request)

    expect(response.status).toBe(200)
    expect(mockDb.queryRows).toHaveBeenCalledWith(
      expect.stringContaining('title LIKE ? OR description LIKE ?'),
      expect.arrayContaining(['%crash%', '%crash%'])
    )
  })

  it('should handle pagination', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 100 }]).mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/feedback?page=3&per_page=20')
    const response = await GET(request)

    const data = await response.json()
    expect(data.meta.page).toBe(3)
    expect(data.meta.per_page).toBe(20)
    expect(data.meta.total_pages).toBe(5)
  })

  it('should limit per_page to maximum 100', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 0 }]).mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/feedback?per_page=200')
    const response = await GET(request)

    expect(response.status).toBe(200)
  })

  it('should handle date range filters', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ total: 0 }]).mockReturnValueOnce([])

    const request = new NextRequest(
      'http://localhost/api/feedback?start_date=2024-01-01&end_date=2024-12-31'
    )
    const response = await GET(request)

    expect(response.status).toBe(200)
  })
})

describe('POST /api/feedback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDb)
  })

  it('should create a new feedback', async () => {
    mockDb.queryRows.mockReturnValueOnce([{
      id: 'new-feedback-id',
      type: 'bug',
      rating: 2,
      title: 'Bug found',
      description: 'Something is not working',
      metadata: null,
    }])
    const feedbackData = {
      type: 'bug',
      rating: 2,
      title: 'Bug found',
      description: 'Something is not working',
      email: 'user@example.com',
    }

    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify(feedbackData),
    })

    const response = await POST(request)

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO feedbacks'),
      expect.any(Array)
    )
  })

  it('should validate required fields', async () => {
    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ rating: 5 }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should validate rating range', async () => {
    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({
        type: 'bug',
        rating: 6,
        title: 'Test',
        description: 'Test',
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should validate title length', async () => {
    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({
        type: 'bug',
        rating: 5,
        title: 'a'.repeat(101),
        description: 'Test',
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(400)
  })

  it('should validate description length', async () => {
    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({
        type: 'bug',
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
    vi.mocked(detectSpam).mockResolvedValueOnce({ is_spam: true, reason: 'Spam detected', score: 0.95 })

    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({
        type: 'bug',
        rating: 1,
        title: 'Spam title',
        description: 'Spam description',
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(401)
  })

  it('should handle image attachments', async () => {
    mockDb.queryRows.mockReturnValueOnce([{
      id: 'new-feedback-id',
      type: 'bug',
      rating: 2,
      title: 'Bug with screenshot',
      description: 'See screenshot',
      metadata: null,
    }])
    const feedbackData = {
      type: 'bug',
      rating: 2,
      title: 'Bug with screenshot',
      description: 'See screenshot',
      images: [{ name: 'screenshot.png', size: 1024, type: 'image/png' }],
    }

    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify(feedbackData),
    })

    const response = await POST(request)

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO feedback_attachments'),
      expect.any(Array)
    )
  })

  it('should handle errors', async () => {
    mockDb.exec.mockImplementationOnce(() => {
      throw new Error('Database error')
    })

    const request = new NextRequest('http://localhost/api/feedback', {
      method: 'POST',
      body: JSON.stringify({
        type: 'bug',
        rating: 2,
        title: 'Test',
        description: 'Test',
      }),
    })

    const response = await POST(request)

    expect(response.status).toBe(500)
  })
})

describe('GET_FEEDBACK /api/feedback/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDb)
  })

  it('should return single feedback', async () => {
    mockDb.queryRows.mockReturnValueOnce([{
      id: '1',
      type: 'bug',
      rating: 2,
      metadata: JSON.stringify({ severity: 'high' }),
    }])

    const request = new NextRequest('http://localhost/api/feedback/1')
    const response = await GET_FEEDBACK(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should return 404 for non-existent feedback', async () => {
    mockDb.queryRows.mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/feedback/999')
    const response = await GET_FEEDBACK(request, { params: Promise.resolve({ id: '999' }) })

    expect(response.status).toBe(404)
  })
})

describe('PATCH /api/feedback/[id]', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDb)
    const { verify } = await import('@/lib/auth/jwt')
    vi.mocked(verify).mockResolvedValue({
      valid: true,
      payload: { sub: 'admin-1', role: 'admin', roles: ['admin'] },
    } as never)
  })

  it('should update feedback status', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{ id: '1', status: 'pending', metadata: null }])
      .mockReturnValueOnce([{ id: '1', status: 'reviewed', metadata: null }])

    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'PATCH',
      headers: { authorization: 'Bearer admin-token' },
      body: JSON.stringify({
        admin_id: 'admin',
        status: 'reviewed',
      }),
    })

    const response = await PATCH(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should set reviewed_at timestamp', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{ id: '1', status: 'pending', reviewed_at: null, metadata: null }])
      .mockReturnValueOnce([{ id: '1', status: 'reviewed', reviewed_at: '2026-12-13T00:00:00.000Z', metadata: null }])

    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'PATCH',
      headers: { authorization: 'Bearer admin-token' },
      body: JSON.stringify({
        admin_id: 'admin',
        status: 'reviewed',
      }),
    })

    const response = await PATCH(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalledWith(
      expect.stringContaining('reviewed_at = ?'),
      expect.any(Array)
    )
  })

  it('should set resolved_at timestamp', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{ id: '1', status: 'reviewed', resolved_at: null, metadata: null }])
      .mockReturnValueOnce([{ id: '1', status: 'resolved', resolved_at: '2026-12-13T00:00:00.000Z', metadata: null }])

    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'PATCH',
      headers: { authorization: 'Bearer admin-token' },
      body: JSON.stringify({
        admin_id: 'admin',
        status: 'resolved',
      }),
    })

    const response = await PATCH(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalledWith(
      expect.stringContaining('resolved_at = ?'),
      expect.any(Array)
    )
  })

  it('should update priority', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{ id: '1', priority: 'low', metadata: null }])
      .mockReturnValueOnce([{ id: '1', priority: 'high', metadata: null }])

    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'PATCH',
      headers: { authorization: 'Bearer admin-token' },
      body: JSON.stringify({
        admin_id: 'admin',
        priority: 'high',
      }),
    })

    const response = await PATCH(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should update admin_notes', async () => {
    mockDb.queryRows
      .mockReturnValueOnce([{ id: '1', metadata: null }])
      .mockReturnValueOnce([{ id: '1', admin_notes: 'Investigated and fixed', metadata: null }])

    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'PATCH',
      headers: { authorization: 'Bearer admin-token' },
      body: JSON.stringify({
        admin_id: 'admin',
        admin_notes: 'Investigated and fixed',
      }),
    })

    const response = await PATCH(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('should reject non-admin updates', async () => {
    // 默认普通用户验签结果（beforeEach 的管理员覆盖在 PATCH 入口前被本次
    // mockResolvedValueOnce 替换为普通用户）→ 403
    const { verify } = await import('@/lib/auth/jwt')
    vi.mocked(verify).mockResolvedValueOnce({
      valid: true,
      payload: { sub: 'user-1', role: 'user', roles: [] },
    } as never)
    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'PATCH',
      headers: { authorization: 'Bearer user-token' },
      body: JSON.stringify({
        admin_id: 'user',
        status: 'reviewed',
      }),
    })

    const response = await PATCH(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(403)
  })

  it('should return 404 for non-existent feedback', async () => {
    mockDb.queryRows.mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/feedback/999', {
      method: 'PATCH',
      headers: { authorization: 'Bearer admin-token' },
      body: JSON.stringify({
        admin_id: 'admin',
        status: 'reviewed',
      }),
    })

    const response = await PATCH(request, { params: Promise.resolve({ id: '999' }) })

    expect(response.status).toBe(404)
  })
})

describe('DELETE_FEEDBACK /api/feedback/[id]', () => {
  beforeEach(async () => {
    // 该文件前序 PATCH 用例失败时会遗留未消费的 mockReturnValueOnce 队列，
    // clearAllMocks 只清调用记录、不清队列，必须显式清队列再重设实现。
    mockDb.queryRows.mockReset()
    mockDb.exec.mockReset()
    vi.clearAllMocks()
    vi.mocked(getDatabaseAsync).mockResolvedValue(mockDb)
    // 显式重设管理员验签实现，避免被前序用例的 mockResolvedValueOnce/clearAllMocks 污染。
    const { verify } = await import('@/lib/auth/jwt')
    vi.mocked(verify).mockResolvedValue({
      valid: true,
      payload: { sub: 'admin-1', role: 'admin', roles: ['admin'] },
    } as never)
  })

  it('should delete feedback', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ id: '1', type: 'bug' }])

    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'DELETE',
      headers: { authorization: 'Bearer admin-token' },
    })

    const response = await DELETE_FEEDBACK(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
    expect(mockDb.exec).toHaveBeenCalledWith('DELETE FROM feedbacks WHERE id = ?', ['1'])
  })

  it('should return 404 for non-existent feedback', async () => {
    mockDb.queryRows.mockReturnValueOnce([])

    const request = new NextRequest('http://localhost/api/feedback/999', {
      method: 'DELETE',
      headers: { authorization: 'Bearer admin-token' },
    })

    const response = await DELETE_FEEDBACK(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(404)
  })

  it('should handle errors', async () => {
    mockDb.queryRows.mockReturnValueOnce([{ id: '1' }])
    mockDb.exec.mockImplementationOnce(() => {
      throw new Error('Database error')
    })

    const request = new NextRequest('http://localhost/api/feedback/1', {
      method: 'DELETE',
      headers: { authorization: 'Bearer admin-token' },
    })

    const response = await DELETE_FEEDBACK(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(500)
  })
})
