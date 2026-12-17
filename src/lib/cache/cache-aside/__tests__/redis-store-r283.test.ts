/**
 * R283-B — Redis 存储层直测补齐（cache-aside 侧）
 *
 * 被测（生产代码只读）：
 *   - src/lib/cache/cache-aside/redis-store.ts   （RedisCacheStore / createRedisCacheStore）
 *   - src/lib/cache/cache-aside/index.ts         （createCacheAside 装配）
 *
 * 手法：手写 fake Redis 客户端（不连真实 Redis），全部行为按源码实测结果断言：
 *   - isAvailable()：status 缺失 → true；'ready' → true；'connecting'/'end'/其它 → false
 *   - set() 必��以 ('EX', ttl) 调用，ttl = max(1, floor(ttl))（0.5→1、2.9→2）
 *   - createRedisCacheStore(undefined) → name 'redis-unconfigured'、isAvailable()=false，
 *     get/set/delete **抛错** 'redis client not configured'（源码为抛错而非静默返回）
 *   - createCacheAside()：Redis 未配置 → 主存不可用，读写落到内存 fallback（fail-open）
 *   - createCacheAside(fakeClient)：主存可用，读写直达主存
 */

import { describe, expect, it, vi } from 'vitest'
import { RedisCacheStore, createRedisCacheStore } from '../redis-store'
import type { RedisLikeClient } from '../redis-store'
import { createCacheAside } from '../index'

// ---------------------------------------------------------------------------
// 手写 fake client
// ---------------------------------------------------------------------------

interface FakeRedis extends RedisLikeClient {
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  del: ReturnType<typeof vi.fn>
  ping: ReturnType<typeof vi.fn>
}

function makeFakeClient(overrides: Partial<RedisLikeClient> = {}): FakeRedis {
  const client: FakeRedis = {
    get: vi.fn(async (key: string) => (key === 'hit' ? 'value-hit' : null)),
    set: vi.fn(async () => 'OK'),
    del: vi.fn(async () => 1),
    ping: vi.fn(async () => 'PONG'),
    ...overrides,
  } as FakeRedis
  return client
}

// ---------------------------------------------------------------------------
// RedisCacheStore
// ---------------------------------------------------------------------------

describe('RedisCacheStore.isAvailable', () => {
  it('status 缺失 → 视为可用（true）', async () => {
    const client = makeFakeClient()
    delete (client as { status?: string }).status
    const store = new RedisCacheStore(client)
    await expect(store.isAvailable()).resolves.toBe(true)
  })

  it("status='ready' → 可用（true）", async () => {
    const store = new RedisCacheStore(makeFakeClient({ status: 'ready' }))
    await expect(store.isAvailable()).resolves.toBe(true)
  })

  it.each(['connecting', 'end', 'close', 'reconnecting', 'wait', 'connecting-ish'])(
    "status='%s' → 不可用（false）",
    async (status) => {
      const store = new RedisCacheStore(makeFakeClient({ status }))
      await expect(store.isAvailable()).resolves.toBe(false)
    },
  )

  it('store 名为 redis', () => {
    expect(new RedisCacheStore(makeFakeClient()).name).toBe('redis')
  })
})

describe('RedisCacheStore 读写直传', () => {
  it('get 直通客户端并返回原始字符串', async () => {
    const client = makeFakeClient()
    const store = new RedisCacheStore(client)
    await expect(store.get('hit')).resolves.toBe('value-hit')
    expect(client.get).toHaveBeenCalledTimes(1)
    expect(client.get).toHaveBeenCalledWith('hit')
  })

  it('get 未命中返回 null', async () => {
    const store = new RedisCacheStore(makeFakeClient())
    await expect(store.get('nope')).resolves.toBeNull()
  })

  it('get 透传客户端异常（不吞错）', async () => {
    const client = makeFakeClient({
      get: vi.fn(async () => {
        throw new Error('redis down')
      }),
    } as Partial<RedisLikeClient>)
    const store = new RedisCacheStore(client)
    await expect(store.get('k')).rejects.toThrow('redis down')
  })

  it('set 必须以 (key, value, "EX", ttl) 形式调用', async () => {
    const client = makeFakeClient()
    const store = new RedisCacheStore(client)
    await store.set('k', 'v', 30)
    expect(client.set).toHaveBeenCalledTimes(1)
    expect(client.set).toHaveBeenCalledWith('k', 'v', 'EX', 30)
  })

  it.each([
    [0.5, 1],
    [2.9, 2],
    [0, 1],
    [-5, 1],
    [1, 1],
    [59.99, 59],
  ])('set ttl=%s → 实际写入 ("EX", %i)（向下取整且至少 1）', async (input, expected) => {
    const client = makeFakeClient()
    const store = new RedisCacheStore(client)
    await store.set('k', 'v', input)
    expect(client.set).toHaveBeenCalledWith('k', 'v', 'EX', expected)
  })

  it('delete 直通客户端：del>0 → true', async () => {
    const client = makeFakeClient({ del: vi.fn(async () => 1) } as Partial<RedisLikeClient>)
    const store = new RedisCacheStore(client)
    await expect(store.delete('k')).resolves.toBe(true)
    expect(client.del).toHaveBeenCalledWith('k')
  })

  it('delete 直通客户端：del=0 → false', async () => {
    const client = makeFakeClient({ del: vi.fn(async () => 0) } as Partial<RedisLikeClient>)
    const store = new RedisCacheStore(client)
    await expect(store.delete('k')).resolves.toBe(false)
  })

  it('delete 透传客户端异常', async () => {
    const client = makeFakeClient({
      del: vi.fn(async () => {
        throw new Error('del failed')
      }),
    } as Partial<RedisLikeClient>)
    const store = new RedisCacheStore(client)
    await expect(store.delete('k')).rejects.toThrow('del failed')
  })
})

// ---------------------------------------------------------------------------
// createRedisCacheStore
// ---------------------------------------------------------------------------

describe('createRedisCacheStore', () => {
  it('传入客户端 → 返回 RedisCacheStore 实例，name=redis', () => {
    const store = createRedisCacheStore(makeFakeClient())
    expect(store).toBeInstanceOf(RedisCacheStore)
    expect(store.name).toBe('redis')
  })

  it('传入客户端 → isAvailable 跟随客户端 status', async () => {
    const store = createRedisCacheStore(makeFakeClient({ status: 'connecting' }))
    await expect(store.isAvailable()).resolves.toBe(false)
    const ready = createRedisCacheStore(makeFakeClient({ status: 'ready' }))
    await expect(ready.isAvailable()).resolves.toBe(true)
  })

  it('undefined → name 为 redis-unconfigured 且 isAvailable=false', async () => {
    const store = createRedisCacheStore(undefined)
    expect(store.name).toBe('redis-unconfigured')
    await expect(store.isAvailable()).resolves.toBe(false)
  })

  it('undefined → get/set/delete 均抛错（不是静默返回）', async () => {
    const store = createRedisCacheStore(undefined)
    await expect(store.get('k')).rejects.toThrow('redis client not configured')
    await expect(store.set('k', 'v', 60)).rejects.toThrow('redis client not configured')
    await expect(store.delete('k')).rejects.toThrow('redis client not configured')
  })
})

// ---------------------------------------------------------------------------
// cache-aside/index.ts —— createCacheAside 装配
// ---------------------------------------------------------------------------

/** CacheAside 的 store/fallback 为 private，仅通过结构化类型读取（不改生产代码） */
interface AsideInternals {
  store: { name: string; isAvailable(): Promise<boolean> }
  fallback?: { name: string; get(key: string): Promise<string | null> }
}

function internalsOf(aside: unknown): AsideInternals {
  return aside as AsideInternals
}

describe('createCacheAside 装配', () => {
  it('Redis 未配置 → 主存为 redis-unconfigured 且不可用', async () => {
    const aside = createCacheAside()
    const internals = internalsOf(aside)
    expect(internals.store.name).toBe('redis-unconfigured')
    await expect(internals.store.isAvailable()).resolves.toBe(false)
    expect(internals.fallback?.name).toBe('memory')
  })

  it('Redis 未配置 → 读写落内存 fallback（fail-open），回源只发生一次', async () => {
    const aside = createCacheAside()
    const loader = vi.fn(async () => ({ id: 1 }))

    const first = await aside.getOrLoad('article:1', loader)
    const second = await aside.getOrLoad('article:1', loader)

    expect(first).toEqual({ id: 1 })
    expect(second).toEqual({ id: 1 })
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('Redis 未配置 → 命中写在内存 fallback（namespaced key），主存未写入', async () => {
    const aside = createCacheAside()
    const internals = internalsOf(aside)

    await aside.getOrLoad('article:1', async () => 'v')

    await expect(internals.fallback?.get('7zi:article:1')).resolves.toBe(JSON.stringify('v'))
  })

  it('Redis 未配置 → fallbackHits 指标被累加，storeErrors 为 0（无异常）', async () => {
    const aside = createCacheAside()
    await aside.getOrLoad('article:1', async () => 'v')
    await aside.getOrLoad('article:1', async () => 'v')

    const metrics = aside.getMetrics()
    expect(metrics.fallbackHits).toBeGreaterThan(0)
    expect(metrics.storeErrors).toBe(0)
    expect(metrics.hits).toBe(1)
  })

  it('传入 fake client → 主存可用（name=redis、isAvailable=true）', async () => {
    const client = makeFakeClient({ status: 'ready' })
    const aside = createCacheAside(client)
    const internals = internalsOf(aside)

    expect(internals.store.name).toBe('redis')
    await expect(internals.store.isAvailable()).resolves.toBe(true)
  })

  it('传入 fake client → 写直达主存（EX + 抖动后 TTL），不落 fallback', async () => {
    const client = makeFakeClient({ status: 'ready' })
    const aside = createCacheAside(client)
    const internals = internalsOf(aside)

    await aside.getOrLoad('article:2', async () => 'v2')

    expect(client.set).toHaveBeenCalledTimes(1)
    const [key, value, mode, ttl] = client.set.mock.calls[0] as [string, string, string, number]
    expect(key).toBe('7zi:article:2')
    expect(value).toBe(JSON.stringify('v2'))
    expect(mode).toBe('EX')
    expect(ttl).toBeGreaterThanOrEqual(54)
    expect(ttl).toBeLessThanOrEqual(66)
    // 主存可用 → 不写 fallback
    await expect(internals.fallback?.get('7zi:article:2')).resolves.toBeNull()
  })

  it('传入 fake client → 主存命中时直接返回，不再回源', async () => {
    const client = makeFakeClient({
      status: 'ready',
      get: vi.fn(async () => JSON.stringify({ cached: true })),
    } as Partial<RedisLikeClient>)
    const aside = createCacheAside(client)
    const loader = vi.fn(async () => ({ cached: false }))

    await expect(aside.getOrLoad('article:3', loader)).resolves.toEqual({ cached: true })
    expect(loader).not.toHaveBeenCalled()
    expect(aside.getMetrics().hits).toBe(1)
  })

  it('主存 status 非 ready → 自动降级回内存 fallback（fail-open）', async () => {
    const client = makeFakeClient({ status: 'connecting' })
    const aside = createCacheAside(client)
    const internals = internalsOf(aside)

    const loader = vi.fn(async () => 'fallback-value')
    await expect(aside.getOrLoad('article:4', loader)).resolves.toBe('fallback-value')
    await expect(aside.getOrLoad('article:4', loader)).resolves.toBe('fallback-value')

    expect(loader).toHaveBeenCalledTimes(1)
    expect(client.set).not.toHaveBeenCalled()
    await expect(internals.fallback?.get('7zi:article:4')).resolves.toBe(JSON.stringify('fallback-value'))
  })
})
