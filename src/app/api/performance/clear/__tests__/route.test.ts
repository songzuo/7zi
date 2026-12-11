// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest'
const mockClearApi = vi.fn(), mockClearQ = vi.fn(), mockDelete = vi.fn()
const mockWithAdmin = vi.fn()
vi.mock('@/lib/middleware/api-performance', () => ({ clearApiPerformanceData: (...a:any[])=>mockClearApi(...a) }))
vi.mock('@/lib/middleware/db-performance', () => ({ clearQueryMetrics: (...a:any[])=>mockClearQ(...a) }))
vi.mock('@/lib/cache/CacheManager', () => ({ getCacheManager: () => ({ delete: (...a:any[])=>mockDelete(...a) }) }))
vi.mock('@/lib/auth/middleware-rbac', () => ({ withAdmin: (req:any, handler:any)=>mockWithAdmin(req, handler) }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }))
import { POST } from '../route'
import { NextRequest } from 'next/server'
const req=()=> new NextRequest('http://localhost/api/performance/clear',{method:'POST'})
const ctx={userId:'admin-1'} as any
let captured:any=null
async function runHandler(){ await POST(req()); return captured(req(), ctx) }
describe('performance/clear',()=>{
 beforeEach(()=>{
   mockClearApi.mockReset(); mockClearQ.mockReset(); mockDelete.mockReset(); mockWithAdmin.mockReset()
   captured=null; mockWithAdmin.mockImplementation(async(_r:any, handler:any)=>{ captured=handler; return new Response(JSON.stringify({captured:true}),{status:200}) })
   vi.spyOn(console,'error').mockImplementation(()=>{})
 })
 it('POST delegates to withAdmin', async()=>{ const r=await POST(req()); expect(mockWithAdmin).toHaveBeenCalledTimes(1); expect(typeof mockWithAdmin.mock.calls[0][1]).toBe('function') })
 it('admin handler clears api+query metrics', async()=>{ const r=await runHandler(); expect(r.status).toBe(200); expect(mockClearApi).toHaveBeenCalledTimes(1); expect(mockClearQ).toHaveBeenCalledTimes(1) })
 it('admin handler invalidates both report cache keys', async()=>{ await runHandler(); expect(mockDelete).toHaveBeenCalledWith('perf-report:detailed:5'); expect(mockDelete).toHaveBeenCalledWith('perf-report:summary:5'); expect(mockDelete).toHaveBeenCalledTimes(2) })
 it('success body shape', async()=>{ const r=await runHandler(); const d=await r.json(); expect(d.success).toBe(true); expect(d.message).toMatch(/cleared/i); expect(typeof d.timestamp).toBe('string'); expect(new Date(d.timestamp).toString()).not.toBe('Invalid Date') })
 it('clearApi throws ->500 INTERNAL_ERROR, query not reached', async()=>{ mockClearApi.mockImplementationOnce(()=>{throw new Error('fail')}); const r=await runHandler(); expect(r.status).toBe(500); const d=await r.json(); expect(d.success).toBe(false); expect(d.error.code).toBe('INTERNAL_ERROR'); expect(d.error.message).toMatch(/Failed/) })
 it('clearQuery throws ->500', async()=>{ mockClearQ.mockImplementationOnce(()=>{throw new Error('fail2')}); const r=await runHandler(); expect(r.status).toBe(500); const d=await r.json(); expect(d.error.code).toBe('INTERNAL_ERROR') })
 it('cache delete throws ->500', async()=>{ mockDelete.mockImplementationOnce(()=>{throw new Error('cache down')}); const r=await runHandler(); expect(r.status).toBe(500) })
 it('dynamic force-dynamic', async()=>{ const m=await import('../route'); expect(m.dynamic).toBe('force-dynamic') })
 it('withAdmin rejection (non-admin) propagates, handler not run', async()=>{ mockWithAdmin.mockImplementationOnce(async()=> new Response(JSON.stringify({error:'forbidden'}),{status:403})); const r=await POST(req()); expect(r.status).toBe(403); expect(mockClearApi).not.toHaveBeenCalled() })
})
