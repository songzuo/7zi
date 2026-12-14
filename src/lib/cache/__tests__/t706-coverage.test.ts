/**
 * T706 缓存覆盖补强（R117）
 *
 * 真实引用生产实现；仅 mock 外部边界（logger）。TTL 全部用 vi fake timers
 * 驱动 Date.now/setInterval，不用 sleep。
 *
 * 基线（422 条，4 条红）中两类陈旧断言的正确契约在此锁定回归：
 *  1. CacheManager.delete 已真实维护 stats.size（基线测试注释
 *     "delete does not auto-update stats" 与实现不符，属断言过时）。
 *  2. LRUCache：过期项 get 时返回 null 但不立刻删除（占位）；set 淘汰时
 *     优先清扫过期项，腾出名额则不再多删有效 LRU 项；原基线断言
 *     "set 后 key2 被淘汰" 与该现行契约矛盾（实现有意，见 t555 回归）。
 *  3. 基线 cache.test.ts "complex nested" 误写 cache.get(complex) 应为
 *     cache.get('complex')，属测试自身写错。
 *  4. 基线 "multi-level" 容量误算：maxSize=10，循环 i=2..12 共 11 次 set，
 *     hot:1 已被淘汰后 hot:2 也会被淘汰（共淘汰 2 个），断言错误。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { LRUCache, createCache } from '../lru-cache'
import { CacheManager, getCacheManager, CachePresets } from '../CacheManager'
import { CacheAside } from '../cache-aside/cache-aside'
import { MemoryCacheStore } from '../cache-aside/memory-store'
import { jitteredTtl } from '../cache-aside/types'
import type { IEvictionStrategy } from '../strategies'
import {
  FIFOStrategy,
  LFUStrategy,
  LRUStrategy,
  TTLStrategy,
  createStrategy,
} from '../strategies'
import type { CacheEntry, StrategyConfig } from '../types'

vi.mock('../../logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

const CONFIG: StrategyConfig = { type: 'lru', maxSize: 100, defaultTTL: 60_000, enableStats: true }

function entry(key: string, over: Partial<CacheEntry> = {}): CacheEntry {
  return {
    key, value: key, createdAt: 0, expiresAt: 999_999,
    lastAccessedAt: 0, accessCount: 1, status: 'active', level: 'L1', size: 1,
    ...over,
  }
}

// ---------------- LRUCache: TTL 占位与优先清扫（基线回归） ----------------
describe('T706 LRUCache TTL/淘汰契约', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('过期项 get 返回 null 但仍占名额（size 未变）后 set 才清扫', () => {
    const c = new LRUCache<string>(3)
    c.set('k1', 'v1', 50)
    c.set('k2', 'v2', 100_000)
    c.set('k3', 'v3', 100_000)
    vi.advanceTimersByTime(100)
    expect(c.get('k1')).toBeNull()
    expect(c.size).toBe(3) // 过期项占位，未立刻删除
    expect(c.has('k1')).toBe(false)
  })

  it('满容量 set 时优先清扫过期项，不多删有效 LRU 项（基线过期断言纠正）', () => {
    const c = new LRUCache<string>(3)
    c.set('k1', 'v1', 50)
    c.set('k2', 'v2', 100_000)
    c.set('k3', 'v3', 100_000)
    vi.advanceTimersByTime(100)
    expect(c.get('k1')).toBeNull()
    c.set('k4', 'v4') // 清扫 k1 腾名额，不应再淘汰 k2
    expect(c.size).toBe(3)
    expect(c.get('k2')).toBe('v2')
    expect(c.get('k3')).toBe('v3')
    expect(c.get('k4')).toBe('v4')
  })

  it('无过期项时满容量 set 淘汰最久未使用项', () => {
    const c = new LRUCache<string>(3)
    c.set('a', '1'); c.set('b', '2'); c.set('c', '3')
    c.set('d', '4')
    expect(c.get('a')).toBeNull()
    expect(c.size).toBe(3)
  })

  it('get 命中刷新 LRU 顺序使其免于淘汰', () => {
    const c = new LRUCache<string>(3)
    c.set('a', '1'); c.set('b', '2'); c.set('c', '3')
    expect(c.get('a')).toBe('1')
    c.set('d', '4') // 应淘汰 b 而非刚被访问的 a
    expect(c.get('a')).toBe('1')
    expect(c.get('b')).toBeNull()
  })

  it('has() 命中同样刷新 LRU 顺序', () => {
    const c = new LRUCache<string>(3)
    c.set('a', '1'); c.set('b', '2'); c.set('c', '3')
    expect(c.has('a')).toBe(true)
    c.set('d', '4')
    expect(c.get('a')).toBe('1')
    expect(c.get('b')).toBeNull()
  })

  it('更新已存在 key 不触发淘汰且 size 不变、值被覆盖', () => {
    const c = new LRUCache<string>(2)
    c.set('a', '1'); c.set('b', '2')
    c.set('a', '1-new')
    expect(c.size).toBe(2)
    expect(c.get('a')).toBe('1-new')
    expect(c.get('b')).toBe('2')
  })

  it('容量 0 与负容量均为禁用缓存：set 不落地', () => {
    for (const cap of [0, -5]) {
      const c = new LRUCache<string>(cap)
      c.set('a', '1')
      expect(c.size).toBe(0)
      expect(c.get('a')).toBeNull()
    }
  })

  it('小数容量向下取整', () => {
    const c = new LRUCache<string>(2.9)
    c.set('a', '1'); c.set('b', '2'); c.set('c', '3')
    expect(c.size).toBe(2)
    expect(c.get('a')).toBeNull()
  })

  it('负 TTL 写入即过期，TTL=0 超时后过期', () => {
    const c = new LRUCache<string>(5)
    c.set('neg', 'v', -100)
    expect(c.get('neg')).toBeNull()
    c.set('zero', 'v', 0)
    vi.advanceTimersByTime(1)
    expect(c.get('zero')).toBeNull()
  })

  it('复杂嵌套对象以 key 字符串存取（纠正基线 get(complex) 误写）', () => {
    const c = new LRUCache<unknown>(5)
    const complex = { nested: { array: [1, 2, 3], obj: { deep: 'value' } } }
    c.set('complex', complex)
    expect(c.get('complex')).toEqual(complex)
  })

  it('多级淘汰计数：容量10 写入11个热键淘汰前2个（纠正基线误算）', () => {
    const c = new LRUCache<string>(10)
    c.set('hot:1', 'v1')
    for (let i = 2; i <= 12; i++) c.set(`hot:${i}`, `v${i}`)
    expect(c.get('hot:1')).toBeNull()
    expect(c.get('hot:2')).toBeNull()
    expect(c.get('hot:3')).toBe('v3')
    expect(c.size).toBe(10)
  })

  it('createCache 共享全局实例：clear 后 size 归零且互不可见残留', () => {
    const a = createCache<string>(60_000)
    a.set('t706-probe', 'v')
    expect(a.get('t706-probe')).toBe('v')
    a.clear()
    expect(a.size).toBe(0)
    expect(a.get('t706-probe')).toBeNull()
  })
})

// ---------------- CacheManager ----------------
describe('T706 CacheManager 契约', () => {
  let cache: CacheManager
  beforeEach(() => { vi.useFakeTimers(); cache = new CacheManager() })
  afterEach(() => { cache.stopCleanup(); vi.useRealTimers() })

  it('delete 后 stats.size 真实回落（纠正基线"不自动更新"过时断言）', () => {
    cache.set('k', 'v')
    expect(cache.getStats().size).toBe(1)
    expect(cache.delete('k')).toBe(true)
    expect(cache.getStats().size).toBe(0)
  })

  it('命中/未命中/过期统计与 hitRate 一致', () => {
    cache.set('a', '1', 100)
    expect(cache.get('a')).toBe('1') // hit
    expect(cache.get('missing')).toBeNull() // miss
    vi.advanceTimersByTime(150)
    expect(cache.get('a')).toBeNull() // expired -> miss
    const s = cache.getStats()
    expect(s.hits).toBe(1)
    expect(s.misses).toBe(2)
    expect(cache.getHitRate()).toBeCloseTo(1 / 3)
    expect(s.size).toBe(0) // 过期项被删除并刷新 size
  })

  it('未命中时 hitRate 为 0 而非 NaN', () => {
    expect(cache.getHitRate()).toBe(0)
  })

  it('undefined 值按未命中处理并清除条目（null 哨兵契约）', () => {
    cache.set('u', undefined)
    expect(cache.get('u')).toBeNull()
    expect(cache.getStats().size).toBe(0)
    expect(cache.getStats().misses).toBe(1)
  })

  it('clear 清空条目与 size 但保留 hits/misses 累计', () => {
    cache.set('a', '1'); cache.get('a'); cache.get('x')
    cache.clear()
    const s = cache.getStats()
    expect(s.size).toBe(0)
    expect(s.hits).toBe(1)
    expect(s.misses).toBe(1)
    expect(cache.get('a')).toBeNull()
  })

  it('getOrSet 命中不回源、未命中回源一次并回填', async () => {
    const fn = vi.fn(async () => 'fresh')
    expect(await cache.getOrSet('k', fn)).toBe('fresh')
    expect(await cache.getOrSet('k', fn)).toBe('fresh')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('getOrSet 中 fn 返回 null 时每次都回源（null 不算命中）', async () => {
    const fn = vi.fn(async () => null as string | null)
    await cache.getOrSet('k', fn)
    await cache.getOrSet('k', fn)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('自动 cleanup 定时器清掉过期条目并记 size，stopCleanup 后不再启动', () => {
    // cleanupIntervalMs 为 5min；用 fake timers 推进
    cache.set('short', 'v', 100)
    cache.set('long', 'v', 10_000_000)
    vi.advanceTimersByTime(5 * 60 * 1000)
    expect(cache.getStats().size).toBe(1)
    expect(cache.get('long')).toBe('v')
    cache.stopCleanup()
    cache.stopCleanup() // 幂等，不抛
  })

  it('覆写同 key 更新 TTL 与值', () => {
    cache.set('k', 'v1', 100)
    cache.set('k', 'v2', 10_000)
    vi.advanceTimersByTime(500)
    expect(cache.get('k')).toBe('v2')
    expect(cache.getStats().size).toBe(1)
  })

  it('负 TTL 写入即过期，读取时被删', () => {
    cache.set('k', 'v', -1)
    expect(cache.get('k')).toBeNull()
    expect(cache.getStats().size).toBe(0)
  })

  it('generateKey 拼接 prefix 与参数，含布尔/数字', () => {
    expect(CacheManager.generateKey('user', 123, true)).toBe('user:123:true')
    expect(CacheManager.generateKey('p')).toBe('p:')
  })

  it('CachePresets 单调递增', () => {
    expect(CachePresets.REALTIME).toBeLessThan(CachePresets.SHORT)
    expect(CachePresets.SHORT).toBeLessThan(CachePresets.MEDIUM)
    expect(CachePresets.MEDIUM).toBeLessThan(CachePresets.LONG)
    expect(CachePresets.LONG).toBeLessThan(CachePresets.VERY_LONG)
  })

  it('getCacheManager 单例返回同一实例', () => {
    const a = getCacheManager()
    const b = getCacheManager()
    expect(a).toBe(b)
    a.stopCleanup()
  })
})

// ---------------- CacheAside + MemoryCacheStore ----------------
describe('T706 CacheAside/MemoryStore', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function make() {
    const fallback = new MemoryCacheStore()
    // 主存用另一个 MemoryCacheStore 但恒 unavailable 的 fake 实现真实 CacheStore 接口
    const store = {
      name: 'down',
      isAvailable: async () => false,
      get: async () => { throw new Error('down') },
      set: async () => { throw new Error('down') },
      delete: async () => false,
    }
    const cache = new CacheAside({ store, fallback, namespace: 't706' })
    return { cache, fallback }
  }

  it('主存不可用时 getOrLoad 经 fallback 回填并命中', async () => {
    const { cache } = make()
    const loader = vi.fn(async () => ({ id: 7 }))
    expect(await cache.getOrLoad('a', loader)).toEqual({ id: 7 })
    expect(await cache.getOrLoad('a', loader)).toEqual({ id: 7 })
    expect(loader).toHaveBeenCalledTimes(1)
    expect(cache.getMetrics().hits).toBeGreaterThanOrEqual(1)
  })

  it('null 结果被负缓存：第二次不回源且 negativeHits 计数', async () => {
    const { cache } = make()
    const loader = vi.fn(async () => null as { x: number } | null)
    expect(await cache.getOrLoad('ghost', loader)).toBeNull()
    expect(await cache.getOrLoad('ghost', loader)).toBeNull()
    expect(loader).toHaveBeenCalledTimes(1)
    expect(cache.getMetrics().negativeHits).toBeGreaterThanOrEqual(1)
  })

  it('cacheNull:false 时不写负缓存，每次回源', async () => {
    const { cache } = make()
    const loader = vi.fn(async () => null as string | null)
    await cache.getOrLoad('ghost', loader, { cacheNull: false })
    await cache.getOrLoad('ghost', loader, { cacheNull: false })
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('loader 抛错原样透出且不缓存，下次仍可成功', async () => {
    const { cache } = make()
    const bad = vi.fn(async () => { throw new Error('db down') })
    await expect(cache.getOrLoad('k', bad)).rejects.toThrow('db down')
    expect(cache.getMetrics().loadErrors).toBe(1)
    const good = vi.fn(async () => 'ok')
    expect(await cache.getOrLoad('k', good)).toBe('ok')
  })

  it('invalidate 后重新回源', async () => {
    const { cache } = make()
    const loader = vi.fn(async () => 'v1')
    await cache.getOrLoad('k', loader)
    await cache.invalidate('k')
    loader.mockResolvedValueOnce('v2')
    expect(await cache.getOrLoad('k', loader)).toBe('v2')
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('MemoryCacheStore 懒过期与超限淘汰最旧条目', async () => {
    const s = new MemoryCacheStore({ maxEntries: 2 })
    await s.set('a', '1', 0.01) // ttlSeconds 最小钳为 1 秒（生产实现 Math.max(1, ttl)）
    vi.advanceTimersByTime(1100)
    expect(await s.get('a')).toBeNull()
    await s.set('a', '1', 60)
    await s.set('b', '2', 60)
    await s.set('c', '3', 60) // 超限淘汰最旧 a
    expect(await s.get('a')).toBeNull()
    expect(await s.get('c')).toBe('3')
  })

  it('jitteredTtl 边界：非正 TTL 返回 1，抖动落在范围内', () => {
    expect(jitteredTtl(0, 0.2, () => 0.5)).toBe(1)
    expect(jitteredTtl(-3, 0.2, () => 0.5)).toBe(1)
    const atMin = jitteredTtl(100, 0.2, () => 0)
    const atMax = jitteredTtl(100, 0.2, () => 1)
    expect(atMin).toBe(90)
    expect(atMax).toBe(110)
    expect(jitteredTtl(60, 0, () => 0.9)).toBe(60)
  })
})

// ---------------- 淘汰策略 ----------------
describe('T706 eviction strategies', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => { vi.useRealTimers() })

  it('LRU 按 lastAccessedAt 升序选淘汰目标', () => {
    const s = new LRUStrategy(); s.init(CONFIG)
    const m = new Map([
      ['a', entry('a', { lastAccessedAt: 3 })],
      ['b', entry('b', { lastAccessedAt: 1 })],
      ['c', entry('c', { lastAccessedAt: 2 })],
    ])
    expect(s.selectForEviction(m, 2)).toEqual(['b', 'c'])
    expect(s.selectForEviction(m, 0)).toEqual([])
  })

  it('LFU 按 accessCount 升序，且 onAccess 递增计数', () => {
    const s = new LFUStrategy(); s.init({ ...CONFIG, type: 'lfu' })
    const a = entry('a', { accessCount: 5 })
    const b = entry('b', { accessCount: 1 })
    s.onAdd(b); s.onAccess(b); s.onAccess(b)
    const m = new Map([['a', a], ['b', b]])
    expect(s.selectForEviction(m, 1)).toEqual(['b'])
    expect(b.accessCount).toBe(2)
  })

  it('FIFO 按插入序选淘汰目标，访问不改变顺序', () => {
    const s = new FIFOStrategy(); s.init({ ...CONFIG, type: 'fifo' })
    s.onAdd(entry('a')); s.onAdd(entry('b')); s.onAdd(entry('a'))
    // FIFO 策略本身不实现 onAccess（只有 LRU/LFU 有），这里锁定「访问不改变插入序」
    expect((s as IEvictionStrategy).onAccess).toBeUndefined()
    expect(s.selectForEviction(new Map(), 1)).toEqual(['a'])
    s.onRemove('a')
    expect(s.selectForEviction(new Map(), 1)).toEqual(['b'])
  })

  it('TTL 只选过期条目且不超 count', () => {
    const s = new TTLStrategy(); s.init({ ...CONFIG, type: 'ttl', cleanupInterval: 60_000 })
    const now = Date.now()
    const m = new Map([
      ['old1', entry('old1', { expiresAt: now - 1 })],
      ['live', entry('live', { expiresAt: now + 10_000 })],
      ['old2', entry('old2', { expiresAt: now - 5 })],
    ])
    expect(s.selectForEviction(m, 1)).toEqual(['old1'])
    expect(s.selectForEviction(m, 5)).toEqual(['old1', 'old2'])
    s.stopCleanup()
  })

  it('createStrategy 工厂返回对应策略，未知类型抛错', () => {
    expect(createStrategy('lru')).toBeInstanceOf(LRUStrategy)
    expect(createStrategy('lfu')).toBeInstanceOf(LFUStrategy)
    expect(createStrategy('fifo')).toBeInstanceOf(FIFOStrategy)
    expect(createStrategy('ttl')).toBeInstanceOf(TTLStrategy)
    expect(() => createStrategy('nope' as never)).toThrow(/Unknown eviction strategy/)
    ;(createStrategy('ttl') as TTLStrategy).stopCleanup()
  })
})
