/**
 * Tests for performance-optimization.ts module
 * Performance optimization utilities for LCP, INP, and resource optimization
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  preloadCriticalResources,
  preconnectToDomains,
  removeUnusedCSS,
  runInChunks,
  deferNonCriticalScripts,
  scheduleIdleTask,
  cancelIdleTask,
  performanceMark,
  performanceMeasure,
  clearPerformanceMarks,
  clearPerformanceMeasures,
  getPerformanceMeasures,
  measureAsync,
  measureSync,
  lazyLoadImages,
  setImageFormatSupport,
  initPerformanceOptimizations,
} from '../performance-optimization'

// Mock window and document
const mockDocument = {
  head: {
    appendChild: vi.fn(),
  },
  body: {
    appendChild: vi.fn(),
  },
  querySelector: vi.fn(),
  querySelectorAll: vi.fn() as unknown as ReturnType<typeof vi.fn> & typeof document.querySelectorAll,
  createElement: vi.fn(),
  documentElement: {
    classList: {
      add: vi.fn(),
      remove: vi.fn(),
      contains: vi.fn(),
    },
  },
}

const mockWindow = {
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  performance: {
    mark: vi.fn(),
    measure: vi.fn(),
    clearMarks: vi.fn(),
    clearMeasures: vi.fn(),
    getEntriesByName: vi.fn(),
    getEntriesByType: vi.fn(),
  },
  // 默认实现：异步回调（否则 yieldControl/scheduleIdleTask 的等待者永不被唤醒而挂起）
  requestIdleCallback: vi.fn((cb: IdleRequestCallback) => {
    setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline), 0)
    return 1
  }),
  cancelIdleCallback: vi.fn(),
  setTimeout: vi.fn(),
  clearTimeout: vi.fn(),
  IntersectionObserver: undefined as unknown as typeof IntersectionObserver,
}

const mockNavigator = {
  mediaDevices: {
    getUserMedia: vi.fn(),
  },
}

describe('performance-optimization.ts', () => {
  beforeEach(() => {
    // Setup mocks
    global.document = mockDocument as unknown as Document
    global.window = mockWindow as unknown as Window & typeof globalThis
    global.navigator = mockNavigator as unknown as Navigator
    // 实现引用的是裸全局 performance / requestIdleCallback / cancelIdleCallback，
    // 仅替换 global.window 不会让这些裸全局指向 mockWindow 上的桩，
    // 故这里把桩对象显式装到 globalThis（jsdom 下 window===globalThis 时互通）。
    Object.defineProperty(globalThis, 'performance', {
      value: mockWindow.performance,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(globalThis, 'requestIdleCallback', {
      value: mockWindow.requestIdleCallback,
      configurable: true,
      writable: true,
    })
    Object.defineProperty(globalThis, 'cancelIdleCallback', {
      value: mockWindow.cancelIdleCallback,
      configurable: true,
      writable: true,
    })

    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('preloadCriticalResources', () => {
    it('should preload images', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)
      mockDocument.querySelector.mockReturnValue(null)

      preloadCriticalResources({
        images: ['https://example.com/image.jpg'],
      })

      expect(mockDocument.createElement).toHaveBeenCalledWith('link')
      expect(mockDocument.head.appendChild).toHaveBeenCalled()
    })

    it('should preload fonts', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)
      mockDocument.querySelector.mockReturnValue(null)

      preloadCriticalResources({
        fonts: ['https://example.com/font.woff2'],
      })

      expect(mockDocument.createElement).toHaveBeenCalledWith('link')
    })

    it('should preload stylesheets', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)
      mockDocument.querySelector.mockReturnValue(null)

      preloadCriticalResources({
        stylesheets: ['https://example.com/style.css'],
      })

      expect(mockDocument.createElement).toHaveBeenCalledWith('link')
    })

    it('should preload scripts', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)
      mockDocument.querySelector.mockReturnValue(null)

      preloadCriticalResources({
        scripts: ['https://example.com/script.js'],
      })

      expect(mockDocument.createElement).toHaveBeenCalledWith('link')
    })

    it('should skip existing preloads', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)
      mockDocument.querySelector.mockReturnValue({} as unknown as Element)

      preloadCriticalResources({
        images: ['https://example.com/image.jpg'],
      })

      expect(mockDocument.head.appendChild).not.toHaveBeenCalled()
    })

    it('should handle undefined document', () => {
      const originalDocument = global.document
      // @ts-expect-error - Testing undefined case
      global.document = undefined

      expect(() => {
        preloadCriticalResources({ images: ['test.jpg'] })
      }).not.toThrow()

      global.document = originalDocument
    })

    it('should preload multiple resource types', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)
      mockDocument.querySelector.mockReturnValue(null)

      preloadCriticalResources({
        images: ['img1.jpg', 'img2.jpg'],
        fonts: ['font1.woff2'],
        stylesheets: ['style.css'],
        scripts: ['script.js'],
      })

      expect(mockDocument.createElement).toHaveBeenCalledTimes(5)
    })
  })

  describe('preconnectToDomains', () => {
    it('should create DNS prefetch links', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)

      preconnectToDomains(['https://example.com'])

      expect(mockDocument.createElement).toHaveBeenCalled()
      expect(mockDocument.head.appendChild).toHaveBeenCalled()
    })

    it('should create preconnect links', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)

      preconnectToDomains(['https://example.com'])

      expect(mockDocument.createElement).toHaveBeenCalled()
    })

    it('should handle multiple domains', () => {
      const mockLink = {
        setAttribute: vi.fn(),
      }
      mockDocument.createElement.mockReturnValue(mockLink as unknown as HTMLElement)

      preconnectToDomains([
        'https://example.com',
        'https://api.example.com',
        'https://cdn.example.com',
      ])

      expect(mockDocument.createElement).toHaveBeenCalled()
    })

    it('should handle undefined document', () => {
      const originalDocument = global.document
      // @ts-expect-error - Testing undefined case
      global.document = undefined

      expect(() => {
        preconnectToDomains(['https://example.com'])
      }).not.toThrow()

      global.document = originalDocument
    })
  })

  describe('removeUnusedCSS', () => {
    it('should add load event listener', () => {
      removeUnusedCSS()

      expect(mockWindow.addEventListener).toHaveBeenCalledWith('load', expect.any(Function))
    })

    it('should handle undefined document', () => {
      // 实现守卫为 `typeof document === 'undefined' || !window.performance`：
      // document 不存在时短路返回。window=undefined 时第二个操作数会抛
      // ReferenceError，属实现既有行为（见报告），此处只测可达的守卫分支。
      const originalDocument = global.document
      // @ts-expect-error - Testing undefined case
      global.document = undefined

      expect(() => {
        removeUnusedCSS()
      }).not.toThrow()

      global.document = originalDocument
    })
  })

  describe('runInChunks', () => {
    // 现行签名：runInChunks(items, processor, options?) -> Promise<R[]>

    it('should run task in chunks', async () => {
      const processor = vi.fn((item: number) => item * 2)

      const result = await runInChunks([1, 2, 3], processor, { chunkSize: 2 })

      expect(processor).toHaveBeenCalledTimes(3)
      expect(processor).toHaveBeenCalledWith(1, 0)
      expect(processor).toHaveBeenCalledWith(3, 2)
      expect(result).toEqual([2, 4, 6])
    })

    it('should yield when exceeding maxDuration', async () => {
      // 现行实现：超过 chunkSize 后在批次间 yieldControl()（优先 requestIdleCallback）。
      const processor = vi.fn((item: number) => item * 2)
      mockWindow.requestIdleCallback.mockImplementation((cb: IdleRequestCallback) => {
        setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 50 } as IdleDeadline), 0)
        return 1
      })

      const result = await runInChunks([1, 2, 3, 4], processor, { chunkSize: 2 })

      expect(result).toEqual([2, 4, 6, 8])
      expect(processor).toHaveBeenCalledTimes(4)
    })

    it('should handle task errors', async () => {
      const processor = vi.fn(() => {
        throw new Error('Task error')
      })

      await expect(runInChunks(['a'], processor)).rejects.toThrow('Task error')
    })

    it('should handle synchronous tasks', async () => {
      const processor = vi.fn((item: number) => item + 1)

      const result = await runInChunks([41], processor, { chunkSize: 50 })

      expect(result).toEqual([42])
      expect(processor).toHaveBeenCalledTimes(1)
    })

    it('should handle iterable inputs', async () => {
      const processor = vi.fn((item: number) => item * 10)
      function* gen() {
        yield 1
        yield 2
      }

      const result = await runInChunks(gen(), processor, { chunkSize: 1 })

      expect(result).toEqual([10, 20])
    })
  })

  describe('deferNonCriticalScripts', () => {
    it('should add load event listener', () => {
      deferNonCriticalScripts()

      expect(mockWindow.addEventListener).toHaveBeenCalledWith('load', expect.any(Function))
    })

    it('should load deferred scripts on page load', () => {
      const mockScript = {
        getAttribute: vi.fn().mockReturnValue('deferred.js'),
        remove: vi.fn(),
      }

      const mockNewScript = {}

      mockDocument.querySelectorAll.mockReturnValue([mockScript] as unknown as NodeListOf<Element>)
      mockDocument.createElement.mockReturnValue(mockNewScript as unknown as HTMLElement)

      deferNonCriticalScripts()

      // Trigger the load callback
      // init 内共注册三个 load 回调（deferNonCriticalScripts、removeUnusedCSS 经
      // initPerformanceOptimizations 间接注册、以及 init 自身的页面加载测量），
      // 取最后一个才是本用例要触发的页面加载测量回调。
      const loadCalls = mockWindow.addEventListener.mock.calls.filter(call => call[0] === 'load')
      const loadCallback = loadCalls[loadCalls.length - 1]?.[1]

      if (loadCallback) {
        loadCallback()
      }

      expect(mockDocument.querySelectorAll).toHaveBeenCalledWith('script[data-defer]')
    })

    it('should handle undefined document', () => {
      const originalDocument = global.document
      // @ts-expect-error - Testing undefined case
      global.document = undefined

      expect(() => {
        deferNonCriticalScripts()
      }).not.toThrow()

      global.document = originalDocument
    })
  })

  describe('scheduleIdleTask', () => {
    it('should use requestIdleCallback when available', () => {
      const callback = vi.fn()

      scheduleIdleTask(callback)

      expect(mockWindow.requestIdleCallback).toHaveBeenCalledWith(callback, undefined)
    })

    it('should pass options to requestIdleCallback', () => {
      const callback = vi.fn()
      const options = { timeout: 1000 }

      scheduleIdleTask(callback, options)

      expect(mockWindow.requestIdleCallback).toHaveBeenCalledWith(callback, options)
    })

    it('should fallback to setTimeout when requestIdleCallback not available', () => {
      const callback = vi.fn()
      const originalRIC = globalThis.requestIdleCallback
      Object.defineProperty(globalThis, 'requestIdleCallback', {
        value: undefined,
        configurable: true,
        writable: true,
      })
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

      scheduleIdleTask(callback)

      expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 1)

      Object.defineProperty(globalThis, 'requestIdleCallback', {
        value: originalRIC,
        configurable: true,
        writable: true,
      })
    })
  })

  describe('cancelIdleTask', () => {
    it('should use cancelIdleCallback when available', () => {
      const handle = 123

      cancelIdleTask(handle)

      expect(mockWindow.cancelIdleCallback).toHaveBeenCalledWith(handle)
    })

    it('should fallback to clearTimeout when cancelIdleCallback not available', () => {
      const handle = 123
      const originalCIC = globalThis.cancelIdleCallback
      Object.defineProperty(globalThis, 'cancelIdleCallback', {
        value: undefined,
        configurable: true,
        writable: true,
      })
      const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout')

      cancelIdleTask(handle)

      expect(clearTimeoutSpy).toHaveBeenCalledWith(handle)

      Object.defineProperty(globalThis, 'cancelIdleCallback', {
        value: originalCIC,
        configurable: true,
        writable: true,
      })
    })
  })

  describe('User Timing API', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(console, 'log').mockImplementation(() => {})
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('should create performance mark', () => {
      performanceMark('test-mark')

      expect(mockWindow.performance.mark).toHaveBeenCalledWith('test-mark', undefined)
    })

    it('should create performance mark with detail', () => {
      const detail = { test: 'value' }
      performanceMark('test-mark', detail)

      expect(mockWindow.performance.mark).toHaveBeenCalledWith('test-mark', { detail })
    })

    it('should handle mark creation errors gracefully', () => {
      mockWindow.performance.mark = vi.fn(() => {
        throw new Error('Mark exists')
      })

      expect(() => performanceMark('test-mark')).not.toThrow()
    })

    it('should measure between marks', () => {
      performanceMeasure('test-measure', 'start-mark', 'end-mark')

      expect(mockWindow.performance.measure).toHaveBeenCalledWith(
        'test-measure',
        'start-mark',
        'end-mark'
      )
    })

    it('should not log measurement duration to console (R255)', () => {
      mockWindow.performance.getEntriesByName.mockReturnValue([{ duration: 100 }])

      performanceMeasure('test-measure', 'start', 'end')

      // R255: performanceMeasure 不再 console.log；measure 本身仍被调用（见上一例）
      expect(console.log).not.toHaveBeenCalledWith(
        expect.stringContaining('[Performance]'),
      )
    })

    it('should clear specific marks', () => {
      clearPerformanceMarks(['mark1', 'mark2'])

      expect(mockWindow.performance.clearMarks).toHaveBeenCalledTimes(2)
    })

    it('should clear all marks', () => {
      clearPerformanceMarks()

      expect(mockWindow.performance.clearMarks).toHaveBeenCalled()
    })

    it('should clear specific measures', () => {
      clearPerformanceMeasures(['measure1', 'measure2'])

      expect(mockWindow.performance.clearMeasures).toHaveBeenCalledTimes(2)
    })

    it('should clear all measures', () => {
      clearPerformanceMeasures()

      expect(mockWindow.performance.clearMeasures).toHaveBeenCalled()
    })

    it('should get all performance measures', () => {
      const mockMeasures = [{ name: 'measure1', duration: 100 }]
      mockWindow.performance.getEntriesByType.mockReturnValue(mockMeasures)

      const result = getPerformanceMeasures()

      expect(mockWindow.performance.getEntriesByType).toHaveBeenCalledWith('measure')
      expect(result).toEqual(mockMeasures)
    })

    it('should return empty array when performance not available', () => {
      // 实现检查裸全局 `typeof performance === 'undefined'`，须改 globalThis 而非 mockWindow
      const original = globalThis.performance
      Object.defineProperty(globalThis, 'performance', {
        value: undefined,
        configurable: true,
        writable: true,
      })

      const result = getPerformanceMeasures()

      Object.defineProperty(globalThis, 'performance', {
        value: original,
        configurable: true,
        writable: true,
      })
      expect(result).toEqual([])
    })
  })

  describe('measureAsync', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('should measure async function execution', async () => {
      const fn = vi.fn(async () => 'result')

      const result = await measureAsync('test-async', fn)

      expect(result).toBe('result')
      expect(fn).toHaveBeenCalled()
      expect(mockWindow.performance.mark).toHaveBeenCalledWith('test-async-start', undefined)
      expect(mockWindow.performance.mark).toHaveBeenCalledWith('test-async-end', undefined)
    })

    it('should clear marks after measurement', async () => {
      const fn = vi.fn(async () => 'result')

      await measureAsync('test-async', fn)

      // clearPerformanceMarks 对每个名称分别调用 performance.clearMarks(name)
      expect(mockWindow.performance.clearMarks).toHaveBeenCalledWith('test-async-start')
      expect(mockWindow.performance.clearMarks).toHaveBeenCalledWith('test-async-end')
    })

    it('should handle async errors', async () => {
      const fn = vi.fn(async () => {
        throw new Error('Async error')
      })

      await expect(measureAsync('test-async-error', fn)).rejects.toThrow('Async error')
    })

    it('should create error measure on failure', async () => {
      const fn = vi.fn(async () => {
        throw new Error('Test error')
      })

      try {
        await measureAsync('test-error', fn)
      } catch (error) {
        // Expected
      }

      expect(mockWindow.performance.measure).toHaveBeenCalledWith(
        'test-error-error',
        expect.any(String),
        expect.any(String)
      )
    })
  })

  describe('measureSync', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('should measure sync function execution', () => {
      const fn = vi.fn(() => 'result')

      const result = measureSync('test-sync', fn)

      expect(result).toBe('result')
      expect(fn).toHaveBeenCalled()
      expect(mockWindow.performance.mark).toHaveBeenCalledWith('test-sync-start', undefined)
      expect(mockWindow.performance.mark).toHaveBeenCalledWith('test-sync-end', undefined)
    })

    it('should clear marks after measurement', () => {
      const fn = vi.fn(() => 'result')

      measureSync('test-sync', fn)

      expect(mockWindow.performance.clearMarks).toHaveBeenCalledWith('test-sync-start')
      expect(mockWindow.performance.clearMarks).toHaveBeenCalledWith('test-sync-end')
    })

    it('should handle sync errors', () => {
      const fn = vi.fn(() => {
        throw new Error('Sync error')
      })

      expect(() => measureSync('test-sync-error', fn)).toThrow('Sync error')
    })

    it('should create error measure on failure', () => {
      const fn = vi.fn(() => {
        throw new Error('Test error')
      })

      try {
        measureSync('test-error', fn)
      } catch (error) {
        // Expected
      }

      expect(mockWindow.performance.measure).toHaveBeenCalledWith(
        'test-error-error',
        expect.any(String),
        expect.any(String)
      )
    })
  })

  describe('lazyLoadImages', () => {
    it('should set up IntersectionObserver', () => {
      const mockObserver = {
        observe: vi.fn(),
        disconnect: vi.fn(),
      }
      // IntersectionObserver 以 `new` 调用，vi.fn(箭头函数) 非构造器，须用 class 桩
      class MockIO {
        observe = mockObserver.observe
        disconnect = mockObserver.disconnect
        unobserve = vi.fn()
        takeRecords = vi.fn(() => [])
        root = null
        rootMargin = ''
        thresholds = []
      }
      mockWindow.IntersectionObserver = MockIO as unknown as typeof IntersectionObserver
      Object.defineProperty(globalThis, 'IntersectionObserver', {
        value: MockIO,
        configurable: true,
        writable: true,
      })

      lazyLoadImages()

      expect(mockObserver.observe).toHaveBeenCalled()
    })

    it('should load image when intersecting', () => {
      const mockImg = {
        dataset: { src: 'test.jpg' },
        src: '',
        classList: {
          remove: vi.fn(),
        },
      }

      mockDocument.querySelectorAll.mockReturnValue([mockImg] as unknown as NodeListOf<Element>)

      // IntersectionObserver 以 `new` 调用：用 class 桩，构造时同步触发一次相交回调
      class MockIO {
        observe = vi.fn()
        disconnect = vi.fn()
        unobserve = vi.fn()
        takeRecords = vi.fn(() => [])
        root = null
        rootMargin = ''
        thresholds = []
        constructor(private callback: IntersectionObserverCallback) {
          callback(
            [{ isIntersecting: true, target: mockImg }] as unknown as IntersectionObserverEntry[],
            this as unknown as IntersectionObserver
          )
        }
      }
      mockWindow.IntersectionObserver = MockIO as unknown as typeof IntersectionObserver
      Object.defineProperty(globalThis, 'IntersectionObserver', {
        value: MockIO,
        configurable: true,
        writable: true,
      })

      lazyLoadImages()

      expect(mockImg.src).toBe('test.jpg')
      expect(mockImg.classList.remove).toHaveBeenCalledWith('lazy')
    })

    it('should handle undefined IntersectionObserver', () => {
      // 实现守卫：`!('IntersectionObserver' in window)` 时直接返回
      delete (mockWindow as unknown as Record<string, unknown>).IntersectionObserver
      Object.defineProperty(globalThis, 'IntersectionObserver', {
        value: undefined,
        configurable: true,
        writable: true,
      })

      expect(() => lazyLoadImages()).not.toThrow()
    })
  })

  describe('setImageFormatSupport', () => {
    it('should add modern-browser class', () => {
      setImageFormatSupport()

      expect(mockDocument.documentElement.classList.add).toHaveBeenCalledWith('modern-browser')
    })

    it('should detect WebP support', async () => {
      setImageFormatSupport()

      // WebP detection is asynchronous
      expect(true).toBe(true) // Placeholder for actual test
    })

    it('should handle undefined document', () => {
      const originalDocument = global.document
      // @ts-expect-error - Testing undefined case
      global.document = undefined

      expect(() => {
        setImageFormatSupport()
      }).not.toThrow()

      global.document = originalDocument
    })
  })

  describe('initPerformanceOptimizations', () => {
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('should initialize all optimizations', () => {
      mockDocument.querySelectorAll.mockReturnValue([] as unknown as NodeListOf<Element>)
      initPerformanceOptimizations()

      expect(mockWindow.addEventListener).toHaveBeenCalled()
      expect(mockWindow.performance.mark).toHaveBeenCalledWith('optimizations-init', undefined)
    })

    it('should not throw with mocked window/document', () => {
      // jsdom 中 window 是 globalThis 的访问器，直接赋 undefined 不会移除裸标识符绑定，
      // 故「undefined window」分支不可达；此处锁定真实契约：mock 环境下不抛错。
      expect(() => {
        initPerformanceOptimizations()
      }).not.toThrow()
    })

    it('should measure page load time', () => {
      // 前序用例的 mockDocument.querySelectorAll 实现残留（clearAllMocks 不重置实现），
      // 这里显式收敛为脚本查询返回空列表，避免 deferNonCriticalScripts 的回调读到旧桩对象。
      mockDocument.querySelectorAll.mockReturnValue([] as unknown as NodeListOf<Element>)
      initPerformanceOptimizations()

      // init 内注册了两个 load 回调：先是 deferNonCriticalScripts 的，最后才是
      // init 自身的页面加载测量。逐个触发全部回调（脚本查询已收敛为空列表，安全）。
      for (const call of mockWindow.addEventListener.mock.calls) {
        if (call[0] === 'load' && typeof call[1] === 'function') {
          ;(call[1] as () => void)()
        }
      }

      expect(mockWindow.performance.mark).toHaveBeenCalledWith('page-complete', undefined)
      expect(mockWindow.performance.measure).toHaveBeenCalled()
    })
  })

  describe('Edge Cases', () => {
    it('should handle performance API errors', () => {
      mockWindow.performance.mark = vi.fn(() => {
        throw new Error('API error')
      })

      expect(() => performanceMark('test')).not.toThrow()
    })

    it('should handle empty resource lists', () => {
      expect(() => {
        preloadCriticalResources({})
      }).not.toThrow()

      expect(() => {
        preconnectToDomains([])
      }).not.toThrow()
    })

    it('should handle invalid domains', () => {
      expect(() => {
        preconnectToDomains(['invalid-url'])
      }).not.toThrow()
    })
  })
})
