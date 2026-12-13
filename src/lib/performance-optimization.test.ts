// @ts-nocheck - Test file with complex type issues
/**
 * performance-optimization.ts Tests
 * Performance Optimization Module
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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
} from './performance-optimization'

describe('performance-optimization.ts', () => {
  beforeEach(() => {
    // Mock document and window if not available
    if (typeof document === 'undefined') {
      global.document = {
        createElement: vi.fn(),
        head: {
          appendChild: vi.fn(),
        },
        body: {
          appendChild: vi.fn(),
        },
        querySelector: vi.fn(),
        querySelectorAll: vi.fn(() => []),
      } as unknown as Document
    }

    if (typeof window === 'undefined') {
      global.window = {} as Window
    }

    // Mock performance if not available
    if (typeof performance === 'undefined') {
      global.performance = {
        now: vi.fn(() => Date.now()),
        mark: vi.fn(),
        measure: vi.fn(),
        getEntriesByName: vi.fn(() => []),
      } as unknown as Performance
    }

    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  describe('preloadCriticalResources', () => {
    it('should handle the function gracefully', () => {
      // Just verify it doesn't crash
      expect(() => {
        preloadCriticalResources({
          images: ['/test.jpg'],
        })
      }).not.toThrow()
    })

    it('should preload images', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(null)

      preloadCriticalResources({
        images: ['/test1.jpg', '/test2.png'],
      })

      expect(createElementSpy).toHaveBeenCalled()
      expect(appendChildSpy).toHaveBeenCalled()
      expect(querySelectorSpy).toHaveBeenCalled()
    })

    it('should preload fonts', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(null)

      preloadCriticalResources({
        fonts: ['/font1.woff2', '/font2.woff2'],
      })

      expect(createElementSpy).toHaveBeenCalled()
      expect(appendChildSpy).toHaveBeenCalled()
    })

    it('should preload stylesheets', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(null)

      preloadCriticalResources({
        stylesheets: ['/style1.css', '/style2.css'],
      })

      expect(createElementSpy).toHaveBeenCalled()
      expect(appendChildSpy).toHaveBeenCalled()
    })

    it('should preload scripts', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(null)

      preloadCriticalResources({
        scripts: ['/script1.js', '/script2.js'],
      })

      expect(createElementSpy).toHaveBeenCalled()
      expect(appendChildSpy).toHaveBeenCalled()
    })

    it('should not duplicate preloaded resources', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue({} as any)

      preloadCriticalResources({
        images: ['/test.jpg'],
      })

      // Should not append if resource already exists
      expect(appendChildSpy).not.toHaveBeenCalled()
    })

    it('should handle empty resources', () => {
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')

      expect(() => {
        preloadCriticalResources({})
      }).not.toThrow()
    })
  })

  describe('preconnectToDomains', () => {
    it('should handle the function gracefully', () => {
      // Just verify it doesn't crash
      expect(() => {
        preconnectToDomains(['https://example.com'])
      }).not.toThrow()
    })

    it('should preconnect to domains', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')

      preconnectToDomains(['https://example.com', 'https://cdn.example.com'])

      expect(createElementSpy).toHaveBeenCalled()
      expect(appendChildSpy).toHaveBeenCalled()
    })

    it('should handle empty domains list', () => {
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')

      expect(() => {
        preconnectToDomains([])
      }).not.toThrow()
    })

    it('should handle single domain', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')

      preconnectToDomains(['https://example.com'])

      expect(createElementSpy).toHaveBeenCalled()
      expect(appendChildSpy).toHaveBeenCalled()
    })
  })

  describe('removeUnusedCSS', () => {
    it('should handle the function gracefully', () => {
      // The function checks for document and window.performance
      // Just verify it doesn't crash
      expect(() => {
        removeUnusedCSS()
      }).not.toThrow()
    })
  })

  describe('runInChunks', () => {
    // 现行签名：runInChunks(items, processor, options?) -> Promise<R[]>
    // 旧测试以 runInChunks(task) 方式调用一个函数，属旧版本 API，已按现行契约订正。

    it('should execute synchronous tasks', async () => {
      const processor = vi.fn((item: number) => item * 2)

      const result = await runInChunks([1, 2, 3], processor)

      expect(processor).toHaveBeenCalledTimes(3)
      expect(processor).toHaveBeenCalledWith(1, 0)
      expect(processor).toHaveBeenCalledWith(3, 2)
      expect(result).toEqual([2, 4, 6])
    })

    it('should handle tasks that complete quickly', async () => {
      const processor = vi.fn((item: number) => {
        let sum = 0
        for (let i = 0; i < item; i++) {
          sum += i
        }
        return sum
      })

      const result = await runInChunks([1000], processor, { chunkSize: 50 })

      expect(processor).toHaveBeenCalledWith(1000, 0)
      expect(result).toEqual([499500])
    })

    it('should handle custom options', async () => {
      const processor = vi.fn((item: string) => item)

      const result = await runInChunks(['test'], processor, {
        chunkSize: 1,
        yieldDuration: 10,
      })

      expect(result).toEqual(['test'])
    })

    it('should handle task errors', async () => {
      const processor = vi.fn(() => {
        throw new Error('Task failed')
      })

      await expect(runInChunks(['x'], processor)).rejects.toThrow('Task failed')
    })

    it('should work with async-like tasks', async () => {
      const processor = vi.fn(async (item: number) => {
        return { item, success: true }
      })

      const result = await runInChunks([7], processor)

      expect(result).toEqual([{ item: 7, success: true }])
    })

    it('should process iterable inputs in order', async () => {
      const processor = vi.fn((item: number) => item + 1)
      function* gen() {
        yield 10
        yield 20
      }

      const result = await runInChunks(gen(), processor, { chunkSize: 1 })

      expect(result).toEqual([11, 21])
    })
  })

  describe('deferNonCriticalScripts', () => {
    it('should handle the function gracefully', () => {
      // Just verify it doesn't crash
      expect(() => {
        deferNonCriticalScripts()
      }).not.toThrow()
    })

    it('should add event listener for window load', () => {
      const addEventListenerSpy = vi.spyOn(window, 'addEventListener')

      expect(() => {
        deferNonCriticalScripts()
      }).not.toThrow()

      expect(addEventListenerSpy).toHaveBeenCalledWith('load', expect.any(Function))
    })
  })

  describe('scheduleIdleTask', () => {
    it('should schedule idle task when requestIdleCallback is available', () => {
      const callback = vi.fn()
      const mockRequestIdleCallback = vi.fn(() => 4242)
      Object.defineProperty(globalThis, 'requestIdleCallback', {
        value: mockRequestIdleCallback,
        configurable: true,
        writable: true,
      })

      const handle = scheduleIdleTask(callback, { timeout: 1000 })

      expect(mockRequestIdleCallback).toHaveBeenCalledWith(callback, { timeout: 1000 })
      expect(handle).toBe(4242)
    })

    it('should fallback to setTimeout when requestIdleCallback is not available', () => {
      const originalRIC = globalThis.requestIdleCallback
      Object.defineProperty(globalThis, 'requestIdleCallback', {
        value: undefined,
        configurable: true,
        writable: true,
      })

      const callback = vi.fn()
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

      const handle = scheduleIdleTask(callback)

      expect(setTimeoutSpy).toHaveBeenCalled()
      // spyOn(setTimeout) 后返回值是 spy 的返回值对象，不再断言类型；
      // 改为锁定回退语义：scheduleIdleTask 把任务交给 setTimeout 调度（延时 1ms）。
      expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 1)
      expect(handle).toBeDefined()

      Object.defineProperty(globalThis, 'requestIdleCallback', {
        value: originalRIC,
        configurable: true,
        writable: true,
      })
    })

    it('should handle callback without options', () => {
      const callback = vi.fn()
      const mockRequestIdleCallback = vi.fn(cb => 123 as unknown as number)
      global.requestIdleCallback = mockRequestIdleCallback

      const handle = scheduleIdleTask(callback)

      expect(mockRequestIdleCallback).toHaveBeenCalledWith(callback, undefined)
      expect(handle).toBe(123)
    })
  })

  describe('cancelIdleTask', () => {
    it('should cancel task when cancelIdleCallback is available', () => {
      const mockCancelIdleCallback = vi.fn()
      global.cancelIdleCallback = mockCancelIdleCallback

      expect(() => {
        cancelIdleTask(123)
      }).not.toThrow()

      expect(mockCancelIdleCallback).toHaveBeenCalledWith(123)
    })

    it('should fallback to clearTimeout when cancelIdleCallback is not available', () => {
      const originalCIC = global.cancelIdleCallback
      // @ts-expect-error
      delete global.cancelIdleCallback

      const clearTimeoutSpy = vi.spyOn(global, 'clearTimeout')

      expect(() => {
        cancelIdleTask(123)
      }).not.toThrow()

      expect(clearTimeoutSpy).toHaveBeenCalledWith(123)

      global.cancelIdleCallback = originalCIC
    })
  })

  describe('performanceMark', () => {
    it('should create performance mark when performance.mark exists', () => {
      const markSpy = vi.fn()
      Object.defineProperty(performance, 'mark', {
        value: markSpy,
        writable: true,
        configurable: true,
      })

      expect(() => {
        performanceMark('test-mark')
      }).not.toThrow()

      if (markSpy) {
        expect(markSpy).toHaveBeenCalled()
      }
    })

    it('should create performance mark with detail when performance.mark exists', () => {
      const markSpy = vi.fn()
      Object.defineProperty(performance, 'mark', {
        value: markSpy,
        writable: true,
        configurable: true,
      })
      const detail = { test: 'data' }

      expect(() => {
        performanceMark('test-mark', detail)
      }).not.toThrow()

      if (markSpy) {
        expect(markSpy).toHaveBeenCalledWith('test-mark', { detail })
      }
    })

    it('should handle mark creation errors', () => {
      const markSpy = vi.fn(() => {
        throw new Error('Mark exists')
      })
      Object.defineProperty(performance, 'mark', {
        value: markSpy,
        writable: true,
        configurable: true,
      })
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      expect(() => {
        performanceMark('test-mark')
      }).not.toThrow()

      consoleWarnSpy.mockRestore()
    })
  })

  describe('performanceMeasure', () => {
    it('should create performance measure when performance.measure exists', () => {
      const measureSpy = vi.fn()
      const getEntriesSpy = vi.fn(() => [])
      Object.defineProperty(performance, 'measure', {
        value: measureSpy,
        writable: true,
        configurable: true,
      })
      Object.defineProperty(performance, 'getEntriesByName', {
        value: getEntriesSpy,
        writable: true,
        configurable: true,
      })

      expect(() => {
        performanceMeasure('test-measure', 'start-mark', 'end-mark')
      }).not.toThrow()

      if (measureSpy) {
        expect(measureSpy).toHaveBeenCalled()
      }
    })

    it('should create performance measure with only start mark when performance.measure exists', () => {
      const measureSpy = vi.fn()
      const getEntriesSpy = vi.fn(() => [])
      Object.defineProperty(performance, 'measure', {
        value: measureSpy,
        writable: true,
        configurable: true,
      })
      Object.defineProperty(performance, 'getEntriesByName', {
        value: getEntriesSpy,
        writable: true,
        configurable: true,
      })

      expect(() => {
        performanceMeasure('test-measure', 'start-mark')
      }).not.toThrow()

      if (measureSpy) {
        expect(measureSpy).toHaveBeenCalledWith('test-measure', 'start-mark', undefined)
      }
    })

    it('should handle measure creation errors', () => {
      const measureSpy = vi.fn(() => {
        throw new Error('Measure failed')
      })
      Object.defineProperty(performance, 'measure', {
        value: measureSpy,
        writable: true,
        configurable: true,
      })
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

      expect(() => {
        performanceMeasure('test-measure', 'start-mark', 'end-mark')
      }).not.toThrow()

      consoleWarnSpy.mockRestore()
    })
  })

  describe('integration tests', () => {
    it('should handle multiple preloads', () => {
      const createElementSpy = vi.spyOn(document, 'createElement')
      const appendChildSpy = vi.spyOn(document.head, 'appendChild')
      const querySelectorSpy = vi.spyOn(document, 'querySelector').mockReturnValue(null)

      preloadCriticalResources({
        images: ['/img.jpg'],
        fonts: ['/font.woff2'],
        stylesheets: ['/style.css'],
        scripts: ['/script.js'],
      })

      expect(appendChildSpy).toHaveBeenCalled()
    })

    it('should handle idle task lifecycle', () => {
      const callback = vi.fn()
      const mockRIC = vi.fn(cb => {
        cb({ didTimeout: false, timeRemaining: () => 50 })
        return 123
      })
      const mockCIC = vi.fn()
      global.requestIdleCallback = mockRIC
      global.cancelIdleCallback = mockCIC

      const handle = scheduleIdleTask(callback)

      expect(callback).toHaveBeenCalled()

      cancelIdleTask(handle)

      expect(mockCIC).toHaveBeenCalledWith(123)
    })

    it('should handle performance measurement workflow', () => {
      const markSpy = vi.fn()
      const measureSpy = vi.fn()
      const getEntriesSpy = vi.fn(() => [])

      Object.defineProperty(performance, 'mark', {
        value: markSpy,
        writable: true,
        configurable: true,
      })
      Object.defineProperty(performance, 'measure', {
        value: measureSpy,
        writable: true,
        configurable: true,
      })
      Object.defineProperty(performance, 'getEntriesByName', {
        value: getEntriesSpy,
        writable: true,
        configurable: true,
      })

      performanceMark('task-start')
      performanceMark('task-end')
      performanceMeasure('task', 'task-start', 'task-end')

      if (markSpy) {
        expect(markSpy).toHaveBeenCalled()
      }
      if (measureSpy) {
        expect(measureSpy).toHaveBeenCalled()
      }
    })
  })
})
