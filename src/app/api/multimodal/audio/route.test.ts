/**
 * Tests for Multimodal Audio Transcription API
 * /api/multimodal/audio/route.ts
 *
 * 现行契约（T1026）：需 Bearer 凭证（requireMultimodalAuth）；
 * 401/403 错误体为 { success:false, error:{ type, message } }，
 * 校验类错误走 error-handler 的统一信封（error.message）。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POST, GET } from './route'
import { NextRequest } from 'next/server'

// 鉴权桩：按业务用例逐个设置 verify 结果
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

/** 合法服务桩的默认成功结果 */
function serviceWith(processAudioOverrides: Record<string, unknown> = {}) {
  return {
    processAudio: vi.fn().mockResolvedValue({
      success: true,
      data: {
        text: 'Hello world',
        segments: [],
        language: 'en-US',
        duration: 5.5,
        confidence: 0.95,
      },
      provider: 'test-provider',
      ...processAudioOverrides,
    }),
    processImage: vi.fn(),
    getProviders: vi.fn(() => [
      { name: 'bailian', type: 'audio', capabilities: ['audio'] },
    ]),
    healthCheck: vi.fn(async () => ({ bailian: true })),
    setDefaultProvider: vi.fn(),
  } as never
}

vi.mock('@/lib/multimodal/multimodal-service', () => ({
  getMultimodalService: vi.fn(),
}))

vi.mock('@/lib/multimodal/audio-utils', () => ({
  audioToBuffer: vi.fn(),
  validateAudio: vi.fn(),
  formatDuration: vi.fn(seconds => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2)}`),
}))

import { getMultimodalService } from '@/lib/multimodal/multimodal-service'
import { audioToBuffer, validateAudio } from '@/lib/multimodal/audio-utils'

const mockedGetService = vi.mocked(getMultimodalService)
const mockedAudioToBuffer = vi.mocked(audioToBuffer)
const mockedValidateAudio = vi.mocked(validateAudio)

const AUDIO_URL = 'http://localhost:3000/api/multimodal/audio'
const AUTH_HEADER = 'Bearer multimodal-test-token'

/** 构造请求：默认带凭证 */
function audioRequest(formData: FormData, opts?: { method?: string; withAuth?: boolean; authHeader?: string }): NextRequest {
  const headers = new Headers()
  if (opts?.authHeader !== undefined) {
    headers.set('authorization', opts.authHeader)
  } else if (opts?.withAuth !== false) {
    headers.set('authorization', AUTH_HEADER)
  }
  const method = opts?.method ?? 'POST'
  // GET/HEAD 不能带 body（undici 会抛错），故不传
  const init = (method === 'GET' || method === 'HEAD' ? { method, headers } : { method, body: formData, headers }) as ConstructorParameters<typeof NextRequest>[1]
  return new NextRequest(AUDIO_URL, init)
}

/** 构造合法的音频表单 */
function audioForm(type = 'audio/mpeg', filename = 'test.mp3', extra?: Record<string, string>): FormData {
  const formData = new FormData()
  formData.append('audio', new File(['test'], filename, { type }))
  for (const [k, v] of Object.entries(extra ?? {})) {
    formData.append(k, v)
  }
  return formData
}

describe('POST /api/multimodal/audio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 默认：合法凭证通过
    mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload() }))
    mockedAudioToBuffer.mockResolvedValue(Buffer.from('test-audio-data'))
    mockedValidateAudio.mockResolvedValue({ valid: true })
    mockedGetService.mockReturnValue(serviceWith())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('Authentication & Authorization', () => {
    it('无 token 时返回 401 且错误体为统一信封', async () => {
      const response = await POST(audioRequest(audioForm(), { withAuth: false }))
      const result = await response.json()

      expect(response.status).toBe(401)
      expect(result.success).toBe(false)
      expect(result.error.type).toBe('UNAUTHORIZED')
      expect(result.error.message).toBe('Authentication required')
    })

    it('token 非法时返回 401（对外不泄露细节）', async () => {
      mockedVerify.mockResolvedValue(verifyResult({ valid: false, error: 'Invalid signature' }))

      const response = await POST(audioRequest(audioForm(), { authHeader: 'Bearer invalid-token' }))
      const result = await response.json()

      expect(response.status).toBe(401)
      expect(result.success).toBe(false)
      // 统一文案，不管是过期还是签名错
      expect(result.error.message).toBe('Authentication required')
    })

    it('只读角色（guest）调用被拒 403', async () => {
      mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload({ role: 'guest', roles: ['guest'] }) }))

      const response = await POST(audioRequest(audioForm()))
      const result = await response.json()

      expect(response.status).toBe(403)
      expect(result.error.type).toBe('FORBIDDEN')
    })
  })

  describe('Request Validation', () => {
    it('音频文件缺失时返回 400', async () => {
      const response = await POST(audioRequest(new FormData()))
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.success).toBe(false)
      expect(result.error.message).toBe('No audio file provided')
    })

    it('文件类型非法时返回 400', async () => {
      const response = await POST(audioRequest(audioForm('text/plain', 'test.txt')))
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.success).toBe(false)
      expect(result.error.message).toContain('Unsupported audio type')
    })

    it('文件超过上限（100MB）时返回 400', async () => {
      // jsdom FormData → undici 序列化会截断文件内容（见探针：101MB → 9 字节，
      // 同 filename 退化为 blob 的跨实现产物），故 stub request.formData()
      // 直接返回带超限 size 的 File，绕开序列化层。
      const bigFile = new File(['x'], 'test.mp3', { type: 'audio/mpeg' })
      Object.defineProperty(bigFile, 'size', { value: 101 * 1024 * 1024 })
      const formData = new FormData()
      formData.append('audio', bigFile)
      formData.append('language', 'zh-CN')

      const request = audioRequest(formData)
      vi.spyOn(request, 'formData').mockResolvedValue(formData)

      const response = await POST(request)
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.success).toBe(false)
      expect(result.error.message).toContain('too large')
    })

    it('不支持的语言返回 400', async () => {
      const response = await POST(audioRequest(audioForm('audio/mpeg', 'test.mp3', { language: 'invalid-language' })))
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.success).toBe(false)
      expect(result.error.message).toContain('Unsupported language')
    })
  })

  describe('Language Support', () => {
    it('应该支持中文（zh-CN）', async () => {
      mockedGetService.mockReturnValue(
        serviceWith({
          data: { text: '你好世界', segments: [], language: 'zh-CN', duration: 5.5, confidence: 0.95 },
        })
      )

      const response = await POST(audioRequest(audioForm('audio/mpeg', 'test.mp3', { language: 'zh-CN' })))
      const result = await response.json()

      expect(response.status).toBe(200)
      expect(result.success).toBe(true)
      expect(result.data.data.text).toBe('你好世界')
      expect(result.data.data.language).toBe('zh-CN')
    })

    it('应该支持英文（en-US）', async () => {
      const response = await POST(audioRequest(audioForm('audio/mpeg', 'test.mp3', { language: 'en-US' })))
      const result = await response.json()

      expect(response.status).toBe(200)
      expect(result.data.data.text).toBe('Hello world')
      expect(result.data.data.language).toBe('en-US')
    })
  })

  describe('Audio Processing', () => {
    it('应该处理合法音频并返回转录结果', async () => {
      const response = await POST(audioRequest(audioForm()))
      const result = await response.json()

      expect(response.status).toBe(200)
      expect(result.success).toBe(true)
      expect(result.data.data.text).toBe('Hello world')
      expect(result.data.metadata.provider).toBe('test-provider')
    })

    it('转录抛错时返回 400（现行契约：createBadRequestError）', async () => {
      mockedGetService.mockReturnValue(
        serviceWith({ processAudio: vi.fn().mockRejectedValue(new Error('Transcription failed')) }) as never
      )
      // serviceWith 的 processAudio 已被覆盖为 rejected 的 vi.fn（需直接改实例）
      const svc = mockedGetService() as unknown as { processAudio: (...args: any[]) => Promise<any> }
      svc.processAudio = vi.fn().mockRejectedValue(new Error('Transcription failed'))

      const response = await POST(audioRequest(audioForm()))
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.success).toBe(false)
    })

    it('超时类错误应映射为 503', async () => {
      const svc = mockedGetService() as unknown as { processAudio: (...args: any[]) => Promise<any> }
      const err = new Error('request timeout')
      err.name = 'AbortError'
      svc.processAudio = vi.fn().mockRejectedValue(err)

      const response = await POST(audioRequest(audioForm()))

      expect(response.status).toBe(503)
    })

    it('provider 返回失败结果时按错误文案映射状态码', async () => {
      const svc = mockedGetService() as unknown as { processAudio: (...args: any[]) => Promise<any> }
      svc.processAudio = vi.fn().mockResolvedValue({ success: false, error: 'Unsupported audio format', data: {} })

      const response = await POST(audioRequest(audioForm()))
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.error.message).toContain('Unsupported audio format')
    })

    it('内容校验失败时返回 400', async () => {
      mockedValidateAudio.mockResolvedValue({ valid: false, error: 'Not a real audio file' })

      const response = await POST(audioRequest(audioForm()))
      const result = await response.json()

      expect(response.status).toBe(400)
      expect(result.error.message).toBe('Not a real audio file')
    })
  })
})

describe('GET /api/multimodal/audio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedVerify.mockResolvedValue(verifyResult({ valid: true, payload: validPayload() }))
    mockedGetService.mockReturnValue(serviceWith())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('返回 provider 状态列表（现行契约）', async () => {
    const response = await GET(audioRequest(new FormData(), { method: 'GET', withAuth: true }))
    const result = await response.json()

    expect(response.status).toBe(200)
    expect(result.success).toBe(true)
    expect(result.data.providers).toBeDefined()
    expect(Array.isArray(result.data.providers)).toBe(true)
  })

  it('未带凭证的 GET 返回 401', async () => {
    const response = await GET(audioRequest(new FormData(), { method: 'GET', withAuth: false }))

    expect(response.status).toBe(401)
  })
})
