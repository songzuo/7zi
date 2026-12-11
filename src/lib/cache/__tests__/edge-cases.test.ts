/**
 * T333 — Cache 域边界用例补齐
 *
 * 覆盖 cache 域测试覆盖偏薄的几个方向：
 * - LRU 淘汰顺序与容量边界（恰好等于容量 / 超容一格 / 超容多格）
 * - TTL 过期（刚过期 / 未过期 / 时钟边界 / 手动清除）
 * - 嵌套对象 / 数组 / null / undefined / Date / 正则 / Map / Set 的存取往返
 * - stats（size / hits / misses / hitRate）随操作正确更新
 * - 并发 / 重入下的行为
 * - 错误处理（容量非法、key 非法）
 *
 * 本文件只测公开行为，不依赖内部实现细节。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { LRUCache, createCache } from '../lru-cache'
import { CacheManager, getCacheManager, CachePresets } from '../CacheManager'

vi.mock('../../logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

// ============================================================================
// LRU 淘汰顺序与容量边界
// ============================================================================

describe('T333 - LRU 淘汰顺序与容量边界', () => {
  it('恰好填满容量时不发生淘汰', () => {
    const cache = new LRUCache<string>(3)
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')

    expect(cache.size).toBe(3)
    expect(cache.get('a')).toBe('1')
    expect(cache.get('b')).toBe('2')
    expect(cache.get('c')).toBe('3')
  })

  it('超容一格时只淘汰最久未使用的那个', () => {
    const cache = new LRUCache<string>(3)
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')
    cache.set('d', '4')

    expect(cache.size).toBe(3)
    expect(cache.get('a')).toBeNull() // 最久未用，被淘汰
    expect(cache.get('b')).toBe('2')
    expect(cache.get('c')).toBe('3')
    expect(cache.get('d')).toBe('4')
  })

  it('超容多格时淘汰数量正确', () => {
    const cache = new LRUCache<string>(3)
    for (let i = 0; i < 10; i++) {
      cache.set(`k${i}`, `v${i}`)
    }

    expect(cache.size).toBe(3)
    // 最后写入的 3 个存活
    expect(cache.get('k9')).toBe('v9')
    expect(cache.get('k8')).toBe('v8')
    expect(cache.get('k7')).toBe('v7')
    // 最早的被淘汰
    expect(cache.get('k0')).toBeNull()
    expect(cache.get('k5')).toBeNull()
  })

  it('get() 会刷新 LRU 顺序，被访问过的 key 不被淘汰', () => {
    const cache = new LRUCache<string>(3)
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')

    cache.get('a') // a 变成最近使用
    cache.set('d', '4')

    expect(cache.get('a')).toBe('1')
    expect(cache.get('b')).toBeNull() // b 才是最久未用
    expect(cache.get('c')).toBe('3')
    expect(cache.get('d')).toBe('4')
  })

  it('has() 也是一次访问，刷新 LRU 顺序', () => {
    const cache = new LRUCache<string>(3)
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')

    expect(cache.has('a')).toBe(true) // a 被刷新
    cache.set('d', '4')

    expect(cache.has('a')).toBe(true)
    expect(cache.has('b')).toBe(false) // b 被淘汰
  })

  it('重复 set 同一个 key 不触发淘汰', () => {
    const cache = new LRUCache<string>(3)
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')
    cache.set('a', '1-updated')

    expect(cache.size).toBe(3)
    expect(cache.get('a')).toBe('1-updated')
    expect(cache.get('b')).toBe('2')
    expect(cache.get('c')).toBe('3')
  })

  it('容量为 1 时只保留最后一个 key', () => {
    const cache = new LRUCache<string>(1)
    cache.set('a', '1')
    cache.set('b', '2')

    expect(cache.size).toBe(1)
    expect(cache.get('a')).toBeNull()
    expect(cache.get('b')).toBe('2')
  })

  it('容量为 0 时任何写入都不落地', () => {
    const cache = new LRUCache<string>(0)
    cache.set('a', '1')

    expect(cache.size).toBe(0)
    expect(cache.get('a')).toBeNull()
    expect(cache.has('a')).toBe(false)
  })

  it('delete 后 size 立即减少，腾出的名额可复用', () => {
    const cache = new LRUCache<string>(2)
    cache.set('a', '1')
    cache.set('b', '2')
    expect(cache.size).toBe(2)

    cache.delete('a')
    expect(cache.size).toBe(1)

    cache.set('c', '3')
    expect(cache.size).toBe(2)
    expect(cache.get('c')).toBe('3')
  })

  it('clear 后 size 归零并可重新写入', () => {
    const cache = new LRUCache<string>(2)
    cache.set('a', '1')
    cache.set('b', '2')
    cache.clear()

    expect(cache.size).toBe(0)
    expect(cache.get('a')).toBeNull()
    expect(cache.get('b')).toBeNull()

    cache.set('c', '3')
    expect(cache.size).toBe(1)
    expect(cache.get('c')).toBe('3')
  })

  it('淘汰顺序遵守「最近访问优先」，连续访问形成保护链', () => {
    const cache = new LRUCache<string>(3)
    cache.set('a', '1')
    cache.set('b', '2')
    cache.set('c', '3')

    // 依次访问 a -> b -> a。
    // get() 会把 key 移到 Map 末尾（最近使用），
    // 所以访问顺序变成 c(最久，从未被访问过) -> b -> a(最近)。
    cache.get('a')
    cache.get('b')
    cache.get('a')

    cache.set('d', '4') // 触发淘汰，淘汰最久未用的 c
    expect(cache.get('c')).toBeNull()
    expect(cache.get('a')).toBe('1')
    expect(cache.get('b')).toBe('2')
    expect(cache.get('d')).toBe('4')
    expect(cache.size).toBe(3)
  })
})

// ============================================================================
// TTL 过期边界
// ============================================================================

describe('T333 - TTL 过期边界', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('TTL 未到期时值仍在', () => {
    const cache = new LRUCache<string>(10)
    cache.set('k', 'v', 1000)

    vi.advanceTimersByTime(999)
    expect(cache.get('k')).toBe('v')
    expect(cache.has('k')).toBe(true)
  })

  it('TTL 刚过期时值取不到', () => {
    const cache = new LRUCache<string>(10)
    cache.set('k', 'v', 1000)

    vi.advanceTimersByTime(1001)
    expect(cache.get('k')).toBeNull()
    expect(cache.has('k')).toBe(false)
  })

  it('TTL 为 0 的条目立即视为过期', () => {
    const cache = new LRUCache<string>(10)
    cache.set('k', 'v', 0)

    vi.advanceTimersByTime(1)
    expect(cache.get('k')).toBeNull()
    expect(cache.has('k')).toBe(false)
  })

  it('过期的条目在容量压力下被优先清理，不牺牲有效条目', () => {
    const cache = new LRUCache<string>(3)
    cache.set('a', '1', 1000)
    cache.set('b', '2', 1000)
    cache.set('c', '3', 1000)

    vi.advanceTimersByTime(2000) // 全部过期

    cache.set('d', '4') // 触发淘汰清扫

    expect(cache.size).toBe(1)
    expect(cache.get('d')).toBe('4')
  })

  it('部分过期时只清过期的，有效条目保留', () => {
    const cache = new LRUCache<string>(4)
    cache.set('short', 's', 500)
    cache.set('long', 'l', 10000)

    vi.advanceTimersByTime(1000)

    cache.set('new', 'n') // 触发清扫
    expect(cache.get('short')).toBeNull()
    expect(cache.get('long')).toBe('l')
    expect(cache.get('new')).toBe('n')
  })

  it('覆盖写会重置 TTL', () => {
    const cache = new LRUCache<string>(10)
    cache.set('k', 'v1', 1000)

    vi.advanceTimersByTime(900)
    cache.set('k', 'v2', 1000) // 重新计时

    vi.advanceTimersByTime(900)
    expect(cache.get('k')).toBe('v2') // 距离第二次 set 才 900ms
  })

  it('LRUCache 手动 clear 能清掉未过期的条目', () => {
    const cache = new LRUCache<string>(10)
    cache.set('k', 'v', 100000)

    cache.clear()

    expect(cache.size).toBe(0)
    expect(cache.get('k')).toBeNull()
  })
})

describe('T333 - CacheManager TTL 过期边界', () => {
  let manager: CacheManager

  beforeEach(() => {
    manager = new CacheManager()
  })

  afterEach(() => {
    manager.stopCleanup()
  })

  it('TTL 未到期时能取到值', () => {
    manager.set('k', 'v', 1000)
    expect(manager.get<string>('k')).toBe('v')
  })

  it('TTL 过期后取不到值并计入 misses', () => {
    vi.useFakeTimers()
    try {
      manager.set('k', 'v', 1000)
      vi.advanceTimersByTime(1500)

      expect(manager.get<string>('k')).toBeNull()
      expect(manager.getStats().misses).toBe(1)
      expect(manager.getStats().hits).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('TTL 过期后 size 统计同步减少', () => {
    vi.useFakeTimers()
    try {
      manager.set('k', 'v', 1000)
      expect(manager.getStats().size).toBe(1)

      vi.advanceTimersByTime(1500)
      manager.get<string>('k') // 触发过期清理

      expect(manager.getStats().size).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('clear 手动清空所有条目且 size 归零', () => {
    manager.set('a', 1, 100000)
    manager.set('b', 2, 100000)
    expect(manager.getStats().size).toBe(2)

    manager.clear()

    expect(manager.getStats().size).toBe(0)
    expect(manager.get<number>('a')).toBeNull()
    expect(manager.get<number>('b')).toBeNull()
  })

  it('clear 之后命中/未命中统计保留', () => {
    manager.set('k', 'v', 100000)
    manager.get<string>('k')
    manager.get<string>('missing')

    manager.clear()

    const stats = manager.getStats()
    expect(stats.hits).toBe(1)
    expect(stats.misses).toBe(1)
    expect(stats.size).toBe(0)
  })
})

// ============================================================================
// 序列化 / 数据类型往返
// ============================================================================

describe('T333 - 序列化与数据类型往返', () => {
  let manager: CacheManager

  beforeEach(() => {
    manager = new CacheManager()
  })

  afterEach(() => {
    manager.stopCleanup()
  })

  it('嵌套对象往返后深度相等', () => {
    const value = {
      id: 1,
      profile: { name: '张三', tags: ['a', 'b'], meta: { active: true, score: 9.5 } },
      items: [{ x: 1 }, { x: 2 }],
    }
    manager.set('obj', value, 10000)
    expect(manager.get<typeof value>('obj')).toEqual(value)
  })

  it('嵌套数组往返后深度相等', () => {
    const value = [1, [2, [3, [4, 5]]], { a: [6, 7] }]
    manager.set('arr', value, 10000)
    expect(manager.get<typeof value>('arr')).toEqual(value)
  })

  it('空对象和空数组往返', () => {
    manager.set('emptyObj', {}, 10000)
    manager.set('emptyArr', [], 10000)

    expect(manager.get<object>('emptyObj')).toEqual({})
    expect(manager.get<unknown[]>('emptyArr')).toEqual([])
  })

  it('null 值往返', () => {
    manager.set('n', null, 10000)
    // null 与「未命中」共用同一个哨兵，取出来就是 null
    expect(manager.get('n')).toBeNull()
  })

  it('undefined 值按未命中处理，不泄漏 undefined 给调用方', () => {
    manager.set('u', undefined, 10000)

    // 关键：get() 的契约是 T | null，null 是「未命中」哨兵。
    // 如果把 undefined 泄漏出去，消费方（analytics route 的 `cached !== null`
    // 判断）会把它当成命中 → 拿着 undefined 当数据继续跑，永远不回源。
    expect(manager.get('u')).toBeNull()
    expect(manager.getStats().hits).toBe(0)
    expect(manager.getStats().misses).toBe(1)
  })

  it('undefined 条目不占 size 统计（僵尸条目被清掉）', () => {
    manager.set('u', undefined, 10000)
    manager.set('v', 'value', 10000)
    expect(manager.getStats().size).toBe(2)

    manager.get('u')

    expect(manager.getStats().size).toBe(1)
  })

  it('Date 往返保留时间戳', () => {
    const date = new Date('2026-01-15T08:30:00.000Z')
    manager.set('d', date, 10000)

    const retrieved = manager.get<Date>('d')
    expect(retrieved).toBeInstanceOf(Date)
    expect(retrieved?.getTime()).toBe(date.getTime())
  })

  it('正则表达式往返保留 source 和 flags', () => {
    const re = /hello(\d+)world/gi
    manager.set('re', re, 10000)

    const retrieved = manager.get<RegExp>('re')
    expect(retrieved).toBeInstanceOf(RegExp)
    expect(retrieved?.source).toBe(re.source)
    expect(retrieved?.flags).toBe(re.flags)
  })

  it('Map 往返保留键值对', () => {
    const map = new Map([['a', 1], ['b', 2]])
    manager.set('m', map, 10000)

    const retrieved = manager.get<Map<string, number>>('m')
    expect(retrieved).toBeInstanceOf(Map)
    expect(retrieved?.get('a')).toBe(1)
    expect(retrieved?.get('b')).toBe(2)
    expect(retrieved?.size).toBe(2)
  })

  it('Set 往返保留元素', () => {
    const set = new Set(['x', 'y', 'z'])
    manager.set('s', set, 10000)

    const retrieved = manager.get<Set<string>>('s')
    expect(retrieved).toBeInstanceOf(Set)
    expect(retrieved?.has('x')).toBe(true)
    expect(retrieved?.size).toBe(3)
  })

  it('布尔 / 数字 / 字符串原始值往返', () => {
    manager.set('b', true, 10000)
    manager.set('n', 42, 10000)
    manager.set('s', 'hello', 10000)

    expect(manager.get<boolean>('b')).toBe(true)
    expect(manager.get<number>('n')).toBe(42)
    expect(manager.get<string>('s')).toBe('hello')
  })

  it('深层嵌套 10 层往返', () => {
    let deep: unknown = 'leaf'
    for (let i = 0; i < 10; i++) {
      deep = { level: i, child: deep }
    }
    manager.set('deep', deep, 10000)

    // 最外层是最后包的那一层，level = 9；往里依次递减到 0，最内层是 'leaf'
    const retrieved = manager.get<unknown>('deep') as { level: number; child: unknown }
    expect(retrieved.level).toBe(9)
    expect((retrieved.child as { level: number }).level).toBe(8)
  })

  it('LRUCache 也能往返嵌套对象与数组', () => {
    const cache = new LRUCache<unknown>(10)
    const value = { a: { b: [1, 2, { c: 3 }] } }

    cache.set('k', value)
    expect(cache.get('k')).toEqual(value)
  })

  it('LRUCache 的 Map / Set 往返', () => {
    const cache = new LRUCache<unknown>(10)
    cache.set('m', new Map([['k', 'v']]))
    cache.set('s', new Set([1, 2]))

    expect((cache.get('m') as Map<string, string>).get('k')).toBe('v')
    expect((cache.get('s') as Set<number>).has(2)).toBe(true)
  })

  it('createCache 往返复杂对象', () => {
    const cache = createCache<{ n: number }>(60000)
    cache.set('k', { n: 7 })
    expect(cache.get('k')).toEqual({ n: 7 })
  })
})

// ============================================================================
// stats 随操作更新
// ============================================================================

describe('T333 - stats 随操作正确更新', () => {
  let manager: CacheManager

  beforeEach(() => {
    manager = new CacheManager()
  })

  afterEach(() => {
    manager.stopCleanup()
  })

  it('set 增加 size', () => {
    manager.set('a', 1, 10000)
    expect(manager.getStats().size).toBe(1)
    manager.set('b', 2, 10000)
    expect(manager.getStats().size).toBe(2)
  })

  it('覆盖写同一个 key 不增加 size', () => {
    manager.set('a', 1, 10000)
    manager.set('a', 2, 10000)
    expect(manager.getStats().size).toBe(1)
  })

  it('delete 减少 size', () => {
    manager.set('a', 1, 10000)
    manager.set('b', 2, 10000)
    expect(manager.delete('a')).toBe(true)
    expect(manager.getStats().size).toBe(1)
  })

  it('delete 不存在的 key 不改变 size', () => {
    manager.set('a', 1, 10000)
    expect(manager.delete('nope')).toBe(false)
    expect(manager.getStats().size).toBe(1)
  })

  it('命中计入 hits，未命中计入 misses', () => {
    manager.set('a', 1, 10000)
    manager.get<number>('a')
    manager.get<number>('a')
    manager.get<number>('missing')

    const stats = manager.getStats()
    expect(stats.hits).toBe(2)
    expect(stats.misses).toBe(1)
  })

  it('hitRate = hits / (hits + misses)', () => {
    manager.set('a', 1, 10000)
    manager.get<number>('a')
    manager.get<number>('a')
    manager.get<number>('a')
    manager.get<number>('missing')

    expect(manager.getHitRate()).toBeCloseTo(3 / 4, 10)
  })

  it('没有任何操作时 hitRate 为 0', () => {
    expect(manager.getHitRate()).toBe(0)
  })

  it('全命中时 hitRate 为 1', () => {
    manager.set('a', 1, 10000)
    manager.get<number>('a')
    expect(manager.getHitRate()).toBe(1)
  })

  it('getStats 返回副本，改副本不影响原对象', () => {
    manager.set('a', 1, 10000)
    const stats1 = manager.getStats()
    stats1.hits = 999
    stats1.size = 999

    const stats2 = manager.getStats()
    expect(stats2.hits).toBe(0)
    expect(stats2.size).toBe(1)
  })

  it('getOrSet 命中时不重复回源且计入 hits', async () => {
    const fn = vi.fn().mockResolvedValue('fresh')
    manager.set('k', 'cached', 10000)

    const result = await manager.getOrSet('k', fn)

    expect(result).toBe('cached')
    expect(fn).not.toHaveBeenCalled()
    expect(manager.getStats().hits).toBe(1)
  })

  it('getOrSet 未命中时回源并缓存，size 增加', async () => {
    const fn = vi.fn().mockResolvedValue('fresh')

    const result = await manager.getOrSet('k', fn, 10000)

    expect(result).toBe('fresh')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(manager.getStats().size).toBe(1)
    expect(manager.get<string>('k')).toBe('fresh')
  })
})

// ============================================================================
// 并发 / 重入
// ============================================================================

describe('T333 - 并发与重入行为', () => {
  it('LRUCache 并发写入后 size 不超过容量', () => {
    const cache = new LRUCache<number>(10)
    for (let i = 0; i < 100; i++) {
      cache.set(`k${i}`, i)
    }
    expect(cache.size).toBeLessThanOrEqual(10)
  })

  it('LRUCache 交错读写保持数据一致', () => {
    const cache = new LRUCache<string>(10)
    for (let i = 0; i < 50; i++) {
      cache.set('key', `value-${i}`)
      expect(cache.get('key')).toBe(`value-${i}`)
    }
    expect(cache.size).toBe(1)
  })

  it('CacheManager 同步 get/set 在并发调用下不抛异常', () => {
    const manager = new CacheManager()
    try {
      for (let i = 0; i < 200; i++) {
        manager.set(`k${i % 10}`, i, 10000)
        manager.get<number>(`k${i % 10}`)
      }
      expect(manager.getStats().size).toBe(10)
      expect(manager.getStats().hits).toBe(200)
    } finally {
      manager.stopCleanup()
    }
  })

  it('getOrSet 并发调用各自回源，结果一致', async () => {
    const manager = new CacheManager()
    try {
      const fn = vi.fn().mockResolvedValue('value')

      const results = await Promise.all([
        manager.getOrSet('k', fn, 10000),
        manager.getOrSet('k', fn, 10000),
        manager.getOrSet('k', fn, 10000),
      ])

      expect(results).toEqual(['value', 'value', 'value'])
      expect(manager.getStats().size).toBe(1)
    } finally {
      manager.stopCleanup()
    }
  })

  it('getOrSet 回源抛错时错误向上抛出，且不写入缓存', async () => {
    const manager = new CacheManager()
    try {
      const fn = vi.fn().mockRejectedValue(new Error('boom'))

      await expect(manager.getOrSet('k', fn, 10000)).rejects.toThrow('boom')
      expect(manager.getStats().size).toBe(0)
    } finally {
      manager.stopCleanup()
    }
  })

  it('getOrSet 失败后重试可以成功回源', async () => {
    const manager = new CacheManager()
    try {
      const failing = vi.fn().mockRejectedValue(new Error('boom'))
      await expect(manager.getOrSet('k', failing, 10000)).rejects.toThrow('boom')

      const succeeding = vi.fn().mockResolvedValue('ok')
      const result = await manager.getOrSet('k', succeeding, 10000)

      expect(result).toBe('ok')
      expect(succeeding).toHaveBeenCalledTimes(1)
    } finally {
      manager.stopCleanup()
    }
  })
})

// ============================================================================
// 错误处理：容量非法 / key 非法
// ============================================================================

describe('T333 - 错误处理（容量非法 / key 非法）', () => {
  it('LRUCache 接受负容量且不崩溃', () => {
    const cache = new LRUCache<string>(-1)
    expect(() => cache.set('a', '1')).not.toThrow()
    expect(cache.size).toBeLessThanOrEqual(1)
  })

  it('LRUCache 接受非整数容量且不崩溃', () => {
    const cache = new LRUCache<string>(2.7)
    expect(() => cache.set('a', '1')).not.toThrow()
    expect(() => cache.get('a')).not.toThrow()
  })

  it('LRUCache 接受 NaN 容量且不崩溃', () => {
    const cache = new LRUCache<string>(NaN)
    expect(() => cache.set('a', '1')).not.toThrow()
    expect(() => cache.get('a')).not.toThrow()
  })

  it('LRUCache 空字符串 key 可以正常使用', () => {
    const cache = new LRUCache<string>(10)
    cache.set('', 'value')
    expect(cache.get('')).toBe('value')
    expect(cache.has('')).toBe(true)
  })

  it('LRUCache 删除不存在的 key 不抛异常', () => {
    const cache = new LRUCache<string>(10)
    expect(() => cache.delete('nope')).not.toThrow()
    expect(cache.size).toBe(0)
  })

  it('CacheManager 空字符串 key 可以正常使用', () => {
    const manager = new CacheManager()
    try {
      manager.set('', 'value', 10000)
      expect(manager.get<string>('')).toBe('value')
      expect(manager.getStats().size).toBe(1)
    } finally {
      manager.stopCleanup()
    }
  })

  it('CacheManager 删除不存在的 key 返回 false', () => {
    const manager = new CacheManager()
    try {
      expect(manager.delete('nope')).toBe(false)
    } finally {
      manager.stopCleanup()
    }
  })

  it('CacheManager 用超长 key 不抛异常', () => {
    const manager = new CacheManager()
    try {
      const longKey = 'x'.repeat(10000)
      expect(() => manager.set(longKey, 'v', 10000)).not.toThrow()
      expect(manager.get<string>(longKey)).toBe('v')
    } finally {
      manager.stopCleanup()
    }
  })

  it('CacheManager 用含特殊字符的 key 不抛异常', () => {
    const manager = new CacheManager()
    try {
      const weirdKey = 'a:b|c/d\\e"f\'g#h?i'
      manager.set(weirdKey, 'v', 10000)
      expect(manager.get<string>(weirdKey)).toBe('v')
    } finally {
      manager.stopCleanup()
    }
  })

  it('CacheManager.generateKey 生成可预测的组合 key', () => {
    expect(CacheManager.generateKey('prefix', 'a', 1, true)).toBe('prefix:a:1:true')
  })
})

// ============================================================================
// 单例与预设
// ============================================================================

describe('T333 - 单例与 TTL 预设', () => {
  it('getCacheManager 返回同一个单例', () => {
    const a = getCacheManager()
    const b = getCacheManager()
    expect(a).toBe(b)
  })

  it('单例的 stats 在多轮操作后保持自洽', () => {
    const manager = getCacheManager()
    manager.clear()
    const before = manager.getStats()

    manager.set('t333-key', 'v', 10000)
    manager.get<string>('t333-key')
    manager.get<string>('t333-missing')
    manager.delete('t333-key')

    const after = manager.getStats()
    expect(after.size).toBe(0)
    expect(after.hits).toBe(before.hits + 1)
    expect(after.misses).toBe(before.misses + 1)
  })

  it('TTL 预设按预期从短到长排列', () => {
    expect(CachePresets.REALTIME).toBeLessThan(CachePresets.SHORT)
    expect(CachePresets.SHORT).toBeLessThan(CachePresets.MEDIUM)
    expect(CachePresets.MEDIUM).toBeLessThan(CachePresets.LONG)
    expect(CachePresets.LONG).toBeLessThan(CachePresets.VERY_LONG)
  })
})
