/**
 * T830 — src/lib/utils/dom.ts
 * Real jsdom elements. Documented stubs ONLY for layout-level globals jsdom lacks:
 *  - element.getBoundingClientRect (per-element override, jsdom returns zeros/no layout)
 *  - window.getComputedStyle (stubbed to programmable map; jsdom would return partial)
 *  - element.scrollIntoView (jsdom does not implement layout scrolling; per-element vi.fn)
 *  - IntersectionObserver / ResizeObserver global classes (fake classes recording
 *    instances, observe/disconnect calls, triggerable callback) — jsdom lacks them.
 *  - window.innerWidth/innerHeight redefined per-test for deterministic viewport.
 * All other DOM APIs (classList, addEventListener, querySelector*, getElementById,
 * dispatchEvent) run for real. Timing uses vi.useFakeTimers() — no real sleeps.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  isInViewport, scrollToElement, addEventListener, getElementById,
  querySelectorAll, querySelector, debounceDOM, throttleDOM,
  observeIntersection, observeResize, addClassWithDelay, toggleClass,
  hasAllClasses, hasAnyClass, getComputedStyleValue,
} from '../dom'

function rect(partial: Partial<DOMRect>): DOMRect {
  return { x:0,y:0,width:0,height:0,top:0,left:0,bottom:0,right:0,toJSON(){}, ...partial } as DOMRect
}
function elWithRect(r: Partial<DOMRect>, tag='div'): HTMLElement {
  const e = document.createElement(tag) as HTMLElement
  e.getBoundingClientRect = () => rect(r)
  document.body.appendChild(e)
  return e
}
function setViewport(w:number,h:number){
  Object.defineProperty(window,'innerWidth',{value:w,configurable:true})
  Object.defineProperty(window,'innerHeight',{value:h,configurable:true})
}

// Fake observers
class FakeIO {
  static instances: FakeIO[] = []
  cb:any; options:any; observed: Element[]=[]; disconnect = vi.fn(()=>{this.observed=[]})
  constructor(cb:any, opts?:any){ this.cb=cb; this.options=opts; FakeIO.instances.push(this) }
  observe=(e:Element)=>{ this.observed.push(e) }
  unobserve=vi.fn(); takeRecords=vi.fn(()=>[])
  trigger(entries:any[]){ this.cb(entries, this) }
}
class FakeRO {
  static instances: FakeRO[] = []
  cb:any; observed: Element[]=[]; disconnect = vi.fn(()=>{this.observed=[]})
  constructor(cb:any){ this.cb=cb; FakeRO.instances.push(this) }
  observe=(e:Element)=>{ this.observed.push(e) }
  unobserve=vi.fn(); trigger(entries:any[]){ this.cb(entries,this) }
}

beforeEach(()=>{ document.body.innerHTML=''; FakeIO.instances=[]; FakeRO.instances=[]; setViewport(1000,800) })
afterEach(()=>{ vi.useRealTimers(); vi.restoreAllMocks(); document.body.innerHTML='' })

describe('isInViewport (1000x800, stubbed getBoundingClientRect)',()=>{
  it('inside viewport -> true',()=>{ expect(isInViewport(elWithRect({top:10,left:10,bottom:100,right:100}))).toBe(true) })
  it('below viewport -> false',()=>{ expect(isInViewport(elWithRect({top:900,left:10,bottom:1000,right:100}))).toBe(false) })
  it('above/left of viewport (negative top/left) -> false',()=>{ expect(isInViewport(elWithRect({top:-50,left:-10,bottom:10,right:50}))).toBe(false) })
  it('exact edge top=0 left=0 bottom=H right=W -> true (inclusive >=/<=)',()=>{
    expect(isInViewport(elWithRect({top:0,left:0,bottom:800,right:1000}))).toBe(true) })
  it('one px past bottom edge -> false',()=>{ expect(isInViewport(elWithRect({top:0,left:0,bottom:801,right:1000}))).toBe(false) })
  it('offset positive shrinks viewport: element at top=5 with offset 10 -> false',()=>{
    expect(isInViewport(elWithRect({top:5,left:20,bottom:100,right:100}),10)).toBe(false) })
  it('offset positive, element exactly at offset boundary -> true',()=>{
    expect(isInViewport(elWithRect({top:10,left:10,bottom:790,right:990}),10)).toBe(true) })
  it('offset positive, bottom 1px beyond H-offset -> false',()=>{
    expect(isInViewport(elWithRect({top:10,left:10,bottom:791,right:990}),10)).toBe(false) })
  it('negative offset expands viewport: top=-5 with offset -10 -> true if within expanded',()=>{
    expect(isInViewport(elWithRect({top:-5,left:0,bottom:800,right:1000}),-10)).toBe(true) })
  it('negative offset still excludes beyond expanded edge',()=>{
    expect(isInViewport(elWithRect({top:-5,left:0,bottom:811,right:1000}),-10)).toBe(false) })
})

describe('scrollToElement (stubbed scrollIntoView per element)',()=>{
  it('default center=false -> {behavior:smooth, block:start}',()=>{
    const e=document.createElement('div'); e.scrollIntoView=vi.fn(); document.body.appendChild(e)
    scrollToElement(e); expect(e.scrollIntoView).toHaveBeenCalledTimes(1)
    expect(e.scrollIntoView).toHaveBeenCalledWith({behavior:'smooth',block:'start'}) })
  it('center=true -> block:center',()=>{
    const e=document.createElement('div'); e.scrollIntoView=vi.fn(); document.body.appendChild(e)
    scrollToElement(e,true); expect(e.scrollIntoView).toHaveBeenCalledWith({behavior:'smooth',block:'center'}) })
  it('center=false explicitly -> block:start',()=>{
    const e=document.createElement('div')
    const scrollMock=vi.fn()
    e.scrollIntoView=scrollMock as unknown as HTMLElement['scrollIntoView']
    document.body.appendChild(e)
    scrollToElement(e,false)
    expect(scrollMock.mock.calls[0][0]).toMatchObject({block:'start'}) })
})

describe('addEventListener unsubscribe semantics',()=>{
  it('handler fires on dispatch; cleanup stops it',()=>{
    const btn=document.createElement('button'); document.body.appendChild(btn)
    const h=vi.fn(); const off=addEventListener(btn,'click',h)
    btn.dispatchEvent(new Event('click')); expect(h).toHaveBeenCalledTimes(1)
    off(); btn.dispatchEvent(new Event('click')); expect(h).toHaveBeenCalledTimes(1) })
  it('cleanup is idempotent (second call does not throw / revive)',()=>{
    const h=vi.fn(); const off=addEventListener(window,'resize',h)
    off(); expect(()=>off()).not.toThrow()
    window.dispatchEvent(new Event('resize')); expect(h).not.toHaveBeenCalled() })
  it('two listeners independent: removing one keeps other',()=>{
    const h1=vi.fn(),h2=vi.fn(); const t=document.createElement('div'); document.body.appendChild(t)
    const off1=addEventListener(t,'click',h1); addEventListener(t,'click',h2)
    off1(); t.dispatchEvent(new Event('click')); expect(h1).not.toHaveBeenCalled(); expect(h2).toHaveBeenCalledTimes(1) })
  it('event payload passed through',()=>{
    const h=vi.fn(); const t=document.createElement('input'); document.body.appendChild(t)
    addEventListener(t,'change',h); const ev=new Event('change'); t.dispatchEvent(ev)
    expect(h).toHaveBeenCalledTimes(1); expect(h.mock.calls[0][0]).toBe(ev) })
})

describe('getElementById / querySelector / querySelectorAll',()=>{
  beforeEach(()=>{
    document.body.innerHTML=`<div id="a" class="x y">1</div><button class="x">2</button><span class="y">3</span>` })
  it('getElementById hit returns exact element',()=>{ expect(getElementById('a')?.textContent).toBe('1') })
  it('getElementById miss -> null',()=>{ expect(getElementById('nope')).toBeNull() })
  it('querySelector hit first match',()=>{ expect(querySelector('.y')?.textContent).toBe('1') })
  it('querySelector miss -> null',()=>{ expect(querySelector('.zzz')).toBeNull() })
  it('querySelectorAll hit -> real Array (not NodeList) with all matches',()=>{
    const r=querySelectorAll('.x'); expect(Array.isArray(r)).toBe(true); expect(r.length).toBe(2) })
  it('querySelectorAll miss -> empty array',()=>{ expect(querySelectorAll('.zzz')).toEqual([]) })
})

describe('debounceDOM / throttleDOM (fake timers)',()=>{
  beforeEach(()=>vi.useFakeTimers())
  it('debounceDOM: trailing only, coalesces rapid calls to last args',()=>{
    const h=vi.fn(); const d=debounceDOM(h,100)
    d(new Event('resize') as any); d(new Event('scroll') as any)
    expect(h).not.toHaveBeenCalled(); vi.advanceTimersByTime(99); expect(h).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(h).toHaveBeenCalledTimes(1); expect(h.mock.calls[0][0].type).toBe('scroll') })
  it('debounceDOM default delay 100',()=>{
    const h=vi.fn(); const d=debounceDOM(h); d(new Event('x') as any)
    vi.advanceTimersByTime(99); expect(h).not.toHaveBeenCalled(); vi.advanceTimersByTime(1); expect(h).toHaveBeenCalledTimes(1) })
  it('debounceDOM cancel (exposed by underlying debounce) prevents pending call',()=>{
    const h=vi.fn(); const d:any=debounceDOM(h,100); d(new Event('x') as any); d.cancel()
    vi.advanceTimersByTime(500); expect(h).not.toHaveBeenCalled() })
  it('debounceDOM flush executes immediately and clears pending',()=>{
    const h=vi.fn(); const d:any=debounceDOM(h,100); d(new Event('x') as any); d.flush()
    expect(h).toHaveBeenCalledTimes(1); vi.advanceTimersByTime(500); expect(h).toHaveBeenCalledTimes(1) })
  it('throttleDOM: leading immediate, trailing buffered last args',()=>{
    const h=vi.fn(); const t=throttleDOM(h,100)
    t(new Event('a') as any); expect(h).toHaveBeenCalledTimes(1)
    t(new Event('b') as any); t(new Event('c') as any); expect(h).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(100); expect(h).toHaveBeenCalledTimes(2); expect(h.mock.calls[1][0].type).toBe('c') })
  it('throttleDOM: no trailing call if nothing buffered during window',()=>{
    const h=vi.fn(); const t=throttleDOM(h,100); t(new Event('a') as any)
    vi.advanceTimersByTime(1000); expect(h).toHaveBeenCalledTimes(1) })
  it('throttleDOM cancel drops buffered trailing call',()=>{
    const h=vi.fn(); const t:any=throttleDOM(h,100); t(new Event('a') as any); t(new Event('b') as any); t.cancel()
    vi.advanceTimersByTime(500); expect(h).toHaveBeenCalledTimes(1) })
  it('throttleDOM limit<=0 delegates immediately every call (via async throttle)',()=>{
    const h=vi.fn(); const t=throttleDOM(h,0); t(new Event('a') as any); t(new Event('b') as any)
    expect(h).toHaveBeenCalledTimes(2) })
})

describe('observeIntersection / observeResize (fake observer classes)',()=>{
  beforeEach(()=>{ vi.stubGlobal('IntersectionObserver',FakeIO); vi.stubGlobal('ResizeObserver',FakeRO) })
  afterEach(()=>vi.unstubAllGlobals())
  it('observeIntersection constructs observer with callback+options, observes element',()=>{
    const e=document.createElement('div'); const cb=vi.fn(); const opts={threshold:0.5}
    observeIntersection(e,cb,opts); expect(FakeIO.instances.length).toBe(1)
    expect(FakeIO.instances[0].options).toBe(opts); expect(FakeIO.instances[0].observed).toEqual([e]) })
  it('observeIntersection callback passthrough via trigger',()=>{
    const e=document.createElement('div'); const cb=vi.fn(); observeIntersection(e,cb)
    const entries=[{target:e,isIntersecting:true}]; FakeIO.instances[0].trigger(entries)
    expect(cb).toHaveBeenCalledTimes(1); expect(cb.mock.calls[0][0]).toBe(entries) })
  it('observeIntersection cleanup calls disconnect',()=>{
    const e=document.createElement('div'); const off=observeIntersection(e,vi.fn()); off()
    expect(FakeIO.instances[0].disconnect).toHaveBeenCalledTimes(1) })
  it('observeResize constructs, observes, callback passthrough, disconnect on cleanup',()=>{
    const e=document.createElement('div'); const cb=vi.fn(); const off=observeResize(e,cb)
    expect(FakeRO.instances[0].observed).toEqual([e])
    const entries=[{target:e}]; FakeRO.instances[0].trigger(entries)
    expect(cb.mock.calls[0][0]).toBe(entries); off(); expect(FakeRO.instances[0].disconnect).toHaveBeenCalledTimes(1) })
  it('observeResize with ResizeObserver undefined -> noop cleanup, no throw (QUIRK lock)',()=>{
    vi.stubGlobal('ResizeObserver',undefined)
    // source checks `typeof ResizeObserver === 'undefined'`; stubGlobal undefined makes global value undefined
    const e=document.createElement('div'); let off:any
    // jsdom may still resolve identifier? Only assert if constructor absent path taken without throw either way
    expect(()=>{ off=observeResize(e,vi.fn()) }).not.toThrow(); expect(typeof off).toBe('function'); expect(()=>off()).not.toThrow() })
})

describe('addClassWithDelay (fake timers)',()=>{
  beforeEach(()=>vi.useFakeTimers())
  it('adds class only after delay',()=>{
    const e=document.createElement('div'); addClassWithDelay(e,'active',100)
    vi.advanceTimersByTime(99); expect(e.classList.contains('active')).toBe(false)
    vi.advanceTimersByTime(1); expect(e.classList.contains('active')).toBe(true) })
  it('early cancel prevents add',()=>{
    const e=document.createElement('div'); const cancel=addClassWithDelay(e,'active',100); cancel()
    vi.advanceTimersByTime(500); expect(e.classList.contains('active')).toBe(false) })
  it('QUIRK lock: cleanup after timer fired REMOVES the class (not just cancels timer)',()=>{
    const e=document.createElement('div'); const cancel=addClassWithDelay(e,'active',0)
    vi.advanceTimersByTime(10); expect(e.classList.contains('active')).toBe(true)
    cancel(); expect(e.classList.contains('active')).toBe(false) })
  it('delay 0 adds on timer tick, not synchronously',()=>{
    const e=document.createElement('div'); addClassWithDelay(e,'active',0)
    expect(e.classList.contains('active')).toBe(false); vi.runOnlyPendingTimers()
    expect(e.classList.contains('active')).toBe(true) })
})

describe('toggleClass / hasAllClasses / hasAnyClass',()=>{
  it('toggle without force flips and returns new state',()=>{
    const e=document.createElement('div'); expect(toggleClass(e,'a')).toBe(true); expect(e.classList.contains('a')).toBe(true)
    expect(toggleClass(e,'a')).toBe(false); expect(e.classList.contains('a')).toBe(false) })
  it('toggle force=true adds idempotently and returns true',()=>{
    const e=document.createElement('div'); expect(toggleClass(e,'a',true)).toBe(true)
    expect(toggleClass(e,'a',true)).toBe(true); expect(e.classList.contains('a')).toBe(true) })
  it('toggle force=false removes and returns false',()=>{
    const e=document.createElement('div'); e.classList.add('a'); expect(toggleClass(e,'a',false)).toBe(false); expect(e.classList.contains('a')).toBe(false) })
  it('hasAllClasses all present -> true',()=>{ const e=document.createElement('div'); e.className='a b c'; expect(hasAllClasses(e,['a','c'])).toBe(true) })
  it('hasAllClasses one missing -> false',()=>{ const e=document.createElement('div'); e.className='a'; expect(hasAllClasses(e,['a','b'])).toBe(false) })
  it('hasAllClasses empty array -> true (vacuous every, QUIRK lock)',()=>{ expect(hasAllClasses(document.createElement('div'),[])).toBe(true) })
  it('hasAnyClass one present -> true',()=>{ const e=document.createElement('div'); e.className='x'; expect(hasAnyClass(e,['a','x'])).toBe(true) })
  it('hasAnyClass none -> false',()=>{ const e=document.createElement('div'); e.className='x'; expect(hasAnyClass(e,['a','b'])).toBe(false) })
  it('hasAnyClass empty array -> false (QUIRK lock)',()=>{ expect(hasAnyClass(document.createElement('div'),[])).toBe(false) })
})

describe('getComputedStyleValue (stubbed getComputedStyle)',()=>{
  it('passthrough: returns getPropertyValue(property) from window.getComputedStyle(el)',()=>{
    const map:Record<string,string>={'color':'rgb(1, 2, 3)','font-size':'16px'}
    const spy=vi.spyOn(window,'getComputedStyle').mockImplementation(((el:any)=>({getPropertyValue:(p:string)=>map[p]??''})) as any)
    const e=document.createElement('div'); document.body.appendChild(e)
    expect(getComputedStyleValue(e,'color')).toBe('rgb(1, 2, 3)')
    expect(getComputedStyleValue(e,'font-size')).toBe('16px')
    expect(spy).toHaveBeenCalledWith(e) })
  it('missing property returns stub empty string',()=>{
    vi.spyOn(window,'getComputedStyle').mockImplementation((()=>({getPropertyValue:() => ''})) as any)
    expect(getComputedStyleValue(document.createElement('div'),'nope-prop')).toBe('') })
})
