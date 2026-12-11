// @ts-nocheck
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
vi.mock('@sentry/nextjs', () => ({
  default: { withScope: vi.fn((cb:any)=>cb({setTag:vi.fn(),setLevel:vi.fn()})), captureMessage: vi.fn() },
}))
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
import { POST, GET } from '../route'
import { NextRequest } from 'next/server'
const req = (body:any, raw=false)=> new NextRequest('http://localhost/api/csp-violation',{method:'POST',headers:{'Content-Type':'application/json'},body: raw? body: JSON.stringify(body)})
describe('csp-violation',()=>{
 beforeEach(()=>{ vi.spyOn(console,'error').mockImplementation(()=>{}); delete process.env.SENTRY_DSN })
 afterEach(()=>vi.restoreAllMocks())
 it('GET active status', async()=>{ const r=await GET(); const d=await r.json(); expect(r.status).toBe(200); expect(d.success).toBe(true); expect(d.data.status).toBe('active'); expect(d.data.message).toMatch(/CSP/) })
 it('GET documentation path', async()=>{ const d=await (await GET()).json(); expect(d.data.documentation).toContain('CSP') })
 it('POST valid report received', async()=>{ const r=await POST(req({'csp-report':{blockedURI:'https://evil.com/x.js',violatedDirective:'script-src'}})); const d=await r.json(); expect(r.status).toBe(200); expect(d.data).toEqual({received:true}) })
 it('POST logs violation', async()=>{ await POST(req({'csp-report':{blockedURI:'x'}})); const { logger } = await import('@/lib/logger'); const logged = (console.error as any).mock.calls.some(c=>String(c[0]).includes('[CSP Violation]')) || (logger.warn as any).mock.calls.some(c=>String(c[0]).includes('[CSP Violation]')); expect(logged).toBe(true) })
 it('POST empty object accepted', async()=>{ const r=await POST(req({})); expect(r.status).toBe(200) })
 it('POST array body accepted (no validation)', async()=>{ const r=await POST(req([1,2])); expect(r.status).toBe(200); const d=await r.json(); expect(d.data.received).toBe(true) })
 it('POST invalid JSON -> 400', async()=>{ const r=await POST(req('not-json{',true)); expect(r.status).toBe(400); const d=await r.json(); expect(JSON.stringify(d)).toMatch(/Invalid CSP|BAD_REQUEST|VALIDATION/i) })
 it('POST with SENTRY_DSN captures via Sentry', async()=>{ process.env.SENTRY_DSN='https://key@o.ingest.sentry.io/1'; const Sentry=(await import('@sentry/nextjs')).default; const r=await POST(req({'csp-report':{blockedURI:'https://bad',violatedDirective:'img-src',originalPolicy:'default-src none'}})); expect(r.status).toBe(200); expect(Sentry.withScope).toHaveBeenCalled(); expect(Sentry.captureMessage).toHaveBeenCalledWith(expect.stringContaining('img-src'), expect.objectContaining({level:'warning'})) })
 it('POST Sentry fields extracted', async()=>{ process.env.SENTRY_DSN='x'; const Sentry=(await import('@sentry/nextjs')).default; await POST(req({'csp-report':{blockedURI:'b',violatedDirective:'style-src'}})); const extra=Sentry.captureMessage.mock.calls[0][1]; expect(extra.extra.blockedURI).toBe('b'); expect(extra.extra.violatedDirective).toBe('style-src') })
 it('POST missing csp-report with DSN still succeeds', async()=>{ process.env.SENTRY_DSN='x'; const r=await POST(req({other:1})); expect(r.status).toBe(200) })
})
