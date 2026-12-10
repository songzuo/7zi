/**
 * 回归测试：ratings / feedback 不再信任客户端自报身份（P1 越权修复）
 *
 * 历史缺陷：
 * - ratings POST 用 `body.user_id`、DELETE/helpful 用 `x-user-id` 头当作真实身份，
 *   且 DELETE 存在 `userId !== 'admin'` 的硬编码管理员旁路 —— 传
 *   `x-user-id: admin` 或任意冒名头即可改删他人评分。
 * - feedback POST 同样用 `body.user_id` 归属。
 *
 * 修复后：身份只来自已验签 Bearer token（可选鉴权）；匿名提交归属 'anonymous'，
 * 匿名请求不得改删任何记录（包括匿名记录，避免共享桶互删）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { POST as POST_RATING, DELETE_RATING } from '@/app/api/ratings/route'
import { verify } from '@/lib/auth/jwt'

const mockDb = {
  query: vi.fn(),
  queryRows: vi.fn(),
  exec: vi.fn(),
}

vi.mock('@/lib/feedback/anti-spam', () => ({
  detectSpam: vi.fn(() => Promise.resolve({ is_spam: false, reason: '', score: 0 })),
}))

vi.mock('@/lib/db/index', () => ({
  getDatabaseAsync: vi.fn(async () => mockDb),
}))

vi.mock('@/lib/db/query-optimizations', () => ({
  getOptimizedRatingStats: vi.fn(() =>
    Promise.resolve({ average: 0, total: 0, distribution: {} }),
  ),
  getOptimizedFeedbackStats: vi.fn(() =>
    Promise.resolve({ total: 0, byStatus: {}, byType: {} }),
  ),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

function mockToken(sub: string | null, opts?: { isAdmin?: boolean }) {
  vi.mocked(verify).mockResolvedValue(
    sub
      ? {
          valid: true,
          payload: {
            sub,
            role: opts?.isAdmin ? 'admin' : 'user',
            roles: opts?.isAdmin ? ['admin'] : [],
          },
        }
      : { valid: false, error: 'Invalid token' },
  )
}

function ratingRequest(headers: Record<string, string> = {}, body: Record<string, unknown> = {}) {
  return new NextRequest('http://localhost/api/ratings/1', {
    method: 'DELETE',
    headers,
    body: JSON.stringify(body) || undefined,
  })
}

describe('ratings identity (security regression)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDb.queryRows.mockReset()
    mockDb.exec.mockReset()
    mockDb.query.mockReset()
  })

  it('DELETE: x-user-id: admin 头无法绕过归属校验（原旁路）', async () => {
    mockToken(null)
    mockDb.queryRows.mockReturnValueOnce([{ id: '1', user_id: 'user1', rating: 5 }])

    const request = ratingRequest({ 'x-user-id': 'admin' })
    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(403)
    expect(mockDb.exec).not.toHaveBeenCalledWith(expect.stringContaining('DELETE FROM ratings'))
  })

  it('DELETE: 冒名 x-user-id 不能删除他人评分', async () => {
    mockToken(null)
    mockDb.queryRows.mockReturnValueOnce([{ id: '1', user_id: 'user1', rating: 5 }])

    const request = ratingRequest({ 'x-user-id': 'user1' })
    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(403)
  })

  it('DELETE: 验签通过的归属者本人可删除自己的评分', async () => {
    mockToken('user1')
    mockDb.queryRows.mockReturnValueOnce([{ id: '1', user_id: 'user1', rating: 5 }])

    const request = ratingRequest({ authorization: 'Bearer valid-token' })
    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('DELETE: 验签管理员可删除任意评分', async () => {
    mockToken('admin-1', { isAdmin: true })
    mockDb.queryRows.mockReturnValueOnce([{ id: '1', user_id: 'user1', rating: 5 }])

    const request = ratingRequest({ authorization: 'Bearer admin-token' })
    const response = await DELETE_RATING(request, { params: Promise.resolve({ id: '1' }) })

    expect(response.status).toBe(200)
  })

  it('POST: body.user_id 自报身份被忽略，未认证归属 anonymous（无法冒名）', async () => {
    mockToken(null)
    // 无既有评分 + 创建后回查
    mockDb.queryRows
      .mockReturnValueOnce([])
      .mockReturnValueOnce([{ id: 'new-1', user_id: 'anonymous', metadata: null, verified: 0 }])

    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        target_type: 'agent',
        target_id: 'agent1',
        rating: 5,
        user_id: 'victim-user',
      }),
    })
    const response = await POST_RATING(request)

    expect(response.status).toBe(200)
    // INSERT 的 user_id 参数位必须为 'anonymous'，不得是自报的 victim-user
    const insertCall = mockDb.exec.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO ratings'),
    )
    expect(insertCall).toBeDefined()
    const params = insertCall![1] as unknown[]
    expect(params).toContain('anonymous')
    expect(params).not.toContain('victim-user')
  })

  it('POST: 验签通过时归属为 token 的真实 sub', async () => {
    mockToken('real-user-9')
    mockDb.queryRows
      .mockReturnValueOnce([])
      .mockReturnValueOnce([{ id: 'new-2', user_id: 'real-user-9', metadata: null, verified: 0 }])

    const request = new NextRequest('http://localhost/api/ratings', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer valid-token' },
      body: JSON.stringify({
        target_type: 'agent',
        target_id: 'agent1',
        rating: 4,
        user_id: 'victim-user',
      }),
    })
    const response = await POST_RATING(request)

    expect(response.status).toBe(200)
    const insertCall = mockDb.exec.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO ratings'),
    )
    expect(insertCall).toBeDefined()
    const params = insertCall![1] as unknown[]
    expect(params).toContain('real-user-9')
    expect(params).not.toContain('victim-user')
  })
})
