/**
 * Contract tests for the multimodal providers and type-level surface.
 *
 * These cover the previously untested modules: volcengine-provider.ts,
 * bailian-provider.ts and types.ts — by stubbing the ONLY external boundary
 * (global fetch) and by asserting runtime behavior of the service against
 * the type contracts in types.ts. No test mocks the code under test.
 *
 * Normal / boundary / error cases:
 *  - VolcengineProvider: bbox transform, ocr/tags defaults, confidence
 *    default 0.9, HTTP error → {success:false}, fetch throw → {success:false},
 *    healthCheck ok/not-ok/throw.
 *  - BailianProvider: output mapping (name→label, box→bbox), missing output
 *    defaults, HTTP error, fetch throw (network), healthCheck, custom endpoint.
 *  - types.ts contract: MultimodalServiceConfig precedence (explicit >
 *    env), provider isolation, getProviders shape matches MultimodalProvider.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { VolcengineProvider } from '../volcengine-provider'
import { BailianProvider } from '../bailian-provider'
import { MultimodalService } from '../multimodal-service'
import type { MultimodalProvider, MultimodalServiceConfig } from '../types'

function okJson(body: unknown, statusText = 'OK'): Response {
  return {
    ok: true,
    status: 200,
    statusText,
    json: async () => body,
  } as unknown as Response
}

function errResponse(statusText: string): Response {
  return {
    ok: false,
    status: 500,
    statusText,
    json: async () => ({}),
  } as unknown as Response
}

const fetchMock = vi.fn()
const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as never)

describe('VolcengineProvider (fetch boundary stubbed)', () => {
  beforeEach(() => {
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('maps objects/ocr/tags and computes bbox width/height', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        objects: [
          { label: 'person', score: 0.87, bbox: { xmin: 10, ymin: 20, xmax: 110, ymax: 120 } },
        ],
        ocr_text: 'hello',
        tags: ['outdoor'],
        confidence: 0.95,
      })
    )
    const provider = new VolcengineProvider({ apiKey: 'vk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(true)
    expect(result.data?.objects).toEqual([
      { label: 'person', confidence: 0.87, bbox: { x: 10, y: 20, width: 100, height: 100 } },
    ])
    expect(result.data?.text).toBe('hello')
    expect(result.data?.tags).toEqual(['outdoor'])
    expect(result.data?.confidence).toBe(0.95)
  })

  it('defaults missing fields: empty objects/tags, confidence 0.9', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new VolcengineProvider({ apiKey: 'vk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(true)
    expect(result.data?.objects).toEqual([])
    expect(result.data?.tags).toEqual([])
    expect(result.data?.confidence).toBe(0.9)
  })

  it('sends Bearer auth header and octet-stream body', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new VolcengineProvider({ apiKey: 'secret-key' })

    await provider.recognizeImage(Buffer.from('img'))

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(String(url)).toContain('open.volcengineapi.com')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-key')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/octet-stream'
    )
  })

  it('maps HTTP errors to {success:false} with status text', async () => {
    fetchMock.mockResolvedValueOnce(errResponse('Internal Server Error'))
    const provider = new VolcengineProvider({ apiKey: 'vk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('Volcengine API error')
    expect(result.error).toContain('Internal Server Error')
  })

  it('maps network failures to {success:false} with the error message', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    const provider = new VolcengineProvider({ apiKey: 'vk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('fetch failed')
  })

  it('transcribes audio and maps segments (start_time→start)', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        text: '你好',
        segments: [{ text: '你好', start_time: 0, end_time: 1.2, speaker: 's1', confidence: 0.99 }],
        language: 'zh-CN',
        duration: 1.2,
        confidence: 0.98,
      })
    )
    const provider = new VolcengineProvider({ apiKey: 'vk' })

    const result = await provider.transcribeAudio(Buffer.from('audio'), { language: 'zh-CN' })

    expect(result.success).toBe(true)
    expect(result.data?.text).toBe('你好')
    expect(result.data?.segments).toEqual([
      { text: '你好', start: 0, end: 1.2, speaker: 's1', confidence: 0.99 },
    ])
    expect(result.data?.confidence).toBe(0.98)
  })

  it('transcription failure resolves success:false', async () => {
    fetchMock.mockResolvedValueOnce(errResponse('Bad Gateway'))
    const provider = new VolcengineProvider({ apiKey: 'vk' })

    const result = await provider.transcribeAudio(Buffer.from('audio'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('Bad Gateway')
  })

  it('healthCheck returns true on OK and false otherwise', async () => {
    const provider = new VolcengineProvider({ apiKey: 'vk' })

    fetchMock.mockResolvedValueOnce(okJson({}))
    await expect(provider.healthCheck()).resolves.toBe(true)

    fetchMock.mockResolvedValueOnce(errResponse('Service Unavailable'))
    await expect(provider.healthCheck()).resolves.toBe(false)

    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'))
    await expect(provider.healthCheck()).resolves.toBe(false)
  })
})

describe('BailianProvider (fetch boundary stubbed)', () => {
  beforeEach(() => {
    fetchMock.mockReset()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('maps output.objects (name→label, box→bbox) and ocr text', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        output: {
          objects: [{ name: 'cat', score: 0.91, box: { x: 5, y: 6, width: 50, height: 40 } }],
          ocr_text: '喵',
          tags: ['animal'],
          confidence: 0.93,
        },
      })
    )
    const provider = new BailianProvider({ apiKey: 'bk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(true)
    expect(result.data?.objects).toEqual([
      { label: 'cat', confidence: 0.91, bbox: { x: 5, y: 6, width: 50, height: 40 } },
    ])
    expect(result.data?.text).toBe('喵')
    expect(result.data?.confidence).toBe(0.93)
  })

  it('defaults when output is absent entirely', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new BailianProvider({ apiKey: 'bk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(true)
    expect(result.data?.objects).toEqual([])
    expect(result.data?.tags).toEqual([])
    expect(result.data?.confidence).toBe(0.9)
    expect(result.data?.text).toBeUndefined()
  })

  it('uses the customized endpoint when provided', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new BailianProvider({
      apiKey: 'bk',
      endpoint: 'https://custom.example.com/v2',
    })

    await provider.recognizeImage(Buffer.from('img'))

    const [url] = fetchMock.mock.calls[0] as [string]
    expect(String(url)).toContain('custom.example.com/v2')
  })

  it('maps HTTP errors to {success:false}', async () => {
    fetchMock.mockResolvedValueOnce(errResponse('Too Many Requests'))
    const provider = new BailianProvider({ apiKey: 'bk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('Bailian API error')
  })

  it('maps network failures to {success:false}', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network unreachable'))
    const provider = new BailianProvider({ apiKey: 'bk' })

    const result = await provider.recognizeImage(Buffer.from('img'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('network unreachable')
  })

  it('transcribes audio and maps sentences (begin_time→start)', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        output: {
          text: '你好世界',
          sentences: [
            { text: '你好', begin_time: 0, end_time: 0.8, speaker: 'spk0', confidence: 0.97 },
          ],
          language: 'zh-CN',
          duration: 0.8,
          confidence: 0.96,
        },
      })
    )
    const provider = new BailianProvider({ apiKey: 'bk' })

    const result = await provider.transcribeAudio(Buffer.from('audio'))

    expect(result.success).toBe(true)
    expect(result.data?.text).toBe('你好世界')
    expect(result.data?.segments).toEqual([
      { text: '你好', start: 0, end: 0.8, speaker: 'spk0', confidence: 0.97 },
    ])
  })

  it('transcription defaults language/duration when output is missing', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new BailianProvider({ apiKey: 'bk' })

    const result = await provider.transcribeAudio(Buffer.from('audio'))

    expect(result.success).toBe(true)
    expect(result.data?.text).toBe('')
    expect(result.data?.language).toBe('zh-CN')
    expect(result.data?.duration).toBe(0)
  })

  it('healthCheck handles ok / error / network failure', async () => {
    const provider = new BailianProvider({ apiKey: 'bk' })

    fetchMock.mockResolvedValueOnce(okJson({}))
    await expect(provider.healthCheck()).resolves.toBe(true)

    fetchMock.mockResolvedValueOnce(errResponse('Forbidden'))
    await expect(provider.healthCheck()).resolves.toBe(false)

    fetchMock.mockRejectedValueOnce(new Error('ETIMEDOUT'))
    await expect(provider.healthCheck()).resolves.toBe(false)
  })
})

describe('types.ts runtime contract (MultimodalServiceConfig / MultimodalProvider)', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    delete process.env.VOLCENGINE_API_KEY
    delete process.env.BAILIAN_API_KEY
    delete process.env.MULTIMODAL_PREFERRED_PROVIDER
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('explicit provider locks registration to that provider only', () => {
    process.env.VOLCENGINE_API_KEY = 'env-v'
    process.env.BAILIAN_API_KEY = 'env-b'

    const service = new MultimodalService({ provider: 'bailian', apiKey: 'k' })
    const names = service.getProviders().map((p: MultimodalProvider) => p.name)

    expect(names).toEqual(['bailian'])
  })

  it('explicit apiKey wins over env for the same provider', () => {
    process.env.VOLCENGINE_API_KEY = 'env-key'
    const config: MultimodalServiceConfig = { provider: 'volcengine', apiKey: 'explicit' }

    const service = new MultimodalService(config)

    expect(service.config.apiKey).toBe('explicit')
  })

  it('provider without explicit apiKey falls back to its env var', () => {
    process.env.VOLCENGINE_API_KEY = 'env-key'

    const service = new MultimodalService({ provider: 'volcengine' })

    expect(service.getProviders().map(p => p.name)).toEqual(['volcengine'])
    // config is a snapshot of what the caller passed; env key stays out of it
    expect(service.config.apiKey).toBeUndefined()
  })

  it('provider with neither explicit nor env key registers nothing', () => {
    const service = new MultimodalService({ provider: 'bailian' })

    expect(service.getProviders()).toHaveLength(0)
  })

  it('getProviders returns MultimodalProvider-shaped entries', () => {
    process.env.VOLCENGINE_API_KEY = 'v'
    process.env.BAILIAN_API_KEY = 'b'

    const providers = new MultimodalService().getProviders()
    const names = providers.map(p => p.name).sort()

    expect(names).toEqual(['bailian', 'volcengine'])
    for (const p of providers as MultimodalProvider[]) {
      expect(['volcengine', 'bailian', 'minimax']).toContain(p.type)
      expect(p.type).toBe(p.name)
      expect(p.status).toBe('active')
      expect(Array.isArray(p.capabilities)).toBe(true)
      expect(p.config).toEqual({})
    }
  })

  it('MULTIMODAL_PREFERRED_PROVIDER selects the default when no explicit provider', async () => {
    process.env.VOLCENGINE_API_KEY = 'v'
    process.env.BAILIAN_API_KEY = 'b'
    process.env.MULTIMODAL_PREFERRED_PROVIDER = 'bailian'

    const service = new MultimodalService()

    expect((service as unknown as { defaultProvider: string }).defaultProvider).toBe('bailian')
  })

  it('calling processImage with an unknown provider resolves success:false (route contract)', async () => {
    const service = new MultimodalService({ provider: 'volcengine', apiKey: 'k' })

    const result = await service.processImage(Buffer.from('x'), {}, 'minimax')

    expect(result.success).toBe(false)
    expect(result.error).toContain('not available')
  })
})
