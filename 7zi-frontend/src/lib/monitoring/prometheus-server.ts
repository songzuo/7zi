/**
 * Prometheus metrics (server-side) for 7zi platform
 *
 * IMPORTANT (Next.js multi-bundle singleton):
 * - This module MUST be imported via the `@/lib/monitoring/prometheus-server`
 *   path alias ONLY. Do NOT use a relative import: Next.js bundles each
 *   module graph separately, so the same file imported through a different
 *   path would create a **second** registry and metrics recorded in the
 *   proxy would never show up in `/api/metrics`.
 * - To be robust even if both paths end up loaded, metrics are stored on
 *   `globalThis` so the registry survives across bundles/HMR re-loads.
 *
 * This module is edge-incompatible (it uses process.cpuUsage, process.memoryUsage
 * and prom-client). It must NEVER be imported from the Edge-runtime proxy.
 * The proxy only increments via `metrics-bridge.ts` (see report notes).
 */

import client from 'prom-client'

// ---------------------------------------------------------------------------
// Singleton guard (globalThis) — survives HMR + duplicate module graphs
// ---------------------------------------------------------------------------
type MetricsStore = {
  registry: client.Registry
  httpRequestsTotal: client.Counter<'method' | 'path' | 'status'>
  httpRequestDurationSeconds: client.Histogram<'method' | 'path' | 'status'>
  httpRequestDurationRawSeconds: client.Histogram<'method' | 'path' | 'status'>
  processCpuUserSecondsTotal: client.Counter<'mode'>
  processCpuSystemSecondsTotal: client.Counter<'mode'>
  processMemoryRssBytes: client.Gauge<string>
  processHeapBytes: client.Gauge<string>
}

const STORE_KEY = '__7zi_prometheus_store__'

function createMetricsStore(): MetricsStore {
  const registry = new client.Registry()
  registry.setDefaultLabels({
    app: '7zi-frontend',
    version: process.env.npm_package_version || 'unknown',
    environment: process.env.NODE_ENV || 'development',
  })

  // Default Go-style process metrics (Node has no native equivalent; this is
  // the closest set): memstats gauges so dashboards work without node-exporter.
  const processMemoryRssBytes = new client.Gauge({
    name: 'process_resident_memory_bytes',
    help: 'Resident memory size in bytes',
    registers: [registry],
  })
  const processHeapBytes = new client.Gauge({
    name: 'process_heap_bytes',
    help: 'Heap memory used in bytes',
    registers: [registry],
  })

  const httpRequestsTotal = new client.Counter({
    name: 'http_requests_total',
    help: 'Total number of HTTP requests',
    labelNames: ['method', 'path', 'status'],
    registers: [registry],
  })
  const httpRequestDurationSeconds = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'path', 'status'],
    buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5, 10],
    registers: [registry],
  })
  const httpRequestDurationRawSeconds = new client.Histogram({
    name: 'http_request_duration_raw_seconds',
    help: 'HTTP request duration in seconds (raw seconds, for floor-based latency queries)',
    labelNames: ['method', 'path', 'status'],
    buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5, 10],
    registers: [registry],
  })
  const processCpuUserSecondsTotal = new client.Counter({
    name: 'process_cpu_user_seconds_total',
    help: 'Total user CPU time consumed in seconds',
    labelNames: ['mode'],
    registers: [registry],
  })
  const processCpuSystemSecondsTotal = new client.Counter({
    name: 'process_cpu_system_seconds_total',
    help: 'Total system CPU time consumed in seconds',
    labelNames: ['mode'],
    registers: [registry],
  })

  // Seed the baseline garbage gauges so they always exist in output
  processMemoryRssBytes.set(0)
  processHeapBytes.set(0)

  return {
    registry,
    httpRequestsTotal,
    httpRequestDurationSeconds,
    httpRequestDurationRawSeconds,
    processCpuUserSecondsTotal,
    processCpuSystemSecondsTotal,
    processMemoryRssBytes,
    processHeapBytes,
  }
}

const g = globalThis as unknown as Record<string, unknown>
if (!g[STORE_KEY]) {
  g[STORE_KEY] = createMetricsStore()
}
export const metricsStore = g[STORE_KEY] as MetricsStore

// ---------------------------------------------------------------------------
// Path normalisation — bound cardinality
// ---------------------------------------------------------------------------
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const LONG_ID_RE = /\d{4,}/g
const HEX_ID_RE = /[0-9a-f]{16,}/gi

/**
 * Normalise a request path to a bounded-cardinality label value.
 * Replaces dynamic segments (UUID / long numeric id / long hex) with `:id`.
 * Never returns more than ~64 chars so `/api/users/<uuid>/rooms/<id>` collapses.
 */
export function normalizePath(pathname: string): string {
  let p = pathname
  p = p.replace(UUID_RE, ':id')
  p = p.replace(LONG_ID_RE, ':id')
  p = p.replace(HEX_ID_RE, ':id')
  // Collapse repeated slashes, cap length
  p = p.replace(/\/{2,}/g, '/')
  if (p.length > 64) p = p.slice(0, 64)
  return p || '/'
}

// ---------------------------------------------------------------------------
// Recording helpers
// ---------------------------------------------------------------------------
export function recordHttpRequest(
  method: string,
  pathname: string,
  status: number,
  durationSeconds: number
): void {
  const path = normalizePath(pathname)
  const statusStr = String(status)
  try {
    metricsStore.httpRequestsTotal.inc({ method, path, status: statusStr })
    metricsStore.httpRequestDurationSeconds.observe(
      { method, path, status: statusStr },
      durationSeconds
    )
    metricsStore.httpRequestDurationRawSeconds.observe(
      { method, path, status: statusStr },
      durationSeconds
    )
  } catch {
    // never throw from instrumentation — monitoring must not break requests
  }
}

/**
 * Update node process metrics (memory + CPU counters).
 * CPU counters are cumulative; prom-client counters only go up, so we track
 * the delta since the last scrape and inc by that amount.
 */
let lastCpuUsage: NodeJS.CpuUsage | null = null
export function updateSystemMetrics(): void {
  const mem = process.memoryUsage()
  metricsStore.processMemoryRssBytes.set(mem.rss)
  metricsStore.processHeapBytes.set(mem.heapUsed)

  const now = process.cpuUsage(lastCpuUsage ?? undefined)
  if (lastCpuUsage) {
    const userDeltaSec = now.user / 1e6
    const sysDeltaSec = now.system / 1e6
    if (userDeltaSec > 0)
      metricsStore.processCpuUserSecondsTotal.inc({ mode: 'user' }, userDeltaSec)
    if (sysDeltaSec > 0)
      metricsStore.processCpuSystemSecondsTotal.inc({ mode: 'system' }, sysDeltaSec)
  }
  lastCpuUsage = process.cpuUsage()
}

/**
 * Returns the full Prometheus exposition text.
 * Updates system metrics first so the scrape is fresh.
 */
export async function getMetricsText(): Promise<string> {
  updateSystemMetrics()
  return metricsStore.registry.metrics()
}

export const register = metricsStore.registry
