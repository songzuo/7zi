/**
 * /api/user/preferences 鉴权回归测试
 *
 * 背景：该接口原先直接采信请求里的 user_id，任何人都能读写他人偏好（IDOR / 越权）。
 * 修复后：身份一律以已验证的 Bearer 令牌为准；请求里带的 user_id 还要与令牌主体一致。
 *
 * 校验顺序（与实现一致）：
 *   1. user_id 缺失 → 400
 *   2. 缺少/无效令牌 → 401；令牌主体不是用户 → 403
 *   3. user_id 与令牌主体不一致 → 403
 *   4. 通过 → 正常读写，且数据归属于令牌主体
 *
 * 任务：T612-security-fix-user-preferences-idor
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mockVerify = vi.fn()
vi.mock('@/lib/auth/jwt', () => ({
  verify: (...args: unknown[]) => mockVerify(...args),
}))

const mockGetUserPreferences = vi.fn()
const mockCreateUserPreferences = vi.fn()
const mockUpdateUserPreferences = vi.fn()
const mockInitializeUserPreferencesTable = vi.fn()

vi.mock('@/lib/db/user-preferences', () => ({
  initializeUserPreferencesTable: (...args: unknown[]) =>
    mockInitializeUserPreferencesTable(...args),
  getUserPreferences: (...args: unknown[]) => mockGetUserPreferences(...args),
  createUserPreferences: (...args: unknown[]) => mockCreateUserPreferences(...args),
  updateUserPreferences: (...args: unknown[]) => mockUpdateUserPreferences(...args),
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}))

import { GET, POST, PUT } from '@/app/api/user/preferences/route'

function makeRequest(
  method: string,
  opts: {
    token?: string | null
    body?: unknown
    query?: string
  } = {}
): NextRequest {
  const { token = null, body, query = '' } = opts
  const url = `https://example.test/api/user/preferences${query}`
  const headers = new Headers()
  if (token !== null) headers.set('authorization', `Bearer ${token}`)

  const init: RequestInit = { method, headers }
  if (body !== undefined) {
    headers.set('content-type', 'application/json')
    init.body = JSON.stringify(body)
  }
  return new NextRequest(url, init)
}

/** 让 mock 的 verify 对任意令牌都返回指定主体的有效载荷 */
function validTokenFor(sub: string) {
  mockVerify.mockImplementation(async (token: string) => ({
    valid: true,
    payload: { sub, type: 'user', email: `${sub}@example.test`, roles: [] },
  }))
  return 'good-token'
}

describe('GET /api/user/preferences — 鉴权', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    mockGetUserPreferences.mockResolvedValue(null)
  })

  it('缺少 Authorization 头返回 401', async () => {
    const res = await GET(makeRequest('GET', { query: '?user_id=user-1' }))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toContain('Authorization')
  })

  it('Authorization 头格式不对（非 Bearer）返回 401', async () => {
    const req = new NextRequest('https://example.test/api/user/preferences?user_id=user-1', {
      method: 'GET',
      headers: { authorization: 'Basic abc123' },
    })
    const res = await GET(req)
    expect(res.status).toBe(401)
  })

  it('令牌校验失败返回 401', async () => {
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    const res = await GET(makeRequest('GET', { token: 'bad-token', query: '?user_id=user-1' }))
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body.error).toContain('Invalid token')
  })

  it('令牌是 agent 类型（无用户主体）返回 403', async () => {
    mockVerify.mockResolvedValue({ valid: true, payload: { sub: 'agent-1', type: 'agent' } })
    const res = await GET(makeRequest('GET', { token: 'agent-token', query: '?user_id=user-1' }))
    expect(res.status).toBe(403)
  })

  it('合法令牌可以取到本人偏好，且数据层按令牌主体查询', async () => {
    validTokenFor('user-1')
    mockGetUserPreferences.mockResolvedValue({ user_id: 'user-1', theme: 'dark' })

    const res = await GET(makeRequest('GET', { token: 'good-token', query: '?user_id=user-1' }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.user_id).toBe('user-1')
    // 关键：用的是令牌主体，不是请求参数
    expect(mockGetUserPreferences).toHaveBeenCalledWith('user-1')
  })

  it('请求里的 user_id 与令牌主体不一致时返回 403（越权读取被拒）', async () => {
    validTokenFor('user-1')

    const res = await GET(
      makeRequest('GET', { token: 'good-token', query: '?user_id=someone-else' })
    )

    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.error).toContain('Forbidden')
    // 绝不能去查别人的数据
    expect(mockGetUserPreferences).not.toHaveBeenCalled()
  })

  it('请求里的 user_id 与令牌主体一致时放行', async () => {
    validTokenFor('user-1')
    mockGetUserPreferences.mockResolvedValue({ user_id: 'user-1' })

    const res = await GET(
      makeRequest('GET', { token: 'good-token', query: '?user_id=user-1' })
    )

    expect(res.status).toBe(200)
    expect(mockGetUserPreferences).toHaveBeenCalledWith('user-1')
  })

  it('偏好不存在时返回默认偏好且归属令牌主体', async () => {
    validTokenFor('user-1')
    mockGetUserPreferences.mockResolvedValue(null)

    const res = await GET(makeRequest('GET', { token: 'good-token', query: '?user_id=user-1' }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.user_id).toBe('user-1')
    expect(body.data.locale).toBe('zh')
    expect(body.data.theme).toBe('system')
  })
})

describe('GET /api/user/preferences — cookie 鉴权（浏览器端登录态）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    mockGetUserPreferences.mockResolvedValue(null)
  })

  it('带 auth_token cookie 可以取到本人偏好', async () => {
    validTokenFor('user-1')
    mockGetUserPreferences.mockResolvedValue({ user_id: 'user-1', theme: 'dark' })

    const req = new NextRequest(
      'https://example.test/api/user/preferences?user_id=user-1',
      {
        method: 'GET',
        headers: { cookie: 'auth_token=cookie-token' },
      }
    )
    const res = await GET(req)

    expect(res.status).toBe(200)
    expect(mockVerify).toHaveBeenCalledWith('cookie-token')
    expect(mockGetUserPreferences).toHaveBeenCalledWith('user-1')
  })

  it('Authorization 头优先于 cookie', async () => {
    validTokenFor('user-1')

    const req = new NextRequest(
      'https://example.test/api/user/preferences?user_id=user-1',
      {
        method: 'GET',
        headers: { authorization: 'Bearer header-token', cookie: 'auth_token=cookie-token' },
      }
    )
    const res = await GET(req)

    expect(res.status).toBe(200)
    expect(mockVerify).toHaveBeenCalledWith('header-token')
  })

  it('cookie 令牌无效返回 401', async () => {
    mockVerify.mockResolvedValue({ valid: false, payload: null })

    const req = new NextRequest(
      'https://example.test/api/user/preferences?user_id=user-1',
      {
        method: 'GET',
        headers: { cookie: 'auth_token=bad-token' },
      }
    )
    const res = await GET(req)

    expect(res.status).toBe(401)
  })

  it('cookie 主体与请求 user_id 不一致返回 403', async () => {
    validTokenFor('user-1')

    const req = new NextRequest(
      'https://example.test/api/user/preferences?user_id=someone-else',
      {
        method: 'GET',
        headers: { cookie: 'auth_token=cookie-token' },
      }
    )
    const res = await GET(req)

    expect(res.status).toBe(403)
    expect(mockGetUserPreferences).not.toHaveBeenCalled()
  })

  it('没有 Authorization 也没有 cookie 返回 401', async () => {
    const res = await GET(
      makeRequest('GET', { query: '?user_id=user-1' })
    )
    expect(res.status).toBe(401)
  })
})

describe('POST /api/user/preferences — 鉴权', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    mockGetUserPreferences.mockResolvedValue(null)
    mockCreateUserPreferences.mockResolvedValue({ user_id: 'user-1' })
  })

  it('缺少 Authorization 头返回 401', async () => {
    const res = await POST(makeRequest('POST', { body: { user_id: 'user-1' } }))
    expect(res.status).toBe(401)
    expect(mockCreateUserPreferences).not.toHaveBeenCalled()
  })

  it('为他人创建偏好返回 403（越权写入被拒）', async () => {
    validTokenFor('user-1')

    const res = await POST(
      makeRequest('POST', { token: 'good-token', body: { user_id: 'victim' } })
    )

    expect(res.status).toBe(403)
    expect(mockCreateUserPreferences).not.toHaveBeenCalled()
  })

  it('body 里 user_id 与令牌主体不一致时返回 403', async () => {
    validTokenFor('user-1')

    const res = await POST(
      makeRequest('POST', { token: 'good-token', body: { user_id: 'attacker-target' } })
    )

    expect(res.status).toBe(403)
  })

  it('为本人创建偏好成功，且写入的是令牌主体 id', async () => {
    validTokenFor('user-1')

    const res = await POST(
      makeRequest('POST', { token: 'good-token', body: { user_id: 'user-1', theme: 'dark' } })
    )

    expect(res.status).toBe(201)
    expect(mockCreateUserPreferences).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ theme: 'dark' })
    )
  })

  it('偏好已存在返回 409', async () => {
    validTokenFor('user-1')
    mockGetUserPreferences.mockResolvedValue({ user_id: 'user-1' })

    const res = await POST(
      makeRequest('POST', { token: 'good-token', body: { user_id: 'user-1', theme: 'dark' } })
    )

    expect(res.status).toBe(409)
  })
})

describe('PUT /api/user/preferences — 鉴权', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    mockGetUserPreferences.mockResolvedValue({ user_id: 'user-1' })
    mockUpdateUserPreferences.mockResolvedValue({ user_id: 'user-1', theme: 'light' })
  })

  it('缺少 Authorization 头返回 401', async () => {
    const res = await PUT(makeRequest('PUT', { body: { user_id: 'user-1', theme: 'light' } }))
    expect(res.status).toBe(401)
    expect(mockUpdateUserPreferences).not.toHaveBeenCalled()
  })

  it('令牌无效返回 401', async () => {
    mockVerify.mockResolvedValue({ valid: false, payload: null })
    const res = await PUT(
      makeRequest('PUT', { token: 'bad', body: { user_id: 'user-1', theme: 'light' } })
    )
    expect(res.status).toBe(401)
  })

  it('更新他人偏好返回 403（越权写入被拒）', async () => {
    validTokenFor('user-1')

    const res = await PUT(
      makeRequest('PUT', { token: 'good-token', body: { user_id: 'victim', theme: 'light' } })
    )

    expect(res.status).toBe(403)
    expect(mockUpdateUserPreferences).not.toHaveBeenCalled()
  })

  it('更新本人偏好成功，且更新的是令牌主体 id', async () => {
    validTokenFor('user-1')

    const res = await PUT(
      makeRequest('PUT', { token: 'good-token', body: { user_id: 'user-1', theme: 'light' } })
    )

    expect(res.status).toBe(200)
    expect(mockUpdateUserPreferences).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ theme: 'light' })
    )
  })

  it('偏好不存在时按令牌主体创建', async () => {
    validTokenFor('user-1')
    mockGetUserPreferences.mockResolvedValue(null)
    mockCreateUserPreferences.mockResolvedValue({ user_id: 'user-1', theme: 'light' })

    const res = await PUT(
      makeRequest('PUT', { token: 'good-token', body: { user_id: 'user-1', theme: 'light' } })
    )

    expect(res.status).toBe(201)
    expect(mockCreateUserPreferences).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ theme: 'light' })
    )
  })
})
