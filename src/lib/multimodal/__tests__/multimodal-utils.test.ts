/**
 * Tests for multimodal service utilities — rewritten against the real contract.
 *
 * The previous version of this file was written against an API that never
 * existed in this repo: it mocked '../multimodal/multimodal-service' (a path
 * that does not resolve from __tests__/, so the mock never applied), called
 * unimported `ImageUtils.resizeImage(File, …)` returning {width,url}, and
 * `service.analyzeImage/transcribeAudio` which the service never had.
 * These tests now exercise the actual implementation:
 *  - MultimodalService.processImage/processAudio(Buffer, options, provider?)
 *  - ImageUtils / AudioUtils (Buffer-based, sharp / WAV-header parsing)
 * Provider network calls are the only mocked boundary.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MultimodalService } from '../multimodal-service'
import { ImageUtils } from '../image-utils'
import { AudioUtils } from '../audio-utils'
import type { ProviderImplementation } from '../types'

// --- provider mocks (external boundary only) ------------------------------
const mocks = vi.hoisted(() => ({
  volcengineInstances: [] as ProviderImplementation[],
  bailianInstances: [] as ProviderImplementation[],
}))

function fakeProvider(): ProviderImplementation {
  return {
    recognizeImage: vi.fn().mockResolvedValue({
      success: true,
      data: { objects: [], tags: [], confidence: 0.9 },
    }),
    transcribeAudio: vi.fn().mockResolvedValue({
      success: true,
      data: { text: '你好 world', segments: [], language: 'zh-CN', duration: 1, confidence: 0.9 },
    }),
    healthCheck: vi.fn().mockResolvedValue(true),
  }
}

// NOTE: implementation must be a `function` — the service calls `new Provider(...)`.
vi.mock('../volcengine-provider', () => ({
  VolcengineProvider: vi.fn().mockImplementation(function (this: unknown) {
    const instance = fakeProvider()
    mocks.volcengineInstances.push(instance)
    return instance
  }),
}))

vi.mock('../bailian-provider', () => ({
  BailianProvider: vi.fn().mockImplementation(function (this: unknown) {
    const instance = fakeProvider()
    mocks.bailianInstances.push(instance)
    return instance
  }),
}))

// --- fixtures --------------------------------------------------------------
async function pngFixture(width = 8, height = 8): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  return sharp({
    create: { width, height, channels: 3, background: { r: 0, g: 128, b: 255 } },
  })
    .png()
    .toBuffer()
}

async function noisyPngFixture(width = 64, height = 64): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  const data = Buffer.alloc(width * height * 3)
  let seed = 123456789
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    data[i] = seed % 256
  }
  return sharp(data, { raw: { width, height, channels: 3 } }).png().toBuffer()
}

function wavFixture(sampleRate = 8000, seconds = 0.25, amplitude = 3000): Buffer {
  const sampleCount = Math.floor(sampleRate * seconds)
  const dataSize = sampleCount * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < sampleCount; i++) {
    buf.writeInt16LE(
      Math.round(amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate)),
      44 + i * 2
    )
  }
  return buf
}

function providerOf(service: MultimodalService, name: string): ProviderImplementation {
  const providers = (
    service as unknown as { providers: Map<string, ProviderImplementation> }
  ).providers
  const provider = providers.get(name)
  if (!provider) throw new Error(`test setup: provider ${name} not registered`)
  return provider
}

describe('MultimodalService', () => {
  let service: MultimodalService
  const originalEnv = { ...process.env }

  beforeEach(() => {
    delete process.env.VOLCENGINE_API_KEY
    delete process.env.BAILIAN_API_KEY
    delete process.env.MULTIMODAL_PREFERRED_PROVIDER
    mocks.volcengineInstances.length = 0
    mocks.bailianInstances.length = 0
    service = new MultimodalService({
      provider: 'volcengine',
      apiKey: 'test-key',
      endpoint: 'https://api.example.com',
    })
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  describe('Initialization', () => {
    it('should initialize with config', () => {
      expect(service.config).toBeDefined()
      expect(service.config.apiKey).toBe('test-key')
      expect(service.config.endpoint).toBe('https://api.example.com')
    })

    it('should initialize with default config', () => {
      const defaultService = new MultimodalService()
      expect(defaultService.config).toBeDefined()
      expect(defaultService.config.apiKey).toBeUndefined()
    })

    it('should handle empty config', () => {
      const emptyService = new MultimodalService({})
      expect(emptyService.config).toEqual({})
    })
  })

  describe('Image Processing', () => {
    it('should process image successfully', async () => {
      const result = await service.processImage(Buffer.from('fake-image-bytes'))

      expect(result.success).toBe(true)
      expect(result.data?.tags).toContain('provider:volcengine')
    })

    it('should handle image with options', async () => {
      const result = await service.processImage(Buffer.from('fake'), {
        maxSize: 1024,
        compress: true,
        quality: 0.85,
      })

      expect(result.success).toBe(true)
    })

    it('should handle invalid image input', async () => {
      const result = await service.processImage(null as unknown as Buffer)
      expect(result.success).toBe(false)
    })

    it('should handle processing errors', async () => {
      providerOf(service, 'volcengine').recognizeImage = vi
        .fn()
        .mockRejectedValue(new Error('Processing failed'))

      const result = await service.processImage(Buffer.from('fake'))

      expect(result.success).toBe(false)
      expect(result.error).toContain('Processing failed')
    })
  })

  describe('Audio Processing', () => {
    it('should process audio successfully', async () => {
      const result = await service.processAudio(Buffer.from('fake-audio'))

      expect(result.success).toBe(true)
      expect(result.data?.text).toBeDefined()
    })

    it('should transcribe audio (via processAudio)', async () => {
      const result = await service.processAudio(Buffer.from('fake'), { language: 'en' })

      expect(result.success).toBe(true)
      expect(result.data?.text).toBe('你好 world')
      expect(result.data?.language).toBeDefined()
      expect(result.data?.confidence).toBeGreaterThan(0)
    })

    it('should handle invalid audio input', async () => {
      const result = await service.processAudio(null as unknown as Buffer)
      expect(result.success).toBe(false)
    })

    it('should handle transcription errors', async () => {
      providerOf(service, 'volcengine').transcribeAudio = vi
        .fn()
        .mockRejectedValue(new Error('Transcription failed'))

      const result = await service.processAudio(Buffer.from('fake'))

      expect(result.success).toBe(false)
      expect(result.error).toContain('Transcription failed')
    })
  })

  describe('Image Analysis', () => {
    it('should analyze image content', async () => {
      const png = await pngFixture(20, 10)
      const result = await service.analyzeImage(png)

      expect(result.width).toBe(20)
      expect(result.height).toBe(10)
      expect(result.aspectRatio).toBe(2)
      expect(result.tags).toContain('landscape')
    })

    it('should detect multiple labels (tags)', async () => {
      const png = await pngFixture(10, 40)
      const result = await service.analyzeImage(png)

      expect(result.tags.length).toBeGreaterThan(1) // orientation + format
      expect(result.orientation).toBe('portrait')
    })

    it('should propagate analysis errors for non-image input', async () => {
      await expect(service.analyzeImage(Buffer.from('not-an-image'))).rejects.toThrow()
    })
  })

  describe('Audio Analysis', () => {
    it('should analyze audio features', async () => {
      const result = await service.analyzeAudio(wavFixture(8000, 0.5))

      expect(result.duration).toBeCloseTo(0.5, 2)
      expect(result.sampleRate).toBe(8000)
      expect(result.channels).toBe(1)
    })

    it('should detect speech in audio', async () => {
      const loud = await service.analyzeAudio(wavFixture(8000, 0.25, 12000))
      const silent = await service.analyzeAudio(wavFixture(8000, 0.25, 0))

      expect(loud.hasSpeech).toBe(true)
      expect(loud.peak).toBeGreaterThan(0)
      expect(silent.hasSpeech).toBe(false)
      expect(silent.peak).toBe(0)
    })
  })

  describe('Edge Cases', () => {
    it('should handle empty buffer (delegates to provider)', async () => {
      // The service contract validates only the size cap; emptiness is the
      // provider's concern. With a healthy provider it resolves success.
      const result = await service.processImage(Buffer.alloc(0))

      expect(result).toBeDefined()
      expect(result.success).toBe(true)
    })

    it('should reject non-image formats at the util layer', async () => {
      const result = await ImageUtils.validateImage(Buffer.from([0x00, 0x01, 0x02, 0x03]))
      expect(result.valid).toBe(false)
    })

    it('should handle a file at exactly the size limit', async () => {
      const limit = 10 * 1024 * 1024
      const result = await service.processImage(Buffer.alloc(limit), { maxSize: limit })

      expect(result.success).toBe(true)
    })

    it('should handle non-ASCII bytes in the payload', async () => {
      const result = await service.processImage(Buffer.from('图片-文件-✓', 'utf8'))

      expect(result.success).toBe(true)
    })
  })

  describe('Configuration', () => {
    it('should respect API key from config', () => {
      const serviceWithKey = new MultimodalService({ apiKey: 'custom-key' })
      expect(serviceWithKey.config.apiKey).toBe('custom-key')
    })

    it('should respect endpoint from config', () => {
      const serviceWithEndpoint = new MultimodalService({
        endpoint: 'https://custom.api.com',
      })
      expect(serviceWithEndpoint.config.endpoint).toBe('https://custom.api.com')
    })

    it('should handle custom options', () => {
      const customService = new MultimodalService({
        timeout: 30000,
        maxRetries: 5,
      })
      expect(customService.config.timeout).toBe(30000)
      expect(customService.config.maxRetries).toBe(5)
    })

    it('should not mutate the caller config object', () => {
      const config = { apiKey: 'k', provider: 'volcengine' }
      new MultimodalService(config)
      expect(config).toEqual({ apiKey: 'k', provider: 'volcengine' })
    })
  })
})

describe('ImageUtils', () => {
  describe('Resize Operations', () => {
    it('should resize image', async () => {
      const png = await pngFixture(40, 20)
      const resized = await ImageUtils.resizeImage(png, 20, 20)
      const dims = await ImageUtils.getImageDimensions(resized)

      expect(Buffer.isBuffer(resized)).toBe(true)
      expect(dims.width).toBe(20)
      expect(dims.height).toBe(10)
    })

    it('should handle resize with a single dimension (aspect preserved)', async () => {
      const png = await pngFixture(40, 20)
      const resized = await ImageUtils.resizeImage(png, 20)
      const dims = await ImageUtils.getImageDimensions(resized)

      expect(dims.width).toBe(20)
      expect(dims.height).toBeLessThanOrEqual(20)
    })

    it('should reject zero dimensions', async () => {
      const png = await pngFixture()
      await expect(ImageUtils.resizeImage(png, 0, 10)).rejects.toThrow(/positive/)
      await expect(ImageUtils.resizeImage(png, 10, 0)).rejects.toThrow(/positive/)
    })
  })

  describe('Compression', () => {
    it('should compress image', async () => {
      const png = await noisyPngFixture(64, 64)
      const compressed = await ImageUtils.compressImage(png, 0.8, 'jpeg')

      expect(Buffer.isBuffer(compressed)).toBe(true)
      expect(compressed.length).toBeLessThan(png.length)
    })

    it('should handle compression quality', async () => {
      const png = await noisyPngFixture(32, 32)
      const high = await ImageUtils.compressImage(png, 0.95, 'jpeg')
      const low = await ImageUtils.compressImage(png, 0.2, 'jpeg')

      expect(high.length).toBeGreaterThan(low.length)
    })
  })

  describe('Format Conversion', () => {
    it('should convert image format', async () => {
      const png = await pngFixture()
      const webp = await ImageUtils.convertFormat(png, 'webp')
      const meta = await ImageUtils.getImageMetadata(webp)

      expect(meta.format).toBe('webp')
    })

    it('should handle invalid target format', async () => {
      const png = await pngFixture()

      await expect(ImageUtils.convertFormat(png, 'invalid')).rejects.toThrow(
        /Unsupported image format/
      )
      await expect(ImageUtils.convertFormat(png, 'bmp')).rejects.toThrow(
        /Unsupported image format/
      )
    })
  })

  describe('Image Analysis', () => {
    it('should analyze image for objects (local metadata)', async () => {
      const png = await pngFixture(30, 15)
      const analysis = await ImageUtils.analyzeImage(png)

      expect(analysis.width).toBe(30)
      expect(analysis.height).toBe(15)
      expect(analysis.format).toBe('png')
      expect(analysis.aspectRatio).toBe(2)
    })

    it('should generate a square thumbnail', async () => {
      const png = await pngFixture(30, 15)
      const thumb = await ImageUtils.generateThumbnail(png, 16)
      const dims = await ImageUtils.getImageDimensions(thumb)

      expect(dims).toEqual({ width: 16, height: 16 })
    })
  })
})

describe('AudioUtils', () => {
  describe('Transcription', () => {
    it('should transcribe audio to text (segment join)', () => {
      const result = AudioUtils.generateTranscript([
        { text: 'Hello,', start: 0, end: 0.5 },
        { text: 'this is a test', start: 0.5, end: 2.0 },
      ])

      expect(result).toBe('Hello, this is a test')
    })

    it('should handle different languages (pass-through text)', () => {
      expect(AudioUtils.generateTranscript('Bonjour')).toBe('Bonjour')
      expect(AudioUtils.generateTranscript('')).toBe('')
    })
  })

  describe('Audio Enhancement', () => {
    it('should report no-op enhancement level (trim placeholder)', async () => {
      // trimAudio is an intentional placeholder until ffmpeg lands; it must
      // return a valid WAV buffer unchanged rather than throwing.
      const wav = wavFixture(8000, 0.5)
      const trimmed = await AudioUtils.trimAudio(wav, 0, 0.5)

      expect(trimmed.equals(wav)).toBe(true)
    })

    it('should handle enhancement options shape (convertAudio placeholder)', async () => {
      const wav = wavFixture()
      const converted = await AudioUtils.convertAudio(wav, 'mp3')

      expect(converted.equals(wav)).toBe(true)
    })
  })

  describe('Format Conversion', () => {
    it('should detect audio formats by magic bytes', () => {
      const mp3 = Buffer.concat([Buffer.from([0xff, 0xfb]), Buffer.alloc(64)])
      expect(AudioUtils.detectAudioType(mp3)).toBe('audio/mpeg')

      const ogg = Buffer.concat([Buffer.from('OggS', 'ascii'), Buffer.alloc(64)])
      expect(AudioUtils.detectAudioType(ogg)).toBe('audio/ogg')

      const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(64)])
      expect(AudioUtils.detectAudioType(webm)).toBe('audio/webm')

      expect(AudioUtils.detectAudioType(Buffer.from([0, 1, 2]))).toBeNull()
    })

    it('should validate audio buffers', async () => {
      const ok = await AudioUtils.validateAudio(wavFixture())
      expect(ok.valid).toBe(true)
      expect(ok.detectedType).toBe('audio/wav')

      const bad = await AudioUtils.validateAudio(Buffer.from('nope-nope-nope'))
      expect(bad.valid).toBe(false)
    })

    it('should report real WAV metadata (channels/sampleRate/duration)', async () => {
      const meta = await AudioUtils.getAudioMetadata(wavFixture(8000, 0.5))

      expect(meta.format).toBe('audio/wav')
      expect(meta.channels).toBe(1)
      expect(meta.sampleRate).toBe(8000)
      expect(meta.duration).toBeCloseTo(0.5, 2)
    })

    it('should format durations', () => {
      expect(AudioUtils.formatDuration(0)).toBe('0:00')
      expect(AudioUtils.formatDuration(65)).toBe('1:05')
      expect(AudioUtils.formatDuration(3661)).toBe('1:01:01')
    })

    it('should calculate audio sizes', () => {
      expect(AudioUtils.calculateAudioSize(0)).toBe(0)
      expect(AudioUtils.calculateAudioSize(10, 128000)).toBe(160000)
    })
  })

  describe('Audio Analysis', () => {
    it('should analyze audio features', async () => {
      const analysis = await AudioUtils.analyzeAudio(wavFixture(8000, 1))

      expect(analysis.duration).toBeCloseTo(1, 2)
      expect(analysis.sampleRate).toBe(8000)
      expect(analysis.channels).toBe(1)
    })

    it('should detect speech segments', async () => {
      const analysis = await AudioUtils.analyzeAudio(wavFixture(8000, 2, 12000))

      expect(analysis.hasSpeech).toBe(true)
      expect(analysis.speechSegments.length).toBeGreaterThan(0)
      expect(analysis.speechSegments[0].start).toBe(0)
    })

    it('should give zero levels for silence', async () => {
      const analysis = await AudioUtils.analyzeAudio(wavFixture(8000, 1, 0))

      expect(analysis.peak).toBe(0)
      expect(analysis.rms).toBe(0)
      expect(analysis.hasSpeech).toBe(false)
    })
  })
})

describe('Multimodal Edge Cases', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    delete process.env.VOLCENGINE_API_KEY
    delete process.env.BAILIAN_API_KEY
    delete process.env.MULTIMODAL_PREFERRED_PROVIDER
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('should handle network errors (provider rejection resolves as failure)', async () => {
    const service = new MultimodalService({ provider: 'volcengine', apiKey: 'k' })
    providerOf(service, 'volcengine').recognizeImage = vi
      .fn()
      .mockRejectedValue(new Error('Network error'))

    const result = await service.processImage(Buffer.from('fake'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('Network error')
  })

  it('should handle slow provider responses (timeout)', async () => {
    vi.useFakeTimers()
    const service = new MultimodalService({ provider: 'volcengine', apiKey: 'k', timeout: 100 })
    providerOf(service, 'volcengine').recognizeImage = vi.fn().mockImplementation(
      () =>
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Timeout')), 1500)
        )
    )

    const pending = service.processImage(Buffer.from('fake'))
    await vi.advanceTimersByTimeAsync(1500)
    const result = await pending

    expect(result.success).toBe(false)
    expect(result.error).toContain('Timeout')
  })

  it('should handle concurrent requests', async () => {
    const service = new MultimodalService({ provider: 'volcengine', apiKey: 'k' })
    const buffer = Buffer.from('fake')

    const results = await Promise.all([
      service.processImage(buffer),
      service.processImage(buffer),
      service.processImage(buffer),
    ])

    expect(results.length).toBe(3)
    results.forEach(result => {
      expect(result.success).toBe(true)
    })
  })

  it('should handle rate limiting config (stored, not enforced locally)', async () => {
    const service = new MultimodalService({
      provider: 'volcengine',
      apiKey: 'k',
      maxRequestsPerSecond: 1,
    })
    const buffer = Buffer.from('fake')

    const results = await Promise.all([
      service.processImage(buffer),
      service.processImage(buffer),
    ])

    expect(service.config.maxRequestsPerSecond).toBe(1)
    expect(results[0].success).toBe(true)
    expect(results[1].success).toBe(true)
  })
})
