
import { describe,it,expect,vi,beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
const h=vi.hoisted(()=>({auth:vi.fn(),ctx:vi.fn(),seed:vi.fn(),needs:vi.fn(),stats:vi.fn(),reset:vi.fn()}))
vi.mock('@/lib/auth/service',()=>({authenticateToken:h.auth}))
vi.mock('@/lib/permissions/repository',()=>({getUserPermissionContext:h.ctx}))
vi.mock('@/lib/permissions/seed',()=>({seedDefaultRolesAndPermissions:h.seed,needsSeeding:h.needs,getSeedingStats:h.stats,resetToDefaults:h.reset}))
vi.mock('@/lib/auth/middleware-rbac',async(i)=>i())
vi.mock('@/lib/logger',()=>({logger:{info:vi.fn(),warn:vi.fn(),error:vi.fn(),debug:vi.fn()}}))
import { GET,POST,DELETE } from '../route'
import { Role } from '@/lib/permissions/types'
const T='valid-token-1234567890'
function as(roles:Role[]){h.auth.mockResolvedValue({context:{userId:'a1',email:'a@b.c',role:roles[0],roles,permissions:[],customPermissions:[]}});h.ctx.mockResolvedValue({userId:'a1',roles,permissions:[],customPermissions:[]})}
function req(m:string,body?:unknown){return new NextRequest('http://x/api/rbac/system',{method:m,headers:{authorization:`Bearer ${T}`,'content-type':'application/json'},body:body!==undefined?JSON.stringify(body):undefined})}
beforeEach(()=>{vi.clearAllMocks();as([Role.ADMIN])})
describe('T735 rbac/system',()=>{
 it('GET initialized stats',async()=>{h.stats.mockResolvedValue({rolesInDb:5,permissionsInDb:40,defaultRolesCount:5,needsSeeding:false});const r=await GET(req('GET'));expect(r.status).toBe(200);const d=await r.json();expect(d.data.systemInitialized).toBe(true);expect(d.data.rolesInDb).toBe(5);expect(d.data.needsSeeding).toBe(false)})
 it('GET needs seeding -> systemInitialized false',async()=>{h.stats.mockResolvedValue({rolesInDb:0,permissionsInDb:0,defaultRolesCount:5,needsSeeding:true});const r=await GET(req('GET'));expect((await r.json()).data.systemInitialized).toBe(false)})
 it('GET 403 non-admin, stats not called',async()=>{as([Role.MEMBER]);const r=await GET(req('GET'));expect(r.status).toBe(403);expect(h.stats).not.toHaveBeenCalled()})
 it('GET 500 when stats throws',async()=>{h.stats.mockRejectedValue(new Error('db down'));const r=await GET(req('GET'));expect(r.status).toBe(500);expect((await r.json()).error.code).toBe('INTERNAL_ERROR')})
 it('POST already initialized short-circuit (no force)',async()=>{h.needs.mockResolvedValue(false);const r=await POST(req('POST',{}));expect(r.status).toBe(200);const d=await r.json();expect(d.data.initialized).toBe(false);expect(h.seed).not.toHaveBeenCalled()})
 it('POST needs seeding runs seed',async()=>{h.needs.mockResolvedValue(true);h.seed.mockResolvedValue({success:true,message:'ok',rolesSeeded:['admin'],permissionsSeeded:10});const r=await POST(req('POST',{}));expect(r.status).toBe(200);const d=await r.json();expect(d.data.initialized).toBe(true);expect(d.data.rolesSeeded).toEqual(['admin'])})
 it('POST force=true re-seeds even when initialized',async()=>{h.needs.mockResolvedValue(false);h.seed.mockResolvedValue({success:true,message:'ok',rolesSeeded:[],permissionsSeeded:0});const r=await POST(req('POST',{force:true}));expect((await r.json()).data.initialized).toBe(true);expect(h.seed).toHaveBeenCalled()})
 it('POST seed failure -> 500 INITIALIZATION_FAILED',async()=>{h.needs.mockResolvedValue(true);h.seed.mockResolvedValue({success:false,message:'seed exploded',rolesSeeded:[],permissionsSeeded:0});const r=await POST(req('POST',{}));expect(r.status).toBe(500);expect((await r.json()).error.code).toBe('INITIALIZATION_FAILED')})
 it('DELETE reset success',async()=>{h.reset.mockResolvedValue({success:true,message:'reset'});const r=await DELETE(req('DELETE'));expect(r.status).toBe(200);expect((await r.json()).message).toContain('reset')})
 it('DELETE reset failure -> 500 RESET_FAILED',async()=>{h.reset.mockResolvedValue({success:false,message:'nope'});const r=await DELETE(req('DELETE'));expect(r.status).toBe(500);expect((await r.json()).error.code).toBe('RESET_FAILED')})
 it('DELETE 403 non-admin, reset not called',async()=>{as([Role.MEMBER]);const r=await DELETE(req('DELETE'));expect(r.status).toBe(403);expect(h.reset).not.toHaveBeenCalled()})
})
