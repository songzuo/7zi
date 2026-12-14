import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  MemoryMonitor, MapCacheCleaner, MemoryAwareLRUCache, ResourceTracker,
  createMemoryMonitor, createMapCacheCleaner, createResourceTracker,
} from '../memory-optimizer'
import { LRUCache } from '@/lib/cache/lru-cache'

function mockMem(usedPct: number) {
  vi.spyOn(process, 'memoryUsage').mockReturnValue({
    rss: 1000, heapTotal: 1000, heapUsed: usedPct * 10, external: 50, arrayBuffers: 5,
  } as NodeJS.MemoryUsage)
}
beforeEach(()=>vi.restoreAllMocks())
afterEach(()=>{ vi.useRealTimers(); vi.restoreAllMocks() })

describe('MemoryMonitor getStats',()=>{
  it('maps all fields + percentUsed',()=>{
    mockMem(50); const s=new MemoryMonitor().getStats()
    expect(s).toEqual({heapUsed:500,heapTotal:1000,external:50,arrayBuffers:5,rss:1000,percentUsed:50})
  })
  it('percentUsed fractional',()=>{ mockMem(33.3); expect(new MemoryMonitor().getStats().percentUsed).toBeCloseTo(33.3) })
  it('zero usage',()=>{ mockMem(0); expect(new MemoryMonitor().getStats().percentUsed).toBe(0) })
})
describe('MemoryMonitor check thresholds (defaults 80/90)',()=>{
  it('below warning -> null, no callbacks',()=>{
    mockMem(50); const w=vi.fn(),c=vi.fn(); const m=new MemoryMonitor({onWarning:w,onCritical:c})
    expect(m.check()).toBeNull(); expect(w).not.toHaveBeenCalled(); expect(c).not.toHaveBeenCalled()
  })
  it('at warning 80 -> warning, >= inclusive',()=>{
    mockMem(80); const w=vi.fn(); const m=new MemoryMonitor({onWarning:w})
    const a=m.check(); expect(a?.level).toBe('warning'); expect(a?.message).toContain('80.0%'); expect(w).toHaveBeenCalledWith(a)
  })
  it('between 80-89 -> warning',()=>{
    mockMem(85); const m=new MemoryMonitor(); expect(m.check()?.level).toBe('warning')
  })
  it('at critical 90 -> critical',()=>{
    mockMem(90); const c=vi.fn(),w=vi.fn(); const m=new MemoryMonitor({onWarning:w,onCritical:c})
    const a=m.check(); expect(a?.level).toBe('critical'); expect(c).toHaveBeenCalledTimes(1); expect(w).not.toHaveBeenCalled()
  })
  it('over critical 99 -> critical message',()=>{
    mockMem(99); const a=new MemoryMonitor().check(); expect(a?.message).toContain('critical'); expect(a?.message).toContain('99.0%')
  })
  it('custom thresholds respected',()=>{
    mockMem(60); const m=new MemoryMonitor({warningThreshold:50,criticalThreshold:70}); expect(m.check()?.level).toBe('warning')
  })
  it('custom critical reached',()=>{
    mockMem(70); const m=new MemoryMonitor({warningThreshold:50,criticalThreshold:70}); expect(m.check()?.level).toBe('critical')
  })
  it('no callbacks configured -> still returns alert',()=>{
    mockMem(95); expect(new MemoryMonitor().check()?.level).toBe('critical')
  })
  it('alert carries stats + timestamp',()=>{
    mockMem(95); const before=Date.now(); const a=new MemoryMonitor().check()!
    expect(a.stats.percentUsed).toBe(95); expect(a.timestamp).toBeGreaterThanOrEqual(before); expect(a.timestamp).toBeLessThanOrEqual(Date.now())
  })
  it('records lastStats + history on check',()=>{
    mockMem(10); const m=new MemoryMonitor(); expect(m.getLastStats()).toBeNull(); expect(m.getHistory()).toEqual([])
    m.check(); expect(m.getLastStats()?.percentUsed).toBe(10); expect(m.getHistory()).toHaveLength(1)
  })
  it('history capped at 100, copy isolated',()=>{
    mockMem(10); const m=new MemoryMonitor(); for(let i=0;i<105;i++) m.check()
    expect(m.getHistory()).toHaveLength(100)
    const h=m.getHistory(); h.pop(); expect(m.getHistory()).toHaveLength(100)
  })
})
describe('MemoryMonitor start/stop (fake timers)',()=>{
  it('start does initial check + interval checks',()=>{
    vi.useFakeTimers(); mockMem(20); const m=new MemoryMonitor({checkIntervalMs:1000})
    m.start(); expect(m.getHistory()).toHaveLength(1)
    vi.advanceTimersByTime(1000); expect(m.getHistory()).toHaveLength(2)
    vi.advanceTimersByTime(2000); expect(m.getHistory()).toHaveLength(4)
    m.stop()
  })
  it('double start is no-op (single interval)',()=>{
    vi.useFakeTimers(); mockMem(20); const m=new MemoryMonitor({checkIntervalMs:1000})
    m.start(); m.start(); vi.advanceTimersByTime(1000); expect(m.getHistory()).toHaveLength(2); m.stop()
  })
  it('stop halts checks; safe when not started / double stop',()=>{
    vi.useFakeTimers(); mockMem(20); const m=new MemoryMonitor({checkIntervalMs:1000})
    m.stop(); m.start(); m.stop(); m.stop(); const n=m.getHistory().length; vi.advanceTimersByTime(3000); expect(m.getHistory()).toHaveLength(n)
  })
  it('config defaults: 80/90 thresholds observable via behavior at 79/89',()=>{
    mockMem(79); expect(new MemoryMonitor().check()).toBeNull()
    mockMem(89); expect(new MemoryMonitor().check()?.level).toBe('warning')
  })
})
describe('MemoryMonitor forceGC',()=>{
  it('false when global.gc absent',()=>{ expect(new MemoryMonitor().forceGC()).toBe(false) })
  it('true and invokes when present',()=>{
    const gc=vi.fn(); (globalThis as any).gc=gc
    try{ expect(new MemoryMonitor().forceGC()).toBe(true); expect(gc).toHaveBeenCalledTimes(1) }
    finally{ delete (globalThis as any).gc }
  })
})

describe('MapCacheCleaner',()=>{
  const fill=(n:number)=>{ const m=new Map<unknown,unknown>(); for(let i=0;i<n;i++) m.set(i,'v'+i); return m }
  it('cleanup over threshold: keeps most-recent threshold/2, deletes oldest',()=>{
    const c=new MapCacheCleaner(10); const m=fill(15); c.register('a',m)
    const r=c.cleanup(); expect(r).toEqual({cleaned:['a'],freedEntries:10})
    expect(m.size).toBe(5); expect([...m.keys()]).toEqual([10,11,12,13,14])
  })
  it('at exactly threshold -> no cleanup (strict >)',()=>{
    const c=new MapCacheCleaner(10); const m=fill(10); c.register('a',m)
    expect(c.cleanup()).toEqual({cleaned:[],freedEntries:0}); expect(m.size).toBe(10)
  })
  it('odd threshold: floor(threshold/2) kept',()=>{
    const c=new MapCacheCleaner(5); const m=fill(8); c.register('a',m)
    const r=c.cleanup(); expect(r.freedEntries).toBe(6); expect(m.size).toBe(2); expect([...m.keys()]).toEqual([6,7])
  })
  it('empty map + no caches -> zero result',()=>{
    const c=new MapCacheCleaner(10); expect(c.cleanup()).toEqual({cleaned:[],freedEntries:0})
    c.register('e',new Map()); expect(c.cleanup()).toEqual({cleaned:[],freedEntries:0})
  })
  it('multiple caches: only over-threshold cleaned, counts sum',()=>{
    const c=new MapCacheCleaner(10); const a=fill(15),b=fill(3),d=fill(20)
    c.register('a',a);c.register('b',b);c.register('c',d)
    const r=c.cleanup(); expect(r.cleaned).toEqual(['a','c']); expect(r.freedEntries).toBe(25); expect(b.size).toBe(3)
  })
  it('getSizes / getTotalEntries / clearAll / unregister',()=>{
    const c=new MapCacheCleaner(); const a=fill(3),b=fill(4)
    c.register('a',a);c.register('b',b)
    expect(c.getSizes()).toEqual(new Map([['a',3],['b',4]])); expect(c.getTotalEntries()).toBe(7)
    c.unregister('a'); expect(c.getSizes().has('a')).toBe(false); expect(c.getTotalEntries()).toBe(4)
    c.clearAll(); expect(b.size).toBe(0); expect(c.getTotalEntries()).toBe(0)
  })
  it('re-register same name replaces reference',()=>{
    const c=new MapCacheCleaner(); const a=fill(2),b=fill(5); c.register('x',a); c.register('x',b)
    expect(c.getSizes().get('x')).toBe(5)
  })
  it('default threshold 1000: 1000 entries untouched 1001 cleaned to 500',()=>{
    const c=new MapCacheCleaner(); const m=fill(1000); c.register('a',m); expect(c.cleanup().freedEntries).toBe(0)
    m.set(1000,'v'); const r=c.cleanup(); expect(r.freedEntries).toBe(501); expect(m.size).toBe(500)
  })
})

describe('MemoryAwareLRUCache',()=>{
  it('setWithSize/getValue + memory accounting + percent',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(10,1000); c.setWithSize('k','v',250)
    expect(c.getValue('k')).toBe('v'); expect(c.getMemoryUsage()).toBe(250); expect(c.getMemoryUsagePercent()).toBe(25)
  })
  it('miss returns null',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(10,1000); expect(c.getValue('nope')).toBeNull()
  })
  it('multiple inserts accumulate size',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(10,1000); c.setWithSize('a','1',100); c.setWithSize('b','2',200)
    expect(c.getMemoryUsage()).toBe(300)
  })
  it('QUIRK LOCK: evictOneEntry no-op placeholder; oversized into EMPTY cache stored, accounting > limit',()=>{
    // NOTE: non-empty + over-limit setWithSize would infinite-loop (while calls no-op evictOneEntry,
    // with const currentSize snapshot never refreshed) — intentionally NOT exercised (would hang suite).
    // Empty-cache guard (currentSize===0) is the only safe path past the memory check.
    const c=new MemoryAwareLRUCache<string, unknown>(10,100); c.setWithSize('big','2',150)
    expect(c.getValue('big')).toBe('2'); expect(c.getMemoryUsage()).toBe(150)
    expect(c.getMemoryUsagePercent()).toBe(150)
  })
  it('QUIRK LOCK: overwrite same key double-counts memory (no subtraction of old size)',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(10,10000); c.setWithSize('k','v1',100); c.setWithSize('k','v2',100)
    expect(c.getValue('k')).toBe('v2'); expect(c.getMemoryUsage()).toBe(200)
    expect(c.size).toBe(1)
  })
  it('deleteEntry subtracts size + fires onEviction; missing key no-op no callback',()=>{
    const ev=vi.fn(); const c=new MemoryAwareLRUCache<string, unknown>(10,1000,ev)
    c.setWithSize('k','v',100); c.deleteEntry('k')
    expect(c.getMemoryUsage()).toBe(0); expect(c.getValue('k')).toBeNull()
    expect(ev).toHaveBeenCalledWith('k',{value:'v',size:100})
    ev.mockClear(); c.deleteEntry('missing'); expect(ev).not.toHaveBeenCalled(); expect(c.getMemoryUsage()).toBe(0)
  })
  it('deleteEntry on overwritten key subtracts only latest size (leaves double-count residue)',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(10,10000); c.setWithSize('k','v1',100); c.setWithSize('k','v2',100); c.deleteEntry('k')
    // QUIRK: 200-100=100 residue even though cache empty
    expect(c.getMemoryUsage()).toBe(100); expect(c.size).toBe(0)
  })
  it('clear resets memory to 0 and empties',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(10,1000); c.setWithSize('a','1',100); c.setWithSize('b','2',100); c.clear()
    expect(c.getMemoryUsage()).toBe(0); expect(c.size).toBe(0); expect(c.getValue('a')).toBeNull()
  })
  it('LRU eviction by maxEntries (base class): oldest evicted, get refreshes recency',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(2,100000)
    c.setWithSize('a','1',10); c.setWithSize('b','2',10)
    expect(c.getValue('a')).toBe('1') // refresh a -> b LRU
    c.setWithSize('c','3',10)
    expect(c.getValue('b')).toBeNull(); expect(c.getValue('a')).toBe('1'); expect(c.getValue('c')).toBe('3')
  })
  it('zero maxEntries: memory counter still increments regardless of base storage (QUIRK)',()=>{
    // Base divergence: workspace LRUCache guards maxSize<=0 (stores nothing);
    // deploy-tree LRUCache lacks that guard (stores anyway). Probe base to lock per-tree.
    const probe = new LRUCache<string>(0); probe.set('p','v'); const baseStores = probe.get('p') !== null
    const c=new MemoryAwareLRUCache<string, unknown>(0,1000); c.setWithSize('k','v',100)
    expect(c.getMemoryUsage()).toBe(100) // counter increments unconditionally (QUIRK, both trees)
    expect(c.getValue('k')).toBe(baseStores ? 'v' : null)
  })
  it('getMemoryUsagePercent with default 100MB',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(); c.setWithSize('k','v',1024)
    expect(c.getMemoryUsagePercent()).toBeCloseTo(1024/(100*1024*1024)*100)
  })
  it('ttl param passes through to base (expired -> null)',()=>{
    vi.useFakeTimers(); vi.setSystemTime(1000)
    const c=new MemoryAwareLRUCache<string, unknown>(10,1000); c.setWithSize('k','v',10,100)
    expect(c.getValue('k')).toBe('v'); vi.setSystemTime(1200); expect(c.getValue('k')).toBeNull()
  })
})

describe('ResourceTracker',()=>{
  it('track/get/count + metadata/size/createdAt',()=>{
    vi.useFakeTimers(); vi.setSystemTime(5000)
    const t=new ResourceTracker(); t.track('r1',123,{tag:'x'})
    expect(t.count).toBe(1); expect(t.get('r1')).toEqual({createdAt:5000,size:123,metadata:{tag:'x'}})
  })
  it('track without size/metadata; overwrite same id replaces, count unchanged',()=>{
    const t=new ResourceTracker(); t.track('r'); expect(t.get('r')?.size).toBeUndefined()
    t.track('r',9); expect(t.count).toBe(1); expect(t.get('r')?.size).toBe(9)
  })
  it('untrack removes; untrack missing is no-op',()=>{
    const t=new ResourceTracker(); t.track('a'); t.track('b'); t.untrack('a'); t.untrack('zzz')
    expect(t.count).toBe(1); expect(t.get('a')).toBeUndefined()
  })
  it('getAll returns copy (mutation isolated)',()=>{
    const t=new ResourceTracker(); t.track('a',1); const all=t.getAll(); all.delete('a'); all.set('x',{} as any)
    expect(t.count).toBe(1); expect(t.get('a')).toBeDefined()
  })
  it('cleanupExpired: strict > maxAge, returns ids, keeps fresh',()=>{
    vi.useFakeTimers(); vi.setSystemTime(1000)
    const t=new ResourceTracker(1000); t.track('old'); vi.setSystemTime(2000); t.track('edge')
    // at exactly 1000 age -> not expired (strict >)
    expect(t.cleanupExpired()).toEqual([]); expect(t.count).toBe(2)
    vi.setSystemTime(2001); expect(t.cleanupExpired()).toEqual(['old']); expect(t.count).toBe(1)
  })
  it('cleanupExpired on empty -> []',()=>{ expect(new ResourceTracker().cleanupExpired()).toEqual([]) })
  it('startCleanup/stopCleanup with fake timers + double-start guard',()=>{
    vi.useFakeTimers(); vi.setSystemTime(0)
    const t=new ResourceTracker(1000); t.track('a'); t.startCleanup(500); t.startCleanup(500)
    vi.setSystemTime(2000); vi.advanceTimersByTime(500); expect(t.count).toBe(0)
    t.track('b'); t.stopCleanup(); t.stopCleanup(); vi.setSystemTime(9999); vi.advanceTimersByTime(2000); expect(t.count).toBe(1)
  })
  it('default maxAge 30min',()=>{
    vi.useFakeTimers(); vi.setSystemTime(0); const t=new ResourceTracker(); t.track('a')
    vi.setSystemTime(30*60*1000); expect(t.cleanupExpired()).toEqual([])
    vi.setSystemTime(30*60*1000+1); expect(t.cleanupExpired()).toEqual(['a'])
  })
})

describe('Factories + types',()=>{
  it('createMemoryMonitor returns MemoryMonitor (empty config + custom)',()=>{
    expect(createMemoryMonitor()).toBeInstanceOf(MemoryMonitor)
    expect(createMemoryMonitor({warningThreshold:10})).toBeInstanceOf(MemoryMonitor)
  })
  it('createMapCacheCleaner returns MapCacheCleaner + threshold passthrough',()=>{
    const c=createMapCacheCleaner(2); expect(c).toBeInstanceOf(MapCacheCleaner)
    const m=new Map(); for(let i=0;i<5;i++) m.set(i,i); c.register('a',m); expect(c.cleanup().freedEntries).toBe(4)
    expect(createMapCacheCleaner()).toBeInstanceOf(MapCacheCleaner)
  })
  it('createResourceTracker returns ResourceTracker',()=>{
    expect(createResourceTracker()).toBeInstanceOf(ResourceTracker); expect(createResourceTracker(1000)).toBeInstanceOf(ResourceTracker)
  })
  it('MemoryAwareLRUCache is instanceof base-shaped API (size/getCacheSize inherited)',()=>{
    const c=new MemoryAwareLRUCache<string, unknown>(5,1000); c.setWithSize('k','v',10)
    expect(c.size).toBe(1); expect(c.getCacheSize()).toBe(1); expect(c.has('k')).toBe(true)
  })
})
