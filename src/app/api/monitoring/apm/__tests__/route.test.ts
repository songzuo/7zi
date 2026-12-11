import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const sentryStatus = { isInitialized: true, hasDsn: true, environment: 'test', release: '1.0', tracesSampleRate: 0.1, profilesSampleRate: 0.05, debug: false }
const agentStats = { totalAgents: 2, totalTasks: 10, completedTasks: 7, failedTasks: 1, activeTasks: 2, avgTaskDuration: 42, totalTokens: 999 }
vi.mock('@/lib/monitoring', () => ({
  sentryClient: { startSpan: vi.fn(() => ({ end: vi.fn() })), getStatus: vi.fn(() => (globalThis as any).__sentryStatus), captureException: vi.fn() },
  agentTracker: { getGlobalStats: vi.fn(() => (globalThis as any).__agentStats) },
}))
vi.mock('@/lib/tracing', () => ({
  getCurrentTraceContext: vi.fn(() => (globalThis as any).__trace),
  injectTraceContext: vi.fn(() => ({ traceparent: '00-t-s-01' })),
  getGlobalContextStorage: vi.fn(() => ({ getActiveSpans: () => [1, 2, 3] })),
}))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))
import { GET, HEAD } from '../route'
import { sentryClient } from '@/lib/monitoring'
const req = () => new NextRequest('http://localhost/api/monitoring/apm')
beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as any).__sentryStatus = { ...sentryStatus }; (globalThis as any).__agentStats = { ...agentStats }; (globalThis as any).__trace = undefined
  vi.mocked(sentryClient.startSpan).mockReturnValue({ end: vi.fn() } as never)
})
describe('GET /api/monitoring/apm', () => {
  it('enabled shape, headers, metrics aggregation', async () => {
    const r = await GET(req()); expect(r.status).toBe(200)
    expect(r.headers.get('cache-control')).toContain('max-age=10'); expect(r.headers.get('x-response-time')).toMatch(/ms$/)
    const j = await r.json(); expect(j.success).toBe(true); expect(j.timestamp).toBeTruthy()
    expect(j.data.apm.status).toBe('enabled'); expect(j.data.apm.sentry.tracesSampleRate).toBe(0.1)
    expect(j.data.apm.tracing.activeSpans).toBe(3)
    expect(j.data.agentTasks).toEqual(agentStats)
    expect(j.data.performance.memory.percentage).toBe(Math.round((j.data.performance.memory.used / 512) * 100))
    expect(j.data.performance.uptime).toBeGreaterThanOrEqual(0)
  })
  it('disabled when sentry not initialized', async () => {
    ;(globalThis as any).__sentryStatus = { ...sentryStatus, isInitialized: false, hasDsn: false }
    const j = await (await GET(req())).json(); expect(j.data.apm.status).toBe('disabled'); expect(j.data.apm.sentry.dsn).toBe(false)
  })
  it('zero agent stats (empty data) passes through', async () => {
    ;(globalThis as any).__agentStats = { totalAgents: 0, totalTasks: 0, completedTasks: 0, failedTasks: 0, activeTasks: 0, avgTaskDuration: 0, totalTokens: 0 }
    const j = await (await GET(req())).json(); expect(j.data.agentTasks.totalTasks).toBe(0)
  })
  it('trace context propagates sentry-trace + injected headers', async () => {
    ;(globalThis as any).__trace = { traceId: 't123', spanId: 's456', sampled: true }
    const r = await GET(req()); expect(r.headers.get('sentry-trace')).toBe('t123-s456-1'); expect(r.headers.get('traceparent')).toBeTruthy()
    const j = await r.json(); expect(j.data.apm.tracing.traceId).toBe('t123')
  })
  it('unsampled trace -> sentry-trace suffix 0', async () => {
    ;(globalThis as any).__trace = { traceId: 't', spanId: 's', sampled: false }
    const r = await GET(req()); expect(r.headers.get('sentry-trace')).toBe('t-s-0')
  })
  it('span null tolerated', async () => {
    vi.mocked(sentryClient.startSpan).mockReturnValue(null as never)
    const r = await GET(req()); expect(r.status).toBe(200)
  })
  it('getStatus throws -> 500 + captureException', async () => {
    vi.mocked(sentryClient.getStatus).mockImplementationOnce(() => { throw new Error('sentry boom') })
    const r = await GET(req()); expect(r.status).toBe(500); expect((await r.json()).success).toBe(false)
    expect(sentryClient.captureException).toHaveBeenCalled()
  })
  it('ignores query params (no time-window param in impl)', async () => {
    const r = await GET(new NextRequest('http://localhost/api/monitoring/apm?from=1&to=2')); expect(r.status).toBe(200)
  })
})
describe('HEAD /api/monitoring/apm', () => {
  it('200 null body', async () => {
    const r = await HEAD(); expect(r.status).toBe(200); expect(await r.json()).toBeNull()
  })
})
