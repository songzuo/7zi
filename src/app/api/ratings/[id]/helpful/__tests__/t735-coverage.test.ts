
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({getDb:vi.fn()}))
vi.mock('@/lib/db/index',()=>({getDatabaseAsync:h.getDb}))
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn(),debug:vi.fn(),auth:vi.fn()}}))
vi.mock('@/lib/api/api-logger',()=>({logRequestStart:vi.fn(()=>({path:'/x',method:'POST'})),logRequestComplete:vi.fn(),logRequestError:vi.fn()}))
import { POST } from '../route'
let rating:any,db:any
function req(body:unknown){return new NextRequest('http://x/api/ratings/r1/helpful',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}
const P={params:Promise.resolve({id:'r1'})}
beforeEach(()=>{vi.clearAllMocks();rating={id:'r1',helpful_count:2,not_helpful_count:1};db={queryRows:vi.fn(()=> rating?[rating]:[]),query:vi.fn((_sql:string)=>{ if(_sql.includes('helpful_count = helpful_count + 1'))rating.helpful_count++; else if(_sql.includes('not_helpful_count'))rating.not_helpful_count++;})};h.getDb.mockResolvedValue(db)})
describe('T735 ratings helpful branch',()=>{
 it('helpful=true increments helpful_count and echoes updated rating',async()=>{const r:any=await POST(req({helpful:true}),P);expect(r.status).toBe(200);expect(db.query).toHaveBeenCalledWith(expect.stringContaining('helpful_count = helpful_count + 1'),['r1']);const t=await r.text();expect(t).toContain('helpful_count')})
 it('helpful=false increments not_helpful_count',async()=>{const r:any=await POST(req({helpful:false}),P);expect(db.query).toHaveBeenCalledWith(expect.stringContaining('not_helpful_count = not_helpful_count + 1'),['r1'])})
 it('repeat helpful marking is non-idempotent in this handler (count increments each call)',async()=>{await POST(req({helpful:true}),P);await POST(req({helpful:true}),P);expect(rating.helpful_count).toBe(4)})
 it('non-boolean helpful -> 400 validation, db not queried for update',async()=>{const r:any=await POST(req({helpful:'yes'}),P);expect(r.status).toBe(400);expect(h.getDb).not.toHaveBeenCalled()})
 it('missing helpful -> 400',async()=>{const r:any=await POST(req({}),P);expect(r.status).toBe(400)})
 it('rating not found -> 404',async()=>{rating=null;const r:any=await POST(req({helpful:true}),P);expect(r.status).toBe(404);expect(db.query).not.toHaveBeenCalled()})
 it('db throws -> 500 error structure',async()=>{h.getDb.mockRejectedValue(new Error('db exploded'));const r:any=await POST(req({helpful:true}),P);expect(r.status).toBe(500)})
})
