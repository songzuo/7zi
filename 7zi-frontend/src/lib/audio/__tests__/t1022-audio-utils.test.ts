/**
 * T1022 — AudioUtils 直接测试（零直测补齐）
 *
 * 被测实现：src/lib/audio/audio-utils.ts
 *
 * 说明：
 * - 浏览器 API（AudioContext / Audio / URL.createObjectURL）在本文件内自建轻量 fake，
 *   不依赖也不修改 src/test/setup.ts 与 src/vitest.d.ts。
 * - 契约以真实实现为准；实现中的怪癖（默认参数、量纲、除零、钳制顺序等）如实断言，
 *   不为了「好看」而修改断言迎合实现。
 * - 全部断言不使用 `any` / `@ts-ignore` / `@ts-expect-error`，不使用 sleep。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  AudioUtils,
  reduceNoise,
  applyGain,
  generateWaveform,
  extractWaveformData,
  extractSpectrumData,
} from '../audio-utils'

/* -------------------------------------------------------------------------- */
/* 轻量 fake                                                                   */
/* -------------------------------------------------------------------------- */

class FakeAudioBuffer {
  readonly numberOfChannels: number
  readonly length: number
  readonly sampleRate: number
  private readonly channels: Float32Array[]

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels
    this.length = length
    this.sampleRate = sampleRate
    this.channels = []
    for (let i = 0; i < numberOfChannels; i++) {
      this.channels.push(new Float32Array(length))
    }
  }

  get duration(): number {
    return this.length / this.sampleRate
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]
  }

  copyFromChannel(destination: Float32Array, channelNumber: number): void {
    destination.set(this.channels[channelNumber])
  }

  copyToChannel(source: Float32Array, channelNumber: number): void {
    this.channels[channelNumber].set(source)
  }
}

class FakeAnalyser {
  private _fftSize = 2048

  get fftSize(): number {
    return this._fftSize
  }

  set fftSize(value: number) {
    this._fftSize = value
  }

  /** 与真实实现一致：frequencyBinCount = fftSize / 2 */
  get frequencyBinCount(): number {
    return Math.floor(this._fftSize / 2)
  }

  getByteFrequencyData(data: Uint8Array): void {
    // 确定性填充，便于断言
    for (let i = 0; i < data.length; i++) {
      data[i] = i % 256
    }
  }
}

class FakeAudioContext {
  readonly sampleRate: number
  state = 'running'

  constructor(options?: { sampleRate?: number }) {
    this.sampleRate = options?.sampleRate ?? 44100
  }

  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number
  ): FakeAudioBuffer {
    return new FakeAudioBuffer(numberOfChannels, length, sampleRate)
  }

  createAnalyser(): FakeAnalyser {
    return new FakeAnalyser()
  }

  createBufferSource(): {
    buffer: FakeAudioBuffer | null
    connect: (dest: unknown) => void
    start: (when?: number) => void
  } {
    return {
      buffer: null,
      connect: () => {},
      start: () => {},
    }
  }

  close(): Promise<void> {
    this.state = 'closed'
    return Promise.resolve()
  }
}

type AudioLoadMode = 'success' | 'error'

let audioLoadMode: AudioLoadMode = 'success'

class FakeAudioElement {
  duration = 12.5
  onloadedmetadata: (() => void) | null = null
  onerror: (() => void) | null = null
  private _src = ''

  get src(): string {
    return this._src
  }

  set src(value: string) {
    this._src = value
    // 真实浏览器是异步加载，这里用微任务模拟
    queueMicrotask(() => {
      if (audioLoadMode === 'success') {
        this.onloadedmetadata?.()
      } else {
        this.onerror?.()
      }
    })
  }
}

/** 构造一个 AudioBuffer 替身（返回类型即 AudioBuffer 兼容） */
function makeBuffer(
  numberOfChannels: number,
  length: number,
  sampleRate: number,
  fill?: (channel: number, data: Float32Array) => void
): AudioBuffer {
  const buffer = new FakeAudioBuffer(numberOfChannels, length, sampleRate)
  if (fill) {
    for (let c = 0; c < numberOfChannels; c++) {
      fill(c, buffer.getChannelData(c))
    }
  }
  return buffer as unknown as AudioBuffer
}

/** jsdom 24 没有 Blob.prototype.arrayBuffer，这里在测试文件内补一个最小实现 */
function ensureBlobArrayBuffer(): void {
  if (typeof Blob.prototype.arrayBuffer === 'function') return
  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    configurable: true,
    writable: true,
    value: function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = () => reject(reader.error)
        reader.readAsArrayBuffer(this)
      })
    },
  })
}

/* -------------------------------------------------------------------------- */
/* 测试                                                                         */
/* -------------------------------------------------------------------------- */

describe('T1022 AudioUtils', () => {
  beforeEach(() => {
    audioLoadMode = 'success'
    vi.stubGlobal(
      'AudioContext',
      FakeAudioContext as unknown as typeof AudioContext
    )
    vi.stubGlobal('Audio', FakeAudioElement as unknown as typeof Audio)
    // vitest 的 URL.createObjectURL 对 jsdom Blob 会抛内部错误，这里换成纯 fake
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:t1022/fake'),
      revokeObjectURL: vi.fn(),
    })
    ensureBlobArrayBuffer()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  /* ------------------------------ reduceNoise ------------------------------ */
  describe('reduceNoise', () => {
    it('对高于门限的样本做谱减（reduction 上限为 strength）', async () => {
      // 恒定 0.1 的信号，噪声估计（首 100ms）= 0.1
      const input = makeBuffer(1, 1000, 1000, (_c, data) => data.fill(0.1))

      const output = await AudioUtils.reduceNoise(input, { strength: 0.5 })

      const out = output.getChannelData(0)
      expect(out.length).toBe(1000)
      // reduction = min(0.5, 0.1 / 0.1) = 0.5 → 0.1 * (1 - 0.5 * 0.5) = 0.075
      expect(out[0]).toBeCloseTo(0.075, 6)
      expect(out[999]).toBeCloseTo(0.075, 6)
    })

    it('低于门限的样本按 (1 - strength) 衰减', async () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.001))

      const output = await AudioUtils.reduceNoise(input, {
        strength: 0.5,
        gateThreshold: 0.01,
      })

      expect(output.getChannelData(0)[0]).toBeCloseTo(0.0005, 8)
    })

    it('strength = 0 时输出与输入一致（谱减不做任何衰减）', async () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.4))

      const output = await AudioUtils.reduceNoise(input, { strength: 0 })

      expect(output.getChannelData(0)[0]).toBeCloseTo(0.4, 6)
    })

    it('怪癖：噪声估计除以名义样本数而非实际读取数（缓冲过短时噪声被低估）', async () => {
      // 长度 50 < noiseSampleCount(=100)，实现仍除以 100
      const input = makeBuffer(1, 50, 1000, (_c, data) => data.fill(0.1))

      const output = await AudioUtils.reduceNoise(input, { strength: 1 })

      // noiseLevel = 50 * 0.1 / 100 = 0.05 → reduction = min(1, 0.05/0.1) = 0.5
      expect(output.getChannelData(0)[0]).toBeCloseTo(0.075, 6)
    })

    it('自适应估计不会抬高高于门限的噪声电平', async () => {
      const input = makeBuffer(1, 2000, 1000, (_c, data) => data.fill(0.2))

      const adaptive = await AudioUtils.reduceNoise(input, {
        strength: 0.5,
        adaptive: true,
      })
      const fixed = await AudioUtils.reduceNoise(input, {
        strength: 0.5,
        adaptive: false,
      })

      expect(adaptive.getChannelData(0)[0]).toBeCloseTo(
        fixed.getChannelData(0)[0],
        8
      )
    })

    it('保留通道数与长度', async () => {
      const input = makeBuffer(2, 800, 16000, (_c, data) => data.fill(0.1))

      const output = await AudioUtils.reduceNoise(input)

      expect(output.numberOfChannels).toBe(2)
      expect(output.length).toBe(800)
      expect(output.sampleRate).toBe(16000)
    })
  })

  /* ------------------------------- applyGain ------------------------------- */
  describe('applyGain', () => {
    it('非自动增益：输出 = 输入 * gain', async () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.5))

      const output = await AudioUtils.applyGain(input, { gain: 2 })

      expect(output.getChannelData(0)[0]).toBeCloseTo(1, 6)
    })

    it('非自动增益：gain = 0 时输出全零', async () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.5))

      const output = await AudioUtils.applyGain(input, { gain: 0 })

      expect(output.getChannelData(0)[0]).toBe(0)
    })

    it('自动增益：目标电平与 targetGain 相乘（压缩器增益与目标增益叠加）', async () => {
      const input = makeBuffer(1, 1600, 16000, (_c, data) => data.fill(0.1))

      const output = await AudioUtils.applyGain(input, {
        autoGain: true,
        targetLevel: 0.7,
      })

      // RMS = 0.1 → targetGain = 0.7 / 0.1 = 7；压缩器增益保持 1 → 输出 0.1 * 1 * 7
      expect(output.getChannelData(0)[0]).toBeCloseTo(0.7, 5)
    })

    it('自动增益：targetGain 被钳制在 [0.1, 10]', async () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.001))

      const output = await AudioUtils.applyGain(input, {
        autoGain: true,
        targetLevel: 0.7,
      })

      // RMS = 0.001 → 0.7 / 0.001 = 700 → 钳制为 10 → 输出 0.001 * 10
      expect(output.getChannelData(0)[0]).toBeCloseTo(0.01, 6)
    })

    it('自动增益：全零输入时 targetGain 保持原 gain', async () => {
      const input = makeBuffer(1, 100, 1000)

      const output = await AudioUtils.applyGain(input, { autoGain: true, gain: 3 })

      expect(output.getChannelData(0)[0]).toBe(0)
    })

    it('多通道自动增益：RMS 取各通道 RMS 的算术平均（怪癖：非整体 RMS）', async () => {
      const input = makeBuffer(2, 100, 1000, (c, data) =>
        data.fill(c === 0 ? 0.4 : 0)
      )

      const output = await AudioUtils.applyGain(input, {
        autoGain: true,
        targetLevel: 0.4,
      })

      // 通道 RMS: 0.4 / 0 → 平均 0.2 → targetGain = 0.4 / 0.2 = 2
      // 通道 0 输出 = 0.4 * 1 * 2 = 0.8；通道 1 输出 = 0
      expect(output.getChannelData(0)[0]).toBeCloseTo(0.8, 5)
      expect(output.getChannelData(1)[0]).toBe(0)
    })
  })

  /* ----------------------------- generateWaveform -------------------------- */
  describe('generateWaveform', () => {
    it('正弦波：默认 440Hz / 0.5 振幅 / 1 秒 / 44100Hz', () => {
      const buffer = AudioUtils.generateWaveform()
      const data = buffer.getChannelData(0)

      expect(buffer.length).toBe(44100)
      expect(buffer.sampleRate).toBe(44100)
      expect(buffer.numberOfChannels).toBe(1)
      expect(data[0]).toBeCloseTo(0, 8)
      // 1/4 周期处应达到峰值
      const quarter = Math.floor((44100 / 440) / 4)
      expect(Math.abs(data[quarter])).toBeCloseTo(0.5, 3)
    })

    it('方波：输出只有 ±amplitude 两个取值', () => {
      const buffer = AudioUtils.generateWaveform({
        type: 'square',
        frequency: 100,
        duration: 0.1,
        sampleRate: 1000,
        amplitude: 0.25,
      })
      const data = buffer.getChannelData(0)

      expect(buffer.length).toBe(100)
      for (let i = 0; i < data.length; i++) {
        expect(Math.abs(data[i])).toBeCloseTo(0.25, 6)
      }
    })

    it('锯齿波：首样本为 -amplitude', () => {
      const buffer = AudioUtils.generateWaveform({
        type: 'sawtooth',
        frequency: 50,
        duration: 0.1,
        sampleRate: 1000,
        amplitude: 1,
      })
      const data = buffer.getChannelData(0)

      expect(data[0]).toBeCloseTo(-1, 6)
    })

    it('三角波：首样本为 +amplitude（怪癖：三角波相位与锯齿波不同）', () => {
      const buffer = AudioUtils.generateWaveform({
        type: 'triangle',
        frequency: 50,
        duration: 0.1,
        sampleRate: 1000,
        amplitude: 1,
      })
      const data = buffer.getChannelData(0)

      expect(data[0]).toBeCloseTo(1, 6)
    })

    it('duration = 0 时生成空缓冲', () => {
      const buffer = AudioUtils.generateWaveform({ duration: 0 })

      expect(buffer.length).toBe(0)
    })
  })

  /* --------------------------- extractWaveformData -------------------------- */
  describe('extractWaveformData', () => {
    it('按段取峰值并给出时间轴', () => {
      const input = makeBuffer(1, 1000, 1000, (_c, data) => {
        for (let i = 0; i < data.length; i++) {
          data[i] = (i % 10) / 10
        }
      })

      const waveform = AudioUtils.extractWaveformData(input, 100)

      expect(waveform.length).toBe(100)
      expect(waveform[0].amplitude).toBeCloseTo(0.9, 6)
      expect(waveform[0].time).toBeCloseTo(0, 6)
      expect(waveform[10].time).toBeCloseTo(0.1, 6)
      expect(waveform[99].amplitude).toBeCloseTo(0.9, 6)
    })

    it('怪癖：采样点数大于缓冲长度时步长为 0，所有幅度恒为 0', () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.5))

      const waveform = AudioUtils.extractWaveformData(input, 2000)

      expect(waveform.length).toBe(2000)
      expect(waveform.every((p) => p.amplitude === 0)).toBe(true)
    })
  })

  /* ---------------------------- extractSpectrumData ------------------------- */
  describe('extractSpectrumData', () => {
    it('返回 frequencyBinCount 个频点，幅度归一化到 0-1', () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.5))

      const spectrum = AudioUtils.extractSpectrumData(input, 2048)

      expect(spectrum.length).toBe(1024)
      expect(spectrum[0].frequency).toBeCloseTo(0, 6)
      expect(spectrum[0].magnitude).toBeCloseTo(0, 6)
      expect(spectrum[1].magnitude).toBeCloseTo(1 / 255, 6)
      // bin 宽度 = nyquist / bin 数 = 500 / 1024
      expect(spectrum[1].frequency).toBeCloseTo(500 / 1024, 6)
      expect(spectrum[1023].magnitude).toBeCloseTo(255 / 255, 6)
    })
  })

  /* ------------------------------ 统计量计算 -------------------------------- */
  describe('calculateRMS / calculatePeak / calculateDynamicRange', () => {
    it('RMS 为各通道 RMS 的算术平均', () => {
      const input = makeBuffer(2, 100, 1000, (c, data) =>
        data.fill(c === 0 ? 0.4 : 0)
      )

      expect(AudioUtils.calculateRMS(input)).toBeCloseTo(0.2, 6)
    })

    it('峰值取所有通道的最大绝对值', () => {
      const input = makeBuffer(2, 100, 1000, (c, data) =>
        data.fill(c === 0 ? 0.3 : -0.7)
      )

      expect(AudioUtils.calculatePeak(input)).toBeCloseTo(0.7, 6)
    })

    it('动态范围 = 峰值 / RMS', () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.5))

      expect(AudioUtils.calculateDynamicRange(input)).toBeCloseTo(1, 6)
    })

    it('全零音频动态范围为 0', () => {
      const input = makeBuffer(1, 100, 1000)

      expect(AudioUtils.calculateDynamicRange(input)).toBe(0)
    })
  })

  /* ------------------------------ detectSilence ----------------------------- */
  describe('detectSilence', () => {
    it('找出首尾两段静音并返回秒级时间', () => {
      const input = makeBuffer(1, 1000, 1000, (_c, data) => {
        for (let i = 0; i < data.length; i++) {
          data[i] = i >= 200 && i < 500 ? 1 : 0
        }
      })

      const silences = AudioUtils.detectSilence(input, 0.1, 0.01)

      expect(silences.length).toBe(2)
      expect(silences[0].start).toBeCloseTo(0, 6)
      expect(silences[0].end).toBeCloseTo(0.2, 6)
      expect(silences[1].start).toBeCloseTo(0.5, 6)
      expect(silences[1].end).toBeCloseTo(1, 6)
    })

    it('短于 minDuration 的静音段被忽略', () => {
      // 全段有声，仅中间 5 个样本静音；minDuration=0.1s @1000Hz → 需 ≥100 样本
      const input = makeBuffer(1, 1000, 1000, (_c, data) => {
        data.fill(1)
        for (let i = 500; i < 505; i++) {
          data[i] = 0
        }
      })

      expect(AudioUtils.detectSilence(input, 0.1, 0.1).length).toBe(0)
    })

    it('怪癖：minDuration 阈值按样本数比较，且尾部静音在循环结束时单独结算', () => {
      // 全静音 1000 样本 → 尾部静音结算为一段 [0, 1]
      const input = makeBuffer(1, 1000, 1000)

      const silences = AudioUtils.detectSilence(input, 0.1, 0.1)

      expect(silences.length).toBe(1)
      expect(silences[0].start).toBeCloseTo(0, 6)
      expect(silences[0].end).toBeCloseTo(1, 6)
    })
  })

  /* ------------------------------- trimSilence ------------------------------ */
  describe('trimSilence', () => {
    it('裁掉首尾静音并保留 padding', async () => {
      const input = makeBuffer(1, 300, 1000, (_c, data) => {
        for (let i = 0; i < data.length; i++) {
          data[i] = i >= 100 && i < 200 ? 1 : 0
        }
      })

      const output = await AudioUtils.trimSilence(input, 0.1, 0.05)
      const out = output.getChannelData(0)

      // start = 100 - 50 = 50；end = 199 + 50 = 249 → 长度 199
      expect(output.length).toBe(199)
      expect(out[50]).toBeCloseTo(1, 6)
      expect(out[0]).toBeCloseTo(0, 6)
    })

    it('怪癖：全静音音频不会原样返回，而是返回一份等长副本', async () => {
      const input = makeBuffer(1, 300, 1000)

      const output = await AudioUtils.trimSilence(input, 0.1, 0.05)

      expect(output).not.toBe(input)
      expect(output.length).toBe(300)
    })
  })

  /* -------------------------------- applyFade ------------------------------- */
  describe('applyFade', () => {
    it('淡入淡出增益曲线', async () => {
      const input = makeBuffer(1, 1000, 1000, (_c, data) => data.fill(1))

      const output = await AudioUtils.applyFade(input, 0.1, 0.1)
      const out = output.getChannelData(0)

      expect(out[0]).toBeCloseTo(0, 6)
      expect(out[50]).toBeCloseTo(0.5, 6)
      expect(out[500]).toBeCloseTo(1, 6)
      expect(out[950]).toBeCloseTo(0.5, 6)
      expect(out[999]).toBeCloseTo(0.01, 6)
    })

    it('无淡入淡出时输出不变', async () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.3))

      const output = await AudioUtils.applyFade(input)

      expect(output.getChannelData(0)[0]).toBeCloseTo(0.3, 6)
    })
  })

  /* ----------------------------- mixAudioBuffers ---------------------------- */
  describe('mixAudioBuffers', () => {
    it('空数组抛错', async () => {
      await expect(AudioUtils.mixAudioBuffers([])).rejects.toThrow(
        'No audio buffers to mix'
      )
    })

    it('按增益混合并钳制到 [-1, 1]', async () => {
      const a = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.8))
      const b = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.8))

      const output = await AudioUtils.mixAudioBuffers([a, b], [1, 1])

      expect(output.length).toBe(100)
      expect(output.getChannelData(0)[0]).toBeCloseTo(1, 6)
    })

    it('输出长度为所有输入中的最大值', async () => {
      const a = makeBuffer(1, 50, 1000, (_c, data) => data.fill(0.1))
      const b = makeBuffer(1, 120, 1000, (_c, data) => data.fill(0.1))

      const output = await AudioUtils.mixAudioBuffers([a, b])

      expect(output.length).toBe(120)
    })

    it('gains 数组缺省时按 1 处理', async () => {
      const a = makeBuffer(1, 10, 1000, (_c, data) => data.fill(0.2))
      const b = makeBuffer(1, 10, 1000, (_c, data) => data.fill(0.2))

      const output = await AudioUtils.mixAudioBuffers([a, b], [1])

      expect(output.getChannelData(0)[0]).toBeCloseTo(0.4, 6)
    })
  })

  /* ------------------------------ changePitch ------------------------------- */
  describe('changePitch', () => {
    it('升 12 个半音：长度减半并做线性插值', async () => {
      const input = makeBuffer(1, 1000, 1000, (_c, data) => {
        for (let i = 0; i < data.length; i++) {
          data[i] = i / 1000
        }
      })

      const output = await AudioUtils.changePitch(input, 12)
      const out = output.getChannelData(0)

      expect(output.length).toBe(500)
      expect(out[0]).toBeCloseTo(0, 6)
      expect(out[100]).toBeCloseTo(0.2, 5)
    })

    it('降 12 个半音：长度翻倍', async () => {
      const input = makeBuffer(1, 1000, 1000)

      const output = await AudioUtils.changePitch(input, -12)

      expect(output.length).toBe(2000)
    })
  })

  /* ------------------------------ changeSpeed ------------------------------- */
  describe('changeSpeed', () => {
    it('speed = 2 时长度减半并按整点取样（无插值）', async () => {
      const input = makeBuffer(1, 1000, 1000, (_c, data) => {
        for (let i = 0; i < data.length; i++) {
          data[i] = i / 1000
        }
      })

      const output = await AudioUtils.changeSpeed(input, 2)
      const out = output.getChannelData(0)

      expect(output.length).toBe(500)
      expect(out[100]).toBeCloseTo(0.2, 5)
    })

    it('speed = 0.5 时长度翻倍并重复采样', async () => {
      const input = makeBuffer(1, 1000, 1000, (_c, data) => {
        for (let i = 0; i < data.length; i++) {
          data[i] = i / 1000
        }
      })

      const output = await AudioUtils.changeSpeed(input, 0.5)
      const out = output.getChannelData(0)

      expect(output.length).toBe(2000)
      expect(out[100]).toBeCloseTo(0.05, 5)
    })
  })

  /* ------------------------------- getMetadata ------------------------------ */
  describe('getMetadata', () => {
    it('返回时长、文件大小与格式；采样率/通道/位深为 0（Blob 限制）', async () => {
      const blob = new Blob([new Uint8Array(1234)], { type: 'audio/wav' })

      const metadata = await AudioUtils.getMetadata(blob)

      expect(metadata.duration).toBeCloseTo(12.5, 6)
      expect(metadata.format).toBe('wav')
      expect(metadata.fileSize).toBe(1234)
      expect(metadata.sampleRate).toBe(0)
      expect(metadata.channels).toBe(0)
      expect(metadata.bitDepth).toBe(0)
    })

    it('加载失败时 reject', async () => {
      audioLoadMode = 'error'
      const blob = new Blob([new Uint8Array(10)], { type: 'audio/mp3' })

      await expect(AudioUtils.getMetadata(blob)).rejects.toThrow(
        'Failed to load audio metadata'
      )
    })
  })

  /* ---------------------------- audioBufferToWav ---------------------------- */
  describe('audioBufferToWav', () => {
    it('生成 44 字节头 + 采样数据的 WAV Blob', async () => {
      const input = makeBuffer(1, 10, 8000, (_c, data) => data.fill(0.5))

      const blob = AudioUtils.audioBufferToWav(input)
      const buffer = await blob.arrayBuffer()
      const view = new DataView(buffer)

      expect(blob.type).toBe('audio/wav')
      expect(buffer.byteLength).toBe(44 + 10 * 2)
      expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe('RIFF')
      expect(String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))).toBe('WAVE')
      expect(view.getUint32(16, true)).toBe(16)
      expect(view.getUint16(20, true)).toBe(1)
      expect(view.getUint16(22, true)).toBe(1)
      expect(view.getUint32(24, true)).toBe(8000)
      expect(view.getUint16(34, true)).toBe(16)
      expect(view.getUint32(40, true)).toBe(20)
      // 正样本按 0x7fff 缩放
      // setInt16 截断而非四舍五入：0.5 * 0x7fff = 16383.5 → 16383
      expect(view.getInt16(44, true)).toBe(Math.trunc(0.5 * 0x7fff))
    })

    it('负样本按 0x8000 缩放并对超出 [-1,1] 的值做钳制', async () => {
      const input = makeBuffer(1, 3, 8000, (_c, data) => {
        data[0] = -1
        data[1] = 2
        data[2] = -2
      })

      const blob = AudioUtils.audioBufferToWav(input)
      const view = new DataView(await blob.arrayBuffer())

      expect(view.getInt16(44, true)).toBe(-0x8000)
      expect(view.getInt16(46, true)).toBe(0x7fff)
      expect(view.getInt16(48, true)).toBe(-0x8000)
    })
  })

  /* -------------------------- float32 / int16 互转 -------------------------- */
  describe('float32ToInt16 / int16ToFloat32', () => {
    it('正样本按 0x7fff、负样本按 0x8000 缩放', () => {
      const int16 = AudioUtils.float32ToInt16(
        new Float32Array([1, -1, 0])
      )

      expect(int16[0]).toBe(0x7fff)
      expect(int16[1]).toBe(-0x8000)
      expect(int16[2]).toBe(0)
    })

    it('越界输入被钳制', () => {
      const int16 = AudioUtils.float32ToInt16(new Float32Array([5, -5]))

      expect(int16[0]).toBe(0x7fff)
      expect(int16[1]).toBe(-0x8000)
    })

    it('int16 → float32 为近似逆变换', () => {
      const float32 = AudioUtils.int16ToFloat32(
        new Int16Array([0x7fff, -0x8000, 0])
      )

      expect(float32[0]).toBeCloseTo(1, 6)
      expect(float32[1]).toBeCloseTo(-1, 6)
      expect(float32[2]).toBe(0)
    })

    it('往返转换后误差在 1 LSB 量级', () => {
      const original = new Float32Array([0.25, -0.5, 0.75])
      const roundTrip = AudioUtils.int16ToFloat32(
        AudioUtils.float32ToInt16(original)
      )

      expect(roundTrip[0]).toBeCloseTo(0.25, 4)
      expect(roundTrip[1]).toBeCloseTo(-0.5, 4)
      expect(roundTrip[2]).toBeCloseTo(0.75, 4)
    })
  })

  /* ------------------------------ 便捷函数 ---------------------------------- */
  describe('便捷函数', () => {
    it('reduceNoise / applyGain / generateWaveform / extractWaveformData / extractSpectrumData 委托到静态方法', async () => {
      const input = makeBuffer(1, 100, 1000, (_c, data) => data.fill(0.1))

      const denoised = await reduceNoise(input)
      const gained = await applyGain(input, { gain: 2 })
      const wave = generateWaveform({ duration: 0.01, sampleRate: 1000 })
      const points = extractWaveformData(input, 10)
      const spectrum = extractSpectrumData(input, 2048)

      expect(denoised.length).toBe(100)
      expect(gained.getChannelData(0)[0]).toBeCloseTo(0.2, 6)
      expect(wave.length).toBe(10)
      expect(points.length).toBe(10)
      expect(spectrum.length).toBe(1024)
    })
  })
})
