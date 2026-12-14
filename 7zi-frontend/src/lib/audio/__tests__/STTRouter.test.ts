/**
 * STTRouter Unit Tests
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { STTRouter, createSTTRouter, sttRouter } from '../STTRouter'
import { WhisperClient } from '../WhisperClient'

vi.mock('../WhisperClient', () => {
  class MockWhisperClient {
    transcribe = vi.fn()
    transcribeWithDiarization = vi.fn()
    isAvailable = vi.fn().mockResolvedValue(true)
    destroy = vi.fn()
  }

  return {
    WhisperClient: MockWhisperClient,
    WhisperError: class extends Error {
      constructor(
        message: string,
        public code: string,
        public details?: unknown
      ) {
        super(message)
        this.name = 'WhisperError'
      }
    },
  }
})

// Mock browser speech recognition - class for constructor behavior
class MockSpeechRecognitionImpl {
  lang = 'en-US'
  continuous = false
  interimResults = false
  maxAlternatives = 1
  onresult: any = null
  onerror: any = null
  onend: any = null
  start = vi.fn()
}

// 可替换的构造 mock（默认返回 MockSpeechRecognitionImpl 实例）
const mockSpeechRecognition = vi.fn(() => new MockSpeechRecognitionImpl())

// Assign directly to global without vi.fn wrapper for constructor compatibility
Object.defineProperty(global.window, 'webkitSpeechRecognition', {
  value: function (this: unknown) {
    return mockSpeechRecognition()
  },
  configurable: true,
})

/**
 * 为什么需要这套「浏览器媒体栈」桩：
 *
 * jsdom 没有真实的媒体实现，STTRouter.transcribeWithBrowser 依赖两件事才能跑通：
 *  1) `new Audio(URL.createObjectURL(audioBlob))` —— 在 vitest + jsdom 下
 *     `URL.createObjectURL(blob)` 会抛
 *     "Vitest cannot read the bytes of a jsdom Blob"（jsdom Blob 在 vitest 侧读不到字节），
 *     于是这一步直接同步抛错，browser provider 立刻失败 → 降级链断裂 → "All STT providers failed"。
 *  2) `audio.onended` —— jsdom 的 HTMLAudioElement 永远不派发 'ended' 事件，
 *     而 STTRouter 是靠 onended 才调用 `recognition.start()`；
 *     即使 createObjectURL 不抛错，Promise 也会永不 settle（用例挂到超时）。
 *
 * 所以这里统一桩掉：
 *  - URL.createObjectURL / URL.revokeObjectURL（不触碰 Blob 字节）
 *  - global.Audio（play() 之后异步触发 onended，模拟真实播放结束）
 *  - window.webkitSpeechRecognition（start() 之后异步回调 onresult，模拟识别出结果）
 *
 * 返回 restore() 用于在用例结束后还原，避免污染其它用例（例如
 * 「should throw error if all providers fail」需要 browser provider 继续失败）。
 */
function installMediaStubs(
  options: { transcript?: string; createRecognition?: () => MockSpeechRecognitionImpl } = {}
): () => void {
  const transcript = options.transcript ?? 'mock transcript'

  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  const originalAudio = global.Audio
  const originalSpeechRecognition = Object.getOwnPropertyDescriptor(
    global.window,
    'webkitSpeechRecognition'
  )

  URL.createObjectURL = vi.fn(() => 'blob:mock://audio')
  URL.revokeObjectURL = vi.fn()

  global.Audio = class {
    src = ''
    onended: (() => void) | null = null
    onerror: (() => void) | null = null
    constructor(_src?: string) {}
    play() {
      // jsdom 不派发 ended 事件，这里手动补上，触发 STTRouter 注册的 onended → recognition.start()
      setTimeout(() => {
        this.onended?.()
      }, 0)
      return Promise.resolve()
    }
    pause() {}
  } as unknown as typeof Audio

  Object.defineProperty(global.window, 'webkitSpeechRecognition', {
    value: function MockSpeechRecognition() {
      if (options.createRecognition) {
        return options.createRecognition()
      }
      const instance = new MockSpeechRecognitionImpl()
      instance.start = vi.fn(() => {
        setTimeout(() => {
          instance.onresult?.({
            results: [[{ transcript, confidence: 0.9 }]],
          })
        }, 10)
      })
      return instance
    },
    configurable: true,
  })

  return () => {
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    global.Audio = originalAudio
    if (originalSpeechRecognition) {
      Object.defineProperty(global.window, 'webkitSpeechRecognition', originalSpeechRecognition)
    } else {
      delete (global.window as any).webkitSpeechRecognition
    }
  }
}

describe('STTRouter', () => {
  let router: STTRouter

  beforeEach(() => {
    router = new STTRouter({
      defaultProvider: 'whisper',
      fallbackProviders: ['browser'],
    })

    vi.clearAllMocks()
  })

  afterEach(async () => {
    await router.destroy()
  })

  describe('initialization', () => {
    it('should initialize with config', () => {
      expect(router).toBeInstanceOf(STTRouter)
    })

    it('should initialize providers', async () => {
      await router.initialize()
      const providers = router.getAvailableProviders()
      expect(providers.length).toBeGreaterThan(0)
    })
  })

  describe('transcribe', () => {
    it('should transcribe with default provider', async () => {
      await router.initialize()

      const audioBlob = new Blob(['audio data'], { type: 'audio/wav' })
      const whisperClient = (router as any).providers.get('whisper')

      whisperClient.transcribe.mockResolvedValue({
        text: 'Hello world',
        language: 'en',
        confidence: 0.9,
        timestamp: Date.now(),
        isFinal: true,
      })

      const result = await router.transcribe(audioBlob, {
        modelSize: 'tiny',
        language: 'en',
      })

      expect(result.provider).toBe('whisper')
      expect(result.result.text).toBe('Hello world')
      expect(result.usedFallback).toBe(false)
    })

    it('should use fallback provider on error', async () => {
      await router.initialize()

      const audioBlob = new Blob(['audio data'], { type: 'audio/wav' })
      const whisperClient = (router as any).providers.get('whisper')

      // Whisper fails
      whisperClient.transcribe.mockRejectedValue(new Error('Whisper failed'))

      // Browser speech recognition - 装上完整媒体栈桩（createObjectURL + Audio.onended + onresult）
      // 否则 jsdom 下 createObjectURL 抛错 / onended 不派发，browser provider 永远失败
      const restoreMediaStubs = installMediaStubs({ transcript: 'fallback result' })

      try {
        const result = await router.transcribe(audioBlob, {
          modelSize: 'tiny',
          language: 'en',
        })

        expect(result.usedFallback).toBe(true)
      } finally {
        restoreMediaStubs()
      }
    })

    it('should throw error if all providers fail', async () => {
      await router.initialize()

      const audioBlob = new Blob(['audio data'], { type: 'audio/wav' })
      const whisperClient = (router as any).providers.get('whisper')

      whisperClient.transcribe.mockRejectedValue(new Error('Whisper failed'))

      await expect(
        router.transcribe(audioBlob, {
          modelSize: 'tiny',
          language: 'en',
        })
      ).rejects.toThrow('All STT providers failed')
    })
  })

  describe('transcribeWithDiarization', () => {
    it('should transcribe with speaker diarization', async () => {
      await router.initialize()

      const audioBlob = new Blob(['audio data'], { type: 'audio/wav' })
      const whisperClient = (router as any).providers.get('whisper')

      whisperClient.transcribeWithDiarization.mockResolvedValue([
        {
          text: 'Hello',
          language: 'en',
          confidence: 0.9,
          timestamp: Date.now(),
          isFinal: true,
          speaker: {
            speakerId: 'speaker_1',
            label: '说话人 1',
            color: '#3B82F6',
          },
        },
      ])

      const result = await router.transcribeWithDiarization(audioBlob, {
        modelSize: 'tiny',
        language: 'en',
      })

      expect(result.results).toHaveLength(1)
      expect(result.results[0].speaker?.speakerId).toBe('speaker_1')
    })

    it('should fallback to regular transcription on diarization error', async () => {
      await router.initialize()

      const audioBlob = new Blob(['audio data'], { type: 'audio/wav' })
      const whisperClient = (router as any).providers.get('whisper')

      // Diarization fails
      whisperClient.transcribeWithDiarization.mockRejectedValue(new Error('Diarization failed'))

      // Regular transcription succeeds
      whisperClient.transcribe.mockResolvedValue({
        text: 'Hello',
        language: 'en',
        confidence: 0.9,
        timestamp: Date.now(),
        isFinal: true,
      })

      const result = await router.transcribeWithDiarization(audioBlob, {
        modelSize: 'tiny',
        language: 'en',
      })

      expect(result.usedFallback).toBe(true)
      expect(result.results).toHaveLength(1)
      expect(result.results[0].speaker?.speakerId).toBe('speaker_1')
    })
  })

  describe('createStream', () => {
    it('should throw error for non-websocket provider', async () => {
      await router.initialize()

      await expect(
        router.createStream(
          {
            url: 'ws://localhost:8080/transcribe',
            language: 'zh',
          },
          'whisper'
        )
      ).rejects.toThrow('does not support streaming')
    })
  })

  describe('provider management', () => {
    it('should get current provider', () => {
      const provider = router.getCurrentProvider()
      expect(provider).toBe('whisper')
    })

    it('should get available providers', async () => {
      await router.initialize()
      const providers = router.getAvailableProviders()
      expect(Array.isArray(providers)).toBe(true)
    })

    it('should check provider availability', async () => {
      await router.initialize()
      expect(router.isProviderAvailable('whisper')).toBe(true)
    })

    it('should switch provider', async () => {
      await router.initialize()

      await router.switchProvider('browser')
      expect(router.getCurrentProvider()).toBe('browser')
    })

    it('should throw error when switching to unavailable provider', async () => {
      await router.initialize()

      await expect(router.switchProvider('websocket' as any)).rejects.toThrow('is not available')
    })
  })

  describe('language mapping', () => {
    it('should map language codes', async () => {
      const routerWithMapping = new STTRouter({
        defaultProvider: 'browser',
        languageMapping: {
          zh: 'zh-CN',
          en: 'en-GB',
        },
      })

      await routerWithMapping.initialize()

      const audioBlob = new Blob(['audio data'], { type: 'audio/wav' })

      // Mock speech recognition
      mockSpeechRecognition.mockImplementation(() => ({
        lang: 'zh-CN',
        continuous: false,
        interimResults: false,
        maxAlternatives: 1,
        onresult: null,
        onerror: null,
        onend: null,
        start: vi.fn(),
      }))

      // 同样需要媒体栈桩：jsdom 下 URL.createObjectURL 抛错、Audio 不派发 onended，
      // browser provider 无法完成转录，transcribe 会以 "All STT providers failed" 收场。
      // 这里沿用本用例自己的 mockSpeechRecognition 实现（保留其 lang='zh-CN' 等设置），
      // 只额外补上 start() 的异步 onresult 回调。
      const restoreMediaStubs = installMediaStubs({
        createRecognition: () => {
          const instance = mockSpeechRecognition() as unknown as MockSpeechRecognitionImpl
          instance.start = vi.fn(() => {
            setTimeout(() => {
              instance.onresult?.({
                results: [[{ transcript: 'mock transcript', confidence: 0.9 }]],
              })
            }, 10)
          })
          return instance
        },
      })

      try {
        await routerWithMapping.transcribe(audioBlob, {
          modelSize: 'tiny',
          language: 'zh',
        })
      } finally {
        restoreMediaStubs()
        await routerWithMapping.destroy()
      }
    })
  })

  describe('destroy', () => {
    it('should destroy all providers', async () => {
      await router.initialize()

      const whisperClient = (router as any).providers.get('whisper')
      whisperClient.destroy.mockResolvedValue(undefined)

      await router.destroy()

      expect(whisperClient.destroy).toHaveBeenCalled()
    })
  })
})

describe('createSTTRouter', () => {
  it('should create router with default config', () => {
    const router = createSTTRouter()
    expect(router).toBeInstanceOf(STTRouter)
    router.destroy()
  })

  it('should create router with custom config', () => {
    const router = createSTTRouter({
      defaultProvider: 'browser',
      fallbackProviders: ['whisper'],
    })
    expect(router).toBeInstanceOf(STTRouter)
    router.destroy()
  })
})

describe('sttRouter', () => {
  it('should export default router instance', () => {
    expect(sttRouter).toBeInstanceOf(STTRouter)
  })
})
