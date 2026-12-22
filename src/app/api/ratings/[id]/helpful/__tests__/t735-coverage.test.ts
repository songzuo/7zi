/**
 * T735 ratings helpful branch —— 覆盖率用例（R310-A 迁移到唯一权威实现）
 *
 * 历史背景：本文件原先断言的是**弱实现**（直接 `helpful_count + 1`、无去重、
 * 走 `db.query`），T735 里那条 “repeat helpful marking is non-idempotent”
 * 更是把「重复投票会重复计数」当成了既有契约。
 *
 * R310-A 把 `/api/ratings/[id]/helpful` 升级为带 `helpful_votes` 去重的唯一权威实现后：
 * - 计数语句从 `db.query` 改为 `db.exec`（写操作统一走 exec，与同仓其它写路径一致）；
 * - 「重复投票重复计数」不再是契约 —— 新的契约是**幂等**。
 * 因此本文件的覆盖意图（成功分支 / not_helpful 分支 / 重复投票 / 校验 / 404 / 500）
 * 全部保留，但断言对齐新契约。删除行为（刷票）本身就是本次要修的缺陷，
 * 不能继续用测试把它钉死。
 */
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({getDb:vi.fn()}))
vi.mock('@/lib/db/index',()=>({getDatabaseAsync:h.getDb}))
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn(),debug:vi.fn(),auth:vi.fn()}}))
vi.mock('@/lib/api/api-logger',()=>({logRequestStart:vi.fn(()=>({path:'/x',method:'POST'})),logRequestComplete:vi.fn(),logRequestError:vi.fn()}))
import { POST } from '../route'
let rating:any,db:any,votes:any[]
function req(body:unknown){return new NextRequest('http://x/api/ratings/r1/helpful',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}
const P={params:Promise.resolve({id:'r1'})}
beforeEach(()=>{
  vi.clearAllMocks()
  rating={id:'r1',helpful_count:2,not_helpful_count:1}
  votes=[]
  db={
    queryRows:vi.fn((sql:string)=>{
      if(sql.includes('FROM ratings')) return rating?[rating]:[]
      if(sql.includes('FROM helpful_votes')) return votes.filter(v=>v.rating_id==='r1'&&v.user_id==='anonymous')
      return []
    }),
    exec:vi.fn((sql:string,params:unknown[]=[])=>{
      if(sql.includes('helpful_count = helpful_count + 1')) rating.helpful_count++
      else if(sql.includes('MAX(0, helpful_count - 1)')) rating.helpful_count=Math.max(0,rating.helpful_count-1)
      else if(sql.includes('not_helpful_count = not_helpful_count + 1')) rating.not_helpful_count++
      else if(sql.includes('MAX(0, not_helpful_count - 1)')) rating.not_helpful_count=Math.max(0,rating.not_helpful_count-1)
      else if(sql.includes('INSERT INTO helpful_votes')) votes.push({rating_id:params[1],user_id:params[2],is_helpful:params[3]})
      else if(sql.includes('UPDATE helpful_votes SET is_helpful')) { const v=votes.find(v=>v.rating_id===params[1]&&v.user_id===params[2]); if(v) v.is_helpful=params[0] }
      return {changes:1}
    }),
  }
  h.getDb.mockResolvedValue(db)
})
describe('T735 ratings helpful branch',()=>{
 it('helpful=true increments helpful_count and echoes updated rating',async()=>{const r:any=await POST(req({helpful:true}),P);expect(r.status).toBe(200);expect(db.exec).toHaveBeenCalledWith(expect.stringContaining('helpful_count = helpful_count + 1'),['r1']);const t=await r.text();expect(t).toContain('helpful_count')})
 it('helpful=false increments not_helpful_count',async()=>{const r:any=await POST(req({helpful:false}),P);expect(db.exec).toHaveBeenCalledWith(expect.stringContaining('not_helpful_count = not_helpful_count + 1'),['r1'])})
 it('repeat helpful marking is idempotent (dedupe via helpful_votes, count unchanged)',async()=>{await POST(req({helpful:true}),P);await POST(req({helpful:true}),P);expect(rating.helpful_count).toBe(3);expect(votes).toHaveLength(1)})
 it('non-boolean helpful -> 400 validation, db not queried for update',async()=>{const r:any=await POST(req({helpful:'yes'}),P);expect(r.status).toBe(400);expect(h.getDb).not.toHaveBeenCalled()})
 it('missing helpful -> 400',async()=>{const r:any=await POST(req({}),P);expect(r.status).toBe(400)})
 it('rating not found -> 404',async()=>{rating=null;const r:any=await POST(req({helpful:true}),P);expect(r.status).toBe(404);expect(db.exec).not.toHaveBeenCalled()})
 it('db throws -> 500 error structure',async()=>{h.getDb.mockRejectedValue(new Error('db exploded'));const r:any=await POST(req({helpful:true}),P);expect(r.status).toBe(500)})
})
