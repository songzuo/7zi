/**
 * POST /api/issues/7/labels 端点测试
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from '../route'
import { Role } from '@/lib/permissions/types'
import { fetchCall, makeContext, makeRequest, okResponse, upstreamError } from '../../__tests__/helpers'

const h = vi.hoisted(() => ({
  authenticateToken: vi.fn(),
  getUserPermissionContext: vi.fn(),
}))

vi.mock('@/lib/auth/service', () => ({ authenticateToken: h.authenticateToken }))
vi.mock('@/lib/permissions/repository', () => ({
  getUserPermissionContext: h.getUserPermissionContext,
}))
// 全局 setup 把 middleware-rbac mock 成直通；这里换回真实实现以测试鉴权分支。
vi.mock('@/lib/auth/middleware-rbac', async (importOriginal) =>
  importOriginal<typeof import('@/lib/auth/middleware-rbac')>()
)
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

global.fetch = vi.fn()

function asUser(roles: Role[]) {
  h.authenticateToken.mockResolvedValue({
    context: { userId: 'u1', email: 'a@b.c', role: roles[0], roles, permissions: [] },
  })
  h.getUserPermissionContext.mockResolvedValue({ userId: 'u1', roles, permissions: [] })
}

const PATH = '/api/issues/7/labels'

describe('POST /api/issues/7/labels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GITHUB_TOKEN = 'server-token'
    asUser([Role.MANAGER])
    vi.mocked(global.fetch).mockResolvedValue(okResponse({ number: 7, labels: [] }))
  })

  afterEach(() => {
    delete process.env.GITHUB_TOKEN
  })

  /* 1) Success path */
  it('成功时应 POST 正确的 GitHub URL 与请求体并返回 200', async () => {
    const res = await POST(
      makeRequest('POST', PATH, { body: { labels: ['archived'] } }),
      makeContext('7')
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)

    const { url, init } = fetchCall(0)
    expect(init.method).toBe('POST')
    expect(url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/7/labels')
    expect((init.headers as Record<string, string>).Authorization).toBe('token server-token')
    expect(JSON.parse(init.body as string)).toEqual({ labels: ['archived'] })
  })

  /* 2) Auth 401 Unauthorized */
  it('未鉴权应返回 401 且不请求 GitHub', async () => {
    const res = await POST(
      makeRequest('POST', PATH, { body: { labels: ['archived'] }, auth: false }),
      makeContext('7')
    )

    expect(res.status).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 3) Guest role → 403 */
  it('guest 角色应返回 403', async () => {
    asUser([Role.GUEST])

    const res = await POST(
      makeRequest('POST', PATH, { body: { labels: ['archived'] } }),
      makeContext('7')
    )

    expect(res.status).toBe(403)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 4) Invalid / boundary params → 400 */
  it.each([
    ['非法编号', 'x1', { labels: ['archived'] }],
    ['零编号', '0', { labels: ['archived'] }],
    ['负数编号', '-1', { labels: ['archived'] }],
    ['空数组', '7', { labels: [] }],
    ['非字符串元素', '7', { labels: [{ a: 1 }] }],
    ['空字符串元素', '7', { labels: [''] }],
    ['超长元素', '7', { labels: ['x'.repeat(51)] }],
    ['元素个数超限', '7', { labels: Array.from({ length: 21 }, (_, i) => `l${i}`) }],
  ])('%s 应返回 400 且不调用 GitHub', async (_desc, number, body) => {
    const res = await POST(makeRequest('POST', PATH, { body }), makeContext(number))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 5) 非法 owner/repo → 400 */
  it('owner/repo 非法时应返回 400 且不调用 GitHub', async () => {
    const res = await POST(
      makeRequest('POST', `${PATH}?owner=..`, { body: { labels: ['archived'] } }),
      makeContext('7')
    )

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 6) 上游 404 → 404 */
  it('GitHub 返回 404 时应映射为 404', async () => {
    vi.mocked(global.fetch).mockResolvedValue(upstreamError(404, 'Not Found'))

    const res = await POST(
      makeRequest('POST', PATH, { body: { labels: ['archived'] } }),
      makeContext('7')
    )

    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.success).toBe(false)
  })
})
