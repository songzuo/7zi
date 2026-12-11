
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({login:vi.fn()}))
vi.mock('@/lib/auth/tenant/service',()=>({tenantAuthService:{login:h.login}}))
vi.spyOn(console,'error').mockImplementation(()=>{})
import { POST } from '../route'
function req(body:unknown){return new NextRequest('http://x/api/v1/tenants/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})}
beforeEach(()=>vi.clearAllMocks())
describe('T735 tenants/login',()=>{
 it('missing email -> 400 INVALID_REQUEST, service not called',async()=>{const r=await POST(req({password:'pw'}));expect(r.status).toBe(400);expect(h.login).not.toHaveBeenCalled()})
 it('missing password -> 400',async()=>{const r=await POST(req({email:'a@b.c'}));expect(r.status).toBe(400);expect(h.login).not.toHaveBeenCalled()})
 it('success -> 200 echoes service result',async()=>{h.login.mockResolvedValue({success:true,token:'tok',user:{id:'u1'}});const r=await POST(req({email:'a@b.c',password:'pw123456'}));expect(r.status).toBe(200);const d=await r.json();expect(d.token).toBe('tok')})
 it('wrong password (service failure) -> 401',async()=>{h.login.mockResolvedValue({success:false,error:{code:'INVALID_CREDENTIALS',message:'bad password'}});const r=await POST(req({email:'a@b.c',password:'wrong'}));expect(r.status).toBe(401)})
 it('user not found (service failure) -> 401',async()=>{h.login.mockResolvedValue({success:false,error:{code:'USER_NOT_FOUND',message:'no user'}});const r=await POST(req({email:'ghost@b.c',password:'pw123456'}));expect(r.status).toBe(401);expect((await r.json()).error.code).toBe('USER_NOT_FOUND')})
 it('service throws -> 500 INTERNAL_ERROR',async()=>{h.login.mockRejectedValue(new Error('boom'));const r=await POST(req({email:'a@b.c',password:'pw123456'}));expect(r.status).toBe(500);expect((await r.json()).error.code).toBe('INTERNAL_ERROR')})
})
