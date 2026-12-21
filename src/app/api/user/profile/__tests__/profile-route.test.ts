/**
 * R304-A — /api/user/profile 路由契约测试
 *
 * 只 mock 两个模块边界：
 *   - @/lib/auth/repository            （数据库读写）
 *   - @/lib/auth/resolve-authenticated-user （身份解析）
 * 被测实现（../route）本身不做任何 mock，走真实代码路径。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const boundary = vi.hoisted(() => ({
  auth: { ok: true, userId: 'user_1' } as
    | { ok: true; userId: string }
    | { ok: false; status: number; error: string },
  users: new Map<string, Record<string, unknown>>(),
  updateCalls: [] as Array<{ id: string; data: Record<string, unknown> }>,
}))

vi.mock('@/lib/auth/resolve-authenticated-user', () => ({
  resolveAuthenticatedUserId: vi.fn(async () => boundary.auth),
  checkRequestedUserId: vi.fn((requested: unknown, userId: string) => {
    if (requested === undefined || requested === null) return null
    if (requested !== userId) {
      return { ok: false, status: 403, error: "Forbidden: cannot modify another user's avatar" }
    }
    return null
  }),
}))

vi.mock('@/lib/auth/repository', () => ({
  getUserById: vi.fn(async (id: string) => {
    const u = boundary.users.get(id)
    return (u ? { ...u } : null) as never
  }),
  updateUser: vi.fn(async (id: string, data: Record<string, unknown>) => {
    boundary.updateCalls.push({ id, data })
    const prev = boundary.users.get(id)
    if (!prev) return null
    const next = { ...prev, ...data }
    if (data.metadata && typeof data.metadata === 'object') {
      next.metadata = { ...(prev.metadata as Record<string, unknown>), ...(data.metadata as Record<string, unknown>) }
    }
    boundary.users.set(id, next)
    return next as never
  }),
}))

import { GET, PATCH } from '../route'

function baseUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user_1',
    email: 'alice@example.com',
    password: 'hashed',
    name: 'Alice',
    avatar: undefined as string | undefined,
    role: 'member',
    roles: [],
    status: 'active',
    permissions: [],
    metadata: {} as Record<string, unknown>,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  }
}

const mkGet = (url = 'http://localhost/api/user/profile') =>
  new NextRequest(url, { method: 'GET' })

const mkPatch = (body: unknown, url = 'http://localhost/api/user/profile') =>
  new NextRequest(url, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })

beforeEach(() => {
  vi.clearAllMocks()
  boundary.auth = { ok: true, userId: 'user_1' }
  boundary.users.clear()
  boundary.updateCalls.length = 0
  boundary.users.set('user_1', baseUser())
})

describe('GET /api/user/profile', () => {
  it('返回鉴权用户的资料', async () => {
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.profile.id).toBe('user_1')
    expect(data.profile.email).toBe('alice@example.com')
    expect(data.profile.name).toBe('Alice')
    expect(data.profile.bio).toBe('')
  })

  it('未授权 → 401', async () => {
    boundary.auth = { ok: false, status: 401, error: 'Authorization required' }
    const res = await GET(mkGet())
    const data = await res.json()
    expect(res.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Authorization required')
  })

  it('token 非法 → 401（由鉴权边界给出的状态码透传）', async () => {
    boundary.auth = { ok: false, status: 401, error: 'Invalid token' }
    const res = await GET(mkGet())
    expect(res.status).toBe(401)
    expect((await res.json()).error).toBe('Invalid token')
  })

  it('查询串 user_id 与 token 主体不一致 → 403（IDOR）', async () => {
    const res = await GET(mkGet('http://localhost/api/user/profile?user_id=user_2'))
    const data = await res.json()
    expect(res.status).toBe(403)
    expect(data.success).toBe(false)
  })

  it('查询串 user_id 与 token 主体一致 → 200', async () => {
    const res = await GET(mkGet('http://localhost/api/user/profile?user_id=user_1'))
    expect(res.status).toBe(200)
  })

  it('用户不存在 → 404', async () => {
    boundary.users.delete('user_1')
    const res = await GET(mkGet())
    expect(res.status).toBe(404)
  })

  it('用户已删除 → 404', async () => {
    boundary.users.set('user_1', baseUser({ status: 'deleted' }))
    const res = await GET(mkGet())
    expect(res.status).toBe(404)
  })
})

describe('PATCH /api/user/profile', () => {
  it('更新 name 与 bio 成功', async () => {
    const res = await PATCH(mkPatch({ name: 'Alice B', bio: 'hello world' }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.profile.name).toBe('Alice B')
    expect(data.profile.bio).toBe('hello world')
    expect(boundary.updateCalls).toHaveLength(1)
    expect(boundary.updateCalls[0].id).toBe('user_1')
    expect(boundary.updateCalls[0].data.name).toBe('Alice B')
  })

  it('未授权 → 401', async () => {
    boundary.auth = { ok: false, status: 401, error: 'Authorization required' }
    const res = await PATCH(mkPatch({ name: 'x' }))
    expect(res.status).toBe(401)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('写 email → 400，且不落库', async () => {
    const res = await PATCH(mkPatch({ email: 'mallory@example.com' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('请求体 user_id 与 token 主体不一致 → 403（IDOR）', async () => {
    const res = await PATCH(mkPatch({ user_id: 'user_2', name: 'Hacked' }))
    const data = await res.json()
    expect(res.status).toBe(403)
    expect(data.success).toBe(false)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('查询串 user_id 与 token 主体不一致 → 403（IDOR）', async () => {
    const res = await PATCH(mkPatch({ name: 'Hacked' }, 'http://localhost/api/user/profile?user_id=user_2'))
    expect(res.status).toBe(403)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('请求体 user_id 与 token 主体一致 → 允许更新', async () => {
    const res = await PATCH(mkPatch({ user_id: 'user_1', name: 'Self' }))
    expect(res.status).toBe(200)
  })

  it('写 role → 400，且不落库（权限字段永不可写）', async () => {
    const res = await PATCH(mkPatch({ role: 'admin' }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.success).toBe(false)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('写 status → 400，且不落库', async () => {
    const res = await PATCH(mkPatch({ status: 'banned' }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('写 permissions → 400，且不落库', async () => {
    const res = await PATCH(mkPatch({ permissions: ['*'] }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('写 password → 400，且不落库', async () => {
    const res = await PATCH(mkPatch({ password: 'hunter2' }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('name 类型非法（数字）→ 400', async () => {
    const res = await PATCH(mkPatch({ name: 123 }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('bio 类型非法（对象）→ 400', async () => {
    const res = await PATCH(mkPatch({ bio: { text: 'hi' } }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('name 为纯空白 → 400', async () => {
    const res = await PATCH(mkPatch({ name: '   ' }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('name 超长 → 400', async () => {
    const res = await PATCH(mkPatch({ name: 'x'.repeat(101) }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('bio 超长 → 400', async () => {
    const res = await PATCH(mkPatch({ bio: 'y'.repeat(201) }))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('非法 JSON → 400', async () => {
    const res = await PATCH(mkPatch('{not json'))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('body 为数组 → 400', async () => {
    const res = await PATCH(mkPatch([1, 2, 3]))
    expect(res.status).toBe(400)
    expect(boundary.updateCalls).toHaveLength(0)
  })

  it('只写 bio 时保留 metadata 其余字段', async () => {
    boundary.users.set('user_1', baseUser({ metadata: { theme: 'dark', bio: 'old' } }))
    const res = await PATCH(mkPatch({ bio: 'new bio' }))
    expect(res.status).toBe(200)
    const updated = boundary.users.get('user_1')!
    expect((updated.metadata as Record<string, unknown>).theme).toBe('dark')
    expect((updated.metadata as Record<string, unknown>).bio).toBe('new bio')
  })

  it('更新后返回的资料与存储一致', async () => {
    const res = await PATCH(mkPatch({ name: '  Trimmed  ' }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.profile.name).toBe('Trimmed')
  })
})
