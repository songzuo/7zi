
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({getDb:vi.fn()}))
vi.mock('@/lib/db/index',()=>({getDatabaseAsync:h.getDb}))
vi.mock('@/lib/db/query-optimizations',()=>({getOptimizedRatingStats:vi.fn(()=>Promise.resolve({average:4,total:1,distribution:{}}))}))
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn(),debug:vi.fn(),auth:vi.fn()}}))
vi.mock('@/lib/api/api-logger',()=>({logRequestStart:vi.fn(()=>({path:'/x',method:'GET'})),logRequestComplete:vi.fn(),logRequestError:vi.fn()}))
vi.mock('@/lib/feedback/anti-spam',()=>({detectSpam:vi.fn(()=>Promise.resolve({is_spam:false,reason:'',score:0}))}))
import { GET,DELETE } from '../route'
// parent route handlers use real create*Response helpers (not mocked) -> inspect status/body loosely
function req(m:string,uid?:string){const headers:Record<string,string>={};if(uid)headers['x-user-id']=uid;return new NextRequest('http://x/api/ratings/r1',{method:m,headers})}
const P={params:Promise.resolve({id:'r1'})}
let db:any,rows:any[]
beforeEach(()=>{vi.clearAllMocks();rows=[];db={queryRows:vi.fn(()=>rows),query:vi.fn(),exec:vi.fn(()=>{rows=rows.filter((x:any)=>x.id!=='r1')})};h.getDb.mockResolvedValue(db)})
describe('T735 ratings/[id] delegate',()=>{
 it('GET existing rating -> 200 success payload',async()=>{rows=[{id:'r1',rating:5,metadata:JSON.stringify({tags:['a']}),verified:1}];const r:any=await GET(req('GET'),P);expect(r.status).toBe(200);const t=await r.text();expect(t).toContain('r1')})
 it('GET non-existent -> 404',async()=>{rows=[];const r:any=await GET(req('GET'),P);expect(r.status).toBe(404)})
 it('DELETE owner via x-user-id -> 200 and exec delete',async()=>{rows=[{id:'r1',user_id:'u1'}];const r:any=await DELETE(req('DELETE','u1'),P);expect(r.status).toBe(200);expect(db.exec).toHaveBeenCalled()})
 it('DELETE other user rating -> 403',async()=>{rows=[{id:'r1',user_id:'u1'}];const r:any=await DELETE(req('DELETE','someone-else'),P);expect(r.status).toBe(403);expect(db.exec).not.toHaveBeenCalled()})
 it('DELETE admin x-user-id=admin can delete any -> 200',async()=>{rows=[{id:'r1',user_id:'u1'}];const r:any=await DELETE(req('DELETE','admin'),P);expect(r.status).toBe(200)})
 it('DELETE non-existent -> 404',async()=>{rows=[];const r:any=await DELETE(req('DELETE','u1'),P);expect(r.status).toBe(404)})
})
