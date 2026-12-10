/**
 * 用户偏好接口越权回归测试（T613）
 *
 * 覆盖历史漏洞修复：接口原先直接采信请求里的 user_id，任何人可读写他人偏好。
 * 修复后身份一律以已验证令牌为准，user_id 仅做交叉校验：
 * - 无 Bearer / 无 cookie → 401
 * - 令牌无效 → 401
 * - 令牌主体与 user_id 不一致 → 403
 * - agent 类型令牌 → 403
 * - cookie (auth_token) 亦可认证
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET, POST, PUT } from '../route'

vi.mock('@/lib/db/user-preferences', () => ({
  initializeUserPreferencesTable: vi.fn(),
  getUserPreferences: vi.fn(async (userId: string) => ({
    user_id: userId,
    locale: 'zh',
    theme: 'dark',
    timezone: 'Asia/Shanghai',
    notifications_enabled: true,
    email_notifications: true,
    sound_enabled: true,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-02T00:00:00Z',
  })),
  createUserPreferences: vi.fn(async (userId: string) => ({ user_id: userId })),
  updateUserPreferences: vi.fn(async (userId: string) => ({ user_id: userId })),
}))

vi.mock('@/lib/auth/jwt', () => ({
  // 约定：token 本身即用户 ID；'invalid-token' 视为验签失败；
  // 'agent:...' 视为 agent 类型令牌。
  verify: vi.fn(async (token: string) => {
    if (token === 'invalid-token') {
      return { valid: false, payload: null }
    }
    if (token.startsWith('agent:')) {
      return {
        valid: true,
        payload: { sub: token.slice('agent:'.length), type: 'agent', roles: [] },
      }
    }
    return {
      valid: true,
      payload: { sub: token, type: 'user', email: `${token}@example.com`, roles: [] },
    }
  }),
}))

vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    api: vi.fn(),
  },
}))

beforeEach(() => {
  vi.clearAllMocks()
})

function jsonInit(body: unknown, headers: Record<string, string> = {}): never {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  } as never
}

describe('GET /api/user/preferences — 身份校验（越权回归）', () => {
  it('无 Bearer 且无 cookie → 401', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=victim-1')
    const response = await GET(request)
    expect(response.status).toBe(401)
  })

  it('令牌无效（verify 失败）→ 401', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=victim-1', {
      headers: { authorization: 'Bearer invalid-token' },
    })
    const response = await GET(request)
    expect(response.status).toBe(401)
  })

  it('Bearer 主体与请求 user_id 不一致 → 403（越权读他人偏好被拒）', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=victim-1', {
      headers: { authorization: 'Bearer attacker-9' },
    })
    const response = await GET(request)
    const data = await response.json()
    expect(response.status).toBe(403)
    expect(data.error).toContain('Forbidden')
    expect(data.data).toBeUndefined()
  })

  it('Bearer 主体与 user_id 一致 → 200', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=user-42', {
      headers: { authorization: 'Bearer user-42' },
    })
    const response = await GET(request)
    expect(response.status).toBe(200)
  })

  it('agent 类型令牌 → 403（非用户主体）', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=agent-7', {
      headers: { authorization: 'Bearer agent:agent-7' },
    })
    const response = await GET(request)
    const data = await response.json()
    expect(response.status).toBe(403)
    expect(data.error).toContain('not associated with a user')
  })

  it('cookie auth_token 可认证且同样校验主体', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=cookie-user', {
      headers: { cookie: 'auth_token=cookie-user' },
    })
    const response = await GET(request)
    expect(response.status).toBe(200)
  })

  it('cookie 主体与 user_id 不一致 → 403', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=victim-2', {
      headers: { cookie: 'auth_token=attacker-2' },
    })
    const response = await GET(request)
    expect(response.status).toBe(403)
  })

  it('非 Bearer 前缀的 Authorization 头不被接受 → 401', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences?user_id=u1', {
      headers: { authorization: 'Basic dXNlcjpwYXNz' },
    })
    const response = await GET(request)
    expect(response.status).toBe(401)
  })
})

describe('POST /api/user/preferences — 身份校验', () => {
  it('无身份 → 401', async () => {
    const request = new NextRequest(
      'http://localhost/api/user/preferences',
      jsonInit({ user_id: 'victim-3', locale: 'en' })
    )
    const response = await POST(request)
    expect(response.status).toBe(401)
  })

  it('user_id 与 Bearer 主体不一致 → 403（越权写被拒）', async () => {
    const request = new NextRequest(
      'http://localhost/api/user/preferences',
      jsonInit(
        { user_id: 'victim-3', locale: 'en' },
        { authorization: 'Bearer attacker-3' }
      )
    )
    const response = await POST(request)
    const data = await response.json()
    expect(response.status).toBe(403)
    expect(data.error).toContain('Forbidden')
  })

  it('伪造 user_id 但主体一致的新用户 → 201', async () => {
    const { getUserPreferences } = await import('@/lib/db/user-preferences')
    vi.mocked(getUserPreferences).mockResolvedValueOnce(null)

    const request = new NextRequest(
      'http://localhost/api/user/preferences',
      jsonInit(
        { user_id: 'user-77', locale: 'en', theme: 'light' },
        { authorization: 'Bearer user-77' }
      )
    )
    const response = await POST(request)
    expect(response.status).toBe(201)
  })
})

describe('PUT /api/user/preferences — 身份校验', () => {
  it('无身份 → 401', async () => {
    const init = jsonInit({ user_id: 'victim-4', theme: 'light' })
    ;(init as { method: string }).method = 'PUT'
    const request = new NextRequest('http://localhost/api/user/preferences', init)
    const response = await PUT(request)
    expect(response.status).toBe(401)
  })

  it('user_id 与主体不一致 → 403（越权改他人偏好被拒）', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', authorization: 'Bearer attacker-4' },
      body: JSON.stringify({ user_id: 'victim-4', theme: 'dark' }),
    } as never)
    const response = await PUT(request)
    const data = await response.json()
    expect(response.status).toBe(403)
    expect(data.error).toContain('Forbidden')
  })

  it('主体一致 → 200', async () => {
    const request = new NextRequest('http://localhost/api/user/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', authorization: 'Bearer user-100' },
      body: JSON.stringify({ user_id: 'user-100', theme: 'dark' }),
    } as never)
    const response = await PUT(request)
    expect(response.status).toBe(200)
  })
})
