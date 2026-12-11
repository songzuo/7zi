/**
 * T817 — PerformanceAlertManager (alert-manager-enhanced.ts)
 *
 * Stubs ONLY:
 *  - `./performance.monitor`  (performanceCollector readings / subscriptions)
 *  - `./performance.config`   (ALERT_CONFIG constants)
 * All alert logic (rules, comparison, silence, lifecycle, callbacks, queue) runs real.
 *
 * Quirks locked (source-faithful, see T817_报告.md):
 *  Q1 `AlertRule.duration` is declared but NEVER read by checkRules -> no sustained-duration gate.
 *  Q2 No auto-resolve: value dropping below threshold does NOT clear the active alert.
 *  Q3 ruleId = `${metricName}_${level}_${threshold}` -> same triple silently overwrites.
 *  Q4 No reset/clear for rules; destroy() clears alerts/history/callbacks/queue but NOT rules/silenceUntil.
 *  Q5 Existing-alert path updates currentValue/lastNotifiedAt but does NOT re-fire callbacks
 *     and does NOT extend silence; warning->critical escalation block is an empty comment.
 *  Q6 getRules() exposes live rule objects (updateRule replaces the stored object).
 *  Q7 silencePeriod only set on NEW alert creation; during silence checkRules returns early
 *     (so currentValue is NOT updated while silenced).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

type MetricReading = { name: string; value: number; rating: string; timestamp: number; id: string }
const metricCallbacks: Array<(m: MetricReading) => void> = []
const alertCallbacks: Array<(a: unknown) => void> = []

vi.mock('../performance.monitor', () => ({
  performanceCollector: {
    onMetric: (cb: (m: MetricReading) => void) => {
      metricCallbacks.push(cb)
      return () => {
        const i = metricCallbacks.indexOf(cb)
        if (i >= 0) metricCallbacks.splice(i, 1)
      }
    },
    onAlert: (cb: (a: unknown) => void) => {
      alertCallbacks.push(cb)
      return () => {
        const i = alertCallbacks.indexOf(cb)
        if (i >= 0) alertCallbacks.splice(i, 1)
      }
    },
  },
}))

vi.mock('../performance.config', () => ({
  ALERT_CONFIG: {
    rules: { silencePeriod: { info: 1111, warning: 2222, critical: 3333 } },
    channels: {
      console: { enabled: true },
      sentry: { enabled: true },
      slack: { enabled: true },
      email: { enabled: false },
    },
  },
}))

import PerformanceAlertManager, { alertManager } from '../alert-manager-enhanced'
import type { AlertRule, ActiveAlert } from '../alert-manager-enhanced'

let seq = 0
/** Unique metricName per test isolates rules (no rule reset API — Q4). */
function uniqMetric(prefix = 'M') {
  seq += 1
  return `${prefix}${seq}_${Math.random().toString(36).slice(2, 7)}`
}

function makeRule(over: Partial<AlertRule> = {}): AlertRule {
  return {
    name: 'R',
    metricName: uniqMetric(),
    threshold: 100,
    comparison: 'gt',
    level: 'warning',
    enabled: true,
    ...over,
  }
}

/** Drive collector readings through the real initialize() subscription. */
function emit(name: string, value: number) {
  for (const cb of [...metricCallbacks]) cb({ name, value, rating: 'poor', timestamp: Date.now(), id: `m${seq}` })
}

function ruleIdOf(rule: AlertRule) {
  return `${rule.metricName}_${rule.level}_${rule.threshold}`
}

function findAlertFor(metric: string) {
  return realInstance.getActiveAlerts().find(a => a.rule.metricName === metric)
}

let warnSpy: ReturnType<typeof vi.spyOn>
let errorSpy: ReturnType<typeof vi.spyOn>
let realInstance: ReturnType<typeof PerformanceAlertManager.getInstance>

beforeEach(() => {
  vi.useFakeTimers()
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  // fresh singleton per test via private static (test-only access, source untouched)
  ;(PerformanceAlertManager as unknown as { instance?: unknown }).instance = undefined
  realInstance = PerformanceAlertManager.getInstance()
  metricCallbacks.length = 0
  alertCallbacks.length = 0
  realInstance.initialize()
})

afterEach(() => {
  try { realInstance.destroy() } catch { /* noop */ }
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------- singleton / registration
describe('singleton & default rules', () => {
  it('getInstance returns same instance; exported alertManager is a PerformanceAlertManager', () => {
    expect(PerformanceAlertManager.getInstance()).toBe(realInstance)
    expect(alertManager).toBeInstanceOf(Object)
    expect(typeof alertManager.getRules).toBe('function')
  })

  it('constructor registers 11 default rules with expected names/thresholds', () => {
    const rules = realInstance.getRules()
    expect(rules).toHaveLength(11)
    const byName = Object.fromEntries(rules.map(r => [r.name, r]))
    expect(byName['LCP Critical']).toMatchObject({ metricName: 'LCP', threshold: 4000, comparison: 'gt', level: 'critical', enabled: true })
    expect(byName['LCP Warning']).toMatchObject({ metricName: 'LCP', threshold: 2500, level: 'warning' })
    expect(byName['CLS Critical']).toMatchObject({ metricName: 'CLS', threshold: 0.25 })
    expect(byName['CLS Warning']).toMatchObject({ metricName: 'CLS', threshold: 0.1 })
    expect(byName['INP Critical']).toMatchObject({ metricName: 'INP', threshold: 500 })
    expect(byName['INP Warning']).toMatchObject({ metricName: 'INP', threshold: 200 })
    expect(byName['TTFB Warning']).toMatchObject({ metricName: 'TTFB', threshold: 800 })
    expect(byName['Memory Critical']).toMatchObject({ metricName: 'heapSize', threshold: 100 })
    expect(byName['Memory Warning']).toMatchObject({ metricName: 'heapSize', threshold: 50 })
    expect(byName['Long Task Critical']).toMatchObject({ metricName: 'longTask', threshold: 300 })
    expect(byName['Long Task Warning']).toMatchObject({ metricName: 'longTask', threshold: 100 })
  })

  it('default silencePeriods come from (mocked) ALERT_CONFIG', () => {
    const byName = Object.fromEntries(realInstance.getRules().map(r => [r.name, r]))
    expect(byName['LCP Critical'].silencePeriod).toBe(3333)
    expect(byName['LCP Warning'].silencePeriod).toBe(2222)
    // Q: channels config only consumed in queueNotification; values above prove config reached constructor
  })

  it('addRule registers and getRules exposes it; count grows by 1', () => {
    const before = realInstance.getRules().length
    const rule = makeRule({ name: 'Custom1' })
    realInstance.addRule(rule)
    expect(realInstance.getRules()).toHaveLength(before + 1)
    expect(realInstance.getRules().find(r => r.name === 'Custom1')).toMatchObject({ metricName: rule.metricName, threshold: 100 })
  })

  it('Q3: addRule with same metric_level_threshold overwrites instead of duplicating', () => {
    const base = makeRule()
    realInstance.addRule(base)
    const n1 = realInstance.getRules().length
    realInstance.addRule({ ...base, name: 'SameIdDifferentName' })
    expect(realInstance.getRules()).toHaveLength(n1) // no growth: ruleId collision
    expect(realInstance.getRules().find(r => r.metricName === base.metricName)?.name).toBe('SameIdDifferentName')
  })

  it('different threshold or level => distinct ruleIds, both registered', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    realInstance.addRule({ ...rule, name: 'OtherThreshold', threshold: 200 })
    realInstance.addRule({ ...rule, name: 'OtherLevel', level: 'critical' })
    const names = realInstance.getRules().filter(r => r.metricName === rule.metricName).map(r => r.name)
    expect(names).toEqual(expect.arrayContaining(['OtherThreshold', 'OtherLevel']))
    expect(names).toHaveLength(3)
  })
})

// ---------------------------------------------------------------- update/delete rule
describe('updateRule / deleteRule', () => {
  it('updateRule returns false for unknown ruleId', () => {
    expect(realInstance.updateRule('nonexistent_x_y', { threshold: 1 })).toBe(false)
  })

  it('updateRule merges partial updates and returns true', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    expect(realInstance.updateRule(ruleIdOf(rule), { threshold: 42, level: 'critical' })).toBe(true)
    const stored = realInstance.getRules().find(r => r.metricName === rule.metricName)!
    expect(stored.threshold).toBe(42)
    expect(stored.level).toBe('critical')
    expect(stored.comparison).toBe('gt') // untouched field preserved
  })

  it('deleteRule returns false for unknown id, true once, false again', () => {
    const rule = makeRule()
    expect(realInstance.deleteRule(ruleIdOf(rule))).toBe(false)
    realInstance.addRule(rule)
    expect(realInstance.deleteRule(ruleIdOf(rule))).toBe(true)
    expect(realInstance.getRules().find(r => r.metricName === rule.metricName)).toBeUndefined()
    expect(realInstance.deleteRule(ruleIdOf(rule))).toBe(false)
  })

  it('deleted rule no longer alerts on breaching readings', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    realInstance.deleteRule(ruleIdOf(rule))
    emit(rule.metricName, 9999)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
  })

  it('disabled rule (enabled:false) never alerts; re-enabled via updateRule alerts again', () => {
    const rule = makeRule({ enabled: false })
    realInstance.addRule(rule)
    emit(rule.metricName, 9999)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    expect(realInstance.updateRule(ruleIdOf(rule), { enabled: true })).toBe(true)
    emit(rule.metricName, 9999)
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('updateRule changing threshold affects subsequent comparisons', () => {
    const rule = makeRule({ threshold: 100 })
    realInstance.addRule(rule)
    emit(rule.metricName, 150)
    expect(findAlertFor(rule.metricName)).toBeDefined()
    realInstance.resolveAlert(findAlertFor(rule.metricName)!.id)
    realInstance.updateRule(ruleIdOf(rule), { threshold: 500 })
    emit(rule.metricName, 150)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
  })
})

// ---------------------------------------------------------------- threshold semantics (boundary lock)
describe('threshold comparison semantics incl. exact boundary', () => {
  it('gt: value == threshold does NOT trigger; threshold+epsilon triggers', () => {
    const rule = makeRule({ comparison: 'gt', threshold: 100 })
    realInstance.addRule(rule)
    emit(rule.metricName, 100)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    emit(rule.metricName, 100.0001)
    expect(findAlertFor(rule.metricName)?.currentValue).toBe(100.0001)
  })

  it('gte: value == threshold triggers', () => {
    const rule = makeRule({ comparison: 'gte', threshold: 100 })
    realInstance.addRule(rule)
    emit(rule.metricName, 99.9999)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    emit(rule.metricName, 100)
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('lt: value == threshold does NOT trigger; below triggers', () => {
    const rule = makeRule({ comparison: 'lt', threshold: 100 })
    realInstance.addRule(rule)
    emit(rule.metricName, 100)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    emit(rule.metricName, 99.9999)
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('lte: value == threshold triggers', () => {
    const rule = makeRule({ comparison: 'lte', threshold: 100 })
    realInstance.addRule(rule)
    emit(rule.metricName, 100.0001)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    emit(rule.metricName, 100)
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('eq: only exact equality triggers (threshold+1 and threshold-1 do not)', () => {
    const rule = makeRule({ comparison: 'eq', threshold: 100 })
    realInstance.addRule(rule)
    emit(rule.metricName, 101)
    emit(rule.metricName, 99)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    emit(rule.metricName, 100)
    expect(findAlertFor(rule.metricName)?.currentValue).toBe(100)
  })

  it('below-threshold readings never create alerts for gt rule', () => {
    const rule = makeRule({ comparison: 'gt', threshold: 100 })
    realInstance.addRule(rule)
    emit(rule.metricName, 0)
    emit(rule.metricName, 50)
    emit(rule.metricName, 99.99)
    expect(realInstance.getActiveAlerts().filter(a => a.rule.metricName === rule.metricName)).toHaveLength(0)
    expect(realInstance.getStats().totalAlerts).toBe(0)
  })

  it('reading for unknown/other metric does not trigger this rule', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    emit('totally-different-metric', 99999)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
  })
})

// ---------------------------------------------------------------- duration / silence (fake timers)
describe('duration & silencePeriod behavior', () => {
  it('Q1: duration field is ignored — alert fires on first breach immediately', () => {
    const rule = makeRule({ duration: 60000 })
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    // No advanceTimersByTime needed: source never reads `duration`
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('silencePeriod: repeat breach inside silence window updates nothing (early return)', () => {
    const rule = makeRule({ silencePeriod: 5000 })
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    const alert = findAlertFor(rule.metricName)!
    expect(alert.currentValue).toBe(500)
    vi.advanceTimersByTime(1000) // still silenced
    emit(rule.metricName, 777)
    // Q7: silenced -> checkRules returns before comparison, currentValue NOT updated
    expect(findAlertFor(rule.metricName)!.currentValue).toBe(500)
  })

  it('after silence expires, next breach updates existing alert currentValue (no new alert, no callback)', () => {
    const cb = vi.fn()
    realInstance.onAlert(cb)
    const rule = makeRule({ silencePeriod: 5000 })
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    expect(cb).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5001)
    emit(rule.metricName, 777)
    const alert = findAlertFor(rule.metricName)!
    expect(alert.currentValue).toBe(777)
    expect(realInstance.getActiveAlerts().filter(a => a.rule.metricName === rule.metricName)).toHaveLength(1)
    expect(cb).toHaveBeenCalledTimes(1) // Q5: existing-alert path does not re-notify
    expect(realInstance.getAlertHistory(50).filter(a => a.rule.metricName === rule.metricName)).toHaveLength(1)
  })

  it('silenceRule() manually silences; breaches ignored until expiry', () => {
    const rule = makeRule({ silencePeriod: undefined })
    realInstance.addRule(rule)
    realInstance.silenceRule(ruleIdOf(rule), 10000)
    emit(rule.metricName, 500)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    vi.advanceTimersByTime(10001)
    emit(rule.metricName, 500)
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('without silencePeriod, immediate second breach updates same alert without new callback/history', () => {
    const cb = vi.fn()
    realInstance.onAlert(cb)
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 200)
    emit(rule.metricName, 300)
    emit(rule.metricName, 400)
    expect(cb).toHaveBeenCalledTimes(1)
    expect(findAlertFor(rule.metricName)!.currentValue).toBe(400)
    expect(realInstance.getStats().totalAlerts).toBe(1)
  })

  it('notification processor interval (5s) drains queue without error', () => {
    const rule = makeRule({ level: 'critical' })
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    expect(() => vi.advanceTimersByTime(10000)).not.toThrow()
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })
})

// ---------------------------------------------------------------- lifecycle: triggered -> resolved
describe('triggered→resolved lifecycle', () => {
  it('new alert payload fields: id pattern, rule ref, currentValue, triggeredAt≈now, acknowledged=false', () => {
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'))
    const rule = makeRule({ level: 'critical', threshold: 10 })
    realInstance.addRule(rule)
    emit(rule.metricName, 42)
    const alert = findAlertFor(rule.metricName)!
    expect(alert.id).toMatch(/^alert_\d+_[a-z0-9]+$/)
    expect(alert.rule).toBe(rule)
    expect(alert.currentValue).toBe(42)
    expect(alert.triggeredAt).toBe(Date.parse('2026-12-10T00:00:00.000Z'))
    expect(alert.acknowledged).toBe(false)
    expect(alert.acknowledgedBy).toBeUndefined()
    expect(alert.acknowledgedAt).toBeUndefined()
    expect(alert.lastNotifiedAt).toBeUndefined() // only set on existing-alert update path
  })

  it('Q2: value dropping below threshold does NOT auto-resolve the active alert', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    emit(rule.metricName, 1) // back under threshold
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('resolveAlert removes from active, keeps history/stats total; returns true once then false', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    const alert = findAlertFor(rule.metricName)!
    expect(realInstance.resolveAlert(alert.id)).toBe(true)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    expect(realInstance.resolveAlert(alert.id)).toBe(false)
    expect(realInstance.getAlertHistory(50).some(a => a.id === alert.id)).toBe(true)
    expect(realInstance.getStats()).toMatchObject({ totalAlerts: 1, activeAlerts: 0 })
  })

  it('resolveAlert with unknown id returns false and changes nothing', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    expect(realInstance.resolveAlert('alert_nope')).toBe(false)
    expect(realInstance.getActiveAlerts()).toHaveLength(1)
  })

  it('after resolve + silence still active, breach is ignored; after silence a NEW alert (new id) is created', () => {
    const rule = makeRule({ silencePeriod: 5000 })
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    const first = findAlertFor(rule.metricName)!
    realInstance.resolveAlert(first.id)
    emit(rule.metricName, 600) // still silenced (Q: silence keyed by ruleId, survives resolve)
    expect(findAlertFor(rule.metricName)).toBeUndefined()
    vi.advanceTimersByTime(5001)
    emit(rule.metricName, 600)
    const second = findAlertFor(rule.metricName)!
    expect(second).toBeDefined()
    expect(second.id).not.toBe(first.id)
    expect(second.currentValue).toBe(600)
  })

  it('acknowledgeAlert sets acknowledged/By/At and is counted in stats; unknown id false', () => {
    vi.setSystemTime(new Date('2026-12-10T01:00:00.000Z'))
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    const alert = findAlertFor(rule.metricName)!
    expect(realInstance.acknowledgeAlert('nope', 'x')).toBe(false)
    expect(realInstance.acknowledgeAlert(alert.id, 'alice')).toBe(true)
    expect(alert.acknowledged).toBe(true)
    expect(alert.acknowledgedBy).toBe('alice')
    expect(alert.acknowledgedAt).toBe(Date.parse('2026-12-10T01:00:00.000Z'))
    expect(realInstance.getStats().acknowledgedCount).toBe(1)
  })

  it('getStats counts critical/warning among ACTIVE alerts only; total from history', () => {
    const w = makeRule({ level: 'warning' }); realInstance.addRule(w)
    const c = makeRule({ level: 'critical' }); realInstance.addRule(c)
    emit(w.metricName, 500); emit(c.metricName, 500)
    expect(realInstance.getStats()).toMatchObject({ totalAlerts: 2, activeAlerts: 2, criticalCount: 1, warningCount: 1 })
    realInstance.resolveAlert(findAlertFor(c.metricName)!.id)
    expect(realInstance.getStats()).toMatchObject({ totalAlerts: 2, activeAlerts: 1, criticalCount: 0, warningCount: 1 })
  })

  it('getAlertHistory returns newest-first and respects count window', () => {
    const r1 = makeRule(); realInstance.addRule(r1)
    const r2 = makeRule(); realInstance.addRule(r2)
    emit(r1.metricName, 500)
    const a1 = findAlertFor(r1.metricName)!
    emit(r2.metricName, 500)
    const a2 = findAlertFor(r2.metricName)!
    const hist = realInstance.getAlertHistory(50).filter(a => [a1.id, a2.id].includes(a.id))
    expect(hist.map(a => a.id)).toEqual([a2.id, a1.id]) // reversed: newest first
    expect(realInstance.getAlertHistory(1)[0].id).toBe(a2.id)
  })
})

// ---------------------------------------------------------------- callbacks
describe('callback firing & payload', () => {
  it('onAlert callback receives the ActiveAlert with rule/currentValue/triggeredAt fields', () => {
    const cb = vi.fn()
    realInstance.onAlert(cb)
    const rule = makeRule({ name: 'CbRule', level: 'info' })
    realInstance.addRule(rule)
    emit(rule.metricName, 123)
    expect(cb).toHaveBeenCalledTimes(1)
    const payload: ActiveAlert = cb.mock.calls[0][0]
    expect(payload.rule.name).toBe('CbRule')
    expect(payload.rule.level).toBe('info')
    expect(payload.currentValue).toBe(123)
    expect(typeof payload.triggeredAt).toBe('number')
    expect(payload.acknowledged).toBe(false)
    expect(payload.id).toMatch(/^alert_/)
  })

  it('callback NOT fired for non-breaching readings', () => {
    const cb = vi.fn()
    realInstance.onAlert(cb)
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 1)
    expect(cb).not.toHaveBeenCalled()
  })

  it('unsubscribe function returned by onAlert stops further callbacks', () => {
    const cb = vi.fn()
    const off = realInstance.onAlert(cb)
    const rule = makeRule()
    realInstance.addRule(rule)
    off()
    emit(rule.metricName, 500)
    expect(cb).not.toHaveBeenCalled()
    expect(findAlertFor(rule.metricName)).toBeDefined() // alert still created
  })

  it('multiple callbacks all fire; one throwing callback is caught and does not block others/alert', () => {
    const bad = vi.fn(() => { throw new Error('boom') })
    const good = vi.fn()
    realInstance.onAlert(bad)
    realInstance.onAlert(good)
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    expect(bad).toHaveBeenCalledTimes(1)
    expect(good).toHaveBeenCalledTimes(1)
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })

  it('console logging: critical uses console.error, warning uses console.warn', () => {
    const c = makeRule({ level: 'critical' }); realInstance.addRule(c)
    const w = makeRule({ level: 'warning' }); realInstance.addRule(w)
    emit(c.metricName, 500)
    emit(w.metricName, 500)
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('[AlertManager]'), expect.any(Object))
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('[AlertManager]'), expect.any(Object))
  })

  it('messageTemplate is used in log message when provided', () => {
    const rule = makeRule({ level: 'critical', messageTemplate: 'CUSTOM BOOM' })
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    expect(errorSpy.mock.calls.some((args: unknown[]) => String(args[0]).includes('CUSTOM BOOM'))).toBe(true)
  })
})

// ---------------------------------------------------------------- crossing both ways / multi-rule isolation
describe('readings crossing both ways & multi-rule isolation', () => {
  it('oscillating readings: below stays silent, first breach creates, further breaches update same alert', () => {
    const cb = vi.fn()
    realInstance.onAlert(cb)
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 10); emit(rule.metricName, 90)
    expect(cb).toHaveBeenCalledTimes(0)
    emit(rule.metricName, 101)
    expect(cb).toHaveBeenCalledTimes(1)
    const id = findAlertFor(rule.metricName)!.id
    emit(rule.metricName, 5)   // drop back below: Q2 alert persists, value unchanged
    expect(findAlertFor(rule.metricName)!.currentValue).toBe(101)
    emit(rule.metricName, 202) // breach again: same alert updated
    const a = findAlertFor(rule.metricName)!
    expect(a.id).toBe(id)
    expect(a.currentValue).toBe(202)
    expect(a.lastNotifiedAt).toBeDefined()
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('existing-alert update sets lastNotifiedAt to now', () => {
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 200)
    const alert = findAlertFor(rule.metricName)!
    expect(alert.lastNotifiedAt).toBeUndefined()
    vi.setSystemTime(new Date('2026-12-10T02:00:00.000Z'))
    emit(rule.metricName, 300)
    expect(alert.lastNotifiedAt).toBe(Date.parse('2026-12-10T02:00:00.000Z'))
  })

  it('two rules on SAME metric (different thresholds) fire independently', () => {
    const metric = uniqMetric('SHARED')
    const warn = makeRule({ metricName: metric, name: 'SharedWarn', threshold: 100, level: 'warning' })
    const crit = makeRule({ metricName: metric, name: 'SharedCrit', threshold: 1000, level: 'critical' })
    realInstance.addRule(warn); realInstance.addRule(crit)
    emit(metric, 500) // breaches warn only
    let alerts = realInstance.getActiveAlerts().filter(a => a.rule.metricName === metric)
    expect(alerts).toHaveLength(1)
    expect(alerts[0].rule.name).toBe('SharedWarn')
    emit(metric, 5000) // breaches both; warn updates, crit creates
    alerts = realInstance.getActiveAlerts().filter(a => a.rule.metricName === metric)
    expect(alerts).toHaveLength(2)
    expect(alerts.map(a => a.rule.name).sort()).toEqual(['SharedCrit', 'SharedWarn'])
  })

  it('silencing one rule does not silence another rule on same metric', () => {
    const metric = uniqMetric('SHARED2')
    const r1 = makeRule({ metricName: metric, name: 'Iso1', threshold: 100 })
    const r2 = makeRule({ metricName: metric, name: 'Iso2', threshold: 200 })
    realInstance.addRule(r1); realInstance.addRule(r2)
    realInstance.silenceRule(ruleIdOf(r1), 60000)
    emit(metric, 500)
    const alerts = realInstance.getActiveAlerts().filter(a => a.rule.metricName === metric)
    expect(alerts).toHaveLength(1)
    expect(alerts[0].rule.name).toBe('Iso2')
  })

  it('resolving one rule alert does not affect the other', () => {
    const metric = uniqMetric('SHARED3')
    const r1 = makeRule({ metricName: metric, name: 'Res1', threshold: 100 })
    const r2 = makeRule({ metricName: metric, name: 'Res2', threshold: 200, level: 'critical' })
    realInstance.addRule(r1); realInstance.addRule(r2)
    emit(metric, 500)
    const a1 = realInstance.getActiveAlerts().find(a => a.rule.name === 'Res1')!
    expect(realInstance.resolveAlert(a1.id)).toBe(true)
    const alerts = realInstance.getActiveAlerts().filter(a => a.rule.metricName === metric)
    expect(alerts).toHaveLength(1)
    expect(alerts[0].rule.name).toBe('Res2')
  })

  it('default LCP rules: 3000 breaches Warning only, 5000 breaches both', () => {
    emit('LCP', 3000)
    let lcp = realInstance.getActiveAlerts().filter(a => a.rule.metricName === 'LCP')
    expect(lcp.map(a => a.rule.name)).toEqual(['LCP Warning'])
    emit('LCP', 5000)
    lcp = realInstance.getActiveAlerts().filter(a => a.rule.metricName === 'LCP')
    expect(lcp.map(a => a.rule.name).sort()).toEqual(['LCP Critical', 'LCP Warning'])
  })
})

// ---------------------------------------------------------------- destroy
describe('destroy()', () => {
  it('Q4: destroy clears active alerts/history/callbacks but NOT rules', () => {
    const cb = vi.fn()
    realInstance.onAlert(cb)
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    expect(realInstance.getActiveAlerts()).toHaveLength(1)
    const ruleCount = realInstance.getRules().length
    realInstance.destroy()
    expect(realInstance.getActiveAlerts()).toHaveLength(0)
    expect(realInstance.getAlertHistory(50)).toHaveLength(0)
    expect(realInstance.getStats()).toMatchObject({ totalAlerts: 0, activeAlerts: 0 })
    expect(realInstance.getRules()).toHaveLength(ruleCount) // rules survive destroy (Q4)
  })

  it('double destroy does not throw; initialize after destroy re-subscribes', () => {
    expect(() => { realInstance.destroy(); realInstance.destroy() }).not.toThrow()
    realInstance.initialize()
    const rule = makeRule()
    realInstance.addRule(rule)
    emit(rule.metricName, 500)
    expect(findAlertFor(rule.metricName)).toBeDefined()
  })
})
