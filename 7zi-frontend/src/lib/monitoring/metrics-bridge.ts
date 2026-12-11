/**
 * Edge-safe bridge between the Next.js proxy (Edge runtime) and the
 * server-side Prometheus registry.
 *
 * Why this exists: `src/proxy.ts` runs on the Edge runtime, where
 * `prom-client` (and Node APIs like process.cpuUsage) are unavailable.
 * Recording metrics directly there would break the proxy.
 *
 * Strategy:
 * - The proxy pushes observations into a lightweight in-memory ring stored
 *   on `globalThis["__7zi_metrics_buffer__"]`.
 * - The Node-runtime `/api/metrics` route drains the buffer into the real
 *   registry on every scrape, then updates system metrics.
 *
 * Buffer cap: 5000 entries; oldest are dropped when full. This bounds
 * memory even if scrapes stop.
 *
 * NOTE: In a multi-replica deployment each replica has its own buffer, but
 * Prometheus scrapes each replica separately, so values stay consistent.
 */

export type HttpObservation = {
  method: string
  path: string
  status: number
  durationMs: number
  ts: number
}

const BUFFER_KEY = '__7zi_metrics_buffer__'
const MAX_BUFFER = 5000

type GlobalWithBuffer = Record<string, unknown> & {
  [BUFFER_KEY]?: HttpObservation[]
}

function getBuffer(): HttpObservation[] {
  const g = globalThis as GlobalWithBuffer
  if (!Array.isArray(g[BUFFER_KEY])) {
    g[BUFFER_KEY] = []
  }
  return g[BUFFER_KEY] as HttpObservation[]
}

/** Record from the edge proxy. Never throws. */
export function recordHttpObservation(
  method: string,
  path: string,
  status: number,
  durationMs: number,
): void {
  try {
    const buf = getBuffer()
    if (buf.length >= MAX_BUFFER) buf.shift()
    buf.push({ method, path, status, durationMs, ts: Date.now() })
  } catch {
    // instrumentation must never break request handling
  }
}

/** Drain all buffered observations (called by /api/metrics on each scrape). */
export function drainHttpObservations(): HttpObservation[] {
  const buf = getBuffer()
  if (buf.length === 0) return []
  const out = buf.slice()
  buf.length = 0
  return out
}

/** Current buffered count (for tests / diagnostics). */
export function bufferedCount(): number {
  return getBuffer().length
}
