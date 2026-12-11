
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({auth:vi.fn(),ctx:vi.fn(),getRoleById:vi.fn(),updateRole:vi.fn(),deleteRole:vi.fn(),assign:vi.fn(),remove:vi.fn(),getPerms:vi.fn()}))
vi.mock('@/lib/auth/service',()=>({authenticateToken:h.auth}))
vi.mock('@/lib/permissions/repository',()=>({getUserPermissionContext:h.ctx,getRoleById:h.getRoleById,updateRole:h.updateRole,deleteRole:h.deleteRole,assignPermissionsToRole:h.assign,removePermissionsFromRole:h.remove,getPermissionsByRole:h.getPerms,getAllRolesWithCount:vi.fn()}))
vi.mock('@/lib/auth/middleware-rbac',async(i)=>i())
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn(),debug:vi.fn()}}))
import { GET,PUT,DELETE } from '../route'
import { Role,Permission } from '@/lib/permissions/types'
const T='valid-token-1234567890'
function as(userId:string,roles:Role[]){h.auth.mockResolvedValue({context:{userId,email:'a@b.c',role:roles[0],roles,permissions:[],customPermissions:[]}});h.ctx.mockResolvedValue({userId,roles,permissions:[],customPermissions:[]})}
function req(m:string,body?:unknown,q=''){return new NextRequest(`http://x/api/rbac/roles/custom1${q}`,{method:m,headers:{authorization:`Bearer ${T}`,'content-type':'application/json'},body:body!==undefined?JSON.stringify(body):undefined})}
const P={params:Promise.resolve({roleId:'custom1'})}; const Psys={params:Promise.resolve({roleId:Role.ADMIN})}
const custom={id:'custom1',name:'Custom',isSystem:false,permissions:[]}
const sys={id:Role.ADMIN,name:'Admin',isSystem:true,permissions:[Permission.USER_READ]}
beforeEach(()=>{vi.clearAllMocks();as('admin1',[Role.ADMIN]);h.getPerms.mockResolvedValue([Permission.USER_READ])})
describe('T735 roles/[roleId]',()=>{
 it('GET success without includePermissions',async()=>{h.getRoleById.mockResolvedValue(custom);const r=await GET(req('GET'),P);expect(r.status).toBe(200);const d=await r.json();expect(d.success).toBe(true);expect(d.data.id).toBe('custom1');expect(h.getPerms).not.toHaveBeenCalled()})
 it('GET includePermissions=true attaches permissions',async()=>{h.getRoleById.mockResolvedValue(custom);const r=await GET(req('GET',undefined,'?includePermissions=true'),P);const d=await r.json();expect(d.data.permissions).toEqual([Permission.USER_READ])})
 it('GET 404 role not found',async()=>{h.getRoleById.mockResolvedValue(null);const r=await GET(req('GET'),P);expect(r.status).toBe(404);expect((await r.json()).error.code).toBe('ROLE_NOT_FOUND')})
 it('GET 403 as non-admin member (real withAdmin)',async()=>{as('m1',[Role.MEMBER]);h.getRoleById.mockResolvedValue(custom);const r=await GET(req('GET'),P);expect(r.status).toBe(403);expect(h.getRoleById).not.toHaveBeenCalled()})
 it('GET 500 when repository throws',async()=>{h.getRoleById.mockRejectedValue(new Error('db boom'));const r=await GET(req('GET'),P);expect(r.status).toBe(500);expect((await r.json()).error.code).toBe('INTERNAL_ERROR')})
 it('PUT custom filters invalid permissions and assigns valid only',async()=>{h.getRoleById.mockResolvedValueOnce(custom).mockResolvedValue({id:'custom1',name:'N'});h.updateRole.mockResolvedValue({id:'custom1',name:'N'});const r=await PUT(req('PUT',{name:'N',permissions:[Permission.USER_READ,'bogus:perm']}),P);expect(r.status).toBe(200);expect(h.assign).toHaveBeenCalledWith('custom1',[Permission.USER_READ],'admin1');expect(h.updateRole.mock.calls[0][1].permissions).toEqual([Permission.USER_READ])})
 it('PUT custom non-array permissions treated as empty, assign not called',async()=>{h.getRoleById.mockResolvedValueOnce(custom);h.updateRole.mockResolvedValue(custom);const r=await PUT(req('PUT',{permissions:'x'}),P);expect(r.status).toBe(200);expect(h.assign).not.toHaveBeenCalled();expect(h.updateRole.mock.calls[0][1].permissions).toEqual([])})
 it('PUT 404 missing role',async()=>{h.getRoleById.mockResolvedValue(null);const r=await PUT(req('PUT',{name:'x'}),P);expect(r.status).toBe(404)})
 it('PUT system role with permissions -> 403 SYSTEM_ROLE_PROTECTED',async()=>{h.getRoleById.mockResolvedValue(sys);const r=await PUT(req('PUT',{permissions:[Permission.USER_READ]}),Psys);expect(r.status).toBe(403);expect((await r.json()).error.code).toBe('SYSTEM_ROLE_PROTECTED');expect(h.updateRole).not.toHaveBeenCalled()})
 it('PUT system role rename only succeeds',async()=>{h.getRoleById.mockResolvedValueOnce(sys).mockResolvedValue({...sys,name:'Renamed'});h.updateRole.mockResolvedValue({...sys,name:'Renamed'});const r=await PUT(req('PUT',{name:'Renamed'}),Psys);expect(r.status).toBe(200);expect(h.updateRole).toHaveBeenCalledWith(Role.ADMIN,expect.objectContaining({name:'Renamed'}))})
 it('PUT system role empty body returns existing role unchanged',async()=>{h.getRoleById.mockResolvedValue(sys);const r=await PUT(req('PUT',{}),Psys);expect(r.status).toBe(200);const d=await r.json();expect(d.data.id).toBe(Role.ADMIN);expect(h.updateRole).not.toHaveBeenCalled()})
 it('DELETE custom succeeds',async()=>{h.getRoleById.mockResolvedValue(custom);h.deleteRole.mockResolvedValue(undefined);const r=await DELETE(req('DELETE'),P);expect(r.status).toBe(200);expect(h.deleteRole).toHaveBeenCalledWith('custom1')})
 it('DELETE system role -> 403',async()=>{h.getRoleById.mockResolvedValue(sys);const r=await DELETE(req('DELETE'),Psys);expect(r.status).toBe(403);expect(h.deleteRole).not.toHaveBeenCalled()})
 it('DELETE 404 missing',async()=>{h.getRoleById.mockResolvedValue(null);const r=await DELETE(req('DELETE'),P);expect(r.status).toBe(404)})
 it('DELETE 403 non-admin',async()=>{as('m1',[Role.MEMBER]);const r=await DELETE(req('DELETE'),P);expect(r.status).toBe(403);expect(h.deleteRole).not.toHaveBeenCalled()})
})
