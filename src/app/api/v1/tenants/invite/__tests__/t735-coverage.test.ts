
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest,NextResponse } from 'next/server'
const h=vi.hoisted(()=>({mw:vi.fn(),invite:vi.fn()}))
vi.mock('@/lib/auth/tenant',()=>({tenantAuthService:{inviteToTenant:h.invite},tenantAuthMiddleware:h.mw}))
vi.spyOn(console,'error').mockImplementation(()=>{})
import { POST } from '../route'
function req(body:unknown){return new NextRequest('http://x/api/v1/tenants/invite',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}
const ctx={userId:'u1',tenantId:'t1'}; const full={targetTenantId:'t2',email:'inv@b.c',role:'member'}
beforeEach(()=>{vi.clearAllMocks();h.mw.mockResolvedValue({context:ctx})})
describe('T735 tenants/invite',()=>{
 it('unauthenticated middleware NextResponse passthrough (401) locks actual behavior',async()=>{h.mw.mockResolvedValue(NextResponse.json({success:false,error:{code:'UNAUTHORIZED'}},{status:401}));const r=await POST(req(full));expect(r.status).toBe(401);expect(h.invite).not.toHaveBeenCalled()})
 it('missing targetTenantId -> 400',async()=>{const r=await POST(req({email:'i@b.c',role:'member'}));expect(r.status).toBe(400)})
 it('missing email -> 400',async()=>{const r=await POST(req({targetTenantId:'t2',role:'member'}));expect(r.status).toBe(400)})
 it('missing role -> 400',async()=>{const r=await POST(req({targetTenantId:'t2',email:'i@b.c'}));expect(r.status).toBe(400);expect(h.invite).not.toHaveBeenCalled()})
 it('success -> 200 with context forwarded',async()=>{h.invite.mockResolvedValue({success:true,invitation:{id:'inv1'}});const r=await POST(req(full));expect(r.status).toBe(200);expect(h.invite).toHaveBeenCalledWith(ctx,full)})
 it('duplicate invite / service failure -> 400 passthrough',async()=>{h.invite.mockResolvedValue({success:false,error:{code:'ALREADY_INVITED',message:'duplicate'}});const r=await POST(req(full));expect(r.status).toBe(400);expect((await r.json()).error.code).toBe('ALREADY_INVITED')})
 it('cross-tenant missing membership failure -> 400',async()=>{h.invite.mockResolvedValue({success:false,error:{code:'NOT_MEMBER',message:'not member of target'}});const r=await POST(req(full));expect(r.status).toBe(400)})
 it('service throws -> 500 INTERNAL_ERROR',async()=>{h.invite.mockRejectedValue(new Error('boom'));const r=await POST(req(full));expect(r.status).toBe(500)})
})
