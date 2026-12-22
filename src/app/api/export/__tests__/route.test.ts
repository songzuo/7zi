/**
 * Tests for Data Export API route (GET /api/data/export)
 *
 * 【文件归属说明 —— R309-A 结论】
 * 本文件位于 `src/app/api/export/__tests__/`，但它 **测试的不是** `src/app/api/export/**`
 * 的异步导出任务体系（async / sync / jobs / lib）：
 * - `src/app/api/export/` 下根本不存在顶层 `route.ts`（只有 async/ sync/ jobs/ lib/ 子目录）；
 * - 本文件的 import 是 `@/app/api/data/export/route` —— 真正实现位于
 *   `src/app/api/data/export/route.ts`，即「数据表导出」接口（GET 查导出信息 / POST 导出文件）。
 * 因此它本质是 `src/app/api/data/export/__tests__/route.test.ts` 的**同源副本**（历史遗留：
 *   实现从 `/api/export` 迁到 `/api/data/export` 后，测试文件没有跟着搬）。
 *
 * 【为什么修而不是删】
 * 真实实现的 GET/POST 已被 commit 6793ad4e1c（Bearer 鉴权门控）保护，
 * 本文件却仍在断言「无 Authorization 头也能 200」——旧契约失效 → 2 例红。
 * 按 R309 约束「不得删用例掩盖失败」，且本文件**可以合理修正**，故采取：
 *   - mock 鉴权最底层 `@/lib/auth/service` 的 `authenticateToken`，保留 **真实的**
 *     `requireBearerAuth` 门控逻辑（缺头 → 401 / token 无效 → 401 / token 有效 → 放行）；
 *   - 所有业务断言（200 / JSON content-type / success:true / supportedTables / usage）
 *     都在「已鉴权」前提下执行，真正验证导出信息逻辑；
 *   - 原有 4 个用例全部保留，另补 2 例覆盖未鉴权 / 无效 token 的门控契约。
 * 权威契约测试套件仍以 `src/app/api/data/export/__tests__/route.test.ts`（7 例）为准，
 * 本文件作为历史路径下的等价回归副本保留。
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
})
