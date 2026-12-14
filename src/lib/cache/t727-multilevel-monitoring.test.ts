import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MultiLevelCache, getMultiLevelCache } from './MultiLevelCache'
import { CacheMonitor, getCacheMonitor } from './Monitoring'
import type { CacheStats } from './types'

const T0 = 1_700_000_000_000
const MB = 1024 * 1024

function stats(partial: Partial<CacheStats> = {}): CacheStats {
  return {
    hits: 0, misses: 0, hitRate: 0, entries: 0, memoryUsage: 0,
    avgAccessTime: 0, evictions: 0, expired: 0, errors: 0,
    lastReset: Date.now(), ...partial,
  }
}

describe('T727 MultiLevelCache / L1', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('01 set/get 命中返回原值', async () => {
    const c = new MultiLevelCache()
    expect(await c.set('a', 'alpha')).toBe(true)
    expect(await c.get('a')).toBe('alpha')
  })

  it('02 未命中返回 null 并计 misses', async () => {
    const c = new MultiLevelCache()
    expect(await c.get('nope')).toBeNull()
    expect(c.getStats().misses).toBe(1)
  })

  it('03 hits/misses/hitRate 统计', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v')
    await c.get('missing'); await c.get('k'); await c.get('k')
    const s = c.getStats()
    expect(s.hits).toBe(2); expect(s.misses).toBe(1)
    expect(s.hitRate).toBeCloseTo(2 / 3, 6)
  })

  it('03b hitRate 仅在命中时重算：miss 后 hitRate 保持旧值（源码真实行为）', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v')
    await c.get('k')
    expect(c.getStats().hitRate).toBe(1)
    await c.get('missing'); await c.get('missing2')
    // L1Cache.get 未命中分支只 misses++，不调用 updateHitRate → hitRate 仍为旧值 1
    expect(c.getStats()).toMatchObject({ hits: 1, misses: 2, hitRate: 1 })
  })

  it('04 options.ttl 过期：get 返回 null 且 expired/misses 增加', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v', { ttl: 1000 })
    vi.advanceTimersByTime(1000) // now == expiresAt, 判定为 Date.now() > expiresAt 为假
    expect(await c.get('k')).toBe('v')
    vi.advanceTimersByTime(1)
    expect(await c.get('k')).toBeNull()
    const s = c.getStats()
    expect(s.expired).toBe(1); expect(s.misses).toBe(1)
    expect(await c.size()).toBe(0) // 过期条目被删除
  })

  it('05 配置 defaultTTL 过期', async () => {
    const c = new MultiLevelCache({ l1: { defaultTTL: 500 } as never })
    await c.set('k', 42)
    vi.advanceTimersByTime(501)
    expect(await c.get('k')).toBeNull()
    expect(await c.has('k')).toBe(false)
  })

  it('06 has 对过期键返回 false 并清理', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v', { ttl: 100 })
    expect(await c.has('k')).toBe(true)
    vi.advanceTimersByTime(101)
    expect(await c.has('k')).toBe(false)
    expect(await c.size()).toBe(0)
  })

  it('07 delete 删除已存在键返回 true，删除不存在返回 false', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v')
    expect(await c.delete('k')).toBe(true)
    expect(await c.get('k')).toBeNull()
    expect(await c.delete('k')).toBe(false)
    expect(await c.delete('never')).toBe(false)
  })

  it('08 clear 清空 entries/memoryUsage/keys', async () => {
    const c = new MultiLevelCache()
    await c.set('a', '1234'); await c.set('b', '5678')
    await c.clear()
    expect(await c.size()).toBe(0)
    expect(await c.keys()).toEqual([])
    const s = c.getStats()
    expect(s.entries).toBe(0); expect(s.memoryUsage).toBe(0)
  })

  it('09 delete 扣减 memoryUsage', async () => {
    const c = new MultiLevelCache()
    await c.set('a', 'abcd') // string size = 4*2 = 8
    expect(c.getStats().memoryUsage).toBe(8)
    await c.delete('a')
    expect(c.getStats().memoryUsage).toBe(0)
  })

  it('10 cloneOnGet=true 时外部修改返回值不污染缓存', async () => {
    const c = new MultiLevelCache()
    await c.set('o', { n: 1, arr: [1] })
    const v1 = await c.get<{ n: number; arr: number[] }>('o')
    v1!.n = 99; v1!.arr.push(2)
    const v2 = await c.get<{ n: number }>('o')
    expect(v2).toEqual({ n: 1, arr: [1] })
  })

  it('11 cloneOnGet=false 时返回同一引用', async () => {
    const c = new MultiLevelCache({ l1: { cloneOnGet: false } as never })
    const obj = { n: 1 }
    await c.set('o', obj)
    expect(await c.get('o')).toBe(obj)
  })

  it('12 get 默认更新 accessCount，updateAccess:false 不更新', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v')
    const e1 = await c.getEntry('k')
    expect(e1?.accessCount).toBe(0)
    await c.get('k')
    expect((await c.getEntry('k'))?.accessCount).toBe(1)
    await c.get('k', { updateAccess: false })
    expect((await c.getEntry('k'))?.accessCount).toBe(1)
  })

  it('13 覆盖同键：值更新、size 不增', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v1'); await c.set('k', 'v2')
    expect(await c.size()).toBe(1)
    expect(await c.get('k')).toBe('v2')
  })

  it('14 maxSize 上限淘汰：超限 set 触发按策略淘汰旧条目', async () => {
    const c = new MultiLevelCache({ l1: { maxSize: 2 } as never })
    await c.set('a', '1')
    vi.advanceTimersByTime(1); await c.set('b', '2')
    vi.advanceTimersByTime(1); await c.set('c', '3') // entries.size(2)>=maxSize(2) → evict(10)
    const s = c.getStats()
    expect(s.evictions).toBeGreaterThanOrEqual(1)
    expect(await c.get('c')).toBe('3')
    expect(await c.size()).toBeLessThanOrEqual(2)
  })

  it('15 maxMemoryMB 上限淘汰：大值写入触发内存淘汰', async () => {
    const c = new MultiLevelCache({ l1: { maxMemoryMB: 1, maxSize: 10000 } as never })
    const big = 'x'.repeat(600_000) // estimateSize = 1.2MB > 1MB limit
    await c.set('big1', big)
    await c.set('big2', big) // shouldEvict → evict big1
    expect(await c.has('big1')).toBe(false)
    expect(await c.has('big2')).toBe(true)
    expect(c.getStats().evictions).toBeGreaterThanOrEqual(1)
  })

  it('16 多种值类型往返 string/number/boolean/object', async () => {
    const c = new MultiLevelCache()
    await c.set('s', 'text'); await c.set('n', 3.5)
    await c.set('b', true); await c.set('o', { a: [1, 2] })
    expect(await c.get('s')).toBe('text')
    expect(await c.get('n')).toBe(3.5)
    expect(await c.get('b')).toBe(true)
    expect(await c.get('o')).toEqual({ a: [1, 2] })
  })

  it('17 存 null 值：has 为 true，但 get 按未命中语义返回 null', async () => {
    const c = new MultiLevelCache()
    await c.set('n', null)
    expect(await c.has('n')).toBe(true)
    expect(await c.get('n')).toBeNull()
  })

  it('18 getEntry 返回 tags/metadata/level 与过期时间', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v', { ttl: 5000, tags: ['t1'], metadata: { m: 1 } })
    const e = await c.getEntry<string>('k')
    expect(e?.value).toBe('v'); expect(e?.level).toBe('L1')
    expect(e?.tags).toEqual(['t1']); expect(e?.metadata).toEqual({ m: 1 })
    expect(e?.expiresAt).toBe(T0 + 5000)
    expect(e?.createdAt).toBe(T0)
  })

  it('19 getEntry 对不存在/过期键返回 null', async () => {
    const c = new MultiLevelCache()
    expect(await c.getEntry('none')).toBeNull()
    await c.set('k', 'v', { ttl: 100 })
    vi.advanceTimersByTime(101)
    expect(await c.getEntry('k')).toBeNull()
  })

  it('20 事件订阅 hit/miss/set/delete/clear 与取消订阅', async () => {
    const c = new MultiLevelCache()
    const types: string[] = []
    const unsub = c.subscribe((e) => { types.push(e.type) })
    await c.set('k', 'v'); await c.get('k'); await c.get('miss')
    await c.delete('k'); await c.clear()
    expect(types).toEqual(['set', 'hit', 'miss', 'delete', 'clear'])
    unsub()
    await c.set('x', 'y')
    expect(types).toHaveLength(5)
  })

  it('21 监听器抛错不影响 get/set 结果', async () => {
    const c = new MultiLevelCache()
    c.subscribe(() => { throw new Error('boom') })
    expect(await c.set('k', 'v')).toBe(true)
    expect(await c.get('k')).toBe('v')
  })

  it('22 L2/L3 降级：getFromLevel 非 L1 返回 null，setToLevel 非 L1 返回 false', async () => {
    const c = new MultiLevelCache({ l2: { enabled: true } as never, l3: { enabled: true } as never })
    await c.set('k', 'v')
    expect(await c.getFromLevel('k', 'L1')).toBe('v')
    expect(await c.getFromLevel('k', 'L2')).toBeNull()
    expect(await c.getFromLevel('k', 'L3')).toBeNull()
    expect(await c.setToLevel('k2', 'v2', 'L1')).toBe(true)
    expect(await c.setToLevel('k3', 'v3', 'L2')).toBe(false)
    expect(await c.has('k3')).toBe(false) // L2 未实现，未落 L1
  })

  it('23 skipL1：set 返回 true 但不写入 L1', async () => {
    const c = new MultiLevelCache()
    expect(await c.set('k', 'v', { skipL1: true })).toBe(true)
    expect(await c.has('k')).toBe(false)
    expect(await c.get('k')).toBeNull()
  })

  it('24 invalidate 与 invalidateByTag', async () => {
    const c = new MultiLevelCache()
    await c.set('a', '1', { tags: ['hot'] })
    await c.set('b', '2', { tags: ['cold'] })
    await c.set('d', '3')
    await c.invalidateByTag('hot')
    expect(await c.has('a')).toBe(false)
    expect(await c.has('b')).toBe(true)
    await c.invalidate('b')
    expect(await c.has('b')).toBe(false)
    expect(await c.has('d')).toBe(true)
  })

  it('25 promote/demote 当前降级返回 false', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v')
    expect(await c.promote('k')).toBe(false)
    expect(await c.demote('k')).toBe(false)
  })

  it('26 getLevelStats：L1 含 memoryPressure，L2/L3 为零值降级', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v')
    const l1 = c.getLevelStats('L1')
    expect(l1.level).toBe('L1'); expect(l1.entries).toBe(1)
    expect(l1.levelMetrics?.memoryPressure).toBeGreaterThan(0)
    expect(l1.levelMetrics?.memoryPressure).toBeLessThanOrEqual(1)
    const l2 = c.getLevelStats('L2')
    expect(l2.level).toBe('L2'); expect(l2.hits).toBe(0); expect(l2.entries).toBe(0)
  })

  it('27 warmup 用 fetchFn 装载、跳过 null、回调 progress', async () => {
    const c = new MultiLevelCache()
    const progress: Array<[number, number]> = []
    const fetchFn = vi.fn(async (k: string) => (k === 'b' ? null : `val-${k}`))
    await c.warmup({ keys: ['a', 'b', 'c'], batchSize: 2, concurrency: 2, fetchFn, onProgress: (l, t) => progress.push([l, t]) })
    expect(await c.get('a')).toBe('val-a')
    expect(await c.has('b')).toBe(false)
    expect(await c.get('c')).toBe('val-c')
    expect(fetchFn).toHaveBeenCalledTimes(3)
    expect(progress[progress.length - 1]).toEqual([3, 3])
  })

  it('28 并发 set/get 20 键全部一致', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 20 }, (_, i) => `k${i}`)
    await Promise.all(keys.map((k, i) => c.set(k, i)))
    const vals = await Promise.all(keys.map((k) => c.get<number>(k)))
    expect(vals).toEqual(keys.map((_, i) => i))
    expect(await c.size()).toBe(20)
  })

  it('29 keys() 返回全部键', async () => {
    const c = new MultiLevelCache()
    await c.set('x', 1); await c.set('y', 2)
    expect((await c.keys()).sort()).toEqual(['x', 'y'])
  })

  it('30 getMultiLevelCache 单例', () => {
    expect(getMultiLevelCache()).toBe(getMultiLevelCache())
  })
})

describe('T727 CacheMonitor', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('31 recordStats 记录历史，getStatsHistory 支持 limit 与未知层级', () => {
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ hits: 1 }))
    m.recordStats('L1', stats({ hits: 2 }))
    m.recordStats('L1', stats({ hits: 3 }))
    expect(m.getStatsHistory('L1')).toHaveLength(3)
    expect(m.getStatsHistory('L1', 2).map((s) => s.hits)).toEqual([2, 3])
    expect(m.getStatsHistory('L2')).toEqual([])
  })

  it('32 历史上限 100 条滚动淘汰最旧', () => {
    const m = new CacheMonitor()
    for (let i = 0; i < 105; i++) m.recordStats('L1', stats({ hits: i }))
    const h = m.getStatsHistory('L1')
    expect(h).toHaveLength(100)
    expect(h[0].hits).toBe(5); expect(h[99].hits).toBe(104)
  })

  it('33 窗口聚合：窗口内求和、hitRate 重算、entries/memory 取最新', () => {
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ hits: 30, misses: 10, entries: 5, memoryUsage: 100, avgAccessTime: 10, evictions: 1, expired: 1, errors: 1 }))
    m.recordStats('L1', stats({ hits: 10, misses: 10, entries: 9, memoryUsage: 200, avgAccessTime: 20, evictions: 2, expired: 3, errors: 4 }))
    const agg = m.getAggregatedStats('L1', 60_000)
    expect(agg.hits).toBe(40); expect(agg.misses).toBe(20)
    expect(agg.hitRate).toBeCloseTo(40 / 60, 6)
    expect(agg.entries).toBe(9); expect(agg.memoryUsage).toBe(200)
    expect(agg.avgAccessTime).toBe(15)
    expect(agg.evictions).toBe(3); expect(agg.expired).toBe(4); expect(agg.errors).toBe(5)
  })

  it('34 窗口过滤：窗口外记录被排除；全部在外返回空统计', () => {
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ hits: 100, lastReset: T0 - 120_000 }))
    m.recordStats('L1', stats({ hits: 5, misses: 5, lastReset: T0 - 30_000 }))
    const agg = m.getAggregatedStats('L1', 60_000)
    expect(agg.hits).toBe(5)
    const empty = m.getAggregatedStats('L1', 10_000)
    expect(empty).toMatchObject({ hits: 0, misses: 0, hitRate: 0, entries: 0 })
  })

  it('35 无历史时聚合为空统计', () => {
    const m = new CacheMonitor()
    expect(m.getAggregatedStats('L3')).toMatchObject({ hits: 0, memoryUsage: 0, errors: 0 })
  })

  it('36 健康检查 healthy：四项全过', async () => {
    const m = new CacheMonitor()
    const r = await m.performHealthCheck('L1', stats({ hits: 90, misses: 10, errors: 0, avgAccessTime: 5, memoryUsage: 10 * MB }))
    expect(r.status).toBe('healthy')
    expect(r.checks).toEqual({ connectivity: true, memory: true, performance: true, errors: true })
    expect(r.level).toBe('L1'); expect(r.timestamp).toBe(T0)
  })

  it('37 健康检查仅内存超 0.9 → degraded，且 details 含 ratio', async () => {
    const m = new CacheMonitor()
    const r = await m.performHealthCheck('L1', stats({ hits: 10, memoryUsage: 95 * MB }))
    expect(r.checks.memory).toBe(false)
    expect(r.status).toBe('degraded')
    expect(r.details.memoryUsageRatio).toBeCloseTo(0.95, 6)
  })

  it('38 健康检查两项失败 → critical（内存+性能）', async () => {
    const m = new CacheMonitor()
    const r = await m.performHealthCheck('L2', stats({ hits: 10, memoryUsage: 99 * MB, avgAccessTime: 150 }))
    expect(r.checks.memory).toBe(false); expect(r.checks.performance).toBe(false)
    expect(r.status).toBe('critical'); expect(r.details.avgAccessTime).toBe(150)
  })

  it('39 健康检查 errors>100 计失败，errorRate 细节正确', async () => {
    const m = new CacheMonitor()
    const r = await m.performHealthCheck('L1', stats({ hits: 50, misses: 50, errors: 120, avgAccessTime: 1 }))
    expect(r.checks.errors).toBe(false)
    expect(r.details.errorRate).toBeCloseTo(1.2, 6)
    expect(r.status).toBe('degraded') // 仅一项失败
  })

  it('40 默认告警规则存在 high-error-rate/low-hit-rate/high-memory-usage/slow-access', () => {
    const m = new CacheMonitor()
    expect(m.getAlertRules().map((r) => r.id)).toEqual(
      expect.arrayContaining(['high-error-rate', 'low-hit-rate', 'high-memory-usage', 'slow-access']))
  })

  it('41 recordStats 触发默认规则生成告警结构，resolve 后不再 active', () => {
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ hits: 10, errors: 60 }))
    const alerts = m.getActiveAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ severity: 'error', type: 'High Error Rate', level: 'L1', resolved: false })
    expect(alerts[0].timestamp).toBe(T0)
    expect(alerts[0].data?.stats).toMatchObject({ errors: 60 })
    m.resolveAlert(alerts[0].id)
    expect(m.getActiveAlerts()).toEqual([])
    expect(m.getAllAlerts()).toHaveLength(1)
    expect(m.getAllAlerts()[0].resolved).toBe(true)
  })

  it('42 resolve 不存在的告警无副作用', () => {
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ errors: 60 }))
    expect(() => m.resolveAlert('no-such-id')).not.toThrow()
    expect(m.getActiveAlerts()).toHaveLength(1)
  })

  it('43 low-hit-rate 规则需样本>100 才触发', () => {
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ hits: 4, misses: 6, hitRate: 0.4 })) // 总样本 10，不触发
    expect(m.getAllAlerts()).toEqual([])
    const m2 = new CacheMonitor()
    m2.recordStats('L1', stats({ hits: 40, misses: 60, hitRate: 0.4 })) // 样本 100 不 >100
    expect(m2.getAllAlerts()).toEqual([])
    const m3 = new CacheMonitor()
    m3.recordStats('L1', stats({ hits: 40, misses: 61, hitRate: 0.4 })) // 101 触发
    expect(m3.getAllAlerts().map((a) => a.type)).toContain('Low Hit Rate')
  })

  it('44 冷却期内不重复告警，冷却后可再次触发', () => {
    const m = new CacheMonitor() // high-error-rate cooldown=60000
    m.recordStats('L1', stats({ errors: 60 }))
    m.recordStats('L1', stats({ errors: 60 }))
    expect(m.getAllAlerts()).toHaveLength(1)
    vi.advanceTimersByTime(60_001)
    m.recordStats('L1', stats({ errors: 60 }))
    expect(m.getAllAlerts()).toHaveLength(2)
  })

  it('45 addAlertRule 自定义规则触发；enabled=false 不触发', () => {
    const m = new CacheMonitor()
    m.addAlertRule({ id: 'custom-on', name: 'Custom On', condition: (s) => s.evictions > 5, severity: 'warning', message: 'evict!', enabled: true, cooldown: 0 })
    m.addAlertRule({ id: 'custom-off', name: 'Custom Off', condition: () => true, severity: 'info', message: 'never', enabled: false, cooldown: 0 })
    m.recordStats('L3', stats({ evictions: 10 }))
    expect(m.getAllAlerts().map((a) => a.type)).toEqual(['Custom On'])
    expect(m.getAllAlerts()[0]).toMatchObject({ id: expect.stringMatching(/^custom-on-/), severity: 'warning', message: 'evict!' })
  })

  it('46 removeAlertRule 后不再触发；删除不存在规则为 no-op', () => {
    const m = new CacheMonitor()
    m.removeAlertRule('high-error-rate')
    m.removeAlertRule('no-such')
    m.recordStats('L1', stats({ errors: 999 }))
    expect(m.getAllAlerts()).toEqual([])
    expect(m.getAlertRules().find((r) => r.id === 'high-error-rate')).toBeUndefined()
  })

  it('47 getSummary：空时全 healthy，记录高内存后 L1 degraded 且计数正确', () => {
    const m = new CacheMonitor()
    const s0 = m.getSummary()
    expect(s0.levels).toEqual(['L1', 'L2', 'L3'])
    expect(s0.healthStatus).toEqual({ L1: 'healthy', L2: 'healthy', L3: 'healthy' })
    expect(s0.totalAlerts).toBe(0)
    m.recordStats('L1', stats({ memoryUsage: 95 * MB, hits: 5 }))
    const s1 = m.getSummary()
    expect(s1.healthStatus.L1).toBe('degraded')
    expect(s1.healthStatus.L2).toBe('healthy')
    expect(s1.totalAlerts).toBeGreaterThanOrEqual(1) // high-memory-usage 规则
    expect(s1.activeAlerts).toBe(s1.totalAlerts)
  })

  it('48 订阅收到告警 error 事件，取消订阅后不再收到，抛错监听不中断 record', () => {
    const m = new CacheMonitor()
    const events: string[] = []
    const unsub = m.subscribe((e) => { events.push(e.type) })
    m.subscribe(() => { throw new Error('boom') })
    m.recordStats('L1', stats({ errors: 60 }))
    expect(events).toEqual(['error'])
    unsub()
    vi.advanceTimersByTime(60_001)
    m.recordStats('L1', stats({ errors: 60 }))
    expect(events).toEqual(['error'])
  })

  it('49 startMonitoring/stopMonitoring 可启停（含重复启动）', () => {
    const m = new CacheMonitor()
    expect(() => m.startMonitoring(1000)).not.toThrow()
    expect(() => m.startMonitoring(2000)).not.toThrow() // 内部 clearInterval 旧定时器
    vi.advanceTimersByTime(10_000)
    expect(() => m.stopMonitoring()).not.toThrow()
    expect(() => m.stopMonitoring()).not.toThrow() // 重复停止幂等
  })

  it('50 getCacheMonitor 单例与 getStatsHistory 返回副本数组', () => {
    expect(getCacheMonitor()).toBe(getCacheMonitor())
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ hits: 1 }))
    const h = m.getStatsHistory('L1')
    h.push(stats({ hits: 999 }))
    expect(m.getStatsHistory('L1')).toHaveLength(1)
  })

  it('51 多条告警按 id 独立 resolve', () => {
    const m = new CacheMonitor()
    m.recordStats('L1', stats({ hits: 10, errors: 60, memoryUsage: 90 * MB, avgAccessTime: 100 }))
    const all = m.getAllAlerts()
    expect(all.length).toBeGreaterThanOrEqual(3) // error + memory + slow
    m.resolveAlert(all[0].id)
    expect(m.getAllAlerts()[0].resolved).toBe(true)
    expect(m.getActiveAlerts().length).toBe(all.length - 1)
  })
})
