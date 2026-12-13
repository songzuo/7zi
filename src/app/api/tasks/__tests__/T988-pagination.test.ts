/** T988 — GET /api/tasks 非法分页参数（补 pagination-caps 已覆盖项之外的非法串） */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '../route'
import { getDatabase } from '@/lib/db'
vi.mock('@/lib/db', () => ({ getDatabase: vi.fn() }))
vi.mock('@/lib/logger', async (importOriginal) => { const a=(await importOriginal()) as any; return { ...a, default:{ ...a.default, info:vi.fn(), error:vi.fn(), warn:vi.fn() } } })
vi.mock('@/lib/errors', async (importOriginal) => { const a=(await importOriginal()) as any; return { ...a, createAppError: vi.fn(), formatErrorMessage: vi.fn((e:unknown)=> e instanceof Error? e.message: String(e)) } })
vi.mock('@/middleware/auth', () => ({ withAuth: vi.fn((req:any, h:any)=> h(req,'user-123')) }))
const TOTAL=250
describe('T988 GET /api/tasks — 非法分页参数迁移后行为',()=>{
  let calls:any[]=[]; let mockDb:any
  beforeEach(()=>{ calls=[]; mockDb={ exec:vi.fn(), prepare:vi.fn((sql:string)=>({ get:vi.fn(()=>({total:TOTAL})), all:vi.fn((...p:any[])=>{calls.push({sql,params:p}); return []}), run:vi.fn() })) }; (getDatabase as any).mockReturnValue(mockDb) })
  afterEach(()=>vi.clearAllMocks())
  async function getJson(q:string){ const r=await GET(new NextRequest(`http://localhost:3000/api/tasks${q}`)); return {status:r.status, data:await r.json()} }
  const lo=()=>calls[calls.length-1].params.slice(-2)
  const BAD:any[]=[['?page=10abc','page 尾随垃圾'],['?page=Infinity','page Infinity'],['?page=NaN','page NaN'],['?page=','page 空串'],['?limit=10abc','limit 尾随垃圾'],['?limit=Infinity','limit Infinity'],['?limit=NaN','limit NaN'],['?limit=','limit 空串']]
  for(const [q,label] of BAD) it(`200：${label}（${q}）不产生 NaN LIMIT/OFFSET`, async()=>{
    const {status,data}=await getJson(q); expect(status).toBe(200)
    expect(Number.isFinite(data.data.page)).toBe(true); expect(Number.isFinite(data.data.limit)).toBe(true)
    expect(lo().every((x:any)=>Number.isFinite(x))).toBe(true)
    // 尾随垃圾旧 parseInt 会取 10；新语义回落默认：page=1/limit=20
    if(q.includes('10abc')) { if(q.includes('page=')) expect(data.data.page).toBe(1); else expect(data.data.limit).toBe(20) }
  })
  it('200：limit=999999 钳制到 100', async()=>{ const {data}=await getJson('?limit=999999'); expect(data.data.limit).toBe(100) })
  it('200：limit=0/-5 钳制到 1（保持 T638 既有语义）', async()=>{ expect((await getJson('?limit=0')).data.data.limit).toBe(1); expect((await getJson('?limit=-5')).data.data.limit).toBe(1) })
})
