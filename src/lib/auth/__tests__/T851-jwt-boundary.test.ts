/**
 * T851 JWT boundary tests — expired token rejection, tamper, wrong secret, empty/special.
 * Uses dedicated jose mock with real HMAC+exp (as T844).
 */
vi.mock('jose', () => import('../__mocks__/jose'))
import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest'
import {sign,verify,decode,isTokenExpired,getTokenTimeRemaining,isValidTokenFormat} from '../jwt'
const SECRET='t851-jwt-secret-key-for-testing-32ch'
beforeEach(()=>{vi.stubEnv('JWT_SECRET',SECRET);vi.stubEnv('AGENT_ENCRYPTION_SECRET','')})
afterEach(()=>vi.unstubAllEnvs())
const payload={sub:'user-t851',email:'t851@example.com',type:'user',roles:[],permissions:[]} as any
describe('T851 JWT boundary',()=>{
 it('fresh token verifies, not expired, remaining >0',async()=>{const t=await sign(payload,3600);expect((await verify(t)).valid).toBe(true);expect(isTokenExpired(t)).toBe(false);expect(getTokenTimeRemaining(t)).toBeGreaterThan(0)})
 it('expired token (negative expiry) rejected by verify and isTokenExpired',async()=>{const t=await sign(payload,-3600);const r=await verify(t);expect(r.valid).toBe(false);expect(String((r as any).error||'')).toMatch(/expired/i);expect(isTokenExpired(t)).toBe(true);expect(getTokenTimeRemaining(t)).toBe(0)})
 it('tampered payload/signature segments fail verify',async()=>{const t=await sign(payload,3600);const p=t.split('.');const forged=[p[0],Buffer.from(JSON.stringify({...payload,role:'superadmin'})).toString('base64url'),p[2]].join('.');expect((await verify(forged)).valid).toBe(false);const bad=[p[0],p[1],p[2].slice(0,-1)+(p[2].at(-1)==='a'?'b':'a')].join('.');expect((await verify(bad)).valid).toBe(false)})
 it('wrong secret: token signed under A fails under B',async()=>{const t=await sign(payload,3600);vi.stubEnv('JWT_SECRET','t851-other-secret-key-for-testing-99');expect((await verify(t)).valid).toBe(false)})
 it('empty/malformed tokens: verify invalid, decode error, isTokenExpired true, format false',async()=>{
   for(const bad of ['','a','a.b','a.b.c.d','....','not-a-token']){expect((await verify(bad)).valid).toBe(false);expect(isTokenExpired(bad)).toBe(true);expect(isValidTokenFormat(bad)).toBe(false);expect(getTokenTimeRemaining(bad)).toBe(0)}
   expect(decode('').error).toBeTruthy()
 })
 it('non-string inputs to format/expiry helpers return safe defaults',()=>{for(const v of [null,undefined,123,{}] as any[]){expect(isValidTokenFormat(v)).toBe(false);expect(isTokenExpired(v)).toBe(true);expect(getTokenTimeRemaining(v)).toBe(0)}})
 it('special payload (unicode/long sub) roundtrips',async()=>{const t=await sign({...payload,sub:'用户-🔐-'+'x'.repeat(500)},3600);const r=await verify(t);expect(r.valid).toBe(true);expect((r as any).payload?.sub).toContain('用户')})
 it('decode does not verify signature (documented semantics)',async()=>{const t=await sign(payload,3600);const p=t.split('.');const forged=[p[0],Buffer.from(JSON.stringify({...payload,role:'x'})).toString('base64url'),p[2]].join('.');expect(decode(forged).payload?.role).toBe('x');expect((await verify(forged)).valid).toBe(false)})
})
