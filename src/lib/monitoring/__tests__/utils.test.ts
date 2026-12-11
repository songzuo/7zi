/**
 * Tests for src/lib/monitoring/utils.ts and src/lib/monitoring/constants.ts
 * 监控共享工具函数与常量测试
 */

import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  getPerformanceScoreColor,
  getPerformanceScoreLabel,
  getPerformanceColor,
  calculatePerformanceScore,
  getResourceType,
  getAlertKey,
  isAboveThreshold,
  formatDuration,
  truncateObject,
  getPerformanceNow,
  isBrowser,
  isFeatureSupported,
  setIntervalSafe,
  clearIntervalSafe,
  addEventListenerSafe,
} from '../utils'
import {
  TIME_INTERVALS,
  SIZE_LIMITS,
  ALERT_THRESHOLDS,
  HTTP_STATUS,
  PERFORMANCE_WEIGHTS,
  SCORE_THRESHOLDS,
  CLEANUP_CUTOFF,
} from '../constants'

describe('monitoring/utils', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('getPerformanceScoreColor', () => {
    it('returns green for excellent scores', () => {
      expect(getPerformanceScoreColor(95)).toBe('#0cce6b')
      expect(getPerformanceScoreColor(90)).toBe('#0cce6b')
    })

    it('returns orange for medium scores', () => {
      expect(getPerformanceScoreColor(75)).toBe('#ffa400')
      expect(getPerformanceScoreColor(50)).toBe('#ffa400')
    })

    it('returns red for poor scores', () => {
      expect(getPerformanceScoreColor(49)).toBe('#ff4e42')
      expect(getPerformanceScoreColor(0)).toBe('#ff4e42')
    })
  })

  describe('getPerformanceScoreLabel', () => {
    it('labels excellent scores as 优秀', () => {
      expect(getPerformanceScoreLabel(95)).toBe('优秀')
    })

    it('labels medium scores as 需改进', () => {
      expect(getPerformanceScoreLabel(60)).toBe('需改进')
    })

    it('labels poor scores as 差', () => {
      expect(getPerformanceScoreLabel(10)).toBe('差')
    })
  })

  describe('getPerformanceColor', () => {
    it('maps good rating to green', () => {
      expect(getPerformanceColor('good')).toBe('#0cce6b')
    })

    it('maps needs-improvement rating to orange', () => {
      expect(getPerformanceColor('needs-improvement')).toBe('#ffa400')
    })

    it('maps poor rating to red', () => {
      expect(getPerformanceColor('poor')).toBe('#ff4e42')
    })
  })

  describe('calculatePerformanceScore', () => {
    it('returns 100 when all weighted metrics are good', () => {
      const score = calculatePerformanceScore({
        LCP: { value: 1000, rating: 'good', count: 1 },
        INP: { value: 50, rating: 'good', count: 1 },
        CLS: { value: 0.01, rating: 'good', count: 1 },
        FCP: { value: 800, rating: 'good', count: 1 },
        TTFB: { value: 100, rating: 'good', count: 1 },
      })
      expect(score).toBe(100)
    })

    it('drops the score when a metric is poor', () => {
      const score = calculatePerformanceScore({
        LCP: { value: 5000, rating: 'poor', count: 1 },
        INP: { value: 50, rating: 'good', count: 1 },
      })
      // LCP 权重 0.25 -> 0 分，其余 INP 权重 0.25 -> 100 分
      expect(score).toBe(50)
    })

    it('returns 0 when no known metric is supplied', () => {
      expect(calculatePerformanceScore({})).toBe(0)
      expect(
        calculatePerformanceScore({ UNKNOWN: { value: 1, rating: 'good', count: 1 } })
      ).toBe(0)
    })
  })

  describe('getResourceType', () => {
    it('detects javascript resources', () => {
      expect(getResourceType('/static/app.js')).toBe('js')
      expect(getResourceType('/static/app.js?v=1')).toBe('js')
    })

    it('detects css, image, font and api resources', () => {
      expect(getResourceType('/static/style.css')).toBe('css')
      expect(getResourceType('/img/logo.png')).toBe('image')
      expect(getResourceType('/fonts/icon.woff2')).toBe('font')
      expect(getResourceType('/api/users')).toBe('api')
    })

    it('falls back to other for unknown resources', () => {
      expect(getResourceType('/data/file.txt')).toBe('other')
      expect(getResourceType('')).toBe('other')
    })
  })

  describe('getAlertKey', () => {
    it('builds a key from level, metric and route', () => {
      expect(getAlertKey('critical', 'LCP', '/home')).toBe('critical:LCP:/home')
    })

    it('uses global as the default route', () => {
      expect(getAlertKey('warning', 'CLS')).toBe('warning:CLS:global')
    })

    it('produces different keys for different levels', () => {
      expect(getAlertKey('info', 'LCP')).not.toBe(getAlertKey('warning', 'LCP'))
    })
  })

  describe('isAboveThreshold', () => {
    it('is true only when the value is strictly greater', () => {
      expect(isAboveThreshold(11, 10)).toBe(true)
      expect(isAboveThreshold(10, 10)).toBe(false)
      expect(isAboveThreshold(9, 10)).toBe(false)
    })
  })

  describe('formatDuration', () => {
    it('formats a duration with the default ms unit', () => {
      expect(formatDuration(123.4)).toBe('123ms')
    })

    it('formats a duration with a custom unit', () => {
      expect(formatDuration(1.6, 's')).toBe('2s')
    })
  })

  describe('truncateObject', () => {
    it('serializes and truncates long objects', () => {
      const result = truncateObject({ a: 'x'.repeat(1000) }, 50)
      expect(result.length).toBe(50)
    })

    it('returns the string form for primitives', () => {
      expect(truncateObject('hello', 50)).toBe('hello')
      expect(truncateObject(null, 50)).toBe('null')
    })

    it('falls back to [Object] when serialization throws', () => {
      const circular: Record<string, unknown> = {}
      circular.self = circular
      expect(truncateObject(circular, 50)).toBe('[Object]')
    })
  })

  describe('getPerformanceNow', () => {
    it('returns a numeric timestamp', () => {
      expect(typeof getPerformanceNow()).toBe('number')
    })
  })

  describe('isBrowser', () => {
    it('reflects the presence of window', () => {
      const original = (globalThis as { window?: unknown }).window
      ;(globalThis as { window?: unknown }).window = {}
      expect(isBrowser()).toBe(true)
      delete (globalThis as { window?: unknown }).window
      expect(isBrowser()).toBe(false)
      if (original !== undefined) {
        ;(globalThis as { window?: unknown }).window = original
      }
    })
  })

  describe('isFeatureSupported', () => {
    it('returns false outside of the browser', () => {
      const original = (globalThis as { window?: unknown }).window
      delete (globalThis as { window?: unknown }).window
      expect(isFeatureSupported('PerformanceObserver')).toBe(false)
      if (original !== undefined) {
        ;(globalThis as { window?: unknown }).window = original
      }
    })

    it('returns false for unknown features even in a browser-like env', () => {
      const original = (globalThis as { window?: unknown }).window
      ;(globalThis as { window?: unknown }).window = {}
      expect(isFeatureSupported('SomeUnknownFeature')).toBe(false)
      if (original !== undefined) {
        ;(globalThis as { window?: unknown }).window = original
      }
    })
  })

  describe('timer helpers', () => {
    it('creates a timer and clears it safely', () => {
      const callback = vi.fn()
      const timer = setIntervalSafe(callback, 1000)
      expect(timer).toBeDefined()
      clearIntervalSafe(timer)
    })

    it('ignores clearing a zero timer id', () => {
      expect(() => clearIntervalSafe(0)).not.toThrow()
    })
  })

  describe('addEventListenerSafe', () => {
    it('removes the listener through the returned disposer', () => {
      const handler = vi.fn()
      const target = new EventTarget()
      const dispose = addEventListenerSafe(target, 'click', handler as never)
      target.dispatchEvent(new Event('click'))
      expect(handler).toHaveBeenCalledTimes(1)
      dispose()
      target.dispatchEvent(new Event('click'))
      expect(handler).toHaveBeenCalledTimes(1)
    })
  })
})

describe('monitoring/constants', () => {
  it('exposes positive time intervals', () => {
    Object.values(TIME_INTERVALS).forEach(value => expect(value).toBeGreaterThan(0))
  })

  it('exposes positive size limits', () => {
    Object.values(SIZE_LIMITS).forEach(value => expect(value).toBeGreaterThan(0))
  })

  it('keeps warning thresholds below critical thresholds', () => {
    expect(ALERT_THRESHOLDS.MEMORY_WARNING).toBeLessThan(ALERT_THRESHOLDS.MEMORY_CRITICAL)
    expect(ALERT_THRESHOLDS.LONG_TASK_WARNING).toBeLessThan(
      ALERT_THRESHOLDS.LONG_TASK_CRITICAL
    )
    expect(ALERT_THRESHOLDS.RENDER_WARNING).toBeLessThan(ALERT_THRESHOLDS.RENDER_CRITICAL)
  })

  it('defines the expected http statuses', () => {
    expect(HTTP_STATUS.OK).toBe(200)
    expect(HTTP_STATUS.UNAUTHORIZED).toBe(401)
  })

  it('normalizes performance weights to 1', () => {
    const total = Object.values(PERFORMANCE_WEIGHTS).reduce((a, b) => a + b, 0)
    expect(total).toBeCloseTo(1, 5)
  })

  it('exposes score thresholds', () => {
    expect(SCORE_THRESHOLDS.EXCELLENT).toBe(90)
    expect(SCORE_THRESHOLDS.GOOD).toBe(50)
  })

  it('exposes a one hour cleanup cutoff', () => {
    expect(CLEANUP_CUTOFF).toBe(3600000)
  })
})
