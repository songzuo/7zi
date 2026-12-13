/** T988 — GET /api/rate-limit/keys count 参数 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({ mockIsConnected:vi.fn(), mockGetType:vi.fn(), mockCreateGateway:vi.fn() }))
vi.mock('@/lib/rate-limiting-gateway', () => ({ createRateLimitingGateway: h.mockCreateGateway }))
import { GET } from '../route'
function req(q:string){ return new NextRequest(`http://localhost/api/rate-limit/keys${q}`) }
describe('T988 GET /api/rate-limit/keys — 非法 count 参数',()=>{
  beforeEach(()=>{ vi.clearAllMocks(); h.mockIsConnected.mockResolvedValue(true); h.mockGetType.mockReturnValue('memory'); h.mockCreateGateway.mockReturnValue({ storage:{ isConnected:h.mockIsConnected, getType:h.mockGetType } }) })
  const BAD:any[]=[['?count=abc','count 非数字'],['?count=10abc','count 尾随垃圾'],['?count=Infinity','count Infinity'],['?count=NaN','count NaN'],['?count=-5','count 负数'],['?count=0','count 为 0'],['?count=999999','count 超大'],['?count=','count 空串']]
  for(const [q,label] of BAD) it(`200：${label}（${q}）`, async()=>{ const r=await GET(req(q)); expect(r.status).toBe(200); const b=await r.json(); expect(Array.isArray(b.data.keys)).toBe(true) })
})
