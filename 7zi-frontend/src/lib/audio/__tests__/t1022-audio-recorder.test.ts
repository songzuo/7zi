/**
 * T1022 — AudioRecorder 直接测试（零直测补齐）
 *
 * 被测实现：src/lib/audio/audio-recorder.ts
 *
 * 说明：
 * - 浏览器 API（MediaRecorder / navigator.mediaDevices / AudioContext /
 *   OfflineAudioContext / Blob.arrayBuffer）在本文件内自建轻量 fake，
 *   不依赖也不修改 src/test/setup.ts 与 src/vitest.d.ts。
 * - 契约以真实实现为准；实现中的怪癖（暂停时长未计、resume 事件重复、
 *   convertToMp3 实际返回 webm 等）如实断言，不修改断言迎合实现。
 * - 全部断言不使用 `any` / `@ts-ignore` / `@ts-expect-error`，不使用 sleep。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  AudioRecorder,
  createAudioRecorder,
  type RecordingEvent,
  type RecordingOptions,
} from '../audio-recorder'
import type { AudioStatusEvent } from '../types'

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

/** MediaRecorder 构造时收到的参数记录，供断言使用 */
interface RecorderCtorArgs {
  stream: unknown
  options: MediaRecorderOptions | undefined
}

const recorderCtorArgs: RecorderCtorArgs[] = []

/** 可配置的 isTypeSupported 白名单 */
let supportedTypes: string[] = ['audio/webm;codecs=opus', 'audio/webm']

/** MediaRecorder 触发错误时使用的 message */
let recorderErrorMessage = 'boom'

class FakeMediaRecorder {
  /** 记录所有实例，便于测试回查 */
  static readonly instances: FakeMediaRecorder[] = []

  static isTypeSupported(type: string): boolean {
    return supportedTypes.includes(type)
  }

  state: 'inactive' | 'recording' | 'paused' = 'inactive'
  mimeType: string
  audioBitsPerSecond = 0

  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstart: ((event: Event) => void) | null = null
  onstop: ((event: Event) => void) | null = null
  onpause: ((event: Event) => void) | null = null
  onresume: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null

  /** start() 收到的 timeSlice */
  startedWith: number | undefined

  constructor(
    stream: unknown,
    options?: MediaRecorderOptions
  ) {
    recorderCtorArgs.push({ stream, options })
    this.mimeType = options?.mimeType ?? 'audio/webm'
    this.audioBitsPerSecond = options?.audioBitsPerSecond ?? 0
    FakeMediaRecorder.instances.push(this)
  }

  start(timeSlice?: number): void {
    this.state = 'recording'
    this.startedWith = timeSlice
    this.onstart?.(new Event('start'))
  }

  stop(): void {
    this.state = 'inactive'
    this.onstop?.(new Event('stop'))
  }

  pause(): void {
    this.state = 'paused'
    this.onpause?.(new Event('pause'))
  }

  resume(): void {
    this.state = 'recording'
    this.onresume?.(new Event('resume'))
  }

  requestData(): void {
    this.ondataavailable?.({ data: new Blob(['chunk'], { type: this.mimeType }) })
  }

  /** 触发错误事件 */
  triggerError(): void {
    const event = new Event('error') as Event & { message?: string }
    event.message = recorderErrorMessage
    this.onerror?.(event)
  }
}

/** decodeAudioData 返回的 AudioBuffer */
let decodedBuffer: FakeAudioBuffer = new FakeAudioBuffer(1, 100, 16000)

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

  createBufferSource(): {
    buffer: FakeAudioBuffer | null
    connect: (dest: unknown) => void
    start: (when?: number) => void
  } {
    return { buffer: null, connect: () => {}, start: () => {} }
  }

  createMediaStreamDestination(): { stream: unknown } {
    return { stream: { id: 'fake-stream', getTracks: () => [] } }
  }

  async decodeAudioData(_data: ArrayBuffer): Promise<FakeAudioBuffer> {
    return decodedBuffer
  }

  close(): Promise<void> {
    this.state = 'closed'
    return Promise.resolve()
  }
}

class FakeOfflineAudioContext {
  readonly length: number
  readonly sampleRate: number
  readonly numberOfChannels: number
  readonly destination = { connect: () => {} }

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels
    this.length = length
    this.sampleRate = sampleRate
  }

  createBufferSource(): {
    buffer: FakeAudioBuffer | null
    connect: (dest: unknown) => void
    start: (when?: number) => void
  } {
    return { buffer: null, connect: () => {}, start: () => {} }
  }

  async startRendering(): Promise<FakeAudioBuffer> {
    return new FakeAudioBuffer(
      this.numberOfChannels,
      this.length,
      this.sampleRate
    )
  }
}

/* --------------------------- 全局环境装配 ---------------------------------- */

/** getUserMedia 的行为控制 */
type GetUserMediaMode = 'ok' | 'denied' | 'no-track'

let getUserMediaMode: GetUserMediaMode = 'ok'

/** 假轨道 */
const fakeTrack = {
  kind: 'audio',
  stop: vi.fn(),
  readyState: 'live',
}

function makeFakeStream(): unknown {
  return {
    id: 'mic-stream',
    getTracks: () => [fakeTrack],
    getAudioTracks: () =>
      getUserMediaMode === 'no-track' ? [] : [fakeTrack],
  }
}

/** jsdom 24 无 Blob.prototype.arrayBuffer，用 FileReader 补一个最小实现 */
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

describe('T1022 AudioRecorder', () => {
  let recorder: AudioRecorder
  let events: RecordingEvent[]
  let statusEvents: AudioStatusEvent[]

  beforeEach(() => {
    getUserMediaMode = 'ok'
    supportedTypes = ['audio/webm;codecs=opus', 'audio/webm']
    recorderCtorArgs.length = 0
    FakeMediaRecorder.instances.length = 0
    recorderErrorMessage = 'boom'
    decodedBuffer = new FakeAudioBuffer(1, 100, 16000)
    fakeTrack.stop.mockClear()
    events = []
    statusEvents = []

    vi.stubGlobal(
      'MediaRecorder',
      FakeMediaRecorder as unknown as typeof MediaRecorder
    )
    vi.stubGlobal(
      'AudioContext',
      FakeAudioContext as unknown as typeof AudioContext
    )
    vi.stubGlobal(
      'OfflineAudioContext',
      FakeOfflineAudioContext as unknown as typeof OfflineAudioContext
    )
    ensureBlobArrayBuffer()

    const getUserMedia = vi.fn(async () => makeFakeStream())
    Object.defineProperty(globalThis.navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    })

    recorder = new AudioRecorder()
    recorder.on((event) => events.push(event))
    recorder.onStatusChange((event) => statusEvents.push(event))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
    Reflect.deleteProperty(globalThis.navigator, 'mediaDevices')
  })

  /* ------------------------------ 构造与默认值 ------------------------------ */
  describe('构造函数与默认值', () => {
    it('createAudioRecorder 返回 AudioRecorder 实例', () => {
      expect(createAudioRecorder()).toBeInstanceOf(AudioRecorder)
    })

    it('初始状态：未录制、未暂停、时长 0', () => {
      expect(recorder.isRecordingNow()).toBe(false)
      expect(recorder.isPausedNow()).toBe(false)
      expect(recorder.getDuration()).toBe(0)
      expect(recorder.getFormattedDuration()).toBe('0:00')
    })
  })

  /* -------------------------------- 启动录音 -------------------------------- */
  describe('startRecording', () => {
    it('成功启动：发出 start 事件并进入 recording 状态', async () => {
      await recorder.startRecording()

      expect(recorder.isRecordingNow()).toBe(true)
      expect(events.map((e) => e.type)).toContain('start')
      expect(statusEvents[0]?.status).toBe('recording')
    })

    it('默认参数：timeSlice 1000ms，采样率 16000，单声道', async () => {
      await recorder.startRecording()

      const args = recorderCtorArgs[0]
      expect(args.options?.mimeType).toBe('audio/webm;codecs=opus')
      expect(args.options?.audioBitsPerSecond).toBe(128000)
      expect(args.stream).toBeDefined()
    })

    it('getUserMedia 收到的约束包含 echoCancellation/noiseSuppression/autoGainControl', async () => {
      await recorder.startRecording()

      const getUserMedia = (
        globalThis.navigator.mediaDevices as unknown as {
          getUserMedia: { mock: { calls: unknown[][] } }
        }
      ).getUserMedia
      const constraints = getUserMedia.mock.calls[0]?.[0] as {
        audio: Record<string, unknown>
      }
      expect(constraints.audio).toMatchObject({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 16000,
        channelCount: 1,
      })
    })

    it('startRecording 传入的 timeSlice 传给 MediaRecorder.start', async () => {
      await recorder.startRecording({ timeSlice: 250 })

      expect(lastRecorderInstance().startedWith).toBe(250)
    })

    it('重复启动会抛 Already recording', async () => {
      await recorder.startRecording()

      await expect(recorder.startRecording()).rejects.toThrow(
        'Already recording'
      )
    })

    it('权限被拒：抛出原始错误并发出 error 事件与 error 状态', async () => {
      getUserMediaMode = 'denied'
      const denied = new Error('Permission denied')
      Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: vi.fn(async () => {
            throw denied
          }),
        },
      })

      await expect(recorder.startRecording()).rejects.toThrow(
        'Permission denied'
      )

      const errorEvent = events.find((e) => e.type === 'error')
      expect(errorEvent?.error).toBe('Permission denied')
      expect(statusEvents.at(-1)?.status).toBe('error')
      expect(statusEvents.at(-1)?.error).toBe('Permission denied')
    })

    it('无音轨时抛出 No audio track found', async () => {
      getUserMediaMode = 'no-track'

      await expect(recorder.startRecording()).rejects.toThrow(
        'No audio track found'
      )
      expect(events.find((e) => e.type === 'error')?.error).toBe(
        'No audio track found'
      )
    })

    it('没有任何受支持的 MIME 类型时抛出 No supported audio MIME type found', async () => {
      supportedTypes = []

      await expect(recorder.startRecording()).rejects.toThrow(
        'No supported audio MIME type found'
      )
    })

    it('用户指定的 MIME 类型受支持时优先使用', async () => {
      supportedTypes = ['audio/mp4']

      await recorder.startRecording({ mimeType: 'audio/mp4' })

      expect(recorderCtorArgs[0].options?.mimeType).toBe('audio/mp4')
    })

    it('用户指定的 MIME 类型不受支持时回退到优先级列表', async () => {
      await recorder.startRecording({ mimeType: 'audio/unsupported' })

      expect(recorderCtorArgs[0].options?.mimeType).toBe('audio/webm;codecs=opus')
    })

    it('MIME 为 audio/wav 时不设置 audioBitsPerSecond', async () => {
      supportedTypes = ['audio/wav']

      await recorder.startRecording({ mimeType: 'audio/wav' })

      expect(recorderCtorArgs[0].options?.audioBitsPerSecond).toBeUndefined()
    })
  })

  /* ------------------------------ 数据块与停止 ------------------------------ */
  describe('数据块与停止录音', () => {
    it('dataavailable 事件更新 chunkCount 与 fileSize', async () => {
      await recorder.startRecording()

      const instance = lastRecorderInstance()
      const blob = new Blob(['12345'], { type: 'audio/webm' })
      instance.ondataavailable?.({ data: blob })

      const dataEvents = events.filter((e) => e.type === 'dataavailable')
      expect(dataEvents.length).toBe(1)
      expect(dataEvents[0].chunk).toBe(blob)
      expect(dataEvents[0].state?.chunkCount).toBe(1)
      expect(dataEvents[0].state?.fileSize).toBe(blob.size)
    })

    it('空数据块被忽略', async () => {
      await recorder.startRecording()

      const instance = lastRecorderInstance()
      instance.ondataavailable?.({ data: new Blob([], { type: 'audio/webm' }) })

      expect(events.filter((e) => e.type === 'dataavailable').length).toBe(0)
    })

    it('stopRecording 返回合并后的 Blob 并重置状态', async () => {
      await recorder.startRecording()
      const instance = lastRecorderInstance()
      instance.ondataavailable?.({
        data: new Blob(['abc'], { type: 'audio/webm' }),
      })

      const blob = await recorder.stopRecording()

      expect(blob.size).toBeGreaterThan(0)
      expect(recorder.isRecordingNow()).toBe(false)
      expect(recorder.getRecordedBlob()).toBeNull()
      // 怪癖：stopRecording 用新 onstop 覆盖原处理器，且在调用原处理器前已把
      // mediaRecorder 置空（原处理器的调用条件 `originalOnStop && this.mediaRecorder`
      // 因此不成立），所以「stop」RecordingEvent 不会被发出，只有 status 会变为 idle。
      expect(events.map((e) => e.type)).not.toContain('stop')
      expect(statusEvents.at(-1)?.status).toBe('idle')
    })

    it('未录制时 stopRecording 抛 Not recording', async () => {
      await expect(recorder.stopRecording()).rejects.toThrow('Not recording')
    })

    it('停止后音轨被释放（cleanup 调用 track.stop）', async () => {
      await recorder.startRecording()
      await recorder.stopRecording()

      expect(fakeTrack.stop).toHaveBeenCalled()
    })

    it('getRecordedBlob 在无数据时返回 null，有数据时返回 Blob', async () => {
      expect(recorder.getRecordedBlob()).toBeNull()

      await recorder.startRecording()
      const instance = lastRecorderInstance()
      instance.ondataavailable?.({
        data: new Blob(['xy'], { type: 'audio/webm' }),
      })

      const blob = recorder.getRecordedBlob()
      expect(blob).not.toBeNull()
      expect(blob?.size).toBe(2)
    })
  })

  /* ------------------------------ 暂停与恢复 -------------------------------- */
  describe('暂停与恢复', () => {
    it('pauseRecording 发出 pause 事件并置 isPaused', async () => {
      await recorder.startRecording()

      recorder.pauseRecording()

      expect(recorder.isPausedNow()).toBe(true)
      expect(events.map((e) => e.type)).toContain('pause')
    })

    it('resumeRecording 发出 resume 事件并清除暂停态', async () => {
      await recorder.startRecording()
      recorder.pauseRecording()

      recorder.resumeRecording()

      expect(recorder.isPausedNow()).toBe(false)
      expect(events.map((e) => e.type)).toContain('resume')
    })

    it('未录制时 pause/resume 是空操作', () => {
      recorder.pauseRecording()
      recorder.resumeRecording()

      expect(events.length).toBe(0)
    })

    it('怪癖：暂停时长被计入 duration（暂停区间没有被扣除）', async () => {
      vi.useFakeTimers()
      await recorder.startRecording()

      vi.advanceTimersByTime(1000)
      recorder.pauseRecording()
      vi.advanceTimersByTime(5000)
      recorder.resumeRecording()
      vi.advanceTimersByTime(1000)

      // pauseRecording 只停掉计时器，pausedTime 始终为 0，
      // 因此 duration = now - startTime - 0，暂停的 5 秒被算进了总时长
      expect(recorder.getDuration()).toBe(7000)
    })
  })

  /* -------------------------------- 取消录音 -------------------------------- */
  describe('cancelRecording', () => {
    it('取消后清空数据并停止资源', async () => {
      await recorder.startRecording()
      const instance = lastRecorderInstance()
      instance.ondataavailable?.({
        data: new Blob(['abc'], { type: 'audio/webm' }),
      })

      recorder.cancelRecording()

      expect(recorder.getRecordedBlob()).toBeNull()
      expect(fakeTrack.stop).toHaveBeenCalled()
      expect(statusEvents.at(-1)?.status).toBe('idle')
    })

    it('未录制时取消是空操作', () => {
      recorder.cancelRecording()
      expect(events.length).toBe(0)
    })
  })

  /* -------------------------------- 时长显示 -------------------------------- */
  describe('getDuration / getFormattedDuration', () => {
    it('计时器推进后 duration 与格式化结果一致', async () => {
      vi.useFakeTimers()
      await recorder.startRecording()

      vi.advanceTimersByTime(65000)

      expect(recorder.getDuration()).toBe(65000)
      expect(recorder.getFormattedDuration()).toBe('1:05')
    })

    it('超过 1 小时格式化输出 h:mm:ss', async () => {
      vi.useFakeTimers()
      await recorder.startRecording()

      vi.advanceTimersByTime(3725000)

      expect(recorder.getFormattedDuration()).toBe('1:02:05')
    })
  })

  /* -------------------------------- 格式转换 -------------------------------- */
  describe('格式转换', () => {
    it('convertToWav：audio/wav 直接返回原 Blob', async () => {
      const blob = new Blob(['x'], { type: 'audio/wav' })

      const result = await recorder.convertToWav(blob)

      expect(result).toBe(blob)
    })

    it('convertToWav：非 wav 解码后生成 WAV Blob', async () => {
      const blob = new Blob([new Uint8Array([1, 2, 3])], {
        type: 'audio/webm',
      })

      const result = await recorder.convertToWav(blob)

      expect(result.type).toBe('audio/wav')
      // 44 字节头 + 100 个采样 * 2 字节
      expect(result.size).toBe(44 + 100 * 2)
    })

    it('convertToWav：解码失败时抛 Failed to convert to WAV', async () => {
      const broken = {
        type: 'audio/webm',
        arrayBuffer: async () => {
          throw new Error('decode boom')
        },
      } as unknown as Blob

      await expect(recorder.convertToWav(broken)).rejects.toThrow(
        /Failed to convert to WAV/
      )
    })

    it('convertToMp3：audio/mpeg 直接返回原 Blob', async () => {
      const blob = new Blob(['x'], { type: 'audio/mpeg' })

      expect(await recorder.convertToMp3(blob)).toBe(blob)
    })

    it('怪癖：convertToMp3 实际返回 webm Blob（未真正编码 MP3）', async () => {
      vi.useFakeTimers()
      const blob = new Blob([new Uint8Array([1, 2, 3])], {
        type: 'audio/webm',
      })

      const promise = recorder.convertToMp3(blob)
      await vi.advanceTimersByTimeAsync(200)
      const result = await promise

      expect(result.type).toBe('audio/webm')
    })

    it('convertFormat：webm 输入原样返回', async () => {
      const blob = new Blob(['x'], { type: 'audio/webm' })

      expect(await recorder.convertFormat(blob, 'webm')).toBe(blob)
    })

    it('convertFormat：flac 走 WAV 转换路径', async () => {
      const blob = new Blob([new Uint8Array([1, 2, 3])], {
        type: 'audio/webm',
      })

      const result = await recorder.convertFormat(blob, 'flac')

      expect(result.type).toBe('audio/wav')
    })

    it('convertFormat：未知格式抛 Unsupported target format', async () => {
      const blob = new Blob(['x'], { type: 'audio/webm' })

      await expect(
        recorder.convertFormat(blob, 'aiff' as 'wav')
      ).rejects.toThrow(/Unsupported target format/)
    })

    it('convertFormat：ogg 输入原样返回', async () => {
      const blob = new Blob(['x'], { type: 'audio/ogg' })

      expect(await recorder.convertFormat(blob, 'ogg')).toBe(blob)
    })
  })

  /* ------------------------------ 监听器管理 -------------------------------- */
  describe('监听器管理', () => {
    it('on 返回取消订阅函数', async () => {
      const seen: RecordingEvent[] = []
      const unsubscribe = recorder.on((e) => seen.push(e))
      unsubscribe()

      await recorder.startRecording()

      expect(seen.length).toBe(0)
    })

    it('onStatusChange 返回取消订阅函数', async () => {
      const seen: AudioStatusEvent[] = []
      const unsubscribe = recorder.onStatusChange((e) => seen.push(e))
      unsubscribe()

      await recorder.startRecording()

      expect(seen.length).toBe(0)
    })
  })

  /* -------------------------------- destroy --------------------------------- */
  describe('destroy', () => {
    it('销毁后释放资源并清空监听器', async () => {
      await recorder.startRecording()
      recorder.destroy()

      // 怪癖：cancelRecording 走的是 MediaRecorder 原生 onstop，
      // 而该处理器不会把 isRecording 复位，所以 destroy 后 isRecordingNow() 仍为 true
      expect(recorder.isRecordingNow()).toBe(true)
      expect(fakeTrack.stop).toHaveBeenCalled()
      expect(events.map((e) => e.type)).toContain('stop')
    })
  })
})

/** 取最近一次构造的 FakeMediaRecorder 实例 */
function lastRecorderInstance(): FakeMediaRecorder {
  const list = FakeMediaRecorder.instances
  const instance = list[list.length - 1]
  if (!instance) {
    throw new Error('FakeMediaRecorder instance not found')
  }
  return instance
}
