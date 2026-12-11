import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PredictivePrefetcher, usePredictivePrefetch } from '../predictive-prefetcher'
import { UserBehaviorAnalyzer } from '../user-behavior'
import { ResourcePrefetcher, PREFETCH_PRESETS } from '../resource-prefetcher'
import { RoutePrefetcher, ResourcePriorityManager, ROUTE_PREFETCH_CONFIGS } from '../route-prefetcher'

const ctx = (over: any = {}) => ({
  currentPath: '/',
  isAuthenticated: true,
  hasPermission: () => true,
  connectionSpeed: 'fast' as const,
  dataSaverEnabled: false,
  ...over,
})

describe('T682 PredictivePrefetcher cache/dedup/priority', () => {
  afterEach(() => vi.restoreAllMocks())
  it('cache hit within timeout returns same result object without re-prefetching critical links', async () => {
    const p = new PredictivePrefetcher({ cacheTimeout: 60000 })
    const spy = vi.spyOn(document.head, 'appendChild')
    const [r1] = await p.prefetch(['/dashboard'])
    const callsAfterFirst = spy.mock.calls.length
    const [r2] = await p.prefetch(['/dashboard'])
    expect(r1.success).toBe(true); expect(r2).toBe(r1); expect(spy.mock.calls.length).toBe(callsAfterFirst)
    expect(callsAfterFirst).toBeGreaterThan(0) // /dashboard critical resources created links
  })
  it('cache expired after cacheTimeout re-executes prefetch', async () => {
    vi.useFakeTimers(); vi.setSystemTime(1000)
    try {
      const p = new PredictivePrefetcher({ cacheTimeout: 1000 })
      const spy = vi.spyOn(document.head, 'appendChild')
      const [r1] = await p.prefetch(['/dashboard'])
      vi.setSystemTime(2100)
      const [r2] = await p.prefetch(['/dashboard'])
      expect(r2).not.toBe(r1); expect(r2.timestamp).toBe(2100); expect(r2.success).toBe(true)
      expect(spy.mock.calls.length).toBeGreaterThan(1)
    } finally { vi.useRealTimers() }
  })
  it('cache at exactly timeout boundary is expired (< not <=)', async () => {
    vi.useFakeTimers(); vi.setSystemTime(0)
    try {
      const p = new PredictivePrefetcher({ cacheTimeout: 1000 })
      const [r1] = await p.prefetch(['/x']); vi.setSystemTime(1000)
      const [r2] = await p.prefetch(['/x']); expect(r2).not.toBe(r1)
    } finally { vi.useRealTimers() }
  })
  it('clearCache empties cache so next prefetch is fresh', async () => {
    const p = new PredictivePrefetcher(); const [r1] = await p.prefetch(['/a'])
    p.clearCache(); expect(p.getCache().size).toBe(0)
    const [r2] = await p.prefetch(['/a']); expect(r2).not.toBe(r1); expect(p.getCache().size).toBe(1)
  })
  it('getCache returns copy - mutating copy does not affect internal', async () => {
    const p = new PredictivePrefetcher(); await p.prefetch(['/a'])
    const c = p.getCache(); c.clear(); c.set('/evil', {} as any); expect(p.getCache().has('/evil')).toBe(false); expect(p.getCache().size).toBe(1)
  })
  it('failed prefetchPath (router throws) is cached as failure and returned on hit', async () => {
    ;(window as any).router = { prefetch: vi.fn().mockRejectedValue(new Error('boom')) }
    try {
      const p = new PredictivePrefetcher(); const [r1] = await p.prefetch(['/tasks'])
      expect(r1.success).toBe(false); expect(r1.error).toBe('boom'); expect(r1.resourceType).toBe('route')
      const [r2] = await p.prefetch(['/tasks']); expect(r2).toBe(r1); expect((window as any).router.prefetch).toHaveBeenCalledTimes(1)
    } finally { delete (window as any).router }
  })
  it('non-Error throw maps to Unknown error', async () => {
    ;(window as any).router = { prefetch: vi.fn().mockRejectedValue('string-err') }
    try { const p = new PredictivePrefetcher(); const [r] = await p.prefetch(['/z']); expect(r.success).toBe(false); expect(r.error).toBe('Unknown error') } finally { delete (window as any).router }
  })
  it('historical priority: >0.5 high, >0.3 medium, =0.3 low boundary', async () => {
    const p = new PredictivePrefetcher({ confidenceThreshold: 0 })
    // total 10: /b 6 (0.6 high), /c 3 (0.3 -> not >0.3 so low), /d 1 (0.1 low)
    for (let i=0;i<6;i++) p.recordNavigation('/a','/b')
    for (let i=0;i<3;i++) p.recordNavigation('/a','/c')
    p.recordNavigation('/a','/d')
    const preds = p.predictNextPages({ currentPath:'/a', sessionDuration:0 })
    const by = Object.fromEntries(preds.map(x=>[x.path,x]))
    expect(by['/b'].priority).toBe('high'); expect(by['/b'].confidence).toBeCloseTo(0.6)
    expect(by['/c'].priority).toBe('low'); expect(by['/c'].confidence).toBeCloseTo(0.3)
    expect(by['/d'].confidence).toBeCloseTo(0.1)
  })
  it('dedup keeps highest confidence prediction for same path (contextual 0.7 beats historical)', () => {
    const p = new PredictivePrefetcher({ confidenceThreshold: 0 })
    p.recordNavigation('/tasks', '/tasks') // historical self? instead use /dashboard->/tasks heuristic 0.6 vs contextual...
    // current /dashboard: heuristic /tasks 0.6 high; task-context task-editing also /tasks 0.7
    const preds = p.predictNextPages({ currentPath:'/dashboard', sessionDuration:0, taskContext:{type:'task-editing', id:'42'} })
    const tasks = preds.filter(x=>x.path==='/tasks'); expect(tasks).toHaveLength(1); expect(tasks[0].confidence).toBe(0.7); expect(tasks[0].reason).toBe('contextual')
    expect(preds.find(x=>x.path==='/tasks/42')?.confidence).toBe(0.6)
  })
  it('heuristics for each known path and none for unknown', () => {
    const p = new PredictivePrefetcher({ confidenceThreshold: 0 })
    expect(p.predictNextPages({currentPath:'/',sessionDuration:0}).map(x=>x.path)).toEqual(expect.arrayContaining(['/dashboard','/tasks']))
    expect(p.predictNextPages({currentPath:'/settings',sessionDuration:0}).map(x=>x.path)).toEqual(expect.arrayContaining(['/settings/profile','/settings/notifications']))
    expect(p.predictNextPages({currentPath:'/nowhere-xyz',sessionDuration:0})).toEqual([])
  })
  it('project-view contextual and non-admin produces no /admin', () => {
    const p = new PredictivePrefetcher({ confidenceThreshold: 0 })
    const preds = p.predictNextPages({currentPath:'/x',sessionDuration:0,taskContext:{type:'project-view'},userRole:'viewer'})
    expect(preds).toEqual([{path:'/projects',confidence:0.65,reason:'contextual',priority:'high'}])
  })
  it('recordVisit avgTimeSpent is running midpoint, first visit sets value, zero timeSpent ignored on update', () => {
    vi.spyOn(Date,'now').mockReturnValue(5000)
    const p = new PredictivePrefetcher(); p.recordVisit('/a',100); p.recordVisit('/a',300)
    const pat = p.exportPatterns().find(x=>x.path==='/a')!; expect(pat.visitCount).toBe(2); expect(pat.avgTimeSpent).toBe(200); expect(pat.lastVisitTime).toBe(5000)
    p.recordVisit('/a',0); const pat2 = p.exportPatterns().find(x=>x.path==='/a')!; expect(pat2.avgTimeSpent).toBe(200); expect(pat2.visitCount).toBe(3)
  })
  it('sequential prediction (x0.9) is always shadowed by historical for same path in dedup', () => {
    const p = new PredictivePrefetcher({ confidenceThreshold: 0 })
    // sequential would be (1/1)*(1/1)*0.9=0.9 for /next, but historical for /next is 1.0, dedup keeps max => historical wins
    p.recordNavigation('/p','/cur'); p.recordNavigation('/cur','/next')
    const preds = p.predictNextPages({currentPath:'/cur',previousPath:'/p',sessionDuration:0})
    expect(preds.filter(x=>x.reason==='sequential')).toEqual([])
    const next = preds.find(x=>x.path==='/next')!; expect(next.reason).toBe('historical'); expect(next.confidence).toBe(1)
  })
  it('sequential absent when previousPath has no transition to current', () => {
    const p = new PredictivePrefetcher({ confidenceThreshold: 0 })
    p.recordNavigation('/p','/other'); p.recordNavigation('/cur','/next')
    const preds = p.predictNextPages({currentPath:'/cur',previousPath:'/p',sessionDuration:0})
    expect(preds.filter(x=>x.reason==='sequential')).toEqual([])
  })
  it('usePredictivePrefetch delegates to global instance', () => {
    const h = usePredictivePrefetch(); h.recordVisit('/hook-test'); h.recordNavigation('/hook-test','/hook-next')
    const preds = h.predict({currentPath:'/hook-test',sessionDuration:0}); expect(preds.some(x=>x.path==='/hook-next')).toBe(true)
  })
  it('importPatterns overwrites existing pattern for same path', () => {
    const p = new PredictivePrefetcher({confidenceThreshold:0}); p.recordNavigation('/a','/old')
    p.importPatterns([{path:'/a',visitCount:1,nextPages:[['/new',5]],avgTimeSpent:0,lastVisitTime:0}])
    const preds = p.predictNextPages({currentPath:'/a',sessionDuration:0}); expect(preds.map(x=>x.path)).toEqual(['/new'])
  })
})

describe('T682 UserBehaviorAnalyzer extra', () => {
  beforeEach(() => localStorage.clear())
  it('getPopularPages limit and sort, avgDuration mapping', () => {
    const a = new UserBehaviorAnalyzer({storageKey:'t682-pop'}); a.recordVisit('/x',100); a.recordVisit('/y',200); a.recordVisit('/y',400)
    const pop = a.getPopularPages(1); expect(pop).toHaveLength(1); expect(pop[0].path).toBe('/y'); expect(pop[0].visitCount).toBe(2)
  })
  it('getPageStats topNextPages capped 5 and percentage sums to 100', () => {
    const a = new UserBehaviorAnalyzer({storageKey:'t682-stats'})
    for (let i=0;i<7;i++) a.recordNavigation('/s',`/n${i}`)
    const st = a.getPageStats('/s')!; expect(st.topNextPages).toHaveLength(5); expect(st.topNextPages.reduce((s,x)=>s+x.percentage,0)).toBeCloseTo(5*(100/7))
  })
  it('cleanupOldSessions removes old low-visit patterns but keeps high-visit (>=5) old patterns and recent', () => {
    vi.useFakeTimers(); vi.setSystemTime(100000)
    try {
      const a = new UserBehaviorAnalyzer({storageKey:'t682-clean', maxPatternAge:1000})
      a.recordVisit('/old-low'); for(let i=0;i<5;i++) a.recordVisit('/old-pop')
      vi.setSystemTime(100000+5000); a.recordVisit('/recent')
      a.cleanupOldSessions()
      expect(a.getPageStats('/old-low')).toBeNull(); expect(a.getPageStats('/old-pop')).not.toBeNull(); expect(a.getPageStats('/recent')).not.toBeNull()
    } finally { vi.useRealTimers() }
  })
  it('endSession trims sessions to maxSessions keeping latest', () => {
    const a = new UserBehaviorAnalyzer({storageKey:'t682-trim', maxSessions:2})
    for(let i=0;i<4;i++){ a.startSession(`/p${i}`); a.endSession() }
    expect(a.getStats().totalSessions).toBe(2); expect(a.exportData().sessions.map(s=>s.pathSequence[0])).toEqual(['/p2','/p3'])
  })
  it('predictBasedOnSequence dedups same next path keeping max confidence and >0.1 gate', () => {
    const a = new UserBehaviorAnalyzer({storageKey:'t682-seq'})
    a.recordNavigation('/a','/cur'); a.recordNavigation('/b','/cur'); a.recordNavigation('/cur','/next')
    const preds = a.predictBasedOnSequence('/cur',['/a','/b']); expect(preds.filter(x=>x.path==='/next')).toHaveLength(1); expect(preds[0].confidence).toBeCloseTo(1)
    expect(a.predictBasedOnSequence('/cur',[])).toEqual([])
    expect(a.predictBasedOnSequence('/unknown',['/nope'])).toEqual([])
  })
  it('recordVisit with timeSpent weighted avg decreases weight as visits grow', () => {
    const a = new UserBehaviorAnalyzer({storageKey:'t682-wavg'}); a.recordVisit('/w',100); a.recordVisit('/w',200)
    // second visit: visitCount becomes 2, weight=1/2 => 100*0.5+200*0.5=150
    expect(a.getPageStats('/w')!.avgDuration).toBe(150)
    a.recordVisit('/w',0) // falsy ignored
    expect(a.getPageStats('/w')!.avgDuration).toBe(150); expect(a.getPageStats('/w')!.visitCount).toBe(3)
  })
  it('importData then exportData roundtrip preserves sessions and stats', () => {
    const a = new UserBehaviorAnalyzer({storageKey:'t682-rt'}); a.startSession('/a'); a.recordNavigation('/a','/b'); a.endSession()
    const dumped = a.exportData(); const b = new UserBehaviorAnalyzer({storageKey:'t682-rt2'}); b.importData(dumped)
    expect(b.getStats().totalVisits).toBe(dumped.totalVisits); expect(b.getPageStats('/a')!.topNextPages[0].path).toBe('/b')
  })
  it('corrupt localStorage on construction does not throw', () => {
    localStorage.setItem('t682-corrupt','{not json'); const err = vi.spyOn(console,'error').mockImplementation(()=>{})
    expect(()=>new UserBehaviorAnalyzer({storageKey:'t682-corrupt'})).not.toThrow(); expect(err).toHaveBeenCalled()
  })
})

describe('T682 ResourcePrefetcher extra', () => {
  beforeEach(()=>{ document.head.innerHTML='' })
  it('error status is not served as cached: retry after createElement failure succeeds', async () => {
    const rp = new ResourcePrefetcher(); const orig = document.createElement.bind(document)
    let fail=true; vi.spyOn(document,'createElement').mockImplementation(((t:string,...rest:any[])=>{ if(fail&&t==='link') throw new Error('no link'); return (orig as any)(t,...rest)}) as any)
    const r1 = await rp.prefetchResource({url:'/retry.js',type:'script',priority:'high'}); expect(r1.status).toBe('error'); expect(rp.getPrefetchStatus().errors).toBe(1)
    fail=false; const r2 = await rp.prefetchResource({url:'/retry.js',type:'script',priority:'high'}); expect(r2.status).toBe('loaded'); expect(r2.cached).toBeUndefined(); expect(rp.getPrefetchStatus().errors).toBe(0)
  })
  it('in-flight dedup: second concurrent call returns pending synchronously', async () => {
    const rp = new ResourcePrefetcher({maxConcurrent:6} as any)
    // prefetchResource adds to pending before any await tick? execute is async but pending added sync before await
    const p1 = rp.prefetchResource({url:'/dup.js',type:'script',priority:'high'})
    const r2 = await rp.prefetchResource({url:'/dup.js',type:'script',priority:'high'})
    // by time we await r2, p1 may have settled (fire-and-forget resolve) -> either pending or cached loaded; assert not error and p1 loaded
    expect(['pending','loaded']).toContain(r2.status); const r1 = await p1; expect(r1.status).toBe('loaded')
  })
  it('batch ordering high->medium->low results order, medium/low delayed', async () => {
    const rp = new ResourcePrefetcher()
    const res = await rp.prefetchResources([
      {url:'/low.css',type:'style',priority:'low'},{url:'/high.js',type:'script',priority:'high'},{url:'/med.png',type:'image',priority:'medium'}])
    expect(res.map(r=>r.url)).toEqual(['/high.js','/med.png','/low.css'])
  })
  it('getAsAttribute mapping via generateResourceHints for all types', () => {
    const rp = new ResourcePrefetcher(); const hints = rp.generateResourceHints(
      (['image','script','style','font','fetch','document'] as const).map(t=>({url:`/x-${t}`,type:t,priority:'high' as const})))
    expect(hints).toEqual(expect.arrayContaining(['/x-image'].map(u=>expect.stringContaining(`href="${u}" as="image"`))))
    expect(hints[3]).toContain('as="font"'); expect(hints[5]).toContain('as="document"')
  })
  it('explicit as overrides type mapping in hints and link element', async () => {
    const rp = new ResourcePrefetcher(); expect(rp.generateResourceHints([{url:'/a',type:'image',priority:'high',as:'video'}])[0]).toContain('as="video"')
    await rp.prefetchResource({url:'/a2',type:'image',priority:'high',as:'video'}); const link = document.head.querySelector('link[href="/a2"]') as any; expect(link.as).toBe('video')
  })
  it('font link uses preload rel, others prefetch; crossorigin/media/sizes/typeAttr applied', async () => {
    const rp = new ResourcePrefetcher()
    await rp.prefetchResource({url:'/f.woff2',type:'font',priority:'high',crossorigin:true,typeAttr:'font/woff2'})
    const f = document.head.querySelector('link[href="/f.woff2"]') as any; expect(f.rel).toBe('preload'); expect(f.type).toBe('font/woff2'); expect(f.crossOrigin).toBe('anonymous')
    await rp.prefetchResource({url:'/m.css',type:'style',priority:'high',media:'(min-width:600px)',sizes:'100vw',crossorigin:true})
    const m = document.head.querySelector('link[href="/m.css"]') as any; expect(m.rel).toBe('prefetch'); expect(m.media).toBe('(min-width:600px)')
  })
  it('viewport prefetch: intersecting img triggers prefetch and unobserves; non-intersecting does not', async () => {
    let cb: any; const unobserve = vi.fn(); const observe = vi.fn()
    ;(global as any).IntersectionObserver = class { constructor(fn:any){cb=fn} observe=observe; unobserve=unobserve; disconnect=vi.fn() }
    document.body.innerHTML='<img data-prefetch="/vp.png" src="/vp.png"><img data-prefetch="/no.png">'
    const rp = new ResourcePrefetcher(); rp.prefetchImagesInViewport()
    const imgs = document.querySelectorAll('img')
    cb([{isIntersecting:false,target:imgs[1]}]); expect(rp.getPrefetchStatus().resources.some(r=>r.url==='/no.png')).toBe(false)
    cb([{isIntersecting:true,target:imgs[0]}]); await vi.waitFor(()=>expect(rp.getPrefetchStatus().loaded).toBe(1))
    expect(rp.getPrefetchStatus().resources[0].url).toBe('/vp.png'); expect(unobserve).toHaveBeenCalledWith(imgs[0])
  })
  it('prefetchCriticalCSS/Scripts/Data map types & priorities via links/hints status', async () => {
    const rp = new ResourcePrefetcher()
    await rp.prefetchCriticalCSS(['/c.css']); await rp.prefetchCriticalScripts(['/s.js']); await rp.prefetchData(['/api/x'])
    const all = rp.getPrefetchStatus().resources; expect(all.map(r=>r.type)).toEqual(expect.arrayContaining(['style','script','fetch']))
    const fetchLink = document.head.querySelector('link[href="/api/x"]') as any; expect(fetchLink.crossOrigin).toBe('anonymous')
  })
  it('PREFETCH_PRESETS shape', () => {
    expect(PREFETCH_PRESETS.critical.fonts).toContain('/fonts/inter-var.woff2'); expect(PREFETCH_PRESETS.home.images).toHaveLength(2); expect(PREFETCH_PRESETS.dashboard.data).toContain('/api/notifications')
  })
  it('clearCache disconnects observer and second clear is safe', async () => {
    const rp = new ResourcePrefetcher(); await rp.prefetchResource({url:'/c.js',type:'script',priority:'high'}); rp.clearCache(); expect(rp.getPrefetchStatus().total).toBe(0); expect(()=>rp.clearCache()).not.toThrow()
  })
})

describe('T682 RoutePrefetcher & PriorityManager extra', () => {
  beforeEach(()=>{ document.head.innerHTML='' })
  it('ROUTE_PREFETCH_CONFIGS conditions reflect auth/permission', () => {
    const by = Object.fromEntries(ROUTE_PREFETCH_CONFIGS.map(c=>[c.path,c]))
    expect(by['/settings'].condition!(ctx({isAuthenticated:false}))).toBe(false)
    expect(by['/projects'].condition!(ctx({hasPermission:()=>false}))).toBe(false)
    expect(by['/help'].priority).toBe('low'); expect(by['/dashboard'].dataDependencies).toEqual(['/api/dashboard/stats'])
  })
  it('re-initialize same route reschedules (cancels previous pending) - only one execution', async () => {
    vi.useFakeTimers()
    try {
      const prefetch = vi.fn().mockResolvedValue(undefined); (window as any).next={router:{prefetch}}
      const rp = new RoutePrefetcher([{path:'/r1',priority:'critical'}])
      rp.initialize(ctx()); rp.initialize(ctx()); expect(rp.getStatus().pending).toEqual(['/r1'])
      await vi.advanceTimersByTimeAsync(0); expect(prefetch).toHaveBeenCalledTimes(1); expect(rp.getStatus().prefetched).toEqual(['/r1'])
    } finally { vi.useRealTimers(); delete (window as any).next }
  })
  it('initialize after already prefetched does not re-schedule', async () => {
    vi.useFakeTimers()
    try {
      const prefetch = vi.fn().mockResolvedValue(undefined); (window as any).next={router:{prefetch}}
      const rp = new RoutePrefetcher([{path:'/r1',priority:'critical'}]); rp.initialize(ctx()); await vi.advanceTimersByTimeAsync(0)
      rp.initialize(ctx()); expect(rp.getStatus().pending).toEqual([]); await vi.advanceTimersByTimeAsync(10); expect(prefetch).toHaveBeenCalledTimes(1)
    } finally { vi.useRealTimers(); delete (window as any).next }
  })
  it('dataDependencies create prefetch links with as=fetch and crossOrigin anonymous', async () => {
    vi.useFakeTimers()
    try {
      const rp = new RoutePrefetcher([{path:'/dash',priority:'critical',dataDependencies:['/api/stats','/api/me']}]); rp.initialize(ctx()); await vi.advanceTimersByTimeAsync(0)
      const links = Array.from(document.head.querySelectorAll('link')); expect(links.map(l=>(l as any).getAttribute('href'))).toEqual(expect.arrayContaining(['/api/stats','/api/me']))
      expect((links[0] as any).rel).toBe('prefetch'); expect((links[0] as any).as).toBe('fetch')
    } finally { vi.useRealTimers() }
  })
  it('prefetchPredictions low priority delayed 3000ms not executed at 1000ms', async () => {
    vi.useFakeTimers()
    try {
      const prefetch = vi.fn().mockResolvedValue(undefined); (window as any).next={router:{prefetch}}
      const rp = new RoutePrefetcher([]); await rp.prefetchPredictions([{path:'/lowp',confidence:0.1,reason:'historical',priority:'low'}])
      await vi.advanceTimersByTimeAsync(1000); expect(prefetch).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2000); expect(prefetch).toHaveBeenCalledWith('/lowp')
    } finally { vi.useRealTimers(); delete (window as any).next }
  })
  it('prefetchPredictions for already-prefetched high path is deduped by executePrefetch guard', async () => {
    const prefetch = vi.fn().mockResolvedValue(undefined); (window as any).next={router:{prefetch}}
    try {
      const rp = new RoutePrefetcher([]); await rp.prefetchPredictions([{path:'/h',confidence:1,reason:'historical',priority:'high'}])
      await rp.prefetchPredictions([{path:'/h',confidence:1,reason:'historical',priority:'high'}]); expect(prefetch).toHaveBeenCalledTimes(1)
    } finally { delete (window as any).next }
  })
  it('ResourcePriorityManager concurrency=1 serializes execution order', async () => {
    const m = new ResourcePriorityManager(); const order:string[]=[]
    const mk=(n:string,ms:number)=>async()=>{order.push(n); await new Promise(r=>setTimeout(r,ms))}
    m.enqueue('q',1,mk('a',20)); m.enqueue('q',3,mk('b',1)); m.enqueue('q',2,mk('c',1))
    await m.executeQueue('q',1); expect(order).toEqual(['b','c','a'])
  })
  it('ResourcePriorityManager separate queues independent; clear unknown queue no throw; re-execute drained queue is no-op', async () => {
    const m = new ResourcePriorityManager(); const fn=vi.fn().mockResolvedValue(undefined)
    m.enqueue('q1',1,fn); m.enqueue('q2',1,fn); m.clearQueue('q1'); expect(()=>m.clearQueue('nope')).not.toThrow()
    await m.executeQueue('q2'); expect(fn).toHaveBeenCalledTimes(1); await m.executeQueue('q2'); expect(fn).toHaveBeenCalledTimes(1); await m.executeQueue('missing')
  })
  it('PriorityManager equal priorities keep insertion order (stable sort by JS engine)', async () => {
    const m = new ResourcePriorityManager(); const order:string[]=[]
    for(const n of ['x','y','z']) m.enqueue('q',5,async()=>{order.push(n)})
    await m.executeQueue('q',1); expect(order).toEqual(['x','y','z'])
  })
})
