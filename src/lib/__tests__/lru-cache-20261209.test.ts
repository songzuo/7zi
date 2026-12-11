/**
 * LRUCache 补充测试（20261209）
 * 目标模块: src/lib/cache/lru-cache.ts（纯逻辑、无外部依赖，Date.now 可控）
 * 与既有 lru-cache.test.ts / t555-coverage.test.ts / edge-cases.test.ts 互补，
 * 专测此前未覆盖的缺口：
 *  - 小数容量经 Math.floor 归一（2.9 -> 2，0.5 -> 0 禁用）
 *  - 过期条目 get/has 返回 miss 但【不立刻删除】、仍占名额（size 不变），
 *    直到下一次满容量 set 触发 evictLRU 清扫
 *  - getCacheSize() 与 size getter 一致
 *  - falsy 值（0 / false / ''）不被误判为未命中
 *  - get 对过期条目不刷新 LRU 顺序（过期后 access 不复活）
 *  - createCache 全局单例共享：不同 wrapper 共享底层、wrapper 的 TTL 各自生效、
 *    clear() 清空全局
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { LRUCache, createCache } from '../cache/lru-cache'

describe('LRUCache 20261209 - 容量归一', () => {
  it('小数容量 2.9 被 floor 为 2：第三个 key 触发淘汰', () => {
    const c = new LRUCache<number>(2.9)
    c.set('a', 1)
    c.set('b', 2)
    // floor 后容量=2，存活 a、b
    expect(c.size).toBe(2)
    expect(c.get('a')).toBe(1)
    // 写入第三个 -> 淘汰最久未用；此时 a 刚被 get 刷新，淘汰 b
    c.set('c', 3)
    expect(c.size).toBe(2)
    expect(c.get('c')).toBe(3)
    expect(c.get('a')).toBe(1)
    expect(c.get('b')).toBeNull()
  })

  it('容量 0.5 floor 为 0：禁用写入', () => {
    const c = new LRUCache<number>(0.5)
    c.set('a', 1)
    expect(c.size).toBe(0)
    expect(c.get('a')).toBeNull()
    expect(c.has('a')).toBe(false)
  })

  it('默认容量为 100：写入 100 条不淘汰，第 101 条淘汰最旧', () => {
    const c = new LRUCache<number>()
    for (let i = 0; i < 100; i++) c.set(`k${i}`, i)
    expect(c.size).toBe(100)
    expect(c.get('k0')).toBe(0)
    c.set('k100', 100)
    expect(c.size).toBe(100)
    // k0 刚被 get 刷新 -> 被淘汰的应是 k1
    expect(c.get('k1')).toBeNull()
    expect(c.get('k0')).toBe(0)
    expect(c.get('k100')).toBe(100)
  })
})

describe('LRUCache 20261209 - getCacheSize 与 size 一致', () => {
  it('set/delete/clear 后两种读法同步', () => {
    const c = new LRUCache<string>(5)
    expect(c.getCacheSize()).toBe(c.size)
    c.set('a', '1')
    c.set('b', '2')
    expect(c.getCacheSize()).toBe(2)
    expect(c.size).toBe(2)
    c.delete('a')
    expect(c.getCacheSize()).toBe(1)
    c.clear()
    expect(c.getCacheSize()).toBe(0)
    expect(c.size).toBe(0)
  })
})

describe('LRUCache 20261209 - falsy 值往返', () => {
  it('0 / false / 空串 均可存取且 has 为 true（不被当作未命中）', () => {
    const c = new LRUCache<unknown>(10)
    c.set('zero', 0)
    c.set('false', false)
    c.set('empty', '')
    expect(c.get('zero')).toBe(0)
    expect(c.get('false')).toBe(false)
    expect(c.get('empty')).toBe('')
    expect(c.has('zero')).toBe(true)
    expect(c.has('false')).toBe(true)
    expect(c.has('empty')).toBe(true)
    expect(c.size).toBe(3)
  })

  it('存储对象时返回同一引用（不克隆）', () => {
    const obj = { nested: { v: 1 } }
    const c = new LRUCache<object>(10)
    c.set('o', obj)
    expect(c.get('o')).toBe(obj)
  })
})

describe('LRUCache 20261209 - 过期占位语义（fake timers）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T00:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('过期后 get/has 返回 miss，但条目仍占名额（size 不变）', () => {
    const c = new LRUCache<number>(3)
    c.set('a', 1, 1000)
    c.set('b', 2, 60_000)
    vi.advanceTimersByTime(2000) // a 过期，b 尚有效
    expect(c.get('a')).toBeNull()
    expect(c.has('a')).toBe(false)
    // 关键语义：过期项不立刻删除，仍占一个名额
    expect(c.size).toBe(2)
    expect(c.get('b')).toBe(2)
  })

  it('满容量时写入新 key 先清扫过期条目，不误伤有效 LRU 条目', () => {
    const c = new LRUCache<number>(2)
    c.set('old', 1, 1000) // 会过期，但排在最前（LRU）
    c.set('live', 2, 60_000)
    vi.advanceTimersByTime(5000) // old 过期
    c.set('new', 3, 60_000) // 触发清扫：应删 old，保留 live
    expect(c.size).toBe(2)
    expect(c.get('live')).toBe(2)
    expect(c.get('new')).toBe(3)
    expect(c.get('old')).toBeNull()
  })

  it('过期条目被 get 不复活：反复 get 仍为 null', () => {
    const c = new LRUCache<number>(3)
    c.set('a', 1, 1000)
    vi.advanceTimersByTime(2000)
    expect(c.get('a')).toBeNull()
    vi.advanceTimersByTime(1000)
    expect(c.get('a')).toBeNull()
    expect(c.has('a')).toBe(false)
  })

  it('恰在 TTL 边界：now == expiresAt 时仍可读（过期条件为 now > expiresAt）', () => {
    const c = new LRUCache<number>(3)
    c.set('a', 1, 1000)
    vi.advanceTimersByTime(1000) // now === expiresAt
    expect(c.get('a')).toBe(1)
    vi.advanceTimersByTime(1) // now > expiresAt
    expect(c.get('a')).toBeNull()
  })

  it('覆盖写已过期 key：重置 TTL 且 size 不增长', () => {
    const c = new LRUCache<number>(3)
    c.set('a', 1, 1000)
    vi.advanceTimersByTime(5000) // 已过期仍占位
    expect(c.size).toBe(1)
    c.set('a', 99, 60_000)
    expect(c.size).toBe(1)
    expect(c.get('a')).toBe(99)
  })
})

describe('createCache 20261209 - 全局共享语义', () => {
  beforeEach(() => {
    // 全局单例跨用例共享，用 clear 隔离
    createCache<number>().clear()
  })

  it('不同 wrapper 共享同一底层存储：A 写 B 读', () => {
    const a = createCache<number>(60_000)
    const b = createCache<number>(60_000)
    a.set('shared', 42)
    expect(b.get('shared')).toBe(42)
    expect(b.size).toBe(a.size)
    expect(b.has('shared')).toBe(true)
  })

  it('每个 wrapper 用自身 TTL 写入：短 TTL 的 wrapper 写入先过期', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-12-09T00:00:00Z'))
      const short = createCache<string>(1000)
      const long = createCache<string>(60_000)
      short.set('s', 'v1')
      long.set('l', 'v2')
      vi.advanceTimersByTime(2000)
      expect(short.get('s')).toBeNull()
      expect(long.get('l')).toBe('v2')
    } finally {
      vi.useRealTimers()
    }
  })

  it('任一 wrapper clear 后全局清空，其他 wrapper 也读不到', () => {
    const a = createCache<number>(60_000)
    const b = createCache<number>(60_000)
    a.set('x', 1)
    b.set('y', 2)
    a.clear()
    expect(b.size).toBe(0)
    expect(b.get('x')).toBeNull()
    expect(b.get('y')).toBeNull()
  })

  it('wrapper delete 只删指定 key，不影响其他 key', () => {
    const a = createCache<number>(60_000)
    a.set('x', 1)
    a.set('y', 2)
    a.delete('x')
    expect(a.get('x')).toBeNull()
    expect(a.get('y')).toBe(2)
    expect(a.size).toBe(1)
  })
})
