
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({auth:vi.fn(),ctx:vi.fn(),getUserRoles:vi.fn(),add:vi.fn(),remove:vi.fn()}))
vi.mock('@/lib/auth/service',()=>({authenticateToken:h.auth}))
vi.mock('@/lib/permissions/repository',()=>({getUserPermissionContext:h.ctx,getUserRoles:h.getUserRoles,addRolesToUser:h.add,removeRolesFromUser:h.remove,getAllRolesWithCount:vi.fn()}))
vi.mock('@/lib/auth/middleware-rbac',async(i)=>i())
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn(),debug:vi.fn()}}))
import { GET,POST,DELETE } from '../route'
import { Role } from '@/lib/permissions/types'
const T='valid-token-1234567890'; const P={params:Promise.resolve({userId:'u-target'})}
function as(userId:string,roles:Role[]){h.auth.mockResolvedValue({context:{userId,email:'a@b.c',role:roles[0],roles,permissions:[],customPermissions:[]}});h.ctx.mockResolvedValue({userId,roles,permissions:[],customPermissions:[]})}
function req(m:string,body?:unknown,q=''){return new NextRequest(`http://x/api/rbac/users/u-target/roles${q}`,{method:m,headers:{authorization:`Bearer ${T}`,'content-type':'application/json'},body:body!==undefined?JSON.stringify(body):undefined})}
beforeEach(()=>{vi.clearAllMocks();as('mgr1',[Role.MANAGER]);h.add.mockResolvedValue(undefined);h.remove.mockResolvedValue(undefined)})
describe('T735 users/[userId]/roles',()=>{
 it('GET as manager without includePermissions',async()=>{h.getUserRoles.mockResolvedValue([Role.MEMBER]);const r=await GET(req('GET'),P);expect(r.status).toBe(200);const d=await r.json();expect(d.data.roles).toEqual([Role.MEMBER]);expect(d.data.permissions).toBeUndefined()})
 it('GET includePermissions expands via real getPermissionsForRoles',async()=>{h.getUserRoles.mockResolvedValue([Role.ADMIN]);const r=await GET(req('GET',undefined,'?includePermissions=true'),P);const d=await r.json();expect(Array.isArray(d.data.permissions)).toBe(true);expect(d.data.permissions.length).toBeGreaterThan(0)})
 it('GET empty roles with includePermissions -> no permissions key branch',async()=>{h.getUserRoles.mockResolvedValue([]);const r=await GET(req('GET',undefined,'?includePermissions=true'),P);const d=await r.json();expect(d.data.count).toBe(0);expect(d.data.permissions).toBeUndefined()})
 it('GET 403 as plain member even for self (no self exception)',async()=>{as('u-target',[Role.MEMBER]);const r=await GET(req('GET'),P);expect(r.status).toBe(403);expect(h.getUserRoles).not.toHaveBeenCalled()})
 it('POST valid roles -> 201 and filters invalid',async()=>{const r=await POST(req('POST',{roles:[Role.MEMBER,'bogus-role']}),P);expect(r.status).toBe(201);expect(h.add).toHaveBeenCalledWith('u-target',[Role.MEMBER],'mgr1')})
 it('POST empty array -> 400 VALIDATION_ERROR',async()=>{const r=await POST(req('POST',{roles:[]}),P);expect(r.status).toBe(400);expect(h.add).not.toHaveBeenCalled()})
 it('POST all invalid -> 400 No valid roles',async()=>{const r=await POST(req('POST',{roles:['nope']}),P);expect(r.status).toBe(400);expect((await r.json()).error.message).toContain('No valid')})
 it('POST 500 when repository throws',async()=>{h.add.mockRejectedValue(new Error('write fail'));const r=await POST(req('POST',{roles:[Role.MEMBER]}),P);expect(r.status).toBe(500)})
 it('DELETE removes roles',async()=>{const r=await DELETE(req('DELETE',{roles:[Role.MEMBER]}),P);expect(r.status).toBe(200);expect(h.remove).toHaveBeenCalledWith('u-target',[Role.MEMBER])})
 it('DELETE non-array -> 400',async()=>{const r=await DELETE(req('DELETE',{roles:'member'}),P);expect(r.status).toBe(400);expect(h.remove).not.toHaveBeenCalled()})
 it('DELETE 403 as member, no mutation',async()=>{as('m1',[Role.MEMBER]);const r=await DELETE(req('DELETE',{roles:[Role.MEMBER]}),P);expect(r.status).toBe(403);expect(h.remove).not.toHaveBeenCalled()})
})
