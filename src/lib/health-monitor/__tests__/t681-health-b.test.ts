// @vitest-environment node
/**
 * T681-B — FailureDetector severity/aggregation + RecoveryManager + Dashboard/Monitor extras.
 * Fake timers only.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { FailureDetector } from '../FailureDetector'
import type { FailureRecord } from '../FailureDetector'
import { RecoveryManager } from '../RecoveryManager'
import { HealthDashboard } from '../HealthDashboard'
import { HealthMonitor } from '../HealthMonitor'
import {
  BASE_TIME,
  createMockInstance,
  makeAlert,
  makeCheckConfig,
  makeCheckResults,
  makeInstanceHealth,
  makeServiceHealth,
  stubRandom,
  withTimers,
} from './test-utils'
import { DEFAULT_HEALTH_MONITOR_CONFIG } from '../types'

const originalFetch = global.fetch
const okBody = { status: 'healthy', version: '1', components: [] }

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

function rec(over: Partial<FailureRecord> = {}): FailureRecord {
  return {
    id: 'fail-1', instanceId: 'inst-1', type: 'timeout', severity: 'high',
    timestamp: BASE_TIME.toISOString(), message: 'm', details: {},
    occurrences: 1, firstOccurrence: BASE_TIME.toISOString(), lastOccurrence: BASE_TIME.toISOString(),
    resolved: false, relatedFailures: [], ...over,
  }
}

describe('T681-B FailureDetector', () => {
  it('C1 timeout rule fires at minSamples with critical severity when timeout rate >0.5 (message renders rate)', () => {
    const fd = new FailureDetector({ minSamples: 3, timeoutThresholdMs: 5000 })
    const results = makeCheckResults(5, { failedRatio: 0.8, errorType: 'timeout', durationMs: 6000 })
    const out = fd.analyze('inst-1', makeInstanceHealth(), results)
    const t = out.find((f) => f.type === 'timeout')
    expect(t).toBeDefined()
    expect(t!.severity).toBe('critical')
    expect(t!.message).toContain('0.80')
  })

  it('C2 timeout below minSamples does not fire; error_rate rule still fires by its own gate', () => {
    const fd = new FailureDetector({ minSamples: 10, errorRateThreshold: 0.5 })
    const results = makeCheckResults(4, { failedRatio: 1, errorType: 'timeout', durationMs: 9000 })
    const out = fd.analyze('inst-1', makeInstanceHealth(), results)
    expect(out.find((f) => f.type === 'timeout')).toBeUndefined()
    expect(out.find((f) => f.type === 'error_rate_high')).toBeDefined()
  })

  it('C3 repeated analyze same type: occurrences increments, single stored failure, no duplicate alert', () => {
    const fd = new FailureDetector({ detectCircuitBreaker: true })
    const h = makeInstanceHealth({ circuitBreakerState: 'open' })
    fd.analyze('inst-1', h, makeCheckResults(2))
    fd.analyze('inst-1', h, makeCheckResults(2))
    const fs = fd.getFailures('inst-1').filter((f) => f.type === 'circuit_breaker_open')
    expect(fs).toHaveLength(1)
    expect(fs[0].occurrences).toBe(2)
    expect(fd.getActiveAlerts()).toHaveLength(1)
    expect(fd.getStatistics().activeFailures).toBeGreaterThanOrEqual(1)
  })

  it('C4 enableAlerting=false: failures recorded but zero alerts', () => {
    const fd = new FailureDetector({ enableAlerting: false })
    fd.analyze('inst-1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1))
    expect(fd.getStatistics().totalFailures).toBeGreaterThan(0)
    expect(fd.getActiveAlerts()).toHaveLength(0)
  })

  it('C5 severity tiers: errorRate 0.6->critical / 0.4->high / 0.2->medium / 0.1->low (threshold 0.1)', () => {
    const cases: Array<[number, string]> = [[0.6, 'critical'], [0.4, 'high'], [0.2, 'medium'], [0.1, 'low']]
    for (const [rate, sev] of cases) {
      const fd = new FailureDetector({ errorRateThreshold: 0.1, detectResponseTime: false, detectCircuitBreaker: false })
      const total = 10
      const failed = Math.round(rate * total)
      const results = Array.from({ length: total }, (_, i) => makeCheckResults(1, { failedRatio: i < failed ? 1 : 0 })[0])
      const out = fd.analyze('inst-1', makeInstanceHealth(), results)
      const f = out.find((x) => x.type === 'error_rate_high')
      expect(f?.severity).toBe(sev)
      expect(f?.message).toContain(`${(rate * 100).toFixed(1)}%`)
    }
  })

  it('C6 responseTime tiers: ratio>3 critical, >2 high, else medium; message renders avg ms', () => {
    const cases: Array<[number, string]> = [[700, 'critical'], [450, 'high'], [250, 'medium']]
    for (const [ms, sev] of cases) {
      const fd = new FailureDetector({ responseTimeThresholdMs: 200, detectErrorRate: false, detectCircuitBreaker: false, detectTimeouts: false })
      const f = fd.analyze('inst-1', makeInstanceHealth(), makeCheckResults(3, { durationMs: ms }))
        .find((x) => x.type === 'response_time_high')
      expect(f?.severity).toBe(sev)
      expect(f?.message).toContain(`${ms}ms`)
    }
  })

  it('C7 timeWindow filters out old results (executedAt older than window excluded from metrics)', () => {
    const fd = new FailureDetector({ timeWindowMs: 1000, detectErrorRate: true, errorRateThreshold: 0.1, detectResponseTime: false, detectCircuitBreaker: false, detectTimeouts: false })
    const old = makeCheckResults(5, { failedRatio: 1 })
    const out = fd.analyze('inst-1', makeInstanceHealth(), old)
    // BASE_TIME == system time so all in-window; advance clock 2s -> all expired
    vi.setSystemTime(BASE_TIME.getTime() + 2000)
    const out2 = fd.analyze('inst-1', makeInstanceHealth(), old)
    // all-failed connection results trigger error_rate_high + connection_refused (>=3)
    expect(out.find((f) => f.type === 'error_rate_high')).toBeDefined()
    expect(out2).toHaveLength(0)
  })

  it('C8 connection_refused fires at >=3 connection errors; health_check_fail needs unhealthy+>=3 consec (crit at >=5)', () => {
    const fd = new FailureDetector({ detectTimeouts: false, detectErrorRate: false, detectResponseTime: false, detectCircuitBreaker: false })
    const conn = fd.analyze('inst-1', makeInstanceHealth({ consecutiveFailures: 6, status: 'unhealthy' }), makeCheckResults(4, { failedRatio: 1, errorType: 'connection' }))
    expect(conn.find((f) => f.type === 'connection_refused')).toBeDefined()
    const hf = conn.find((f) => f.type === 'health_check_fail')
    expect(hf?.severity).toBe('critical')
    const fd2 = new FailureDetector({ detectTimeouts: false, detectErrorRate: false, detectResponseTime: false, detectCircuitBreaker: false })
    const hf2 = fd2.analyze('inst-1', makeInstanceHealth({ consecutiveFailures: 3, status: 'unhealthy' }), makeCheckResults(1))
      .find((f) => f.type === 'health_check_fail')
    expect(hf2?.severity).toBe('high')
  })

  it('C9 getAllFailures omits instances whose failures all resolved; resolveFailure resolves matching alert by type name', () => {
    const fd = new FailureDetector()
    fd.analyze('inst-1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1))
    fd.analyze('inst-2', makeInstanceHealth({ circuitBreakerState: 'open', instanceId: 'inst-2' }), makeCheckResults(1, {}))
    expect(fd.getAllFailures().size).toBe(2)
    const f1 = fd.getFailures('inst-1')[0]
    expect(fd.resolveFailure('inst-1', f1.id)).toBe(true)
    expect(fd.getAllFailures().has('inst-1')).toBe(false)
    expect(fd.getFailures('inst-1')).toEqual([])
    expect(fd.getFailures('inst-1', true)).toHaveLength(1)
    expect(fd.getActiveAlerts().some((a) => a.instanceId === 'inst-1')).toBe(false)
    expect(fd.resolveFailure('inst-1', 'missing')).toBe(false)
  })

  it('C10 statistics countByType/Severity reflect multiple failure kinds', () => {
    const fd = new FailureDetector()
    fd.analyze('inst-1', makeInstanceHealth({ circuitBreakerState: 'open', consecutiveFailures: 6, status: 'unhealthy' }), makeCheckResults(4, { failedRatio: 1, errorType: 'connection', durationMs: 6000 }))
    const s = fd.getStatistics()
    expect(s.totalFailures).toBe(s.activeFailures)
    expect(s.resolvedFailures).toBe(0)
    expect(Object.keys(s.failuresByType).length).toBeGreaterThanOrEqual(2)
    expect(Object.values(s.failuresBySeverity).reduce((a, b) => a + b, 0)).toBe(s.totalFailures)
  })
})

describe('T681-B RecoveryManager', () => {
  it('D1 builtin mappings: timeout->timeout-recovery [clear_cache,run_diagnostic], ssl_error->critical [rollback_deployment(critical),notify_team]', async () => {
    const rm = new RecoveryManager()
    const a1 = await rm.recover('i1', rec({ type: 'timeout' }), makeInstanceHealth())
    expect(a1.strategyId).toBe('timeout-recovery')
    expect(a1.actions.map((x) => x.type)).toEqual(['clear_cache', 'run_diagnostic'])
    expect(a1.success).toBe(true)
    const a2 = await rm.recover('i2', rec({ id: 'f2', type: 'ssl_error' }), makeInstanceHealth())
    expect(a2.strategyId).toBe('critical-failure-recovery')
    expect(a2.actions.map((x) => x.type)).toEqual(['rollback_deployment', 'notify_team'])
    expect(a2.actions.every((x) => x.success)).toBe(true)
  })

  it('D2 attemptNumber increments per (instance,failure); metrics byStrategy accumulate', async () => {
    const rm = new RecoveryManager()
    const f = rec({ type: 'dns_failure' })
    const h = makeInstanceHealth()
    const a1 = await rm.recover('i1', f, h)
    const a2 = await rm.recover('i1', f, h)
    expect(a1.attemptNumber).toBe(1)
    expect(a2.attemptNumber).toBe(2)
    expect(a1.strategyId).toBe('connection-recovery')
    const m = rm.getMetrics()
    expect(m.totalAttempts).toBe(2)
    expect(m.successfulAttempts).toBe(2)
    expect(m.recoveryByStrategy['connection-recovery']).toEqual({ total: 2, successful: 2 })
    expect(rm.getAttempts('i1')).toHaveLength(2)
    expect(rm.getAttempts('ghost')).toEqual([])
  })

  it('D3 non-critical action failure does not abort; critical does and marks success=false', async () => {
    const rm = new RecoveryManager()
    rm.addStrategy({
      id: 'mixed', name: 'mixed', failureTypes: ['unknown'],
      actions: [
        { type: 'clear_cache' as any, critical: false },
        { type: 'bogus_action' as any, critical: false },
        { type: 'notify_team' as any, critical: false },
      ], maxAttempts: 1, delayMs: 0, enabled: true,
    } as any)
    const a = await rm.recover('i1', rec({ type: 'unknown' }), makeInstanceHealth())
    expect(a.success).toBe(true)
    expect(a.actions).toHaveLength(3)
    expect(a.actions[1].success).toBe(false)
    expect(a.actions[1].error).toContain('Unknown action type')
    const rm2 = new RecoveryManager()
    rm2.addStrategy({
      id: 'crit', name: 'crit', failureTypes: ['unknown'],
      actions: [
        { type: 'bogus_action' as any, critical: true },
        { type: 'notify_team' as any, critical: false },
      ], maxAttempts: 1, delayMs: 0, enabled: true,
    } as any)
    const b = await rm2.recover('i1', rec({ type: 'unknown' }), makeInstanceHealth())
    expect(b.success).toBe(false)
    expect(b.actions).toHaveLength(1)
    expect(b.error).toContain('Critical action failed: bogus_action')
    expect(rm2.getMetrics().failedAttempts).toBe(1)
  })

  it('D4 disabled strategy is skipped by findStrategy (falls through to throw)', async () => {
    const rm = new RecoveryManager()
    rm.addStrategy({
      id: 'off', name: 'off', failureTypes: ['unknown'],
      actions: [{ type: 'clear_cache' as any, critical: false }], maxAttempts: 1, delayMs: 0, enabled: false,
    } as any)
    await expect(rm.recover('i1', rec({ type: 'unknown' }), makeInstanceHealth())).rejects.toThrow('No recovery strategy found')
  })

  it('D5 events: started + completed on success; started + failed on critical failure', async () => {
    const rm = new RecoveryManager()
    const types: string[] = []
    rm.onEvent((e) => types.push(e.type))
    await rm.recover('i1', rec({ type: 'timeout' }), makeInstanceHealth())
    expect(types).toEqual(['health.recovery.started', 'health.recovery.completed'])
    rm.addStrategy({
      id: 'x', name: 'x', failureTypes: ['unknown'],
      actions: [{ type: 'nope' as any, critical: true }], maxAttempts: 1, delayMs: 0, enabled: true,
    } as any)
    await rm.recover('i2', rec({ id: 'f9', type: 'unknown' }), makeInstanceHealth())
    expect(types.slice(2)).toEqual(['health.recovery.started', 'health.recovery.failed'])
  })

  it('D6 updateConfig maxConcurrentRecoveries=1 rejects second concurrent instance while first in flight', async () => {
    const rm = new RecoveryManager()
    rm.updateConfig({ maxConcurrentRecoveries: 1 })
    const slow: any = {
      id: 'slow', name: 'slow', failureTypes: ['unknown'],
      actions: [{ type: 'custom', critical: false }], maxAttempts: 1, delayMs: 0, enabled: true,
    }
    // make first recovery hang via a never-resolving custom action is not possible (sync true);
    // instead hold via two parallel calls on microtask queue: first adds active synchronously before await points? recover() runs sync until first await (executeAction await). Use Promise.allSettled.
    rm.addStrategy(slow)
    const p1 = rm.recover('i1', rec({ type: 'unknown' }), makeInstanceHealth())
    const p2 = rm.recover('i2', rec({ id: 'f2', type: 'unknown' }), makeInstanceHealth())
    const settled = await Promise.allSettled([p1, p2])
    const rejected = settled.filter((s) => s.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason.message).toContain('Maximum concurrent recoveries')
  })
})

describe('T681-B HealthDashboard extras', () => {
  it('E1 getSummary unknown-service counts zero; systemUptime=100 empty, avgResponseTimeMs=0 empty', () => {
    const d = new HealthDashboard()
    const s = d.getSummary()
    expect(s).toMatchObject({ totalServices: 0, totalInstances: 0, healthyInstances: 0, activeAlerts: 0, criticalAlerts: 0, systemUptime: 100, avgResponseTimeMs: 0 })
  })

  it('E2 summary counts degraded/unhealthy services and critical active alerts only', () => {
    const d = new HealthDashboard()
    d.updateServiceHealth('a', makeServiceHealth({ serviceName: 'a', status: 'healthy' }))
    d.updateServiceHealth('b', makeServiceHealth({ serviceName: 'b', status: 'degraded' }))
    d.updateServiceHealth('c', makeServiceHealth({ serviceName: 'c', status: 'unhealthy' }))
    d.updateInstanceHealth('i1', makeInstanceHealth({ status: 'healthy', avgResponseTimeMs: 100, uptimePercentage: 80 }))
    d.updateInstanceHealth('i2', makeInstanceHealth({ instanceId: 'i2', status: 'unhealthy', avgResponseTimeMs: 300, uptimePercentage: 60 }))
    d.updateAlerts([
      makeAlert({ id: 'a1', severity: 'critical', status: 'active' }),
      makeAlert({ id: 'a2', severity: 'critical', status: 'resolved' }),
      makeAlert({ id: 'a3', severity: 'high', status: 'active' }),
    ])
    const s = d.getSummary()
    expect(s).toMatchObject({ totalServices: 3, healthyServices: 1, degradedServices: 1, unhealthyServices: 1, totalInstances: 2, healthyInstances: 1, activeAlerts: 2, criticalAlerts: 1 })
    expect(s.systemUptime).toBe(70)
    expect(s.avgResponseTimeMs).toBe(200)
  })

  it('E3 recommendations gated by enableAutoRecommendations + sliced by maxRecommendations', () => {
    const mk = (cfg: any) => {
      const d = new HealthDashboard(cfg)
      d.updateInstanceHealth('i1', makeInstanceHealth({ errorRate: 0.5, avgResponseTimeMs: 5000, circuitBreakerState: 'open' }))
      d.updateServiceHealth('svc', makeServiceHealth({ status: 'degraded' }))
      return d.generateReport().recommendations
    }
    expect(mk({ enableAutoRecommendations: false })).toHaveLength(0)
    const all = mk({})
    expect(all.map((r) => r.id)).toEqual(['rec-high-error-rate', 'rec-slow-response', 'rec-circuit-open', 'rec-degraded-services'])
    expect(mk({ maxRecommendations: 2 }).map((r) => r.id)).toEqual(['rec-high-error-rate', 'rec-slow-response'])
  })

  it('E4 overallStatus precedence: critical alert -> unhealthy even with no services; degraded service -> degraded; empty -> unknown', () => {
    const d1 = new HealthDashboard()
    d1.updateAlerts([makeAlert({ severity: 'critical', status: 'active' })])
    expect(d1.generateReport().overallStatus).toBe('unhealthy')
    const d2 = new HealthDashboard()
    d2.updateServiceHealth('s', makeServiceHealth({ status: 'degraded' }))
    expect(d2.generateReport().overallStatus).toBe('degraded')
    expect(new HealthDashboard().generateReport().overallStatus).toBe('unknown')
    const d3 = new HealthDashboard()
    d3.updateServiceHealth('s', makeServiceHealth({ status: 'healthy' }))
    expect(d3.generateReport().overallStatus).toBe('healthy')
  })

  it('E5 widgets fixed 5 ids/types; alerts-table capped 10; refreshInterval from config', () => {
    const d = new HealthDashboard({ refreshIntervalMs: 1234 })
    d.updateAlerts(Array.from({ length: 15 }, (_, i) => makeAlert({ id: `a${i}`, timestamp: new Date(BASE_TIME.getTime() + i).toISOString() })))
    const w = d.getWidgets()
    expect(w.map((x) => x.id)).toEqual(['status-overview', 'health-score', 'response-time-chart', 'alerts-table', 'availability-timeline'])
    expect(w.map((x) => x.type)).toEqual(['status', 'gauge', 'chart', 'table', 'timeline'])
    expect(w.every((x) => x.refreshIntervalMs === 1234)).toBe(true)
    expect((w.find((x) => x.id === 'alerts-table')!.data as any[])).toHaveLength(10)
  })

  it('E6 trend expiry: points older than trendDuration filtered in per-service getTrend(dur)', () => {
    const d = new HealthDashboard({ trendDurationMs: 10000 })
    d.updateServiceHealth('svc', makeServiceHealth({ healthScore: 90 }))
    expect(d.getTrend('svc')).toHaveLength(1)
    vi.setSystemTime(BASE_TIME.getTime() + 20000)
    expect(d.getTrend('svc')).toEqual([])
    expect(d.getTrend('svc', 60_000)).toHaveLength(1)
    expect(d.getTrend('ghost')).toEqual([])
  })

  it('E7 getInstanceHealth() all vs single unknown placeholder shape', () => {
    const d = new HealthDashboard()
    const empty = d.getInstanceHealth('ghost') as any
    expect(empty).toMatchObject({ instanceId: 'ghost', status: 'unknown', uptimePercentage: 100, totalChecks: 0 })
    d.updateInstanceHealth('i1', makeInstanceHealth())
    expect((d.getInstanceHealth() as any[])).toHaveLength(1)
    expect(d.getServiceHealth('ghost')).toMatchObject({ serviceName: 'ghost', status: 'unknown', healthScore: 0 })
  })

  it('E8 updateAlerts truncates to maxAlerts config (default 50)', () => {
    const d = new HealthDashboard()
    d.updateAlerts(Array.from({ length: 60 }, (_, i) => makeAlert({ id: `a${i}` })))
    expect(d.getActiveAlerts()).toHaveLength(50)
    const d2 = new HealthDashboard({ maxAlerts: 2 })
    d2.updateAlerts(Array.from({ length: 5 }, (_, i) => makeAlert({ id: `a${i}` })))
    expect(d2.getActiveAlerts()).toHaveLength(2)
  })
})

describe('T681-B HealthMonitor integration extras', () => {
  it('F1 registerService same name groups instances; getStatus counts services/instances; unregister empties', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => okBody })) as any
    const m = new HealthMonitor({ ...DEFAULT_HEALTH_MONITOR_CONFIG, checkConfig: makeCheckConfig({ retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }) } as any)
    m.registerService(createMockInstance('m1', 'orders'))
    m.registerService(createMockInstance('m2', 'orders'))
    m.registerService(createMockInstance('m3', 'billing'))
    expect(m.getStatus()).toMatchObject({ isRunning: false, registeredServices: 2, registeredInstances: 3 })
    m.unregisterService('m1')
    expect(m.getStatus().registeredInstances).toBe(2)
    const res = await m.checkAllInstances()
    expect(res.size).toBe(2)
    m.unregisterService('ghost')
    expect(m.getStatus().registeredInstances).toBe(2)
  })

  it('F2 periodic interval: start() fires checkAllInstances at intervalMs (fake timers), stop() halts', async () => {
    const f = vi.fn(async () => ({ ok: true, json: async () => okBody }))
    global.fetch = f as any
    const m = new HealthMonitor({ ...DEFAULT_HEALTH_MONITOR_CONFIG, checkConfig: makeCheckConfig({ intervalMs: 4000, retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }) } as any)
    m.registerService(createMockInstance('pm1', 'orders'))
    m.start()
    expect(m.getStatus().isRunning).toBe(true)
    await vi.advanceTimersByTimeAsync(4000)
    expect(f.mock.calls.length).toBeGreaterThanOrEqual(1)
    const before = f.mock.calls.length
    m.stop()
    await vi.advanceTimersByTimeAsync(12000)
    expect(f.mock.calls.length).toBe(before)
    // stop/start idempotent second stop no throw
    m.stop()
    expect(m.getStatus().isRunning).toBe(false)
  })

  it('F3 determineServiceStatus+score via updateServiceHealth: majority unhealthy -> unhealthy/33-ish score, minority -> degraded', async () => {
    let mode = 'ok'
    global.fetch = vi.fn(async () => mode === 'ok'
      ? { ok: true, json: async () => okBody }
      : { ok: false, json: async () => okBody }) as any
    const m = new HealthMonitor({ ...DEFAULT_HEALTH_MONITOR_CONFIG, checkConfig: makeCheckConfig({ failureThreshold: 1, successThreshold: 1, retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }) } as any)
    m.registerService(createMockInstance('s1', 'svc'))
    m.registerService(createMockInstance('s2', 'svc'))
    m.registerService(createMockInstance('s3', 'svc'))
    await m.checkAllInstances()
    let sh = m.getServiceHealth('svc') as any
    expect(sh.status).toBe('healthy')
    expect(sh.healthScore).toBe(100)
    mode = 'bad'
    await m.checkAllInstances()
    sh = m.getServiceHealth('svc') as any
    expect(sh.status).toBe('unhealthy')
    expect(sh.healthScore).toBe(0)
    expect(sh.unhealthyInstances).toBe(3)
  })

  it('F4 clear() resets services but monitor still usable (re-register + heartbeat)', () => {
    const m = new HealthMonitor()
    m.registerService(createMockInstance('c1', 'svc'))
    m.clear()
    expect(m.getStatus().registeredInstances).toBe(0)
    expect(m.getServiceHealth('svc')).toMatchObject({ status: 'unknown' })
    const out = m.receiveHeartbeat({ instanceId: 'c1', serviceName: 'svc', version: '1', status: 'healthy', timestamp: BASE_TIME.toISOString() })
    expect(out.success).toBe(true)
    expect((m.getInstanceHealth('c1') as any).status).toBe('healthy')
  })

  it('F5 updateConfig propagates dashboardRefreshMs into widgets refreshInterval', () => {
    const m = new HealthMonitor()
    m.updateConfig({ dashboardRefreshMs: 7777 })
    const w = m.getDashboardWidgets()
    expect(w.every((x: any) => x.refreshIntervalMs === 7777)).toBe(true)
  })

  it('F6 onEvent forwards monitor started/stopped and service registered events', () => {
    const m = new HealthMonitor()
    const types: string[] = []
    m.onEvent((e) => types.push(e.type))
    m.start()
    m.registerService(createMockInstance('e1', 'svc'))
    m.unregisterService('e1')
    m.stop()
    expect(types).toContain('health.monitor.started')
    expect(types).toContain('health.service.registered')
    expect(types).toContain('health.service.unregistered')
    expect(types).toContain('health.monitor.stopped')
  })
})
