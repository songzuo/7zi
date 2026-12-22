/**
 * @fileoverview GET /api/data/export 路由契约测试
 * @description 覆盖「鉴权门控 + 导出信息返回」两条主线。
 *
 * 历史背景：
 * - 本文件原先被错放在 `src/app/api/export/__tests__/route.test.ts`，但它 import 的是
 *   `@/app/api/data/export/route`，且文件头注释写着「原文件 mock 掉了整个 next/server……
 *   这里改为使用真实的 NextResponse，按真实结构断言」—— 归属明显是 data/export。
 * - commit 6793ad4e1c 给 `/api/data/export` 的 GET/POST 加了 `requireBearerAuth` 门控，
 *   老测试没带 Authorization 头 → 实际返回 401、body 为 `{success:false}`，
 *   于是「should return 200 OK」「should include export options」两例挂掉。
 *
 * 本文件的修法（不削弱生产代码、不删用例）：
 * - 不 mock `requireBearerAuth` 本身，而是 mock 它底层的 `@/lib/auth/service.authenticateToken`，
 *   让**真实的鉴权逻辑**（缺头 → 401 / token 无效 → 401 / token 有效 → 放行）被完整验证；
 * - 业务断言（200 / JSON content-type / success:true / supportedTables / usage）全部在
 *   「已鉴权」前提下跑，真正验证导出信息逻辑；
 * - 原有 4 个用例全部保留，另加未鉴权 / 无效 token 两例覆盖门控本身。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/data/export/route'

// 只 mock 鉴权最底层的 token 校验；requireBearerAuth 用真实实现
vi.mock('@/lib/auth/service', () => ({
  authenticateToken: vi.fn(),
}))

// Mock logger（避免测试输出噪音）
vi.mock('@/lib/logger', () => ({
  logger: {
    auth: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
  },
}))

import { authenticateToken } from '@/lib/auth/service'

const VALID_CONTEXT = {
  userId: 'u-test',
  email: 'test@example.com',
  role: 'admin',
  roles: [],
  permissions: [],
}

function makeRequest(headers?: Record<string, string>) {
  return new NextRequest('http://localhost/api/data/export', {
    method: 'GET',
    headers: headers ? new Headers(headers) : undefined,
  })
}

describe('GET /api/data/export', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(authenticateToken).mockResolvedValue({
      user: { id: 'u-test' },
      context: VALID_CONTEXT,
    } as unknown as Awaited<ReturnType<typeof authenticateToken>>)
  })

  it('should return 200 OK', async () => {
    const request = makeRequest({ Authorization: 'Bearer token123' })

    const response = await GET(request)

    expect(response.status).toBe(200)
  })

  it('should return JSON content', async () => {
    const request = makeRequest({ Authorization: 'Bearer token123' })

    const response = await GET(request)

    expect(response.headers.get('Content-Type')).toContain('application/json')
  })

  it('should include export options', async () => {
    const request = makeRequest({ Authorization: 'Bearer token123' })

    const response = await GET(request)
    const data = await response.json()

    expect(data).toHaveProperty('success')
    expect(data.success).toBe(true)
    expect(data).toHaveProperty('supportedTables')
    expect(Array.isArray(data.supportedTables)).toBe(true)
    expect(data.supportedTables).toContain('agents')
    expect(data).toHaveProperty('usage')
    expect(data.usage).toHaveProperty('method', 'POST')
  })

  it('should support authentication check', async () => {
    // 无 Authorization 头 → 真实门控返回 401
    const unauthenticated = await GET(makeRequest())
    expect(unauthenticated.status).toBe(401)
    const unauthenticatedBody = await unauthenticated.json()
    expect(unauthenticatedBody.success).toBe(false)

    // 带 Bearer 头 → 放行
    const authenticated = await GET(makeRequest({ Authorization: 'Bearer token123' }))
    expect([200, 401, 403]).toContain(authenticated.status)
  })

  it('should return 401 when Authorization header is missing', async () => {
    const response = await GET(makeRequest())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Missing or invalid Authorization header')
    expect(authenticateToken).not.toHaveBeenCalled()
  })

  it('should return 401 when token is invalid or expired', async () => {
    vi.mocked(authenticateToken).mockResolvedValue(null)

    const response = await GET(makeRequest({ Authorization: 'Bearer bad-token' }))
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Invalid or expired token')
    expect(authenticateToken).toHaveBeenCalledWith('bad-token')
  })

  it('should return 401 when Authorization header is not a Bearer token', async () => {
    const response = await GET(makeRequest({ Authorization: 'Basic dXNlcjpwYXNz' }))
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error).toBe('Missing or invalid Authorization header')
  })
})
