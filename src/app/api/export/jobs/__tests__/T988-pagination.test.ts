/** T988 — GET /api/export/jobs 非法分页参数 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({ queryJobs: vi.fn(), auth: vi.fn() }))
vi.mock('@/middleware/auth.middleware', () => ({ authMiddleware: h.auth }))
vi.mock('@/lib/export/service/export-service', () => ({ ExportService: class { queryJobs(...a:any[]){ return h.queryJobs(...a) } } }))
vi.mock('@/lib/logger', () => ({ logger:{ error:vi.fn(), info:vi.fn(), warn:vi.fn(), debug:vi.fn() } }))
import { GET } from '../route'
function req(q:string){ return new NextRequest(`http://localhost/api/export/jobs${q}`) }
describe('T988 GET /api/export/jobs — 非法分页参数',()=>{
  beforeEach(()=>{ vi.clearAllMocks(); h.auth.mockResolvedValue({status:200}); h.queryJobs.mockResolvedValue({jobs:[],total:0,page:1,pageSize:20}) })
  const BAD:any[]=[['?page=abc','page 非数字'],['?page=10abc','page 尾随垃圾'],['?page=Infinity','page Infinity'],['?page=NaN','page NaN'],['?pageSize=abc','pageSize 非数字'],['?pageSize=10abc','pageSize 尾随垃圾'],['?pageSize=Infinity','pageSize Infinity'],['?pageSize=NaN','pageSize NaN'],['?page=abc&pageSize=abc','两者同时非法']]
  for(const [q,label] of BAD) it(`200：${label}（${q}）-> 不传 NaN 给 queryJobs`, async()=>{
    const r=await GET(req(q)); expect(r.status).toBe(200)
    const arg=h.queryJobs.mock.calls[0][0]
    expect(Number.isFinite(arg.page)).toBe(true); expect(Number.isFinite(arg.pageSize)).toBe(true)
    expect(arg.page).toBe(1); expect(arg.pageSize).toBe(20)
  })
  it('200：pageSize=999999 钳制到 1000', async()=>{ await GET(req('?pageSize=999999')); expect(h.queryJobs.mock.calls[0][0].pageSize).toBe(1000) })
  it('200：page=0/pageSize=0 钳制到 1', async()=>{ await GET(req('?page=0&pageSize=0')); const a=h.queryJobs.mock.calls[0][0]; expect(a.page).toBe(1); expect(a.pageSize).toBe(1) })
  it('200：缺省参数', async()=>{ await GET(req('')); const a=h.queryJobs.mock.calls[0][0]; expect(a.page).toBe(1); expect(a.pageSize).toBe(20) })
})
