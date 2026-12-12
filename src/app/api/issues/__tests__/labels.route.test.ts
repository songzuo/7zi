/**
 * POST /api/issues/[number]/labels 端点测试
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST } from '../[number]/labels/route'
import { Role } from '@/lib/permissions/types'
import { fetchCall, makeContext, makeRequest, okResponse, upstreamError } from './helpers'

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

describe('POST /api/issues/[number]/labels', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.GITHUB_TOKEN = 'server-token'
    asUser([Role.MANAGER])
    vi.mocked(global.fetch).mockResolvedValue(okResponse({ number: 7, labels: [] }))
  })

  afterEach(() => {
    delete process.env.GITHUB_TOKEN
  })

  it('未鉴权应返回 401 且不请求 GitHub', async () => {
    const res = await POST(makeRequest('POST', PATH, { body: { labels: ['archived'] }, auth: false }), makeContext('7'))

    expect(res.status).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('guest 角色应返回 403', async () => {
    asUser([Role.GUEST])

    const res = await POST(makeRequest('POST', PATH, { body: { labels: ['archived'] } }), makeContext('7'))

    expect(res.status).toBe(403)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('非法编号应返回 400', async () => {
    const res = await POST(makeRequest('POST', PATH, { body: { labels: ['archived'] } }), makeContext('x1'))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('labels 为空数组应返回 400', async () => {
    const res = await POST(makeRequest('POST', PATH, { body: { labels: [] } }), makeContext('7'))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('labels 含非字符串应返回 400', async () => {
    const res = await POST(makeRequest('POST', PATH, { body: { labels: [{ a: 1 }] } }), makeContext('7'))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('未配置 GITHUB_TOKEN 应返回 503 且不发出 fetch', async () => {
    delete process.env.GITHUB_TOKEN

    const res = await POST(makeRequest('POST', PATH, { body: { labels: ['archived'] } }), makeContext('7'))

    expect(res.status).toBe(503)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('成功时应 POST 正确的 GitHub URL 与请求体', async () => {
    const res = await POST(makeRequest('POST', PATH, { body: { labels: ['archived'] } }), makeContext('7'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)

    const { url, init } = fetchCall(0)
    expect(init.method).toBe('POST')
    expect(url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/7/labels')
    expect((init.headers as Record<string, string>).Authorization).toBe('token server-token')
    expect(JSON.parse(init.body as string)).toEqual({ labels: ['archived'] })
  })

  it('GitHub 403 应映射为 429', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(upstreamError(403))

    const res = await POST(makeRequest('POST', PATH, { body: { labels: ['archived'] } }), makeContext('7'))

    expect(res.status).toBe(429)
  })
})
