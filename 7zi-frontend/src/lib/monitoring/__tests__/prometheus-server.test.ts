/**
 * Tests for T606 Prometheus metrics integration.
 *
 * Covers:
 * - prometheus-server: normalizePath cardinality guard, recordHttpRequest, getMetricsText
 * - metrics-bridge: edge buffer record/drain
 * - proxy-instrumentation: normalizeProxyPath + recordProxyRequest skips
 * - app/api/metrics route: auth (Bearer/query, dev fail-open, prod fail-closed)
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  normalizePath,
  recordHttpRequest,
  getMetricsText,
} from '../prometheus-server'
import {
  recordHttpObservation,
  drainHttpObservations,
  bufferedCount,
} from '../metrics-bridge'
import {
  normalizeProxyPath,
  recordProxyRequest,
} from '../proxy-instrumentation'

describe('normalizePath (server)', () => {
  it('keeps simple paths intact', () => {
    expect(normalizePath('/api/health')).toBe('/api/health')
    expect(normalizePath('/')).toBe('/')
  })

  it('collapses UUID segments to :id', () => {
    expect(
      normalizePath('/api/users/550e8400-e29b-41d4-a716-446655440000/rooms'),
    ).toBe('/api/users/:id/rooms')
  })

  it('collapses long numeric ids to :id', () => {
    expect(normalizePath('/api/projects/123456')).toBe('/api/projects/:id')
    expect(normalizePath('/api/projects/42')).toBe('/api/projects/42')
  })

  it('caps length at 64 chars', () => {
    const long = '/api/' + 'a'.repeat(200)
    expect(normalizePath(long).length).toBeLessThanOrEqual(64)
  })

  it('empty path becomes /', () => {
    expect(normalizePath('')).toBe('/')
  })
})

describe('normalizeProxyPath (edge mirror)', () => {
  it('matches server behaviour for UUIDs', () => {
    expect(normalizeProxyPath('/api/users/550e8400-e29b-41d4-a716-446655440000')).toBe(
      '/api/users/:id',
    )
  })
})

describe('metrics-bridge buffer', () => {
  beforeEach(() => {
    drainHttpObservations()
  })

  it('records and drains observations', () => {
    recordHttpObservation('GET', '/api/health', 200, 12)
    recordHttpObservation('POST', '/api/auth/login', 401, 30)
    expect(bufferedCount()).toBe(2)
    const drained = drainHttpObservations()
    expect(drained).toHaveLength(2)
    expect(drained[0]).toMatchObject({ method: 'GET', path: '/api/health', status: 200 })
    expect(bufferedCount()).toBe(0)
  })

  it('drain on empty buffer returns []', () => {
    expect(drainHttpObservations()).toEqual([])
  })
})

describe('recordProxyRequest', () => {
  beforeEach(() => {
    drainHttpObservations()
  })

  it('records normal requests into the bridge', () => {
    recordProxyRequest('GET', '/api/projects', 200, 42)
    expect(bufferedCount()).toBe(1)
  })

  it('skips the metrics endpoint itself and _next assets', () => {
    recordProxyRequest('GET', '/api/metrics', 200, 5)
    recordProxyRequest('GET', '/_next/static/chunk.js', 200, 5)
    expect(bufferedCount()).toBe(0)
  })

  it('normalises dynamic segments before buffering', () => {
    recordProxyRequest('GET', '/api/users/550e8400-e29b-41d4-a716-446655440000', 200, 10)
    const drained = drainHttpObservations()
    expect(drained[0].path).toBe('/api/users/:id')
  })
})

describe('prometheus registry output', () => {
  it('exposes http_requests_total and duration histogram after recording', async () => {
    recordHttpRequest('GET', '/api/health', 200, 0.012)
    recordHttpRequest('GET', '/api/health', 500, 1.5)
    const text = await getMetricsText()
    expect(text).toContain('http_requests_total')
    expect(text).toContain('http_request_duration_seconds')
    expect(text).toContain('process_resident_memory_bytes')
    expect(text).toContain('process_heap_bytes')
    expect(text).toContain('app="7zi-frontend"')
  })

  it('normalises paths in recorded series (cardinality guard)', async () => {
    recordHttpRequest('GET', '/api/users/550e8400-e29b-41d4-a716-446655440000', 200, 0.01)
    const text = await getMetricsText()
    expect(text).toContain('/api/users/:id')
    expect(text).not.toContain('550e8400')
  })
})

describe('GET /api/metrics route auth', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetModules()
    process.env = { ...originalEnv, NODE_ENV: 'development' }
    delete process.env.METRICS_TOKEN
  })

  afterEach(() => {
    process.env = originalEnv
    vi.restoreAllMocks()
  })

  async function loadRoute() {
    const mod = await import('@/app/api/metrics/route')
    return mod
  }

  it('serves metrics (dev, no token configured)', async () => {
    const { GET } = await loadRoute()
    const res = await GET(new Request('http://localhost/api/metrics'))
    expect(res.status).toBe(200)
    const body = await res.text()
    expect(body).toContain('http_requests_total')
  })

  it('rejects wrong Bearer token when METRICS_TOKEN is set', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'
    const { GET } = await loadRoute()
    const res = await GET(
      new Request('http://localhost/api/metrics', {
        headers: { Authorization: 'Bearer wrong-token' },
      }),
    )
    expect(res.status).toBe(401)
  })

  it('accepts correct Bearer token', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'
    const { GET } = await loadRoute()
    const res = await GET(
      new Request('http://localhost/api/metrics', {
        headers: { Authorization: 'Bearer secret-token-123' },
      }),
    )
    expect(res.status).toBe(200)
  })

  it('accepts token via query param (debug path)', async () => {
    process.env.METRICS_TOKEN = 'secret-token-123'
    const { GET } = await loadRoute()
    const res = await GET(new Request('http://localhost/api/metrics?token=secret-token-123'))
    expect(res.status).toBe(200)
  })

  it('fails closed in production when METRICS_TOKEN is unset', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    delete process.env.METRICS_TOKEN
    const { GET } = await loadRoute()
    const res = await GET(new Request('http://localhost/api/metrics'))
    expect(res.status).toBe(401)
  })
})
