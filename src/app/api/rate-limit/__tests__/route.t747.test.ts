/**
 * T747 — /api/rate-limit route coverage (<domain src/app/api/rate-limit/route.ts>)
 *
 * REAL code under test: route matchers + error-handler envelopes + the real
 * in-memory MemoryAdapter gateway (REDIS_URL deleted → createRateLimitingGateway
 * falls back to memory storage; isConnected()=true, getType()='memory').
 * Gateway factory itself is NOT mocked in the happy paths.
 * Mock boundary: only `@/lib/rate-limiting-gateway` can be swapped per-test
 * (vi.mock) to force `storage.isConnected()` false / throw → 500 branch.
 * Actual source behaviour locked here (do NOT invent 429 semantics):
 *  - This route is an ADMIN/MANAGEMENT surface: no request quota enforcement,
 *    no 429, no auth check anywhere in the file. GET derives health/stats/
 *    keys/status by pathname suffix; POST handles /adjust and /reset/:l/:id.
 *  - /stats numbers are randomized by the source on each call (range-checked).
 *  - /status numbers are randomized (range/value-shape checked, algorithm by layer).
 *  - Unmatched GET/POST → 404 'Endpoint not found'; POST /adjust without
 *    key/layer → 400; invalid JSON body → 500 via createErrorResponse.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ mode: 'real' as 'real' | 'down' | 'throw' }))
vi.mock('@/lib/rate-limiting-gateway', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/rate-limiting-gateway')>()
  return {
    ...orig,
    createRateLimitingGateway: (opts: never) => {
      if (h.mode === 'real') return orig.createRateLimitingGateway(opts)
      const storage = {
        isConnected: async () => {
          if (h.mode === 'throw') throw new Error('storage exploded')
          return false
        },
        getType: () => 'memory',
      }
      return { storage, middleware: {}, expressMiddleware: undefined }
    },
  }
})
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

const get = (p: string) => new NextRequest(new URL(`http://localhost${p}`))
const post = (p: string, body: unknown) =>
  new NextRequest(new URL(`http://localhost${p}`), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
const rawPost = (p: string, raw: string) =>
  new NextRequest(new URL(`http://localhost${p}`), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: raw,
  })

beforeEach(() => {
  h.mode = 'real'
  delete process.env.REDIS_URL
  delete process.env.REDIS_CLUSTER_URL
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('T747 rate-limit GET', () => {
  it('GET /health → 200 healthy with real memory storage type', async () => {
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/health'))
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.success).toBe(true)
    expect(j.data.status).toBe('healthy')
    expect(j.data.storage).toEqual({ type: 'memory', connected: true })
    expect(typeof j.data.timestamp).toBe('string')
  })

  it('GET /health with disconnected storage → unhealthy (boundary locked)', async () => {
    h.mode = 'down'
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/health'))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(j.data.status).toBe('unhealthy')
    expect(j.data.storage.connected).toBe(false)
  })

  it('GET /stats → 200 with derived arithmetic: allowed+rejected=total, rejectionRate, 5% rejected', async () => {
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/stats'))
    expect(res.status).toBe(200)
    const j = await res.json()
    const d = j.data
    expect(d.totalRequests).toBeGreaterThanOrEqual(5000)
    expect(d.allowedRequests + d.rejectedRequests).toBe(d.totalRequests)
    expect(d.rejectionRate).toBeCloseTo(d.rejectedRequests / d.totalRequests, 10)
    expect(d.rejectionRate).toBeGreaterThan(0.04); expect(d.rejectionRate).toBeLessThan(0.06)
    expect(d.storage.type).toBe('memory')
    expect(d.byLayer.global).toEqual({ allowed: 0, rejected: 0 })
    expect(d.byAlgorithm['token-bucket']).toEqual({ allowed: 0, rejected: 0 })
  })

  it('GET /keys → 200 fixed demo key list with count/cursor=6 (pattern/count accepted, unused)', async () => {
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/keys?pattern=ip:*&count=2'))
    expect(res.status).toBe(200)
    const d = (await res.json()).data
    expect(d.count).toBe(6); expect(d.cursor).toBe(6)
    expect(d.keys).toContain('ip:192.168.1.100')
    expect(d.keys).toContain('api-key:sk_live_456')
    expect(d.keys).toContain('user:user_456')
    expect(d.keys).toHaveLength(6)
  })

  it('GET /keys without params still 200 with same list', async () => {
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/keys'))
    expect(res.status).toBe(200)
    expect((await res.json()).data.keys).toHaveLength(6)
  })

  it('GET /status/ip/1.2.3.4 → key/layer echo, limit=100, sliding-window, ranges', async () => {
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/status/ip/1.2.3.4'))
    expect(res.status).toBe(200)
    const d = (await res.json()).data
    expect(d.key).toBe('ip:1.2.3.4'); expect(d.layer).toBe('ip')
    expect(d.limit).toBe(100)
    expect(d.algorithm).toBe('sliding-window')
    expect(d.currentCount).toBeGreaterThanOrEqual(0); expect(d.currentCount).toBeLessThan(50)
    expect(d.remaining).toBeGreaterThanOrEqual(50); expect(d.remaining).toBeLessThan(100)
    expect(d.resetTime).toBeGreaterThan(Date.now() - 1000)
    expect(d.storage).toBe('memory')
  })

  it('GET /status/api-key/sk_x → algorithm token-bucket; different identifiers isolate key echo', async () => {
    const { GET } = await import('../route')
    const a = (await (await GET(get('/api/rate-limit/status/api-key/sk_x'))).json()).data
    expect(a.algorithm).toBe('token-bucket'); expect(a.key).toBe('api-key:sk_x')
    const b = (await (await GET(get('/api/rate-limit/status/user/u9'))).json()).data
    expect(b.key).toBe('user:u9'); expect(b.algorithm).toBe('sliding-window')
  })

  it('GET unknown suffix → 404 Endpoint not found envelope', async () => {
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/nope'))
    expect(res.status).toBe(404)
    const j = await res.json()
    expect(j.success).toBe(false)
    expect(j.error.message).toContain('Endpoint not found')
  })

  it('GET bare /api/rate-limit (no subpath) → 404', async () => {
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit'))
    expect(res.status).toBe(404)
  })

  it('storage throw → 500 error envelope (createErrorResponse)', async () => {
    h.mode = 'throw'
    const { GET } = await import('../route')
    const res = await GET(get('/api/rate-limit/health'))
    expect(res.status).toBe(500)
    const j = await res.json()
    expect(j.success).toBe(false)
    expect(JSON.stringify(j)).toContain('storage exploded')
  })
})

describe('T747 rate-limit POST', () => {
  it('POST /adjust with key+layer → 200 success message', async () => {
    const { POST } = await import('../route')
    const res = await POST(post('/api/rate-limit/adjust', { key: 'ip:1.1.1.1', layer: 'ip', newLimit: 500 }))
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.success).toBe(true)
    expect(j.data.message).toBe('Rate limit adjusted successfully')
  })

  it('POST /adjust missing key → 400', async () => {
    const { POST } = await import('../route')
    const res = await POST(post('/api/rate-limit/adjust', { layer: 'user' }))
    expect(res.status).toBe(400)
    const j = await res.json()
    expect(j.success).toBe(false)
    expect(j.error.message).toContain('Key and layer are required')
  })

  it('POST /adjust missing layer → 400; empty body object → 400', async () => {
    const { POST } = await import('../route')
    expect((await POST(post('/api/rate-limit/adjust', { key: 'k' }))).status).toBe(400)
    expect((await POST(post('/api/rate-limit/adjust', {}))).status).toBe(400)
  })

  it('POST /reset/:layer/:id → 200 with deleted=true and echoed key', async () => {
    const { POST } = await import('../route')
    const res = await POST(post('/api/rate-limit/reset/ip/9.9.9.9', {}))
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.data.message).toBe('Rate limit reset successfully')
    expect(j.data.data).toEqual({ key: 'ip:9.9.9.9', deleted: true })
  })

  it('POST /reset/user/u1 echoes user key (layer isolation)', async () => {
    const { POST } = await import('../route')
    const j = await (await POST(post('/api/rate-limit/reset/user/u1', {}))).json()
    expect(j.data.data.key).toBe('user:u1')
  })

  it('POST unknown path → 404 Endpoint not found', async () => {
    const { POST } = await import('../route')
    const res = await POST(post('/api/rate-limit/whatever', { a: 1 }))
    expect(res.status).toBe(404)
    expect((await res.json()).error.message).toContain('Endpoint not found')
  })

  it('POST invalid JSON body → 500 (request.json() throws handled by catch)', async () => {
    const { POST } = await import('../route')
    const res = await POST(rawPost('/api/rate-limit/adjust', '{not json'))
    expect(res.status).toBe(500)
    expect((await res.json()).success).toBe(false)
  })

  it('no 429/quota enforcement in this admin route: repeated /adjust and /reset stay 200', async () => {
    const { POST } = await import('../route')
    for (let i = 0; i < 5; i++) {
      expect((await POST(post('/api/rate-limit/adjust', { key: `k${i}`, layer: 'ip' }))).status).toBe(200)
      expect((await POST(post(`/api/rate-limit/reset/ip/id${i}`, {}))).status).toBe(200)
    }
  })

  it('no auth branch in source: unauthenticated requests still succeed (locked actual behaviour)', async () => {
    const { GET, POST } = await import('../route')
    expect((await GET(get('/api/rate-limit/stats'))).status).toBe(200)
    expect((await POST(post('/api/rate-limit/adjust', { key: 'k', layer: 'global' }))).status).toBe(200)
  })
})
