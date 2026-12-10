/**
 * T547 覆盖补齐 —— image-utils / audio-utils / bailian-provider /
 * volcengine-provider / types 五个模块的边界与异常路径。
 *
 * 全部测试真实引用生产实现；唯一 mock 的外部边界是 global fetch
 * （provider 网络调用）与 sharp 的本地 fixture 生成。
 * 正常 / 边界 / 异常三类齐备，目标 ≥25 条。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ImageUtils,
  validateImage,
  compressImage,
  resizeImage,
  getImageDimensions,
  imageToBuffer,
  generateThumbnail,
  getImageMetadata,
  analyzeImage,
  convertFormat,
  SUPPORTED_IMAGE_FORMATS,
} from '../image-utils'
import {
  AudioUtils,
  validateAudio,
  detectAudioType,
  getAudioMetadata,
  audioToBuffer,
  formatDuration,
  calculateAudioSize,
  analyzeAudio,
  generateTranscript,
} from '../audio-utils'
import { VolcengineProvider } from '../volcengine-provider'
import { BailianProvider } from '../bailian-provider'
import { MultimodalService, getMultimodalService } from '../multimodal-service'
import type { MultimodalServiceConfig, MultimodalProvider } from '../types'

// --- fixtures --------------------------------------------------------------
async function pngFixture(width = 8, height = 8): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  return sharp({
    create: { width, height, channels: 3, background: { r: 10, g: 20, b: 30 } },
  })
    .png()
    .toBuffer()
}

function wavFixture(
  sampleRate = 8000,
  seconds = 0.25,
  amplitude = 3000,
  channels = 1
): Buffer {
  const sampleCount = Math.floor(sampleRate * seconds)
  const bytesPerFrame = channels * 2
  const dataSize = sampleCount * bytesPerFrame
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * bytesPerFrame, 28)
  buf.writeUInt16LE(bytesPerFrame, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < sampleCount; i++) {
    const v = Math.round(amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate))
    for (let c = 0; c < channels; c++) {
      buf.writeInt16LE(v, 44 + i * bytesPerFrame + c * 2)
    }
  }
  return buf
}

// --- image-utils -----------------------------------------------------------
describe('image-utils 补齐', () => {
  it('validateImage: 超限大小返回 valid:false 且错误含 MB 上限', async () => {
    const png = await pngFixture()
    const result = await validateImage(png, 10) // 10 bytes 上限必然超限

    expect(result.valid).toBe(false)
    expect(result.error).toContain('MB limit')
  })

  it('validateImage: 不在允许列表的类型返回失败并列出允许类型', async () => {
    const png = await pngFixture()
    const result = await validateImage(png, 10 * 1024 * 1024, ['image/jpeg'])

    expect(result.valid).toBe(false)
    expect(result.error).toContain('Unsupported image type: image/png')
    expect(result.error).toContain('Allowed: image/jpeg')
  })

  it('compressImage: png/webp 目标格式均可输出且可被 sharp 解析', async () => {
    const png = await pngFixture(16, 16)

    const asPng = await compressImage(png, 0.5, 'png')
    const asWebp = await compressImage(png, 0.5, 'webp')

    expect((await getImageMetadata(asPng)).format).toBe('png')
    expect((await getImageMetadata(asWebp)).format).toBe('webp')
  })

  it('resizeImage: 负维度抛错', async () => {
    const png = await pngFixture()

    await expect(resizeImage(png, -5, 10)).rejects.toThrow(/positive/)
    await expect(resizeImage(png, 10, -1)).rejects.toThrow(/positive/)
  })

  it('resizeImage: withoutEnlargement——不放大原图', async () => {
    const png = await pngFixture(8, 8)
    const resized = await resizeImage(png, 100, 100)
    const dims = await getImageDimensions(resized)

    expect(dims.width).toBeLessThanOrEqual(8)
    expect(dims.height).toBeLessThanOrEqual(8)
  })

  it('imageToBuffer: data URL 前缀被剥离', async () => {
    const png = await pngFixture()
    const b64 = png.toString('base64')

    const fromDataUrl = await imageToBuffer(`data:image/png;base64,${b64}`)
    const fromRaw = await imageToBuffer(b64)

    expect(fromDataUrl.equals(png)).toBe(true)
    expect(fromRaw.equals(png)).toBe(true)
  })

  it('imageToBuffer: Blob 输入', async () => {
    const png = await pngFixture()
    const blob = new Blob([new Uint8Array(png)], { type: 'image/png' })

    const out = await imageToBuffer(blob)

    expect(out.equals(png)).toBe(true)
  })

  it('generateThumbnail: 默认 150px 正方形', async () => {
    const png = await pngFixture(300, 100)
    const thumb = await generateThumbnail(png)
    const dims = await getImageDimensions(thumb)

    expect(dims).toEqual({ width: 150, height: 150 })
  })

  it('getImageMetadata: 非法输入抛错', async () => {
    await expect(getImageMetadata(Buffer.from('definitely-not-an-image'))).rejects.toThrow()
  })

  it('analyzeImage: 方形图 orientation=square 且 aspectRatio=1', async () => {
    const png = await pngFixture(10, 10)
    const analysis = await analyzeImage(png)

    expect(analysis.orientation).toBe('square')
    expect(analysis.aspectRatio).toBe(1)
    expect(analysis.tags).toContain('square')
  })

  it('analyzeImage: 非法 buffer 抛错（不吞）', async () => {
    await expect(analyzeImage(Buffer.from([1, 2, 3]))).rejects.toThrow()
  })

  it('convertFormat: SUPPORTED_IMAGE_FORMATS 含 jpeg/png/webp/gif/avif/tiff 且不含 bmp', async () => {
    expect(SUPPORTED_IMAGE_FORMATS).toEqual(
      expect.arrayContaining(['jpeg', 'png', 'webp', 'gif', 'avif', 'tiff'])
    )
    expect(SUPPORTED_IMAGE_FORMATS).not.toContain('bmp')
  })

  it('convertFormat: png→jpeg 输出可解析', async () => {
    const png = await pngFixture()
    const jpg = await convertFormat(png, 'jpeg')

    expect((await getImageMetadata(jpg)).format).toBe('jpeg')
  })

  it('ImageUtils 命名空间与具名导出一致', () => {
    expect(ImageUtils.validateImage).toBe(validateImage)
    expect(ImageUtils.compressImage).toBe(compressImage)
    expect(ImageUtils.analyzeImage).toBe(analyzeImage)
    expect(ImageUtils.convertFormat).toBe(convertFormat)
  })
})

// --- audio-utils -----------------------------------------------------------
describe('audio-utils 补齐', () => {
  it('detectAudioType: fff3/fff2 MP3 同步头', () => {
    expect(
      detectAudioType(Buffer.concat([Buffer.from([0xff, 0xf3]), Buffer.alloc(64)]))
    ).toBe('audio/mpeg')
    expect(
      detectAudioType(Buffer.concat([Buffer.from([0xff, 0xf2]), Buffer.alloc(64)]))
    ).toBe('audio/mpeg')
  })

  it('detectAudioType: 短于 4 字节返回 null', () => {
    expect(detectAudioType(Buffer.alloc(3))).toBeNull()
    expect(detectAudioType(Buffer.alloc(0))).toBeNull()
  })

  it('detectAudioType: RIFF 但非 WAVE 返回 null', () => {
    const buf = Buffer.alloc(64)
    buf.write('RIFF', 0, 'ascii')
    buf.write('XXXX', 8, 'ascii')

    expect(detectAudioType(buf)).toBeNull()
  })

  it('validateAudio: flac 不在默认允许列表时失败并列出允许类型', async () => {
    const flac = Buffer.concat([Buffer.from('fLaC', 'ascii'), Buffer.alloc(128)])
    const result = await validateAudio(flac)

    expect(result.valid).toBe(false)
    expect(result.error).toContain('Unsupported audio type: audio/flac')
  })

  it('validateAudio: 超限大小', async () => {
    const result = await validateAudio(wavFixture(), 10)

    expect(result.valid).toBe(false)
    expect(result.error).toContain('MB limit')
  })

  it('getAudioMetadata: 立体声 wav 正确报告 channels=2 与 bitrate', async () => {
    const meta = await getAudioMetadata(wavFixture(44100, 0.5, 1000, 2))

    expect(meta.channels).toBe(2)
    expect(meta.sampleRate).toBe(44100)
    expect(meta.bitrate).toBe(44100 * 2 * 16)
    expect(meta.duration).toBeCloseTo(0.5, 2)
  })

  it('getAudioMetadata: 非 wav 容器回落默认估算（44100/2 声道）', async () => {
    const mp3 = Buffer.concat([Buffer.from([0xff, 0xfb]), Buffer.alloc(16000)])
    const meta = await getAudioMetadata(mp3)

    expect(meta.format).toBe('audio/mpeg')
    expect(meta.sampleRate).toBe(44100)
    expect(meta.channels).toBe(2)
    expect(meta.duration).toBeGreaterThan(0)
  })

  it('audioToBuffer: data URL 与裸 base64', async () => {
    const wav = wavFixture()
    const b64 = wav.toString('base64')

    expect((await audioToBuffer(`data:audio/wav;base64,${b64}`)).equals(wav)).toBe(true)
    expect((await audioToBuffer(b64)).equals(wav)).toBe(true)
  })

  it('formatDuration: 整小时与大值', () => {
    expect(formatDuration(3600)).toBe('1:00:00')
    expect(formatDuration(7325)).toBe('2:02:05')
    expect(formatDuration(59)).toBe('0:59')
  })

  it('calculateAudioSize: 默认 128kbps', () => {
    expect(calculateAudioSize(1)).toBe(16000)
    expect(calculateAudioSize(60, 64000)).toBe(480000)
  })

  it('analyzeAudio: 非 wav 输入返回零值而非抛错', async () => {
    const analysis = await analyzeAudio(Buffer.from('hello world not audio'))

    expect(analysis.duration).toBe(0)
    expect(analysis.peak).toBe(0)
    expect(analysis.hasSpeech).toBe(false)
  })

  it('analyzeAudio: 立体声混音后 peak 仍为正且 duration 正确', async () => {
    const analysis = await analyzeAudio(wavFixture(8000, 1, 9000, 2))

    expect(analysis.channels).toBe(2)
    expect(analysis.duration).toBeCloseTo(1, 2)
    expect(analysis.peak).toBeGreaterThan(0)
    expect(analysis.rms).toBeGreaterThan(0)
  })

  it('generateTranscript: null/undefined/空数组均返回空串', () => {
    expect(generateTranscript(null)).toBe('')
    expect(generateTranscript(undefined)).toBe('')
    expect(generateTranscript([])).toBe('')
  })

  it('generateTranscript: trim 并过滤空 segment', () => {
    const out = generateTranscript([
      { text: '  hello  ', start: 0, end: 1 },
      { text: '', start: 1, end: 2 },
      { text: 'world', start: 2, end: 3 },
    ])

    expect(out).toBe('hello world')
  })
})

// --- providers (fetch 边界) ------------------------------------------------
const fetchMock = vi.fn()
vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as never)

function okJson(body: unknown): Response {
  return { ok: true, status: 200, statusText: 'OK', json: async () => body } as unknown as Response
}
function errResponse(statusText: string): Response {
  return {
    ok: false,
    status: 503,
    statusText,
    json: async () => ({}),
  } as unknown as Response
}

describe('volcengine-provider 补齐', () => {
  beforeEach(() => fetchMock.mockReset())

  it('recognizeImage: confidence=0 时回落默认 0.9（|| 语义）', async () => {
    fetchMock.mockResolvedValueOnce(okJson({ confidence: 0 }))
    const provider = new VolcengineProvider({ apiKey: 'k' })

    const result = await provider.recognizeImage(Buffer.from('x'))

    expect(result.data?.confidence).toBe(0.9)
  })

  it('transcribeAudio: 发送 language/timestamps/speaker_diarization 表单字段', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({ text: 't', language: 'en', duration: 2, confidence: 0.5 })
    )
    const provider = new VolcengineProvider({ apiKey: 'k' })

    await provider.transcribeAudio(Buffer.from('a'), {
      language: 'en',
      timestamps: true,
      speakerDiarization: true,
    })

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const body = init.body as FormData
    expect(body.get('language')).toBe('en')
    expect(body.get('timestamps')).toBe('true')
    expect(body.get('speaker_diarization')).toBe('true')
  })

  it('transcribeAudio: 未传选项时默认 zh-CN/false/false', async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({ text: 't', language: 'zh-CN', duration: 1 })
    )
    const provider = new VolcengineProvider({ apiKey: 'k' })

    await provider.transcribeAudio(Buffer.from('a'))

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const body = init.body as FormData
    expect(body.get('language')).toBe('zh-CN')
    expect(body.get('timestamps')).toBe('false')
    expect(body.get('speaker_diarization')).toBe('false')
  })

  it('recognizeImage: json 解析失败 → success:false', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => {
        throw new Error('Unexpected token')
      },
    } as unknown as Response)
    const provider = new VolcengineProvider({ apiKey: 'k' })

    const result = await provider.recognizeImage(Buffer.from('x'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('Unexpected token')
  })
})

describe('bailian-provider 补齐', () => {
  beforeEach(() => fetchMock.mockReset())

  it('默认 endpoint 为 dashscope', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new BailianProvider({ apiKey: 'k' })

    await provider.recognizeImage(Buffer.from('x'))

    const [url] = fetchMock.mock.calls[0] as [string]
    expect(String(url)).toContain('dashscope.aliyuncs.com/api/v1')
  })

  it('recognizeImage: 发送 Bearer 头', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new BailianProvider({ apiKey: 'bk-123' })

    await provider.recognizeImage(Buffer.from('x'))

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer bk-123')
  })

  it('transcribeAudio: segments 缺失时 data.segments 为 undefined', async () => {
    fetchMock.mockResolvedValueOnce(okJson({ output: { text: 'hi' } }))
    const provider = new BailianProvider({ apiKey: 'k' })

    const result = await provider.transcribeAudio(Buffer.from('a'))

    expect(result.success).toBe(true)
    expect(result.data?.text).toBe('hi')
    expect(result.data?.segments).toBeUndefined()
  })

  it('healthCheck: GET 方法', async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    const provider = new BailianProvider({ apiKey: 'k' })

    await provider.healthCheck()

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.method).toBe('GET')
  })
})

// --- types / service 契约补齐 ----------------------------------------------
describe('types 与 service 契约补齐 (T547)', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    delete process.env.VOLCENGINE_API_KEY
    delete process.env.BAILIAN_API_KEY
    delete process.env.MULTIMODAL_PREFERRED_PROVIDER
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.clearAllMocks()
  })

  it('MultimodalServiceConfig: timeout/maxRetries/maxRequestsPerSecond 可携带', () => {
    const config: MultimodalServiceConfig = {
      apiKey: 'k',
      provider: 'volcengine',
      timeout: 5000,
      maxRetries: 3,
      maxRequestsPerSecond: 10,
    }
    const service = new MultimodalService(config)

    expect(service.config).toMatchObject({
      timeout: 5000,
      maxRetries: 3,
      maxRequestsPerSecond: 10,
    })
  })

  it('显式 apiKey 同时供两个 env-backed provider（无 provider 命名时）', async () => {
    // 设计意图：未命名 provider 时，config.apiKey 作为回落键同时注册两家。
    const service = new MultimodalService({ apiKey: 'shared-key' })
    const names = service.getProviders().map((p: MultimodalProvider) => p.name).sort()

    expect(names).toEqual(['bailian', 'volcengine'])
  })

  it('processImage 超尺寸在 provider 选择之前拦截（无 provider 也报尺寸错误）', async () => {
    const service = new MultimodalService() // 无任何 provider
    const result = await service.processImage(Buffer.alloc(11 * 1024 * 1024), {})

    expect(result.success).toBe(false)
    expect(result.error).toContain('exceeds maximum allowed size')
  })

  it('processAudio 超尺寸在 provider 选择之前拦截', async () => {
    const service = new MultimodalService()
    const result = await service.processAudio(Buffer.alloc(51 * 1024 * 1024), {})

    expect(result.success).toBe(false)
    expect(result.error).toContain('exceeds maximum allowed size')
  })

  it('healthCheck: provider 抛错时该项为 false', async () => {
    process.env.VOLCENGINE_API_KEY = 'v'
    const service = new MultimodalService()
    // 替换 provider 为抛错实现，模拟健康检查网络异常
    const providers = (
      service as unknown as { providers: Map<string, { healthCheck: () => Promise<boolean> }> }
    ).providers
    providers.set('volcengine', {
      recognizeImage: async () => ({ success: false }),
      transcribeAudio: async () => ({ success: false }),
      healthCheck: async () => {
        throw new Error('down')
      },
    })

    const health = await service.healthCheck()

    expect(health).toEqual({ volcengine: false })
  })

  it('getMultimodalService 返回单例', () => {
    const a = getMultimodalService()
    const b = getMultimodalService()

    expect(a).toBe(b)
    expect(a).toBeInstanceOf(MultimodalService)
  })

  it('setDefaultProvider 后 processImage 路由到新默认（无显式 provider 参数）', async () => {
    process.env.VOLCENGINE_API_KEY = 'v'
    process.env.BAILIAN_API_KEY = 'b'
    const service = new MultimodalService()
    service.setDefaultProvider('bailian')

    // fetch 被 stub 为失败响应 → 走 bailian 路由应报 Bailian API error，
    // 而非 volcengine（证明默认路由已切换）。
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(errResponse('Internal Server Error'))
    const result = await service.processImage(Buffer.from('x'))

    expect(result.success).toBe(false)
    expect(result.error).toContain('Bailian API error')
  })
})
