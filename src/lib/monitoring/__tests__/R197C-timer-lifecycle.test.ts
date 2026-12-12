/**
 * R197-C — 监控模块计时器生命周期直测
 *
 * 覆盖的缺陷：
 * 1. `performance.monitor.ts` / `optimized-performance-monitor.ts` 的
 *    `observeMemory()` 里 `setInterval(checkMemory, 30000)` 句柄未保存，
 *    `destroy()` 清不掉 → 内存轮询在 destroy 之后仍存活。
 * 2. `destroy()` 会把 `isInitialized` 置回 false，于是 destroy→init 序列
 *    必然叠加一个新的内存轮询 → 同一个指标被重复采集。
 * 3. 重复调用 `destroy()` 不应抛错，且定时器字段应被置 null。
 *
 * 断言口径（对齐真实实现，不是恒真断言）：
 * - 内存轮询由 `observeMemory()` 建立，触发时调用 `recordCustomMetric()`
 *   写入一条 `category: 'memory'` 的 CustomMetric；
 * - `observeMemory()` 在建立 interval 之后会**立即同步**调用一次
 *   `checkMemory()`，所以 init 后立即就有 1 次内存指标；
 * - 之后每推进 30000ms 假定时器，恰好新增 1 次内存指标。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('web-vitals', () => ({
  onLCP: vi.fn(),
  onCLS: vi.fn(),
  onTTFB: vi.fn(),
  onFCP: vi.fn(),
  onINP: vi.fn(),
  onFID: vi.fn(),
}))

import { performanceCollector } from '../performance.monitor'
import { optimizedPerformanceCollector } from '../optimized-performance-monitor'

/** 内存轮询间隔（与实现保持一致：30s） */
const MEMORY_POLL_INTERVAL = 30_000

/** 只暴露计数所需的最小接口，避免对私有成员使用 any */
interface MetricCounter {
  recordCustomMetric: (metric: { name: string; category: string }) => void
}

function countMemoryMetrics(getMetrics: () => { category: string }[]): number {
  return getMetrics().filter(m => m.category === 'memory').length
}

describe('R197-C 监控模块计时器生命周期', () => {
  const originalPerformance = globalThis.performance

  beforeEach(() => {
    vi.useFakeTimers()

    // jsdom 的 performance 没有 memory 字段，
    // 补一个稳定的桩，否则 observeMemory() 会直接 return，测不到轮询。
    Object.defineProperty(globalThis.performance, 'memory', {
      configurable: true,
      value: {
        usedJSHeapSize: 10 * 1024 * 1024,
        totalJSHeapSize: 64 * 1024 * 1024,
      },
    })

    // 清掉上一个用例可能残留的状态（destroy 会复位 isInitialized）
    performanceCollector.destroy()
    optimizedPerformanceCollector.destroy()
  })

  afterEach(() => {
    performanceCollector.destroy()
    optimizedPerformanceCollector.destroy()
    vi.useRealTimers()
    Object.defineProperty(globalThis.performance, 'memory', {
      configurable: true,
      value: undefined,
    })
    globalThis.performance = originalPerformance
    vi.clearAllMocks()
  })

  describe('performance.monitor', () => {
    it('init 后 destroy，内存轮询被清除：推进定时器不再产生新的内存指标', async () => {
      const collector = performanceCollector as unknown as MetricCounter
      const spy = vi.spyOn(collector, 'recordCustomMetric')

      await performanceCollector.init()

      // observeMemory() 建立 interval 后会立即同步采集一次
      const afterInit = countMemoryMetrics(() => performanceCollector.getCustomMetrics())
      expect(afterInit).toBe(1)
      expect(spy).toHaveBeenCalledTimes(1)

      performanceCollector.destroy()

      // 销毁后 customMetrics 被清空
      expect(countMemoryMetrics(() => performanceCollector.getCustomMetrics())).toBe(0)

      // 推进 3 个轮询周期，若定时器仍存活就会出现新的内存指标
      vi.advanceTimersByTime(MEMORY_POLL_INTERVAL * 3)
      expect(countMemoryMetrics(() => performanceCollector.getCustomMetrics())).toBe(0)
      expect(spy).toHaveBeenCalledTimes(1)

      spy.mockRestore()
    })

    it('destroy→init 之后只有一个内存轮询在跑（不是叠加两个）', async () => {
      const collector = performanceCollector as unknown as MetricCounter
      const spy = vi.spyOn(collector, 'recordCustomMetric')

      await performanceCollector.init()
      performanceCollector.destroy()
      await performanceCollector.init()

      // 第二次 init 的立即采集
      const baseline = countMemoryMetrics(() => performanceCollector.getCustomMetrics())
      expect(baseline).toBe(1)

      const callsBeforeAdvance = spy.mock.calls.length

      // 推进一个轮询周期：只应有 1 次新增（若叠加则会是 2 次）
      vi.advanceTimersByTime(MEMORY_POLL_INTERVAL)

      const added = countMemoryMetrics(() => performanceCollector.getCustomMetrics()) - baseline
      expect(added).toBe(1)
      expect(spy.mock.calls.length - callsBeforeAdvance).toBe(1)

      spy.mockRestore()
    })

    it('重复调用 destroy 不抛错，且把定时器字段置 null', async () => {
      await performanceCollector.init()

      expect(() => {
        performanceCollector.destroy()
        performanceCollector.destroy()
      }).not.toThrow()

      const internals = performanceCollector as unknown as {
        memoryCheckTimer: unknown
        batchTimer: unknown
      }
      expect(internals.memoryCheckTimer).toBeNull()
      expect(internals.batchTimer).toBeNull()
    })
  })

  describe('optimized-performance-monitor', () => {
    it('init 后 destroy，内存轮询被清除：推进定时器不再产生新的内存指标', async () => {
      const collector = optimizedPerformanceCollector as unknown as MetricCounter
      const spy = vi.spyOn(collector, 'recordCustomMetric')

      await optimizedPerformanceCollector.init()

      const afterInit = countMemoryMetrics(() => optimizedPerformanceCollector.getCustomMetrics())
      expect(afterInit).toBe(1)
      expect(spy).toHaveBeenCalledTimes(1)

      optimizedPerformanceCollector.destroy()

      expect(countMemoryMetrics(() => optimizedPerformanceCollector.getCustomMetrics())).toBe(0)

      vi.advanceTimersByTime(MEMORY_POLL_INTERVAL * 3)
      expect(countMemoryMetrics(() => optimizedPerformanceCollector.getCustomMetrics())).toBe(0)
      expect(spy).toHaveBeenCalledTimes(1)

      spy.mockRestore()
    })

    it('destroy→init 之后只有一个内存轮询在跑（不是叠加两个）', async () => {
      const collector = optimizedPerformanceCollector as unknown as MetricCounter
      const spy = vi.spyOn(collector, 'recordCustomMetric')

      await optimizedPerformanceCollector.init()
      optimizedPerformanceCollector.destroy()
      await optimizedPerformanceCollector.init()

      const baseline = countMemoryMetrics(() => optimizedPerformanceCollector.getCustomMetrics())
      expect(baseline).toBe(1)

      const callsBeforeAdvance = spy.mock.calls.length

      vi.advanceTimersByTime(MEMORY_POLL_INTERVAL)

      const added = countMemoryMetrics(() => optimizedPerformanceCollector.getCustomMetrics()) - baseline
      expect(added).toBe(1)
      expect(spy.mock.calls.length - callsBeforeAdvance).toBe(1)

      spy.mockRestore()
    })

    it('重复调用 destroy 不抛错，且把定时器字段置 null', async () => {
      await optimizedPerformanceCollector.init()

      expect(() => {
        optimizedPerformanceCollector.destroy()
        optimizedPerformanceCollector.destroy()
      }).not.toThrow()

      const internals = optimizedPerformanceCollector as unknown as {
        memoryCheckTimer: unknown
        batchTimer: unknown
      }
      expect(internals.memoryCheckTimer).toBeNull()
      expect(internals.batchTimer).toBeNull()
    })
  })
})
