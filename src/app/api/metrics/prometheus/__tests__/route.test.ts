import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const req = () => new NextRequest('http://localhost/api/metrics/prometheus')
const mocks = vi.hoisted(() => ({ exportPrometheusMetrics: vi.fn() }))
vi.mock('@/lib/monitoring/prometheus', () => ({ exportPrometheusMetrics: mocks.exportPrometheusMetrics }))
import { GET } from '../route'
describe('metrics/prometheus',()=>{
 beforeEach(()=>{ mocks.exportPrometheusMetrics.mockReset() })
 it('200 text/plain on success', async()=>{ mocks.exportPrometheusMetrics.mockResolvedValue('# HELP x\nx 1\n'); const r=await GET(req()); expect(r.status).toBe(200); expect(r.headers.get('Content-Type')).toContain('text/plain'); expect(r.headers.get('Content-Type')).toContain('version=0.0.4') })
 it('body passes through verbatim', async()=>{ mocks.exportPrometheusMetrics.mockResolvedValue('metric_a 42\nmetric_b 7\n'); const r=await GET(req()); expect(await r.text()).toBe('metric_a 42\nmetric_b 7\n') })
 it('Cache-Control no-store on success', async()=>{ mocks.exportPrometheusMetrics.mockResolvedValue('x 1'); const r=await GET(req()); expect(r.headers.get('Cache-Control')).toContain('no-store'); expect(r.headers.get('Cache-Control')).toContain('max-age=0') })
 it('empty metrics string still 200', async()=>{ mocks.exportPrometheusMetrics.mockResolvedValue(''); const r=await GET(req()); expect(r.status).toBe(200); expect(await r.text()).toBe('') })
 it('export rejects Error ->500 formatted', async()=>{ mocks.exportPrometheusMetrics.mockRejectedValueOnce(new Error('boomdb')); const r=await GET(req()); expect(r.status).toBe(500); const t=await r.text(); expect(t).toContain('# ERROR: Failed to export metrics'); expect(t).toContain('# Time:') })
 it('500 content-type text/plain', async()=>{ mocks.exportPrometheusMetrics.mockRejectedValueOnce(new Error('x')); const r=await GET(req()); expect(r.headers.get('Content-Type')).toContain('text/plain') })
 it('non-Error rejection stringified', async()=>{ mocks.exportPrometheusMetrics.mockRejectedValueOnce('plain-fail'); const r=await GET(req()); expect(r.status).toBe(500); expect(await r.text()).toContain('# ERROR: Failed to export metrics') })
 it('calls exporter once per request', async()=>{ mocks.exportPrometheusMetrics.mockResolvedValue('x 1'); await GET(req()); await GET(req()); expect(mocks.exportPrometheusMetrics).toHaveBeenCalledTimes(2) })
 it('dynamic export is force-dynamic', async()=>{ const m=await import('../route'); expect(m.dynamic).toBe('force-dynamic') })
})
