/**
 * T1012 — POST/DELETE /api/user/avatar 路由测试
 *
 * 契约来源：
 * - 路由实现 src/app/api/user/avatar/route.ts
 * - 鉴权 src/lib/auth/resolve-authenticated-user.ts（Bearer 头 / auth_token cookie）
 * - 存储 src/lib/storage/avatar.ts（类型与大小白名单）
 *
 * 备注（真实行为，已在报告中记录）：
 * - 该路由用 `file instanceof File` 判定上传文件。Vitest 默认 jsdom 环境下
 *   `request.formData()` 返回的是 Node(undici) 的 File，与 jsdom 全局 File 不是
 *   同一个构造器 → instanceof 恒 false，会让「合法上传」永远走 400 分支。
 *   因此本文件使用 `// @vitest-environment node`，让 Node 的 File 成为全局
 *   File，与 undici 解析结果一致，真实行为得以覆盖。
 */

// @vitest-environment node

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const boundary = vi.hoisted(() => ({
  verify: vi.fn(),
  getUserById: vi.fn(),
  updateUser: vi.fn(),
  saveAvatarFile: vi.fn(),
  deleteAvatarFile: vi.fn(),
}))

vi.mock('@/lib/auth/jwt', () => ({
  verify: boundary.verify,
}))

vi.mock('@/lib/auth/repository', () => ({
  getUserById: boundary.getUserById,
  updateUser: boundary.updateUser,
}))

vi.mock('@/lib/storage/avatar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage/avatar')>()
  return {
    ...actual,
    saveAvatarFile: boundary.saveAvatarFile,
    deleteAvatarFile: boundary.deleteAvatarFile,
  }
})

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { POST as POST_AVATAR, DELETE as DELETE_AVATAR } from '../route'

const userFixture = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1',
  email: 'u1@example.com',
  password: 'hashed',
  name: 'U1',
  avatar: null,
  role: 'user',
  roles: [],
  status: 'active',
  permissions: [],
  metadata: {},
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
})

const mkMultipart = (
  fields: Record<string, string | File>,
  { withAuth = true, userId = 'u1' }: { withAuth?: boolean; userId?: string } = {},
) => {
  const fd = new FormData()
  for (const [key, value] of Object.entries(fields)) {
    fd.set(key, value)
  }
  return new NextRequest('http://localhost/api/user/avatar', {
    method: 'POST',
    headers: withAuth ? { Authorization: `Bearer ${userId}` } : {},
    body: fd,
  })
}

const mkDelete = (query = '', withAuth = true) =>
  new NextRequest(`http://localhost/api/user/avatar${query}`, {
    method: 'DELETE',
    headers: withAuth ? { Authorization: 'Bearer u1' } : {},
  })

const pngFile = (bytes = 3) =>
  new File([new Uint8Array(bytes)], 'a.png', { type: 'image/png' })

beforeEach(() => {
  vi.clearAllMocks()
  boundary.verify.mockResolvedValue({ valid: true, payload: { sub: 'u1', type: 'user' } })
  boundary.getUserById.mockResolvedValue(userFixture())
  boundary.updateUser.mockResolvedValue(userFixture({ avatar: '/uploads/avatars/new.png' }))
  boundary.saveAvatarFile.mockResolvedValue('/uploads/avatars/new.png')
  boundary.deleteAvatarFile.mockResolvedValue(true)
})

describe('POST /api/user/avatar', () => {
  it('无 Authorization -> 401，且不读取用户表', async () => {
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }, { withAuth: false }))
    expect(res.status).toBe(401)
    const body = (await res.json()) as { success: boolean; error: string }
    expect(body.success).toBe(false)
    expect(body.error).toBe('Authorization required')
    expect(boundary.getUserById).not.toHaveBeenCalled()
  })

  it('token 校验失败 -> 401（Invalid token）', async () => {
    boundary.verify.mockResolvedValue({ valid: false })
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(401)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Invalid token')
  })

  it('agent token（type=agent）-> 403（Token is not associated with a user）', async () => {
    boundary.verify.mockResolvedValue({ valid: true, payload: { sub: 'agent-1', type: 'agent' } })
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Token is not associated with a user')
  })

  it('正常路径 -> 200，返回 avatarUrl 并写回 users.avatar', async () => {
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      success: boolean
      data: { avatarUrl: string; avatar: string }
    }
    expect(body.success).toBe(true)
    expect(body.data.avatarUrl).toBe('/uploads/avatars/new.png')
    expect(body.data.avatar).toBe('/uploads/avatars/new.png')
    expect(boundary.saveAvatarFile).toHaveBeenCalledTimes(1)
    expect(boundary.updateUser).toHaveBeenCalledWith('u1', { avatar: '/uploads/avatars/new.png' })
  })

  it('替换旧头像 -> 清理旧的托管文件', async () => {
    boundary.getUserById.mockResolvedValue(userFixture({ avatar: '/uploads/avatars/old.png' }))
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(200)
    expect(boundary.deleteAvatarFile).toHaveBeenCalledWith('/uploads/avatars/old.png')
  })

  it('旧头像与新头像相同 -> 不重复删除', async () => {
    boundary.getUserById.mockResolvedValue(userFixture({ avatar: '/uploads/avatars/new.png' }))
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(200)
    expect(boundary.deleteAvatarFile).not.toHaveBeenCalled()
  })

  it('缺少 avatar 字段 -> 400（Avatar file is required）', async () => {
    const res = await POST_AVATAR(mkMultipart({ user_id: 'u1' }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { success: boolean; error: string }
    expect(body.success).toBe(false)
    expect(body.error).toBe('Avatar file is required')
  })

  it('avatar 为空文件（size=0）-> 400', async () => {
    const res = await POST_AVATAR(mkMultipart({ avatar: new File([], 'a.png', { type: 'image/png' }) }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Avatar file is required')
  })

  it('非法 MIME -> 400，错误文案列出允许类型', async () => {
    const res = await POST_AVATAR(
      mkMultipart({ avatar: new File([new Uint8Array([1])], 'a.txt', { type: 'text/plain' }) }),
    )
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('Invalid file type')
    expect(body.error).toContain('PNG')
    expect(boundary.saveAvatarFile).not.toHaveBeenCalled()
  })

  it('超限文件 -> 400，错误文案含最大 MB 数', async () => {
    const tooBig = new File([new Uint8Array(6 * 1024 * 1024)], 'a.png', { type: 'image/png' })
    const res = await POST_AVATAR(mkMultipart({ avatar: tooBig }))
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('File too large')
    expect(body.error).toContain('MB')
  })

  it('IDOR：表单 user_id 与 token 主体不一致 -> 403', async () => {
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile(), user_id: 'u2' }))
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('Forbidden')
    expect(boundary.saveAvatarFile).not.toHaveBeenCalled()
  })

  it('表单 user_id 与 token 主体一致 -> 放行', async () => {
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile(), user_id: 'u1' }))
    expect(res.status).toBe(200)
  })

  it('用户不存在 -> 404（User not found）', async () => {
    boundary.getUserById.mockResolvedValue(null)
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(404)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('User not found')
  })

  it('用户已删除（status=deleted）-> 404', async () => {
    boundary.getUserById.mockResolvedValue(userFixture({ status: 'deleted' }))
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(404)
  })

  it('非 multipart 请求体 -> 400（Invalid multipart body）', async () => {
    const req = new NextRequest('http://localhost/api/user/avatar', {
      method: 'POST',
      headers: { Authorization: 'Bearer u1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar: 'x' }),
    })
    const res = await POST_AVATAR(req)
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Invalid multipart body')
  })

  it('存储层抛异常 -> 500（Internal server error）', async () => {
    boundary.saveAvatarFile.mockRejectedValue(new Error('disk full'))
    const res = await POST_AVATAR(mkMultipart({ avatar: pngFile() }))
    expect(res.status).toBe(500)
    const body = (await res.json()) as { success: boolean; error: string }
    expect(body.success).toBe(false)
    expect(body.error).toBe('Internal server error')
  })
})

describe('DELETE /api/user/avatar', () => {
  it('无 Authorization -> 401', async () => {
    const res = await DELETE_AVATAR(mkDelete('', false))
    expect(res.status).toBe(401)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Authorization required')
    expect(boundary.updateUser).not.toHaveBeenCalled()
  })

  it('正常路径 -> 200，清空 avatar 并删除托管文件', async () => {
    boundary.getUserById.mockResolvedValue(userFixture({ avatar: '/uploads/avatars/old.png' }))
    const res = await DELETE_AVATAR(mkDelete())
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      success: boolean
      data: { avatarUrl: null; avatar: null }
    }
    expect(body.success).toBe(true)
    expect(body.data.avatarUrl).toBeNull()
    expect(boundary.updateUser).toHaveBeenCalledWith('u1', { avatar: null })
    expect(boundary.deleteAvatarFile).toHaveBeenCalledWith('/uploads/avatars/old.png')
  })

  it('无旧头像 -> 仍返回 200，deleteAvatarFile 收到 null', async () => {
    const res = await DELETE_AVATAR(mkDelete())
    expect(res.status).toBe(200)
    expect(boundary.deleteAvatarFile).toHaveBeenCalledWith(null)
  })

  it('IDOR：查询串 user_id 与 token 主体不一致 -> 403', async () => {
    const res = await DELETE_AVATAR(mkDelete('?user_id=u2'))
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: string }
    expect(body.error).toContain('Forbidden')
    expect(boundary.updateUser).not.toHaveBeenCalled()
  })

  it('查询串 user_id 与 token 主体一致 -> 放行', async () => {
    const res = await DELETE_AVATAR(mkDelete('?user_id=u1'))
    expect(res.status).toBe(200)
  })

  it('用户不存在 -> 404', async () => {
    boundary.getUserById.mockResolvedValue(null)
    const res = await DELETE_AVATAR(mkDelete())
    expect(res.status).toBe(404)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('User not found')
  })

  it('用户已删除 -> 404', async () => {
    boundary.getUserById.mockResolvedValue(userFixture({ status: 'deleted' }))
    const res = await DELETE_AVATAR(mkDelete())
    expect(res.status).toBe(404)
  })

  it('仓储层抛异常 -> 500', async () => {
    boundary.getUserById.mockRejectedValue(new Error('db down'))
    const res = await DELETE_AVATAR(mkDelete())
    expect(res.status).toBe(500)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('Internal server error')
  })
})
