/**
 * 熔断器 + 预取 边界回归测试（T397）
 *
 * 覆盖本次修复引入/固化的边界语义：
 *  1. 熔断器手动 open() 必须起算恢复窗口（否则手动开闸等于没开）；
 *  2. 失败率百分比规则不得被「极小样本 + 单次失败」误触发；
 *  3. 预取的行为统计里 visitCount（访问次数）与 nextPages（跳转频次）
 *     是两个量纲，分母必须统一，否则概率会 > 1 或预测直接消失；
 *  4. 只调用过 recordNavigation 的路径（没有显式 recordVisit）同样要能预测。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  CircuitBreaker,
  CircuitBreakerRegistry,
  CircuitBreakerOpenError,
  CircuitState,
} from '../circuit-breaker'
import { UserBehaviorAnalyzer } from '@/lib/prefetch/user-behavior'
import { PredictivePrefetcher } from '@/lib/prefetch/predictive-prefetcher'

// ---------------------------------------------------------------------------
// localStorage 打桩（UserBehaviorAnalyzer 构造时会从 localStorage 恢复历史）
// ---------------------------------------------------------------------------
const localStorageMock = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => store[key] || null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      store = {}
    }),
  }
})()

Object.defineProperty(global, 'localStorage', {
  value: localStorageMock,
  configurable: true,
  writable: true,
})

describe('T397 熔断器边界回归', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  describe('手动 open() 的恢复窗口', () => {
    it('手动 open() 后必须立刻拒绝请求', async () => {
      const breaker = new CircuitBreaker({ name: 'manual-open', recoveryTimeout: 1000 })

      breaker.open()

      await expect(breaker.execute(async () => 'ok')).rejects.toBeInstanceOf(CircuitBreakerOpenError)
    })

    it('手动 open() 后状态仍是 OPEN（不能立刻退化成 HALF_OPEN）', () => {
      const breaker = new CircuitBreaker({ name: 'manual-open', recoveryTimeout: 60000 })

      breaker.open()

      expect(breaker.getState()).toBe(CircuitState.OPEN)
    })

    it('手动 open() 在 recoveryTimeout 内保持 OPEN', () => {
      vi.useFakeTimers()
      const breaker = new CircuitBreaker({ name: 'manual-open', recoveryTimeout: 1000 })
      breaker.open()

      vi.advanceTimersByTime(999)

      expect(breaker.getState()).toBe(CircuitState.OPEN)
    })

    it('手动 open() 超过 recoveryTimeout 后转 HALF_OPEN', () => {
      vi.useFakeTimers()
      const breaker = new CircuitBreaker({ name: 'manual-open', recoveryTimeout: 1000 })
      breaker.open()

      vi.advanceTimersByTime(1001)

      expect(breaker.getState()).toBe(CircuitState.HALF_OPEN)
    })

    it('手动 open() 后 getHealth 报告为不健康', () => {
      const breaker = new CircuitBreaker({ name: 'manual-open', recoveryTimeout: 60000 })
      breaker.open()

      const health = breaker.getHealth()

      expect(health.state).toBe(CircuitState.OPEN)
      expect(health.isHealthy).toBe(false)
    })

    it('close() 之后重新放行请求并清空统计', async () => {
      const breaker = new CircuitBreaker({ name: 'manual-close', recoveryTimeout: 60000 })
      breaker.open()
      breaker.close()

      await expect(breaker.execute(async () => 'ok')).resolves.toBe('ok')
      expect(breaker.getStats().total).toBe(1)
      expect(breaker.getState()).toBe(CircuitState.CLOSED)
    })
  })

  describe('失败率判定边界', () => {
    it('极小样本下的单次失败不触发熔断（total=2 / failures=1）', async () => {
      const breaker = new CircuitBreaker({
        name: 'one-failure',
        failureThreshold: 3,
        minimumRequests: 2,
        failurePercentageThreshold: 50,
        recoveryTimeout: 60000,
      })

      await breaker.execute(async () => 'ok')
      await expect(breaker.execute(async () => Promise.reject(new Error('boom')))).rejects.toThrow(
        'boom'
      )

      expect(breaker.getState()).toBe(CircuitState.CLOSED)
      expect(breaker.getHealth().failureRate).toBe(50)
    })

    it('极小样本下的连续失败仍会熔断（100% 失败率）', async () => {
      const breaker = new CircuitBreaker({
        name: 'two-failures',
        failureThreshold: 3,
        minimumRequests: 2,
        failurePercentageThreshold: 50,
        recoveryTimeout: 60000,
      })

      await expect(breaker.execute(async () => Promise.reject(new Error('e1')))).rejects.toThrow('e1')
      await expect(breaker.execute(async () => Promise.reject(new Error('e2')))).rejects.toThrow('e2')

      expect(breaker.getState()).toBe(CircuitState.OPEN)
    })

    it('未达到 minimumRequests 时不熔断', async () => {
      const breaker = new CircuitBreaker({
        name: 'min-requests',
        failureThreshold: 2,
        minimumRequests: 10,
        failurePercentageThreshold: 1,
        recoveryTimeout: 60000,
      })

      await expect(breaker.execute(async () => Promise.reject(new Error('e')))).rejects.toThrow('e')

      expect(breaker.getState()).toBe(CircuitState.CLOSED)
    })

    it('达到 failureThreshold 时立即熔断', async () => {
      const breaker = new CircuitBreaker({
        name: 'threshold',
        failureThreshold: 3,
        minimumRequests: 2,
        // 101 > 100：关掉百分比规则，单独验证绝对失败次数这条路径
        failurePercentageThreshold: 101,
        recoveryTimeout: 60000,
      })

      for (let i = 0; i < 3; i++) {
        await expect(breaker.execute(async () => Promise.reject(new Error('e')))).rejects.toThrow('e')
      }

      expect(breaker.getState()).toBe(CircuitState.OPEN)
      expect(breaker.getStats().failures).toBe(3)
    })

    it('熔断后被拒绝的请求不再计入统计', async () => {
      const breaker = new CircuitBreaker({
        name: 'no-count',
        failureThreshold: 1,
        minimumRequests: 1,
        recoveryTimeout: 60000,
      })

      await expect(breaker.execute(async () => Promise.reject(new Error('e')))).rejects.toThrow('e')
      const failuresAfterOpen = breaker.getStats().failures

      await expect(breaker.execute(async () => 'ok')).rejects.toBeInstanceOf(CircuitBreakerOpenError)

      expect(breaker.getStats().failures).toBe(failuresAfterOpen)
    })
  })

  describe('HALF_OPEN 恢复流程', () => {
    it('HALF_OPEN 连续成功 successThreshold 次后关闭熔断', async () => {
      vi.useFakeTimers()
      const breaker = new CircuitBreaker({
        name: 'recover',
        failureThreshold: 1,
        minimumRequests: 1,
        successThreshold: 2,
        recoveryTimeout: 1000,
      })
      await expect(breaker.execute(async () => Promise.reject(new Error('e')))).rejects.toThrow('e')
      expect(breaker.getState()).toBe(CircuitState.OPEN)

      vi.advanceTimersByTime(1001)
      expect(breaker.getState()).toBe(CircuitState.HALF_OPEN)

      await breaker.execute(async () => 'ok')
      expect(breaker.getState()).toBe(CircuitState.HALF_OPEN)

      await breaker.execute(async () => 'ok')
      expect(breaker.getState()).toBe(CircuitState.CLOSED)
    })

    it('HALF_OPEN 里再失败一次立即重新打开', async () => {
      vi.useFakeTimers()
      const breaker = new CircuitBreaker({
        name: 'recover-fail',
        failureThreshold: 1,
        minimumRequests: 1,
        recoveryTimeout: 1000,
      })
      await expect(breaker.execute(async () => Promise.reject(new Error('e')))).rejects.toThrow('e')

      vi.advanceTimersByTime(1001)
      expect(breaker.getState()).toBe(CircuitState.HALF_OPEN)

      await expect(breaker.execute(async () => Promise.reject(new Error('e2')))).rejects.toThrow('e2')
      expect(breaker.getState()).toBe(CircuitState.OPEN)
    })
  })

  describe('错误与注册表', () => {
    it('CircuitBreakerOpenError 带上 state 与 retryAfter', async () => {
      const breaker = new CircuitBreaker({ name: 'retry-info', recoveryTimeout: 5000 })
      breaker.open()

      try {
        await breaker.execute(async () => 'ok')
        expect.unreachable('熔断时应抛错')
      } catch (error) {
        expect(error).toBeInstanceOf(CircuitBreakerOpenError)
        const openError = error as CircuitBreakerOpenError
        expect(openError.state).toBe(CircuitState.OPEN)
        expect(openError.retryAfter).toBeGreaterThan(0)
        expect(openError.retryAfter).toBeLessThanOrEqual(5000)
      }
    })

    it('executeDirect 绕过熔断直接执行', async () => {
      const breaker = new CircuitBreaker({ name: 'direct', recoveryTimeout: 60000 })
      breaker.open()

      await expect(breaker.executeDirect(async () => 'direct-ok')).resolves.toBe('direct-ok')
    })

    it('请求超时按 requestTimeout 抛错', async () => {
      vi.useFakeTimers()
      const breaker = new CircuitBreaker({ name: 'timeout', requestTimeout: 50 })

      const pending = breaker.execute(
        () => new Promise<string>(() => undefined) // 永不 resolve
      )
      const assertion = expect(pending).rejects.toThrow(/timeout/i)

      await vi.advanceTimersByTimeAsync(60)
      await assertion
    })

    it('注册表复用同名熔断器', () => {
      const registry = CircuitBreakerRegistry.getInstance()
      const first = registry.getBreaker('registry-case')
      const second = registry.getBreaker('registry-case')

      expect(second).toBe(first)
    })

    it('注册表 resetAll 能把熔断器复位', async () => {
      const registry = CircuitBreakerRegistry.getInstance()
      const breaker = registry.getBreaker('registry-reset')
      breaker.open()
      expect(breaker.getState()).toBe(CircuitState.OPEN)

      registry.resetAll()

      expect(breaker.getState()).toBe(CircuitState.CLOSED)
    })
  })
})

describe('T397 预取行为统计边界回归', () => {
  let analyzer: UserBehaviorAnalyzer

  beforeEach(() => {
    localStorageMock.clear()
    analyzer = new UserBehaviorAnalyzer()
  })

  describe('UserBehaviorAnalyzer', () => {
    it('源路径没有模式时也会记录跳转（不再丢链路）', () => {
      analyzer.recordNavigation('/new-page', '/target')

      const predictions = analyzer.getNextPages('/new-page')

      expect(predictions).toHaveLength(1)
      expect(predictions[0].path).toBe('/target')
    })

    it('概率落在 (0, 1] 区间内（不会算出 > 1 的概率）', () => {
      analyzer.recordNavigation('/a', '/b')
      analyzer.recordNavigation('/a', '/b')
      analyzer.recordNavigation('/a', '/c')

      const predictions = analyzer.getNextPages('/a')

      expect(predictions.length).toBe(2)
      for (const prediction of predictions) {
        expect(prediction.probability).toBeGreaterThan(0)
        expect(prediction.probability).toBeLessThanOrEqual(1)
      }
    })

    it('未知路径返回空预测', () => {
      expect(analyzer.getNextPages('/never-seen')).toEqual([])
    })

    it('只有访问、没有跳转记录时不产生预测', () => {
      analyzer.recordVisit('/lonely')
      analyzer.recordVisit('/lonely')

      expect(analyzer.getNextPages('/lonely')).toEqual([])
    })

    it('多次跳转会累计频次', () => {
      analyzer.recordNavigation('/x', '/y')
      analyzer.recordNavigation('/x', '/y')
      analyzer.recordNavigation('/x', '/y')

      const stats = analyzer.getPageStats('/x')

      expect(stats?.topNextPages[0].path).toBe('/y')
      expect(stats?.topNextPages[0].count).toBe(3)
    })

    it('getPageStats 的百分比不会超过 100', () => {
      analyzer.recordNavigation('/p', '/q')
      analyzer.recordNavigation('/p', '/q')
      analyzer.recordNavigation('/p', '/r')

      const stats = analyzer.getPageStats('/p')

      for (const next of stats?.topNextPages ?? []) {
        expect(next.percentage).toBeGreaterThan(0)
        expect(next.percentage).toBeLessThanOrEqual(100)
      }
    })

    it('getNextPages 遵守 limit 参数', () => {
      analyzer.recordNavigation('/l', '/l1')
      analyzer.recordNavigation('/l', '/l2')
      analyzer.recordNavigation('/l', '/l3')

      expect(analyzer.getNextPages('/l', 2)).toHaveLength(2)
    })

    it('getNextPages 按概率降序返回', () => {
      analyzer.recordNavigation('/s', '/rare')
      analyzer.recordNavigation('/s', '/common')
      analyzer.recordNavigation('/s', '/common')
      analyzer.recordNavigation('/s', '/common')

      const predictions = analyzer.getNextPages('/s')

      expect(predictions[0].path).toBe('/common')
      expect(predictions[0].probability).toBeGreaterThanOrEqual(predictions[1].probability)
    })

    it('recordNavigation 会把目标路径写进会话路径序列', () => {
      analyzer.startSession('/home')
      analyzer.recordNavigation('/home', '/detail')

      expect(analyzer.getCurrentSession()?.pathSequence).toContain('/detail')
    })

    it('显式 recordVisit 不改变跳转频次', () => {
      analyzer.recordNavigation('/v', '/w')
      analyzer.recordVisit('/v')
      analyzer.recordVisit('/v')

      const stats = analyzer.getPageStats('/v')

      expect(stats?.topNextPages[0].count).toBe(1)
      // visitCount = 3：recordNavigation 会给源路径建模式（记 1 次访问），
      // 之后两次显式 recordVisit 再各加 1。
      expect(stats?.visitCount).toBe(3)
    })

    it('getPageStats 对未知路径返回 null', () => {
      expect(analyzer.getPageStats('/missing')).toBeNull()
    })
  })

  describe('PredictivePrefetcher', () => {
    let prefetcher: PredictivePrefetcher

    beforeEach(() => {
      prefetcher = new PredictivePrefetcher()
    })

    it('源路径没有模式时也会记录跳转', () => {
      prefetcher.recordNavigation('/from', '/to')

      const predictions = prefetcher.predictNextPages({
        currentPath: '/from',
        sessionDuration: 1000,
      })

      expect(predictions.some(p => p.path === '/to')).toBe(true)
    })

    it('只调用 recordNavigation（没有显式 recordVisit）也能预测', () => {
      prefetcher.recordNavigation('/only-nav', '/next')

      const predictions = prefetcher.predictNextPages({
        currentPath: '/only-nav',
        sessionDuration: 1000,
      })

      expect(predictions.length).toBeGreaterThan(0)
      expect(predictions[0].path).toBe('/next')
    })

    it('置信度不会超过 1', () => {
      for (let i = 0; i < 5; i++) {
        prefetcher.recordNavigation('/c', '/d')
      }

      const predictions = prefetcher.predictNextPages({
        currentPath: '/c',
        sessionDuration: 1000,
      })

      expect(predictions.length).toBeGreaterThan(0)
      for (const prediction of predictions) {
        expect(prediction.confidence).toBeGreaterThan(0)
        expect(prediction.confidence).toBeLessThanOrEqual(1)
      }
    })

    it('预测结果按置信度降序', () => {
      for (let i = 0; i < 4; i++) prefetcher.recordNavigation('/h', '/hot')
      prefetcher.recordNavigation('/h', '/cold')

      const predictions = prefetcher.predictNextPages({
        currentPath: '/h',
        sessionDuration: 1000,
      })

      for (let i = 1; i < predictions.length; i++) {
        expect(predictions[i - 1].confidence).toBeGreaterThanOrEqual(predictions[i].confidence)
      }
    })

    it('同一路径只会预测一次', () => {
      prefetcher.recordNavigation('/dup', '/same')
      prefetcher.recordNavigation('/dup', '/same')

      const predictions = prefetcher.predictNextPages({
        currentPath: '/dup',
        sessionDuration: 1000,
      })

      const paths = predictions.map(p => p.path)
      expect(new Set(paths).size).toBe(paths.length)
    })

    it('低于 confidenceThreshold 的预测被过滤掉', () => {
      const strict = new PredictivePrefetcher({ confidenceThreshold: 0.99 })
      strict.recordNavigation('/low', '/target')
      strict.recordNavigation('/low', '/other')
      strict.recordNavigation('/low', '/other')

      const predictions = strict.predictNextPages({
        currentPath: '/low',
        sessionDuration: 1000,
      })

      expect(predictions).toEqual([])
    })

    it('预测数量不超过 maxPrefetches', () => {
      const limited = new PredictivePrefetcher({ maxPrefetches: 2 })
      for (let i = 0; i < 6; i++) {
        limited.recordNavigation('/m', `/m${i}`)
      }

      const predictions = limited.predictNextPages({
        currentPath: '/m',
        sessionDuration: 1000,
      })

      expect(predictions.length).toBeLessThanOrEqual(2)
    })

    it('prefetch 结果会进缓存并可再次命中', async () => {
      const results = await prefetcher.prefetch(['/cached-route'])

      expect(results).toHaveLength(1)
      expect(results[0].success).toBe(true)
      expect(prefetcher.getCache().has('/cached-route')).toBe(true)
    })

    it('clearCache 会清空预取缓存', async () => {
      await prefetcher.prefetch(['/to-clear'])
      expect(prefetcher.getCache().size).toBeGreaterThan(0)

      prefetcher.clearCache()

      expect(prefetcher.getCache().size).toBe(0)
    })

    it('导出/导入行为模式可以还原跳转频次', () => {
      prefetcher.recordNavigation('/x', '/y')
      prefetcher.recordNavigation('/x', '/y')
      const exported = prefetcher.exportPatterns()

      const restored = new PredictivePrefetcher()
      restored.importPatterns(exported)

      const predictions = restored.predictNextPages({
        currentPath: '/x',
        sessionDuration: 1000,
      })
      expect(predictions.some(p => p.path === '/y')).toBe(true)
    })
  })
})
