/**
 * PATCH /api/issues/7/state 端点测试
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PATCH } from '../route'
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

const PATH = '/api/issues/7/state'

describe('PATCH /api/issues/7/state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GITHUB_TOKEN = 'server-token'
    asUser([Role.MANAGER])
    vi.mocked(global.fetch).mockResolvedValue(okResponse({ number: 7, state: 'closed' }))
  })

  afterEach(() => {
    delete process.env.GITHUB_TOKEN
  })

  /* 1) Success path */
  it('成功时应 PATCH 正确的 GitHub URL 并返回 200', async () => {
    const res = await PATCH(
      makeRequest('PATCH', PATH, { body: { state: 'closed' } }),
      makeContext('7')
    )
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.state).toBe('closed')

    const { url, init } = fetchCall(0)
    expect(init.method).toBe('PATCH')
    expect(url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/7')
    expect((init.headers as Record<string, string>).Authorization).toBe('token server-token')
    expect(JSON.parse(init.body as string)).toEqual({ state: 'closed' })
  })

  /* 2) Auth 401 Unauthorized */
  it('未携带 Authorization 头应返回 401 且不请求 GitHub', async () => {
    const res = await PATCH(
      makeRequest('PATCH', PATH, { body: { state: 'closed' }, auth: false }),
      makeContext('7')
    )

    expect(res.status).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 3) Auth 403 Forbidden */
  it('member 角色应返回 403', async () => {
    asUser([Role.MEMBER])

    const res = await PATCH(
      makeRequest('PATCH', PATH, { body: { state: 'closed' } }),
      makeContext('7')
    )

    expect(res.status).toBe(403)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 4) Invalid / boundary params → 400 */
  it.each([
    ['非法编号', 'abc', { state: 'closed' }],
    ['0 / 负数编号', '0', { state: 'closed' }],
    ['负数编号', '-3', { state: 'closed' }],
    ['非法 state 值', '7', { state: 'banana' }],
    ['缺 state', '7', {}],
    ['state 非字符串', '7', { state: 1 }],
  ])('%s 应返回 400 且不调用 GitHub', async (_desc, number, body) => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body }), makeContext(number))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 5) 非法 owner/repo → 400 */
  it('owner/repo 非法时应返回 400 且不调用 GitHub', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `${PATH}?owner=..`, { body: { state: 'closed' } }),
      makeContext('7')
    )

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 6) 上游 404 → 404 */
  it('GitHub 返回 404 时应映射为 404', async () => {
    vi.mocked(global.fetch).mockResolvedValue(upstreamError(404, 'Not Found'))

    const res = await PATCH(
      makeRequest('PATCH', PATH, { body: { state: 'closed' } }),
      makeContext('7')
    )

    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.success).toBe(false)
  })
})
