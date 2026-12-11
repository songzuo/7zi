// T829 — src/lib/sentry.ts wrapper over @sentry/nextjs
// Only '@sentry/nextjs' is stubbed (hand-written fake recording calls,
// programmable returns/throws). Wrapper logic runs real.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => {
  const calls: any[] = []
  const makeSpan = () => ({
    setStatus: vi.fn((s: any) => { calls.push({ m: 'span.setStatus', args: [s] }) }),
    setAttribute: vi.fn(),
  })
  const fake: any = {
    captureException: vi.fn((e: any, ctx?: any) => { calls.push({ m: 'captureException', args: [e, ctx] }); return 'evt-exc-1' }),
    captureMessage: vi.fn((m: any, ctx?: any) => { calls.push({ m: 'captureMessage', args: [m, ctx] }); return 'evt-msg-1' }),
    setUser: vi.fn((u: any) => { calls.push({ m: 'setUser', args: [u] }) }),
    addBreadcrumb: vi.fn((b: any) => { calls.push({ m: 'addBreadcrumb', args: [b] }) }),
    startSpan: vi.fn(async (opts: any, cb: any) => { calls.push({ m: 'startSpan', args: [opts] }); return cb(makeSpan()) }),
    withScope: vi.fn((cb: any) => { calls.push({ m: 'withScope', args: [] }); const scope: any = { setTag: vi.fn(), setExtra: vi.fn(), setUser: vi.fn() }; return cb(scope) }),
    __calls: calls,
    __makeSpan: makeSpan,
    __marker: 'FAKE_SENTRY_T829',
  }
  return { fake, calls }
})

vi.mock('@sentry/nextjs', () => h.fake)

type Mod = typeof import('../../sentry')
let mod: Mod
async function fresh(init = false): Promise<Mod> {
  vi.resetModules()
  mod = await import('../../sentry')
  if (init) mod.markSentryInitialized()
  return mod
}
const find = (m: string) => h.calls.filter((c: any) => c.m === m)

beforeEach(() => {
  h.calls.length = 0
  vi.clearAllMocks()
  // clearAllMocks keeps implementations; restore returns just in case
  h.fake.captureException.mockImplementation((e: any, ctx?: any) => { h.calls.push({ m: 'captureException', args: [e, ctx] }); return 'evt-exc-1' })
  h.fake.captureMessage.mockImplementation((m: any, ctx?: any) => { h.calls.push({ m: 'captureMessage', args: [m, ctx] }); return 'evt-msg-1' })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('initialized flag state machine', () => {
  it('starts false on fresh import', async () => { const m = await fresh(); expect(m.isSentryInitialized()).toBe(false) })
  it('markSentryInitialized flips to true', async () => { const m = await fresh(); m.markSentryInitialized(); expect(m.isSentryInitialized()).toBe(true) })
  it('mark is idempotent, stays true', async () => { const m = await fresh(true); m.markSentryInitialized(); expect(m.isSentryInitialized()).toBe(true) })
  it('fresh module resets flag (isolation via resetModules)', async () => { await fresh(true); const m2 = await fresh(); expect(m2.isSentryInitialized()).toBe(false) })
  it('captureException when uninitialized returns "" and does not call Sentry', async () => {
    const m = await fresh(); expect(m.captureException(new Error('x'))).toBe(''); expect(find('captureException')).toHaveLength(0)
    expect(console.warn).toHaveBeenCalledWith('[Sentry] Not initialized, skipping error capture')
  })
  it('captureMessage when uninitialized returns "" and warns', async () => {
    const m = await fresh(); expect(m.captureMessage('hello')).toBe(''); expect(find('captureMessage')).toHaveLength(0)
    expect(console.warn).toHaveBeenCalledWith('[Sentry] Not initialized, skipping message capture')
  })
})

describe('captureException', () => {
  it('Error passthrough + return value from Sentry', async () => {
    const m = await fresh(true); const err = new Error('boom')
    expect(m.captureException(err)).toBe('evt-exc-1')
    const c = find('captureException')[0]; expect(c.args[0]).toBe(err)
    expect(c.args[1]).toEqual({ tags: undefined, extra: undefined, user: undefined })
  })
  it('unknown inputs: string passthrough', async () => { const m = await fresh(true); m.captureException('oops'); expect(find('captureException')[0].args[0]).toBe('oops') })
  it('unknown inputs: null / undefined / object passthrough', async () => {
    const m = await fresh(true); m.captureException(null); m.captureException(undefined); const o = { x: 1 }; m.captureException(o)
    const cs = find('captureException'); expect(cs[0].args[0]).toBeNull(); expect(cs[1].args[0]).toBeUndefined(); expect(cs[2].args[0]).toBe(o)
  })
  it('context passthrough tags/extra/user', async () => {
    const m = await fresh(true); const ctx = { tags: { a: '1' }, extra: { b: 2 }, user: { id: 'u1' } }
    m.captureException(new Error('e'), ctx as any)
    expect(find('captureException')[0].args[1]).toEqual(ctx)
  })
  it('partial context: missing fields become undefined keys', async () => {
    const m = await fresh(true); m.captureException(new Error('e'), { tags: { t: 'v' } })
    const a = find('captureException')[0].args[1]; expect(a.tags).toEqual({ t: 'v' }); expect(a.extra).toBeUndefined(); expect(a.user).toBeUndefined()
  })
  it('Sentry.captureException throw propagates', async () => {
    const m = await fresh(true); h.fake.captureException.mockImplementation(() => { throw new Error('sentry-down') })
    expect(() => m.captureException(new Error('e'))).toThrow('sentry-down')
  })
})

describe('captureMessage', () => {
  it('default level info + return passthrough', async () => {
    const m = await fresh(true); expect(m.captureMessage('hi')).toBe('evt-msg-1')
    const c = find('captureMessage')[0]; expect(c.args[0]).toBe('hi'); expect(c.args[1]).toEqual({ level: 'info', tags: undefined, extra: undefined })
  })
  it.each(['debug', 'warning', 'error', 'fatal'] as const)('level %s forwarded', async (lvl) => {
    const m = await fresh(true); m.captureMessage('m', lvl); expect(find('captureMessage')[0].args[1].level).toBe(lvl)
  })
  it('context tags/extra forwarded, user NOT forwarded (quirk lock)', async () => {
    const m = await fresh(true); m.captureMessage('m', 'error', { tags: { t: '1' }, extra: { e: 1 }, user: { id: 'u' } } as any)
    const a = find('captureMessage')[0].args[1]; expect(a).toEqual({ level: 'error', tags: { t: '1' }, extra: { e: 1 } }); expect(a).not.toHaveProperty('user')
  })
})

describe('setSentryUser / clearSentryUser', () => {
  it('full user mapping to Sentry.setUser', async () => {
    const m = await fresh(true); m.setSentryUser({ id: '1', email: 'a@b.c', username: 'ann', role: 'admin' })
    expect(find('setUser')[0].args[0]).toEqual({ id: '1', email: 'a@b.c', username: 'ann', role: 'admin' })
  })
  it('sparse user: optional fields forwarded as undefined', async () => {
    const m = await fresh(true); m.setSentryUser({ id: '9' })
    const a = find('setUser')[0].args[0]; expect(a.id).toBe('9'); expect(a.email).toBeUndefined(); expect(a.username).toBeUndefined(); expect(a.role).toBeUndefined()
  })
  it('null user -> Sentry.setUser(null)', async () => { const m = await fresh(true); m.setSentryUser(null); expect(find('setUser')[0].args[0]).toBeNull() })
  it('uninitialized: setUser/clear are no-ops', async () => {
    const m = await fresh(); m.setSentryUser({ id: '1' }); m.clearSentryUser(); expect(find('setUser')).toHaveLength(0)
  })
  it('clearSentryUser -> setUser(null) when initialized', async () => { const m = await fresh(true); m.clearSentryUser(); expect(find('setUser')[0].args[0]).toBeNull() })
})

describe('addBreadcrumb', () => {
  it('field assembly incl timestamp seconds approx now', async () => {
    const m = await fresh(true); const before = Date.now() / 1000; m.addBreadcrumb('clicked', 'ui', { x: 1 }); const after = Date.now() / 1000
    const a = find('addBreadcrumb')[0].args[0]; expect(a.message).toBe('clicked'); expect(a.category).toBe('ui'); expect(a.data).toEqual({ x: 1 })
    expect(a.timestamp).toBeGreaterThanOrEqual(before); expect(a.timestamp).toBeLessThanOrEqual(after)
  })
  it('data omitted -> undefined', async () => { const m = await fresh(true); m.addBreadcrumb('m', 'c'); expect(find('addBreadcrumb')[0].args[0].data).toBeUndefined() })
  it('uninitialized no-op', async () => { const m = await fresh(); m.addBreadcrumb('m', 'c'); expect(find('addBreadcrumb')).toHaveLength(0) })
})

describe('startSpan', () => {
  it('initialized: opts {name,op}, callback gets span, value passthrough (sync)', async () => {
    const m = await fresh(true); const cb = vi.fn((s: any) => { expect(s).not.toBeNull(); return 42 })
    // fake startSpan is async fn returning cb(span); wrapper returns whatever Sentry returns
    const r: any = await m.startSpan('op-name', 'my.op', cb as any)
    expect(r).toBe(42); expect(cb).toHaveBeenCalled()
    expect(find('startSpan')[0].args[0]).toEqual({ name: 'op-name', op: 'my.op' })
  })
  it('initialized: async callback result passthrough', async () => {
    const m = await fresh(true); const r: any = await m.startSpan('n', 'o', async () => 'async-val'); expect(r).toBe('async-val')
  })
  it('uninitialized: callback(null) invoked, Sentry.startSpan not called, value returned', async () => {
    const m = await fresh(); const cb = vi.fn(() => 'fallback'); expect(m.startSpan('n', 'o', cb as any)).toBe('fallback')
    expect(cb.mock.calls[0][0]).toBeNull(); expect(find('startSpan')).toHaveLength(0)
  })
})

describe('startTransaction (unknown-return lock)', () => {
  it('uninitialized returns null (unknown type locked)', async () => { const m = await fresh(); expect(m.startTransaction('n', 'o')).toBeNull() })
  it('initialized returns null, warns deprecated, never calls Sentry.startSpan', async () => {
    const m = await fresh(true); expect(m.startTransaction('n', 'o')).toBeNull()
    expect(console.warn).toHaveBeenCalledWith('[Sentry] startTransaction is deprecated, use startSpan instead')
    expect(find('startSpan')).toHaveLength(0)
  })
})

describe('measurePerformance', () => {
  it('success: returns fn result, span setStatus code 1 (OK)', async () => {
    const m = await fresh(true); const fn = vi.fn(async () => 'done')
    await expect(m.measurePerformance('tx', 'db.query', fn)).resolves.toBe('done')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(find('startSpan')[0].args[0]).toEqual({ name: 'tx', op: 'db.query' })
    expect(find('span.setStatus')[0].args[0]).toEqual({ code: 1 })
  })
  it('throw: propagates, span setStatus code 2, captureException with transaction tags', async () => {
    const m = await fresh(true); const err = new Error('fail-op')
    await expect(m.measurePerformance('tx2', 'api.fetch', async () => { throw err })).rejects.toThrow('fail-op')
    expect(find('span.setStatus')[0].args[0]).toEqual({ code: 2 })
    const c = find('captureException')[0]; expect(c.args[0]).toBe(err); expect(c.args[1].tags).toEqual({ transaction: 'tx2', operation: 'api.fetch' })
  })
  it('uninitialized: runs fn directly, no Sentry calls', async () => {
    const m = await fresh(); await expect(m.measurePerformance('n', 'o', async () => 7)).resolves.toBe(7)
    expect(find('startSpan')).toHaveLength(0); expect(find('captureException')).toHaveLength(0)
  })
  it('uninitialized: fn throw propagates without capture', async () => {
    const m = await fresh(); await expect(m.measurePerformance('n', 'o', async () => { throw new Error('raw') })).rejects.toThrow('raw')
    expect(find('captureException')).toHaveLength(0)
  })
})

describe('captureErrorBoundaryError / captureApiError', () => {
  it('error boundary: tags source=error-boundary, extra componentStack+errorInfo', async () => {
    const m = await fresh(true); const err = new Error('render-boom')
    m.captureErrorBoundaryError(err, 'at Comp\n at App', { a: 1 })
    const c = find('captureException')[0]; expect(c.args[0]).toBe(err)
    expect(c.args[1]).toEqual({ tags: { source: 'error-boundary' }, extra: { componentStack: 'at Comp\n at App', errorInfo: { a: 1 } }, user: undefined })
  })
  it('error boundary without errorInfo: extra.errorInfo undefined', async () => {
    const m = await fresh(true); m.captureErrorBoundaryError(new Error('e'), 'stack')
    expect(find('captureException')[0].args[1].extra).toEqual({ componentStack: 'stack', errorInfo: undefined })
  })
  it('error boundary uninitialized: no capture (via captureException short-circuit)', async () => {
    const m = await fresh(); m.captureErrorBoundaryError(new Error('e'), 's'); expect(find('captureException')).toHaveLength(0)
  })
  it('captureApiError field mapping with statusCode', async () => {
    const m = await fresh(true); const err = new Error('500')
    m.captureApiError(err, { method: 'POST', url: '/api/x', statusCode: 500 })
    const c = find('captureException')[0]; expect(c.args[0]).toBe(err)
    expect(c.args[1].tags).toEqual({ source: 'api', method: 'POST' }); expect(c.args[1].extra).toEqual({ url: '/api/x', statusCode: 500 })
  })
  it('captureApiError without statusCode: extra.statusCode undefined', async () => {
    const m = await fresh(true); m.captureApiError(new Error('e'), { method: 'GET', url: '/y' })
    expect(find('captureException')[0].args[1].extra).toEqual({ url: '/y', statusCode: undefined })
  })
})

describe('throwTestError / sendTestMessage constants', () => {
  it('throwTestError throws SentryTestError with constant message, captures first (init)', async () => {
    const m = await fresh(true); let thrown: any
    try { m.throwTestError() } catch (e) { thrown = e }
    expect(thrown).toBeInstanceOf(Error); expect(thrown.name).toBe('SentryTestError'); expect(thrown.message).toBe('[Sentry Test] This is a test error')
    const c = find('captureException')[0]; expect(c.args[0]).toBe(thrown); expect(c.args[1].tags).toEqual({ test: 'true' })
    expect(c.args[1].extra.message).toBe('This is a test error thrown to verify Sentry integration'); expect(typeof c.args[1].extra.timestamp).toBe('string')
  })
  it('throwTestError uninitialized: still throws named error, capture short-circuits', async () => {
    const m = await fresh(); expect(() => m.throwTestError()).toThrow('[Sentry Test] This is a test error'); expect(find('captureException')).toHaveLength(0)
  })
  it('sendTestMessage: constant string, level info, tags test=true, timestamp extra', async () => {
    const m = await fresh(true); m.sendTestMessage()
    const c = find('captureMessage')[0]; expect(c.args[0]).toBe('[Sentry Test] Test message from 7zi-frontend')
    expect(c.args[1].level).toBe('info'); expect(c.args[1].tags).toEqual({ test: 'true' }); expect(typeof c.args[1].extra.timestamp).toBe('string')
  })
  it('sendTestMessage uninitialized: no-op', async () => { const m = await fresh(); m.sendTestMessage(); expect(find('captureMessage')).toHaveLength(0) })
})

describe('Sentry re-export identity', () => {
  it('exported Sentry is the stubbed @sentry/nextjs module object', async () => {
    const m = await fresh(true); expect((m.Sentry as any).__marker).toBe('FAKE_SENTRY_T829')
    // member identity (whole-namespace toBe breaks pretty-format on mock namespaces)
    expect((m.Sentry as any).captureException).toBe(h.fake.captureException)
    expect((m.Sentry as any).setUser).toBe(h.fake.setUser)
  })
  it('Sentry.startSpan/captureException reachable via re-export', async () => {
    const m = await fresh(true); expect(typeof (m.Sentry as any).captureException).toBe('function'); expect(typeof (m.Sentry as any).captureMessage).toBe('function')
  })
})
