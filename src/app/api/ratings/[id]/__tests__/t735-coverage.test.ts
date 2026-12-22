/**
 * T735 ratings/[id] delegate —— 覆盖率用例
 *
 * R310-A 顺带修复：本文件原先用 `x-user-id` 头表达身份，但 ratings 的归属校验
 * 早已收敛到「只认已验签 Bearer token」（`resolveOptionalAuth`），
 * `x-user-id` 现在一律被忽略 → 这两条 DELETE 用例自 R-早期起就恒定失败。
 * 这里把身份表达方式改成 Bearer token（真实 `resolveOptionalAuth` 逻辑仍然跑，
 * 只桩 `@/lib/auth/jwt` 的验签），断言意图不变。
 */
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({getDb:vi.fn()}))
vi.mock('@/lib/db/index',()=>({getDatabaseAsync:h.getDb}))
vi.mock('@/lib/db/query-optimizations',()=>({getOptimizedRatingStats:vi.fn(()=>Promise.resolve({average:4,total:1,distribution:{}}))}))
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn(),debug:vi.fn(),auth:vi.fn()}}))
vi.mock('@/lib/api/api-logger',()=>({logRequestStart:vi.fn(()=>({path:'/x',method:'GET'})),logRequestComplete:vi.fn(),logRequestError:vi.fn()}))
vi.mock('@/lib/feedback/anti-spam',()=>({detectSpam:vi.fn(()=>Promise.resolve({is_spam:false,reason:'',score:0}))}))
// 只桩验签这一层外部依赖，保留真实 resolveOptionalAuth / canAccessOwnedRecord 逻辑
vi.mock('@/lib/auth/jwt',()=>({verify:vi.fn(async(token:string)=>{
  if(token==='u1-token') return {valid:true,payload:{sub:'u1',role:'user',roles:[]}}
  if(token==='other-token') return {valid:true,payload:{sub:'someone-else',role:'user',roles:[]}}
  if(token==='admin-token') return {valid:true,payload:{sub:'admin',role:'admin',roles:['admin']}}
  return {valid:false,error:'Invalid token'}
})}))
import { GET,DELETE } from '../route'
// parent route handlers use real create*Response helpers (not mocked) -> inspect status/body loosely
function req(m:string,token?:string){const headers:Record<string,string>={};if(token)headers['authorization']=`Bearer ${token}`;return new NextRequest('http://x/api/ratings/r1',{method:m,headers})}
const P={params:Promise.resolve({id:'r1'})}
let db:any,rows:any[]
beforeEach(()=>{vi.clearAllMocks();rows=[];db={queryRows:vi.fn(()=>rows),query:vi.fn(),exec:vi.fn(()=>{rows=rows.filter((x:any)=>x.id!=='r1')})};h.getDb.mockResolvedValue(db)})
describe('T735 ratings/[id] delegate',()=>{
 it('GET existing rating -> 200 success payload',async()=>{rows=[{id:'r1',rating:5,metadata:JSON.stringify({tags:['a']}),verified:1}];const r:any=await GET(req('GET'),P);expect(r.status).toBe(200);const t=await r.text();expect(t).toContain('r1')})
 it('GET non-existent -> 404',async()=>{rows=[];const r:any=await GET(req('GET'),P);expect(r.status).toBe(404)})
 it('DELETE owner via verified token -> 200 and exec delete',async()=>{rows=[{id:'r1',user_id:'u1'}];const r:any=await DELETE(req('DELETE','u1-token'),P);expect(r.status).toBe(200);expect(db.exec).toHaveBeenCalled()})
 it('DELETE other user rating -> 403',async()=>{rows=[{id:'r1',user_id:'u1'}];const r:any=await DELETE(req('DELETE','other-token'),P);expect(r.status).toBe(403);expect(db.exec).not.toHaveBeenCalled()})
 it('DELETE admin token can delete any -> 200',async()=>{rows=[{id:'r1',user_id:'u1'}];const r:any=await DELETE(req('DELETE','admin-token'),P);expect(r.status).toBe(200)})
 it('DELETE forged x-user-id header is ignored -> 403',async()=>{rows=[{id:'r1',user_id:'u1'}];const r:any=await DELETE(new NextRequest('http://x/api/ratings/r1',{method:'DELETE',headers:{'x-user-id':'admin'}}),P);expect(r.status).toBe(403);expect(db.exec).not.toHaveBeenCalled()})
 it('DELETE non-existent -> 404',async()=>{rows=[];const r:any=await DELETE(req('DELETE','u1-token'),P);expect(r.status).toBe(404)})
})
