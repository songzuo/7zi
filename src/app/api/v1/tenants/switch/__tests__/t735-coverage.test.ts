
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest,NextResponse } from 'next/server'
const h=vi.hoisted(()=>({mw:vi.fn(),sw:vi.fn()}))
vi.mock('@/lib/auth/tenant',()=>({tenantAuthService:{switchTenant:h.sw},tenantAuthMiddleware:h.mw}))
vi.spyOn(console,'error').mockImplementation(()=>{})
import { POST } from '../route'
function req(body:unknown){return new NextRequest('http://x/api/v1/tenants/switch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}
beforeEach(()=>{vi.clearAllMocks();h.mw.mockResolvedValue({context:{userId:'u1',tenantId:'t-old'}})})
describe('T735 tenants/switch',()=>{
 it('unauthenticated passthrough 401',async()=>{h.mw.mockResolvedValue(NextResponse.json({success:false},{status:401}));const r=await POST(req({targetTenantId:'t2'}));expect(r.status).toBe(401);expect(h.sw).not.toHaveBeenCalled()})
 it('missing targetTenantId -> 400',async()=>{const r=await POST(req({}));expect(r.status).toBe(400);expect(h.sw).not.toHaveBeenCalled()})
 it('target tenant not found -> 400 passthrough',async()=>{h.sw.mockResolvedValue({success:false,error:{code:'TENANT_NOT_FOUND',message:'no tenant'}});const r=await POST(req({targetTenantId:'ghost'}));expect(r.status).toBe(400)})
 it('not a member -> 400 passthrough',async()=>{h.sw.mockResolvedValue({success:false,error:{code:'NOT_MEMBER',message:'User is not a member of target tenant'}});const r=await POST(req({targetTenantId:'t2'}));expect(r.status).toBe(400);expect((await r.json()).error.message).toContain('not a member')})
 it('success -> 200 and sets token cookie',async()=>{h.sw.mockResolvedValue({success:true,token:'new-token-xyz',tenant:{id:'t2'}});const r=await POST(req({targetTenantId:'t2'}));expect(r.status).toBe(200);expect((r.headers.get('set-cookie')||'')).toContain('token=new-token-xyz');expect(h.sw).toHaveBeenCalledWith('u1','t2')})
 it('service throws -> 500 INTERNAL_ERROR',async()=>{h.sw.mockRejectedValue(new Error('boom'));const r=await POST(req({targetTenantId:'t2'}));expect(r.status).toBe(500);expect((await r.json()).error.code).toBe('INTERNAL_ERROR')})
})
