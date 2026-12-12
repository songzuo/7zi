/**
 * DELETE /api/issues/[number] 端点测试
 *
 * 关键语义：GitHub Issues 不支持 DELETE，本端点实现「关闭 + archived 标签」
 * 的语义等价删除 —— 断言两步调用顺序与 URL。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DELETE } from '../[number]/route'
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

const PATH = '/api/issues/7'

describe('DELETE /api/issues/[number]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GITHUB_TOKEN = 'server-token'
    asUser([Role.MANAGER])
    vi.mocked(global.fetch).mockResolvedValue(okResponse({ number: 7 }))
  })

  afterEach(() => {
    delete process.env.GITHUB_TOKEN
  })

  it('未鉴权应返回 401 且不请求 GitHub', async () => {
    const res = await DELETE(makeRequest('DELETE', PATH, { auth: false }), makeContext('7'))

    expect(res.status).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('member 角色应返回 403 且不请求 GitHub', async () => {
    asUser([Role.MEMBER])

    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))

    expect(res.status).toBe(403)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('非法编号应返回 400 且不请求 GitHub', async () => {
    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('0'))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('未配置 GITHUB_TOKEN 应返回 503 且不发出 fetch', async () => {
    delete process.env.GITHUB_TOKEN

    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))

    expect(res.status).toBe(503)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('应走「关闭 + archived 标签」两步，且不调用 GitHub 的 DELETE 端点', async () => {
    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(global.fetch).toHaveBeenCalledTimes(2)

    const close = fetchCall(0)
    expect(close.init.method).toBe('PATCH')
    expect(close.url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/7')
    expect(JSON.parse(close.init.body as string)).toEqual({ state: 'closed' })

    const label = fetchCall(1)
    expect(label.init.method).toBe('POST')
    expect(label.url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/7/labels')
    expect(JSON.parse(label.init.body as string)).toEqual({ labels: ['archived'] })

    expect(close.init.method).not.toBe('DELETE')
  })

  it('无 Authorization 头但带 httpOnly auth_token cookie 时应通过鉴权', async () => {
    const request = makeRequest('DELETE', PATH, { auth: false })
    request.cookies.set('auth_token', VALID_TOKEN)

    const res = await DELETE(request, makeContext('7'))

    expect(res.status).toBe(200)
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('响应体应标注这是语义等价而非真删除', async () => {
    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))
    const body = await res.json()

    expect(body.data.deleted).toBe(false)
    expect(body.data.semanticEquivalent).toBe(true)
    expect(body.data.state).toBe('closed')
    expect(body.data.labels).toEqual(['archived'])
  })

  it('第一步（关闭）失败时应直接返回错误且不执行第二步', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(upstreamError(404))

    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))

    expect(res.status).toBe(404)
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  it('第二步（打标签）失败时应返回错误', async () => {
    vi.mocked(global.fetch)
      .mockResolvedValueOnce(okResponse({ number: 7 }))
      .mockResolvedValueOnce(upstreamError(422))

    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))

    expect(res.status).toBe(400)
  })
})
