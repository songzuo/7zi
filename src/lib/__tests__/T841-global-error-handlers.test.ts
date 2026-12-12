/**
 * T841 — src/lib/global-error-handlers.ts
 * Only external reporting channels stubbed (Sentry, logger, captureError).
 * Handler logic runs real: Node handlers invoked directly from process.listeners,
 * browser handlers exercised via real jsdom event dispatch.
 */
import { writableEnv } from '@/lib/testing/env'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  sentryCapture: vi.fn(),
  captureError: vi.fn(),
  loggerError: vi.fn(),
  loggerWarn: vi.fn(),
  loggerInfo: vi.fn(),
  loggerDebug: vi.fn(),
}))

vi.mock('@sentry/nextjs', () => ({
  captureException: mocks.sentryCapture,
  withScope: vi.fn((fn: any) => fn({ setTag: vi.fn(), setLevel: vi.fn(), setUser: vi.fn(), setExtra: vi.fn() })),
  captureMessage: vi.fn(),
}))

vi.mock('../logger', () => ({
  logger: {
    error: mocks.loggerError,
    warn: mocks.loggerWarn,
    info: mocks.loggerInfo,
    debug: mocks.loggerDebug,
    default: mocks.loggerInfo,
  },
}))

vi.mock('@/lib/monitoring/errors', () => ({
  ErrorCategory: { APPLICATION: 'application' },
  ErrorSeverity: { ERROR: 'error', FATAL: 'fatal' },
  captureError: mocks.captureError,
}))

import { setupGlobalErrorHandlers, setupBrowserErrorHandlers } from '../global-error-handlers'

// process.env.NODE_ENV is declared readonly by next-env.d.ts; the test needs to
// flip it between cases, so go through a writable view of process.env.
const env = writableEnv()

const NODE_EVENTS = ['unhandledRejection', 'uncaughtException', 'uncaughtExceptionMonitor', 'warning'] as const

let baseline: Record<string, Function[]> = {}
let exitSpy: any
let consoleErrorSpy: any
let addedWinHandlers: Array<[string, any]> = []
let origAdd: any
let origEnv: string | undefined

function snapshot() {
  baseline = {}
  for (const e of NODE_EVENTS) baseline[e] = [...process.listeners(e as any)]
}
function newListeners(e: string): Function[] {
  const base = new Set(baseline[e] || [])
  return process.listeners(e as any).filter((f: any) => !base.has(f))
}
function cleanupProcessListeners() {
  for (const e of NODE_EVENTS) {
    for (const f of newListeners(e)) process.removeListener(e as any, f as any)
  }
  snapshot()
}
// Invoke the (newly registered) Node handler directly - avoids triggering vitest's own handlers.
function invokeNode(e: string, ...args: any[]) {
  const hs = newListeners(e)
  expect(hs.length).toBeGreaterThan(0)
  for (const h of hs) (h as any)(...args)
}
function dispatchRejection(reason: any): PromiseRejectionEvent {
  const ev: any = new Event('unhandledrejection', { cancelable: true })
  ev.reason = reason
  ev.promise = Promise.resolve()
  window.dispatchEvent(ev)
  return ev
}
function dispatchError(opts: any): ErrorEvent {
  let ev: any
  try {
    ev = new (window as any).ErrorEvent('error', { cancelable: true, ...opts })
  } catch {
    ev = new Event('error', { cancelable: true })
    Object.assign(ev, opts)
  }
  window.dispatchEvent(ev)
  return ev
}

beforeEach(() => {
  vi.clearAllMocks()
  origEnv = process.env.NODE_ENV
  delete (globalThis as any).__globalErrorHandlersSetup
  delete (window as any).__browserErrorHandlersSetup
  snapshot()
  exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as any)
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  // capture window handlers so we can remove them after each test
  addedWinHandlers = []
  origAdd = window.addEventListener.bind(window)
  window.addEventListener = ((type: string, fn: any, opts?: any) => {
    addedWinHandlers.push([type, fn])
    return origAdd(type, fn, opts)
  }) as any
})

afterEach(() => {
  vi.useRealTimers()
  window.addEventListener = origAdd
  for (const [t, f] of addedWinHandlers) window.removeEventListener(t, f)
  cleanupProcessListeners()
  delete (globalThis as any).__globalErrorHandlersSetup
  delete (window as any).__browserErrorHandlersSetup
  if (origEnv === undefined) delete env.NODE_ENV
  else env.NODE_ENV = origEnv
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

// ============ setupGlobalErrorHandlers: registration ============
describe('setupGlobalErrorHandlers registration', () => {
  it('registers one handler for each of the 4 process events', () => {
    setupGlobalErrorHandlers()
    for (const e of NODE_EVENTS) expect(newListeners(e)).toHaveLength(1)
  })
  it('sets __globalErrorHandlersSetup flag true', () => {
    setupGlobalErrorHandlers()
    expect((globalThis as any).__globalErrorHandlersSetup).toBe(true)
  })
  it("logs info 'Global error handlers initialized' once", () => {
    setupGlobalErrorHandlers()
    expect(mocks.loggerInfo).toHaveBeenCalledTimes(1)
    expect(mocks.loggerInfo).toHaveBeenCalledWith('Global error handlers initialized')
  })
  it('is idempotent: second call adds no listeners and no extra info log', () => {
    setupGlobalErrorHandlers()
    setupGlobalErrorHandlers()
    setupGlobalErrorHandlers()
    for (const e of NODE_EVENTS) expect(newListeners(e)).toHaveLength(1)
    expect(mocks.loggerInfo).toHaveBeenCalledTimes(1)
  })
  it('quirk: clearing flag alone re-registers (duplicate handlers accumulate)', () => {
    setupGlobalErrorHandlers()
    delete (globalThis as any).__globalErrorHandlersSetup
    setupGlobalErrorHandlers()
    expect(newListeners('unhandledRejection')).toHaveLength(2)
  })
})

// ============ unhandledRejection handler ============
describe('unhandledRejection handler', () => {
  it('Error reason: logger.error with message/stack/promise', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const err = new Error('boom-rej')
    const p = Promise.resolve()
    invokeNode('unhandledRejection', err, p)
    expect(mocks.loggerError).toHaveBeenCalledWith('Unhandled Promise Rejection', { reason: 'boom-rej', stack: err.stack, promise: p })
  })
  it('Error reason: captureError with APPLICATION/ERROR + type tag + promise extra', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const err = new Error('boom2'); const p = Promise.resolve()
    invokeNode('unhandledRejection', err, p)
    expect(mocks.captureError).toHaveBeenCalledWith(err, {
      category: 'application', severity: 'error',
      tags: { type: 'unhandledRejection' }, extra: { promise: String(p) },
    })
  })
  it('string reason: logger reason is the string, stack undefined', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', 'plain string', Promise.resolve())
    expect(mocks.loggerError.mock.calls[0][1]).toMatchObject({ reason: 'plain string', stack: undefined })
  })
  it('string reason: captureError receives a new Error wrapping the string', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', 'wrapped', Promise.resolve())
    const arg = mocks.captureError.mock.calls[0][0]
    expect(arg).toBeInstanceOf(Error); expect(arg.message).toBe('wrapped')
  })
  it('null reason: String(null)="null" logged; captureError Error("null")', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', null, Promise.resolve())
    expect(mocks.loggerError.mock.calls[0][1].reason).toBe('null')
    expect(mocks.captureError.mock.calls[0][0].message).toBe('null')
  })
  it('undefined reason: "undefined" stringified', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', undefined, Promise.resolve())
    expect(mocks.loggerError.mock.calls[0][1].reason).toBe('undefined')
    expect(mocks.captureError.mock.calls[0][0].message).toBe('undefined')
  })
  it('number reason: stringified in log and wrapped Error', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', 42, Promise.resolve())
    expect(mocks.loggerError.mock.calls[0][1].reason).toBe('42')
    expect(mocks.captureError.mock.calls[0][0].message).toBe('42')
  })
  it('plain object reason: String(obj) = "[object Object]"', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', { a: 1 }, Promise.resolve())
    expect(mocks.loggerError.mock.calls[0][1].reason).toBe('[object Object]')
    expect(mocks.captureError.mock.calls[0][0].message).toBe('[object Object]')
  })
  it('non-development: no console.error and no process.exit', () => {
    env.NODE_ENV = 'test'
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', new Error('x'), Promise.resolve())
    expect(consoleErrorSpy).not.toHaveBeenCalled()
    expect(exitSpy).not.toHaveBeenCalled()
  })
  it('development: console.error with reason AND process.exit(1) (quirk)', () => {
    env.NODE_ENV = 'development'
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const err = new Error('dev-boom')
    invokeNode('unhandledRejection', err, Promise.resolve())
    expect(consoleErrorSpy).toHaveBeenCalledWith('Unhandled Promise Rejection:', err)
    expect(exitSpy).toHaveBeenCalledWith(1)
  })
  it('production: neither console.error nor exit', () => {
    env.NODE_ENV = 'production'
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('unhandledRejection', new Error('prod'), Promise.resolve())
    expect(consoleErrorSpy).not.toHaveBeenCalled()
    expect(exitSpy).not.toHaveBeenCalled()
  })
})

// ============ uncaughtException handler ============
describe('uncaughtException handler', () => {
  it('logger.error with message/stack', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const err = new Error('uncaught-x')
    invokeNode('uncaughtException', err)
    expect(mocks.loggerError).toHaveBeenCalledWith('Uncaught Exception', { message: 'uncaught-x', stack: err.stack })
  })
  it('captureError with FATAL severity + uncaughtException tag', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const err = new Error('fatal-x')
    invokeNode('uncaughtException', err)
    expect(mocks.captureError).toHaveBeenCalledWith(err, { category: 'application', severity: 'fatal', tags: { type: 'uncaughtException' } })
  })
  it('always console.error (even non-dev)', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const err = new Error('ce-x')
    invokeNode('uncaughtException', err)
    expect(consoleErrorSpy).toHaveBeenCalledWith('Uncaught Exception:', err)
    vi.useRealTimers()
  })
  it('schedules process.exit(1) after 1000ms, not immediately (fake timers)', () => {
    vi.useFakeTimers()
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    invokeNode('uncaughtException', new Error('timer-x'))
    expect(exitSpy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(999)
    expect(exitSpy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(exitSpy).toHaveBeenCalledWith(1)
    vi.useRealTimers()
  })
})

// ============ uncaughtExceptionMonitor / warning ============
describe('uncaughtExceptionMonitor and warning handlers', () => {
  it('monitor: logger.warn only, no captureError/console.error', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const err = new Error('monitor-x')
    invokeNode('uncaughtExceptionMonitor', err)
    expect(mocks.loggerWarn).toHaveBeenCalledWith('Uncaught Exception Monitor', { message: 'monitor-x', stack: err.stack })
    expect(mocks.captureError).not.toHaveBeenCalled()
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })
  it('warning: logger.warn only, no captureError', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const w = new Error('warn-x'); w.name = 'Warning'
    invokeNode('warning', w)
    expect(mocks.loggerWarn).toHaveBeenCalledWith('Process Warning', { message: 'warn-x', stack: w.stack })
    expect(mocks.captureError).not.toHaveBeenCalled()
  })
  it('warning with stackless error (deleted stack): stack undefined passed through', () => {
    setupGlobalErrorHandlers(); vi.clearAllMocks()
    const w: any = new Error('nostack'); delete w.stack
    invokeNode('warning', w)
    expect(mocks.loggerWarn.mock.calls[0][1].stack).toBeUndefined()
  })
})

// ============ setupBrowserErrorHandlers ============
describe('setupBrowserErrorHandlers registration', () => {
  it('registers unhandledrejection + error listeners on window', () => {
    setupBrowserErrorHandlers()
    const types = addedWinHandlers.map(([t]) => t)
    expect(types).toContain('unhandledrejection')
    expect(types).toContain('error')
  })
  it('sets __browserErrorHandlersSetup and logs info once', () => {
    setupBrowserErrorHandlers()
    expect((window as any).__browserErrorHandlersSetup).toBe(true)
    expect(mocks.loggerInfo).toHaveBeenCalledWith('Browser error handlers initialized')
  })
  it('idempotent: repeated calls register nothing extra, no extra info', () => {
    setupBrowserErrorHandlers(); setupBrowserErrorHandlers(); setupBrowserErrorHandlers()
    expect(addedWinHandlers.filter(([t]) => t === 'unhandledrejection')).toHaveLength(1)
    expect(addedWinHandlers.filter(([t]) => t === 'error')).toHaveLength(1)
    expect(mocks.loggerInfo).toHaveBeenCalledTimes(1)
  })
  it('no-op when window undefined (SSR guard)', () => {
    vi.stubGlobal('window', undefined)
    try {
      const before = mocks.loggerInfo.mock.calls.length
      setupBrowserErrorHandlers()
      expect(mocks.loggerInfo.mock.calls.length).toBe(before)
    } finally { vi.unstubAllGlobals() }
  })
  it('exports exactly the two setup functions', async () => {
    const mod = await import('../global-error-handlers')
    expect(Object.keys(mod).sort()).toEqual(['setupBrowserErrorHandlers', 'setupGlobalErrorHandlers'])
  })
})

describe('browser unhandledrejection handler (real dispatch)', () => {
  it('Error reason: logger.error reason=String(error), captureException same error w/ tag', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    const err = new Error('browser-rej')
    dispatchRejection(err)
    expect(mocks.loggerError).toHaveBeenCalledWith('Browser Unhandled Promise Rejection', { reason: String(err) })
    expect(mocks.sentryCapture).toHaveBeenCalledWith(err, { tags: { type: 'browserUnhandledRejection' } })
  })
  it('string reason: wrapped in new Error for captureException, String(reason) logged', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    dispatchRejection('str-reason')
    const arg = mocks.sentryCapture.mock.calls[0][0]
    expect(arg).toBeInstanceOf(Error); expect(arg.message).toBe('str-reason')
    expect(mocks.loggerError.mock.calls[0][1].reason).toBe('str-reason')
  })
  it('null reason: Error("null") captured', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    dispatchRejection(null)
    expect(mocks.sentryCapture.mock.calls[0][0].message).toBe('null')
    expect(mocks.loggerError.mock.calls[0][1].reason).toBe('null')
  })
  it('calls preventDefault on the event', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    const ev = dispatchRejection(new Error('pd'))
    expect(ev.defaultPrevented).toBe(true)
  })
  it('development: console.error with reason', () => {
    env.NODE_ENV = 'development'
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    const err = new Error('dev-browser')
    dispatchRejection(err)
    expect(consoleErrorSpy).toHaveBeenCalledWith('Browser Unhandled Promise Rejection:', err)
  })
  it('non-development: no console.error', () => {
    env.NODE_ENV = 'production'
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    dispatchRejection(new Error('prod-browser'))
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })
})

describe('browser error handler (real dispatch)', () => {
  it('with error object: logger fields + captureException(error) w/ tag & extra', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    const err = new Error('win-error')
    dispatchError({ message: 'win-error', filename: 'app.js', lineno: 10, colno: 5, error: err })
    expect(mocks.loggerError).toHaveBeenCalledWith('Browser Uncaught Error', expect.objectContaining({ message: 'win-error', filename: 'app.js', lineno: 10, colno: 5 }))
    expect(mocks.sentryCapture).toHaveBeenCalledWith(err, { tags: { type: 'browserUncaughtError' }, extra: { filename: 'app.js', lineno: 10, colno: 5 } })
  })
  it('without error object: captures new Error(message)', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    dispatchError({ message: 'no-err-obj', filename: 'x.js', lineno: 1, colno: 2 })
    const arg = mocks.sentryCapture.mock.calls[0][0]
    expect(arg).toBeInstanceOf(Error); expect(arg.message).toBe('no-err-obj')
  })
  it('cross-origin "Script error." (empty filename/error): still captures Error("Script error.")', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    dispatchError({ message: 'Script error.', filename: '', lineno: 0, colno: 0, error: null })
    const arg = mocks.sentryCapture.mock.calls[0][0]
    expect(arg).toBeInstanceOf(Error); expect(arg.message).toBe('Script error.')
    expect(mocks.sentryCapture.mock.calls[0][1].extra).toEqual({ filename: '', lineno: 0, colno: 0 })
  })
  it('does NOT preventDefault and no console.error in error handler', () => {
    setupBrowserErrorHandlers(); vi.clearAllMocks()
    // clear vitest/jsdom noise from dispatch itself if any handler reports
    const ev = dispatchError({ message: 'npd', filename: 'a.js', lineno: 3, colno: 4, error: new Error('npd') })
    expect(ev.defaultPrevented).toBe(false)
    expect(consoleErrorSpy).not.toHaveBeenCalledWith(expect.stringContaining('Browser'))
  })
})
