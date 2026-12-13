/**
 * Tests for Multimodal Image API route
 *
 * 现行契约（T476 鉴权加固 + T1026 跨 realm 文件判定）：
 * - 需带 Bearer 凭证，未带 → 401（requireMultimodalAuth）
 * - 表单字段：image / provider / maxSize / compress / quality
 * - 成功响应：{ success, data: { data, metadata } }
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from '@/app/api/multimodal/image/route'
import { NextRequest } from 'next/server'

// 鉴权桩
vi.mock('@/lib/auth/jwt', () => ({
  verify: vi.fn(),
}))

// vi.hoisted：vi.mock 工厂被提升到文件顶部，工厂里引用的顶层 const 会在
// 初始化前触发 TDZ（Cannot access 'mockAnalyzeImage' before initialization）。
const { mockAnalyzeImage, mockDetectText, mockDetectFaces, mockLogger, mockService, mockValidateImage, mockCompressImage } =
  vi.hoisted(() => {
    const mockAnalyzeImage = vi.fn(() =>
      Promise.resolve({
        description: 'A beautiful sunset over the ocean',
        confidence: 0.92,
        tags: ['sunset', 'ocean', 'beach', 'nature'],
        colors: ['#FF6B35', '#FF8C42', '#F9C784', '#4ECDC4'],
        objects: [
          { name: 'sun', confidence: 0.98, boundingBox: { x: 100, y: 50, width: 80, height: 80 } },
          { name: 'water', confidence: 0.95, boundingBox: { x: 0, y: 200, width: 500, height: 300 } },
        ],
        faces: [],
        text: [],
      })
    )

    const mockDetectText = vi.fn(() =>
      Promise.resolve({
        text: 'Hello World',
        confidence: 0.95,
        language: 'en',
        regions: [
          { text: 'Hello', boundingBox: { x: 10, y: 10, width: 50, height: 20 }, confidence: 0.96 },
          { text: 'World', boundingBox: { x: 70, y: 10, width: 50, height: 20 }, confidence: 0.94 },
        ],
      })
    )

    const mockDetectFaces = vi.fn(() =>
      Promise.resolve({
        faces: [
          {
            id: 'face1',
            boundingBox: { x: 100, y: 50, width: 80, height: 100 },
            confidence: 0.97,
            attributes: {
              age: { min: 25, max: 35 },
              gender: { type: 'male', confidence: 0.98 },
              emotion: { type: 'happy', confidence: 0.95 },
              smile: { value: true, confidence: 0.92 },
            },
          },
        ],
        count: 1,
      })
    )

    const mockLogger = {
      error: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn(),
    }

    const mockService = {
      processImage: vi.fn(async () => ({
        success: true,
        provider: 'test-provider',
        data: { description: 'A beautiful sunset over the ocean', confidence: 0.92 },
      })),
      getProviders: vi.fn(() => []),
      healthCheck: vi.fn(async () => ({})),
    }

    const mockValidateImage = vi.fn(async () => ({ valid: true }))
    const mockCompressImage = vi.fn(async (buffer: Buffer) => buffer)

    return {
      mockAnalyzeImage,
      mockDetectText,
      mockDetectFaces,
      mockLogger,
      mockService,
      mockValidateImage,
      mockCompressImage,
    }
  })

vi.mock('@/lib/multimodal/image-utils', () => ({
  analyzeImage: mockAnalyzeImage,
  detectText: mockDetectText,
  detectFaces: mockDetectFaces,
  validateImage: mockValidateImage,
  compressImage: mockCompressImage,
}))

vi.mock('@/lib/multimodal/multimodal-service', () => ({
  getMultimodalService: vi.fn(() => mockService),
}))

vi.mock('@/lib/logger', () => ({
  logger: mockLogger,
}))

import { verify } from '@/lib/auth/jwt'
import type { TokenVerifyResult } from '@/lib/auth/jwt'

const mockedVerify = vi.mocked(verify)

const IMAGE_URL = 'http://localhost/api/multimodal/image'
const AUTH_HEADER = 'Bearer multimodal-test-token'

function validPayload() {
  return {
    sub: 'multimodal-user-1',
    email: 'multimodal@example.com',
    role: 'admin',
    roles: ['admin'],
    type: 'user' as const,
  }
}

/** 构造图片上传请求（默认带凭证） */
function imageUploadRequest(formData: FormData, withAuth = true): NextRequest {
  const headers = new Headers()
  if (withAuth) headers.set('authorization', AUTH_HEADER)
  return new NextRequest(IMAGE_URL, { method: 'POST', body: formData, headers })
}

/** 构造合法的图片表单 */
function imageForm(
  type = 'image/jpeg',
  filename = 'test.jpg',
  content: BlobPart = 'image data',
  extra?: Record<string, string>
): FormData {
  const formData = new FormData()
  formData.append('image', new Blob([content], { type }), filename)
  for (const [k, v] of Object.entries(extra ?? {})) {
    formData.append(k, v)
  }
  return formData
}

describe('POST /api/multimodal/image', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue({ valid: true, payload: validPayload() } as TokenVerifyResult)
  })

  it('应该分析图片并返回描述', async () => {
    const response = await POST(imageUploadRequest(imageForm()))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(data.success).toBe(true)
    expect(data.data.data.description).toBe('A beautiful sunset over the ocean')
    // 注：jsdom 的 FormData 交给 NextRequest(undici) 后文件名会退化为 'blob'，
    // 属跨实现的环境产物，此处只断言它是字符串。
    expect(typeof data.data.metadata.filename).toBe('string')
    expect(data.data.metadata.type).toBe('image/jpeg')
  })

  it('未带凭证时返回 401', async () => {
    const response = await POST(imageUploadRequest(imageForm(), false))

    expect(response.status).toBe(401)
  })

  it('应该校验图片文件是否缺失', async () => {
    const formData = new FormData()
    formData.append('other', 'data')

    const response = await POST(imageUploadRequest(formData))

    expect(response.status).toBe(400)
  })

  it('应该校验图片文件类型', async () => {
    const response = await POST(imageUploadRequest(imageForm('text/plain', 'test.txt')))

    expect(response.status).toBe(400)
  })

  it('应该支持多种图片格式', async () => {
    const formats = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml']

    for (const format of formats) {
      const response = await POST(imageUploadRequest(imageForm(format, 'test.image')))

      expect(response.status).toBe(200)
    }
  })

  it('应该校验文件大小（超过 maxSize 返回 400）', async () => {
    // 15MB > 默认 maxSize 10MB
    const largeBlob = new Blob([new ArrayBuffer(15 * 1024 * 1024)], { type: 'image/jpeg' })
    const formData = new FormData()
    formData.append('image', largeBlob, 'large.jpg')

    mockValidateImage.mockResolvedValueOnce({ valid: false, error: 'Image too large' } as never)

    const response = await POST(imageUploadRequest(formData))

    expect(response.status).toBe(400)
  })

  it('maxSize 非法值应返回 400', async () => {
    const response = await POST(imageUploadRequest(imageForm('image/jpeg', 'test.jpg', 'image data', { maxSize: 'abc' })))

    expect(response.status).toBe(400)
  })

  it('quality 超出 [0,1] 应返回 400', async () => {
    const response = await POST(imageUploadRequest(imageForm('image/jpeg', 'test.jpg', 'image data', { quality: '5' })))

    expect(response.status).toBe(400)
  })

  it('compress=true 时应走压缩并返回压缩信息', async () => {
    const response = await POST(imageUploadRequest(imageForm('image/jpeg', 'test.jpg', 'image data', { compress: 'true' })))
    const data = await response.json()

    expect(response.status).toBe(200)
    expect(mockCompressImage).toHaveBeenCalled()
    expect(data.data.metadata.compressionRatio).toBeCloseTo(1)
  })

  it('处理失败时应返回 400（现行契约：createBadRequestError）', async () => {
    mockService.processImage.mockRejectedValueOnce(new Error('Processing error'))

    const response = await POST(imageUploadRequest(imageForm()))
    const data = await response.json()

    expect(response.status).toBe(400)
    expect(data.success).toBe(false)
  })

  it('provider 返回失败结果时应返回 400', async () => {
    mockService.processImage.mockResolvedValueOnce({
      success: false,
      provider: 'test-provider',
      error: 'Unsupported format',
      data: {},
    } as never)

    const response = await POST(imageUploadRequest(imageForm()))

    expect(response.status).toBe(400)
  })

  it('应该记录成功的处理日志', async () => {
    await POST(imageUploadRequest(imageForm()))

    expect(mockLogger.info).toHaveBeenCalledWith(
      'Image processing completed',
      expect.objectContaining({ provider: 'test-provider', success: true })
    )
  })
})
