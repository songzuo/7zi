/**
 * 多模态路由鉴权测试（T477）
 *
 * 背景：T476 给 /api/multimodal/image 与 /api/multimodal/audio 加了鉴权
 * （`src/app/api/multimodal/_auth.ts`），但旧测试没有注入凭证，且
 * T460 留下的两条「当前无鉴权（技术债）」用例断言 200。
 * 本文件把这两条用例**翻转成断言 401**，并补齐鉴权矩阵覆盖：
 *   - 无 token          → 401
 *   - 非 Bearer 头      → 401
 *   - 非法 token        → 401
 *   - 过期 token        → 401
 *   - 只读角色          → 403
 *   - 合法 token        → 200
 *
 * mock 方式照抄仓库既有实现：
 * `src/app/api/admin/rate-limit/rules/__tests__/route.auth.test.ts`
 *   vi.mock('@/lib/auth/jwt', () => ({ verify: vi.fn() }))
 *   → mockedVerify.mockResolvedValue({ valid, payload })
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
/** NextRequest 的 init 类型（与 admin 鉴权测试一致） */
type NextRequestInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>

import type { TokenVerifyResult } from '@/lib/auth/jwt'

vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

const { mockService, mockLogger } = vi.hoisted(() => ({
  mockService: {
    processImage: vi.fn(async () => ({
      success: true,
      provider: 'test-provider',
      data: { objects: [], tags: [], confidence: 0.9 },
    })),
    processAudio: vi.fn(async () => ({
      success: true,
      provider: 'test-provider',
      data: { text: 'hello', segments: [], language: 'en-US', duration: 1, confidence: 0.9 },
    })),
    getProviders: vi.fn(() => [
      { name: 'bailian', type: 'image', capabilities: ['image', 'audio', 'transcription'] },
    ]),
    healthCheck: vi.fn(async () => ({ bailian: true })),
  },
  mockLogger: {
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
  },
}))

vi.mock('@/lib/multimodal/multimodal-service', () => ({
  getMultimodalService: vi.fn(() => mockService),
}))

vi.mock('@/lib/logger', () => ({
  logger: mockLogger,
}))

vi.mock('@/lib/multimodal/image-utils', () => ({
  validateImage: vi.fn(async () => ({ valid: true })),
  compressImage: vi.fn(async (buffer: Buffer) => buffer),
}))

vi.mock('@/lib/multimodal/audio-utils', () => ({
  validateAudio: vi.fn(async () => ({ valid: true, detectedType: 'audio/mpeg' })),
  formatDuration: vi.fn((seconds: number) => `${seconds}s`),
}))

import { GET as GET_IMAGE, POST as POST_IMAGE } from '@/app/api/multimodal/image/route'
import { GET as GET_AUDIO, POST as POST_AUDIO } from '@/app/api/multimodal/audio/route'
import { verify } from '@/lib/auth/jwt'

const mockedVerify = vi.mocked(verify)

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

const IMAGE_URL = 'http://localhost/api/multimodal/image'
const AUDIO_URL = 'http://localhost/api/multimodal/audio'

/** 构造带（可选）Authorization 头的请求 */
function requestWithAuth(url: string, authHeader?: string, init?: NextRequestInit): NextRequest {
  const headers = new Headers(init?.headers)
  if (authHeader !== undefined) {
    headers.set('authorization', authHeader)
  }
  return new NextRequest(url, { ...init, headers })
}

/** 构造一个合法的图片上传请求（带凭证） */
function imageUploadRequest(authHeader?: string): NextRequest {
  const formData = new FormData()
  formData.append('image', new Blob(['image data'], { type: 'image/jpeg' }), 'test.jpg')
  return requestWithAuth(IMAGE_URL, authHeader, { method: 'POST', body: formData })
}

/** 构造一个合法的音频上传请求（带凭证） */
function audioUploadRequest(authHeader?: string): NextRequest {
  const formData = new FormData()
  formData.append('audio', new Blob(['audio data'], { type: 'audio/mpeg' }), 'test.mp3')
  return requestWithAuth(AUDIO_URL, authHeader, { method: 'POST', body: formData })
}

describe('多模态路由鉴权 (T477)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 默认：合法 token
    mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload() }))
  })

  describe('POST /api/multimodal/audio —— T460 技术债用例翻转', () => {
    // T460 留下的两条「当前无鉴权（技术债）」用例，原断言 200，
    // 现鉴权已落地（T476），必须翻转成断言 401。
    it('无 token → 401（技术债已消除）', async () => {
      const response = await POST_AUDIO(audioUploadRequest())
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      // 无凭证时不应该触发 provider 调用
      expect(mockService.processAudio).not.toHaveBeenCalled()
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('非法 token → 401（技术债已消除）', async () => {
      mockedVerify.mockResolvedValue(verifyResult({ valid: false, error: 'Invalid signature' }))

      const response = await POST_AUDIO(audioUploadRequest('Bearer invalid-token'))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).toHaveBeenCalledWith('invalid-token')
      expect(mockService.processAudio).not.toHaveBeenCalled()
    })
  })

  describe('鉴权矩阵', () => {
    it('无 Authorization 头 → 401', async () => {
      const response = await GET_IMAGE(requestWithAuth(IMAGE_URL))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('Authorization 头不是 Bearer → 401', async () => {
      const response = await GET_AUDIO(requestWithAuth(AUDIO_URL, 'Basic dXNlcjpwYXNz'))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('Bearer 后为空串 → 401', async () => {
      const response = await GET_AUDIO(requestWithAuth(AUDIO_URL, 'Bearer   '))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(mockedVerify).not.toHaveBeenCalled()
    })

    it('过期 token → 401（对外不泄露过期细节）', async () => {
      mockedVerify.mockResolvedValue(verifyResult({ valid: false, error: 'Token expired' }))

      const response = await POST_IMAGE(imageUploadRequest('Bearer expired.token'))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      // 响应体不得泄露「过期」这种内部细节
      expect(JSON.stringify(body)).not.toContain('expired')
      expect(mockService.processImage).not.toHaveBeenCalled()
    })

    it('签名非法 token → 401', async () => {
      mockedVerify.mockResolvedValue(verifyResult({ valid: false, error: 'Invalid signature' }))

      const response = await POST_IMAGE(imageUploadRequest('Bearer forged.token.value'))
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
      expect(JSON.stringify(body)).not.toContain('Invalid signature')
    })

    it('只读角色 guest → 403', async () => {
      mockedVerify.mockResolvedValue(
        verifyResult({ valid: true, payload: validPayload({ role: 'guest', roles: ['guest'] }) })
      )

      const response = await POST_IMAGE(imageUploadRequest('Bearer readonly.token'))
      const body = await response.json()

      expect(response.status).toBe(403)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('FORBIDDEN')
      expect(mockService.processImage).not.toHaveBeenCalled()
    })

    it('只读角色 viewer → 403', async () => {
      mockedVerify.mockResolvedValue(
        verifyResult({ valid: true, payload: validPayload({ role: 'viewer', roles: ['viewer'] }) })
      )

      const response = await GET_AUDIO(requestWithAuth(AUDIO_URL, 'Bearer viewer.token'))
      const body = await response.json()

      expect(response.status).toBe(403)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('FORBIDDEN')
    })

    it('合法 token（admin）→ GET image 200', async () => {
      const response = await GET_IMAGE(requestWithAuth(IMAGE_URL, 'Bearer valid.admin.token'))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.data).toHaveProperty('providers')
      expect(mockedVerify).toHaveBeenCalledWith('valid.admin.token')
    })

    it('合法 token（member）→ POST audio 200', async () => {
      mockedVerify.mockResolvedValue(
        verifyResult({ valid: true, payload: validPayload({ role: 'member', roles: ['member'] }) })
      )

      const response = await POST_AUDIO(audioUploadRequest('Bearer valid.member.token'))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.success).toBe(true)
      expect(mockService.processAudio).toHaveBeenCalled()
    })

    it('合法 token（admin）→ POST image 200', async () => {
      const response = await POST_IMAGE(imageUploadRequest('Bearer valid.admin.token'))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.success).toBe(true)
      expect(mockService.processImage).toHaveBeenCalled()
    })

    it('合法 token（admin）→ GET audio 200', async () => {
      const response = await GET_AUDIO(requestWithAuth(AUDIO_URL, 'Bearer valid.admin.token'))
      const body = await response.json()

      expect(response.status).toBe(200)
      expect(body.success).toBe(true)
      expect(body.data).toHaveProperty('providers')
      expect(body.data).toHaveProperty('total')
    })

    // GET 路由真 bug（T477 修复）：
    // 旧测试调 `GET()` 不传 request → requireMultimodalAuth 里
    // `request.headers.get()` 抛 TypeError → 路由 catch → 500。
    // 正确行为是 fail-closed：缺凭证 → 401，而不是 500。
    it('GET 不带 request（调用方漏传）→ 401 而不是 500', async () => {
      const response = await GET_IMAGE(undefined as unknown as NextRequest)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
    })

    it('GET audio 不带 request（调用方漏传）→ 401 而不是 500', async () => {
      const response = await GET_AUDIO(undefined as unknown as NextRequest)
      const body = await response.json()

      expect(response.status).toBe(401)
      expect(body.success).toBe(false)
      expect(body.error.type).toBe('UNAUTHORIZED')
    })
  })
})
