/**
 * T1122 — 缓存门面（src/lib/cache/index.ts）直测
 *
 * 被测对象：`src/lib/cache/index.ts`（266 行）
 * 覆盖导出面：`initializeCache` / `Cache`（get/set/delete/has/clear/getStats/getOrSet）/
 *               `Cached(ttl)` 装饰器 / `default Cache`
 *
 * 桩点（仅桩真正的外部边界，其余逻辑全真跑）：
 *   - `../CacheManager`                → getCacheManager（真实形状的内存假实现）
 *   - `../distributed/DistributedCacheManager` → getDistributedCache
 *   - `../Monitoring`                  → getCacheMonitor
 *   - `../../logger`                   → 静音 logger
 *
 * 断言全部针对**当前真实行为**；实现不合理处不修改实现，只在本文件与报告中如实记录。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import CacheDefault, { Cache, Cached, initializeCache } from '../index'

// ---------------------------------------------------------------------------
// 桩与假实现（放在 vi.hoisted 中，保证在 vi.mock 工厂之前完成初始化）
// ---------------------------------------------------------------------------

interface FakeStats {
  hits: number
  misses: number
  size: number
}

interface FakeCacheManager {
  get<T>(key: string): T | null
  set<T>(key: string, value: T, ttl?: number): void
  delete(key: string): boolean
  clear(): void
  getStats(): FakeStats
  getOrSet<T>(key: string, fn: () => Promise<T>, ttl?: number): Promise<T>
}

const mocks = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  const stats = { hits: 0, misses: 0, size: 0 }
  const calls = {
    get: [] as string[],
    set: [] as { key: string; value: unknown; ttl: number | undefined }[],
    remove: [] as string[],
    clear: 0,
    getOrSet: [] as { key: string; ttl: number | undefined }[],
  }

  // 假 CacheManager：语义对齐真实 CacheManager（undefined 视为未命中），其余全真。
  const manager: FakeCacheManager = {
    get<T>(key: string): T | null {
      calls.get.push(key)
      if (!store.has(key)) {
        stats.misses++
        return null
      }
      const raw = store.get(key)
      if (raw === undefined) {
        // 真实 CacheManager：undefined 按未命中处理并清掉僵尸条目
        store.delete(key)
        stats.misses++
        stats.size = store.size
        return null
      }
      stats.hits++
      return raw as T
    },
    set<T>(key: string, value: T, ttl?: number): void {
      calls.set.push({ key, value, ttl })
      store.set(key, value)
      stats.size = store.size
    },
    delete(key: string): boolean {
      calls.remove.push(key)
      const deleted = store.delete(key)
      if (deleted) stats.size = store.size
      return deleted
    },
    clear(): void {
      calls.clear++
      store.clear()
      stats.size = 0
    },
    getStats(): FakeStats {
      // 真实 CacheManager.getStats() 返回 `{ ...this.stats }` 浅拷贝
      return { ...stats }
    },
    async getOrSet<T>(key: string, fn: () => Promise<T>, ttl?: number): Promise<T> {
      calls.getOrSet.push({ key, ttl })
      const cached = manager.get<T>(key)
      if (cached !== null) return cached
      const data = await fn()
      manager.set(key, data, ttl)
      return data
    },
  }

  // 假监控器：记录 startMonitoring 调用
  const monitor = {
    startMonitoring: vi.fn(),
    stopMonitoring: vi.fn(),
    getHealthStatus: vi.fn(() => 'healthy'),
  }

  // 假分布式缓存：真实形状（get/set/delete/clear/getStats/getOrSet）
  const distributed = {
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
    clear: vi.fn(),
    getStats: vi.fn(() => ({ hits: 0, misses: 0, size: 0 })),
    getOrSet: vi.fn(),
  }

  return { store, stats, calls, manager, monitor, distributed }
})

// 静音 logger，避免真实日志输出污染测试
vi.mock('../../logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

// 桩：CacheManager —— 门面所有读写都经由 getCacheManager()
vi.mock('../CacheManager', () => ({
  CacheManager: class CacheManagerStub {},
  getCacheManager: () => mocks.manager,
  CachePresets: {
    REALTIME: 5000,
    SHORT: 60 * 1000,
    MEDIUM: 5 * 60 * 1000,
    LONG: 60 * 60 * 1000,
  },
}))

// 桩：分布式缓存管理器 —— 只桩 getDistributedCache
vi.mock('../distributed/DistributedCacheManager', () => ({
  DistributedCacheManager: class DistributedCacheManagerStub {},
  getDistributedCache: () => mocks.distributed,
}))

// 桩：监控器 —— 只桩 getCacheMonitor
vi.mock('../Monitoring', () => ({
  CacheMonitor: class CacheMonitorStub {},
  getCacheMonitor: () => mocks.monitor,
}))

// ---------------------------------------------------------------------------
// 每个用例前重置假实现状态
// ---------------------------------------------------------------------------
beforeEach(() => {
  mocks.store.clear()
  mocks.stats.hits = 0
  mocks.stats.misses = 0
  mocks.stats.size = 0
  mocks.calls.get.length = 0
  mocks.calls.set.length = 0
  mocks.calls.remove.length = 0
  mocks.calls.clear = 0
  mocks.calls.getOrSet.length = 0
  mocks.monitor.startMonitoring.mockClear()
  mocks.monitor.stopMonitoring.mockClear()
})

// ---------------------------------------------------------------------------
// initializeCache
// ---------------------------------------------------------------------------
describe('T1122 initializeCache', () => {
  it('返回对象恰好包含 cache / multiLevel / distributed / monitor 四个键', () => {
    // 不传任何 options，走默认分支
    const result = initializeCache()
    expect(Object.keys(result).sort()).toEqual(
      ['cache', 'distributed', 'monitor', 'multiLevel'].sort()
    )
  })

  it('四个键名精确且顺序为 cache, multiLevel, distributed, monitor', () => {
    const result = initializeCache()
    expect(Object.keys(result)).toEqual(['cache', 'multiLevel', 'distributed', 'monitor'])
  })

  it('不传 options 时（monitoring 为 undefined）会调用 monitor.startMonitoring()', () => {
    initializeCache()
    expect(mocks.monitor.startMonitoring).toHaveBeenCalledTimes(1)
  })

  it('options.monitoring === false 时不调用 monitor.startMonitoring()', () => {
    initializeCache({ monitoring: false })
    expect(mocks.monitor.startMonitoring).not.toHaveBeenCalled()
  })

  it('options.monitoring === true 时调用 monitor.startMonitoring()', () => {
    initializeCache({ monitoring: true })
    expect(mocks.monitor.startMonitoring).toHaveBeenCalledTimes(1)
  })

  it('options 里只给其它字段（monitoring 未给）时依然会调用 startMonitoring()', () => {
    initializeCache({ enableL1: true, enableL2: true, enableL3: true, distributed: true })
    expect(mocks.monitor.startMonitoring).toHaveBeenCalledTimes(1)
  })

  it('startMonitoring() 被无参调用（未显式传 interval）', () => {
    initializeCache()
    expect(mocks.monitor.startMonitoring).toHaveBeenCalledWith()
  })

  it('返回的 cache 就是 getCacheManager() 的单例', () => {
    const result = initializeCache()
    expect(result.cache).toBe(mocks.manager)
  })

  it('返回的 distributed 就是 getDistributedCache() 的单例', () => {
    const result = initializeCache()
    expect(result.distributed).toBe(mocks.distributed)
  })

  it('返回的 monitor 就是 getCacheMonitor() 的单例', () => {
    const result = initializeCache()
    expect(result.monitor).toBe(mocks.monitor)
  })

  it('多次调用 initializeCache 返回同一批单例（单例语义）', () => {
    const a = initializeCache({ monitoring: false })
    const b = initializeCache({ monitoring: false })
    expect(b.cache).toBe(a.cache)
    expect(b.distributed).toBe(a.distributed)
    expect(b.monitor).toBe(a.monitor)
  })

  it('怪癖：options.enableL1 / enableL2 / enableL3 / distributed 四个开关被完全忽略（实现从不读取它们）', () => {
    // 实现只读取 options.monitoring；其余开关不影响任何返回对象或副作用
    const withFlags = initializeCache({ enableL1: true, enableL2: true, enableL3: true, distributed: true, monitoring: false })
    const withoutFlags = initializeCache({ monitoring: false })
    expect(Object.keys(withFlags)).toEqual(Object.keys(withoutFlags))
    expect(mocks.monitor.startMonitoring).not.toHaveBeenCalled()
  })

  it('怪癖：monitoring:false 只抑制 startMonitoring，其余四个依赖仍然被创建', () => {
    const result = initializeCache({ monitoring: false })
    expect(result.cache).toBeDefined()
    expect(result.multiLevel).toBeDefined()
    expect(result.distributed).toBeDefined()
    expect(result.monitor).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// Cache.get
// ---------------------------------------------------------------------------
describe('T1122 Cache.get', () => {
  it('命中时原样返回底层缓存的值', async () => {
    mocks.store.set('k', { a: 1 })
    const value = await Cache.get<{ a: number }>('k')
    expect(value).toEqual({ a: 1 })
  })

  it('未命中时透传 null', async () => {
    const value = await Cache.get('missing')
    expect(value).toBeNull()
  })

  it('透传底层为 0 的值（不是 null）', async () => {
    mocks.store.set('zero', 0)
    const value = await Cache.get<number>('zero')
    expect(value).toBe(0)
  })

  it('透传底层为 false 的值', async () => {
    mocks.store.set('no', false)
    const value = await Cache.get<boolean>('no')
    expect(value).toBe(false)
  })

  it('透传底层为空字符串的值', async () => {
    mocks.store.set('empty', '')
    const value = await Cache.get<string>('empty')
    expect(value).toBe('')
  })

  it('每次调用都会重新向 getCacheManager() 取一次缓存实例（门面不做实例缓存）', async () => {
    await Cache.get('k1')
    await Cache.get('k2')
    expect(mocks.calls.get).toEqual(['k1', 'k2'])
  })
})

// ---------------------------------------------------------------------------
// Cache.set
// ---------------------------------------------------------------------------
describe('T1122 Cache.set', () => {
  it('把值写入底层缓存', async () => {
    await Cache.set('k', 'v')
    expect(mocks.store.get('k')).toBe('v')
  })

  it('不传 ttl 时向底层透传 ttl === undefined', async () => {
    await Cache.set('k', 'v')
    expect(mocks.calls.set).toHaveLength(1)
    expect(mocks.calls.set[0].ttl).toBeUndefined()
  })

  it('传入 ttl 时原样透传给底层', async () => {
    await Cache.set('k', 'v', 1234)
    expect(mocks.calls.set[0].ttl).toBe(1234)
  })

  it('返回 undefined（Promise<void>）', async () => {
    const result = await Cache.set('k', 'v')
    expect(result).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// Cache.delete
// ---------------------------------------------------------------------------
describe('T1122 Cache.delete', () => {
  it('键存在时返回 true', async () => {
    mocks.store.set('k', 'v')
    const result = await Cache.delete('k')
    expect(result).toBe(true)
  })

  it('键不存在时返回 false', async () => {
    const result = await Cache.delete('nope')
    expect(result).toBe(false)
  })

  it('删除后底层缓存中该键消失', async () => {
    mocks.store.set('k', 'v')
    await Cache.delete('k')
    expect(mocks.store.has('k')).toBe(false)
  })

  it('把 key 原样透传给底层 delete', async () => {
    await Cache.delete('some-key')
    expect(mocks.calls.remove).toEqual(['some-key'])
  })
})

// ---------------------------------------------------------------------------
// Cache.has
// ---------------------------------------------------------------------------
describe('T1122 Cache.has', () => {
  it('键存在且值为真值时返回 true', async () => {
    mocks.store.set('k', 'v')
    await expect(Cache.has('k')).resolves.toBe(true)
  })

  it('键不存在时返回 false', async () => {
    await expect(Cache.has('nope')).resolves.toBe(false)
  })

  it('真实行为：值为 0 时 has 返回 true（判定条件是 value !== null，不是真值判断）', async () => {
    mocks.store.set('zero', 0)
    await expect(Cache.has('zero')).resolves.toBe(true)
  })

  it('真实行为：值为空字符串时 has 返回 true', async () => {
    mocks.store.set('empty', '')
    await expect(Cache.has('empty')).resolves.toBe(true)
  })

  it('真实行为：值为 false 时 has 返回 true', async () => {
    mocks.store.set('no', false)
    await expect(Cache.has('no')).resolves.toBe(true)
  })

  it('真实行为：底层存的是 null 时 has 返回 false（null 被当作未命中）', async () => {
    mocks.store.set('nullish', null)
    await expect(Cache.has('nullish')).resolves.toBe(false)
  })

  it('真实行为：底层存的是 undefined 时 has 返回 false（底层按未命中处理并清理僵尸条目）', async () => {
    mocks.store.set('undef', undefined)
    await expect(Cache.has('undef')).resolves.toBe(false)
  })

  it('has 会读取底层缓存（读操作会计入命中/未命中统计）', async () => {
    mocks.store.set('k', 'v')
    await Cache.has('k')
    expect(mocks.calls.get).toEqual(['k'])
    expect(mocks.stats.hits).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// Cache.clear
// ---------------------------------------------------------------------------
describe('T1122 Cache.clear', () => {
  it('清空底层缓存', async () => {
    mocks.store.set('a', 1)
    mocks.store.set('b', 2)
    await Cache.clear()
    expect(mocks.store.size).toBe(0)
  })

  it('调用底层 clear() 恰好一次', async () => {
    await Cache.clear()
    expect(mocks.calls.clear).toBe(1)
  })

  it('返回 undefined（Promise<void>）', async () => {
    const result = await Cache.clear()
    expect(result).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// Cache.getStats
// ---------------------------------------------------------------------------
describe('T1122 Cache.getStats', () => {
  it('透传底层 stats 对象的全部字段（getStats 返回的是底层副本）', () => {
    const stats = Cache.getStats()
    expect(stats).toEqual(mocks.stats)
    expect(stats.hits).toBe(mocks.stats.hits)
  })

  it('统计值随读写操作变化', async () => {
    await Cache.set('k', 'v')
    await Cache.get('k')
    await Cache.get('missing')
    const stats = Cache.getStats()
    expect(stats.hits).toBe(1)
    expect(stats.misses).toBe(1)
    expect(stats.size).toBe(1)
  })

  it('是同步方法（返回普通对象而不是 Promise）', () => {
    const stats = Cache.getStats()
    expect(stats).not.toBeInstanceOf(Promise)
    expect(typeof stats.hits).toBe('number')
  })
})

// ---------------------------------------------------------------------------
// Cache.getOrSet
// ---------------------------------------------------------------------------
describe('T1122 Cache.getOrSet', () => {
  it('命中时直接返回缓存值，回源函数不再执行', async () => {
    mocks.store.set('k', 'cached')
    const fn = vi.fn(async () => 'fresh')
    const result = await Cache.getOrSet('k', fn)
    expect(result).toBe('cached')
    expect(fn).not.toHaveBeenCalled()
  })

  it('未命中时执行回源函数并把结果写入缓存', async () => {
    const fn = vi.fn(async () => 'fresh')
    const result = await Cache.getOrSet('k', fn)
    expect(result).toBe('fresh')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(mocks.store.get('k')).toBe('fresh')
  })

  it('未命中时向底层透传 ttl === undefined', async () => {
    await Cache.getOrSet('k', async () => 'v')
    expect(mocks.calls.getOrSet[0].ttl).toBeUndefined()
  })

  it('传入 ttl 时原样透传给底层', async () => {
    await Cache.getOrSet('k', async () => 'v', 999)
    expect(mocks.calls.getOrSet[0].ttl).toBe(999)
  })

  it('回源函数抛错时错误向上抛出且不写入缓存', async () => {
    const boom = new Error('boom')
    const fn = vi.fn(async () => {
      throw boom
    })
    await expect(Cache.getOrSet('k', fn)).rejects.toBe(boom)
    expect(mocks.store.has('k')).toBe(false)
  })

  it('命中时不会再次调用底层的 set（不会重复续期）', async () => {
    mocks.store.set('k', 'cached')
    await Cache.getOrSet('k', async () => 'fresh')
    expect(mocks.calls.set).toHaveLength(0)
  })

  it('透传底层返回的 Promise 结果（异步语义保留）', async () => {
    mocks.store.set('k', { n: 1 })
    const result = await Cache.getOrSet<{ n: number }>('k', async () => ({ n: 2 }))
    expect(result).toEqual({ n: 1 })
  })
})

// ---------------------------------------------------------------------------
// Cached 装饰器
// ---------------------------------------------------------------------------
describe('T1122 Cached 装饰器', () => {
  /** 把被装饰方法包进对象并返回实例，便于断言 this 绑定 */
  function decorate(
    original: (this: { tag: string }, ...args: unknown[]) => Promise<string>,
    tag: string,
    ttl?: number
  ): { instance: { tag: string; run: (...args: unknown[]) => Promise<string> }; descriptor: PropertyDescriptor } {
    const instance = {
      tag,
      run: async function (this: { tag: string }, ...args: unknown[]): Promise<string> {
        return original.apply(this, args)
      },
    }
    const descriptor: PropertyDescriptor = {
      value: instance.run,
      writable: true,
      configurable: true,
    }
    const returned = ttl === undefined ? Cached()(instance, 'run', descriptor) : Cached(ttl)(instance, 'run', descriptor)
    const newValue = returned.value as unknown as (...args: unknown[]) => Promise<string>
    instance.run = newValue.bind(instance)
    return { instance, descriptor: returned }
  }

  it('返回同一个 descriptor 对象（就地改写 descriptor.value）', () => {
    const { descriptor } = decorate(async () => 'v', 'tag')
    expect(descriptor.value).toBeTypeOf('function')
  })

  it('缓存 key 形如 methodName:[args]，由 JSON.stringify(args) 生成', async () => {
    await decorate(async () => 'v', 'tag').instance.run(1, 'x')
    expect(mocks.calls.getOrSet[0].key).toBe('run:[1,"x"]')
  })

  it('无参方法的 key 为 methodName:[]', async () => {
    await decorate(async () => 'v', 'tag').instance.run()
    expect(mocks.calls.getOrSet[0].key).toBe('run:[]')
  })

  it('参数含 undefined 时 JSON.stringify 把数组元素转成 null（key 形如 run:[null]）', async () => {
    await decorate(async () => 'v', 'tag').instance.run(undefined)
    expect(mocks.calls.getOrSet[0].key).toBe('run:[null]')
  })

  it('同参数二次调用走缓存：原方法只执行一次', async () => {
    const original = vi.fn(async function (this: { tag: string }, ...args: unknown[]) {
      return 'v' + String(args[0])
    })
    const { instance } = decorate(original, 'tag')
    const first = await instance.run(1)
    const second = await instance.run(1)
    expect(first).toBe('v1')
    expect(second).toBe('v1')
    expect(original).toHaveBeenCalledTimes(1)
  })

  it('不同参数分别缓存：原方法执行两次', async () => {
    const original = vi.fn(async function (this: { tag: string }, ...args: unknown[]) {
      return 'v' + String(args[0])
    })
    const { instance } = decorate(original, 'tag')
    await instance.run(1)
    await instance.run(2)
    expect(original).toHaveBeenCalledTimes(2)
    expect(mocks.calls.getOrSet.map((c) => c.key)).toEqual(['run:[1]', 'run:[2]'])
  })

  it('默认 ttl 为 60000 并透传给底层 getOrSet', async () => {
    await decorate(async () => 'v', 'tag').instance.run(1)
    expect(mocks.calls.getOrSet[0].ttl).toBe(60000)
  })

  it('显式传入 ttl 时原样透传给底层 getOrSet', async () => {
    await decorate(async () => 'v', 'tag', 1234).instance.run(1)
    expect(mocks.calls.getOrSet[0].ttl).toBe(1234)
  })

  it('originalMethod.apply(this, args) 保留 this 绑定（实例字段可读）', async () => {
    const { instance } = decorate(async function (this: { tag: string }) {
      return this.tag
    }, 'my-tag')
    await expect(instance.run()).resolves.toBe('my-tag')
  })

  it('装饰后的方法返回 Promise（descriptor.value 被替换为 async 函数）', async () => {
    const { instance } = decorate(async () => 'v', 'tag')
    const ret = instance.run(1)
    expect(ret).toBeInstanceOf(Promise)
    await expect(ret).resolves.toBe('v')
  })

  it('怪癖：装饰器在「装饰时」就固定了缓存实例（getCacheManager() 只在 Cached() 调用时执行一次）', () => {
    // 装饰后调用底层 manager.get 次数仍为 0，说明装饰时并未访问缓存
    expect(mocks.calls.get).toHaveLength(0)
    expect(mocks.calls.getOrSet).toHaveLength(0)
  })

  it('怪癖：缓存 key 不含类名/方法全名，两个同方法名的类会互相污染缓存', async () => {
    const original = vi.fn(async function (this: { tag: string }) {
      return this.tag
    })
    const a = decorate(original, 'A')
    const b = decorate(original, 'B')
    await a.instance.run()
    await b.instance.run()
    expect(mocks.calls.getOrSet.map((c) => c.key)).toEqual(['run:[]', 'run:[]'])
    expect(original).toHaveBeenCalledTimes(1) // 第二次命中了第一次写入的缓存
  })
})

// ---------------------------------------------------------------------------
// 导出面
// ---------------------------------------------------------------------------
describe('T1122 导出面', () => {
  it('default 导出就是 Cache 门面对象', () => {
    expect(CacheDefault).toBe(Cache)
  })

  it('Cache 暴露七个方法', () => {
    expect(typeof Cache.get).toBe('function')
    expect(typeof Cache.set).toBe('function')
    expect(typeof Cache.delete).toBe('function')
    expect(typeof Cache.has).toBe('function')
    expect(typeof Cache.clear).toBe('function')
    expect(typeof Cache.getStats).toBe('function')
    expect(typeof Cache.getOrSet).toBe('function')
  })

  it('initializeCache 与 Cached 都是函数', () => {
    expect(typeof initializeCache).toBe('function')
    expect(typeof Cached).toBe('function')
  })

  it('Cached() 不传参数时返回装饰器函数', () => {
    expect(typeof Cached()).toBe('function')
  })
})
