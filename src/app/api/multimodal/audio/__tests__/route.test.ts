/**
 * Tests for Multimodal Audio API route（目录内套件）
 *
 * 历史背景：这份文件写于多模态鉴权加固（T476）与跨 realm 文件判定（T1026）之前，
 * 一直不带凭证调用 POST，且 mock 的服务返回形状与现行 AudioTranscriptionResult
 * 不一致（旧桩返回扁平 { text, confidence }，现行代码读 result.data.text）。
 * 现按现行契约重写：Bearer 鉴权、真实错误信封、真实服务返回结构。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { POST } from '@/app/api/multimodal/audio/route'
import { NextRequest } from 'next/server'

// 鉴权桩：默认放行 admin；无 token / 只读角色用例单独覆盖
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

// vi.hoisted：vi.mock 工厂提升后，工厂引用的顶层变量会触发 TDZ，
// 故 mock 对象必须先在 hoisted 块内创建。
const { mockLogger, mockService, mockValidateAudio } = vi.hoisted(() => {
  const mockLogger = {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  }

  const mockService = {
    processAudio: vi.fn(),
    processImage: vi.fn(),
    getProviders: vi.fn(() => [{ name: 'bailian', type: 'audio', capabilities: ['audio'] }]),
    healthCheck: vi.fn(async () => ({ bailian: true })),
    setDefaultProvider: vi.fn(),
  }

  const mockValidateAudio = vi.fn(async () => ({ valid: true, detectedType: 'audio/mpeg' }))

  return { mockLogger, mockService, mockValidateAudio }
})

vi.mock('@/lib/multimodal/multimodal-service', () => ({
  getMultimodalService: vi.fn(() => mockService),
}))

vi.mock('@/lib/multimodal/audio-utils', () => ({
  validateAudio: mockValidateAudio,
  audioToBuffer: vi.fn(async () => Buffer.from([])),
  formatDuration: vi.fn((seconds: number) => `${seconds}s`),
}))

vi.mock('@/lib/logger', () => ({
  logger: mockLogger,
}))

const AUDIO_URL = 'http://localhost/api/multimodal/audio'

/** 构造 POST 请求：默认带合法 Bearer 凭证 */
function audioPostRequest(formData: FormData, withAuth = true): NextRequest {
  const headers = new Headers()
  if (withAuth) {
    headers.set('authorization', 'Bearer multimodal-test-token')
  }
  return new NextRequest(AUDIO_URL, { method: 'POST', body: formData, headers })
}

/** 构造音频表单 */
function audioForm(type: string, filename: string, extra?: Record<string, string>): FormData {
  const formData = new FormData()
  formData.append('audio', new Blob(['audio data'], { type }), filename)
  for (const [k, v] of Object.entries(extra ?? {})) {
    formData.append(k, v)
  }
  return formData
}

/** 默认服务成功结果：与现行 AudioTranscriptionResult 结构一致（数据在 .data 下） */
function defaultSuccessResult(language = 'en') {
  return {
    success: true,
    provider: 'bailian',
    data: {
      text: 'Transcribed audio content',
      segments: [],
      language,
      duration: 12.5,
      confidence: 0.95,
    },
  }
}

describe('POST /api/multimodal/audio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload() }))
    mockValidateAudio.mockResolvedValue({ valid: true, detectedType: 'audio/mpeg' })
    mockService.processAudio.mockResolvedValue(defaultSuccessResult())
  })

  it('should process audio and return transcription', async () => {
    const response = await POST(audioPostRequest(audioForm('audio/mpeg', 'test.mp3')))
    const result = await response.json()

    expect(response.status).toBe(200)
    expect(result.success).toBe(true)
    expect(result.data.data.text).toBe('Transcribed audio content')
    expect(result.data.metadata.provider).toBe('bailian')
  })

  it('should return 401 when credentials are missing', async () => {
    const response = await POST(audioPostRequest(audioForm('audio/mpeg', 'test.mp3'), false))
    const result = await response.json()

    expect(response.status).toBe(401)
    expect(result.success).toBe(false)
    expect(result.error.type).toBe('UNAUTHORIZED')
    expect(mockService.processAudio).not.toHaveBeenCalled()
  })

  it('should validate presence of audio file', async () => {
    const formData = new FormData()
    formData.append('other', 'data')

    const response = await POST(audioPostRequest(formData))
    const result = await response.json()

    expect(response.status).toBe(400)
    expect(result.success).toBe(false)
    expect(result.error.message).toBe('No audio file provided')
  })

  it('should validate audio file type', async () => {
    const response = await POST(audioPostRequest(audioForm('text/plain', 'test.txt')))
    const result = await response.json()

    expect(response.status).toBe(400)
    expect(result.success).toBe(false)
    expect(result.error.message).toContain('Unsupported audio type')
  })

  it('should support different audio formats', async () => {
    const formats = [
      'audio/mpeg',
      'audio/mp3',
      'audio/wav',
      'audio/wave',
      'audio/webm',
      'audio/ogg',
      'audio/flac',
      'audio/aac',
      'audio/m4a',
    ]

    for (const format of formats) {
      const response = await POST(audioPostRequest(audioForm(format, 'test.audio')))

      expect(response.status).toBe(200)
    }
  })

  it('should validate file size', async () => {
    // 现行上限为 100MB。jsdom FormData → undici 序列化会截断文件内容
    // （探针：101MB → 9 字节），故 stub request.formData() 返回超限 File。
    const bigFile = new File(['x'], 'large.mp3', { type: 'audio/mpeg' })
    Object.defineProperty(bigFile, 'size', { value: 101 * 1024 * 1024 })
    const formData = new FormData()
    formData.append('audio', bigFile)

    const request = audioPostRequest(formData)
    vi.spyOn(request, 'formData').mockResolvedValue(formData)

    const response = await POST(request)
    const result = await response.json()

    expect(response.status).toBe(400)
    expect(result.success).toBe(false)
    expect(result.error.message).toContain('too large')
    expect(mockService.processAudio).not.toHaveBeenCalled()
  })

  it('should handle transcription errors', async () => {
    // 现行契约：service.processAudio 抛错（非超时）→ createBadRequestError → 400，
    // 不再是旧规格的 500。
    mockService.processAudio.mockRejectedValueOnce(new Error('Transcription failed'))

    const response = await POST(audioPostRequest(audioForm('audio/mpeg', 'test.mp3')))
    const result = await response.json()

    expect(response.status).toBe(400)
    expect(result.success).toBe(false)
    expect(result.error.message).toContain('Failed to transcribe audio')
  })

  it('should support language parameter', async () => {
    mockService.processAudio.mockResolvedValueOnce(defaultSuccessResult('zh-CN'))

    const response = await POST(
      audioPostRequest(audioForm('audio/mpeg', 'test.mp3', { language: 'zh-CN' }))
    )
    const result = await response.json()

    expect(response.status).toBe(200)
    expect(result.data.data.language).toBe('zh-CN')
    // 路由必须把 language 透传给 service
    expect(mockService.processAudio).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ language: 'zh-CN' }),
      undefined
    )
  })

  it('should handle malformed FormData', async () => {
    const request = new NextRequest(AUDIO_URL, {
      method: 'POST',
      body: 'not valid form data',
      headers: {
        'Content-Type': 'multipart/form-data',
        authorization: 'Bearer multimodal-test-token',
      },
    })

    const response = await POST(request)

    // 解析失败 → 400；若底层宽容解析为空表单 → 校验失败同样 400
    expect(response.status).toBe(400)
  })

  it('should log successful processing', async () => {
    const response = await POST(audioPostRequest(audioForm('audio/mpeg', 'test.mp3')))

    expect(response.status).toBe(200)
    expect(mockLogger.info).toHaveBeenCalledWith(
      'Audio transcription completed',
      expect.objectContaining({ provider: 'bailian', success: true })
    )
  })
})
