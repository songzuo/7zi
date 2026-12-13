import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { GET, POST } from './route'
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
const { mockLogger } = vi.hoisted(() => ({
  mockLogger: {
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
  },
}))

vi.mock('@/lib/logger', () => ({
  logger: mockLogger,
}))

describe('Multimodal Image API - GET /api/multimodal/image', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload() }))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('应该返回 API 信息', async () => {
    const response = await GET()
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data).toHaveProperty('endpoint', '/api/multimodal/image')
    expect(data).toHaveProperty('methods')
    expect(Array.isArray(data.methods)).toBe(true)
  })

  it('应该包含支持的图像类型', async () => {
    const response = await GET()
    const data = await response.json()

    expect(data).toHaveProperty('supportedTypes')
    expect(Array.isArray(data.supportedTypes)).toBe(true)
  })

  it('应该包含 API 版本信息', async () => {
    const response = await GET()
    const data = await response.json()

    expect(data).toHaveProperty('version')
    expect(typeof data.version).toBe('string')
  })
})
