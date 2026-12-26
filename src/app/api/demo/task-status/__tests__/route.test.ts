import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { TaskStatusUpdate } from '@/lib/websocket/task-status'
const { mockUpdate, mockUser } = vi.hoisted(() => ({
  mockUpdate: vi.fn<(update: TaskStatusUpdate) => Promise<void>>(async () => {}),
  mockUser: vi.fn<(userId: string, update: TaskStatusUpdate) => Promise<void>>(async () => {}),
}))
// Route (demo/task-status/route.ts:20) gates on requireBearerAuth; stub it to ok so
// broadcast behaviour below remains the subject under test (no assertion changed).
vi.mock('@/lib/auth/require-bearer', () => ({
  requireBearerAuth: vi.fn(async () => ({ ok: true as const, user: { userId: 'demo-user' } })),
}))
vi.mock('@/lib/websocket/server', () => ({
  broadcastTaskStatusUpdate: mockUpdate,
  broadcastTaskStatusToUser: mockUser,
}))
import { POST, GET } from '../route'
import { NextRequest } from 'next/server'
const req = (body: Record<string, unknown>) => new NextRequest('http://localhost/api/demo/task-status', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer demo' }, body: JSON.stringify(body) })
describe('demo/task-status',()=>{
 beforeEach(()=>{ mockUpdate.mockClear(); mockUser.mockClear(); vi.spyOn(console,'error').mockImplementation(()=>{}) })
 it('GET usage doc', async()=>{ const r = await GET(req({})); const d=await r.json(); expect(r.status).toBe(200); expect(d.endpoint).toMatch(/Task Status/); expect(d.usage.method).toBe('POST'); expect(d.usage.body.state).toContain('running') })
 it('POST valid minimal broadcasts', async()=>{ const r=await POST(req({taskId:'t1',status:'running',state:'running'})); const d=await r.json(); expect(r.status).toBe(200); expect(d.success).toBe(true); expect(mockUpdate).toHaveBeenCalledTimes(1); expect(mockUser).not.toHaveBeenCalled() })
 it('POST with userId also targeted', async()=>{ const r=await POST(req({taskId:'t2',status:'ok',state:'completed',userId:'u9'})); expect(r.status).toBe(200); expect(mockUser).toHaveBeenCalledWith('u9', expect.objectContaining({taskId:'t2',userId:'u9'})) })
 it('POST update shape includes timestamp/project/metadata', async()=>{ await POST(req({taskId:'t3',status:'s',state:'submitted',projectId:'p1',metadata:{a:1}})); const u = mockUpdate.mock.calls[0]?.[0]; expect(u?.projectId).toBe('p1'); expect(u?.metadata).toEqual({ a: 1 }); expect(u && new Date(u.timestamp).toString()).not.toBe('Invalid Date') })
 it.each(['submitted','running','completed','failed','cancelled'])('POST valid state %s', async(state)=>{ const r=await POST(req({taskId:'t',status:'s',state})); expect(r.status).toBe(200) })
 it('POST missing taskId ->400 no broadcast', async()=>{ const r=await POST(req({status:'s',state:'running'})); expect(r.status).toBe(400); const d=await r.json(); expect(d.error).toMatch(/taskId/); expect(mockUpdate).not.toHaveBeenCalled() })
 it('POST missing status ->400', async()=>{ const r=await POST(req({taskId:'t',state:'running'})); expect(r.status).toBe(400) })
 it('POST missing state ->400', async()=>{ const r=await POST(req({taskId:'t',status:'s'})); expect(r.status).toBe(400) })
 it('POST empty body ->400', async()=>{ const r=await POST(req({})); expect(r.status).toBe(400) })
 it('POST invalid state ->400 lists valid', async()=>{ const r=await POST(req({taskId:'t',status:'s',state:'bogus'})); const d=await r.json(); expect(r.status).toBe(400); expect(d.error).toContain('submitted'); expect(d.error).toContain('cancelled'); expect(mockUpdate).not.toHaveBeenCalled() })
 it('POST broadcast rejects ->500', async()=>{ mockUpdate.mockRejectedValueOnce(new Error('ws down')); const r=await POST(req({taskId:'t',status:'s',state:'running'})); expect(r.status).toBe(500); const d=await r.json(); expect(d.error).toMatch(/Failed/) })
 it('POST invalid JSON ->400（契约依据：docs/API-ENDPOINTS.md 附录 B 非法 JSON → 400）', async()=>{ const bad=new NextRequest('http://localhost/api/demo/task-status',{method:'POST',body:'{bad'}); const r=await POST(bad); expect(r.status).toBe(400) })
 it('POST targeted broadcast rejects ->500', async()=>{ mockUser.mockRejectedValueOnce(new Error('user down')); const r=await POST(req({taskId:'t',status:'s',state:'running',userId:'u1'})); expect(r.status).toBe(500) })
})
