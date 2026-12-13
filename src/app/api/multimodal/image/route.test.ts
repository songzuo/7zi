import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { GET } from './route'
import { NextRequest } from 'next/server'

// 鉴权：多模态路由自 T476 起受 requireMultimodalAuth 门控（未鉴权 401、只读角色 403）。
// 本文件写于加固之前，从未带凭证；此处按同仓 T477/T480 既有做法补 verify 桩 + Bearer 头。
vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

import { verify } from '@/lib/auth/jwt'
import type { TokenVerifyResult } from '@/lib/auth/jwt'

const mockedVerify = vi.mocked(verify)

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    sub: 'multimodal-user-1',
    email: 'multimodal@example.com',
    role: 'admin',
    roles: ['admin'],
    type: 'user' as const,
    ...overrides,
  }
}

function verifyResult(partial: Partial<TokenVerifyResult>): TokenVerifyResult {
  return partial as TokenVerifyResult
}

// Mock database functions
vi.mock('@/lib/db', () => ({
  getDatabase: vi.fn(() => ({
    prepare: vi.fn(() => ({
      all: vi.fn(),
      get: vi.fn(),
      run: vi.fn(),
      finalize: vi.fn(),
    })),
  })),
}))

// Mock logger
// vi.hoisted：vi.mock 工厂被提升到文件顶部，工厂里引用的顶层 const 会在
// 初始化前触发 TDZ（Cannot access 'mockLogger' before initialization）。
const { mockLogger, mockService } = vi.hoisted(() => ({
  mockLogger: {
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
  },
  mockService: {
    getProviders: vi.fn(() => [
      { name: 'bailian', type: 'image', capabilities: ['image'] },
      { name: 'volcengine', type: 'image', capabilities: ['image'] },
    ]),
    healthCheck: vi.fn(async () => ({ bailian: true, volcengine: false })),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: mockLogger,
}))

vi.mock('@/lib/multimodal/multimodal-service', () => ({
  getMultimodalService: vi.fn(() => mockService),
}))

const IMAGE_URL = 'http://localhost/api/multimodal/image'

/** 构造带（可选）Authorization 头的请求 */
function requestWithAuth(authHeader?: string): NextRequest {
  const headers = new Headers()
  if (authHeader !== undefined) {
    headers.set('authorization', authHeader)
  }
  return new NextRequest(IMAGE_URL, { headers })
}

describe('Multimodal Image API - GET /api/multimodal/image', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload() }))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('应该返回各 provider 的健康状态', async () => {
    const response = await GET(requestWithAuth('Bearer valid.admin.token'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data).toHaveProperty('providers')
    expect(Array.isArray(data.data.providers)).toBe(true)
    expect(data.data.providers).toHaveLength(2)
  })

  it('应该给出 provider 总数与可用数量', async () => {
    const response = await GET(requestWithAuth('Bearer valid.admin.token'))
    const data = await response.json()

    expect(data.data.total).toBe(2)
    // healthCheck 只返回 bailian: true
    expect(data.data.operational).toBe(1)
  })

  it('应该标记每个 provider 的健康状态', async () => {
    const response = await GET(requestWithAuth('Bearer valid.admin.token'))
    const data = await response.json()

    const bailian = data.data.providers.find((p: { name: string }) => p.name === 'bailian')
    const volcengine = data.data.providers.find((p: { name: string }) => p.name === 'volcengine')

    expect(bailian.healthy).toBe(true)
    expect(bailian.status).toBe('operational')
    expect(volcengine.healthy).toBe(false)
    expect(volcengine.status).toBe('unavailable')
  })

  it('healthCheck 抛错时仍应返回 200，provider 全部标记为不可用', async () => {
    mockService.healthCheck.mockRejectedValueOnce(new Error('health check failed'))

    const response = await GET(requestWithAuth('Bearer valid.admin.token'))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.data.operational).toBe(0)
    expect(mockLogger.error).toHaveBeenCalled()
  })

  it('未携带凭证时返回 401（requireMultimodalAuth 门控）', async () => {
    const response = await GET(requestWithAuth())
    const data = await response.json()

    expect(response.status).toBe(401)
    expect(data.success).toBe(false)
    expect(data.error.type).toBe('UNAUTHORIZED')
  })
})
