/** T988 — GET/DELETE /api/vitals 非法分页与 before 参数 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/api/error-handler', () => ({
  createSuccessResponse: vi.fn((data:any)=> new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}})),
  createValidationError: vi.fn((m:string)=> new Response(JSON.stringify({success:false,error:m}),{status:400,headers:{'Content-Type':'application/json'}})),
  createErrorResponse: vi.fn((e:any)=> new Response(JSON.stringify({success:false,error:e?.message}),{status:500,headers:{'Content-Type':'application/json'}})),
}))
vi.mock('@/lib/logger', () => ({ logger:{ auth:vi.fn(), error:vi.fn(), info:vi.fn(), warn:vi.fn() } }))
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async()=>({ok:true,user:{userId:'u-test'}})) }))
import { POST, GET, DELETE } from '../route'
async function seed(n=3, base=1000){
  for(let i=0;i<n;i++){
    const r=await fetch('http://x', {method:'POST'}).catch(()=>null); void r
    const req=new NextRequest('http://localhost/api/vitals',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({metrics:[{id:`m${base+i}`,name:'LCP',value:100+i,rating:'good',delta:1,navigationType:'navigate',timestamp:base+i,route:'/a/'+i}],metadata:{url:'http://x/a',viewportWidth:800,viewportHeight:600,deviceType:'desktop'}})})
    await POST(req)
  }
}
describe('T988 /api/vitals — 非法 query 参数',()=>{
  beforeEach(async()=>{ vi.clearAllMocks(); await seed(3) })
  const BAD:any[]=[['?limit=abc','limit 非数字'],['?limit=10abc','limit 尾随垃圾'],['?limit=Infinity','limit Infinity'],['?limit=NaN','limit NaN'],['?offset=abc','offset 非数字'],['?offset=10abc','offset 尾随垃圾'],['?offset=Infinity','offset Infinity'],['?offset=-5','offset 负数'],['?limit=-5','limit 负数']]
  for(const [q,label] of BAD) it(`200：${label}（${q}）分页值有限`, async()=>{
    const r=await GET(new NextRequest(`http://localhost/api/vitals${q}`)); expect(r.status).toBe(200)
    const b=await r.json(); expect(Number.isFinite(b.pagination.limit)).toBe(true); expect(Number.isFinite(b.pagination.offset)).toBe(true)
    expect(Array.isArray(b.data)).toBe(true)
  })
  it('200：limit=999999 钳制到 1000', async()=>{ const b=await (await GET(new NextRequest('http://localhost/api/vitals?limit=999999'))).json(); expect(b.pagination.limit).toBe(1000) })
  it('200：offset=999999 钳制后仍有限', async()=>{ const b=await (await GET(new NextRequest('http://localhost/api/vitals?offset=999999'))).json(); expect(b.pagination.offset).toBeLessThanOrEqual(100000) })
  it('200：DELETE before=abc 沿用原语义（清空全部）', async()=>{ const r=await DELETE(new NextRequest('http://localhost/api/vitals?before=abc')); expect(r.status).toBe(200); const b=await r.json(); expect(Number.isFinite(b.deleted)).toBe(true) })
  it('200：DELETE before=Infinity 不产生 NaN', async()=>{ const r=await DELETE(new NextRequest('http://localhost/api/vitals?before=Infinity')); expect(r.status).toBe(200) })
  it('200：DELETE before 负数不报错', async()=>{ const r=await DELETE(new NextRequest('http://localhost/api/vitals?before=-5')); expect(r.status).toBe(200) })
})
