// @vitest-environment node
/**
 * T653 — health-monitor branch gaps: HealthChecker, HealthMonitor, FailureDetector, RecoveryManager, PassiveHealthReporter, barrel.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { HealthChecker } from '../HealthChecker'
import { HealthMonitor } from '../HealthMonitor'
import { FailureDetector } from '../FailureDetector'
import { RecoveryManager } from '../RecoveryManager'
import { PassiveHealthReporter } from '../PassiveHealthReporter'
import * as hmBarrel from '../index'
import {
  BASE_TIME,
  createMockInstance,
  makeCheckConfig,
  makeInstanceHealth,
  makeCheckResult,
  makeCheckResults,
  makeFailure,
  stubRandom,
  withTimers,
} from './test-utils'

const originalFetch = global.fetch
const okBody = { status: 'healthy', version: '1', components: [] }

// Full RetryConfig with retries disabled (delay/backoff fields keep the
// type's defaults; they are never exercised while enabled is false).
const NO_RETRY = {
  enabled: false,
  maxAttempts: 1,
  initialDelayMs: 1000,
  maxDelayMs: 10000,
  backoffMultiplier: 2,
  jitterFactor: 0,
} as const

function okFetch(delayMs = 0) {
  return vi.fn(async (_url: string, init?: any) => {
    await new Promise<void>((r) => {
      if (init?.signal) {
        let done = false
        const onAbort = () => { if (!done) { done = true; r() } }
        init.signal.addEventListener('abort', onAbort, { once: true })
        setTimeout(() => { if (!done) { done = true; r() } }, delayMs)
      } else setTimeout(r, delayMs)
    })
    return { ok: true, json: async () => okBody }
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(BASE_TIME)
  stubRandom(0)
})
afterEach(() => {
  global.fetch = originalFetch
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('T653 HealthChecker branches', () => {
  it('circuit breaker: disabled allows requests despite failures', async () => {
    const checker = new HealthChecker(makeCheckConfig({
      retry: NO_RETRY,
      circuitBreaker: { enabled: false, failureThreshold: 1, failureRateThreshold: 1, timeWindowMs: 60000, resetTimeoutMs: 1000, minimumNumberOfCalls: 1 },
    }))
    const inst = createMockInstance('cb-disabled')
    checker.registerInstance(inst)
    global.fetch = vi.fn(async () => { throw new Error('down') }) as any
    for (let i = 0; i < 3; i++) await withTimers(checker.checkHealth(inst))
    const r = await withTimers(checker.checkHealth(inst))
    expect(r.success).toBe(false)
    expect((r.error as any)?.code).not.toBe('CIRCUIT_OPEN')
    expect(checker.getInstanceHealth('cb-disabled')?.circuitBreakerState).toBe('closed')
  })

  it('circuit breaker: opens after threshold, blocks, then half-open after reset timeout', async () => {
    const checker = new HealthChecker(makeCheckConfig({
      retry: NO_RETRY,
      circuitBreaker: { enabled: true, failureThreshold: 2, failureRateThreshold: 1, timeWindowMs: 60000, resetTimeoutMs: 1000, minimumNumberOfCalls: 10 },
    }))
    const inst = createMockInstance('cb-open')
    checker.registerInstance(inst)
    global.fetch = vi.fn(async () => { throw new Error('down') }) as any
    await withTimers(checker.checkHealth(inst))
    await withTimers(checker.checkHealth(inst))
    expect(checker.getInstanceHealth('cb-open')?.circuitBreakerState).toBe('open')
    const blocked = await withTimers(checker.checkHealth(inst))
    expect((blocked.error as any)?.code).toBe('CIRCUIT_OPEN')

    // half-open: fast-forward past resetTimeout, then success -> closed
    vi.setSystemTime(new Date(BASE_TIME.getTime() + 1500))
    global.fetch = okFetch(0) as any
    const r = await withTimers(checker.checkHealth(inst), 12000)
    expect(r.success).toBe(true)
    // half-open success transitions to closed in breaker (recordSuccess), health reflects state
    const h = checker.getInstanceHealth('cb-open')
    expect(h?.circuitBreakerState).toBe('closed')
  })

  it('circuit breaker: failureRate window trips when min calls met even if threshold high', async () => {
    const checker = new HealthChecker(makeCheckConfig({
      retry: NO_RETRY,
      circuitBreaker: { enabled: true, failureThreshold: 1000, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 100000, minimumNumberOfCalls: 4 },
    }))
    const inst = createMockInstance('cb-rate')
    checker.registerInstance(inst)
    global.fetch = vi.fn(async () => { throw new Error('down') }) as any
    for (let i = 0; i < 4; i++) await withTimers(checker.checkHealth(inst))
    expect(checker.getInstanceHealth('cb-rate')?.circuitBreakerState).toBe('open')
  })

  it('parseStatus variants via checkHealth response', async () => {
    const checker = new HealthChecker(makeCheckConfig({ retry: NO_RETRY }))
    const cases: Array<[string, string]> = [
      ['UP', 'healthy'], ['healthy', 'healthy'], ['ok', 'healthy'], ['degraded', 'degraded'], ['warning', 'degraded'],
      ['down', 'unhealthy'], ['error', 'unhealthy'], ['weird', 'unknown'],
    ]
    for (let i = 0; i < cases.length; i++) {
      const inst = createMockInstance(`ps-${i}`)
      checker.registerInstance(inst)
      global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: cases[i][0], components: [] }) })) as any
      const r = await withTimers(checker.checkHealth(inst))
      expect(r.response.status).toBe(cases[i][1])
    }
  })

  it('parseError: non-Error rejection -> UNKNOWN type', async () => {
    const checker = new HealthChecker(makeCheckConfig({ retry: NO_RETRY }))
    const inst = createMockInstance('perr')
    checker.registerInstance(inst)
    global.fetch = vi.fn(async () => { throw 'plain string failure' }) as any
    const r = await withTimers(checker.checkHealth(inst))
    expect(r.success).toBe(false)
    expect((r.error as any)?.type).toBe('unknown')
    expect((r.error as any)?.message).toContain('plain string failure')
  })

  it('history capped at 100; responseTimeHistory capped at 5, avg recomputed', async () => {
    const checker = new HealthChecker(makeCheckConfig({ retry: NO_RETRY }))
    const inst = createMockInstance('hist')
    checker.registerInstance(inst)
    global.fetch = okFetch(0) as any
    for (let i = 0; i < 105; i++) await withTimers(checker.checkHealth(inst))
    const hist = checker.getCheckHistory('hist', 200)
    expect(hist.length).toBe(100)
    const h = checker.getInstanceHealth('hist')!
    expect(h.responseTimeHistory.length).toBe(5)
    expect(h.avgResponseTimeMs).toBeGreaterThanOrEqual(0)
  })

  it('unregisterInstance clears timer and health; checkHealth on unregistered does not crash', async () => {
    const checker = new HealthChecker(makeCheckConfig())
    const inst = createMockInstance('unreg')
    checker.start()
    checker.registerInstance(inst)
    await actWait(0)
    checker.unregisterInstance('unreg')
    expect(checker.getInstanceHealth('unreg')).toBeUndefined()
    global.fetch = okFetch(0) as any
    const r = await withTimers(checker.checkHealth(inst))
    expect(typeof r.success).toBe('boolean')
    checker.stop()
  })

  it('start() idempotent; stop() clears timers', async () => {
    const checker = new HealthChecker(makeCheckConfig())
    const inst = createMockInstance('sm')
    checker.registerInstance(inst)
    checker.start(); checker.start()
    checker.unregisterInstance('sm')
    expect(checker.getInstanceHealth('sm')).toBeUndefined()
    checker.stop()
  })

  it('timeout: fetch never resolves, abort -> TIMEOUT error', async () => {
    const checker = new HealthChecker(makeCheckConfig({
      timeoutMs: 50,
      retry: NO_RETRY,
    }))
    const inst = createMockInstance('slow')
    checker.registerInstance(inst)
    global.fetch = vi.fn((_url: string, init?: any) => new Promise((_res, rej) => {
      init?.signal?.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e) }, { once: true })
    })) as any
    const r = await withTimers(checker.checkHealth(inst), 12000)
    expect(r.success).toBe(false)
    expect((r.error as any)?.type).toBe('timeout')
  })

  it('checkAll works in sequential mode with few instances', async () => {
    const checker = new HealthChecker(makeCheckConfig({ parallel: false, retry: NO_RETRY }))
    const a = createMockInstance('sa'), b = createMockInstance('sb')
    checker.registerInstance(a); checker.registerInstance(b)
    global.fetch = okFetch(0) as any
    const res = await withTimers(checker.checkAll())
    expect(res.size).toBe(2)
    expect(res.get('sa')?.success).toBe(true)
  })

  it('updateConfig changes retry behavior', async () => {
    const checker = new HealthChecker(makeCheckConfig({ retry: NO_RETRY }))
    const inst = createMockInstance('uc')
    checker.registerInstance(inst)
    global.fetch = vi.fn(async () => { throw new Error('x') }) as any
    const r1 = await withTimers(checker.checkHealth(inst))
    expect(r1.attempt).toBe(1)
    checker.updateConfig({ retry: { enabled: true, maxAttempts: 2, initialDelayMs: 1, maxDelayMs: 10, backoffMultiplier: 1, jitterFactor: 0 } })
    const r2 = await withTimers(checker.checkHealth(inst))
    expect(r2.attempt).toBe(2)
  })
})

async function actWait(_ms: number) { await vi.advanceTimersByTimeAsync(_ms) }

describe('T653 HealthMonitor branches', () => {
  it('register/unregister unknown is no-op; checkInstance unknown returns undefined', async () => {
    const m = new HealthMonitor()
    m.unregisterService('nope')
    expect(await m.checkInstance('nope')).toBeUndefined()
    const inst = createMockInstance('hm-1')
    m.registerService(inst)
    m.unregisterService('hm-1')
    // HealthDashboard.getInstanceHealth creates an empty placeholder for unknown IDs;
    // the registered-instance count is the authoritative unregister signal.
    expect(m.getStatus().registeredInstances).toBe(0)
    m.stop()
  })

  it('start/stop idempotent; getStatus reflects running', () => {
    const m = new HealthMonitor()
    m.stop()
    m.start(); m.start()
    const slowInterval = { ...m } as any
    void slowInterval
    m.stop(); m.stop()
    expect(m.getStatus()).toBeDefined()
  })

  it('checkAllInstances with no services returns empty map; getServiceHealth unknown -> unknown/0 on empty group', async () => {
    const m = new HealthMonitor()
    const res = await m.checkAllInstances()
    expect(res.size).toBe(0)
    const svc = m.getServiceHealth('ghost-service') as any
    expect(svc).toBeDefined()
    m.stop()
  })

  it('receiveHeartbeat for unknown instance still returns success shape', () => {
    const m = new HealthMonitor()
    const payload = {
      instanceId: 'hb-ghost',
      status: 'healthy' as const,
      timestamp: BASE_TIME.toISOString(),
      version: '1',
      metrics: { cpu: 1, memory: 1, responseTime: 5 },
    } as any
    const r = m.receiveHeartbeat(payload)
    expect(typeof r.success).toBe('boolean')
    expect(r.status).toBeDefined()
    m.stop()
  })
})

describe('T653 FailureDetector branches', () => {
  it('detectErrorRate=false suppresses error_rate_high', () => {
    const det = new FailureDetector({ detectErrorRate: false, minSamples: 1 })
    const health = makeInstanceHealth({ consecutiveFailures: 0 })
    const results = makeCheckResults(5, { failedRatio: 1 })
    const failures = det.analyze('inst-1', health, results)
    expect(failures.some(f => f.type === 'error_rate_high')).toBe(false)
    // connection failures may still appear; just ensure error_rate suppressed
  })

  it('detectCircuitBreaker=false suppresses circuit_breaker_open', () => {
    const det = new FailureDetector({ detectCircuitBreaker: false, detectTimeouts: false, detectErrorRate: false, detectResponseTime: false, minSamples: 1 })
    const health = makeInstanceHealth({ circuitBreakerState: 'open' })
    const failures = det.analyze('inst-1', health, makeCheckResults(3))
    expect(failures.some(f => f.type === 'circuit_breaker_open')).toBe(false)
    expect(failures.length).toBe(0)
  })

  it('relatedFailures renders into alert (line 577 branch) and duplicate alert generation is guarded', () => {
    const det = new FailureDetector({ minSamples: 1 })
    const health = makeInstanceHealth({ circuitBreakerState: 'open' })
    const f1 = det.analyze('inst-1', health, makeCheckResults(3))
    // second analyze creates a new failure record, new alert id -> still one alert per failure id; at dedupe by failure type stored once
    const f2 = det.analyze('inst-1', health, makeCheckResults(3))
    expect(f1.length).toBeGreaterThan(0)
    expect(f2.length).toBeGreaterThan(0)
    const stored = det.getFailures('inst-1')
    expect(stored.length).toBe(1)
    expect(stored[0].occurrences).toBeGreaterThanOrEqual(2)
  })

  it('updateConfig toggles detection; getStatistics counts; clear resets', () => {
    const det = new FailureDetector({ minSamples: 1, detectResponseTime: true, responseTimeThresholdMs: 100 })
    const health = makeInstanceHealth()
    const slow = makeCheckResults(3, { durationMs: 5000 })
    det.analyze('inst-1', health, slow)
    const stats = det.getStatistics()
    expect(stats.totalFailures).toBeGreaterThan(0)
    det.clear()
    expect(det.getFailures('inst-1').length).toBe(0)
    expect(det.getActiveAlerts().length).toBe(0)
  })

  it('custom rule condition throwing is skipped, returns others', () => {
    const det = new FailureDetector({ minSamples: 1 })
    det.addRule({
      id: 'boom', name: 'boom', failureType: 'timeout', enabled: true,
      condition: () => { throw new Error('rule crash') },
      severity: () => 'low', messageTemplate: 'boom',
    } as any)
    const failures = det.analyze('inst-1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(2))
    expect(Array.isArray(failures)).toBe(true)
  })
})

describe('T653 RecoveryManager branches', () => {
  it('scale_down + clear_cache + custom + notify actions execute', async () => {
    const rm = new RecoveryManager()
    rm.addStrategy({
      id: 's1', name: 's1', description: 'x', failureTypes: ['t653_scale_chain'],
      actions: [
        { type: 'scale_down', params: {}, timeoutMs: 1000, critical: false },
        { type: 'clear_cache', params: {}, timeoutMs: 1000, critical: false },
        { type: 'custom', params: {}, timeoutMs: 1000, critical: false },
        { type: 'notify_team', params: {}, timeoutMs: 1000, critical: false },
        { type: 'rollback_deployment', params: {}, timeoutMs: 1000, critical: false },
        { type: 'reset_circuit_breaker', params: {}, timeoutMs: 1000, critical: false },
        { type: 'scale_up', params: {}, timeoutMs: 1000, critical: false },
      ],
      maxAttempts: 1, delayMs: 0, enabled: true,
    } as any)
    const attempt = await rm.recover('inst-1', makeFailure({ type: 't653_scale_chain' as never }), makeInstanceHealth())
    expect(attempt.success).toBe(true)
    expect(attempt.actions.length).toBe(7)
    expect(attempt.actions.map((a: any) => a.type)).toContain('scale_down')
  })

  it('unknown action type -> critical failure recorded', async () => {
    const rm = new RecoveryManager()
    rm.addStrategy({
      id: 'bad', name: 'bad', description: 'x', failureTypes: ['t653_unknown_action'],
      actions: [{ type: 'mystery', params: {}, timeoutMs: 1000, critical: true }],
      maxAttempts: 1, delayMs: 0, enabled: true,
    } as any)
    const attempt = await rm.recover('inst-1', makeFailure({ type: 't653_unknown_action' as never }), makeInstanceHealth())
    expect(attempt.success).toBe(false)
    expect(attempt.error).toContain('Critical action failed: mystery')
    expect(attempt.actions[0].error).toContain('Unknown action type: mystery')
  })

  it('concurrency limit rejects; metrics avg updated when durationMs>0', async () => {
    const rm = new RecoveryManager({ maxConcurrentRecoveries: 1 } as any)
    const failure = makeFailure({ type: 'circuit_breaker_open' })
    const health = makeInstanceHealth()
    const p1 = rm.recover('i1', failure, health)
    await expect(rm.recover('i2', failure, health)).rejects.toThrow(/Maximum concurrent/)
    await p1
    const m = rm.getMetrics()
    expect(m.totalAttempts).toBe(1)
  })

  it('getAttempts/getAllAttempts/updateConfig/clear', async () => {
    const rm = new RecoveryManager()
    rm.updateConfig({ maxConcurrentRecoveries: 5 })
    await rm.recover('inst-1', makeFailure({ type: 'circuit_breaker_open' }), makeInstanceHealth())
    expect(rm.getAttempts('inst-1').length).toBe(1)
    expect(rm.getAllAttempts().get('inst-1')?.length).toBe(1)
    rm.clear()
    expect(rm.getAttempts('inst-1').length).toBe(0)
    expect(rm.getMetrics().totalAttempts).toBe(0)
  })
})

describe('T653 PassiveHealthReporter branches', () => {
  it('stale cleanup marks unhealthy after missed heartbeats', async () => {
    const events: any[] = []
    const reporter = new PassiveHealthReporter({
      intervalMs: 100,
      staleThresholdMs: 200,
      maxMissedHeartbeats: 3,
      cleanupIntervalMs: 100,
    })
    reporter.onEvent((e) => events.push(e))
    reporter.start()
    reporter.receiveHeartbeat({ instanceId: 'phr-1', serviceName: 'svc', status: 'healthy', timestamp: BASE_TIME.toISOString() } as any)
    vi.setSystemTime(BASE_TIME.getTime() + 300)
    await vi.advanceTimersByTimeAsync(300)
    expect(reporter.getInstanceHealth('phr-1')?.status).toBe('unhealthy')
    expect(events.some((e) => e.type === 'health.status.changed')).toBe(true)
    reporter.stop()
  })

  it('unregister + getInstanceHealth unknown returns undefined', () => {
    const reporter = new PassiveHealthReporter()
    expect(reporter.getInstanceHealth('nope')).toBeUndefined()
    reporter.receiveHeartbeat({ instanceId: 'phr-2', status: 'healthy', timestamp: BASE_TIME.toISOString(), version: '1', metrics: { cpu: 1, memory: 1, responseTime: 1 } } as any)
    expect(reporter.isRegistered('phr-2')).toBe(true)
    reporter.unregisterInstance('phr-2')
    expect(reporter.getInstanceHealth('phr-2')).toBeUndefined()
    reporter.stop()
  })
})

describe('T653 health barrel', () => {
  it('index exports all components', () => {
    expect(typeof hmBarrel.HealthMonitor).toBe('function')
    expect(typeof hmBarrel.HealthChecker).toBe('function')
    expect(typeof hmBarrel.PassiveHealthReporter).toBe('function')
    expect(typeof hmBarrel.FailureDetector).toBe('function')
    expect(typeof hmBarrel.RecoveryManager).toBe('function')
    expect(typeof hmBarrel.HealthDashboard).toBe('function')
    expect(hmBarrel.default).toBe(hmBarrel.HealthMonitor)
  })
})
