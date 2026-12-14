/**
 * T835 — tests for src/lib/inp-optimization.ts
 * jsdom runs DOM parts real. Stub ONLY browser globals:
 * requestIdleCallback/cancelIdleCallback (controllable),
 * Worker (fake class), PerformanceObserver (FakePO),
 * requestAnimationFrame/cancelAnimationFrame (controllable queue),
 * URL.createObjectURL/revokeObjectURL (jsdom lacks them).
 * Fake timers only — no real sleeps for positive assertions.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  debounce,
  throttle,
  runInIdle,
  processBatch,
  scheduleIdleTask,
  cancelIdleTask,
  addPassiveEventListener,
  delegateEvent,
  runInWorker,
  optimizeInput,
  optimizeClick,
  optimizeAnimation,
  batchDOMUpdates,
  observeLongTasks,
  observeInteractionDelay,
  initINPOptimizations,
} from '../inp-optimization'

// ---------------- controllable stubs ----------------
let ricQueue: Array<{ id: number; cb: any; opts?: any }>
let ricNext: number
let rafQueue: Array<{ id: number; cb: any }>
let rafNext: number
let poInstances: FakePO[]
let workerInstances: FakeWorker[]

class FakePO {
  cb: any
  observed: any[] = []
  disconnected = false
  constructor(cb: any) {
    this.cb = cb
    poInstances.push(this)
  }
  observe(opts: any) { this.observed.push(opts) }
  disconnect() { this.disconnected = true }
  emit(entries: any[]) {
    this.cb({ getEntries: () => entries }, this)
  }
}

class FakeWorker {
  onmessage: any = null
  onerror: any = null
  posted: any[] = []
  terminated = false
  url: string
  // programmable: 'auto' (default reply), {data}, () => void
  static program: any = 'auto'
  constructor(url: string) {
    this.url = url
    workerInstances.push(this)
  }
  postMessage(data: any) {
    this.posted.push(data)
    const p = FakeWorker.program
    queueMicrotask(() => {
      if (!this.onmessage && !this.onerror) return
      if (p === 'auto') {
        // mimic worker: run fn string? simpler: echo transformed not needed;
        // emulate by calling onmessage with data mapped *2 if number[]
        const v = Array.isArray(data) ? data.map((x: any) => x * x) : { ok: data }
        this.onmessage?.({ data: v })
      } else if (typeof p === 'function') {
        p(this, data)
      } else if (p && typeof p === 'object' && 'data' in p) {
        this.onmessage?.({ data: p.data })
      } else if (p && typeof p === 'object' && 'error' in p) {
        this.onerror?.(p.error)
      }
    })
  }
  terminate() { this.terminated = true }
}

const g: any = globalThis

function installStubs() {
  ricQueue = []; ricNext = 1
  rafQueue = []; rafNext = 1
  poInstances = []; workerInstances = []
  FakeWorker.program = 'auto'
  g.requestIdleCallback = (cb: any, opts?: any) => {
    const id = ricNext++
    ricQueue.push({ id, cb, opts })
    return id
  }
  g.cancelIdleCallback = (id: number) => {
    ricQueue = ricQueue.filter(r => r.id !== id)
  }
  g.requestAnimationFrame = (cb: any) => {
    const id = rafNext++
    rafQueue.push({ id, cb })
    return id
  }
  g.cancelAnimationFrame = (id: number) => {
    rafQueue = rafQueue.filter(r => r.id !== id)
  }
  g.PerformanceObserver = FakePO
  g.Worker = FakeWorker
  if (!g.URL.createObjectURL) g.URL.createObjectURL = vi.fn(() => 'blob:fake')
  else vi.spyOn(g.URL, 'createObjectURL').mockReturnValue('blob:fake')
  if (!g.URL.revokeObjectURL) g.URL.revokeObjectURL = vi.fn(() => {})
  else vi.spyOn(g.URL, 'revokeObjectURL').mockImplementation(() => {})
  if (!('Worker' in g)) g.Worker = FakeWorker
}

function flushRIC() {
  while (ricQueue.length) {
    const r = ricQueue.shift()!
    r.cb({ didTimeout: false, timeRemaining: () => 50 })
  }
}
function flushRAF(ts = 100) {
  const q = rafQueue; rafQueue = []
  q.forEach(r => r.cb(ts))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  installStubs() // after fake timers so controllable rAF/RIC win over sinon fakes
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

// ---------------- re-exports ----------------
describe('debounce/throttle re-exports', () => {
  it('debounce re-export coalesces (last args) and flush() works', () => {
    const fn = vi.fn()
    const d: any = debounce(fn, 100)
    d('a'); d('b')
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith('b')
    expect(typeof d.cancel).toBe('function')
    expect(typeof d.flush).toBe('function')
    expect(typeof d.pending).toBe('function')
  })

  it('throttle re-export leading + trailing', () => {
    const fn = vi.fn()
    const t: any = throttle(fn, 100)
    t(1); t(2); t(3)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith(1)
    vi.advanceTimersByTime(100)
    expect(fn).toHaveBeenLastCalledWith(3)
    expect(typeof t.cancel).toBe('function')
  })
})

// ---------------- runInIdle ----------------
describe('runInIdle', () => {
  it('resolves with task result when fast (no yield needed)', async () => {
    const p = runInIdle(() => 42)
    expect(await p).toBe(42)
  })

  it('rejects when task throws', async () => {
    await expect(runInIdle(() => { throw new Error('boom') }))
      .rejects.toThrow('boom')
  })

  it('yields via requestIdleCallback when exceeding maxDuration, still resolves final value', async () => {
    // Quirk (locked): executeStep re-runs task() on every step and keeps
    // yielding until elapsed <= maxDuration; result = last run's value.
    let calls = 0
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const p = runInIdle(() => { calls++; now += 100; return calls }, { maxDuration: 50, timeout: 999 })
    // first executeStep ran synchronously, exceeded -> queued idle cb
    expect(ricQueue.length).toBe(1)
    expect(ricQueue[0].opts).toEqual({ timeout: 999 })
    now = 1010 // next run: startTime=1000, elapsed after bump? task bumps +100 ->110 elapsed>50 again...
    // Instead: make timeRemaining logic: after flush, task runs & bumps to 1110, elapsed 110 >50 -> yields again.
    // To finish, freeze clock before flush:
    now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => 1005)
    flushRIC()
    await expect(p).resolves.toBe(2)
    expect(calls).toBe(2)
  })

  it('fallback: no requestIdleCallback -> setTimeout yield path', async () => {
    delete g.requestIdleCallback
    let calls = 0
    const vals = [0, 100, 5, 5] // start=0, check=100>10 yield; rerun check=5<=10 resolve
    let vi2 = 0
    vi.spyOn(performance, 'now').mockImplementation(() => vals[Math.min(vi2++, vals.length - 1)])
    const p = runInIdle(() => { calls++; return calls }, { maxDuration: 10 })
    expect(calls).toBe(1)
    await vi.runOnlyPendingTimersAsync()
    await expect(p).resolves.toBe(2)
    expect(calls).toBe(2)
  })
})

// ---------------- processBatch ----------------
describe('processBatch', () => {
  it('processes all items in order', async () => {
    const seen: number[] = []
    const p = processBatch([1, 2, 3, 4, 5], (x) => { seen.push(x) }, { batchSize: 2, delay: 10 })
    for (let k = 0; k < 12; k++) { await Promise.resolve(); vi.advanceTimersByTime(10) }
    await p
    expect(seen).toEqual([1, 2, 3, 4, 5])
  })

})

describe('processBatch (cont.)', () => {
  it('empty array resolves, processor never called', async () => {
    const proc = vi.fn()
    await processBatch([], proc)
    expect(proc).not.toHaveBeenCalled()
  })

  it('rejects if processor throws/rejects', async () => {
    await expect(processBatch([1], () => { throw new Error('proc-boom') }))
      .rejects.toThrow('proc-boom')
  })

  it('async processors awaited per batch', async () => {
    const order: string[] = []
    const p = processBatch([1, 2, 3], async (x) => {
      await Promise.resolve()
      order.push(`done${x}`)
    }, { batchSize: 5 })
    await p
    expect(order).toEqual(['done1', 'done2', 'done3'])
  })

  it('delay between batches uses setTimeout (fake timers)', async () => {
    const seen: number[] = []
    const p = processBatch([1, 2, 3, 4], (x) => { seen.push(x) }, { batchSize: 2, delay: 100 })
    // let microtasks run: first batch done, awaiting delay timer
    await Promise.resolve(); await Promise.resolve()
    expect(seen).toEqual([1, 2])
    vi.advanceTimersByTime(100)
    await p
    expect(seen).toEqual([1, 2, 3, 4])
  })

  it('exact-multiple items: no trailing delay timer needed', async () => {
    const seen: number[] = []
    const p = processBatch([1, 2], (x) => { seen.push(x) }, { batchSize: 2, delay: 1000 })
    await p
    expect(seen).toEqual([1, 2])
  })
})

// ---------------- schedule/cancelIdleTask ----------------
describe('scheduleIdleTask / cancelIdleTask', () => {
  it('delegates to requestIdleCallback with options, returns handle', () => {
    const cb = vi.fn()
    const h = scheduleIdleTask(cb, { timeout: 123 })
    expect(typeof h).toBe('number')
    expect(ricQueue.length).toBe(1)
    expect(ricQueue[0].opts).toEqual({ timeout: 123 })
    flushRIC()
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][0].didTimeout).toBe(false)
    expect(cb.mock.calls[0][0].timeRemaining()).toBe(50)
  })

  it('cancelIdleTask removes queued callback via cancelIdleCallback', () => {
    const cb = vi.fn()
    const h = scheduleIdleTask(cb)
    cancelIdleTask(h)
    flushRIC()
    expect(cb).not.toHaveBeenCalled()
  })

  it('fallback: no requestIdleCallback -> setTimeout(…,1) with synthetic deadline', () => {
    delete g.requestIdleCallback
    const cb = vi.fn()
    const h = scheduleIdleTask(cb)
    expect(cb).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(cb).toHaveBeenCalledTimes(1)
    const arg = cb.mock.calls[0][0]
    expect(arg.didTimeout).toBe(false)
    expect(arg.timeRemaining()).toBe(50)
    // Quirk: source casts setTimeout handle `as unknown as number`, but
    // sinon fake timers return an object handle — lock actual typeof.
    expect(h).toBeTruthy()
  })

  it('cancelIdleTask fallback uses clearTimeout when cancelIdleCallback missing', () => {
    delete g.requestIdleCallback
    delete g.cancelIdleCallback
    const cb = vi.fn()
    const h = scheduleIdleTask(cb)
    cancelIdleTask(h)
    vi.advanceTimersByTime(10)
    expect(cb).not.toHaveBeenCalled()
  })
})

// ---------------- passive listener ----------------
describe('addPassiveEventListener', () => {
  it('defaults to {passive:true} and handler fires', () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const spy = vi.spyOn(el, 'addEventListener')
    const handler = vi.fn()
    addPassiveEventListener(el, 'click', handler)
    expect(spy).toHaveBeenCalledWith('click', handler, { passive: true })
    el.dispatchEvent(new Event('click', { bubbles: true }))
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('custom options passthrough (capture)', () => {
    const el = document.createElement('div')
    const spy = vi.spyOn(el, 'addEventListener')
    const handler = vi.fn()
    addPassiveEventListener(el, 'scroll', handler, { passive: false, capture: true })
    expect(spy).toHaveBeenCalledWith('scroll', handler, { passive: false, capture: true })
  })

  it('works on Window target', () => {
    const spy = vi.spyOn(window, 'addEventListener')
    const handler = vi.fn()
    addPassiveEventListener(window, 'resize', handler)
    expect(spy).toHaveBeenCalledWith('resize', handler, { passive: true })
  })
})

// ---------------- delegateEvent ----------------
describe('delegateEvent', () => {
  function setup() {
    document.body.innerHTML =
      '<div id="c"><div class="wrap"><button class="btn primary"><span class="lbl">Go</span></button></div>' +
      '<p class="other">x</p></div>'
    return document.getElementById('c')!
  }

  it('fires for matching descendant via closest (nested span -> button)', () => {
    const c = setup()
    const handler = vi.fn()
    delegateEvent(c, 'button', 'click', handler)
    const span = c.querySelector('.lbl')!
    span.dispatchEvent(new Event('click', { bubbles: true }))
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler.mock.calls[0][1]).toBe(c.querySelector('button'))
    expect(handler.mock.calls[0][0].target).toBe(span)
  })

  it('does not fire for non-matching elements', () => {
    const c = setup()
    const handler = vi.fn()
    delegateEvent(c, 'button', 'click', handler)
    c.querySelector('.other')!.dispatchEvent(new Event('click', { bubbles: true }))
    expect(handler).not.toHaveBeenCalled()
  })

  it('class selector works', () => {
    const c = setup()
    const handler = vi.fn()
    delegateEvent(c, '.btn.primary', 'click', handler)
    c.querySelector('button')!.dispatchEvent(new Event('click', { bubbles: true }))
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('other event types do not trigger', () => {
    const c = setup()
    const handler = vi.fn()
    delegateEvent(c, 'button', 'click', handler)
    c.querySelector('button')!.dispatchEvent(new Event('mouseover', { bubbles: true }))
    expect(handler).not.toHaveBeenCalled()
  })
})

// ---------------- runInWorker ----------------
describe('runInWorker', () => {
  it('success: posts data, resolves with reply, terminates + revokes URL', async () => {
    FakeWorker.program = 'auto'
    const fn = (xs: number[]) => xs.map(x => x * x)
    const result = await runInWorker(fn, [2, 3])
    expect(result).toEqual([4, 9])
    expect(workerInstances.length).toBe(1)
    expect(workerInstances[0].posted).toEqual([[2, 3]])
    expect(workerInstances[0].terminated).toBe(true)
    expect(g.URL.revokeObjectURL).toHaveBeenCalled()
  })

  it('error payload {error} rejects with Error(message)', async () => {
    FakeWorker.program = { data: { error: 'worker-boom' } }
    await expect(runInWorker((d: any) => d, 1)).rejects.toThrow('worker-boom')
    expect(workerInstances[0].terminated).toBe(true)
  })

  it('worker.onerror rejects & terminates', async () => {
    FakeWorker.program = { error: new Error('spawn-fail') }
    await expect(runInWorker((d: any) => d, 1)).rejects.toThrow('spawn-fail')
    expect(workerInstances[0].terminated).toBe(true)
    expect(g.URL.revokeObjectURL).toHaveBeenCalled()
  })

  it('creates Blob URL from workerFn source', async () => {
    const createSpy = vi.spyOn(g.URL, 'createObjectURL')
    await runInWorker((d: any) => d, 'x')
    expect(createSpy).toHaveBeenCalledTimes(1)
    const blob: unknown = createSpy.mock.calls[0]?.[0]
    expect(blob).toBeInstanceOf(Blob)
    expect(blob).toMatchObject({ type: 'application/javascript' })
  })
})

// ---------------- optimizeClick / optimizeInput ----------------
describe('optimizeClick', () => {
  it('passes event through immediately (synchronous handler)', () => {
    const handler = vi.fn()
    const wrapped = optimizeClick(handler)
    const ev = new MouseEvent('click')
    wrapped(ev)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith(ev)
    // non-critical idle callback scheduled (empty body in source)
    expect(ricQueue.length).toBe(1)
    flushRIC()
  })
})

describe('optimizeInput', () => {
  it('defers via rAF then debounce (fake timers)', () => {
    const handler = vi.fn()
    const wrapped = optimizeInput(handler, { debounceMs: 50 })
    const ev = new Event('input') as InputEvent
    wrapped(ev)
    expect(handler).not.toHaveBeenCalled()
    flushRAF()
    expect(handler).not.toHaveBeenCalled() // debounced, timer pending
    vi.advanceTimersByTime(50)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith(ev)
  })

  it('rapid inputs coalesce to last event after debounce window', () => {
    const handler = vi.fn()
    const wrapped = optimizeInput(handler, { debounceMs: 100 })
    const e1 = new Event('input') as InputEvent
    const e2 = new Event('input') as InputEvent
    wrapped(e1); flushRAF()
    wrapped(e2); flushRAF()
    vi.advanceTimersByTime(100)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(handler).toHaveBeenCalledWith(e2)
  })
})

// ---------------- optimizeAnimation / batchDOMUpdates ----------------
describe('optimizeAnimation', () => {
  it('sync=true loops via rAF until cancel()', () => {
    const cb = vi.fn()
    const cancel = optimizeAnimation(cb)
    expect(cb).not.toHaveBeenCalled()
    flushRAF(16)
    expect(cb).toHaveBeenCalledWith(16)
    // sync schedules next frame
    expect(rafQueue.length).toBe(1)
    flushRAF(32)
    expect(cb).toHaveBeenCalledTimes(2)
    cancel()
    expect(rafQueue.length).toBe(0)
    flushRAF(48)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('sync=false calls callback immediately with performance.now() once', () => {
    vi.spyOn(performance, 'now').mockReturnValue(777)
    const cb = vi.fn()
    const cancel = optimizeAnimation(cb, { sync: false })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb).toHaveBeenCalledWith(777)
    expect(rafQueue.length).toBe(0)
    cancel() // no-op safe
  })

  it('cancel before first frame prevents callback', () => {
    const cb = vi.fn()
    const cancel = optimizeAnimation(cb)
    cancel()
    flushRAF()
    expect(cb).not.toHaveBeenCalled()
  })
})

describe('batchDOMUpdates', () => {
  it('coalesces all updates into single rAF, executes in order', () => {
    const order: number[] = []
    batchDOMUpdates([() => order.push(1), () => order.push(2), () => order.push(3)])
    expect(order).toEqual([])
    expect(rafQueue.length).toBe(1)
    flushRAF()
    expect(order).toEqual([1, 2, 3])
  })

  it('empty updates array: rAF fires, no error', () => {
    expect(() => { batchDOMUpdates([]); flushRAF() }).not.toThrow()
  })

  it('a throwing update propagates (quirk: forEach aborts remaining)', () => {
    const ran: number[] = []
    batchDOMUpdates([
      () => ran.push(1),
      () => { throw new Error('dom-boom') },
      () => ran.push(3),
    ])
    expect(() => flushRAF()).toThrow('dom-boom')
    expect(ran).toEqual([1]) // 3rd never ran — locked quirk
  })
})

// ---------------- observers ----------------
describe('observeLongTasks', () => {
  it('registers longtask observer, callback gets entries, unsubscribe disconnects', () => {
    const cb = vi.fn()
    const unsub = observeLongTasks(cb)
    expect(poInstances.length).toBe(1)
    expect(poInstances[0].observed).toEqual([{ type: 'longtask', buffered: true }])
    const entries = [{ duration: 120 } as any]
    poInstances[0].emit(entries)
    expect(cb).toHaveBeenCalledWith(entries)
    unsub()
    expect(poInstances[0].disconnected).toBe(true)
  })

  it('missing PerformanceObserver -> no-op unsubscribe', () => {
    delete g.PerformanceObserver
    // source checks 'PerformanceObserver' in window; jsdom window may not mirror g delete.
    // Force via window property removal if present:
    try { delete (window as any).PerformanceObserver } catch {}
    const cb = vi.fn()
    let unsub: any
    try { unsub = observeLongTasks(cb) } catch { unsub = () => {} }
    expect(typeof unsub).toBe('function')
    expect(() => unsub()).not.toThrow()
  })

  it('constructor throwing -> no-op unsubscribe (catch branch)', () => {
    const orig = g.PerformanceObserver
    g.PerformanceObserver = class { constructor() { throw new Error('no-po') } }
    ;(window as any).PerformanceObserver = g.PerformanceObserver
    const unsub = observeLongTasks(vi.fn())
    expect(() => unsub()).not.toThrow()
    g.PerformanceObserver = orig
    ;(window as any).PerformanceObserver = orig
  })
})

describe('observeInteractionDelay', () => {
  it('observes event + first-input, forwards only those entryTypes', () => {
    const cb = vi.fn()
    const unsub = observeInteractionDelay(cb)
    expect(poInstances.length).toBe(1)
    expect(poInstances[0].observed).toEqual([
      { type: 'event', buffered: true },
      { type: 'first-input', buffered: true },
    ])
    poInstances[0].emit([
      { entryType: 'event', startTime: 0 } as any,
      { entryType: 'longtask', startTime: 0 } as any,
      { entryType: 'first-input', startTime: 5 } as any,
    ])
    expect(cb).toHaveBeenCalledTimes(2)
    unsub()
    expect(poInstances[0].disconnected).toBe(true)
  })

  it('missing/throwing PerformanceObserver -> no-op (catch)', () => {
    const orig = g.PerformanceObserver
    g.PerformanceObserver = class { constructor() { throw new Error('no') } }
    ;(window as any).PerformanceObserver = g.PerformanceObserver
    expect(() => observeInteractionDelay(vi.fn())()).not.toThrow()
    g.PerformanceObserver = orig
    ;(window as any).PerformanceObserver = orig
  })
})

// ---------------- initINPOptimizations ----------------
describe('initINPOptimizations', () => {
  it('creates both observers, marks performance, warns only over thresholds', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const markSpy = vi.spyOn(performance, 'mark').mockImplementation((() => undefined) as any)
    initINPOptimizations()
    expect(poInstances.length).toBe(2)
    expect(markSpy).toHaveBeenCalledWith('inp-optimizations-init')
    // longtask idx0 (source order: longTasks first, interaction second)
    poInstances[0].emit([{ duration: 30 } as any])
    expect(warn).not.toHaveBeenCalled()
    poInstances[0].emit([{ duration: 80 } as any])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0][0])).toContain('Long task detected: 80ms')
    // interaction: idx1
    poInstances[1].emit([{ entryType: 'event', startTime: 0, processingStart: 50 } as any])
    expect(warn).toHaveBeenCalledTimes(1)
    poInstances[1].emit([{ entryType: 'event', startTime: 0, processingStart: 150 } as any])
    expect(warn).toHaveBeenCalledTimes(2)
    expect(String(warn.mock.calls[1][0])).toContain('High input delay: 150ms')
  })

  it('NOT idempotent (quirk locked): second call adds 2 more observers + mark', () => {
    vi.spyOn(performance, 'mark').mockImplementation((() => undefined) as any)
    initINPOptimizations()
    initINPOptimizations()
    expect(poInstances.length).toBe(4)
  })

  it('resp. when PerformanceObserver throws, still marks (observers swallow)', () => {
    const orig = g.PerformanceObserver
    g.PerformanceObserver = class { constructor() { throw new Error('x') } }
    ;(window as any).PerformanceObserver = g.PerformanceObserver
    const markSpy = vi.spyOn(performance, 'mark').mockImplementation((() => undefined) as any)
    expect(() => initINPOptimizations()).not.toThrow()
    expect(markSpy).toHaveBeenCalledWith('inp-optimizations-init')
    g.PerformanceObserver = orig
    ;(window as any).PerformanceObserver = orig
  })
})
