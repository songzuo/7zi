/**
 * Tests for src/lib/monitoring/performance.alerts.ts
 * 性能告警管理器测试
 */

import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { performanceAlertManager } from '../performance.alerts'
import type { PerformanceAlert } from '../performance.monitor'

function makeAlert(overrides: Partial<PerformanceAlert> = {}): PerformanceAlert {
  return {
    level: 'warning',
    metricName: 'LCP',
    value: 3000,
    threshold: 2500,
    message: 'LCP exceeded threshold',
    timestamp: Date.now(),
    route: '/home',
    ...overrides,
  }
}

describe('performanceAlertManager', () => {
  beforeEach(() => {
    performanceAlertManager.clearHistory()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    performanceAlertManager.clearHistory()
    vi.restoreAllMocks()
  })

  it('records a processed alert in the history', () => {
    performanceAlertManager.processAlert(makeAlert())

    const history = performanceAlertManager.getHistory()
    expect(history.length).toBe(1)
    expect(history[0].alert.metricName).toBe('LCP')
    expect(history[0].count).toBe(1)
  })

  it('aggregates repeated alerts of the same level/metric/route', () => {
    performanceAlertManager.processAlert(makeAlert())
    performanceAlertManager.processAlert(makeAlert())

    const history = performanceAlertManager.getHistory()
    expect(history.length).toBe(1)
    expect(history[0].count).toBe(2)
  })

  it('keeps alerts of different levels apart', () => {
    performanceAlertManager.processAlert(makeAlert({ level: 'warning' }))
    performanceAlertManager.processAlert(makeAlert({ level: 'critical' }))

    expect(performanceAlertManager.getHistory().length).toBe(2)
  })

  it('filters history by level', () => {
    performanceAlertManager.processAlert(makeAlert({ level: 'info', metricName: 'FCP' }))
    performanceAlertManager.processAlert(makeAlert({ level: 'critical', metricName: 'CLS' }))

    const critical = performanceAlertManager.getHistory({ level: 'critical' })
    expect(critical.length).toBe(1)
    expect(critical[0].alert.level).toBe('critical')
  })

  it('filters history by metric name', () => {
    performanceAlertManager.processAlert(makeAlert({ metricName: 'LCP' }))
    performanceAlertManager.processAlert(makeAlert({ metricName: 'CLS' }))

    const lcp = performanceAlertManager.getHistory({ metricName: 'LCP' })
    expect(lcp.length).toBe(1)
    expect(lcp[0].alert.metricName).toBe('LCP')
  })

  it('filters history by time window', () => {
    performanceAlertManager.processAlert(makeAlert())
    const future = Date.now() + 60000

    expect(performanceAlertManager.getHistory({ since: future }).length).toBe(0)
    expect(performanceAlertManager.getHistory({ since: 0 }).length).toBe(1)
  })

  it('applies registered rules whose condition matches', () => {
    const action = vi.fn()
    performanceAlertManager.addRule({
      name: 'custom-critical',
      condition: alert => alert.metricName === 'INP',
      action,
    })

    performanceAlertManager.processAlert(makeAlert({ metricName: 'INP', level: 'critical' }))

    expect(action).toHaveBeenCalledTimes(1)
  })

  it('does not apply rules whose condition does not match', () => {
    const action = vi.fn()
    performanceAlertManager.addRule({
      name: 'never-matches',
      condition: alert => alert.metricName === 'NOT_PRESENT',
      action,
    })

    performanceAlertManager.processAlert(makeAlert({ metricName: 'INP' }))

    expect(action).not.toHaveBeenCalled()
  })

  it('silences alerts for the configured period', () => {
    performanceAlertManager.processAlert(makeAlert())
    performanceAlertManager.silence('LCP', 60000, '/home')

    performanceAlertManager.processAlert(makeAlert())

    const history = performanceAlertManager.getHistory()
    expect(history.length).toBe(1)
    expect(history[0].count).toBe(2)
    expect(history[0].silenced).toBe(true)
  })

  it('removes the silence when unsilenced', () => {
    performanceAlertManager.processAlert(makeAlert())
    performanceAlertManager.silence('LCP', 60000, '/home')
    performanceAlertManager.unsilence('LCP', '/home')

    performanceAlertManager.processAlert(makeAlert())

    const history = performanceAlertManager.getHistory()
    expect(history[0].count).toBe(2)
    expect(history[0].silenced).toBe(false)
  })

  it('computes statistics grouped by level, metric and route', () => {
    performanceAlertManager.processAlert(makeAlert({ level: 'warning', metricName: 'LCP' }))
    performanceAlertManager.processAlert(makeAlert({ level: 'critical', metricName: 'CLS' }))
    performanceAlertManager.processAlert(makeAlert({ level: 'critical', metricName: 'CLS' }))

    const stats = performanceAlertManager.getStats()

    expect(stats.total).toBe(2)
    expect(stats.byLevel.warning).toBe(1)
    expect(stats.byLevel.critical).toBe(2)
    expect(stats.byMetric.CLS).toBe(2)
    expect(stats.topRoutes[0]).toEqual({ route: '/home', count: 3 })
  })

  it('counts routes without a route as global', () => {
    performanceAlertManager.processAlert(makeAlert({ route: undefined }))

    const stats = performanceAlertManager.getStats()
    expect(stats.topRoutes[0]).toEqual({ route: 'global', count: 1 })
  })

  it('clears all history and silence periods', () => {
    performanceAlertManager.processAlert(makeAlert())
    performanceAlertManager.silence('LCP', 60000, '/home')

    performanceAlertManager.clearHistory()

    expect(performanceAlertManager.getHistory().length).toBe(0)
    expect(performanceAlertManager.getStats().total).toBe(0)
  })
})
