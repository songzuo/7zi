/**
 * 多模态图片路由鉴权测试（T480）
 *
 * 背景：T476 给 /api/multimodal/image 加了鉴权（`src/app/api/multimodal/_auth.ts`），
 * T460 留下的两条「当前无鉴权（技术债）」用例必须翻转成断言 401。
 * 同时把鉴权矩阵补齐，防止将来有人为了「让测试变绿」把鉴权拆掉：
 *   - 无 token          → 401
 *   - 非 Bearer 头      → 401
 *   - 非法 token        → 401
 *   - 过期 token        → 401（对外不泄露过期细节）
 *   - 只读角色          → 403
 *   - 合法 token        → 200（POST / GET）
 *
 * mock 方式照抄仓库既有实现：
 *   `src/app/api/admin/rate-limit/rules/__tests__/route.auth.test.ts`
 *     vi.mock('@/lib/auth/jwt', () => ({ verify: vi.fn() }))
 *     → vi.mocked(verify).mockResolvedValue({ valid, payload })
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import type { TokenVerifyResult } from '@/lib/auth/jwt'

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

const { mockService, mockLogger, mockValidateImage, mockCompressImage } = vi.hoisted(() => ({
  mockService: {
    processImage: vi.fn(async () => ({
      success: true,
      provider: 'test-provider',
      data: { objects: [], tags: [], confidence: 0.9 },
    })),
    getProviders: vi.fn(() => [
      { name: 'bailian', type: 'image', capabilities: ['image'] },
      { name: 'volcengine', type: 'image', capabilities: ['image'] },
    ]),
    healthCheck: vi.fn(async () => ({ bailian: true, volcengine: false })),
  },
  mockLogger: {
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
  },
  mockValidateImage: vi.fn(async () => ({ valid: true })),
  mockCompressImage: vi.fn(async (buffer: Buffer) => buffer),
}))

vi.mock('@/lib/multimodal/multimodal-service', () => ({
  getMultimodalService: vi.fn(() => mockService),
}))

vi.mock('@/lib/multimodal/image-utils', () => ({
  validateImage: mockValidateImage,
  compressImage: mockCompressImage,
}))

vi.mock('@/lib/logger', () => ({
  logger: mockLogger,
}))

import { GET, POST } from '@/app/api/multimodal/image/route'
import { verify } from '@/lib/auth/jwt'

const mockedVerify = vi.mocked(verify)

const IMAGE_URL = 'http://localhost/api/multimodal/image'

/** 合法的多模态调用方 payload（admin 角色，允许烧额度） */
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

/** 构造带（可选）Authorization 头的请求 */
function requestWithAuth(authHeader?: string, init?: RequestInit): NextRequest {
  const headers = new Headers(init?.headers)
  if (authHeader !== undefined) {
    headers.set('authorization', authHeader)
  }
  return new NextRequest(IMAGE_URL, { ...init, headers })
}

/** 构造一个合法的图片上传请求（带可选凭证） */
function imageUploadRequest(authHeader?: string): NextRequest {
  const formData = new FormData()
  formData.append('image', new Blob(['image data'], { type: 'image/jpeg' }), 'test.jpg')
  return requestWithAuth(authHeader, { method: 'POST', body: formData })
}

describe('多模态图片路由鉴权 (T480)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 默认：合法 token
    mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload() }))
  })

  describe('T460 技术债用例翻转', () => {
    // T460 留下的两条「当前无鉴权（技术债）」用例，原断言 200，
    // 现鉴权已落地（T476），必须翻转成断言 401。
    it('POST 无 token → 401（技术债已消除）', async () => {
      const response = await POST(imageUploadRequest())
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      // 无凭证时不应该触发 provider 调用
      expect(mockService.processImage).not.toHaveBeenCalled()
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('GET 无 token → 401（技术债已消除）', async () => {
      const response = await GET(requestWithAuth())
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockService.getProviders).not.toHaveBeenCalled()
      expect(mockedVerify).not.toHaveBeenCalled()
    })
  })

  describe('鉴权矩阵', () => {
    it('无 Authorization 头 → 401', async () => {
      const response = await POST(imageUploadRequest())
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('Authorization 头不是 Bearer → 401', async () => {
      const response = await GET(requestWithAuth('Basic dXNlcjpwYXNz'))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('Bearer 后为空串 → 401', async () => {
      const response = await GET(requestWithAuth('Bearer   '))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('非法 token → 401', async () => {
      mockedVerify.mockResolvedValue(verifyResult({ valid: false, error: 'Invalid signature' }))

      const response = await POST(imageUploadRequest('Bearer invalid-token'))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).toHaveBeenCalledWith('invalid-token')
      expect(mockService.processImage).not.toHaveBeenCalled()
      // 对外不泄露内部原因
      expect(JSON.stringify(body)).not.toContain('Invalid signature')
    })

    it('过期 token → 401（对外不泄露过期细节）', async () => {
      mockedVerify.mockResolvedValue(verifyResult({ valid: false, error: 'Token expired' }))

      const response = await GET(requestWithAuth('Bearer expired.token'))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(JSON.stringify(body)).not.toContain('expired')
      expect(mockService.getProviders).not.toHaveBeenCalled()
    })

    it('只读角色 guest → 403', async () => {
      mockedVerify.mockResolvedValue(
        verifyResult({ valid: true, payload: validPayload({ role: 'guest', roles: ['guest'] }) })
      )

      const response = await POST(imageUploadRequest('Bearer readonly.token'))
      const body = await response.json()

      expect(response.status).toBe(403)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('FORBIDDEN')
      expect(mockService.processImage).not.toHaveBeenCalled()
    })

    it('合法 token（admin）→ POST 200', async () => {
      const response = await POST(imageUploadRequest('Bearer valid.admin.token'))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.success).toBe(true)
      expect(mockedVerify).toHaveBeenCalledWith('valid.admin.token')
      expect(mockService.processImage).toHaveBeenCalled()
    })

    it('合法 token（member）→ POST 200', async () => {
      mockedVerify.mockResolvedValue(
        verifyResult({ valid: true, payload: validPayload({ role: 'member', roles: ['member'] }) })
      )

      const response = await POST(imageUploadRequest('Bearer valid.member.token'))

      expect(response.status).toBe(200)
      expect(mockService.processImage).toHaveBeenCalled()
    })

    it('合法 token（admin）→ GET 200 且返回 providers', async () => {
      const response = await GET(requestWithAuth('Bearer valid.admin.token'))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.data).toHaveProperty('providers')
      expect(body.data).toHaveProperty('total')
      expect(body.data).toHaveProperty('operational')
      expect(mockedVerify).toHaveBeenCalledWith('valid.admin.token')
    })

    // GET 路由真 bug 修复（T476）：旧签名 `GET()` 不接 request，
    // 鉴权里 `request.headers.get()` 抛 TypeError → 路由 catch → 500。
    // 正确行为是 fail-closed：缺凭证 → 401，而不是 500。
    it('GET 不带 request（调用方漏传）→ 401 而不是 500', async () => {
      const response = await GET(undefined as unknown as NextRequest)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
    })
  })
})
