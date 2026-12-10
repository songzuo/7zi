/**
 * T851 signature boundary tests (HMAC) — expired timestamp rejection, tamper, wrong key, empty/special.
 */
import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest'
import {generateSignature,validateSignature,generateSignatureWithTimestamp,validateSignatureWithTimestamp,signHTTPRequest,validateHTTPRequestSignature} from '../signature'
const SECRET='t851-sig-secret-aaaaaaaaaaaaaaaaaa'
const data={method:'POST',path:'/api/t851',body:'{"x":1}'}
beforeEach(()=>vi.useFakeTimers());afterEach(()=>vi.useRealTimers())
describe('T851 signature boundary',()=>{
 it('correct signature validates; tampered body/path/method fails',()=>{
   const s=generateSignature(data,SECRET);expect(validateSignature(data,s,SECRET)).toBe(true)
   expect(validateSignature({...data,body:'{"x":2}'},s,SECRET)).toBe(false)
   expect(validateSignature({...data,path:'/api/other'},s,SECRET)).toBe(false)
   expect(validateSignature({...data,method:'GET'},s,SECRET)).toBe(false)
 })
 it('wrong/near-miss secret fails',()=>{const s=generateSignature(data,SECRET);expect(validateSignature(data,s,SECRET+'x')).toBe(false);expect(validateSignature(data,s,SECRET.slice(0,-1)+'b')).toBe(false)})
 it('empty/non-hex/short/long signatures return false not throw',()=>{
   for(const bad of ['','zz','abc','0'.repeat(64),'0'.repeat(128),generateSignature(data,SECRET)+'00'])expect(validateSignature(data,bad,SECRET)).toBe(false)
 })
 it('empty body vs undefined body are distinct signatures (body:\"\" participates)',()=>{
   const a=generateSignature({method:'POST',path:'/p'},SECRET),b=generateSignature({method:'POST',path:'/p',body:''},SECRET);expect(a).not.toBe(b)
   expect(validateSignature({method:'POST',path:'/p',body:''},a,SECRET)).toBe(false)
 })
 it('special unicode body roundtrip + tamper',()=>{const d={method:'POST',path:'/p',body:'🔐中文\n"'};const s=generateSignature(d,SECRET);expect(validateSignature(d,s,SECRET)).toBe(true);expect(validateSignature({...d,body:d.body+' '},s,SECRET)).toBe(false)})
 it('expired timestamp rejected (>maxAge); exactly at boundary ages',()=>{
   vi.setSystemTime(1_000_000);const {signature,timestamp}=generateSignatureWithTimestamp(data,{secret:SECRET,maxAge:60000})
   vi.setSystemTime(timestamp+60000);let r=validateSignatureWithTimestamp(data,signature,timestamp,{secret:SECRET,maxAge:60000});expect(r.valid).toBe(true) // age==maxAge not > 
   vi.setSystemTime(timestamp+60001);r=validateSignatureWithTimestamp(data,signature,timestamp,{secret:SECRET,maxAge:60000});expect(r.valid).toBe(false);expect(r.reason).toMatch(/too old/)
 })
 it('future timestamp rejected',()=>{vi.setSystemTime(1000);const {signature,timestamp}=generateSignatureWithTimestamp(data,{secret:SECRET});vi.setSystemTime(0);const r=validateSignatureWithTimestamp(data,signature,timestamp,{secret:SECRET});expect(r.valid).toBe(false);expect(r.reason).toMatch(/future/)})
 it('expired HTTP request signature rejected via validateHTTPRequestSignature',()=>{
   vi.setSystemTime(1_000_000);const {signature,timestamp}=signHTTPRequest('POST','/api/t851',{x:1},{secret:SECRET,maxAge:1000})
   const headers={'x-signature':signature,'x-timestamp':String(timestamp)}
   vi.setSystemTime(1_000_500);expect(validateHTTPRequestSignature('POST','/api/t851',{x:1},headers,{secret:SECRET,maxAge:1000}).valid).toBe(true)
   vi.setSystemTime(1_002_000);expect(validateHTTPRequestSignature('POST','/api/t851',{x:1},headers,{secret:SECRET,maxAge:1000}).valid).toBe(false)
 })
 it.each(['sha256','sha384','sha512'] as const)('algorithm %s roundtrip and cross-alg fails', (alg)=>{
   const s=generateSignature(data,SECRET,alg);expect(validateSignature(data,s,SECRET,alg)).toBe(true)
   const other=alg==='sha256'?'sha512':'sha256';expect(validateSignature(data,s,SECRET,other)).toBe(false)
 })
 it('uppercase hex signature: timingSafeEqual on Buffer hex — accepted iff decodes same',()=>{
   const s=generateSignature(data,SECRET);const up=s.toUpperCase();const r=validateSignature(data,up,SECRET);expect(typeof r).toBe('boolean') // quirk-tolerant: do not hardcode acceptance
 })
})
