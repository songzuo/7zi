import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))
vi.mock('@/lib/auth/middleware-rbac', () => ({
  withUserAuth: vi.fn(async (req: NextRequest, h: any) => {
    if (!req.headers.get('authorization')) return Response.json({ error: 'unauthorized' }, { status: 401 })
    return h(req, { userId: 'u1' })
  }),
}))
vi.mock('@/lib/sse/stream', () => ({
  getGlobalStreamManager: vi.fn(() => ({ addClient: vi.fn(() => ({})), removeClient: vi.fn() })),
}))
import { GET } from '../route'
beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })
function sseReq(auth = true) {
  return new NextRequest('http://localhost/api/stream/analytics?x=1', {
    headers: { accept: 'text/event-stream', ...(auth ? { authorization: 'Bearer xxxxxxxxxx' } : {}) },
  })
}
async function readFirstChunk(res: Response) {
  const reader = res.body!.getReader(); const dec = new TextDecoder()
  const { value } = await reader.read(); const text = dec.decode(value)
  await reader.cancel().catch(() => {})
  return text
}
describe('GET /api/stream/analytics', () => {
  it('no auth -> 401 from withUserAuth, handler not run', async () => {
    const r = await GET(sseReq(false)); expect(r.status).toBe(401)
  })
  it('auth + SSE accept -> 200, SSE headers, X-Client-ID, first connected event', async () => {
    const r = await GET(sseReq()); expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toContain('text/event-stream')
    expect(r.headers.get('cache-control')).toContain('no-cache')
    expect(r.headers.get('connection')).toBe('keep-alive')
    expect(r.headers.get('x-client-id')).toBeTruthy()
    const text = await readFirstChunk(r)
    expect(text).toContain('event: connected'); expect(text).toContain('CPU')
  })
  it('auth but non-SSE accept -> validation error 400', async () => {
    const req = new NextRequest('http://localhost/api/stream/analytics', { headers: { accept: 'application/json', authorization: 'Bearer xxxxxxxxxx' } })
    const r = await GET(req); expect(r.status).toBe(400)
  })
  it('auth, no accept header -> 400', async () => {
    const req = new NextRequest('http://localhost/api/stream/analytics', { headers: { authorization: 'Bearer xxxxxxxxxx' } })
    const r = await GET(req); expect(r.status).toBe(400)
  })
  it('Accept case-insensitive text/event-stream accepted', async () => {
    const req = new NextRequest('http://localhost/api/stream/analytics', { headers: { accept: 'Text/Event-Stream', authorization: 'Bearer xxxxxxxxxx' } })
    const r = await GET(req); expect(r.status).toBe(200); await readFirstChunk(r)
  })
})
