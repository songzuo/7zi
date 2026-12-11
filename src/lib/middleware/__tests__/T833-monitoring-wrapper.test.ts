// @ts-nocheck
/**
 * T833 — src/lib/middleware/monitoring-wrapper.ts
 * Wrapper logic runs real; ONLY external deps stubbed (recording fakes):
 *  @/lib/logger, captureError (+enums) from @/lib/monitoring/errors,
 *  alerts from @/lib/monitoring/alerts, getApiPerformanceReport.
 * perf_hooks performance.now controlled via spyOn for exact durations.
 *
 * Locked quirks (per source):
 *  - slow iff duration > alertThreshold (strict); default 2000; alert arg threshold hardcoded 2000
 *  - handler receives a NEW NextRequest copy with x-request-id; original untouched
 *  - error path: captureError (unless captureErrors:false) -> alerts.newError (always, isCriticalError=true)
 *    -> rethrow ORIGINAL error identity
 *  - non-NextResponse return: response.headers.set throws inside try -> treated as handler error
 *  - checkErrorRate only on success path; errorRate >10 (strict) -> errorRateSpike(rate,5)
 *  - customMetrics option declared but never used
 *  - captureError throwing replaces propagated error + skips sendErrorAlert
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { performance } from 'perf_hooks'

vi.mock('@/lib/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), api: vi.fn() },
}))
vi.mock('@/lib/monitoring/errors', () => ({
  captureError: vi.fn(),
  ErrorCategory: { API: 'api', APPLICATION: 'application' },
  ErrorSeverity: { ERROR: 'error', WARNING: 'warning' },
}))
vi.mock('@/lib/monitoring/alerts', () => ({
  alerts: {
    performanceDegradation: vi.fn(),
    errorRateSpike: vi.fn(),
    newError: vi.fn(),
  },
}))
vi.mock('@/lib/middleware/api-performance', () => ({
  getApiPerformanceReport: vi.fn(),
}))

import {
  withMonitoring, withGETMonitoring, withPOSTMonitoring, withPUTMonitoring,
  withDELETEMonitoring, getMonitoringStats, resetMonitoringStats,
} from '../monitoring-wrapper'
import { logger } from '@/lib/logger'
import { captureError } from '@/lib/monitoring/errors'
import { alerts } from '@/lib/monitoring/alerts'
import { getApiPerformanceReport } from '@/lib/middleware/api-performance'

const L = logger as any, CE = captureError as any, A = alerts as any, PERF = getApiPerformanceReport as any

function req(path = '/api/things', method = 'GET', headers: Record<string,string> = {}): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, { method, headers } as never)
}
function setDurations(...seq: number[]) {
  const spy = vi.spyOn(performance, 'now')
  seq.forEach(v => spy.mockReturnValueOnce(v))
  return spy
}
async function flush() { for (let i=0;i<5;i++) await Promise.resolve(); await new Promise(r=>setTimeout(r,0)) }
const ok = (body:any={ok:true}, status=200) => async () => NextResponse.json(body, { status })

beforeEach(() => {
  resetMonitoringStats()
  vi.clearAllMocks()
  A.performanceDegradation.mockResolvedValue(undefined)
  A.errorRateSpike.mockResolvedValue(undefined)
  A.newError.mockResolvedValue(undefined)
  PERF.mockReturnValue({ routes: {} })
})
afterEach(() => { vi.restoreAllMocks(); resetMonitoringStats() })

describe('success passthrough', () => {
  it('returns identical response object, mutated headers only', async () => {
    setDurations(100, 160)
    const resp = NextResponse.json({a:1}, {status:201})
    const wrapped = withMonitoring(async () => resp)
    const out = await wrapped(req())
    expect(out).toBe(resp); expect(out.status).toBe(201)
    expect(out.headers.get('x-response-time')).toBe('60.00ms')
    expect(out.headers.get('x-request-id')).toMatch(/^req_\d+_[a-z0-9]+$/)
  })
  it('handler receives NEW NextRequest copy with x-request-id, original untouched, headers preserved', async () => {
    setDurations(0, 5)
    let seen: any
    const orig = req('/api/x','POST',{'x-custom':'v','user-agent':'UA1'})
    const handler = async (r:any) => { seen = r; return NextResponse.json({}) }
    const out = await withMonitoring(handler)(orig)
    expect(seen).not.toBe(orig)
    expect(seen.headers.get('x-custom')).toBe('v')
    const rid = seen.headers.get('x-request-id')
    expect(rid).toMatch(/^req_/)
    expect(orig.headers.get('x-request-id')).toBeNull()
    expect(out.headers.get('x-request-id')).toBe(rid)
    expect(seen.method).toBe('POST')
  })
  it('extra args passthrough after request', async () => {
    setDurations(0, 1)
    const h = vi.fn(async (_r:any, a:any, b:any) => NextResponse.json({a,b}))
    await withMonitoring(h as never)(req(), 'A', 42)
    expect(h.mock.calls[0][1]).toBe('A'); expect(h.mock.calls[0][2]).toBe(42)
  })
  it('logger.debug started with requestId/method/route/userAgent', async () => {
    setDurations(0, 1)
    await withMonitoring(ok())(req('/api/items?q=1','GET',{'user-agent':'Bot/1'}))
    expect(L.debug).toHaveBeenCalledWith('[Monitoring] Request started',
      expect.objectContaining({method:'GET', route:'/api/items', userAgent:'Bot/1', requestId: expect.stringMatching(/^req_/) }))
  })
  it('route strips query (pathname only)', async () => {
    setDurations(0, 3000)
    await withMonitoring(ok())(req('/api/q?x=1'))
    expect(A.performanceDegradation).toHaveBeenCalledWith('/api/q', 3000, 2000)
  })
  it('logger.debug completed with statusCode + formatted duration', async () => {
    setDurations(10, 25)
    await withMonitoring(ok({}, 418))(req())
    expect(L.debug).toHaveBeenCalledWith('[Monitoring] Request completed',
      expect.objectContaining({statusCode:418, duration:'15.00ms'}))
  })
  it('fractional duration formatted toFixed(2)', async () => {
    setDurations(0, 12.345)
    const out = await withMonitoring(ok())(req())
    expect(out.headers.get('x-response-time')).toBe('12.35ms') // 12.345 -> toFixed(2) 12.35 (banker? JS: 12.35)
  })
  it('body/content preserved', async () => {
    setDurations(0,1)
    const out = await withMonitoring(async()=>NextResponse.json({hello:'world'}))(req())
    await expect(out.json()).resolves.toEqual({hello:'world'})
  })
})

describe('slow-request threshold boundary', () => {
  it('duration == default 2000 -> NO alert (strict >)', async () => {
    setDurations(0,2000); await withMonitoring(ok())(req())
    expect(A.performanceDegradation).not.toHaveBeenCalled()
    expect(getMonitoringStats().totalSlowRequests).toBe(0)
    expect(L.warn).not.toHaveBeenCalledWith('[Monitoring] Slow request detected', expect.anything())
  })
  it('duration 2000.01 -> alert, slow count 1, warn logged', async () => {
    setDurations(0,2000.01); await withMonitoring(ok())(req())
    expect(A.performanceDegradation).toHaveBeenCalledWith('/api/things', 2000.01, 2000)
    expect(getMonitoringStats().totalSlowRequests).toBe(1)
    expect(L.warn).toHaveBeenCalledWith('[Monitoring] Slow request detected',
      expect.objectContaining({duration:'2000.01ms', statusCode:200, route:'/api/things'}))
  })
  it('custom threshold: duration==custom no alert; >custom alerts but arg threshold still hardcoded 2000 (quirk)', async () => {
    setDurations(0,100); await withMonitoring(ok(),{alertThreshold:100})(req())
    expect(A.performanceDegradation).not.toHaveBeenCalled()
    setDurations(0,101); await withMonitoring(ok(),{alertThreshold:100})(req('/api/cust'))
    expect(A.performanceDegradation).toHaveBeenCalledWith('/api/cust', 101, 2000)
  })
  it('alertOnSlowRequests=false suppresses alert+count even when slow', async () => {
    setDurations(0,9999); await withMonitoring(ok(),{alertOnSlowRequests:false})(req())
    expect(A.performanceDegradation).not.toHaveBeenCalled()
    expect(getMonitoringStats().totalSlowRequests).toBe(0)
  })
  it('rejected performanceDegradation -> logger.error, no throw, response returned', async () => {
    A.performanceDegradation.mockRejectedValueOnce(new Error('alert down'))
    setDurations(0,3000)
    const out = await withMonitoring(ok())(req())
    expect(out.status).toBe(200); await flush()
    expect(L.error).toHaveBeenCalledWith('[Monitoring] Failed to send slow request alert', expect.objectContaining({message:'alert down'}))
  })
  it('routeName overrides pathname for slow alert + logs', async () => {
    setDurations(0,2500)
    await withMonitoring(ok(),{routeName:'my-route'})(req('/api/real'))
    expect(A.performanceDegradation).toHaveBeenCalledWith('my-route',2500,2000)
  })
})

describe('handler throw: capture + alert + rethrow identity', () => {
  it('rethrows original Error identity', async () => {
    setDurations(0,10); const err = new Error('boom')
    await expect(withMonitoring(async()=>{throw err})(req())).rejects.toBe(err)
  })
  it('captureError called with exact shape (defaults)', async () => {
    const nowSpy = vi.spyOn(Date,'now').mockReturnValue(1700000000000)
    setDurations(100,140); const err = new Error('boom')
    await expect(withMonitoring(async()=>{throw err})(req('/api/fail','PUT'))).rejects.toBe(err)
    expect(CE).toHaveBeenCalledTimes(1)
    const [eArg, opts] = CE.mock.calls[0]
    expect(eArg).toBe(err)
    expect(opts.category).toBe('api'); expect(opts.severity).toBe('error')
    expect(opts.tags).toEqual({requestId: expect.stringMatching(/^req_1700000000000_/), method:'PUT', route:'/api/fail'})
    expect(opts.extra).toEqual({duration:40})
    nowSpy.mockRestore()
  })
  it('alerts.newError(message, constructor name) always (isCritical=true)', async () => {
    setDurations(0,1)
    await expect(withMonitoring(async()=>{throw new TypeError('bad type')})(req())).rejects.toBeInstanceOf(TypeError)
    expect(A.newError).toHaveBeenCalledWith('bad type','TypeError')
  })
  it('non-Error throw: String() message, UnknownError type, rethrow identity', async () => {
    setDurations(0,1)
    await expect(withMonitoring(async()=>{throw 'plainstring'})(req())).rejects.toBe('plainstring')
    expect(A.newError).toHaveBeenCalledWith('plainstring','UnknownError')
    expect(CE.mock.calls[0][0]).toBe('plainstring')
    expect(L.error).toHaveBeenCalledWith('[Monitoring] Request failed',
      expect.objectContaining({error:'plainstring', stack:undefined}))
  })
  it('numeric throw: String(42)', async () => {
    setDurations(0,1)
    await expect(withMonitoring(async()=>{throw 42})(req())).rejects.toBe(42)
    expect(A.newError).toHaveBeenCalledWith('42','UnknownError')
  })
  it('captureErrors:false -> no captureError, still logger.error + newError + rethrow + stats', async () => {
    setDurations(0,1); const err=new Error('x')
    await expect(withMonitoring(async()=>{throw err},{captureErrors:false})(req())).rejects.toBe(err)
    expect(CE).not.toHaveBeenCalled()
    expect(A.newError).toHaveBeenCalled()
    expect(L.error).toHaveBeenCalledWith('[Monitoring] Request failed', expect.objectContaining({error:'x'}))
    expect(getMonitoringStats().totalErrors).toBe(1)
  })
  it('logger.error on failure includes duration string + stack', async () => {
    setDurations(0,33); const err=new Error('stk')
    await expect(withMonitoring(async()=>{throw err})(req())).rejects.toBe(err)
    expect(L.error).toHaveBeenCalledWith('[Monitoring] Request failed',
      expect.objectContaining({duration:'33.00ms', error:'stk', stack: err.stack}))
  })
  it('rejected newError -> logged, original still rethrown', async () => {
    A.newError.mockRejectedValueOnce(new Error('alert down'))
    setDurations(0,1); const err=new Error('orig')
    await expect(withMonitoring(async()=>{throw err})(req())).rejects.toBe(err)
    await flush()
    expect(L.error).toHaveBeenCalledWith('[Monitoring] Failed to send error alert', expect.objectContaining({message:'alert down'}))
  })
  it('QUIRK: captureError throwing replaces error, skips newError', async () => {
    const capErr = new Error('capture broke'); CE.mockImplementationOnce(()=>{throw capErr})
    setDurations(0,1); const err=new Error('orig')
    await expect(withMonitoring(async()=>{throw err})(req())).rejects.toBe(capErr)
    expect(A.newError).not.toHaveBeenCalled()
    expect(L.error).toHaveBeenCalledTimes(1) // only Request failed, before capture
  })
  it('async rejection (not sync throw) handled same', async () => {
    setDurations(0,1); const err=new Error('asyncfail')
    await expect(withMonitoring(async()=>{ await Promise.resolve(); throw err })(req())).rejects.toBe(err)
    expect(CE).toHaveBeenCalledTimes(1)
  })
})

describe('stats counters', () => {
  it('totalRequests increments on success, error, and before handler runs', async () => {
    setDurations(0,1); let during:any
    await withMonitoring(async()=>{ during=getMonitoringStats().totalRequests; return NextResponse.json({}) })(req())
    expect(during).toBe(1); expect(getMonitoringStats().totalRequests).toBe(1)
    setDurations(0,1)
    await expect(withMonitoring(async()=>{throw new Error('e')})(req())).rejects.toThrow('e')
    const s=getMonitoringStats(); expect(s.totalRequests).toBe(2); expect(s.totalErrors).toBe(1)
  })
  it('success does not increment totalErrors/slow (fast)', async () => {
    setDurations(0,1); await withMonitoring(ok())(req())
    expect(getMonitoringStats()).toEqual({totalRequests:1,totalErrors:0,totalSlowRequests:0})
  })
  it('lastError set with message/timestamp/route on error; routeName respected', async () => {
    const nowSpy=vi.spyOn(Date,'now').mockReturnValue(1700000009999)
    setDurations(0,1)
    await expect(withMonitoring(async()=>{throw new Error('m1')},{routeName:'rn'})(req('/api/zz'))).rejects.toThrow()
    // requestId also uses Date.now but lastError timestamp is Date.now() at catch
    expect(getMonitoringStats().lastError).toEqual({message:'m1',timestamp:1700000009999,route:'rn'})
    nowSpy.mockRestore()
  })
  it('slow increments totalSlowRequests only, not totalErrors', async () => {
    setDurations(0,5000); await withMonitoring(ok())(req())
    const s=getMonitoringStats(); expect(s.totalSlowRequests).toBe(1); expect(s.totalErrors).toBe(0); expect(s.totalRequests).toBe(1)
  })
  it('error path does NOT count slow even if duration > threshold', async () => {
    setDurations(0,9999)
    await expect(withMonitoring(async()=>{throw new Error('x')})(req())).rejects.toThrow()
    expect(getMonitoringStats().totalSlowRequests).toBe(0)
    expect(A.performanceDegradation).not.toHaveBeenCalled()
  })
  it('getMonitoringStats returns copy: mutating top-level fields does not affect globals', async () => {
    setDurations(0,1); await expect(withMonitoring(async()=>{throw new Error('e')})(req())).rejects.toThrow('e')
    const s1=getMonitoringStats(); (s1 as any).totalRequests=999; (s1 as any).totalErrors=999
    const s2=getMonitoringStats(); expect(s2.totalRequests).toBe(1); expect(s2.totalErrors).toBe(1)
    expect(s1).not.toBe(s2)
  })
  it('resetMonitoringStats clears all counters and deletes lastError', async () => {
    setDurations(0,3000); await withMonitoring(ok())(req())
    setDurations(0,1); await expect(withMonitoring(async()=>{throw new Error('e')})(req())).rejects.toThrow()
    expect(getMonitoringStats().totalErrors).toBe(1)
    resetMonitoringStats()
    const s=getMonitoringStats()
    expect(s).toEqual({totalRequests:0,totalErrors:0,totalSlowRequests:0})
    expect('lastError' in s).toBe(false)
  })
  it('reset then new request counts from zero', async () => {
    setDurations(0,1); await withMonitoring(ok())(req()); resetMonitoringStats()
    setDurations(0,1); await withMonitoring(ok())(req())
    expect(getMonitoringStats().totalRequests).toBe(1)
  })
})

describe('error-rate check (success path only)', () => {
  it('errorRate >10 -> errorRateSpike(rate,5) + warn', async () => {
    PERF.mockReturnValue({routes:{'/api/things':{errorRate:15.5}}})
    setDurations(0,1); await withMonitoring(ok())(req())
    expect(A.errorRateSpike).toHaveBeenCalledWith(15.5,5)
    expect(L.warn).toHaveBeenCalledWith('[Monitoring] High error rate detected',
      expect.objectContaining({route:'/api/things', errorRate:'15.50%'}))
  })
  it('errorRate ==10 -> no alert (strict >)', async () => {
    PERF.mockReturnValue({routes:{'/api/things':{errorRate:10}}})
    setDurations(0,1); await withMonitoring(ok())(req())
    expect(A.errorRateSpike).not.toHaveBeenCalled()
  })
  it('missing route in report -> no alert, no throw', async () => {
    PERF.mockReturnValue({routes:{'/other':{errorRate:99}}})
    setDurations(0,1); await withMonitoring(ok())(req())
    expect(A.errorRateSpike).not.toHaveBeenCalled()
  })
  it('routeName used as report key', async () => {
    PERF.mockReturnValue({routes:{'rn':{errorRate:50},'/api/things':{errorRate:0}}})
    setDurations(0,1); await withMonitoring(ok(),{routeName:'rn'})(req())
    expect(A.errorRateSpike).toHaveBeenCalledWith(50,5)
  })
  it('not called on error path (getApiPerformanceReport not invoked)', async () => {
    setDurations(0,1)
    await expect(withMonitoring(async()=>{throw new Error('e')})(req())).rejects.toThrow()
    expect(PERF).not.toHaveBeenCalled()
  })
  it('rejected errorRateSpike -> logger.error, response still returned', async () => {
    PERF.mockReturnValue({routes:{'/api/things':{errorRate:20}}})
    A.errorRateSpike.mockRejectedValueOnce(new Error('down'))
    setDurations(0,1); const out=await withMonitoring(ok())(req()); await flush()
    expect(out.status).toBe(200)
    expect(L.error).toHaveBeenCalledWith('[Monitoring] Failed to send error rate alert', expect.objectContaining({message:'down'}))
  })
  it('QUIRK: getApiPerformanceReport throwing on success -> caught as error, capture+newError+rethrow', async () => {
    const repErr=new Error('report broke'); PERF.mockImplementationOnce(()=>{throw repErr})
    setDurations(0,1)
    await expect(withMonitoring(ok())(req())).rejects.toBe(repErr)
    expect(CE).toHaveBeenCalledWith(repErr, expect.objectContaining({extra:{duration: expect.any(Number)}}))
    expect(A.newError).toHaveBeenCalledWith('report broke','Error')
    expect(getMonitoringStats().totalErrors).toBe(1)
  })
})

describe('non-NextResponse returns (quirk)', () => {
  it('handler returns undefined -> TypeError from headers.set, captured + rethrown, counted error', async () => {
    setDurations(0,1,5) // start, success-duration (headers access throws after? actually duration computed before headers.set) , catch-duration
    // handler succeeds returning undefined; duration computed, then response.headers throws; catch recomputes duration
    await expect(withMonitoring(async()=>undefined as never)(req())).rejects.toBeInstanceOf(TypeError)
    expect(CE).toHaveBeenCalledTimes(1)
    expect(CE.mock.calls[0][0]).toBeInstanceOf(TypeError)
    expect(getMonitoringStats().totalErrors).toBe(1)
    expect(getMonitoringStats().totalRequests).toBe(1)
  })
  it('handler returns plain object without headers -> TypeError path', async () => {
    setDurations(0,1,2)
    await expect(withMonitoring(async()=>({status:200} as never))(req())).rejects.toBeInstanceOf(TypeError)
    expect(A.newError).toHaveBeenCalledWith(expect.stringContaining('set'), 'TypeError')
  })
  it('handler returns response-like with headers.set + status -> passes (duck-type)', async () => {
    setDurations(0,7)
    const fake:any={status:202, headers:new Headers()}
    const out:any=await withMonitoring(async()=>fake)(req())
    expect(out).toBe(fake); expect(out.headers.get('x-response-time')).toBe('7.00ms')
  })
})

describe('verb wrappers equivalence', () => {
  const verbs:[string,any][]=[['GET',withGETMonitoring],['POST',withPOSTMonitoring],['PUT',withPUTMonitoring],['DELETE',withDELETEMonitoring]]
  for (const [name, factory] of verbs) {
    it(`${name}: success passthrough + headers + stats`, async () => {
      setDurations(0,10)
      const out=await factory(ok({v:name},201))(req('/api/v',name))
      expect(out.status).toBe(201); expect(out.headers.get('x-response-time')).toBe('10.00ms')
      expect(getMonitoringStats().totalRequests).toBe(1)
      await expect(out.json()).resolves.toEqual({v:name})
    })
    it(`${name}: error rethrows + captures`, async () => {
      setDurations(0,1); const err=new Error(`${name}fail`)
      await expect(factory(async()=>{throw err})(req())).rejects.toBe(err)
      expect(CE).toHaveBeenCalledTimes(1); expect(getMonitoringStats().totalErrors).toBe(1)
    })
  }
  it('verb wrapper options passthrough: GET custom threshold', async () => {
    setDurations(0,50); await withGETMonitoring(ok(),{alertThreshold:10})(req())
    expect(A.performanceDegradation).toHaveBeenCalledWith('/api/things',50,2000)
  })
  it('verb wrapper without options uses defaults', async () => {
    setDurations(0,2001); await withDELETEMonitoring(ok())(req('/api/d'))
    expect(A.performanceDegradation).toHaveBeenCalledWith('/api/d',2001,2000)
  })
  it('QUIRK: customMetrics option ignored (no effect / no throw)', async () => {
    setDurations(0,5); let called=0
    const out=await withMonitoring(ok(),{customMetrics:{m:(d:number)=>{called++;return d}}})(req())
    expect(out.status).toBe(200); expect(called).toBe(0)
  })
})
