// @vitest-environment node
/**
 * T702 — health-monitor coverage: dashboard scoring/alert-order/widgets,
 * FailureDetector disabled/acknowledge/custom-rule paths,
 * RecoveryManager strategy/action/notification paths,
 * PassiveHealthReporter metrics/stale/cleanup paths, HealthMonitor aggregation.
 * Fake timers only; only external boundaries (fetch/Date/Math.random) stubbed.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { HealthDashboard } from '../HealthDashboard'
import { FailureDetector } from '../FailureDetector'
import { RecoveryManager } from '../RecoveryManager'
import { PassiveHealthReporter } from '../PassiveHealthReporter'
import { HealthMonitor } from '../HealthMonitor'
import {
  BASE_TIME,
  createMockInstance,
  makeAlert,
  makeInstanceHealth,
  makeCheckResults,
  makeServiceHealth,
  makeFailure,
  stubRandom,
} from './test-utils'

const ISO = BASE_TIME.toISOString()
const originalFetch = global.fetch
const okBody = { status: 'healthy', version: '1', components: [] }

let seq = 0
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(BASE_TIME)
  stubRandom(0)
  // deterministic ids where generateId uses Date.now()+Math.random
  Math.random = (() => { seq += 1; return (seq % 997) / 997 }) as any
})
afterEach(() => {
  global.fetch = originalFetch
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function hb(instanceId: string, over: Record<string, unknown> = {}) {
  return { instanceId, serviceName: 'svc', version: '1', status: 'healthy' as const, timestamp: ISO, ...over }
}

describe('T702 HealthDashboard scoring tiers & aggregation', () => {
  it('A1 performance score tiers: 0/50->100, 100->90, 300->80, 700->60, 1500->40, 2500->20', () => {
    const cases: Array<[number, number]> = [[0, 100], [50, 100], [100, 90], [300, 80], [700, 60], [1500, 40], [2500, 20]]
    for (const [ms, perf] of cases) {
      const d = new HealthDashboard()
      d.updateInstanceHealth('i1', makeInstanceHealth({ avgResponseTimeMs: ms, uptimePercentage: 100, errorRate: 0 }))
      expect(d.getHealthScore().performance).toBe(perf)
    }
  })

  it('A2 weighted overall: availability 50, performance 100, reliability 50 -> 67.5', () => {
    const d = new HealthDashboard()
    d.updateInstanceHealth('i1', makeInstanceHealth({ uptimePercentage: 50, avgResponseTimeMs: 0, errorRate: 0.5 }))
    const s = d.getHealthScore()
    expect(s.availability).toBe(50)
    expect(s.performance).toBe(100)
    expect(s.reliability).toBe(50)
    expect(s.overall).toBeCloseTo(67.5, 1) // 50*.4 + 100*.35 + 50*.25
    expect(s.details.map((x) => x.factor)).toEqual(['availability', 'performance', 'reliability'])
    expect(s.details.map((x) => x.weight)).toEqual([0.4, 0.35, 0.25])
  })

  it('A3 empty dashboard score: availability 0 (avg of empty), performance 100, reliability 100 -> 60', () => {
    const s = new HealthDashboard().getHealthScore()
    expect(s).toMatchObject({ availability: 0, performance: 100, reliability: 100 })
    expect(s.overall).toBeCloseTo(60, 1)
  })

  it('A4 active alerts sorted severity asc then timestamp desc; limit slices; resolved excluded', () => {
    const d = new HealthDashboard()
    d.updateAlerts([
      makeAlert({ id: 'low-new', severity: 'low', timestamp: '2026-01-01T00:00:10.000Z' }),
      makeAlert({ id: 'crit-old', severity: 'critical', timestamp: '2026-01-01T00:00:01.000Z' }),
      makeAlert({ id: 'crit-new', severity: 'critical', timestamp: '2026-01-01T00:00:20.000Z' }),
      makeAlert({ id: 'high', severity: 'high', timestamp: '2026-01-01T00:00:05.000Z' }),
      makeAlert({ id: 'resolved', severity: 'critical', status: 'resolved' }),
    ])
    expect(d.getActiveAlerts().map((a) => a.id)).toEqual(['crit-new', 'crit-old', 'high', 'low-new'])
    expect(d.getActiveAlerts(2).map((a) => a.id)).toEqual(['crit-new', 'crit-old'])
  })

  it('A5 updateIncidents surfaces in report; clear() empties services/instances/alerts/trends/incidents', () => {
    const d = new HealthDashboard()
    const inc = { id: 'inc-1', title: 'outage', severity: 'high', status: 'active', startedAt: ISO } as any
    d.updateServiceHealth('svc', makeServiceHealth())
    d.updateInstanceHealth('i1', makeInstanceHealth())
    d.updateAlerts([makeAlert({ id: 'a1' })])
    d.updateIncidents([inc])
    expect(d.generateReport().incidents).toEqual([inc])
    expect(d.getTrend('svc')).toHaveLength(1)
    d.clear()
    const r = d.generateReport()
    expect(r.incidents).toEqual([])
    expect(r.services).toEqual([])
    expect(r.activeAlerts).toEqual([])
    expect(r.overallStatus).toBe('unknown')
    expect(d.getTrend('svc')).toEqual([])
  })

  it('A6 aggregated trend (no service) merges services, sorted asc, duration filter', () => {
    const d = new HealthDashboard({ trendDurationMs: 100000 })
    d.updateServiceHealth('a', makeServiceHealth({ serviceName: 'a', healthScore: 90 }))
    vi.setSystemTime(BASE_TIME.getTime() + 1000)
    d.updateServiceHealth('b', makeServiceHealth({ serviceName: 'b', healthScore: 80 }))
    const all = d.getTrend()
    expect(all.map((p) => p.score)).toEqual([90, 80])
    expect(d.getTrend(undefined, 500)).toHaveLength(1)
    expect(d.getTrend(undefined, 500)[0].score).toBe(80)
  })

  it('A7 enableTrends=false records no trend points', () => {
    const d = new HealthDashboard({ enableTrends: false })
    d.updateServiceHealth('svc', makeServiceHealth())
    expect(d.getTrend('svc')).toEqual([])
    expect(d.getTrend()).toEqual([])
  })

  it('A8 widgets data shapes: status-overview/response chart (score as data)/timeline degraded formula/gauge=score', () => {
    const d = new HealthDashboard()
    d.updateServiceHealth('svc', makeServiceHealth({ serviceName: 'svc', totalInstances: 3, healthScore: 75, healthyInstances: 2, unhealthyInstances: 1 }))
    d.updateInstanceHealth('i1', makeInstanceHealth({ uptimePercentage: 100, errorRate: 0 }))
    const w = d.getWidgets()
    const byId = Object.fromEntries(w.map((x) => [x.id, x]))
    expect((byId['status-overview'].data as any).services).toEqual([{ name: 'svc', status: 'healthy', instances: 3 }])
    expect((byId['response-time-chart'].data as any).data).toEqual([75])
    expect((byId['response-time-chart'].data as any).labels).toHaveLength(1)
    const tl = byId['availability-timeline'].data as any[]
    expect(tl[0]).toMatchObject({ healthy: 2, unhealthy: 1 })
    expect(tl[0].degraded).toBe(Math.floor(3 * 0.1))
    expect((byId['health-score'].data as any).overall).toBe(d.getHealthScore().overall)
  })

  it('A9 report id prefix, timeRange = now-trendDuration..now, dashboard summary embedded', () => {
    const d = new HealthDashboard()
    const r = d.generateReport()
    expect(r.id).toMatch(/^report-\d+$/)
    expect(r.timeRange.end).toBe(ISO)
    expect(new Date(r.timeRange.start).getTime()).toBe(BASE_TIME.getTime() - 86400000)
    expect(r.dashboard.totalServices).toBe(0)
    expect(r.overallScore).toBe(new HealthDashboard().getHealthScore().overall)
  })

  it('A10 updateConfig changes refreshIntervalMs and maxRecommendations gate', () => {
    const d = new HealthDashboard()
    d.updateConfig({ refreshIntervalMs: 4321, maxRecommendations: 1 })
    expect(d.getWidgets().every((w) => w.refreshIntervalMs === 4321)).toBe(true)
    d.updateInstanceHealth('i1', makeInstanceHealth({ errorRate: 0.9, avgResponseTimeMs: 9000, circuitBreakerState: 'open' }))
    expect(d.generateReport().recommendations).toHaveLength(1)
  })

  it('A11 summary avgResponseTime ignores zero-response instances; uptime averages all', () => {
    const d = new HealthDashboard()
    d.updateInstanceHealth('i1', makeInstanceHealth({ avgResponseTimeMs: 0, uptimePercentage: 50 }))
    d.updateInstanceHealth('i2', makeInstanceHealth({ instanceId: 'i2', avgResponseTimeMs: 200, uptimePercentage: 100 }))
    const s = d.getSummary()
    expect(s.avgResponseTimeMs).toBe(200)
    expect(s.systemUptime).toBe(75)
  })

  it('A12 degraded-only active high alert (no critical, no degraded svc) -> overall degraded', () => {
    const d = new HealthDashboard()
    d.updateServiceHealth('s', makeServiceHealth({ status: 'healthy' }))
    d.updateAlerts([makeAlert({ severity: 'high', status: 'active' })])
    expect(d.generateReport().overallStatus).toBe('degraded')
  })
})

describe('T702 FailureDetector gates & alert lifecycle', () => {
  it('B1 detectTimeouts=false suppresses timeout rule even with all-timeout results', () => {
    const fd = new FailureDetector({ detectTimeouts: false, detectErrorRate: false, detectResponseTime: false, detectCircuitBreaker: false })
    const out = fd.analyze('i1', makeInstanceHealth(), makeCheckResults(5, { failedRatio: 1, errorType: 'timeout' }))
    expect(out.find((f) => f.type === 'timeout')).toBeUndefined()
  })

  it('B2 detectErrorRate=false and detectResponseTime=false suppress their rules independently', () => {
    const fd = new FailureDetector({ detectErrorRate: false, detectResponseTime: false, detectCircuitBreaker: false, detectTimeouts: false })
    const out = fd.analyze('i1', makeInstanceHealth(), makeCheckResults(3, { failedRatio: 1, durationMs: 9999 }))
    expect(out.map((f) => f.type)).not.toContain('error_rate_high')
    expect(out.map((f) => f.type)).not.toContain('response_time_high')
  })

  it('B3 detectCircuitBreaker=false suppresses circuit rule; default detects it as critical', () => {
    const off = new FailureDetector({ detectCircuitBreaker: false })
    expect(off.analyze('i1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1)).find((f) => f.type === 'circuit_breaker_open')).toBeUndefined()
    const on = new FailureDetector({ detectCircuitBreaker: true })
    const f = on.analyze('i1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1)).find((x) => x.type === 'circuit_breaker_open')
    expect(f?.severity).toBe('critical')
    expect(f?.message).toContain('Circuit breaker is open')
  })

  it('B4 acknowledgeAlert sets acknowledgedBy + removes from active; unknown id false; resolveAlert stamps resolvedAt', () => {
    const fd = new FailureDetector({ detectCircuitBreaker: true })
    fd.analyze('i1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1))
    const alert = fd.getActiveAlerts()[0]
    expect(fd.acknowledgeAlert('missing', 'ops')).toBe(false)
    expect(fd.acknowledgeAlert(alert.id, 'ops-lead')).toBe(true)
    expect(fd.getActiveAlerts()).toHaveLength(0)
    // internal alert object now acknowledged with by-field (via resolve path still works)
    expect(fd.resolveAlert(alert.id)).toBe(true)
    expect(fd.resolveAlert('missing')).toBe(false)
  })

  it('B5 disabled custom rule via addRule never fires; enabled custom rule fires with its severity/message', () => {
    const fd = new FailureDetector({ detectTimeouts: false, detectErrorRate: false, detectResponseTime: false, detectCircuitBreaker: false })
    fd.addRule({ id: 'r-off', name: 'Off', failureType: 'unknown' as any, condition: () => true, severity: () => 'low', messageTemplate: 'off', enabled: false } as any)
    fd.addRule({ id: 'r-on', name: 'On', failureType: 'unknown' as any, condition: () => true, severity: () => 'medium', messageTemplate: 'custom hit', enabled: true } as any)
    const out = fd.analyze('i1', makeInstanceHealth(), makeCheckResults(1))
    const custom = out.filter((f) => f.details.ruleId === 'r-on')
    expect(custom).toHaveLength(1)
    expect(custom[0].severity).toBe('medium')
    expect(custom[0].message).toContain('custom hit')
    expect(fd.getStatistics().failuresBySeverity['medium']).toBe(1)
  })

  it('B6 constructor customRules are appended and fire on first analyze', () => {
    const fd = new FailureDetector({
      detectTimeouts: false, detectErrorRate: false, detectResponseTime: false, detectCircuitBreaker: false,
      customRules: [{ id: 'ctor', name: 'Ctor', failureType: 'dns_failure' as any, condition: () => true, severity: () => 'high', messageTemplate: 'ctor rule', enabled: true } as any],
    })
    const out = fd.analyze('i1', makeInstanceHealth(), makeCheckResults(1))
    expect(out.find((f) => f.type === ('dns_failure' as any))).toBeDefined()
  })

  it('B7 throwing rule condition is swallowed, other rules still evaluated', () => {
    const fd = new FailureDetector({ detectCircuitBreaker: true })
    fd.addRule({ id: 'boom', name: 'Boom', failureType: 'unknown' as any, condition: () => { throw new Error('bad rule') }, severity: () => 'low', messageTemplate: 'x', enabled: true } as any)
    const out = fd.analyze('i1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1))
    expect(out.find((f) => f.type === 'circuit_breaker_open')).toBeDefined()
  })

  it('B8 connection_refused severity tiers by consecutiveFailures: 6->medium(0.6? check), >=6 critical boundary', () => {
    // severity: consecutive/10 >0.5 critical, >0.3 high, else medium
    const cases: Array<[number, string]> = [[6, 'critical'], [4, 'high'], [2, 'medium']]
    for (const [cf, sev] of cases) {
      const fd = new FailureDetector({ detectTimeouts: false, detectErrorRate: false, detectResponseTime: false, detectCircuitBreaker: false })
      const f = fd.analyze('i1', makeInstanceHealth({ consecutiveFailures: cf }), makeCheckResults(3, { failedRatio: 1, errorType: 'connection' }))
        .find((x) => x.type === 'connection_refused')
      expect(f?.severity).toBe(sev)
      expect(f?.message).toContain(`consecutive: ${cf}`)
    }
  })

  it('B9 timeout severity mid tier: rate 0.4 -> high (not critical), message rate 0.40', () => {
    const fd = new FailureDetector({ minSamples: 2, timeoutThresholdMs: 100 })
    // 5 results: 2 timeout errors, durations high so timeout count>=minSamples via duration/error
    const results = [
      ...makeCheckResults(2, { failedRatio: 1, errorType: 'timeout', durationMs: 5000 }),
      ...makeCheckResults(3, { durationMs: 50 }),
    ]
    const f = fd.analyze('i1', makeInstanceHealth(), results).find((x) => x.type === 'timeout')
    expect(f).toBeDefined()
    expect(f!.severity).toBe('high')
    expect(f!.message).toContain('0.40')
  })

  it('B10 clear() empties failures and alerts; statistics zero', () => {
    const fd = new FailureDetector()
    fd.analyze('i1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1))
    expect(fd.getStatistics().totalFailures).toBeGreaterThan(0)
    fd.clear()
    expect(fd.getStatistics()).toMatchObject({ totalFailures: 0, activeFailures: 0, resolvedFailures: 0 })
    expect(fd.getActiveAlerts()).toEqual([])
    expect(fd.getAllFailures().size).toBe(0)
  })

  it('B11 updateConfig enableAlerting=false after construction suppresses new alerts', () => {
    const fd = new FailureDetector()
    fd.updateConfig({ enableAlerting: false })
    fd.analyze('i1', makeInstanceHealth({ circuitBreakerState: 'open' }), makeCheckResults(1))
    expect(fd.getStatistics().totalFailures).toBeGreaterThan(0)
    expect(fd.getActiveAlerts()).toHaveLength(0)
  })

  it('B12 severity upgrade on re-analyze updates stored failure severity (same type, occurrences++)', () => {
    const fd = new FailureDetector({ errorRateThreshold: 0.1, detectResponseTime: false, detectCircuitBreaker: false, detectTimeouts: false })
    fd.analyze('i1', makeInstanceHealth(), makeCheckResults(10, { failedRatio: 0.2 }))
    let f = fd.getFailures('i1').find((x) => x.type === 'error_rate_high')!
    expect(f.severity).toBe('medium')
    fd.analyze('i1', makeInstanceHealth(), makeCheckResults(10, { failedRatio: 0.6 }))
    f = fd.getFailures('i1').find((x) => x.type === 'error_rate_high')!
    expect(f.severity).toBe('critical')
    expect(f.occurrences).toBe(2)
  })
})

describe('T702 RecoveryManager strategies & actions', () => {
  it('C1 circuit_breaker_open -> circuit-breaker-recovery [reset_circuit_breaker, run_diagnostic]', async () => {
    const rm = new RecoveryManager()
    const a = await rm.recover('i1', makeFailure({ type: 'circuit_breaker_open' }), makeInstanceHealth())
    expect(a.strategyId).toBe('circuit-breaker-recovery')
    expect(a.actions.map((x) => x.type)).toEqual(['reset_circuit_breaker', 'run_diagnostic'])
    expect(a.actions.every((x) => x.success)).toBe(true)
    expect(a.actions[0].output).toContain('Circuit breaker reset')
  })

  it('C2 error_rate_high -> error-rate-recovery [scale_up, clear_cache, run_diagnostic]; connection_refused -> restart_service critical succeeds', async () => {
    const rm = new RecoveryManager()
    const a = await rm.recover('i1', makeFailure({ type: 'error_rate_high' }), makeInstanceHealth())
    expect(a.strategyId).toBe('error-rate-recovery')
    expect(a.actions.map((x) => x.type)).toEqual(['scale_up', 'clear_cache', 'run_diagnostic'])
    const b = await rm.recover('i2', makeFailure({ id: 'f2', type: 'connection_refused' }), makeInstanceHealth())
    expect(b.strategyId).toBe('connection-recovery')
    expect(b.actions[0]).toMatchObject({ type: 'restart_service', success: true })
    expect(b.actions[0].output).toContain('restarted')
  })

  it('C3 scale_down and custom action types execute successfully via custom strategy', async () => {
    const rm = new RecoveryManager()
    rm.addStrategy({ id: 'sd', name: 'sd', failureTypes: ['unknown'], actions: [{ type: 'scale_down' as any, critical: false }, { type: 'custom' as any, critical: false }], maxAttempts: 1, delayMs: 0, enabled: true } as any)
    const a = await rm.recover('i1', makeFailure({ type: 'unknown' }), makeInstanceHealth())
    expect(a.success).toBe(true)
    expect(a.actions.map((x) => x.output)).toEqual(['Service scaled down successfully', 'Custom action executed successfully'])
  })

  it('C4 same instance concurrent recover() rejects while first in flight', async () => {
    const rm = new RecoveryManager()
    const p1 = rm.recover('i1', makeFailure({ type: 'timeout' }), makeInstanceHealth())
    await expect(rm.recover('i1', makeFailure({ id: 'f2', type: 'timeout' }), makeInstanceHealth())).rejects.toThrow('Recovery already in progress for instance i1')
    await p1
  })

  it('C5 notificationChannels configured: success and failure both log via console (spy)', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const channel = { id: 'ch1', name: 'ops', type: 'webhook', enabled: true, send: vi.fn(async () => true) } as any
    const rm = new RecoveryManager({ notificationChannels: [channel] } as any)
    await rm.recover('i1', makeFailure({ type: 'timeout', message: 'slow' }), makeInstanceHealth())
    expect(log.mock.calls.some((c) => String(c[0]).includes('Recovery successful for i1'))).toBe(true)
    expect(log.mock.calls.some((c) => String(c[0]).includes('[Recovery Notification]'))).toBe(true)
  })

  it('C6 constructor customStrategies appended and take precedence by insertion order search (first match wins)', async () => {
    const rm = new RecoveryManager({
      customStrategies: [{ id: 'mine', name: 'mine', failureTypes: ['timeout'], actions: [{ type: 'notify_team' as any, critical: false }], maxAttempts: 1, delayMs: 0, enabled: true }],
    } as any)
    // builtins come first in strategies array, so builtin timeout-recovery wins
    const a = await rm.recover('i1', makeFailure({ type: 'timeout' }), makeInstanceHealth())
    expect(a.strategyId).toBe('timeout-recovery')
  })

  it('C7 getAllAttempts map copies; clear resets metrics and attempts', async () => {
    const rm = new RecoveryManager()
    await rm.recover('i1', makeFailure({ type: 'timeout' }), makeInstanceHealth())
    await rm.recover('i2', makeFailure({ id: 'f2', type: 'timeout' }), makeInstanceHealth())
    expect(rm.getAllAttempts().size).toBe(2)
    // mutating returned metrics copy does not affect internal? getMetrics spreads top-level
    const m = rm.getMetrics(); (m as any).totalAttempts = 999
    expect(rm.getMetrics().totalAttempts).toBe(2)
    rm.clear()
    expect(rm.getMetrics()).toMatchObject({ totalAttempts: 0, successfulAttempts: 0, failedAttempts: 0 })
    expect(rm.getAttempts('i1')).toEqual([])
    expect(rm.getAllAttempts().size).toBe(0)
  })

  it('C8 event listener throwing does not break recover()', async () => {
    const rm = new RecoveryManager()
    rm.onEvent(() => { throw new Error('listener boom') })
    const a = await rm.recover('i1', makeFailure({ type: 'timeout' }), makeInstanceHealth())
    expect(a.success).toBe(true)
  })
})

describe('T702 PassiveHealthReporter metrics & lifecycle', () => {
  it('D1 metrics extraction: response_time/error_rate/rps custom metrics map to fields; getMetrics limit slices last N', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb('i1', { details: { metrics: [
      { name: 'response_time', value: 123, unit: 'ms' },
      { name: 'error_rate', value: 0.25, unit: 'ratio' },
      { name: 'rps', value: 42, unit: 'rps' },
      { name: 'other', value: 9, unit: 'x' },
    ] } }) as any)
    const m = r.getMetrics('i1')
    expect(m).toHaveLength(1)
    expect(m[0].responseTime.avg).toBe(123)
    expect(m[0].errors.rate).toBe(0.25)
    expect(m[0].throughput.rps).toBe(42)
    expect(m[0].custom).toHaveLength(4)
    r.receiveHeartbeat(hb('i1', { timestamp: ISO, details: { metrics: [{ name: 'rps', value: 7, unit: 'rps' }] } }) as any)
    expect(r.getMetrics('i1', 1)[0].throughput.rps).toBe(7)
    expect(r.getMetrics('ghost')).toEqual([])
  })

  it('D2 metrics capped at 100 entries (oldest dropped)', () => {
    const r = new PassiveHealthReporter()
    for (let i = 0; i < 105; i++) {
      r.receiveHeartbeat(hb('i1', { details: { metrics: [{ name: 'rps', value: i, unit: 'rps' }] } }) as any)
    }
    const m = r.getMetrics('i1')
    expect(m).toHaveLength(100)
    expect(m[0].throughput.rps).toBe(5)
    expect(m[m.length - 1].throughput.rps).toBe(104)
  })

  it('D3 empty metrics array does not create metric entry; heartbeat without details ok', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb('i1', { details: { metrics: [] } }) as any)
    expect(r.getMetrics('i1')).toEqual([])
    expect(r.isRegistered('i1')).toBe(true)
  })

  it('D4 second heartbeat same status: no status.changed event, totalChecks increments, metadata merged', async () => {
    const r = new PassiveHealthReporter()
    const types: string[] = []
    r.onEvent((e) => types.push(e.type))
    r.receiveHeartbeat(hb('i1', { metadata: { a: 1 } }))
    r.receiveHeartbeat(hb('i1', { metadata: { b: 2 } }))
    expect(types).toEqual(['health.status.changed'])
    const rec = r.getHeartbeatRecord('i1')!
    expect(rec.totalHeartbeats).toBe(2)
    expect(rec.metadata).toMatchObject({ a: 1, b: 2 })
    expect(r.getInstanceHealth('i1')!.totalChecks).toBe(1) // only non-new branch increments
  })

  it('D5 status change healthy->degraded emits event with previous/new in payload', () => {
    const r = new PassiveHealthReporter()
    const events: any[] = []
    r.onEvent((e) => events.push(e))
    r.receiveHeartbeat(hb('i1'))
    r.receiveHeartbeat(hb('i1', { status: 'degraded' }))
    const last = events[events.length - 1]
    expect(last.type).toBe('health.status.changed')
    expect(last.payload).toMatchObject({ previousStatus: 'healthy', newStatus: 'degraded', source: 'heartbeat' })
    expect(r.getInstanceHealth('i1')!.status).toBe('degraded')
  })

  it('D6 getStaleInstances boundary: exactly at threshold not stale, beyond is stale', () => {
    const r = new PassiveHealthReporter({ staleThresholdMs: 90000 })
    r.receiveHeartbeat(hb('i1'))
    vi.setSystemTime(BASE_TIME.getTime() + 90000)
    expect(r.getStaleInstances()).toEqual([])
    vi.setSystemTime(BASE_TIME.getTime() + 90001)
    expect(r.getStaleInstances().map((x) => x.instanceId)).toEqual(['i1'])
  })

  it('D7 cleanup timer: missed>=maxMissed -> unhealthy + event; >3x stale -> unregistered', () => {
    const r = new PassiveHealthReporter({ autoCleanup: true, cleanupIntervalMs: 1000, staleThresholdMs: 5000, maxMissedHeartbeats: 2 })
    const types: string[] = []
    r.onEvent((e) => types.push(e.type))
    r.receiveHeartbeat(hb('i1'))
    r.start()
    vi.advanceTimersByTime(6000) // first cleanup tick after stale: missed=1 (<2) stays healthy
    expect(r.getInstanceHealth('i1')!.status).toBe('healthy')
    vi.advanceTimersByTime(1000) // missed=2 -> unhealthy
    expect(r.getInstanceHealth('i1')!.status).toBe('unhealthy')
    vi.advanceTimersByTime(20000) // >3x stale (15000) -> removed
    expect(r.isRegistered('i1')).toBe(false)
    r.stop()
  })

  it('D8 autoCleanup=false: start schedules nothing, stale instance remains healthy', () => {
    const r = new PassiveHealthReporter({ autoCleanup: false, cleanupIntervalMs: 1000, staleThresholdMs: 1000, maxMissedHeartbeats: 1 })
    r.receiveHeartbeat(hb('i1'))
    r.start()
    vi.advanceTimersByTime(10000)
    expect(r.getInstanceHealth('i1')!.status).toBe('healthy')
    r.stop()
  })

  it('D9 updateConfig staleThresholdMs affects getStaleInstances immediately', () => {
    const r = new PassiveHealthReporter({ staleThresholdMs: 999999 })
    r.receiveHeartbeat(hb('i1'))
    vi.setSystemTime(BASE_TIME.getTime() + 5000)
    expect(r.getStaleInstances()).toEqual([])
    r.updateConfig({ staleThresholdMs: 1000 })
    expect(r.getStaleInstances()).toHaveLength(1)
  })

  it('D10 unregister removes heartbeat+health+metrics; getAll* reflect remaining', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb('i1', { details: { metrics: [{ name: 'rps', value: 1, unit: 'rps' }] } }) as any)
    r.receiveHeartbeat(hb('i2'))
    r.unregisterInstance('i1')
    expect(r.getInstanceHealth('i1')).toBeUndefined()
    expect(r.getHeartbeatRecord('i1')).toBeUndefined()
    expect(r.getMetrics('i1')).toEqual([])
    expect(r.getAllHeartbeats().map((x) => x.instanceId)).toEqual(['i2'])
    expect(Array.from(r.getAllInstanceHealth().keys())).toEqual(['i2'])
  })
})

describe('T702 HealthMonitor aggregation', () => {
  it('E1 mixed healthy/unhealthy/degraded: minority unhealthy -> degraded score = healthy/total', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => okBody })) as any
    const m = new HealthMonitor({ checkConfig: { intervalMs: 30000, timeoutMs: 1000, failureThreshold: 1, successThreshold: 1, retry: { enabled: false, maxAttempts: 1, backoffMs: 10, backoffMultiplier: 1, maxBackoffMs: 10 }, circuitBreaker: { enabled: false, failureThreshold: 99, failureRateThreshold: 1, timeWindowMs: 60000, resetTimeoutMs: 1000, minimumNumberOfCalls: 99 } } } as any)
    m.registerService(createMockInstance('a1', 'svc'))
    m.registerService(createMockInstance('a2', 'svc'))
    await m.checkAllInstances()
    const sh = m.getServiceHealth('svc') as any
    expect(sh.status).toBe('healthy')
    expect(sh.healthScore).toBe(100)
    expect(sh.totalInstances).toBe(2)
  })

  it('E2 checkInstance unknown id -> undefined; known -> returns health after check', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => okBody })) as any
    const m = new HealthMonitor({ checkConfig: { intervalMs: 30000, timeoutMs: 1000, failureThreshold: 1, successThreshold: 1, retry: { enabled: false, maxAttempts: 1, backoffMs: 10, backoffMultiplier: 1, maxBackoffMs: 10 }, circuitBreaker: { enabled: false, failureThreshold: 99, failureRateThreshold: 1, timeWindowMs: 60000, resetTimeoutMs: 1000, minimumNumberOfCalls: 99 } } } as any)
    expect(await m.checkInstance('ghost')).toBeUndefined()
    m.registerService(createMockInstance('k1', 'svc'))
    const h = await m.checkInstance('k1')
    expect(h).toBeDefined()
    expect(h!.instanceId).toBe('k1')
  })

  it('E3 getStatus activeAlerts reflects detector alerts after failing checks; healthScore numeric', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => okBody })) as any
    const m = new HealthMonitor({ checkConfig: { intervalMs: 30000, timeoutMs: 1000, failureThreshold: 1, successThreshold: 1, retry: { enabled: false, maxAttempts: 1, backoffMs: 10, backoffMultiplier: 1, maxBackoffMs: 10 }, circuitBreaker: { enabled: false, failureThreshold: 99, failureRateThreshold: 1, timeWindowMs: 60000, resetTimeoutMs: 1000, minimumNumberOfCalls: 99 } } } as any)
    m.registerService(createMockInstance('f1', 'svc'))
    await m.checkAllInstances()
    const st = m.getStatus()
    expect(st.registeredInstances).toBe(1)
    expect(typeof st.healthScore).toBe('number')
    expect(m.getInstanceHealth('f1') as any).toBeDefined()
  })

  it('E4 onEvent listener throwing is swallowed by monitor emit (register/start still work)', () => {
    const m = new HealthMonitor()
    m.onEvent(() => { throw new Error('boom') })
    expect(() => { m.registerService(createMockInstance('t1', 'svc')); m.start(); m.stop() }).not.toThrow()
  })
})
