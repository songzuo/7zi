/**
 * DELETE /api/issues/[number] 端点测试
 * 关闭 + archived 标签的语义等价删除
 * 路径自身 __tests__ 目录（[number]/__tests__/route.test.ts）
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { DELETE } from '../route'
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

  /* 1) Success path （正常请求，正常参数） */
  it('应返回 200 并执行语义删除（关闭 + archived 标签）', async () => {
    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data.deleted).toBe(false)
    expect(body.data.semanticEquivalent).toBe(true)
    expect(body.data.state).toBe('closed')
    expect(body.data.labels).toEqual(['archived'])

    // 两次调用：关闭 + 打标签
    expect(global.fetch).toHaveBeenCalledTimes(2)

    const close = fetchCall(0)
    expect(close.init.method).toBe('PATCH')
    expect(close.url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/7')
    expect(JSON.parse(close.init.body as string)).toEqual({ state: 'closed' })

    const label = fetchCall(1)
    expect(label.init.method).toBe('POST')
    expect(label.url).toBe('https://api.github.com/repos/songzhuo/openclaw-workspace/issues/7/labels')
    expect(JSON.parse(label.init.body as string)).toEqual({ labels: ['archived'] })
  })

  /* 2) Auth 401 Unauthorized */
  it('未鉴权应返回 401 且不请求 GitHub', async () => {
    const res = await DELETE(makeRequest('DELETE', PATH, { auth: false }), makeContext('7'))

    expect(res.status).toBe(401)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 3) Auth 403 Forbidden */
  it('member 角色应返回 403', async () => {
    asUser([Role.MEMBER])

    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))

    expect(res.status).toBe(403)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 4) Invalid / boundary params → 400 */
  it.each([
    ['非法编号', 'abc'],
    ['零编号', '0'],
    ['负数编号', '-1'],
  ])('%s 应返回 400 且不调用 GitHub', async (_desc, number) => {
    const res = await DELETE(makeRequest('DELETE', PATH), makeContext(number))

    expect(res.status).toBe(400)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  /* 5) 未配置 GITHUB_TOKEN 应返回 503 且不发出 fetch */
  it('未配置 GITHUB_TOKEN 时返回 503 且不发出 fetch', async () => {
    delete process.env.GITHUB_TOKEN

    const res = await DELETE(makeRequest('DELETE', PATH), makeContext('7'))

    expect(res.status).toBe(503)
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
