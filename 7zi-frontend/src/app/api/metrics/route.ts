/**
 * Prometheus metrics endpoint: GET /api/metrics
 *
 * Exposes prom-client metrics (http_requests_total, http_request_duration_seconds,
 * process memory/CPU) for Prometheus scraping.
 *
 * @see monitoring/README.md for scrape job + token setup
 */
import { NextResponse } from 'next/server'
import { getMetricsText, recordHttpRequest } from '@/lib/monitoring/prometheus-server'
import { drainHttpObservations } from '@/lib/monitoring/metrics-bridge'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function isAuthorized(request: Request): boolean {
  const token = process.env.METRICS_TOKEN
  if (!token) {
    // Fail-open only when no token is configured (dev/local). In production
    // the operator MUST set METRICS_TOKEN — see monitoring/README.md.
    return process.env.NODE_ENV !== 'production'
  }
  const auth = request.headers.get('authorization') || ''
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : ''
  const queryToken = new URL(request.url).searchParams.get('token') || ''
  return bearer === token || queryToken === token
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return new NextResponse('unauthorized', { status: 401 })
  }

  try {
    // Drain edge-proxy buffered observations into the real registry first.
    // In single-process / shared-globalThis deployments the proxy and this
    // route see the same buffer; in isolated-worker deployments the /api/*
    // recording fallback in proxy.ts (direct server module import) covers it.
    const buffered = drainHttpObservations()
    for (const obs of buffered) {
      recordHttpRequest(obs.method, obs.path, obs.status, obs.durationMs / 1000)
    }
    const body = await getMetricsText()
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; version=0.0.4; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    })
  } catch (err) {
    console.error('[api/metrics] failed to generate metrics', err)
    return new NextResponse('Error generating metrics', { status: 500 })
  }
}

// Prometheus uses HEAD for health probing in some setups; support it.
export async function HEAD(request: Request) {
  const res = await GET(request)
  return new NextResponse(null, { status: res.status, headers: res.headers })
}
