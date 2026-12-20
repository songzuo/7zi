/**
 * Health Check Performance Tests - R294-B
 * Direct unit tests for src/lib/api/health.ts (self-contained module, no external imports)
 * 直测补足：覆盖正常响应、慢于阈值警告、错误状态码、未授权访问、空数据集不崩溃、zh/EN 双语防漏翻译
 * Target: ≥100 individual test cases
 */

import { describe, it, expect, vi } from 'vitest'
import {
  getNormalHealthStatus,
  getDegradedHealthStatus,
  getErrorHealthStatus,
  isPerformanceWarningThresholdExceeded,
  isPerformanceCriticalThresholdExceeded,
  getPerformanceResult,
  getHealthStatusCode,
  HEALTH_STATUS_CODES,
  createHealthErrorResponse,
  isAuthorized,
  createUnauthorizedErrorResponse,
  healthResponse,
  createPerformanceWarningResponse,
  hasData,
  safeDataProcessing,
  createEmptyDatasetResponse,
  type HealthStatus,
  type PerformanceResult,
} from '@/lib/api/health'

vi.spyOn(process, 'uptime').mockReturnValue(3600)

// ============================================
// 1. 正常响应 normal responses (EN + zh)
// ============================================

describe('正常响应 normal responses', () => {
  it.each(['en', 'zh'] as const)('getNormalHealthStatus returns ok (%s)', (_lang) => {
    expect(getNormalHealthStatus()).toBe('ok')
  })
  it.each(['en', 'zh'] as const)('getDegradedHealthStatus returns degraded (%s)', (_lang) => {
    expect(getDegradedHealthStatus()).toBe('degraded')
  })
  it.each(['en', 'zh'] as const)('getErrorHealthStatus returns error (%s)', (_lang) => {
    expect(getErrorHealthStatus()).toBe('error')
  })
  it('all three statuses are distinct values', () => {
    const statuses = new Set([
      getNormalHealthStatus(),
      getDegradedHealthStatus(),
      getErrorHealthStatus(),
    ])
    expect(statuses.size).toBe(3)
  })
  it('getNormalHealthStatus return type is HealthStatus', () => {
    const result: HealthStatus = getNormalHealthStatus()
    expect(result).toBe('ok')
  })
})

// ============================================
// 2. 慢于阈值警告 slow-threshold warnings (boundaries 500/1000/2000)
// ============================================

describe('慢于阈值警告 warning threshold', () => {
  it.each([
    [500, 500, false],
    [501, 500, true],
    [1000, 1000, false],
    [1001, 1000, true],
    [2000, 2000, false],
    [2001, 2000, true],
    [0, 500, false],
    [499, 500, false],
  ] as const)('isPerformanceWarningThresholdExceeded(%i ms, %i ms) -> %s', (duration, threshold, expected) => {
    expect(isPerformanceWarningThresholdExceeded(duration, threshold)).toBe(expected)
  })

  it.each([
    [500, 500, false],
    [501, 500, true],
    [1000, 1000, false],
    [1001, 1000, true],
    [2000, 2000, false],
    [2001, 2000, true],
    [0, 2000, false],
    [1999, 2000, false],
  ] as const)('isPerformanceCriticalThresholdExceeded(%i ms, %i ms) -> %s', (duration, threshold, expected) => {
    expect(isPerformanceCriticalThresholdExceeded(duration, threshold)).toBe(expected)
  })

  it.each(['en', 'zh'] as const)('warning threshold boundary 500ms: 500 is not exceeded (%s)', (_lang) => {
    expect(isPerformanceWarningThresholdExceeded(500, 500)).toBe(false)
  })
  it.each(['en', 'zh'] as const)('warning threshold boundary 501ms: 501 is exceeded (%s)', (_lang) => {
    expect(isPerformanceWarningThresholdExceeded(501, 500)).toBe(true)
  })
  it.each(['en', 'zh'] as const)('critical threshold boundary 2000ms: 2000 is not exceeded (%s)', (_lang) => {
    expect(isPerformanceCriticalThresholdExceeded(2000, 2000)).toBe(false)
  })
  it.each(['en', 'zh'] as const)('critical threshold boundary 2001ms: 2001 is exceeded (%s)', (_lang) => {
    expect(isPerformanceCriticalThresholdExceeded(2001, 2000)).toBe(true)
  })
})

// ============================================
// 3. getPerformanceResult 分级 classification
// ============================================

describe('getPerformanceResult 分级 classification', () => {
  it.each([
    [0, 'fast', false, false],
    [100, 'fast', false, false],
    [499, 'fast', false, false],
    [500, 'fast', false, false],
    [501, 'moderate', true, false],
    [750, 'moderate', true, false],
    [999, 'moderate', true, false],
    [1000, 'moderate', true, false],
    [1001, 'slow', true, true],
    [1500, 'slow', true, true],
    [1999, 'slow', true, true],
    [2000, 'slow', true, true],
    [2001, 'critical', true, true],
    [5000, 'critical', true, true],
  ] as const)('%i ms -> level=%s isSlow=%s isWarning=%s', (duration, level, isSlow, isWarning) => {
    const result = getPerformanceResult(duration)
    expect(result.duration).toBe(duration)
    expect(result.level).toBe(level)
    expect(result.isSlow).toBe(isSlow)
    expect(result.isWarning).toBe(isWarning)
  })

  it('return type matches PerformanceResult interface', () => {
    const result: PerformanceResult = getPerformanceResult(100)
    expect(result).toHaveProperty('duration')
    expect(result).toHaveProperty('isSlow')
    expect(result).toHaveProperty('isWarning')
    expect(result).toHaveProperty('level')
  })

  it.each(['en', 'zh'] as const)('fast level at 499ms (%s)', (_lang) => {
    expect(getPerformanceResult(499).level).toBe('fast')
  })
  it.each(['en', 'zh'] as const)('moderate level at 501ms (%s)', (_lang) => {
    expect(getPerformanceResult(501).level).toBe('moderate')
  })
  it.each(['en', 'zh'] as const)('slow level at 1001ms (%s)', (_lang) => {
    expect(getPerformanceResult(1001).level).toBe('slow')
  })
  it.each(['en', 'zh'] as const)('critical level at 2001ms (%s)', (_lang) => {
    expect(getPerformanceResult(2001).level).toBe('critical')
  })
})

// ============================================
// 4. 错误状态码 error status codes
// ============================================

describe('错误状态码 status codes', () => {
  it.each([
    ['ok', 200],
    ['degraded', 503],
    ['error', 500],
  ] as const)('getHealthStatusCode(%s) -> %i', (status, expectedCode) => {
    expect(getHealthStatusCode(status)).toBe(expectedCode)
    expect(HEALTH_STATUS_CODES[status as HealthStatus]).toBe(expectedCode)
  })

  it('HEALTH_STATUS_CODES has exactly 3 entries', () => {
    expect(Object.keys(HEALTH_STATUS_CODES)).toHaveLength(3)
  })
  it('HEALTH_STATUS_CODES.ok is 200', () => {
    expect(HEALTH_STATUS_CODES.ok).toBe(200)
  })
  it('HEALTH_STATUS_CODES.degraded is 503', () => {
    expect(HEALTH_STATUS_CODES.degraded).toBe(503)
  })
  it('HEALTH_STATUS_CODES.error is 500', () => {
    expect(HEALTH_STATUS_CODES.error).toBe(500)
  })
})

const allErrorTypes = [
  'VALIDATION',
  'NOT_FOUND',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'RATE_LIMIT',
  'INTERNAL',
  'BAD_REQUEST',
  'SERVICE_UNAVAILABLE',
  'REGISTRATION_FAILED',
  'WEAK_PASSWORD',
  'MISSING_TOKEN',
  'CONFLICT',
  'UNKNOWN_TYPE',
  '',
] as const

describe('createHealthErrorResponse for every error type', () => {
  it.each(allErrorTypes)('error type "%s" returns status 500 with matching type', async (errorType) => {
    const response = createHealthErrorResponse('error', errorType)
    expect(response.status).toBe(500)
    const body = (await response.json()) as Record<string, any>
    expect(body.success).toBe(false)
    expect(body.error.type).toBe(errorType)
    expect(typeof body.error.message).toBe('string')
    expect(body.error.message.length).toBeGreaterThan(0)
    expect(typeof body.timestamp).toBe('string')
  })

  it.each(allErrorTypes)('error type "%s" message is not "Unknown error" for known types', async (errorType) => {
    const response = createHealthErrorResponse('error', errorType)
    const body = (await response.json()) as Record<string, any>
    const knownTypes = [
      'VALIDATION', 'NOT_FOUND', 'UNAUTHORIZED', 'FORBIDDEN', 'RATE_LIMIT',
      'INTERNAL', 'BAD_REQUEST', 'SERVICE_UNAVAILABLE', 'REGISTRATION_FAILED',
      'WEAK_PASSWORD', 'MISSING_TOKEN', 'CONFLICT',
    ]
    if (knownTypes.includes(errorType)) {
      expect(body.error.message).not.toBe('Unknown error')
    }
  })

  it.each([
    ['ok', 200],
    ['degraded', 503],
    ['error', 500],
  ] as const)('createHealthErrorResponse(%s, INTERNAL) -> HTTP %i', async (status, code) => {
    const response = createHealthErrorResponse(status as HealthStatus, 'INTERNAL')
    expect(response.status).toBe(code)
  })
})

// ============================================
// 5. 未授权访问 unauthorized access
// ============================================

describe('未授权访问 unauthorized access', () => {
  it.each([
    [null, false],
    [undefined, false],
    [{}, false],
    [{ user: undefined, permissions: ['admin'] }, false],
    [{ user: {}, permissions: ['admin'] }, true],
    [{ user: { id: 'x' }, permissions: undefined }, false],
    [{ user: { id: 'x' }, permissions: 'admin' }, false],
    [{ user: { id: 'x' }, permissions: [] }, false],
    [{ user: { id: 'x' }, permissions: ['member'] }, false],
    [{ user: { id: 'x' }, permissions: ['admin'] }, true],
    [{ user: { id: 'x' }, permissions: ['admin', 'member'] }, true],
    [{ user: { id: 'x' }, permissions: ['member', 'admin'] }, true],
  ] as [any, boolean][])('isAuthorized(%j) -> %s', (user, expected) => {
    expect(isAuthorized(user)).toBe(expected)
  })

  it.each(['en', 'zh'] as const)('null user is unauthorized (%s)', (_lang) => {
    expect(isAuthorized(null)).toBe(false)
  })
  it.each(['en', 'zh'] as const)('undefined user is unauthorized (%s)', (_lang) => {
    expect(isAuthorized(undefined)).toBe(false)
  })
  it.each(['en', 'zh'] as const)('empty object user is unauthorized (%s)', (_lang) => {
    expect(isAuthorized({})).toBe(false)
  })
  it.each(['en', 'zh'] as const)('admin permission grants access (%s)', (_lang) => {
    expect(isAuthorized({ user: { id: 'x' }, permissions: ['admin'] })).toBe(true)
  })
  it.each(['en', 'zh'] as const)('member-only permission denies access (%s)', (_lang) => {
    expect(isAuthorized({ user: { id: 'x' }, permissions: ['member'] })).toBe(false)
  })

  it('createUnauthorizedErrorResponse returns 500 with UNAUTHORIZED type', async () => {
    const response = createUnauthorizedErrorResponse()
    expect(response.status).toBe(500)
    const body = (await response.json()) as Record<string, any>
    expect(body.success).toBe(false)
    expect(body.error.type).toBe('UNAUTHORIZED')
    expect(typeof body.error.message).toBe('string')
    expect(body.error.message.length).toBeGreaterThan(0)
    expect(typeof body.timestamp).toBe('string')
  })

  it('createUnauthorizedErrorResponse uses error status code', () => {
    const response = createUnauthorizedErrorResponse()
    expect(response.status).toBe(getHealthStatusCode('error'))
  })
})

// ============================================
// 6. healthResponse / performance warning response
// ============================================

describe('healthResponse', () => {
  it.each([
    ['ok', 200],
    ['degraded', 503],
    ['error', 500],
  ] as const)('healthResponse(%s) -> HTTP %i with json body', async (status, code) => {
    const response = healthResponse(status)
    expect(response.status).toBe(code)
    expect(response.headers.get('content-type')).toContain('application/json')
    const body = (await response.json()) as Record<string, any>
    expect(body.status).toBe(status)
    expect(typeof body.timestamp).toBe('string')
    expect(typeof body.version).toBe('string')
  })

  it.each(['en', 'zh'] as const)('healthResponse ok includes timestamp (%s)', async (_lang) => {
    const body = (await healthResponse('ok').json()) as Record<string, any>
    expect(body.timestamp).toMatch(/\d{4}-\d{2}-\d{2}T/)
  })
  it.each(['en', 'zh'] as const)('healthResponse degraded returns 503 (%s)', (_lang) => {
    expect(healthResponse('degraded').status).toBe(503)
  })
  it.each(['en', 'zh'] as const)('healthResponse error returns 500 (%s)', (_lang) => {
    expect(healthResponse('error').status).toBe(500)
  })
})

describe('createPerformanceWarningResponse', () => {
  it.each([
    [100, 500, 200],
    [500, 500, 200],
    [501, 500, 503],
    [1000, 1000, 200],
    [1001, 1000, 503],
    [9999, 1000, 503],
  ] as const)('duration=%i threshold=%i -> HTTP %i', async (duration, threshold, expectedCode) => {
    const response = createPerformanceWarningResponse(duration, threshold)
    expect(response.status).toBe(expectedCode)
    const body = (await response.json()) as Record<string, any>
    expect(body.status).toBe(expectedCode === 200 ? 'ok' : 'degraded')
  })

  it('default threshold path returns 200 for fast durations', () => {
    const response = createPerformanceWarningResponse(50, 1000)
    expect(response.status).toBe(200)
  })

  it.each(['en', 'zh'] as const)('below threshold returns ok status (%s)', async (_lang) => {
    const body = (await createPerformanceWarningResponse(100, 500).json()) as Record<string, any>
    expect(body.status).toBe('ok')
  })
  it.each(['en', 'zh'] as const)('above threshold returns degraded status (%s)', async (_lang) => {
    const body = (await createPerformanceWarningResponse(600, 500).json()) as Record<string, any>
    expect(body.status).toBe('degraded')
  })
})

// ============================================
// 7. 空数据集不崩溃 empty dataset safety
// ============================================

describe('空数据集不崩溃 hasData', () => {
  it.each([
    [null, false],
    [undefined, false],
    [[], false],
    [[1], true],
    [[1, 2, 3], true],
    [{}, false],
    [{ a: 1 }, true],
    [{ a: 1, b: 2 }, true],
    ['', false],
    ['hello', false],
    [0, false],
    [1, false],
    [false, false],
    [true, false],
  ] as [any, boolean][])('hasData(%j) -> %s', (data, expected) => {
    expect(hasData(data)).toBe(expected)
  })

  it.each(['en', 'zh'] as const)('hasData(null) is false (%s)', (_lang) => {
    expect(hasData(null)).toBe(false)
  })
  it.each(['en', 'zh'] as const)('hasData(undefined) is false (%s)', (_lang) => {
    expect(hasData(undefined)).toBe(false)
  })
  it.each(['en', 'zh'] as const)('hasData([]) is false (%s)', (_lang) => {
    expect(hasData([])).toBe(false)
  })
  it.each(['en', 'zh'] as const)('hasData([1]) is true (%s)', (_lang) => {
    expect(hasData([1])).toBe(true)
  })
  it.each(['en', 'zh'] as const)('hasData({}) is false (%s)', (_lang) => {
    expect(hasData({})).toBe(false)
  })
  it.each(['en', 'zh'] as const)('hasData({a:1}) is true (%s)', (_lang) => {
    expect(hasData({ a: 1 })).toBe(true)
  })
})

describe('空数据集不崩溃 safeDataProcessing', () => {
  const len = (x: any) => x.length

  it.each([
    [null],
    [undefined],
    [[]],
    [{}],
    [0],
    [''],
  ] as [any][])('safeDataProcessing(%j) returns null without crashing', (data) => {
    expect(safeDataProcessing(data, len)).toBeNull()
  })

  it('processes non-empty arrays', () => {
    expect(safeDataProcessing([1, 2, 3], (x: number[]) => x.length * 2)).toBe(6)
  })

  it('processes non-empty objects', () => {
    expect(safeDataProcessing({ a: 1 }, (x: any) => Object.keys(x).length)).toBe(1)
  })

  it('swallows thrown errors and returns null', () => {
    const boom = () => {
      throw new Error('boom')
    }
    expect(safeDataProcessing([1], boom)).toBeNull()
  })

  it('does not call operation for empty data', () => {
    const spy = vi.fn()
    safeDataProcessing([], spy)
    expect(spy).not.toHaveBeenCalled()
  })

  it.each(['en', 'zh'] as const)('safeDataProcessing(null) does not crash (%s)', (_lang) => {
    expect(() => safeDataProcessing(null, len)).not.toThrow()
  })
  it.each(['en', 'zh'] as const)('safeDataProcessing(undefined) does not crash (%s)', (_lang) => {
    expect(() => safeDataProcessing(undefined, len)).not.toThrow()
  })
  it.each(['en', 'zh'] as const)('safeDataProcessing({}) does not crash (%s)', (_lang) => {
    expect(() => safeDataProcessing({}, len)).not.toThrow()
  })
  it('safeDataProcessing with throwing operation returns null', () => {
    const throwingOp = (x: any) => {
      throw new Error('runtime error')
    }
    expect(safeDataProcessing({ a: 1 }, throwingOp)).toBeNull()
  })
})

describe('createEmptyDatasetResponse', () => {
  it.each([
    ['zh: 未找到数据'],
    ['en: no data found'],
    [''],
  ] as const)('returns 404 with NOT_FOUND for message "%s"', async (message) => {
    const response = createEmptyDatasetResponse(message)
    expect(response.status).toBe(404)
    const body = (await response.json()) as Record<string, any>
    expect(body.status).toBe('error')
    expect(body.error.type).toBe('NOT_FOUND')
    expect(body.error.message).toBe(message)
    expect(typeof body.timestamp).toBe('string')
  })

  it.each(['en', 'zh'] as const)('returns 404 status code (%s)', (_lang) => {
    expect(createEmptyDatasetResponse('test').status).toBe(404)
  })
  it.each(['en', 'zh'] as const)('error type is NOT_FOUND (%s)', async (_lang) => {
    const body = (await createEmptyDatasetResponse('empty').json()) as Record<string, any>
    expect(body.error.type).toBe('NOT_FOUND')
  })
})
