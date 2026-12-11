// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }))
import { GET } from '../route'
import { NextRequest } from 'next/server'
import * as Sentry from '@sentry/nextjs'
const req=(q='')=> new NextRequest(`http://localhost/api/sentry-test${q}`)
describe('sentry-test',()=>{
 const orig=process.env.NEXT_PUBLIC_SENTRY_DSN
 beforeEach(()=>{ vi.clearAllMocks(); delete process.env.NEXT_PUBLIC_SENTRY_DSN })
 afterEach(()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN=orig })
 it('no DSN ->503, no capture', async()=>{ const r=await GET(req('?type=error')); expect(r.status).toBe(503); expect(Sentry.captureException).not.toHaveBeenCalled(); expect(Sentry.captureMessage).not.toHaveBeenCalled() })
 it('no DSN default type also 503', async()=>{ const r=await GET(req()); expect(r.status).toBe(503) })
 it('type=message captures message', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@o.ingest.sentry.io/123456'; const r=await GET(req('?type=message')); expect(r.status).toBe(200); expect(Sentry.captureMessage).toHaveBeenCalledWith('[Sentry Test] API Message Test', expect.objectContaining({level:'info'})); const d=await r.json(); expect(d.data.message).toMatch(/message/i); expect(d.data.details.level).toBe('info') })
 it('default type is message', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; const r=await GET(req()); expect(Sentry.captureMessage).toHaveBeenCalled(); expect(Sentry.captureException).not.toHaveBeenCalled() })
 it('unknown type falls to message branch', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; const r=await GET(req('?type=banana')); expect(r.status).toBe(200); expect(Sentry.captureMessage).toHaveBeenCalled() })
 it('type=error captures exception with name', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; const r=await GET(req('?type=error')); expect(r.status).toBe(200); const [err,ctx]=Sentry.captureException.mock.calls[0]; expect(err).toBeInstanceOf(Error); expect(err.name).toBe('SentryTestError'); expect(ctx.tags.test).toBe('true'); expect(ctx.extra.endpoint).toBe('/api/sentry-test') })
 it('error response details truncated DSN', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abcdefghijklmnopqrstuvwxyz0123456789@x/1'; const r=await GET(req('?type=error')); const d=await r.json(); expect(d.data.details.dsn.length).toBe(33); expect(d.data.details.dsn.endsWith('...')).toBe(true); expect(d.data.details.type).toBe('error'); expect(d.data.details.name).toBe('SentryTestError') })
 it('message response details', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://short@x/1'; const r=await GET(req('?type=message')); const d=await r.json(); expect(d.data.details.type).toBe('message'); expect(d.data.details.dsn).toContain('...') })
 it('capture throws -> error response (500)', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; (Sentry.captureException as any).mockImplementation(()=>{throw new Error('sentry down')}); const r=await GET(req('?type=error')); expect(r.status).toBeGreaterThanOrEqual(400) })
 it('message ctx tags/extra shape', async()=>{ process.env.NEXT_PUBLIC_SENTRY_DSN='https://abc@x/1'; await GET(req('?type=message')); const ctx=(Sentry.captureMessage as any).mock.calls[0][1]; expect(ctx.tags.source).toBe('api'); expect(ctx.extra.method).toBe('GET'); expect(typeof ctx.extra.timestamp).toBe('string') })
})
