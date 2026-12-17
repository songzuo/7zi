/**
 * R283-A —— MultiLevelCache 预热（warmup）与标签失效（invalidateByTag）缺陷修复用例
 *
 * 覆盖：
 * - 缺陷 1：warmup 丢 key（batch.slice(0, concurrency) 截断）+ 并发上限语义 + 单 key 失败不中断
 * - 缺陷 2：invalidateByTag 清不掉带 tag 的过期条目（getEntry 对过期条目返回 null）
 * - 可选优化：clear() 统计归零 / updateAccessTime 除零 NaN / delete 与 memoryUsage 一致性
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MultiLevelCache } from '../MultiLevelCache'

const T0 = 1_700_000_000_000

describe('R283-A MultiLevelCache / warmup', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('01 warmup 100+ key 不丢 key（缺陷 1：旧实现只预热前 concurrency 个）', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 150 }, (_, i) => `k${i}`)
    const fetchFn = vi.fn(async (k: string) => `v-${k}`)

    await c.warmup({ keys, batchSize: 100, concurrency: 10, fetchFn })

    expect(fetchFn).toHaveBeenCalledTimes(150)
    expect(await c.size()).toBe(150)
    expect((await c.keys()).sort()).toEqual([...keys].sort())
    expect(await c.get('k0')).toBe('v-k0')
    expect(await c.get('k99')).toBe('v-k99')
    expect(await c.get('k149')).toBe('v-k149')
  })

  it('02 warmup 1000 key（10 个分片）全部装载', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 1000 }, (_, i) => `k${i}`)
    const fetchFn = vi.fn(async (k: string) => `v-${k}`)

    await c.warmup({ keys, batchSize: 100, concurrency: 10, fetchFn })

    expect(fetchFn).toHaveBeenCalledTimes(1000)
    expect(await c.size()).toBe(1000)
    expect(c.getStats().entries).toBe(1000)
  })

  it('03 warmup 并发上限生效：同时在飞任务数 ≤ concurrency', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 60 }, (_, i) => `k${i}`)
    let inflight = 0
    let maxInflight = 0

    await c.warmup({
      keys,
      batchSize: 100,
      concurrency: 4,
      fetchFn: async (k: string) => {
        inflight++
        maxInflight = Math.max(maxInflight, inflight)
        await Promise.resolve()
        inflight--
        return `v-${k}`
      },
    })

    expect(maxInflight).toBeGreaterThan(1)
    expect(maxInflight).toBeLessThanOrEqual(4)
    expect(await c.size()).toBe(60)
  })

  it('04 warmup 分片内的 key 全部处理（batch > concurrency 时不截断）', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 25 }, (_, i) => `k${i}`)
    const fetchFn = vi.fn(async (k: string) => `v-${k}`)

    await c.warmup({ keys, batchSize: 25, concurrency: 3, fetchFn })

    expect(fetchFn).toHaveBeenCalledTimes(25)
    expect(await c.size()).toBe(25)
  })

  it('05 warmup 中 fetchFn 抛异常不中断整轮（缺陷 1 附带要求）', async () => {
    const c = new MultiLevelCache()
    const keys = ['a', 'b', 'c', 'd', 'e']
    const fetchFn = vi.fn(async (k: string) => {
      if (k === 'b' || k === 'd') throw new Error(`boom:${k}`)
      return `v-${k}`
    })

    await expect(
      c.warmup({ keys, batchSize: 5, concurrency: 2, fetchFn }),
    ).resolves.toBeUndefined()

    // 失败的 key 未写入，其余 key 全部成功
    expect(await c.get('a')).toBe('v-a')
    expect(await c.get('c')).toBe('v-c')
    expect(await c.get('e')).toBe('v-e')
    expect(await c.has('b')).toBe(false)
    expect(await c.has('d')).toBe(false)
    expect(fetchFn).toHaveBeenCalledTimes(5)
  })

  it('06 warmup 单 key 抛错时其余分片继续执行', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 20 }, (_, i) => `k${i}`)
    const fetchFn = vi.fn(async (k: string) => {
      if (k === 'k7') throw new Error('boom')
      return `v-${k}`
    })

    await c.warmup({ keys, batchSize: 10, concurrency: 5, fetchFn })

    expect(fetchFn).toHaveBeenCalledTimes(20)
    expect(await c.size()).toBe(19)
  })

  it('07 warmup 跳过 null/undefined 值并继续', async () => {
    const c = new MultiLevelCache()
    const fetchFn = vi.fn(async (k: string) => (k === 'b' ? null : k === 'c' ? undefined : `v-${k}`))

    await c.warmup({ keys: ['a', 'b', 'c', 'd'], batchSize: 4, concurrency: 2, fetchFn })

    expect(await c.has('a')).toBe(true)
    expect(await c.has('b')).toBe(false)
    expect(await c.has('c')).toBe(false)
    expect(await c.has('d')).toBe(true)
  })

  it('08 warmup onProgress 回调次数等于 key 总数且末值 = (total, total)', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 30 }, (_, i) => `k${i}`)
    const progress: Array<[number, number]> = []

    await c.warmup({
      keys,
      batchSize: 10,
      concurrency: 4,
      fetchFn: async (k: string) => `v-${k}`,
      onProgress: (l, t) => progress.push([l, t]),
    })

    expect(progress).toHaveLength(30)
    expect(progress[progress.length - 1]).toEqual([30, 30])
    expect(progress.every(([, t]) => t === 30)).toBe(true)
  })

  it('09 warmup 空 key 列表不报错', async () => {
    const c = new MultiLevelCache()
    const fetchFn = vi.fn(async () => 'v')
    await expect(c.warmup({ keys: [], fetchFn })).resolves.toBeUndefined()
    expect(fetchFn).not.toHaveBeenCalled()
    expect(await c.size()).toBe(0)
  })

  it('10 warmup 无 fetchFn 时只走 progress 不写入数据', async () => {
    const c = new MultiLevelCache()
    const progress: number[] = []
    await c.warmup({ keys: ['a', 'b'], onProgress: (l) => progress.push(l) })
    expect(progress).toEqual([1, 2])
    expect(await c.size()).toBe(0)
  })
})

describe('R283-A MultiLevelCache / invalidateByTag', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('11 invalidateByTag 删除带 tag 的过期条目（缺陷 2）', async () => {
    const c = new MultiLevelCache()
    await c.set('expired', 'v', { ttl: 100, tags: ['hot'] })
    await c.set('alive', 'v', { tags: ['cold'] })
    vi.advanceTimersByTime(101)

    await c.invalidateByTag('hot')

    // 旧实现下 'expired' 因 getEntry 返回 null 而滞留
    expect(await c.keys()).toEqual(['alive'])
    expect(await c.size()).toBe(1)
    expect(await c.has('expired')).toBe(false)
  })

  it('12 invalidateByTag 后统计自洽：entries 与 memoryUsage 归零', async () => {
    const c = new MultiLevelCache()
    await c.set('a', '1234', { ttl: 100, tags: ['t'] })
    await c.set('b', '5678', { tags: ['t'] })
    expect(c.getStats().memoryUsage).toBe(16)

    await c.invalidateByTag('t')

    const s = c.getStats()
    expect(s.entries).toBe(0)
    expect(s.memoryUsage).toBe(0)
    expect(await c.size()).toBe(0)
  })

  it('13 invalidateByTag 不影响不带 tag 的条目', async () => {
    const c = new MultiLevelCache()
    await c.set('tagged', 'v', { tags: ['x'] })
    await c.set('untagged', 'v')

    await c.invalidateByTag('x')

    expect(await c.has('tagged')).toBe(false)
    expect(await c.has('untagged')).toBe(true)
  })

  it('14 invalidateByTag 对已过期且无 tag 的条目不动 memoryUsage', async () => {
    const c = new MultiLevelCache()
    await c.set('expired-notag', 'v', { ttl: 50 })
    vi.advanceTimersByTime(51)

    await c.invalidateByTag('other')

    // 未匹配 tag → 不删除（条目仍在 Map，直到被 get/has 触达）
    expect(await c.size()).toBe(1)
  })

  it('15 invalidateByTag 删除后 has() 不再走过期分支（entries 一致）', async () => {
    const c = new MultiLevelCache()
    await c.set('k', 'v', { ttl: 100, tags: ['t'] })
    vi.advanceTimersByTime(101)

    await c.invalidateByTag('t')
    expect(await c.has('k')).toBe(false)
    expect(c.getStats().entries).toBe(0)
    expect(c.getStats().expired).toBe(0)
  })
})

describe('R283-A MultiLevelCache / 统计自洽性', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('16 clear() 后 hits/misses/hitRate/avgAccessTime 归零', async () => {
    const c = new MultiLevelCache()
    await c.set('a', 'v')
    await c.get('a')
    await c.get('missing')
    expect(c.getStats().hits).toBe(1)
    expect(c.getStats().misses).toBe(1)

    await c.clear()

    const s = c.getStats()
    expect(s.hits).toBe(0)
    expect(s.misses).toBe(0)
    expect(s.hitRate).toBe(0)
    expect(s.avgAccessTime).toBe(0)
    expect(s.entries).toBe(0)
    expect(s.memoryUsage).toBe(0)
  })

  it('17 过期条目被 get 触达后 memoryUsage 回落（不再泄漏）', async () => {
    const c = new MultiLevelCache()
    await c.set('a', '1234', { ttl: 100 })
    expect(c.getStats().memoryUsage).toBe(8)

    vi.advanceTimersByTime(101)
    expect(await c.get('a')).toBeNull()

    expect(c.getStats().memoryUsage).toBe(0)
    expect(c.getStats().entries).toBe(0)
    expect(c.getStats().expired).toBe(1)
  })

  it('18 覆盖同键时 memoryUsage 不累加虚高', async () => {
    const c = new MultiLevelCache()
    await c.set('a', '1234')
    await c.set('a', '1234')
    expect(c.getStats().memoryUsage).toBe(8)
    expect(c.getStats().entries).toBe(1)
  })

  it('19 delete 后 entries 与 memoryUsage 一致', async () => {
    const c = new MultiLevelCache()
    await c.set('a', '1234')
    await c.set('b', '5678')
    expect(c.getStats().memoryUsage).toBe(16)

    expect(await c.delete('a')).toBe(true)
    expect(c.getStats().memoryUsage).toBe(8)
    expect(c.getStats().entries).toBe(1)

    expect(await c.delete('a')).toBe(false)
    expect(c.getStats().memoryUsage).toBe(8)
  })

  it('20 avgAccessTime 不会变成 NaN（无样本场景）', async () => {
    const c = new MultiLevelCache()
    await c.set('a', 'v')
    await c.get('a')
    const v = c.getStats().avgAccessTime
    expect(Number.isNaN(v)).toBe(false)
    expect(c.getStats().hitRate).not.toBeNaN()
  })

  it('20b L2/L3 启用时 get 走降级分支不报错', async () => {
    const c = new MultiLevelCache({ l2: { enabled: true } as never, l3: { enabled: true } as never })
    await c.set('a', 'v')
    expect(await c.get('a')).toBe('v')
    expect(await c.get('missing')).toBeNull()
  })

  it('20c getEntry 对不存在键返回 null（peek 路径不误命中）', async () => {
    const c = new MultiLevelCache()
    expect(await c.getEntry('never')).toBeNull()
    await c.set('a', 'v', { tags: ['t'] })
    expect((await c.getEntry('a'))?.tags).toEqual(['t'])
  })

  it('21 warmup 后统计与实际条目数量一致', async () => {
    const c = new MultiLevelCache()
    const keys = Array.from({ length: 50 }, (_, i) => `k${i}`)
    await c.warmup({ keys, concurrency: 8, fetchFn: async (k: string) => `v-${k}` })

    const s = c.getStats()
    expect(s.entries).toBe(50)
    // 每个 value 形如 'v-kNN'，长度随下标不同；用总和断言更稳
    const expected = Array.from({ length: 50 }, (_, i) => `v-k${i}`).reduce(
      (sum, v) => sum + v.length * 2,
      0,
    )
    expect(s.memoryUsage).toBe(expected)
  })
})
