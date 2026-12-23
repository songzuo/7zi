/**
 * Notification Preferences API Tests — GET/PUT /api/notifications/preferences/[userId]
 *
 * 契约摘要（读 src/app/api/notifications/preferences/[userId]/route.ts 得到）：
 * - 鉴权：authenticateJWT(request)（JWT cookie `auth-token` 或 `Authorization: Bearer <jwt>`）
 *   未认证 → 401 { success:false, error:'Unauthorized', message: authResult.error || 'Authentication required' }
 * - 归属校验：authResult.role !== 'admin' && authResult.userId !== params.userId
 *   → 403 { success:false, error:'Forbidden', message:'You can only access/modify your own notification preferences' }
 * - GET 成功：createSuccessResponse(preferences)
 *   → 200 { success:true, data:{ userId, emailEnabled, emailThreshold, pushEnabled, pushThreshold,
 *        digestEnabled, digestFrequency, quietHoursStart?, quietHoursEnd?, timezone }, timestamp }
 *   若无偏好记录 → 返回默认值（emailEnabled:true, emailThreshold:'high', pushEnabled:true,
 *        pushThreshold:'medium', digestEnabled:false, digestFrequency:'daily', timezone:'UTC'）
 * - PUT 成功：先校验 emailThreshold/pushThreshold ∈ {low,medium,high,urgent}
 *   非法 → createValidationError → 400 { success:false, error:{ type:'VALIDATION_ERROR', message:'Invalid emailThreshold value', timestamp } }
 *   合法 → createSuccessResponse({ ...preferences, message:'Preferences updated successfully' })
 *
 * Mock 策略：
 * - mock '@/lib/auth/api-auth' 的 authenticateJWT（按 header 决定认证结果）
 * - mock '@/lib/services/notification-enhanced' 的 enhancedNotificationService 与 NotificationPriority
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getUserPreferences = vi.fn()
const setUserPreferences = vi.fn()

vi.mock('@/lib/auth/api-auth', () => ({
  authenticateJWT: vi.fn(async (request: NextRequest) => {
    const userId = request.headers.get('x-mock-user-id')
    if (!userId) {
      return { authenticated: false, error: 'No JWT token provided' }
    }
    const role = request.headers.get('x-mock-role') || 'user'
    return { authenticated: true, userId, username: userId, role, authMethod: 'jwt' }
  }),
}))

vi.mock('@/lib/services/notification-enhanced', () => ({
  enhancedNotificationService: {
    getUserPreferences: (...args: unknown[]) => getUserPreferences(...args),
    setUserPreferences: (...args: unknown[]) => setUserPreferences(...args),
  },
  NotificationPriority: {
    LOW: 'low',
    MEDIUM: 'medium',
    HIGH: 'high',
    URGENT: 'urgent',
  },
}))

import { GET, PUT } from '../route'

function prefsReq(url: string, method: 'GET' | 'PUT' = 'GET', body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

const OWNER = { 'x-mock-user-id': 'user-1' }

describe('Notification Preferences API - GET /api/notifications/preferences/[userId]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // ---------------- 成功路径 ----------------
  it('本人访问应返回 200 与已有偏好', async () => {
    getUserPreferences.mockReturnValue({
      userId: 'user-1',
      emailEnabled: false,
      emailThreshold: 'urgent',
      pushEnabled: true,
      pushThreshold: 'low',
      digestEnabled: true,
      digestFrequency: 'weekly',
      timezone: 'Asia/Shanghai',
    })

    const response = await GET(
      prefsReq('http://localhost:3000/api/notifications/preferences/user-1', 'GET', undefined, OWNER),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.emailEnabled).toBe(false)
    expect(data.data.emailThreshold).toBe('urgent')
    expect(data.data.timezone).toBe('Asia/Shanghai')
    expect(getUserPreferences).toHaveBeenCalledWith('user-1')
  })

  it('无偏好记录时应返回默认偏好', async () => {
    getUserPreferences.mockReturnValue(null)

    const response = await GET(
      prefsReq('http://localhost:3000/api/notifications/preferences/user-1', 'GET', undefined, OWNER),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.emailEnabled).toBe(true)
    expect(data.data.emailThreshold).toBe('high')
    expect(data.data.pushThreshold).toBe('medium')
    expect(data.data.digestEnabled).toBe(false)
    expect(data.data.digestFrequency).toBe('daily')
    expect(data.data.timezone).toBe('UTC')
  })

  it('admin 可访问他人偏好', async () => {
    getUserPreferences.mockReturnValue(null)

    const response = await GET(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-2',
        'GET',
        undefined,
        { 'x-mock-user-id': 'admin-1', 'x-mock-role': 'admin' }
      ),
      { params: { userId: 'user-2' } }
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(getUserPreferences).toHaveBeenCalledWith('user-2')
  })

  // ---------------- 鉴权路径 ----------------
  it('未认证应返回 401 Unauthorized', async () => {
    const response = await GET(
      prefsReq('http://localhost:3000/api/notifications/preferences/user-1', 'GET'),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Unauthorized')
    expect(data.message).toBe('No JWT token provided')
  })

  it('访问他人偏好（非 admin）应返回 403 Forbidden', async () => {
    const response = await GET(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-2',
        'GET',
        undefined,
        OWNER
      ),
      { params: { userId: 'user-2' } }
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Forbidden')
    expect(data.message).toBe('You can only access your own notification preferences')
  })

  it('鉴权失败时不应读取偏好存储', async () => {
    await GET(prefsReq('http://localhost:3000/api/notifications/preferences/user-1'), {
      params: { userId: 'user-1' },
    })

    expect(getUserPreferences).not.toHaveBeenCalled()
  })

  // ---------------- 边界值 ----------------
  it('userId 为空字符串时非 admin 应 403（不匹配 user-1）', async () => {
    const response = await GET(
      prefsReq('http://localhost:3000/api/notifications/preferences/', 'GET', undefined, OWNER),
      { params: { userId: '' } }
    )

    expect(response.status).toBe(403)
    expect(getUserPreferences).not.toHaveBeenCalled()
  })

  it('userId 为超长字符串时 admin 仍可访问（无长度校验）', async () => {
    getUserPreferences.mockReturnValue(null)
    const longId = 'u'.repeat(500)

    const response = await GET(
      prefsReq(
        `http://localhost:3000/api/notifications/preferences/${longId}`,
        'GET',
        undefined,
        { 'x-mock-user-id': 'admin-1', 'x-mock-role': 'admin' }
      ),
      { params: { userId: longId } }
    )

    expect(response.status).toBe(200)
    expect(getUserPreferences).toHaveBeenCalledWith(longId)
  })

  it('存储抛错时应返回 500（createErrorResponse）', async () => {
    getUserPreferences.mockImplementation(() => {
      throw new Error('storage down')
    })

    const response = await GET(
      prefsReq('http://localhost:3000/api/notifications/preferences/user-1', 'GET', undefined, OWNER),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })
})

describe('Notification Preferences API - PUT /api/notifications/preferences/[userId]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    getUserPreferences.mockReturnValue({
      userId: 'user-1',
      emailEnabled: true,
      emailThreshold: 'high',
      pushEnabled: true,
      pushThreshold: 'medium',
      digestEnabled: false,
      digestFrequency: 'daily',
      timezone: 'UTC',
    })
    setUserPreferences.mockImplementation(() => undefined)
  })

  // ---------------- 成功路径 ----------------
  it('合法偏好应返回 200 与更新后的偏好 + message', async () => {
    const response = await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        { emailEnabled: false, emailThreshold: 'urgent', digestEnabled: true },
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.message).toBe('Preferences updated successfully')
    expect(setUserPreferences).toHaveBeenCalledTimes(1)
  })

  it('未提供的字段应回落默认值（emailEnabled=true, pushThreshold=medium, timezone=UTC）', async () => {
    await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        {},
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )

    expect(setUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        emailEnabled: true,
        emailThreshold: 'high',
        pushEnabled: true,
        pushThreshold: 'medium',
        digestEnabled: false,
        digestFrequency: 'daily',
        timezone: 'UTC',
      })
    )
  })

  it('emailEnabled:false 应被原样保留（不被 || 覆盖）', async () => {
    await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        { emailEnabled: false, pushEnabled: false },
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )

    expect(setUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({ emailEnabled: false, pushEnabled: false })
    )
  })

  it('admin 可修改他人偏好', async () => {
    const response = await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-9',
        'PUT',
        { emailEnabled: true },
        { 'x-mock-user-id': 'admin-1', 'x-mock-role': 'admin' }
      ),
      { params: { userId: 'user-9' } }
    )

    expect(response.status).toBe(200)
    expect(setUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-9' })
    )
  })

  // ---------------- 鉴权/非法参数路径 ----------------
  it('未认证应返回 401 且不写入', async () => {
    const response = await PUT(
      prefsReq('http://localhost:3000/api/notifications/preferences/user-1', 'PUT', {
        emailEnabled: true,
      }),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Unauthorized')
    expect(setUserPreferences).not.toHaveBeenCalled()
  })

  it('修改他人偏好（非 admin）应返回 403', async () => {
    const response = await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-2',
        'PUT',
        { emailEnabled: true },
        OWNER
      ),
      { params: { userId: 'user-2' } }
    )
    const data = await response.json()

    expect(response.status).toBe(403)
    expect(data.error).toBe('Forbidden')
    expect(data.message).toBe('You can only modify your own notification preferences')
    expect(setUserPreferences).not.toHaveBeenCalled()
  })

  it('非法 emailThreshold 应返回 400 VALIDATION_ERROR', async () => {
    const response = await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        { emailThreshold: 'super-urgent' },
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('VALIDATION_ERROR')
    expect(data.error.message).toBe('Invalid emailThreshold value')
    expect(setUserPreferences).not.toHaveBeenCalled()
  })

  it('非法 pushThreshold 应返回 400', async () => {
    const response = await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        { pushThreshold: 'nope' },
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.error.message).toBe('Invalid pushThreshold value')
  })

  it('非法 JSON body 应返回 500（createErrorResponse）', async () => {
    const request = new NextRequest(
      'http://localhost:3000/api/notifications/preferences/user-1',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...OWNER },
        body: 'not-json',
      }
    )

    const response = await PUT(request, { params: { userId: 'user-1' } })
    const data = await response.json()

    expect(response.status).toBe(500)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('INTERNAL_ERROR')
  })

  // ---------------- 边界值 ----------------
  it('空 body {} 应使用默认值成功写入', async () => {
    const response = await PUT(
      prefsReq('http://localhost:3000/api/notifications/preferences/user-1', 'PUT', {}, OWNER),
      { params: { userId: 'user-1' } }
    )

    expect(response.status).toBe(200)
    expect(setUserPreferences).toHaveBeenCalledTimes(1)
  })

  it('emailThreshold 传 null 应被视作未提供（回落 high）而非报错', async () => {
    const response = await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        { emailThreshold: null },
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )

    expect(response.status).toBe(200)
    expect(setUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({ emailThreshold: 'high' })
    )
  })

  it('digestFrequency 传未知值应被原样写入（无枚举校验）', async () => {
    await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        { digestFrequency: 'yearly' },
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )

    expect(setUserPreferences).toHaveBeenCalledWith(
      expect.objectContaining({ digestFrequency: 'yearly' })
    )
  })

  it('timezone 传超长字符串应被原样写入（无长度校验）', async () => {
    const tz = 'A'.repeat(1000)
    await PUT(
      prefsReq(
        'http://localhost:3000/api/notifications/preferences/user-1',
        'PUT',
        { timezone: tz },
        OWNER
      ),
      { params: { userId: 'user-1' } }
    )

    expect(setUserPreferences).toHaveBeenCalledWith(expect.objectContaining({ timezone: tz }))
  })
})
