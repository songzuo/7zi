/**
 * Health Monitor Test Utilities
 *
 * Shared fixtures + fake-timer helpers for the health-monitor test suite.
 * All suites use `vi.useFakeTimers()` so no test ever waits on wall-clock time.
 */

import { vi } from 'vitest'
import type {
  ServiceInstance,
  ServiceHealth,
  HealthCheckConfig,
  HealthCheckResult,
  HealthCheckResponse,
  HealthStatus,
  InstanceHealth,
  HealthAlert
} from '../types'
import { DEFAULT_HEALTH_CHECK_CONFIG } from '../types'
import type { FailureRecord } from '../FailureDetector'

/** Fixed base time so every timestamp in assertions is deterministic. */
export const BASE_TIME = new Date('2026-01-01T00:00:00.000Z')

/**
 * Build a full HealthCheckConfig, merging nested retry / circuitBreaker blocks
 * (the HealthChecker constructor replaces nested objects wholesale, so a partial
 * nested object would silently drop required fields).
 */
export function makeCheckConfig(
  overrides: Partial<HealthCheckConfig> = {}
): HealthCheckConfig {
  return {
    ...DEFAULT_HEALTH_CHECK_CONFIG,
    ...overrides,
    retry: { ...DEFAULT_HEALTH_CHECK_CONFIG.retry, ...(overrides.retry ?? {}) },
    circuitBreaker: {
      ...DEFAULT_HEALTH_CHECK_CONFIG.circuitBreaker,
      ...(overrides.circuitBreaker ?? {})
    }
  }
}

export function createMockInstance(
  id: string,
  name = 'test-service',
  overrides: Partial<ServiceInstance> = {}
): ServiceInstance {
  return {
    id,
    name,
    version: '1.0.0',
    endpoint: `http://${name}-${id}:8080`,
    healthPath: '/health',
    tags: ['test'],
    metadata: {},
    registeredAt: BASE_TIME.toISOString(),
    weight: 1,
    priority: 1,
    ...overrides
  }
}

export function createMockHealthResponse(
  status: HealthStatus,
  overrides: Partial<HealthCheckResponse> = {}
): HealthCheckResponse {
  return {
    status,
    timestamp: BASE_TIME.toISOString(),
    responseTimeMs: 100,
    components: [
      { name: 'database', status: 'up', type: 'database' },
      { name: 'cache', status: 'up', type: 'cache' }
    ],
    ...overrides
  }
}

/** Build a fake fetch response object. */
export function mockOkResponse(body: Partial<HealthCheckResponse> = {}) {
  return {
    ok: true,
    json: async () => createMockHealthResponse('healthy', body)
  }
}

export function makeInstanceHealth(
  overrides: Partial<InstanceHealth> = {}
): InstanceHealth {
  return {
    instanceId: 'inst-1',
    endpoint: 'http://localhost:8080',
    status: 'unknown',
    circuitBreakerState: 'closed',
    consecutiveFailures: 0,
    consecutiveSuccesses: 0,
    avgResponseTimeMs: 0,
    responseTimeHistory: [],
    errorRate: 0,
    uptimePercentage: 100,
    totalChecks: 0,
    totalFailures: 0,
    ...overrides
  }
}

export function makeCheckResult(
  overrides: Partial<HealthCheckResult> = {}
): HealthCheckResult {
  return {
    request: {
      instanceId: 'inst-1',
      type: 'liveness',
      timestamp: BASE_TIME.toISOString(),
      requestId: 'req-1'
    },
    response: {
      status: 'healthy',
      timestamp: BASE_TIME.toISOString(),
      responseTimeMs: 100,
      components: []
    },
    success: true,
    durationMs: 100,
    executedAt: BASE_TIME.toISOString(),
    attempt: 1,
    ...overrides
  }
}

/**
 * Build `count` check results. `failedRatio` = share of results that failed.
 */
export function makeCheckResults(
  count: number,
  opts: {
    failedRatio?: number
    durationMs?: number
    errorType?: 'timeout' | 'connection' | 'response' | 'parse' | 'unknown'
  } = {}
): HealthCheckResult[] {
  const { failedRatio = 0, durationMs = 100, errorType = 'connection' } = opts
  const failedCount = Math.round(count * failedRatio)
  return Array.from({ length: count }, (_, i) => {
    const failed = i < failedCount
    return makeCheckResult({
      success: !failed,
      durationMs,
      executedAt: BASE_TIME.toISOString(),
      error: failed
        ? { code: 'CHECK_FAILED', message: 'boom', type: errorType }
        : undefined,
      response: {
        status: failed ? 'unhealthy' : 'healthy',
        timestamp: BASE_TIME.toISOString(),
        responseTimeMs: durationMs,
        components: []
      }
    })
  })
}

export function makeAlert(overrides: Partial<HealthAlert> = {}): HealthAlert {
  return {
    id: 'alert-1',
    name: 'error_rate_high - inst-1',
    serviceId: 'inst-1',
    instanceId: 'inst-1',
    severity: 'high',
    status: 'active',
    message: 'something broke',
    timestamp: BASE_TIME.toISOString(),
    relatedAlerts: [],
    labels: {},
    annotations: {},
    ...overrides
  }
}

/**
 * Install a deterministic Math.random so retry backoff jitter is 0.
 * (HealthChecker.calculateBackoff adds `delay * jitterFactor * Math.random()`.)
 */
export function stubRandom(value = 0) {
  return vi.spyOn(Math, 'random').mockReturnValue(value)
}

/**
 * Await an async operation that may await timers, advancing the fake clock in
 * small steps until the promise settles.
 *
 * Why not one big jump? The default retry backoff is 1000ms + 2000ms =
 * 3000ms, while the circuit breaker's resetTimeout is 30s. A single big jump
 * would either fail to flush the backoff (the promise never settles) or sail
 * past the circuit reset and mask the "request blocked while open" behaviour.
 * Stepping keeps the clock below the reset timeout while still draining the
 * backoff.
 */
const STEP_MS = 25
const MAX_ADVANCE_MS = 8000

export async function withTimers<T>(
  promise: Promise<T>,
  maxMs = MAX_ADVANCE_MS
): Promise<T> {
  let settled = false
  const tracked = promise.then(
    (v) => {
      settled = true
      return v
    },
    (e) => {
      settled = true
      throw e
    }
  )
  // Attach a no-op handler so a rejection is never "unhandled" while we pump.
  tracked.catch(() => undefined)

  let elapsed = 0
  while (!settled && elapsed < maxMs) {
    await vi.advanceTimersByTimeAsync(STEP_MS)
    elapsed += STEP_MS
  }
  return tracked
}

/** Build a full ServiceHealth entry for the dashboard. */
export function makeServiceHealth(
  overrides: Partial<ServiceHealth> = {}
): ServiceHealth {
  return {
    serviceName: 'test-service',
    status: 'healthy',
    totalInstances: 3,
    healthyInstances: 3,
    unhealthyInstances: 0,
    degradedInstances: 0,
    instances: [],
    lastChecked: BASE_TIME.toISOString(),
    healthScore: 100,
    alerts: [],
    ...overrides
  }
}

/** Build a FailureRecord for the recovery manager. */
export function makeFailure(overrides: Partial<FailureRecord> = {}): FailureRecord {
  return {
    id: 'fail-1',
    instanceId: 'inst-1',
    type: 'circuit_breaker_open',
    severity: 'critical',
    timestamp: BASE_TIME.toISOString(),
    message: 'Circuit breaker is open',
    details: {},
    occurrences: 1,
    firstOccurrence: BASE_TIME.toISOString(),
    lastOccurrence: BASE_TIME.toISOString(),
    resolved: false,
    relatedFailures: [],
    ...overrides
  }
}
