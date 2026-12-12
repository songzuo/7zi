/**
 * T928-D email config coverage tests
 * Target: src/config/email.ts (parseEmailConfig / getDefaultEmailConfig / validateEmailConfig)
 * Pure functions over process.env — no network, no mail sending.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { parseEmailConfig, getDefaultEmailConfig, validateEmailConfig } from '../email'
import type { EmailAlertConfig } from '../email'

const ENV_KEYS = [
  'SMTP_HOST','SMTP_PORT','SMTP_USER','SMTP_PASS','SMTP_SECURE','SMTP_REJECT_UNAUTHORIZED',
  'EMAIL_SENDER_NAME','EMAIL_SENDER_EMAIL','EMAIL_RECIPIENTS','EMAIL_SUBJECT_PREFIX',
  'EMAIL_ALERTING_ENABLED','EMAIL_RETRY_MAX_ATTEMPTS','EMAIL_RETRY_DELAY_MS','EMAIL_RETRY_BACKOFF_MULTIPLIER',
] as const

let saved: Record<string, string | undefined> = {}

function baseEnv(overrides: Record<string,string> = {}) {
  for (const k of ENV_KEYS) delete process.env[k]
  Object.assign(process.env, { SMTP_HOST:'smtp.example.com', SMTP_USER:'user@example.com', SMTP_PASS:'secret', SMTP_PORT:'587' }, overrides)
}

function validConfig(overrides: Partial<EmailAlertConfig> = {}): EmailAlertConfig {
  const cfg = getDefaultEmailConfig()
  cfg.smtp.host='smtp.example.com'; cfg.smtp.port=587
  cfg.smtp.auth={user:'u', pass:'p'}
  cfg.sender={name:'7zi System', email:'noreply@example.com'}
  cfg.recipients=[{email:'admin@example.com', name:'Admin'}]
  cfg.retry={maxAttempts:3, delayMs:1000, backoffMultiplier:2}
  return Object.assign(cfg, overrides)
}

beforeEach(()=>{ saved={}; for(const k of ENV_KEYS) saved[k]=process.env[k]; baseEnv() })
afterEach(()=>{ for(const k of ENV_KEYS){ if(saved[k]===undefined) delete process.env[k]; else process.env[k]=saved[k] } })

describe('parseEmailConfig — required env / missing-env boundaries', () => {
  it('throws when SMTP_HOST missing', () => {
    delete process.env.SMTP_HOST
    expect(()=>parseEmailConfig()).toThrowError('Missing required SMTP configuration: SMTP_HOST, SMTP_USER, and SMTP_PASS must be defined')
  })
  it('throws when SMTP_USER missing', () => {
    delete process.env.SMTP_USER
    expect(()=>parseEmailConfig()).toThrow(/Missing required SMTP configuration/)
  })
  it('throws when SMTP_PASS missing', () => {
    delete process.env.SMTP_PASS
    expect(()=>parseEmailConfig()).toThrow(/Missing required SMTP configuration/)
  })
  it('throws (not defaults) when all SMTP env missing', () => {
    delete process.env.SMTP_HOST; delete process.env.SMTP_USER; delete process.env.SMTP_PASS
    expect(()=>parseEmailConfig()).toThrowError(Error)
  })
  it('throws on invalid (non-numeric) SMTP_PORT with value echoed', () => {
    process.env.SMTP_PORT='abc'
    expect(()=>parseEmailConfig()).toThrowError('Invalid SMTP port: abc')
  })
  it('throws on empty-string port treated as falsy -> default 587 (does NOT throw)', () => {
    process.env.SMTP_PORT=''
    expect(parseEmailConfig().smtp.port).toBe(587)
  })
})

describe('parseEmailConfig — defaults & TLS/port coercion', () => {
  it('defaults port to 587 when SMTP_PORT unset', () => { delete process.env.SMTP_PORT; expect(parseEmailConfig().smtp.port).toBe(587) })
  it('uses custom port', () => { process.env.SMTP_PORT='2525'; expect(parseEmailConfig().smtp.port).toBe(2525) })
  it('port 465 forces tls.secure=true even without SMTP_SECURE', () => { process.env.SMTP_PORT='465'; expect(parseEmailConfig().smtp.tls?.secure).toBe(true) })
  it("SMTP_SECURE='true' (exact) -> secure=true on port 587", () => { process.env.SMTP_SECURE='true'; expect(parseEmailConfig().smtp.tls?.secure).toBe(true) })
  it("QUIRK SMTP_SECURE='yes'/'TRUE'/'1' are NOT true (strict === 'true')", () => {
    for(const v of ['yes','TRUE','1','True']){ baseEnv({SMTP_SECURE:v}); expect(parseEmailConfig().smtp.tls?.secure).toBe(false) }
  })
  it('rejectUnauthorized defaults true; only exact "false" disables', () => {
    expect(parseEmailConfig().smtp.tls?.rejectUnauthorized).toBe(true)
    baseEnv({SMTP_REJECT_UNAUTHORIZED:'false'}); expect(parseEmailConfig().smtp.tls?.rejectUnauthorized).toBe(false)
    baseEnv({SMTP_REJECT_UNAUTHORIZED:'FALSE'}); expect(parseEmailConfig().smtp.tls?.rejectUnauthorized).toBe(true)
    baseEnv({SMTP_REJECT_UNAUTHORIZED:'0'}); expect(parseEmailConfig().smtp.tls?.rejectUnauthorized).toBe(true)
  })
  it('sender defaults to 7zi System <noreply@example.com>', () => {
    const c=parseEmailConfig(); expect(c.sender).toEqual({name:'7zi System', email:'noreply@example.com'})
  })
  it('sender honours EMAIL_SENDER_NAME / EMAIL_SENDER_EMAIL', () => {
    baseEnv({EMAIL_SENDER_NAME:'Ops Bot', EMAIL_SENDER_EMAIL:'ops@example.com'})
    expect(parseEmailConfig().sender).toEqual({name:'Ops Bot', email:'ops@example.com'})
  })
})

describe('parseEmailConfig — recipients (multi-value, Name <email>, fallback)', () => {
  it('parses comma-separated recipients with trimming', () => {
    baseEnv({EMAIL_RECIPIENTS:'a@example.com, b@example.com ,c@example.com'})
    expect(parseEmailConfig().recipients).toEqual([{email:'a@example.com'},{email:'b@example.com'},{email:'c@example.com'}])
  })
  it('parses "Name <email>" template format', () => {
    baseEnv({EMAIL_RECIPIENTS:'Alice Liddell <alice@example.com>, Bob <bob@example.com>'})
    expect(parseEmailConfig().recipients).toEqual([{name:'Alice Liddell', email:'alice@example.com'},{name:'Bob', email:'bob@example.com'}])
  })
  it('mixes named and bare recipients', () => {
    baseEnv({EMAIL_RECIPIENTS:'Admin <admin@example.com>, plain@example.com'})
    const r=parseEmailConfig().recipients; expect(r[0]).toEqual({name:'Admin',email:'admin@example.com'}); expect(r[1]).toEqual({email:'plain@example.com'})
  })
  it('skips empty entries (trailing/double commas)', () => {
    baseEnv({EMAIL_RECIPIENTS:'a@example.com,, ,b@example.com,'})
    expect(parseEmailConfig().recipients.map(r=>r.email)).toEqual(['a@example.com','b@example.com'])
  })
  it('no recipients -> falls back to sender email/name', () => {
    baseEnv({EMAIL_SENDER_NAME:'Sender', EMAIL_SENDER_EMAIL:'s@example.com'})
    expect(parseEmailConfig().recipients).toEqual([{email:'s@example.com', name:'Sender'}])
  })
  it("QUIRK fallback recipient name defaults to 'System' (sender name defaults to '7zi System')", () => {
    const c=parseEmailConfig(); expect(c.recipients).toEqual([{email:'noreply@example.com', name:'System'}]); expect(c.sender.name).toBe('7zi System')
  })
  it('blank EMAIL_RECIPIENTS string falls back to sender', () => {
    baseEnv({EMAIL_RECIPIENTS:'   '})
    expect(parseEmailConfig().recipients).toHaveLength(1)
  })
})

describe('parseEmailConfig — subject prefix template, enabled, retry', () => {
  it("subjectPrefix defaults to '[7zi Alert]'", () => { expect(parseEmailConfig().subjectPrefix).toBe('[7zi Alert]') })
  it('subjectPrefix honours EMAIL_SUBJECT_PREFIX (template prefix used by alert mail subject)', () => {
    baseEnv({EMAIL_SUBJECT_PREFIX:'[OPS]'})
    const c=parseEmailConfig(); expect(c.subjectPrefix).toBe('[OPS]')
    // subject composition contract mirrored by EmailAlertService.prepareAlertEmail
    const subject = `${c.subjectPrefix} 🚨 [critical] CPU High`
    expect(subject).toBe('[OPS] 🚨 [critical] CPU High')
  })
  it("QUIRK empty EMAIL_SUBJECT_PREFIX falls back to default (||)", () => { process.env.EMAIL_SUBJECT_PREFIX=''; expect(parseEmailConfig().subjectPrefix).toBe('[7zi Alert]') })
  it('enabled defaults true; exact "false" disables', () => {
    expect(parseEmailConfig().enabled).toBe(true)
    baseEnv({EMAIL_ALERTING_ENABLED:'false'}); expect(parseEmailConfig().enabled).toBe(false)
  })
  it("QUIRK EMAIL_ALERTING_ENABLED='FALSE' stays true (case-sensitive !== 'false')", () => {
    baseEnv({EMAIL_ALERTING_ENABLED:'FALSE'}); expect(parseEmailConfig().enabled).toBe(true)
  })
  it('retry defaults {3,1000,2}', () => { expect(parseEmailConfig().retry).toEqual({maxAttempts:3, delayMs:1000, backoffMultiplier:2}) })
  it('retry honours env overrides incl. fractional backoff', () => {
    baseEnv({EMAIL_RETRY_MAX_ATTEMPTS:'5', EMAIL_RETRY_DELAY_MS:'250', EMAIL_RETRY_BACKOFF_MULTIPLIER:'1.5'})
    expect(parseEmailConfig().retry).toEqual({maxAttempts:5, delayMs:250, backoffMultiplier:1.5})
  })
  it("QUIRK non-numeric retry env -> parseInt/parseFloat NaN (no validation in parser)", () => {
    baseEnv({EMAIL_RETRY_MAX_ATTEMPTS:'x', EMAIL_RETRY_DELAY_MS:'y', EMAIL_RETRY_BACKOFF_MULTIPLIER:'z'})
    const r=parseEmailConfig().retry!; expect(Number.isNaN(r.maxAttempts)).toBe(true); expect(Number.isNaN(r.delayMs)).toBe(true); expect(Number.isNaN(r.backoffMultiplier)).toBe(true)
  })
})

describe('getDefaultEmailConfig', () => {
  it('is disabled, has no recipients, insecure tls.secure=false', () => {
    const c=getDefaultEmailConfig(); expect(c.enabled).toBe(false); expect(c.recipients).toEqual([]); expect(c.smtp.tls).toEqual({secure:false, rejectUnauthorized:true})
  })
  it('defaults host smtp.example.com / port 587 / empty auth when env unset', () => {
    for(const k of ENV_KEYS) delete process.env[k]
    const c=getDefaultEmailConfig(); expect(c.smtp.host).toBe('smtp.example.com'); expect(c.smtp.port).toBe(587); expect(c.smtp.auth).toEqual({user:'',pass:''})
  })
  it('reads host/port/auth/sender/subjectPrefix from env', () => {
    baseEnv({SMTP_HOST:'mail.internal', SMTP_PORT:'465', SMTP_USER:'u1', SMTP_PASS:'p1', EMAIL_SENDER_NAME:'Bot', EMAIL_SENDER_EMAIL:'bot@example.com', EMAIL_SUBJECT_PREFIX:'[ALT]'})
    const c=getDefaultEmailConfig()
    expect(c.smtp.host).toBe('mail.internal'); expect(c.smtp.port).toBe(465); expect(c.smtp.auth).toEqual({user:'u1',pass:'p1'})
    expect(c.sender).toEqual({name:'Bot',email:'bot@example.com'}); expect(c.subjectPrefix).toBe('[ALT]')
  })
  it('QUIRK invalid SMTP_PORT in default config -> NaN port (no throw, unlike parseEmailConfig)', () => {
    process.env.SMTP_PORT='notaport'; expect(Number.isNaN(getDefaultEmailConfig().smtp.port)).toBe(true)
  })
  it('ignores SMTP_SECURE/EMAIL_ALERTING_ENABLED (always secure:false, enabled:false)', () => {
    baseEnv({SMTP_SECURE:'true', EMAIL_ALERTING_ENABLED:'true'})
    const c=getDefaultEmailConfig(); expect(c.smtp.tls?.secure).toBe(false); expect(c.enabled).toBe(false)
  })
})

describe('validateEmailConfig', () => {
  it('valid config -> []', () => { expect(validateEmailConfig(validConfig())).toEqual([]) })
  it('full single-error cases incl. retry backoff <1 and missing auth (optional chaining)', () => {
    // missing host
    expect(validateEmailConfig(validConfig({smtp:{host:'',port:587,auth:{user:'u',pass:'p'},tls:{}} as any}))).toEqual(['SMTP host is required'])
    // auth undefined must not throw (auth?.user)
    expect(validateEmailConfig(validConfig({smtp:{host:'h',port:587,auth:undefined as any}}))).toContain('SMTP authentication (user and pass) is required')
    // retry backoff < 1
    expect(validateEmailConfig(validConfig({retry:{maxAttempts:3,delayMs:1000,backoffMultiplier:0.5}}))).toEqual(['Retry backoffMultiplier must be >= 1'])
    // getDefaultEmailConfig in clean env: enabled=false but still valid except empty auth/recipients -> validation is env-independent
    for(const k of ENV_KEYS) delete process.env[k]
    const errs=validateEmailConfig(getDefaultEmailConfig())
    expect(errs).toContain('At least one recipient is required'); expect(errs).toContain('SMTP authentication (user and pass) is required')
  })
  it('port boundaries 0 / 65536 invalid, 1 / 65535 valid', () => {
    const mk=(port:number)=>validConfig({smtp:{host:'h',port,auth:{user:'u',pass:'p'}} as any})
    expect(validateEmailConfig(mk(0))).toContain('Valid SMTP port (1-65535) is required')
    expect(validateEmailConfig(mk(65536))).toContain('Valid SMTP port (1-65535) is required')
    expect(validateEmailConfig(mk(1))).toEqual([]); expect(validateEmailConfig(mk(65535))).toEqual([])
  })
  it('sender missing vs malformed email are distinct errors', () => {
    expect(validateEmailConfig(validConfig({sender:{name:'x',email:''}}))).toEqual(['Sender email is required'])
    expect(validateEmailConfig(validConfig({sender:{name:'x',email:'not-an-email'}}))).toEqual(['Invalid sender email format'])
    expect(validateEmailConfig(validConfig({sender:{name:'x',email:'a@b'}}))).toContain('Invalid sender email format')
    expect(validateEmailConfig(validConfig({sender:{name:'x',email:'a@b.c'}}))).toEqual([])
  })
  it('empty recipients error; each invalid recipient reported by address', () => {
    expect(validateEmailConfig(validConfig({recipients:[]}))).toEqual(['At least one recipient is required'])
    const errs=validateEmailConfig(validConfig({recipients:[{email:'ok@example.com'},{email:'bad'},{email:'also@bad'}]}))
    expect(errs).toEqual(['Invalid recipient email: bad','Invalid recipient email: also@bad'])
  })
  it('retry: negative maxAttempts / delayMs flagged; zero allowed; undefined retry skipped', () => {
    expect(validateEmailConfig(validConfig({retry:{maxAttempts:-1,delayMs:1,backoffMultiplier:1}}))).toContain('Retry maxAttempts must be non-negative')
    expect(validateEmailConfig(validConfig({retry:{maxAttempts:3,delayMs:-5,backoffMultiplier:1}}))).toContain('Retry delayMs must be non-negative')
    expect(validateEmailConfig(validConfig({retry:{maxAttempts:0,delayMs:0,backoffMultiplier:1}}))).toEqual([])
    expect(validateEmailConfig(validConfig({retry:undefined}))).toEqual([])
  })
  it('QUIRK disabled+zero recipients default config still fails validation (enabled not consulted)', () => {
    const c=validConfig(); c.enabled=false; c.recipients=[]
    expect(validateEmailConfig(c)).toEqual(['At least one recipient is required'])
  })
  it('QUIRK validateEmailConfig throws if recipients is undefined (no optional chaining)', () => {
    const c=validConfig(); (c as any).recipients=undefined
    expect(()=>validateEmailConfig(c)).toThrow()
  })
})
