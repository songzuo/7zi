/**
 * PATCH /api/issues/[number]/state 端点测试
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PATCH } from '../[number]/state/route'
import { Role } from '@/lib/permissions/types'
import {
  VALID_TOKEN,
  fetchCall,
  makeContext,
  makeRequest,
  okResponse,
  upstreamError,
} from './helpers'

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

const PATH = '/api/issues/42/state'

describe('PATCH /api/issues/[number]/state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GITHUB_TOKEN = 'server-token'
    asUser([Role.MANAGER])
    vi.mocked(global.fetch).mockResolvedValue(okResponse({ number: 42, state: 'closed' }))
  })

  afterEach(() => {
    delete process.env.GITHUB_TOKEN
  })

  it('未携带 Authorization 头应返回 401 且不请求 GitHub', async () => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' }, auth: false }), makeContext('42'))

    expect(res.status).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('角色为 member 应返回 403 且不请求 GitHub', async () => {
    asUser([Role.MEMBER])

    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('42'))

    expect(res.status).toBe(403)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('非法 issue 编号应返回 400 且不请求 GitHub', async () => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('abc'))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('0 / 负数编号应返回 400', async () => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('0'))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('非法 state 应返回 400 且不请求 GitHub', async () => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'banana' } }), makeContext('42'))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('未配置 GITHUB_TOKEN 时返回 503 且不发出 fetch', async () => {
    delete process.env.GITHUB_TOKEN

    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('42'))

    expect(res.status).toBe(503)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('成功时应 PATCH 正确的 GitHub URL 并携带服务端 token', async () => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('42'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.state).toBe('closed')

    const { url, init } = fetchCall(0)
    expect(init.method).toBe('PATCH')
    expect(url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/42')
    expect((init.headers as Record<string, string>).Authorization).toBe('token server-token')
    expect(JSON.parse(init.body as string)).toEqual({ state: 'closed' })
  })

  it('响应体不得泄露 token', async () => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'open' } }), makeContext('42'))
    const text = JSON.stringify(await res.json())

    expect(text).not.toContain('server-token')
  })

  it('GitHub 404 应映射为 404', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(upstreamError(404))

    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('42'))

    expect(res.status).toBe(404)
  })

  it('GitHub 401 应映射为 401', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(upstreamError(401))

    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('42'))

    expect(res.status).toBe(401)
  })

  it('GitHub 403 应映射为 429', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(upstreamError(403))

    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('42'))

    expect(res.status).toBe(429)
  })

  it('无 Authorization 头但带 httpOnly auth_token cookie 时应通过鉴权', async () => {
    const request = makeRequest('PATCH', PATH, { body: { state: 'closed' }, auth: false })
    request.cookies.set('auth_token', VALID_TOKEN)

    const res = await PATCH(request, makeContext('42'))

    expect(res.status).toBe(200)
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('owner 含斜杠（路径穿越尝试）时应返回 400', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `${PATH}?owner=bad%2Fowner`, { body: { state: 'closed' } }),
      makeContext('42')
    )

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('owner 为空串时应返回 400，不得回退默认值', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `${PATH}?owner=`, { body: { state: 'closed' } }),
      makeContext('42')
    )

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('repo 为空串时应返回 400，不得回退默认值', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `${PATH}?repo=`, { body: { state: 'closed' } }),
      makeContext('42')
    )

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('repo 为 ".." 时应返回 400', async () => {
    const res = await PATCH(
      makeRequest('PATCH', `${PATH}?repo=..`, { body: { state: 'closed' } }),
      makeContext('42')
    )

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('未传 owner/repo 时应使用默认仓库并成功调用 GitHub', async () => {
    const res = await PATCH(makeRequest('PATCH', PATH, { body: { state: 'closed' } }), makeContext('42'))

    expect(res.status).toBe(200)
    const { url } = fetchCall(0)
    expect(url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/42')
  })
})
