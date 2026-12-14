import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }))
import { GET } from '../route'
import { NextRequest } from 'next/server'
import * as Sentry from '@sentry/nextjs'
const req = (q = '') => new NextRequest(`http://localhost/api/sentry-test${q}`)
type CaptureContextLike = { tags?: Record<string, string>; extra?: Record<string, unknown> }
function asCaptureContext(value: unknown): CaptureContextLike | undefined {
  return typeof value === 'object' && value !== null ? (value as CaptureContextLike) : undefined
}
function capturedExceptionCall(): [unknown, CaptureContextLike | undefined] {
  const call: readonly unknown[] | undefined = vi.mocked(Sentry.captureException).mock.calls[0]
  if (!call) throw new Error('captureException was not called')
  return [call[0], asCaptureContext(call[1])]
}
function capturedMessageContext(): CaptureContextLike | undefined {
  const call: readonly unknown[] | undefined = vi.mocked(Sentry.captureMessage).mock.calls[0]
  return asCaptureContext(call?.[1])
}
describe('sentry-test',()=>{
 const orig=process.env.NEXT_PUBLIC_SENTRY_DSN
 const origEnabled=process.env.ENABLE_SENTRY_TEST
 beforeEach(()=>{ vi.clearAllMocks(); delete process.env.NEXT_PUBLIC_SENTRY_DSN; process.env.ENABLE_SENTRY_TEST='true' })
 afterEach(()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN=orig; process.env.ENABLE_SENTRY_TEST=origEnabled })
 it('disabled endpoint ->404, no capture', async()=>{ delete process.env.ENABLE_SENTRY_TEST; const r=await GET(req('?type=error')); expect(r.status).toBe(404); expect(Sentry.captureException).not.toHaveBeenCalled(); expect(Sentry.captureMessage).not.toHaveBeenCalled() })
 it('no DSN ->503, no capture', async()=>{ const r=await GET(req('?type=error')); expect(r.status).toBe(503); expect(Sentry.captureException).not.toHaveBeenCalled(); expect(Sentry.captureMessage).not.toHaveBeenCalled() })
 it('no DSN default type also 503', async()=>{ const r=await GET(req()); expect(r.status).toBe(503) })
 it('type=message captures message', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@o.ingest.sentry.io/123456'; const r=await GET(req('?type=message')); expect(r.status).toBe(200); expect(Sentry.captureMessage).toHaveBeenCalledWith('[Sentry Test] API Message Test', expect.objectContaining({level:'info'})); const d=await r.json(); expect(d.data.message).toMatch(/message/i); expect(d.data.details.level).toBe('info') })
 it('default type is message', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; const r=await GET(req()); expect(Sentry.captureMessage).toHaveBeenCalled(); expect(Sentry.captureException).not.toHaveBeenCalled() })
 it('T1004：unknown type → 400 且不发 Sentry 事件', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; const r=await GET(req('?type=banana')); expect(r.status).toBe(400); expect(Sentry.captureMessage).not.toHaveBeenCalled(); expect(Sentry.captureException).not.toHaveBeenCalled() })
 it('type=error captures exception with name', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; const r=await GET(req('?type=error')); expect(r.status).toBe(200); const [err, ctx] = capturedExceptionCall(); expect(err).toBeInstanceOf(Error); expect((err as Error).name).toBe('SentryTestError'); expect(ctx?.tags?.test).toBe('true'); expect(ctx?.extra?.endpoint).toBe('/api/sentry-test') })
 it('error response details', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abcdefghijklmnopqrstuvwxyz0123456789@x/1'; const r=await GET(req('?type=error')); const d=await r.json(); expect(d.data.details.type).toBe('error'); expect(d.data.details.name).toBe('SentryTestError') })
 it('message response details', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://short@x/1'; const r=await GET(req('?type=message')); const d=await r.json(); expect(d.data.details.type).toBe('message'); expect(d.data.details.level).toBe('info') })
 it('capture throws -> error response (500)', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; vi.mocked(Sentry.captureException).mockImplementation(() => { throw new Error('sentry down') }); const r=await GET(req('?type=error')); expect(r.status).toBeGreaterThanOrEqual(400) })
 it('message ctx tags/extra shape', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; await GET(req('?type=message')); const ctx = capturedMessageContext(); expect(ctx?.tags?.source).toBe('api'); expect(ctx?.extra?.method).toBe('GET'); expect(typeof ctx?.extra?.timestamp).toBe('string') })
})
