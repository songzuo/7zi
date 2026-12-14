// @vitest-environment node
/**
 * T681-A — PassiveHealthReporter extras + HealthChecker retry/circuit extras.
 * Fake timers only; no real sleep. fetch is the mocked external boundary.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { PassiveHealthReporter } from '../PassiveHealthReporter'
import type { HeartbeatPayload } from '../PassiveHealthReporter'
import { HealthChecker } from '../HealthChecker'
import {
  BASE_TIME,
  createMockInstance,
  makeCheckConfig,
  stubRandom,
  withTimers,
} from './test-utils'

const originalFetch = global.fetch

function hb(over: Partial<HeartbeatPayload> = {}): HeartbeatPayload {
  return {
    instanceId: 'inst-1',
    serviceName: 'svc',
    version: '1.0.0',
    status: 'healthy',
    timestamp: BASE_TIME.toISOString(),
    ...over,
  }
}
const metric = (name: string, value: number) => ({ name, value, unit: 'ms', labels: {} })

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

describe('T681-A PassiveHealthReporter', () => {
  it('A1 first heartbeat registers: message Instance registered, health init unknown counters', () => {
    const r = new PassiveHealthReporter()
    const events: any[] = []
    r.onEvent((e) => events.push(e))
    const out = r.receiveHeartbeat(hb())
    expect(out).toEqual({ success: true, message: 'Instance registered', status: 'healthy' })
    expect(r.isRegistered('inst-1')).toBe(true)
    const h = r.getInstanceHealth('inst-1')!
    expect(h.status).toBe('healthy')
    expect(h.totalChecks).toBe(0)
    expect(h.uptimePercentage).toBe(100)
    expect(h.circuitBreakerState).toBe('closed')
    expect(r.getHeartbeatRecord('inst-1')!.totalHeartbeats).toBe(1)
    expect(events).toHaveLength(1)
    expect(events[0].type).toBe('health.status.changed')
    expect(events[0].payload).toMatchObject({ previousStatus: 'unknown', newStatus: 'healthy', source: 'heartbeat' })
  })

  it('A2 second heartbeat same status: Heartbeat received, no status event, totalChecks increments', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb())
    const events: any[] = []
    r.onEvent((e) => events.push(e))
    const out = r.receiveHeartbeat(hb({ timestamp: new Date(BASE_TIME.getTime() + 1000).toISOString() }))
    expect(out.message).toBe('Heartbeat received')
    expect(events).toHaveLength(0)
    expect(r.getInstanceHealth('inst-1')!.totalChecks).toBe(1)
    expect(r.getHeartbeatRecord('inst-1')!.totalHeartbeats).toBe(2)
  })

  it('A3 status change emits event and merges metadata shallowly', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb({ metadata: { a: 1, b: 1 } }))
    const events: any[] = []
    r.onEvent((e) => events.push(e))
    r.receiveHeartbeat(hb({ status: 'degraded', metadata: { b: 2, c: 3 } }))
    expect(events).toHaveLength(1)
    expect(events[0].payload).toMatchObject({ previousStatus: 'healthy', newStatus: 'degraded' })
    expect(r.getHeartbeatRecord('inst-1')!.metadata).toEqual({ a: 1, b: 2, c: 3 })
    expect(r.getInstanceHealth('inst-1')!.status).toBe('degraded')
  })

  it('A4 metrics: response_time/error_rate/rps extracted, others kept in custom only', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb({ details: { metrics: [metric('response_time', 250), metric('error_rate', 0.2), metric('rps', 42), metric('cpu', 9)] } }))
    const m = r.getMetrics('inst-1')
    expect(m).toHaveLength(1)
    expect(m[0].id).toBe('inst-1')
    expect(m[0].responseTime.avg).toBe(250)
    expect(m[0].errors.rate).toBe(0.2)
    expect(m[0].throughput.rps).toBe(42)
    expect(m[0].custom).toHaveLength(4)
    expect(m[0].responseTime.p95).toBe(0)
    expect(m[0].availability.uptimePercentage).toBe(100)
  })

  it('A5 empty metrics array stores nothing; getMetrics unknown = []', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb({ details: { metrics: [] } }))
    expect(r.getMetrics('inst-1')).toEqual([])
    expect(r.getMetrics('nope')).toEqual([])
  })

  it('A6 getMetrics limit returns last N entries (slice -limit)', () => {
    const r = new PassiveHealthReporter()
    for (let i = 0; i < 5; i++) {
      r.receiveHeartbeat(hb({ details: { metrics: [metric('rps', i)] }, timestamp: BASE_TIME.toISOString() }))
    }
    expect(r.getMetrics('inst-1').map((m) => m.throughput.rps)).toEqual([0, 1, 2, 3, 4])
    expect(r.getMetrics('inst-1', 2).map((m) => m.throughput.rps)).toEqual([3, 4])
    expect(r.getMetrics('inst-1', 0)).toHaveLength(5) // limit falsy -> all
  })

  it('A7 metrics capped at 100 entries', () => {
    const r = new PassiveHealthReporter()
    for (let i = 0; i < 105; i++) {
      r.receiveHeartbeat(hb({ details: { metrics: [metric('rps', i)] } }))
    }
    const m = r.getMetrics('inst-1')
    expect(m).toHaveLength(100)
    expect(m[0].throughput.rps).toBe(5)
    expect(m[99].throughput.rps).toBe(104)
  })

  it('A8 stale boundary: exactly threshold not stale, threshold+1 stale', () => {
    const r = new PassiveHealthReporter({ staleThresholdMs: 90000 })
    r.receiveHeartbeat(hb())
    vi.setSystemTime(BASE_TIME.getTime() + 90000)
    expect(r.getStaleInstances()).toHaveLength(0)
    vi.setSystemTime(BASE_TIME.getTime() + 90001)
    expect(r.getStaleInstances().map((x) => x.instanceId)).toEqual(['inst-1'])
  })

  it('A9 cleanup: missed<max leaves healthy; missed>=max marks unhealthy + event; fresh heartbeat resets missed', async () => {
    // maxMissed=2 with threshold 1000: at t=3000 missed=2 (unhealthy) and
    // timeSince=3000 not yet > 3x threshold (auto-unregister), so still registered.
    const r = new PassiveHealthReporter({ staleThresholdMs: 1000, maxMissedHeartbeats: 2, cleanupIntervalMs: 1000 })
    r.receiveHeartbeat(hb())
    const events: any[] = []
    r.onEvent((e) => events.push(e))
    r.start()
    await vi.advanceTimersByTimeAsync(1000) // t+1000 not >1000
    expect(r.getInstanceHealth('inst-1')!.status).toBe('healthy')
    await vi.advanceTimersByTimeAsync(1000) // missed=1 < 2
    expect(r.getInstanceHealth('inst-1')!.status).toBe('healthy')
    await vi.advanceTimersByTimeAsync(1000) // missed=2 >= max
    expect(r.getInstanceHealth('inst-1')!.status).toBe('unhealthy')
    expect(events.some((e) => e.payload?.reason === 'missed_heartbeats')).toBe(true)
    // fresh heartbeat resets consecutiveMissed and status to payload
    r.receiveHeartbeat(hb({ status: 'healthy', timestamp: new Date(Date.now()).toISOString() }))
    expect(r.getHeartbeatRecord('inst-1')!.consecutiveMissed).toBe(0)
    expect(r.getInstanceHealth('inst-1')!.status).toBe('healthy')
    r.stop()
  })

  it('A10 very stale (>3x threshold) is unregistered by cleanup, instance_timeout event emitted', async () => {
    const r = new PassiveHealthReporter({ staleThresholdMs: 1000, maxMissedHeartbeats: 99, cleanupIntervalMs: 1000 })
    r.receiveHeartbeat(hb())
    const events: any[] = []
    r.onEvent((e) => events.push(e))
    r.start()
    await vi.advanceTimersByTimeAsync(5000)
    expect(r.isRegistered('inst-1')).toBe(false)
    expect(r.getInstanceHealth('inst-1')).toBeUndefined()
    expect(events.some((e) => e.payload?.reason === 'instance_timeout')).toBe(true)
    r.stop()
  })

  it('A11 autoCleanup=false start() creates no timer; stop() is safe no-op', async () => {
    const r = new PassiveHealthReporter({ staleThresholdMs: 1000, autoCleanup: false, cleanupIntervalMs: 100 })
    r.receiveHeartbeat(hb())
    r.start()
    r.stop()
    await vi.advanceTimersByTimeAsync(10000)
    expect(r.getInstanceHealth('inst-1')!.status).toBe('healthy')
    expect(r.getHeartbeatRecord('inst-1')!.consecutiveMissed).toBe(0)
  })

  it('A12 updateConfig lowering staleThreshold makes existing record stale; getAll copies are independent maps', () => {
    const r = new PassiveHealthReporter({ staleThresholdMs: 10_000_000 })
    r.receiveHeartbeat(hb())
    vi.setSystemTime(BASE_TIME.getTime() + 5000)
    expect(r.getStaleInstances()).toHaveLength(0)
    r.updateConfig({ staleThresholdMs: 1000 })
    expect(r.getStaleInstances()).toHaveLength(1)
    const all = r.getAllInstanceHealth()
    all.delete('inst-1')
    expect(r.getInstanceHealth('inst-1')).toBeDefined()
    expect(r.getAllHeartbeats()).toHaveLength(1)
    expect(r.getHeartbeatRecord('unknown')).toBeUndefined()
  })

  it('A13 throwing event callback is swallowed; other subscribers still receive', () => {
    const r = new PassiveHealthReporter()
    const got: any[] = []
    r.onEvent(() => { throw new Error('sink boom') })
    r.onEvent((e) => got.push(e))
    expect(() => r.receiveHeartbeat(hb())).not.toThrow()
    expect(got).toHaveLength(1)
  })

  it('A14 unregisterInstance drops heartbeat/health/metrics; re-register starts fresh counters', () => {
    const r = new PassiveHealthReporter()
    r.receiveHeartbeat(hb({ details: { metrics: [metric('rps', 1)] } }))
    r.unregisterInstance('inst-1')
    expect(r.isRegistered('inst-1')).toBe(false)
    expect(r.getMetrics('inst-1')).toEqual([])
    const out = r.receiveHeartbeat(hb())
    expect(out.message).toBe('Instance registered')
    expect(r.getHeartbeatRecord('inst-1')!.totalHeartbeats).toBe(1)
    expect(r.getInstanceHealth('inst-1')!.totalChecks).toBe(0)
  })
})

describe('T681-A HealthChecker retry/backoff/parse extras', () => {
  function failingFetch() {
    return vi.fn(async () => { throw new Error('conn refused') })
  }
  function okFetch(body: any, ok = true) {
    return vi.fn(async () => ({ ok, json: async () => body }))
  }

  it('B1 retry exhausts maxAttempts, backoff 1000 then 2000 (fake clock), final CHE CK_FAILED connection', async () => {
    global.fetch = failingFetch() as any
    const checker = new HealthChecker(makeCheckConfig({
      retry: { enabled: true, maxAttempts: 3, initialDelayMs: 1000, maxDelayMs: 10000, backoffMultiplier: 2, jitterFactor: 0 },
      circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 },
    }))
    const inst = createMockInstance('retry-1')
    checker.registerInstance(inst)
    const p = checker.checkHealth(inst)
    await withTimers(p, 20000)
    const res = await p
    expect(res.attempt).toBe(3)
    expect(res.success).toBe(false)
    expect(res.error).toMatchObject({ code: 'CHECK_FAILED', type: 'connection' })
    expect(res.response.status).toBe('unhealthy')
    expect((global.fetch as any).mock.calls.length).toBe(3)
    // elapsed fake time >= 1000+2000 backoff
    expect(Date.now() - BASE_TIME.getTime()).toBeGreaterThanOrEqual(3000)
  })

  it('B2 retry succeeds on 2nd attempt: attempt=2, success, no second backoff consumed', async () => {
    let n = 0
    global.fetch = vi.fn(async () => {
      n++
      if (n === 1) throw new Error('flaky')
      return { ok: true, json: async () => ({ status: 'healthy', components: [] }) }
    }) as any
    const checker = new HealthChecker(makeCheckConfig({
      retry: { enabled: true, maxAttempts: 3, initialDelayMs: 1000, maxDelayMs: 10000, backoffMultiplier: 2, jitterFactor: 0 },
      circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 },
    }))
    const inst = createMockInstance('retry-ok')
    checker.registerInstance(inst)
    const p = checker.checkHealth(inst)
    await withTimers(p, 20000)
    const res = await p
    expect(res.success).toBe(true)
    expect(res.attempt).toBe(2)
    expect(n).toBe(2)
  })

  it('B3 HTTP 500 with healthy body: success=false (ok gate) but executeCheck result returned, attempt=1, no error field', async () => {
    global.fetch = okFetch({ status: 'healthy', components: [] }, false) as any
    const checker = new HealthChecker(makeCheckConfig({ retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }))
    const inst = createMockInstance('http500')
    checker.registerInstance(inst)
    const res = await checker.checkHealth(inst)
    expect(res.success).toBe(false)
    expect(res.attempt).toBe(1)
    expect(res.error).toBeUndefined()
    expect(res.response.status).toBe('healthy')
    // health: consecutiveFailures=1 -> degraded (below failureThreshold 3)
    expect(checker.getInstanceHealth('http500')!.status).toBe('degraded')
    expect(checker.getInstanceHealth('http500')!.errorRate).toBe(1)
  })

  it('B4 status mapping table via response body (case-insensitive), degraded body still success=true', async () => {
    const cases: Array<[string, string, boolean]> = [
      ['UP', 'healthy', true], ['Ok', 'healthy', true], ['warning', 'degraded', true],
      ['DOWN', 'unhealthy', false], ['error', 'unhealthy', false], ['weird', 'unknown', true], [undefined as any, 'unknown', true],
    ]
    for (const [body, expected, success] of cases) {
      global.fetch = okFetch({ status: body, components: [] }) as any
      const checker = new HealthChecker(makeCheckConfig({ retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }))
      const inst = createMockInstance('map-' + String(body))
      checker.registerInstance(inst)
      const res = await checker.checkHealth(inst)
      expect(res.response.status).toBe(expected)
      expect(res.success).toBe(success)
    }
  })

  it('B5 request headers carry check id/type and URL is endpoint+healthPath', async () => {
    const f = okFetch({ status: 'healthy', components: [{ name: 'db', status: 'up', type: 'database' }], version: '2.1' })
    global.fetch = f as any
    const checker = new HealthChecker(makeCheckConfig({ retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }))
    const inst = createMockInstance('hdr', 'svc-x', { endpoint: 'http://h:9', healthPath: '/ready' })
    checker.registerInstance(inst)
    const res = await checker.checkHealth(inst, 'readiness')
    const [url, init] = (f as any).mock.calls[0]
    expect(url).toBe('http://h:9/ready')
    expect(init.method).toBe('GET')
    expect(init.headers['X-Health-Check-Type']).toBe('readiness')
    expect(init.headers['X-Health-Check-Id']).toBe(res.request.requestId)
    expect(res.response.version).toBe('2.1')
    expect(res.response.components).toHaveLength(1)
  })

  it('B6 status transitions: degraded after 1 fail, unhealthy at failureThreshold, healthy only after successThreshold successes', async () => {
    let ok = false
    global.fetch = vi.fn(async () => ok
      ? { ok: true, json: async () => ({ status: 'healthy', components: [] }) }
      : { ok: false, json: async () => ({ status: 'healthy', components: [] }) }) as any
    const checker = new HealthChecker(makeCheckConfig({
      failureThreshold: 2, successThreshold: 2,
      retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 },
    }))
    const inst = createMockInstance('trans')
    checker.registerInstance(inst)
    await checker.checkHealth(inst)
    expect(checker.getInstanceHealth('trans')!.status).toBe('degraded')
    await checker.checkHealth(inst)
    expect(checker.getInstanceHealth('trans')!.status).toBe('unhealthy')
    ok = true
    await checker.checkHealth(inst)
    // 1 success < successThreshold 2: prior status 'unhealthy' persists (no branch matches)
    expect(checker.getInstanceHealth('trans')!.status).toBe('unhealthy')
    await checker.checkHealth(inst)
    expect(checker.getInstanceHealth('trans')!.status).toBe('healthy')
    const h = checker.getInstanceHealth('trans')!
    expect(h.totalChecks).toBe(4)
    expect(h.totalFailures).toBe(2)
    expect(h.errorRate).toBe(0.5)
  })

  it('B7 checkHistory limit slice + unknown instance empty; responseTimeHistory cap 5 verified via avg', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: 'healthy', components: [] }) })) as any
    const checker = new HealthChecker(makeCheckConfig({ retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }))
    const inst = createMockInstance('hist')
    checker.registerInstance(inst)
    for (let i = 0; i < 3; i++) await checker.checkHealth(inst)
    expect(checker.getCheckHistory('hist')).toHaveLength(3)
    expect(checker.getCheckHistory('hist', 2)).toHaveLength(2)
    expect(checker.getCheckHistory('hist', 0)).toHaveLength(3)
    expect(checker.getCheckHistory('ghost')).toEqual([])
    const h = checker.getInstanceHealth('hist')!
    expect(h.responseTimeHistory.length).toBeLessThanOrEqual(5)
    expect(h.lastSuccess).toBeDefined()
  })

  it('B8 getAllInstanceHealth returns copy map; unregister removes all traces', async () => {
    global.fetch = okFetch({ status: 'healthy', components: [] }) as any
    const checker = new HealthChecker(makeCheckConfig({ circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }))
    checker.registerInstance(createMockInstance('cp-1'))
    const all = checker.getAllInstanceHealth()
    expect(all.size).toBe(1)
    all.delete('cp-1')
    expect(checker.getInstanceHealth('cp-1')).toBeDefined()
    checker.unregisterInstance('cp-1')
    expect(checker.getInstanceHealth('cp-1')).toBeUndefined()
    expect(checker.getCheckHistory('cp-1')).toEqual([])
  })

  it('B9 checkAll parallel honours maxConcurrent batches shape: 3 instances all checked', async () => {
    global.fetch = okFetch({ status: 'healthy', components: [] }) as any
    const checker = new HealthChecker(makeCheckConfig({ parallel: true, maxConcurrent: 2, retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }))
    for (const id of ['p1', 'p2', 'p3']) checker.registerInstance(createMockInstance(id))
    const res = await checker.checkAll()
    expect(res.size).toBe(3)
    expect([...res.values()].every((r) => r.success)).toBe(true)
    expect((global.fetch as any).mock.calls.length).toBe(3)
  })

  it('B10 scheduled periodic check fires after intervalMs via fake timers only when running', async () => {
    global.fetch = okFetch({ status: 'healthy', components: [] }) as any
    const checker = new HealthChecker(makeCheckConfig({ intervalMs: 5000, retry: { enabled: false, maxAttempts: 1, initialDelayMs: 100, maxDelayMs: 1000, backoffMultiplier: 2, jitterFactor: 0 }, circuitBreaker: { enabled: false, failureThreshold: 5, failureRateThreshold: 0.5, timeWindowMs: 60000, resetTimeoutMs: 30000, minimumNumberOfCalls: 10 } }))
    const inst = createMockInstance('sched')
    checker.registerInstance(inst)
    checker.start()
    expect((global.fetch as any).mock.calls.length).toBe(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect((global.fetch as any).mock.calls.length).toBe(1)
    expect(checker.getInstanceHealth('sched')!.totalChecks).toBe(1)
    checker.stop()
    await vi.advanceTimersByTimeAsync(15000)
    expect((global.fetch as any).mock.calls.length).toBe(1)
  })
})
