/**
 * CacheAside 单测（T610）——不连真实 Redis，用手写 fake + MemoryCacheStore。
 * 覆盖：命中/未命中回源、singleflight、负缓存、TTL 过期、主存故障 fallback、fail-open、抖动、命名空间、主动失效。
 */
import { describe, expect, it, vi } from 'vitest'
import { CacheAside } from '../cache-aside'
import { MemoryCacheStore } from '../memory-store'
import { jitteredTtl } from '../types'
import { createRedisCacheStore } from '../redis-store'
import type { CacheStore } from '../types'

function makeAside(overrides: Partial<ConstructorParameters<typeof CacheAside>[0]> = {}) {
  const fallback = new MemoryCacheStore()
  const cache = new CacheAside({
    store: createRedisCacheStore(undefined), // 未配置 Redis → 主存不可用，走 fallback
    fallback,
    defaultTtlSeconds: 60,
    ...overrides,
  })
  return { cache, fallback }
}

describe('CacheAside.getOrLoad', () => {
  it('未命中时回源一次并回填，第二次命中不再回源', async () => {
    const { cache } = makeAside()
    const loader = vi.fn(async () => ({ id: 1, title: 'hello' }))

    const first = await cache.getOrLoad('article:1', loader)
    const second = await cache.getOrLoad('article:1', loader)

    expect(first).toEqual({ id: 1, title: 'hello' })
    expect(second).toEqual(first)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(cache.getMetrics().hits).toBe(1)
  })

  it('并发未命中时 singleflight 只回源一次', async () => {
    const { cache } = makeAside()
    const loader = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 30))
      return 'hot-value'
    })

    const results = await Promise.all(
      Array.from({ length: 10 }, () => cache.getOrLoad('hot:key', loader)),
    )

    expect(results.every(value => value === 'hot-value')).toBe(true)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(cache.getMetrics().singleflightJoined).toBeGreaterThan(0)
  })

  it('空值默认负缓存：回源 null 后不再重复回源', async () => {
    const { cache } = makeAside()
    const loader = vi.fn(async () => null)

    expect(await cache.getOrLoad('article:404', loader)).toBeNull()
    expect(await cache.getOrLoad('article:404', loader)).toBeNull()

    expect(loader).toHaveBeenCalledTimes(1)
    expect(cache.getMetrics().negativeHits).toBe(1)
  })

  it('cacheNull=false 时 null 不回填、重复回源', async () => {
    const { cache } = makeAside()
    const loader = vi.fn(async () => null)

    await cache.getOrLoad('article:404', loader, { cacheNull: false })
    await cache.getOrLoad('article:404', loader, { cacheNull: false })

    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('loader 抛错时异常透出且不写缓存', async () => {
    const { cache } = makeAside()
    const loader = vi.fn(async () => {
      throw new Error('db down')
    })

    await expect(cache.getOrLoad('article:1', loader)).rejects.toThrow('db down')
    expect(cache.getMetrics().loadErrors).toBe(1)
    expect(await cache.get('article:1')).toBeNull()
  })

  it('TTL 过期后重新回源', async () => {
    const { cache } = makeAside()
    const loader = vi.fn(async () => 'v')

    await cache.getOrLoad('article:1', loader, { ttlSeconds: 1 })
    await cache.getOrLoad('article:1', loader, { ttlSeconds: 1 })
    expect(loader).toHaveBeenCalledTimes(1)

    await new Promise(resolve => setTimeout(resolve, 1100))
    await cache.getOrLoad('article:1', loader, { ttlSeconds: 1 })
    expect(loader).toHaveBeenCalledTimes(2)
  })
})

describe('CacheAside 存储降级', () => {
  it('主存抛错时走 fallback 仍返回回源值（fail-open）', async () => {
    const brokenStore: CacheStore = {
      name: 'broken',
      async isAvailable() {
        return true
      },
      async get() {
        throw new Error('redis down')
      },
      async set() {
        throw new Error('redis down')
      },
      async delete() {
        throw new Error('redis down')
      },
    }
    const { cache } = makeAside({ store: brokenStore })
    const loader = vi.fn(async () => 'from-db')

    expect(await cache.getOrLoad('article:9', loader)).toBe('from-db')
    expect(await cache.getOrLoad('article:9', loader)).toBe('from-db')
    expect(loader).toHaveBeenCalledTimes(1)
    expect(cache.getMetrics().storeErrors).toBeGreaterThan(0)
    expect(cache.getMetrics().fallbackHits).toBeGreaterThan(0)
  })

  it('主存与 fallback 都不可用时仍返回回源值（不抛存储异常）', async () => {
    const brokenStore: CacheStore = {
      name: 'broken',
      async isAvailable() {
        return false
      },
      async get() {
        throw new Error('down')
      },
      async set() {
        throw new Error('down')
      },
      async delete() {
        throw new Error('down')
      },
    }
    const cache = new CacheAside({ store: brokenStore })
    const loader = vi.fn(async () => 'always-db')

    expect(await cache.getOrLoad('article:1', loader)).toBe('always-db')
    expect(await cache.getOrLoad('article:1', loader)).toBe('always-db')
    expect(loader).toHaveBeenCalledTimes(2)
  })
})

describe('invalidate / 命名空间', () => {
  it('invalidate 后重新回源', async () => {
    const { cache } = makeAside()
    const loader = vi.fn(async () => 'v1')

    await cache.getOrLoad('article:1', loader)
    await cache.invalidate('article:1')
    await cache.getOrLoad('article:1', loader)

    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('key 统一加 namespace 前缀', async () => {
    const fallback = new MemoryCacheStore()
    const cache = new CacheAside({
      store: createRedisCacheStore(undefined),
      fallback,
      namespace: '7zi-test',
    })

    await cache.getOrLoad('article:1', async () => 'v')

    expect(await fallback.get('7zi-test:article:1')).toBe(JSON.stringify('v'))
  })
})

describe('jitteredTtl', () => {
  it('结果落在 [ttl*0.9, ttl*1.1] 区间内且为正整数', () => {
    for (const randomValue of [0, 0.25, 0.5, 0.75, 1]) {
      const ttl = jitteredTtl(60, 0.2, () => randomValue)
      expect(Number.isInteger(ttl)).toBe(true)
      expect(ttl).toBeGreaterThanOrEqual(54)
      expect(ttl).toBeLessThanOrEqual(66)
    }
  })

  it('非法 TTL 兜底为 1 秒', () => {
    expect(jitteredTtl(0, 0.2)).toBe(1)
    expect(jitteredTtl(-5, 0.2)).toBe(1)
  })
})

describe('MemoryCacheStore', () => {
  it('超过容量上限时淘汰旧条目', async () => {
    const store = new MemoryCacheStore({ maxEntries: 2 })
    await store.set('a', '1', 60)
    await store.set('b', '2', 60)
    await store.set('c', '3', 60)

    expect(store.size()).toBe(2)
    expect(await store.get('c')).toBe('3')
  })
})
