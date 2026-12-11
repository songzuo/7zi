/**
 * T657 新增覆盖：CircuitBreaker 修复回归 + Degradation/NetworkCondition 边界
 * 只 mock 外部边界：Date.now 推进用 fake timers；navigator.onLine / connection。
 * 被测逻辑真实引用生产实现。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  CircuitBreaker,
  CircuitState,
  CircuitBreakerOpenError,
  getCircuitBreaker,
  CircuitBreakerRegistry,
  withCircuitBreaker,
} from '../circuit-breaker'
import {
  FeatureFlags,
  DegradationManager,
  NetworkCondition,
  withDegradation,
} from '../graceful-degradation'

describe('T657 CircuitBreaker 修复回归', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('手动 open() 后立刻 getState 仍为 OPEN（修复前会误转 HALF_OPEN）', () => {
    const b = new CircuitBreaker({ name: 't657-manual-open', recoveryTimeout: 60000 })
    b.open()
    expect(b.getState()).toBe(CircuitState.OPEN)
    expect(b.getHealth().isHealthy).toBe(false)
  })

  it('手动 open() 后 execute 立即拒绝且不调用目标函数', async () => {
    const b = new CircuitBreaker({ name: 't657-manual-reject', recoveryTimeout: 60000 })
    b.open()
    const fn = vi.fn().mockResolvedValue('x')
    await expect(b.execute(fn)).rejects.toBeInstanceOf(CircuitBreakerOpenError)
    expect(fn).not.toHaveBeenCalled()
  })

  it('手动 open() 只在 recoveryTimeout 之后转 HALF_OPEN（fake timers）', () => {
    vi.useFakeTimers()
    const b = new CircuitBreaker({ name: 't657-manual-window', recoveryTimeout: 1000 })
    b.open()
    vi.advanceTimersByTime(999)
    expect(b.getState()).toBe(CircuitState.OPEN)
    vi.advanceTimersByTime(1)
    expect(b.getState()).toBe(CircuitState.HALF_OPEN)
  })

  it('失败率恰等于阈值（50%）不熔断；高于阈值熔断', async () => {
    const exact = new CircuitBreaker({
      name: 't657-exact-50',
      failureThreshold: 99,
      minimumRequests: 2,
      failurePercentageThreshold: 50,
      recoveryTimeout: 60000,
    })
    await exact.execute(async () => 'ok')
    await expect(exact.execute(async () => Promise.reject(new Error('e')))).rejects.toThrow('e')
    expect(exact.getState()).toBe(CircuitState.CLOSED)
    expect(exact.getHealth().failureRate).toBe(50)

    const over = new CircuitBreaker({
      name: 't657-over-50',
      failureThreshold: 99,
      minimumRequests: 2,
      failurePercentageThreshold: 50,
      recoveryTimeout: 60000,
    })
    await over.execute(async () => 'ok')
    await expect(over.execute(async () => Promise.reject(new Error('e1')))).rejects.toThrow('e1')
    await expect(over.execute(async () => Promise.reject(new Error('e2')))).rejects.toThrow('e2')
    expect(over.getState()).toBe(CircuitState.OPEN)
  })

  it('getStats 返回副本：外部修改副本不污染内部统计', async () => {
    const b = new CircuitBreaker({ name: 't657-stats-copy' })
    await b.execute(async () => 1)
    const snap = b.getStats()
    snap.total = 999
    snap.failures = 999
    expect(b.getStats().total).toBe(1)
    expect(b.getStats().failures).toBe(0)
  })

  it('HALF_OPEN 失败回到 OPEN 且恢复窗口被刷新（fake timers）', async () => {
    vi.useFakeTimers()
    const b = new CircuitBreaker({
      name: 't657-half-fail',
      failureThreshold: 1,
      minimumRequests: 1,
      successThreshold: 1,
      recoveryTimeout: 1000,
    })
    await expect(b.execute(async () => Promise.reject(new Error('e')))).rejects.toThrow('e')
    expect(b.getState()).toBe(CircuitState.OPEN)

    vi.advanceTimersByTime(1000)
    expect(b.getState()).toBe(CircuitState.HALF_OPEN)

    await expect(b.execute(async () => Promise.reject(new Error('e2')))).rejects.toThrow('e2')
    expect(b.getState()).toBe(CircuitState.OPEN)
    // 窗口已刷新：再过 999ms 仍 OPEN
    vi.advanceTimersByTime(999)
    expect(b.getState()).toBe(CircuitState.OPEN)
  })

  it('withCircuitBreaker 包装函数：成功透传返回值，失败计数', async () => {
    const fn = vi.fn().mockResolvedValue('wrapped')
    const wrapped = withCircuitBreaker(fn, { name: 't657-wrapped', failureThreshold: 1, minimumRequests: 1 })
    await expect(wrapped()).resolves.toBe('wrapped')
    expect(fn).toHaveBeenCalledTimes(1)

    const failing = withCircuitBreaker(
      vi.fn().mockRejectedValue(new Error('boom')),
      { name: 't657-wrapped-fail', failureThreshold: 1, minimumRequests: 1 }
    )
    await expect(failing()).rejects.toThrow('boom')
  })

  it('Registry.resetAll 把已 open 的 breaker 复位为 CLOSED', () => {
    const b = getCircuitBreaker('t657-reg-reset', { recoveryTimeout: 60000 })
    b.open()
    expect(b.getState()).toBe(CircuitState.OPEN)
    CircuitBreakerRegistry.getInstance().resetAll()
    expect(b.getState()).toBe(CircuitState.CLOSED)
    expect(b.getStats().total).toBe(0)
  })

  it('CircuitBreakerOpenError 携带 state/retryAfter 且 name 正确', () => {
    const e = new CircuitBreakerOpenError('open now', CircuitState.OPEN, 1234)
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('CircuitBreakerOpenError')
    expect(e.state).toBe(CircuitState.OPEN)
    expect(e.retryAfter).toBe(1234)
    expect(e.message).toBe('open now')
  })
})

describe('T657 DegradationManager / FeatureFlags 边界', () => {
  beforeEach(() => {
    DegradationManager.getInstance().reset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('FeatureFlags：未知 feature 默认 true；setFlags 批量写入；getAllFlags 返回副本', () => {
    const flags = new FeatureFlags()
    expect(flags.getFlag('never-set')).toBe(true)
    flags.setFlags({ a: false, b: true })
    expect(flags.isEnabled('a')).toBe(false)
    expect(flags.isEnabled('b')).toBe(true)

    const all = flags.getAllFlags()
    all.a = true
    expect(flags.isEnabled('a')).toBe(false)
  })

  it('applyDegradation：partial 且 shouldApply=true 时调用 fallback 并禁用 feature', async () => {
    const manager = DegradationManager.getInstance()
    const fallback = vi.fn()
    manager.registerStrategy('feat-partial', {
      level: 'partial',
      shouldApply: () => true,
      fallback,
    })
    await manager.applyDegradation()
    expect(fallback).toHaveBeenCalledTimes(1)
    expect(manager.isDegraded('feat-partial')).toBe(true)
  })

  it('applyDegradation：level=none 永不 fallback 且保持启用', async () => {
    const manager = DegradationManager.getInstance()
    const fallback = vi.fn()
    manager.registerStrategy('feat-none', {
      level: 'none',
      shouldApply: () => true,
      fallback,
    })
    await manager.applyDegradation()
    expect(fallback).not.toHaveBeenCalled()
    expect(manager.isDegraded('feat-none')).toBe(false)
  })

  it('recordError 达阈值auto-degrade，resetErrorCount 恢复启用', () => {
    const manager = DegradationManager.getInstance()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (let i = 0; i < 6; i++) manager.recordError('err-feat')
    // errorThreshold 默认 5：count>=5 时触发降级（内部判断用旧 count）
    expect(manager.isDegraded('err-feat')).toBe(true)

    manager.resetErrorCount('err-feat')
    expect(manager.isDegraded('err-feat')).toBe(false)
    expect(manager.getStatus().errorCounts['err-feat']).toBeUndefined()
  })

  it('withDegradation：已降级时直接返回 fallbackFn 结果而不调用原函数', async () => {
    const manager = DegradationManager.getInstance()
    manager.getFeatureFlags().disable('t657-degraded-feat')

    const fn = vi.fn().mockResolvedValue('real')
    const wrapped = withDegradation(fn, {
      feature: 't657-degraded-feat',
      fallback: 'fb-value',
      fallbackFn: () => 'fb-fn',
    })
    await expect(wrapped()).resolves.toBe('fb-fn')
    expect(fn).not.toHaveBeenCalled()
  })

  it('withDegradation：未降级且原函数抛错 → 记录错误并返回 fallback', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fn = vi.fn().mockRejectedValue(new Error('kaboom'))
    const wrapped = withDegradation(fn, {
      feature: 't657-ok-feat',
      fallback: 'safe',
    })
    await expect(wrapped()).resolves.toBe('safe')
    const status = DegradationManager.getInstance().getStatus()
    // withDegradation 捕获后 recordError 至少计 1 次
    expect(status.errorCounts['t657-ok-feat'] ?? 0).toBeGreaterThanOrEqual(1)
  })
})

describe('T657 NetworkCondition.check 节流与降级判定', () => {
  const originalOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine')
  const originalConnection = (navigator as unknown as Record<string, unknown>).connection

  afterEach(() => {
    if (originalOnLine) Object.defineProperty(navigator, 'onLine', originalOnLine)
    // jsdom 中 navigator.connection 是只读 getter —— 用 defineProperty 还原，而非直接赋值
    Object.defineProperty(navigator, 'connection', {
      value: originalConnection,
      configurable: true,
    })
    vi.restoreAllMocks()
  })

  it('连接为 2g 时 isSlow=true 且 shouldDegrade=true', async () => {
    Object.defineProperty(navigator, 'connection', {
      value: { effectiveType: '2g', downlink: 0.5 },
      configurable: true,
    })
    const nc = NetworkCondition.getInstance()
    const res = await nc.check()
    expect(res.isSlow).toBe(true)
    expect(res.effectiveType).toBe('2g')
    await expect(nc.shouldDegrade()).resolves.toBe(true)
  })

  it('5s 内二次 check 走节流缓存（connection 变更不立即生效）', async () => {
    const nc = NetworkCondition.getInstance()
    Object.defineProperty(navigator, 'connection', {
      value: { effectiveType: '4g', downlink: 10 },
      configurable: true,
    })
    const first = await nc.check()
    Object.defineProperty(navigator, 'connection', {
      value: { effectiveType: '2g', downlink: 0.1 },
      configurable: true,
    })
    const second = await nc.check()
    expect(second.isSlow).toBe(first.isSlow)
  })
})
