/** T988 — GET /api/ratings 非法分页 + rating 边界参数 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/feedback/anti-spam', () => ({ detectSpam: vi.fn(() => Promise.resolve({ is_spam:false, reason:'', score:0 })) }))
vi.mock('@/lib/db/index', () => ({ getDatabaseAsync: vi.fn() }))
vi.mock('@/lib/logger', () => ({ logger:{ auth:vi.fn(), error:vi.fn(), info:vi.fn(), warn:vi.fn() } }))
vi.mock('@/lib/api/api-logger', () => ({ logRequestStart: vi.fn(() => ({ path:'/api/ratings', method:'GET' })), logRequestComplete: vi.fn(), logRequestError: vi.fn() }))
vi.mock('@/lib/api/error-handler', () => ({
  createSuccessResponse: vi.fn((data,status=200)=> new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}})),
  createErrorResponse: vi.fn((e)=> new Response(JSON.stringify({error:String(e)}),{status:500,headers:{'Content-Type':'application/json'}})),
  createValidationError: vi.fn((m)=> new Response(JSON.stringify({error:m}),{status:400,headers:{'Content-Type':'application/json'}})),
  createUnauthorizedError: vi.fn((m)=> new Response(JSON.stringify({error:m}),{status:401,headers:{'Content-Type':'application/json'}})),
  createForbiddenError: vi.fn((m)=> new Response(JSON.stringify({error:m}),{status:403,headers:{'Content-Type':'application/json'}})),
  createNotFoundError: vi.fn((m)=> new Response(JSON.stringify({error:m}),{status:404,headers:{'Content-Type':'application/json'}})),
}))
vi.mock('@/lib/db/query-optimizations', () => ({ getOptimizedRatingStats: vi.fn(()=>Promise.resolve({average:3.5,total:0,distribution:{}})) }))
vi.mock('@/lib/auth/jwt', () => ({ verify: vi.fn(async()=>({valid:true,payload:{sub:'admin-1',role:'admin',roles:['admin']}})) }))
const mockDb={query:vi.fn(),queryRows:vi.fn(),prepare:vi.fn(),exec:vi.fn(),batch:vi.fn(),pragma:vi.fn(),getConnection:vi.fn(),beginTransaction:vi.fn(),commit:vi.fn(),rollback:vi.fn(),isInTransaction:vi.fn().mockReturnValue(false)}
const { getDatabaseAsync } = await import('@/lib/db/index')
const { GET } = await import('../route')
function listSqlParams(){ const c=mockDb.queryRows.mock.calls.find((x:any)=>String(x[0]).includes('LIMIT ? OFFSET ?')); return (c?.[1] as unknown[]|undefined) ?? [] }
function allSql(){ return mockDb.queryRows.mock.calls.map((c:any)=>String(c[0])).join('\n') }
describe('T988 GET /api/ratings — 非法 query 参数',()=>{
  beforeEach(()=>{ vi.clearAllMocks(); vi.mocked(getDatabaseAsync).mockResolvedValue(mockDb); mockDb.queryRows.mockReturnValueOnce([{total:0}]).mockReturnValueOnce([]) })
  const BAD_PAGE:any[]=[['?page=abc','page 非数字'],['?page=10abc','page 带尾随垃圾串'],['?page=Infinity','page 为 Infinity'],['?page=NaN','page 为 NaN 字面量'],['?per_page=abc','per_page 非数字'],['?per_page=10abc','per_page 带尾随垃圾串'],['?per_page=Infinity','per_page 为 Infinity'],['?per_page=NaN','per_page 为 NaN 字面量']]
  for(const [q,label] of BAD_PAGE) it(`200：${label}（${q}）-> 默认 page=1/per_page=20`, async()=>{
    const r=await GET(new NextRequest(`http://localhost/api/ratings${q}`)); expect(r.status).toBe(200)
    const b=await r.json(); expect(b.meta.page).toBe(1); expect(b.meta.per_page).toBe(20)
    expect(listSqlParams().some((p:any)=>typeof p==='number'&&!Number.isFinite(p))).toBe(false)
  })
  it('200：page=0/per_page=0 回落默认', async()=>{ const r=await GET(new NextRequest('http://localhost/api/ratings?page=0&per_page=0')); const b=await r.json(); expect(b.meta.page).toBe(1); expect(b.meta.per_page).toBe(20) })
  it('200：per_page>100 钳制到 100', async()=>{ const r=await GET(new NextRequest('http://localhost/api/ratings?per_page=999999')); const b=await r.json(); expect(b.meta.per_page).toBe(100) })
  const BAD_RATING:any[]=[['?rating_min=abc','rating_min 非数字'],['?rating_min=10abc','rating_min 尾随垃圾'],['?rating_max=Infinity','rating_max Infinity'],['?rating_max=NaN','rating_max NaN']]
  for(const [q,label] of BAD_RATING) it(`200：${label} -> 不进 SQL`, async()=>{ const r=await GET(new NextRequest(`http://localhost/api/ratings${q}`)); expect(r.status).toBe(200); expect(allSql()).not.toContain('rating >= ?'); expect(allSql()).not.toContain('rating <= ?') })
  it('200：合法 rating_min/rating_max 进 SQL', async()=>{ const r=await GET(new NextRequest('http://localhost/api/ratings?rating_min=2&rating_max=5')); expect(r.status).toBe(200); expect(allSql()).toContain('rating >= ?'); expect(listSqlParams()).toContain(2) })
})
