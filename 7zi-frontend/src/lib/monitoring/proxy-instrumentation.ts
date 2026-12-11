/**
 * Shared instrumentation helper used by the Edge proxy.
 *
 * The proxy (`src/proxy.ts`) runs on the Edge runtime, so it cannot import
 * `prom-client` or `process.cpuUsage`. Instead it writes into a globalThis
 * ring buffer (`metrics-bridge.ts`) which the Node-runtime `/api/metrics`
 * route drains on each scrape. This module is edge-safe.
 *
 * In single-process deployments (the current 7zi topology: one Node server),
 * proxy and route share the same globalThis, so the buffer is drained
 * by the next scrape. In Vercel/isolated-worker deployments the buffer is
 * per-isolate and the scrape would see nothing — in that case, record
 * metrics from the API routes themselves instead (see README).
 */
import { recordHttpObservation } from './metrics-bridge'

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
const LONG_ID_RE = /\d{4,}/g
const HEX_ID_RE = /[0-9a-f]{16,}/gi

/** Normalise path to a bounded-cardinality label (edge-safe mirror of server impl). */
export function normalizeProxyPath(pathname: string): string {
  let p = pathname
  p = p.replace(UUID_RE, ':id')
  p = p.replace(LONG_ID_RE, ':id')
  p = p.replace(HEX_ID_RE, ':id')
  p = p.replace(/\/{2,}/g, '/')
  if (p.length > 64) p = p.slice(0, 64)
  return p || '/'
}

/**
 * Record one HTTP observation. Fire-and-forget, never throws.
 * Skips the metrics scrape itself and static assets to avoid noise.
 */
export function recordProxyRequest(
  method: string,
  pathname: string,
  status: number,
  durationMs: number,
): void {
  try {
    if (pathname === '/api/metrics') return
    if (pathname.startsWith('/_next/')) return
    recordHttpObservation(method, normalizeProxyPath(pathname), status, durationMs)
  } catch {
    // instrumentation must never break request handling
  }
}
