/**
 * 边界回归测试 —— multimodal 域
 *
 * 覆盖：provider 边界、尺寸上限、类型判定、格式化、空/非法输入、
 * 跨语言检测、服务单例与配置隔离。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MultimodalService } from '../multimodal-service'
import { ImageUtils } from '../image-utils'
import { AudioUtils } from '../audio-utils'

async function pngFixture(width = 8, height = 8): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  return sharp({
    create: { width, height, channels: 3, background: { r: 0, g: 128, b: 255 } },
  })
    .png()
    .toBuffer()
}

function wavFixture(sampleRate = 8000, seconds = 0.25): Buffer {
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
    buf.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 220 * i) / sampleRate)), 44 + i * 2)
  }
  return buf
}

describe('multimodal 边界回归', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    delete process.env.VOLCENGINE_API_KEY
    delete process.env.BAILIAN_API_KEY
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.restoreAllMocks()
  })

  describe('MultimodalService 配置边界', () => {
    it('显式 provider 缺少 apiKey 时回落到环境变量', () => {
      process.env.VOLCENGINE_API_KEY = 'env-key'
      const service = new MultimodalService({ provider: 'volcengine' })

      expect(service.getProviders().map(p => p.name)).toEqual(['volcengine'])
    })

    it('显式 provider 与环境变量同时存在时以显式配置为准', () => {
      process.env.VOLCENGINE_API_KEY = 'env-key'
      const service = new MultimodalService({ provider: 'volcengine', apiKey: 'explicit' })

      expect(service.config.apiKey).toBe('explicit')
      expect(service.getProviders()).toHaveLength(1)
    })

    it('指定 bailian 时不会注册 volcengine', () => {
      process.env.VOLCENGINE_API_KEY = 'env-key'
      const service = new MultimodalService({ provider: 'bailian', apiKey: 'b-key' })

      expect(service.getProviders().map(p => p.name)).toEqual(['bailian'])
    })

    it('未指定 provider 时注册两个环境变量可用的 provider', () => {
      process.env.VOLCENGINE_API_KEY = 'v'
      process.env.BAILIAN_API_KEY = 'b'
      const service = new MultimodalService()

      expect(service.getProviders().map(p => p.name).sort()).toEqual(['bailian', 'volcengine'])
    })

    it('构造函数不修改调用方传入的配置对象', () => {
      const config = { apiKey: 'k' }
      new MultimodalService(config)

      expect(config).toEqual({ apiKey: 'k' })
    })

    it('无 provider 时 processImage 返回失败而不是抛错', async () => {
      const service = new MultimodalService()
      const result = await service.processImage(Buffer.from('x'))

      expect(result.success).toBe(false)
      expect(result.error).toContain('not available')
    })

    it('无 provider 时 processAudio 返回失败而不是抛错', async () => {
      const service = new MultimodalService()
      const result = await service.processAudio(Buffer.from('x'))

      expect(result.success).toBe(false)
    })

    it('未知 provider 名称会抛出明确错误', () => {
      const service = new MultimodalService({ provider: 'volcengine', apiKey: 'k' })

      expect(() => service.setDefaultProvider('minimax')).toThrow(/not available/)
    })
  })

  describe('ImageUtils 边界', () => {
    it('validateImage 接受未压缩上限内的图片', async () => {
      const png = await pngFixture()
      const result = await ImageUtils.validateImage(png)

      expect(result.valid).toBe(true)
    })

    it('validateImage 对非图片字节返回失败', async () => {
      const result = await ImageUtils.validateImage(Buffer.from([0, 1, 2, 3, 4]))

      expect(result.valid).toBe(false)
    })

    it('getImageMetadata 对非法输入抛错', async () => {
      await expect(ImageUtils.getImageMetadata(Buffer.from('nope'))).rejects.toThrow()
    })

    it('resizeImage 保持宽高比', async () => {
      const png = await pngFixture(40, 20)
      const resized = await ImageUtils.resizeImage(png, 20, 20)
      const dims = await ImageUtils.getImageDimensions(resized)

      expect(dims.width).toBe(20)
      expect(dims.height).toBe(10)
    })

    it('resizeImage 在宽高为 0 时抛错', async () => {
      const png = await pngFixture()

      await expect(ImageUtils.resizeImage(png, 0, 10)).rejects.toThrow()
    })

    it('convertFormat 拒绝不支持的扩展名', async () => {
      const png = await pngFixture()

      await expect(ImageUtils.convertFormat(png, 'bmp' as never)).rejects.toThrow(
        /Unsupported image format/
      )
    })

    it('analyzeImage 对竖图标记 portrait', async () => {
      const { default: sharp } = await import('sharp')
      const png = await sharp({
        create: { width: 10, height: 40, channels: 3, background: { r: 1, g: 2, b: 3 } },
      })
        .png()
        .toBuffer()
      const analysis = await ImageUtils.analyzeImage(png)

      expect(analysis.aspectRatio).toBeLessThan(1)
      expect(analysis.tags).toContain('portrait')
    })

    it('generateThumbnail 输出正方形', async () => {
      const png = await pngFixture(30, 15)
      const thumb = await ImageUtils.generateThumbnail(png, 16)
      const dims = await ImageUtils.getImageDimensions(thumb)

      expect(dims.width).toBe(16)
      expect(dims.height).toBe(16)
    })
  })

  describe('AudioUtils 边界', () => {
    it('detectAudioType 识别 flac 头', () => {
      const flac = Buffer.concat([Buffer.from('fLaC', 'ascii'), Buffer.alloc(64)])

      expect(AudioUtils.detectAudioType(flac)).toBe('audio/flac')
    })

    it('detectAudioType 对 m4a 容器返回 audio/mp4', () => {
      const m4a = Buffer.concat([
        Buffer.from([0, 0, 0, 0x20]),
        Buffer.from('ftyp', 'ascii'),
        Buffer.from('M4A ', 'ascii'),
        Buffer.alloc(64),
      ])

      expect(AudioUtils.detectAudioType(m4a)).toBe('audio/mp4')
    })

    it('validateAudio 接受 8kHz 单声道 wav', async () => {
      const result = await AudioUtils.validateAudio(wavFixture())

      expect(result.valid).toBe(true)
    })

    it('getAudioMetadata 报告声道数', async () => {
      const meta = await AudioUtils.getAudioMetadata(wavFixture())

      expect(meta.channels).toBe(1)
      expect(meta.duration).toBeGreaterThan(0)
    })

    it('analyzeAudio 对静音信号给出较低的峰值', async () => {
      const sampleRate = 8000
      const samples = 1000
      const buf = Buffer.alloc(44 + samples * 2)
      buf.write('RIFF', 0, 'ascii')
      buf.writeUInt32LE(36 + samples * 2, 4)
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
      buf.writeUInt32LE(samples * 2, 40)

      const analysis = await AudioUtils.analyzeAudio(buf)

      // CONTRACT NOTE (T542): analyzeAudio performs real WAV PCM analysis.
      // Silent samples have exactly zero peak/RMS by definition; assertLevels
      // are numeric (could be 0 exactly). The real contract is "silence ⇒
      // zero levels", so the assertions stand as-is.
      expect(analysis.peak).toBe(0)
      expect(analysis.rms).toBe(0)
      expect(analysis.hasSpeech).toBe(false)
    })

    it('trimAudio 起点为 0 且终点覆盖全长的场景仍返回有效 wav', async () => {
      const wav = wavFixture(8000, 0.5)
      const trimmed = await AudioUtils.trimAudio(wav, 0, 0.5)

      expect(trimmed.slice(0, 4).toString('ascii')).toBe('RIFF')
      expect(trimmed.length).toBeGreaterThan(44)
    })

    it('formatDuration 对 0 返回 0:00', () => {
      expect(AudioUtils.formatDuration(0)).toBe('0:00')
    })

    it('calculateAudioSize 对 0 时长返回 0', () => {
      expect(AudioUtils.calculateAudioSize(0)).toBe(0)
    })

    it('generateTranscript 在无 segment 且无文本时返回空串', () => {
      expect(AudioUtils.generateTranscript('')).toBe('')
    })
  })
})
