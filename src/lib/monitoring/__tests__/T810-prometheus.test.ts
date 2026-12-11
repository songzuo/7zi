// @ts-nocheck
/**
 * T810 — monitoring/prometheus.ts
 * PrometheusExporter + prometheusExporter singleton + exportPrometheusMetrics.
 *
 * Real source API (verified by reading prometheus.ts):
 * - NO registerMetric/collector registry; export() is stateless and builds
 *   all lines from process.* + the 3 middleware getters + private
 *   formatMetric/escapeLabelValue/calculatePercentile.
 * - HistogramMetric type is declared but never emitted (no _bucket/_sum/_count);
 *   MetricType 'histogram'|'summary' never produced by export().
 * Stubs ONLY: the 3 middleware getters + @/lib/logger. Exporter logic runs real.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const apiMock = vi.hoisted(() => vi.fn())
const rateMock = vi.hoisted(() => vi.fn())
const dbMock = vi.hoisted(() => vi.fn())
const loggerMock = vi.hoisted(() => ({
  debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(),
}))

vi.mock('@/lib/middleware/api-performance', () => ({ getApiPerformanceReport: apiMock }))
vi.mock('@/lib/middleware/rate-limit', () => ({ getRateLimitStats: rateMock }))
vi.mock('@/lib/middleware/db-performance', () => ({ getQueryMetricsSummary: dbMock }))
vi.mock('@/lib/logger', () => ({ logger: loggerMock }))

import { PrometheusExporter, prometheusExporter, exportPrometheusMetrics } from '../prometheus'

function fullApi() {
  return {
    summary: {
      totalRequests: 100, successfulRequests: 90, failedRequests: 10,
      averageDuration: 250, maxDuration: 1000, minDuration: 50,
      slowRequests: 5, errors: { 500: 6, 404: 4 },
    },
    slowRequests: Array.from({ length: 20 }, (_, i) => ({
      requestId: `r${i}`, method: 'GET', path: '/x', statusCode: 200,
      duration: (i + 1) * 10, timestamp: 0, success: true,
    })),
    routes: {
      '/api/users': { count: 40, avgDuration: 200, maxDuration: 900, minDuration: 10, errors: 4, errorRate: 10, slowRequests: 2, slowRequestRate: 5 },
      '/api/search?q="x"': { count: 10, avgDuration: 100, maxDuration: 300, minDuration: 20, errors: 1, errorRate: 10, slowRequests: 0, slowRequestRate: 0 },
    },
  }
}
function fullDb() {
  return {
    total: 500, avgDuration: 20, minDuration: 1, maxDuration: 800, successRate: 0.98,
    slowQueries: [{}, {}, {}], errorQueries: [{}],
    byOperation: {
      select: { count: 300, avgDuration: 10, errorRate: 0.01 },
      'ins"ert\\x': { count: 200, avgDuration: 30, errorRate: 2 },
    },
    recentErrors: [],
  }
}
function fullRate() { return { totalEntries: 7, trackedPaths: ['/a', '/b', '/c'], totalRequests: 42 } }

function emptyApi() {
  return { summary: { totalRequests: 0, successfulRequests: 0, failedRequests: 0, averageDuration: 0, maxDuration: 0, minDuration: 0, slowRequests: 0, errors: {} }, slowRequests: [], routes: {} }
}
function emptyDb() {
  return { total: 0, avgDuration: 0, minDuration: 0, maxDuration: 0, successRate: 0, slowQueries: [], errorQueries: [], byOperation: {}, recentErrors: [] }
}

beforeEach(() => {
  vi.clearAllMocks()
  apiMock.mockReturnValue(fullApi())
  dbMock.mockReturnValue(fullDb())
  rateMock.mockReturnValue(fullRate())
})

const lineFor = (out: string, name: string, labelSub?: string) =>
  out.split('\n').find(l => l.startsWith(name + (labelSub ? `{${labelSub}` : ' ')) || l.startsWith(`${name}{${labelSub ?? ''}`))

describe('T810 prometheus exporter', () => {
  it('01 singleton is a PrometheusExporter instance', () => {
    expect(prometheusExporter).toBeInstanceOf(PrometheusExporter)
  })
  it('02 fresh instances are distinct; stub-derived lines identical (system metrics excluded: live rss/uptime change per call)', async () => {
    const a = new PrometheusExporter(); const b = new PrometheusExporter()
    expect(a).not.toBe(b)
    const sys = /nodejs_|process_uptime_seconds/g
    const strip = (s: string) => s.split('\n').filter(l => !sys.test(l)).join('\n')
    expect(strip(await a.export())).toBe(strip(await b.export()))
  })
  it('03 export ends with trailing newline and is a string', async () => {
    const out = await new PrometheusExporter().export()
    expect(typeof out).toBe('string'); expect(out.endsWith('\n')).toBe(true)
  })
  it('04 system: heap total gauge present with HELP/TYPE', async () => {
    const out = await prometheusExporter.export()
    expect(out).toContain('# HELP nodejs_heap_size_total_bytes Process heap size from Node.js in bytes')
    expect(out).toContain('# TYPE nodejs_heap_size_total_bytes gauge')
    expect(lineFor(out, 'nodejs_heap_size_total_bytes')).toMatch(/ \d+$/)
  })
  it('05 system: heap used / external / rss / uptime / eventloop-lag(o gauge =0)', async () => {
    const out = await prometheusExporter.export()
    for (const n of ['nodejs_heap_size_used_bytes', 'nodejs_external_memory_bytes', 'nodejs_process_resident_set_size_bytes', 'process_uptime_seconds'])
      expect(lineFor(out, n), n).toBeTruthy()
    expect(out).toContain('# TYPE nodejs_eventloop_lag_seconds gauge')
    expect(lineFor(out, 'nodejs_eventloop_lag_seconds')).toBe('nodejs_eventloop_lag_seconds 0')
  })
  it('06 http counters map summary totals verbatim with _total suffix + TYPE counter', async () => {
    const out = await prometheusExporter.export()
    expect(out).toContain('# TYPE http_requests_total counter')
    expect(lineFor(out, 'http_requests_total')).toBe('http_requests_total 100')
    expect(lineFor(out, 'http_requests_success_total')).toBe('http_requests_success_total 90')
    expect(lineFor(out, 'http_requests_error_total')).toBe('http_requests_error_total 10')
    expect(lineFor(out, 'http_requests_slow_total')).toBe('http_requests_slow_total 5')
  })
  it('07 http durations converted ms->s (/1000): avg/max/min', async () => {
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'http_request_duration_seconds')).toBe('http_request_duration_seconds 0.25')
    expect(lineFor(out, 'http_request_duration_max_seconds')).toBe('http_request_duration_max_seconds 1')
    expect(lineFor(out, 'http_request_duration_min_seconds')).toBe('http_request_duration_min_seconds 0.05')
    expect(out).toContain('# TYPE http_request_duration_seconds gauge')
  })
  it('08 per-status-code counters from summary.errors with status label', async () => {
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'http_requests_by_status_total', 'status="500"')).toBe('http_requests_by_status_total{status="500"} 6')
    expect(lineFor(out, 'http_requests_by_status_total', 'status="404"')).toBe('http_requests_by_status_total{status="404"} 4')
    expect(out).toContain('# HELP http_requests_by_status_total Total number of HTTP requests by status code')
  })
  it('09 per-route counter/avg-duration/error-rate; errorRate divided by 100', async () => {
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'http_requests_by_route_total', 'route="/api/users"')).toBe('http_requests_by_route_total{route="/api/users"} 40')
    expect(lineFor(out, 'http_request_duration_by_route_seconds', 'route="/api/users"')).toBe('http_request_duration_by_route_seconds{route="/api/users"} 0.2')
    expect(lineFor(out, 'http_error_rate_by_route', 'route="/api/users"')).toBe('http_error_rate_by_route{route="/api/users"} 0.1')
  })
  it('10 label escaping: quote in route escaped as \\"', async () => {
    const out = await prometheusExporter.export()
    expect(out).toContain('route="/api/search?q=\\"x\\""')
  })
  it('11 p95/p99 from slowRequests durations: ceil(n*p)-1 indexing', async () => {
    const out = await prometheusExporter.export()
    // 20 items 10..200ms: p95 -> idx ceil(19)-1=18 ->190ms; p99 -> idx ceil(19.8)-1=19 ->200ms
    expect(lineFor(out, 'http_request_duration_p95_seconds')).toBe('http_request_duration_p95_seconds 0.19')
    expect(lineFor(out, 'http_request_duration_p99_seconds')).toBe('http_request_duration_p99_seconds 0.2')
  })
  it('12 p95/p99 omitted when slowRequests empty (calculatePercentile null)', async () => {
    apiMock.mockReturnValue({ ...fullApi(), slowRequests: [] })
    const out = await prometheusExporter.export()
    expect(out).not.toContain('http_request_duration_p95_seconds')
    expect(out).not.toContain('http_request_duration_p99_seconds')
  })
  it('13 single slowRequest: p95=p99=that duration (index clamped >=0)', async () => {
    apiMock.mockReturnValue({ ...fullApi(), slowRequests: [{ duration: 500 }] })
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'http_request_duration_p95_seconds')).toBe('http_request_duration_p95_seconds 0.5')
    expect(lineFor(out, 'http_request_duration_p99_seconds')).toBe('http_request_duration_p99_seconds 0.5')
  })
  it('14 db: total counter, avg duration /1000, slow count = slowQueries.length, successRate raw', async () => {
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'db_queries_total')).toBe('db_queries_total 500')
    expect(lineFor(out, 'db_query_duration_seconds')).toBe('db_query_duration_seconds 0.02')
    expect(lineFor(out, 'db_queries_slow_total')).toBe('db_queries_slow_total 3')
    expect(lineFor(out, 'db_query_success_rate')).toBe('db_query_success_rate 0.98')
  })
  it('15 db byOperation: count/avg/1000/errorRate RAW (quirk: not /100 unlike route errorRate)', async () => {
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'db_queries_by_operation_total', 'operation="select"')).toBe('db_queries_by_operation_total{operation="select"} 300')
    expect(lineFor(out, 'db_query_duration_by_operation_seconds', 'operation="select"')).toBe('db_query_duration_by_operation_seconds{operation="select"} 0.01')
    expect(lineFor(out, 'db_query_error_rate_by_operation', 'operation="select"')).toBe('db_query_error_rate_by_operation{operation="select"} 0.01')
    expect(lineFor(out, 'db_query_error_rate_by_operation', 'operation="ins\\"ert\\\\x"')).toBe('db_query_error_rate_by_operation{operation="ins\\"ert\\\\x"} 2')
  })
  it('16 label escaping: backslash doubled and quote escaped (backslash first)', async () => {
    const out = await prometheusExporter.export()
    expect(out).toContain('operation="ins\\"ert\\\\x"')
  })
  it('17 label escaping: newline in label value becomes literal \\n', async () => {
    dbMock.mockReturnValue({ ...fullDb(), byOperation: { 'a\nb': { count: 1, avgDuration: 5, errorRate: 0 } } })
    const out = await prometheusExporter.export()
    expect(out).toContain('operation="a\\nb"')
    expect(out).not.toContain('operation="a\nb"')
  })
  it('18 rate-limit: entries gauge (quirk: _total name but TYPE gauge), trackedPaths.length, requests counter', async () => {
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'rate_limit_entries_total')).toBe('rate_limit_entries_total 7')
    expect(out).toContain('# TYPE rate_limit_entries_total gauge')
    expect(lineFor(out, 'rate_limit_tracked_paths')).toBe('rate_limit_tracked_paths 3')
    expect(lineFor(out, 'rate_limit_requests_total')).toBe('rate_limit_requests_total 42')
    expect(out).toContain('# TYPE rate_limit_requests_total counter')
  })
  it('19 HELP line precedes TYPE precedes sample for a metric', async () => {
    const out = await prometheusExporter.export()
    const iH = out.indexOf('# HELP http_requests_total'); const iT = out.indexOf('# TYPE http_requests_total')
    const iV = out.indexOf('http_requests_total 100')
    expect(iH).toBeGreaterThan(-1); expect(iH).toBeLessThan(iT); expect(iT).toBeLessThan(iV)
  })
  it('20 quirk locked: HELP/TYPE repeated per sample (duplicate HELP for labelled metric)', async () => {
    const out = await prometheusExporter.export()
    expect(out.split('# HELP http_requests_by_status_total').length - 1).toBe(2)
  })
  it('21 no histogram/summary exposition emitted (no _bucket/_sum/_count, no TYPE histogram/summary)', async () => {
    const out = await prometheusExporter.export()
    expect(out).not.toContain('_bucket'); expect(out).not.toContain('# TYPE db_queries_total histogram')
    expect(out).not.toMatch(/# TYPE .* (histogram|summary)\b/)
  })
  it('22 exporter calls each of the 3 getters exactly once per export', async () => {
    await prometheusExporter.export()
    expect(apiMock).toHaveBeenCalledTimes(1); expect(dbMock).toHaveBeenCalledTimes(1); expect(rateMock).toHaveBeenCalledTimes(1)
  })
  it('23 empty state: no by-status/by-route/by-operation/p95 lines, core zero lines remain', async () => {
    apiMock.mockReturnValue(emptyApi()); dbMock.mockReturnValue(emptyDb())
    rateMock.mockReturnValue({ totalEntries: 0, trackedPaths: [], totalRequests: 0 })
    const out = await prometheusExporter.export()
    expect(out).not.toContain('http_requests_by_status_total')
    expect(out).not.toContain('http_requests_by_route_total')
    expect(out).not.toContain('db_queries_by_operation_total')
    expect(out).not.toContain('p95')
    expect(lineFor(out, 'http_requests_total')).toBe('http_requests_total 0')
    expect(lineFor(out, 'rate_limit_tracked_paths')).toBe('rate_limit_tracked_paths 0')
    expect(out).toContain('nodejs_heap_size_used_bytes')
  })
  it('24 value reflection: changing stub values changes output (no caching)', async () => {
    apiMock.mockReturnValue({ ...fullApi(), summary: { ...fullApi().summary, totalRequests: 777 } })
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'http_requests_total')).toBe('http_requests_total 777')
  })
  it('25 exportPrometheusMetrics returns export string and logs debug once', async () => {
    const out = await exportPrometheusMetrics()
    expect(out).toContain('http_requests_total 100')
    expect(loggerMock.debug).toHaveBeenCalledWith('[Prometheus] Metrics exported successfully')
    expect(loggerMock.error).not.toHaveBeenCalled()
  })
  it('26 exportPrometheusMetrics rethrows and logs error when a getter throws', async () => {
    const err = new Error('boom'); apiMock.mockImplementation(() => { throw err })
    await expect(exportPrometheusMetrics()).rejects.toBe(err)
    expect(loggerMock.error).toHaveBeenCalledWith('[Prometheus] Failed to export metrics', err)
  })
  it('27 direct export() rejects when db getter throws (no logger swallow at this layer)', async () => {
    dbMock.mockImplementation(() => { throw new Error('db down') })
    await expect(prometheusExporter.export()).rejects.toThrow('db down')
  })
  it('28 float formatting: fractional seconds printed without fixed rounding', async () => {
    apiMock.mockReturnValue({ ...fullApi(), summary: { ...fullApi().summary, averageDuration: 333 } })
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'http_request_duration_seconds')).toBe('http_request_duration_seconds 0.333')
  })
  it('29 trackedPaths length (not totalEntries) drives rate_limit_tracked_paths', async () => {
    rateMock.mockReturnValue({ totalEntries: 99, trackedPaths: ['/only'], totalRequests: 1 })
    const out = await prometheusExporter.export()
    expect(lineFor(out, 'rate_limit_tracked_paths')).toBe('rate_limit_tracked_paths 1')
    expect(lineFor(out, 'rate_limit_entries_total')).toBe('rate_limit_entries_total 99')
  })
  it('30 sections order: system before http before db before rate-limit', async () => {
    const out = await prometheusExporter.export()
    const idx = (s: string) => out.indexOf(s)
    expect(idx('nodejs_heap_size_total_bytes')).toBeLessThan(idx('http_requests_total 100'))
    expect(idx('http_requests_total 100')).toBeLessThan(idx('db_queries_total 500'))
    expect(idx('db_queries_total 500')).toBeLessThan(idx('rate_limit_entries_total 7'))
  })
})
