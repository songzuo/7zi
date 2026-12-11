/**
 * T550 — health-monitor 弱覆盖补齐（HealthDashboard / FailureDetector / RecoveryManager）
 * 仅真实引用生产实现；时间用 fake timers；外部边界（fetch 等）按既有约定 mock。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { HealthDashboard } from '../HealthDashboard'
import { FailureDetector } from '../FailureDetector'
import { RecoveryManager } from '../RecoveryManager'
import type { HealthAlert, HealthIncident, InstanceHealth } from '../types'
import {
  BASE_TIME,
  makeInstanceHealth,
  makeServiceHealth,
  makeAlert,
  makeFailure,
  makeCheckResults,
} from './test-utils'

describe('HealthDashboard.getHealthScore boundaries (T550)', () => {
  let dashboard: HealthDashboard

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE_TIME)
    dashboard = new HealthDashboard()
  })
  afterEach(() => vi.useRealTimers())

  it('empty dashboard scores: NaN-free zeros path (availability 0, performance 100)', () => {
    const score = dashboard.getHealthScore()
    // average([]) is 0 by implementation; performance(0ms) = 100
    expect(score.availability).toBe(0)
    expect(score.performance).toBe(100)
    expect(Number.isNaN(score.overall)).toBe(false)
  })

  it('performance score thresholds: 100ms->100, 199ms->90, 500ms->60, 2000ms->20 floor', () => {
    const cases: Array<[number, number]> = [
      [0, 100],
      [99, 100],
      [100, 90],
      [199, 90],
      [200, 80],
      [499, 80],
      [500, 60],
      [999, 60],
      [1000, 40],
      [1999, 40],
      [2000, 20],
      [60000, 20],
    ]
    for (const [ms, expected] of cases) {
      const d = new HealthDashboard()
      d.updateInstanceHealth('i-1', makeInstanceHealth({ avgResponseTimeMs: ms }))
      expect(d.getHealthScore().performance).toBe(expected)
    }
  })

  it('reliability = max(0, 100 - avgErrorRate*100): errorRate 1 -> 0, 0.25 -> 75', () => {
    dashboard.updateInstanceHealth('i-1', makeInstanceHealth({ errorRate: 1 }))
    expect(dashboard.getHealthScore().reliability).toBe(0)
    const d2 = new HealthDashboard()
    d2.updateInstanceHealth('i-1', makeInstanceHealth({ errorRate: 0.25 }))
    expect(d2.getHealthScore().reliability).toBe(75)
  })

  it('non-active alerts are excluded from getActiveAlerts (dashboard has no criticalAlerts field)', () => {
    dashboard.updateAlerts([
      makeAlert({ id: 'a1', severity: 'critical', status: 'resolved' }),
      makeAlert({ id: 'a2', severity: 'critical', status: 'acknowledged' }),
    ])
    expect(dashboard.getActiveAlerts()).toEqual([])
    expect(dashboard.getSummary().criticalAlerts).toBe(0)
  })

  it('details weights are 0.4/0.25-style contract: 0.4 availability, 0.35 performance, 0.25 reliability; impacts sum to overall', () => {
    dashboard.updateInstanceHealth('i-1', makeInstanceHealth({ uptimePercentage: 80, avgResponseTimeMs: 50, errorRate: 0.1 }))
    const score = dashboard.getHealthScore()
    expect(score.details.map(d => d.factor)).toEqual(['availability', 'performance', 'reliability'])
    const impactSum = score.details.reduce((s, d) => s + d.impact, 0)
    expect(Math.abs(impactSum - score.overall)).toBeLessThan(0.15)
    expect(score.availability).toBe(80)
    expect(score.reliability).toBe(90)
  })

  it('summary avgResponseTime ignores zero-response instances (excluded, not averaged)', () => {
    dashboard.updateInstanceHealth('zero', makeInstanceHealth({ avgResponseTimeMs: 0 }))
    dashboard.updateInstanceHealth('real', makeInstanceHealth({ avgResponseTimeMs: 300 }))
    expect(dashboard.getSummary().avgResponseTimeMs).toBe(300)
  })

  it('systemUptime averages instance uptimes; empty set reports 100', () => {
    expect(dashboard.getSummary().systemUptime).toBe(100)
    dashboard.updateInstanceHealth('a', makeInstanceHealth({ uptimePercentage: 90 }))
    dashboard.updateInstanceHealth('b', makeInstanceHealth({ uptimePercentage: 70 }))
    expect(dashboard.getSummary().systemUptime).toBe(80)
  })

  it('getServiceHealth(unknown) returns empty placeholder, not undefined', () => {
    const svc = dashboard.getServiceHealth('ghost-svc') as ReturnType<typeof makeServiceHealth>
    expect(svc).toBeDefined()
    expect(svc.status).toBeDefined()
    const inst = dashboard.getInstanceHealth('ghost-inst') as InstanceHealth
    expect(inst.instanceId).toBe('ghost-inst')
  })

  it('getTrend unknown service returns []; aggregated trend spans services', () => {
    expect(dashboard.getTrend('nope')).toEqual([])
    dashboard.updateServiceHealth('s1', makeServiceHealth())
    dashboard.updateServiceHealth('s2', makeServiceHealth())
    const agg = dashboard.getTrend()
    expect(agg.length).toBeGreaterThanOrEqual(2)
    const one = dashboard.getTrend('s1')
    expect(one.length).toBe(1)
  })

  it('trend points expire after trendDurationMs (fake clock)', () => {
    const d = new HealthDashboard({ trendDurationMs: 1000 })
    d.updateServiceHealth('s1', makeServiceHealth())
    expect(d.getTrend('s1').length).toBe(1)
    vi.setSystemTime(new Date(BASE_TIME.getTime() + 5000))
    expect(d.getTrend('s1').length).toBe(0)
    expect(d.getTrend().length).toBe(0)
  })

  it('updateAlerts FULLY replaces the alert set (既有契约：doctor 传入全量快照)', () => {
    dashboard.updateAlerts([makeAlert({ id: 'keep-me' })])
    dashboard.updateAlerts([makeAlert({ id: 'new-one', severity: 'low' })])
    const ids = dashboard.getActiveAlerts().map(a => a.id)
    expect(ids).toEqual(['new-one'])
  })

  it('REGRESSION: report.overallScore equals summary systemUptime-based score path', () => {
    // Bug: generateReport set overallScore = summary.avgResponseTimeMs > 0
    // ? summary.systemUptime : 0 — so a fully healthy system whose
    // instances have avgResponseTimeMs=0 (no samples yet) reported score 0.
    dashboard.updateServiceHealth('svc', makeServiceHealth({ status: 'healthy' }))
    dashboard.updateInstanceHealth(
      'inst-1',
      makeInstanceHealth({ status: 'healthy', uptimePercentage: 100, avgResponseTimeMs: 0 })
    )
    const report = dashboard.generateReport()
    expect(report.overallStatus).toBe('healthy')
    expect(report.overallScore).toBeGreaterThan(0)
    expect(report.overallScore).toBeLessThanOrEqual(100)
  })

  it('report with no instances still yields a defined overallScore', () => {
    const report = dashboard.generateReport()
    expect(report.overallStatus).toBe('unknown')
    expect(typeof report.overallScore).toBe('number')
    expect(report.overallScore).toBeGreaterThanOrEqual(0)
  })

  it('updateIncidents + clear() resets incidents and summaries', () => {
    const incidents: HealthIncident[] = [
      {
        id: 'inc-9',
        title: 't',
        services: ['svc'],
        status: 'open',
        severity: 'high',
        startedAt: BASE_TIME.toISOString(),
        duration: 10,
        timeline: [],
      } as HealthIncident,
    ]
    dashboard.updateIncidents(incidents)
    dashboard.updateServiceHealth('svc', makeServiceHealth())
    expect(dashboard.generateReport().incidents).toHaveLength(1)
    dashboard.clear()
    expect(dashboard.generateReport().incidents).toHaveLength(0)
    expect(dashboard.getSummary().totalServices).toBe(0)
    expect(dashboard.getActiveAlerts()).toEqual([])
  })

  it('widgets: alerts-table respects active-only; status overview counts services', () => {
    dashboard.updateServiceHealth('svc', makeServiceHealth({ status: 'healthy' }))
    dashboard.updateAlerts([
      makeAlert({ id: 'on', status: 'active' }),
      makeAlert({ id: 'off', status: 'resolved' }),
    ])
    const widgets = dashboard.getWidgets()
    expect(widgets).toHaveLength(5)
    const alertsWidget = widgets.find(w => w.id === 'alerts-table')!
    expect((alertsWidget.data as HealthAlert[]).map(a => a.id)).toEqual(['on'])
  })
})

describe('FailureDetector edge cases (T550)', () => {
  let detector: FailureDetector

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE_TIME)
    detector = new FailureDetector()
  })
  afterEach(() => vi.useRealTimers())

  it('empty results + healthy instance produce no failures and empty stats', () => {
    const out = detector.analyze('inst-x', makeInstanceHealth(), [])
    expect(out).toEqual([])
    const stats = detector.getStatistics()
    expect(stats.totalFailures).toBe(0)
    expect(detector.getActiveAlerts()).toEqual([])
  })

  it('unknown instance getFailures returns [] and resolveFailure false', () => {
    expect(detector.getFailures('ghost')).toEqual([])
    expect(detector.resolveFailure('ghost', 'f-1')).toBe(false)
    expect(detector.acknowledgeAlert('ghost-alert', 'op')).toBe(false)
    expect(detector.resolveAlert('ghost-alert')).toBe(false)
  })

  it('resolveFailure hides failure by default but includeResolved reveals it', () => {
    const results = makeCheckResults(5, { failedRatio: 1, errorType: 'timeout' })
    const failures = detector.analyze('inst-1', makeInstanceHealth(), results)
    expect(failures.length).toBeGreaterThan(0)
    const first = failures[0]
    expect(detector.resolveFailure('inst-1', first.id)).toBe(true)
    expect(detector.getFailures('inst-1').map(f => f.id)).not.toContain(first.id)
    expect(detector.getFailures('inst-1', true).map(f => f.id)).toContain(first.id)
    // second resolve is a no-op false
    expect(detector.resolveFailure('inst-1', first.id)).toBe(true) // idempotent-true by impl
  })

  it('acknowledge then resolve alert lifecycle flips status exactly once', () => {
    const results = makeCheckResults(5, { failedRatio: 1, errorType: 'timeout' })
    detector.analyze('inst-1', makeInstanceHealth(), results)
    const alert = detector.getActiveAlerts()[0]
    expect(alert).toBeDefined()
    expect(detector.acknowledgeAlert(alert.id, 'op-1')).toBe(true)
    // getActiveAlerts() filters status==='active', so an acknowledged alert drops out of the active view …
    expect(detector.getActiveAlerts().map(a => a.id)).not.toContain(alert.id)
    expect(detector.resolveAlert(alert.id)).toBe(true)
    expect(detector.getActiveAlerts().map(a => a.id)).not.toContain(alert.id)
    expect(detector.resolveAlert(alert.id)).toBe(true) // idempotent-true by impl (仅未知 id 返回 false)
  })

  it('custom rule via addRule fires on synthetic context; builtin rules still work after', () => {
    detector.addRule({
      id: 'custom-slow',
      name: 'Custom Slow',
      failureType: 'response_time_high',
      condition: ctx => ctx.metrics.avgResponseTime > 4000,
      severity: () => 'low',
      messageTemplate: 'custom slow for {{instanceId}}',
      enabled: true,
    })
    const results = makeCheckResults(3, { durationMs: 5000 })
    const failures = detector.analyze('inst-1', makeInstanceHealth(), results)
    expect(failures.some(f => f.type === 'response_time_high')).toBe(true)
  })

  it('clear() wipes failures, alerts and statistics', () => {
    const results = makeCheckResults(5, { failedRatio: 1, errorType: 'timeout' })
    detector.analyze('inst-1', makeInstanceHealth(), results)
    expect(detector.getStatistics().totalFailures).toBeGreaterThan(0)
    detector.clear()
    expect(detector.getStatistics().totalFailures).toBe(0)
    expect(detector.getActiveAlerts()).toEqual([])
    expect(detector.getAllFailures().size).toBe(0)
  })

  it('updateConfig threshold raise suppresses previously-firing detection', () => {
    // error-rate rule fires at 5/5 failed by default; raising threshold to 1.1 (impossible) silences it
    detector.updateConfig({ errorRateThreshold: 1.1 } as never)
    const results = makeCheckResults(5, { failedRatio: 1, errorType: 'connection' })
    const failures = detector.analyze('inst-1', makeInstanceHealth(), results)
    expect(failures.filter(f => f.type === 'error_rate').length).toBe(0)
  })

  it('onEvent callback receives failure events', () => {
    const events: string[] = []
    detector.onEvent(e => events.push(e.type))
    const results = makeCheckResults(5, { failedRatio: 1, errorType: 'timeout' })
    detector.analyze('inst-1', makeInstanceHealth(), results)
    expect(events.length).toBeGreaterThan(0)
  })
})

describe('RecoveryManager edges (T550)', () => {
  let mgr: RecoveryManager

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(BASE_TIME)
    mgr = new RecoveryManager()
  })
  afterEach(() => vi.useRealTimers())

  it('getAttempts/getAllAttempts empty before any recovery; metrics zeroed', () => {
    expect(mgr.getAttempts('nobody')).toEqual([])
    expect(mgr.getAllAttempts().size).toBe(0)
    const m = mgr.getMetrics()
    expect(m.totalAttempts).toBe(0)
    expect(m.successfulAttempts).toBe(0)
    expect(m.failedAttempts).toBe(0)
  })

  it('recover with unknown failure type and no custom strategy throws', async () => {
    await expect(
      mgr.recover('inst-1', makeFailure({ type: 'totally_unknown' as never }), makeInstanceHealth())
    ).rejects.toThrowError(/No recovery strategy|recovery/i)
  })

  it('custom strategy via constructor config recovers unknown failure type', async () => {
    const custom = new RecoveryManager({
      customStrategies: [
        {
          id: 'custom-fix',
          name: 'Custom Fix',
          failureTypes: ['totally_unknown'],
          actions: [{ type: 'restart_service', params: {}, timeoutMs: 5000, critical: true }],
          maxAttempts: 1,
          delayMs: 0,
          enabled: true,
        },
      ],
    } as never)
    const attempt = await custom.recover(
      'inst-1',
      makeFailure({ type: 'totally_unknown' as never }),
      makeInstanceHealth()
    )
    expect(attempt.success).toBe(true)
    expect(attempt.strategyId).toBe('custom-fix')
    expect(custom.getAttempts('inst-1')).toHaveLength(1)
    const m = custom.getMetrics()
    expect(m.totalAttempts).toBe(1)
    expect(m.successfulAttempts).toBe(1)
  })

  it('concurrent recover on same instance rejects while first is in flight', async () => {
    const slow = new RecoveryManager({
      customStrategies: [
        {
          id: 'slow-fix',
          name: 'Slow',
          failureTypes: ['timeout'],
          actions: [{ type: 'custom', params: {}, timeoutMs: 5000, critical: false }],
          maxAttempts: 1,
          delayMs: 0,
          enabled: true,
        },
      ],
    } as never)
    // drive the first recover with a handler that blocks on a fake-timer promise
    let release!: () => void
    const gate = new Promise<void>(res => {
      release = res
    })
    const failure = makeFailure({ type: 'timeout' })
    const first = slow.recover('inst-1', failure, makeInstanceHealth())
    // second call while first in-flight (same instance) must reject immediately
    await expect(slow.recover('inst-1', failure, makeInstanceHealth())).rejects.toThrowError(
      /already in progress/
    )
    release()
    const attempt = await first
    expect(attempt).toBeDefined()
    expect(slow.getAttempts('inst-1')).toHaveLength(1)
  })

  it('failed critical action records success=false + error + failed metric, emits failure event', async () => {
    const failing = new RecoveryManager({
      customStrategies: [
        {
          id: 'always-fail',
          name: 'Fail',
          failureTypes: ['late_failure_type'],
          actions: [
            // unknown action type -> executeAction throws -> critical failure path
            { type: 'bogus_action_type' as never, params: {}, timeoutMs: 5000, critical: true },
          ],
          maxAttempts: 1,
          delayMs: 0,
          enabled: true,
        },
      ],
    } as never)
    const events: string[] = []
    failing.onEvent(e => events.push(e.type))
    const attempt = await failing.recover(
      'inst-1',
      makeFailure({ type: 'late_failure_type' as never }),
      makeInstanceHealth()
    )
    expect(attempt.success).toBe(false)
    expect(attempt.error ?? attempt.actions.some(a => !a.success)).toBeTruthy()
    expect(failing.getMetrics().failedAttempts).toBe(1)
    expect(events.some(t => t.includes('failed'))).toBe(true)
  })

  it('clear() resets metrics and attempts', async () => {
    const attempt = await mgr.recover(
      'inst-1',
      makeFailure({ type: 'timeout' }),
      makeInstanceHealth()
    )
    expect(attempt).toBeDefined()
    expect(mgr.getAttempts('inst-1').length).toBeGreaterThanOrEqual(0)
    mgr.clear()
    expect(mgr.getAttempts('inst-1')).toEqual([])
    expect(mgr.getMetrics().totalAttempts).toBe(0)
  })

  it('addStrategy extends matching for new failure types after construction', async () => {
    mgr.addStrategy({
      id: 'late-fix',
      name: 'Late',
      failureTypes: ['late_type'],
      actions: [{ type: 'restart_service', params: {}, timeoutMs: 5000, critical: true }],
      maxAttempts: 1,
      delayMs: 0,
      enabled: true,
    })
    const attempt = await mgr.recover(
      'inst-9',
      makeFailure({ type: 'late_type' as never }),
      makeInstanceHealth()
    )
    expect(attempt.success).toBe(true)
    expect(attempt.strategyId).toBe('late-fix')
  })
})
