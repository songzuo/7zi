/** T988 — GET /api/web-vitals hours 参数非法值 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
vi.mock('@/lib/auth/require-bearer', () => ({ requireBearerAuth: vi.fn(async()=>({ok:true,user:{userId:'u-test'}})) }))
import { GET } from '../route'
describe('T988 GET /api/web-vitals — 非法 hours',()=>{
  beforeEach(()=>{ vi.useFakeTimers(); vi.setSystemTime(new Date('2026-03-18T08:00:00.000Z')) })
  afterEach(()=>{ vi.useRealTimers(); vi.clearAllMocks() })
  const cases:any[]=[
    ['?hours=abc',24,'非数字 -> 默认 24'],
    ['?hours=10abc',24,'尾随垃圾 -> 默认 24'],
    ['?hours=Infinity',24,'Infinity -> 默认 24'],
    ['?hours=NaN',24,'NaN -> 默认 24'],
    ['?hours=',24,'空串 -> 默认 24'],
    ['?hours=-5',1,'负数 -> 钳制下限 1'],
    ['?hours=0',1,'0 -> 钳制下限 1'],
    ['?hours=999999',365,'超上限 -> 钳制 365'],
    ['?hours=48',48,'合法值保持'],
  ]
  for(const [q,expected,label] of cases) it(`200：${label}（${q}）`, async()=>{
    const r=await GET(new NextRequest(`http://localhost:3000/api/web-vitals${q}`)); expect(r.status).toBe(200)
    const b=await r.json(); expect(b.data.hours).toBe(expected); expect(Number.isFinite(b.data.hours)).toBe(true)
  })
})
