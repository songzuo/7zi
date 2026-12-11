/**
 * RateLimitStorage 单元测试
 *
 * 被测对象：src/lib/rate-limit/storage.ts
 * 此前无任何测试文件直接引用该模块（仓内 limit 相关测试均覆盖
 * algorithms/token-bucket、sliding-window 与 rate-limiter 本身）。
 *
 * 策略：mock ioredis 边界为内存版假 Redis，只验证本类自身的
 * 本地缓存 / 键前缀 / 批量合并 / 健康检查逻辑，不改业务代码。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

/** 内存假 Redis（每实例一份 store 由 hoisted Map 共享，便于断言） */
const hoisted = vi.hoisted(() => {
  const store = new Map<string, string>()
  const instances: Array<Record<string, unknown>> = []
  const ctorArgs: unknown[] = []
  return { store, instances, ctorArgs }
})

vi.mock('ioredis', () => {
  class FakeRedis {
    getStats: Record<string, unknown>
    constructor(...args: unknown[]) {
      hoisted.ctorArgs.push(args)
      const self = this as unknown as Record<string, unknown>
      const mk = (fn: (...a: unknown[]) => unknown) => vi.fn(fn)
      self.get = mk(async (k: string) => hoisted.store.get(k) ?? null)
      self.set = mk(async (k: string, v: string) => {
        hoisted.store.set(k, v)
        return 'OK'
      })
      self.del = mk(async (k: string) => (hoisted.store.delete(k) ? 1 : 0))
      self.mget = mk(async (...ks: string[]) => ks.map(k => hoisted.store.get(k) ?? null))
      self.eval = mk(async () => 'EVAL_OK')
      self.ping = mk(async () => 'PONG')
      self.quit = mk(async () => 'OK')
      self.on = mk(() => this)
      hoisted.instances.push(self)
    }
  }
  return { default: FakeRedis, Redis: FakeRedis }
})

import { RateLimitStorage } from '../storage'

function lastRedis(): Record<string, ReturnType<typeof vi.fn>> {
  return hoisted.instances[hoisted.instances.length - 1] as never
}

beforeEach(() => {
  hoisted.store.clear()
  hoisted.instances.length = 0
  hoisted.ctorArgs.length = 0
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('RateLimitStorage 构造与键前缀', () => {
  it('默认键前缀为 ratelimit，前缀可读写', () => {
    const s = new RateLimitStorage()
    expect(s.getKeyPrefix()).toBe('ratelimit')
    s.setKeyPrefix('rl:v2')
    expect(s.getKeyPrefix()).toBe('rl:v2')
  })

  it('自定义 keyPrefix 生效', () => {
    const s = new RateLimitStorage({ keyPrefix: 'myapp' })
    expect(s.getKeyPrefix()).toBe('myapp')
  })

  it('getClient 返回所持 Redis 实例', () => {
    const s = new RateLimitStorage()
    expect(s.getClient()).toBeDefined()
    expect(lastRedis()).toBe(s.getClient())
  })

  it('传入 url 时以 url 形式构造 Redis', () => {
    new RateLimitStorage({ url: 'redis://localhost:6380/2' })
    expect(hoisted.ctorArgs[0]?.[0]).toBe('redis://localhost:6380/2')
  })

  it('未传 url 时以 host/port 对象构造，默认 localhost:6379', () => {
    new RateLimitStorage()
    const opts = hoisted.ctorArgs[0]?.[0] as Record<string, unknown>
    expect(opts.host).toBe('localhost')
    expect(opts.port).toBe(6379)
  })
})

describe('RateLimitStorage getWithCache / setWithCache', () => {
  it('未命中时从 Redis 按前缀键读取并回填本地缓存', async () => {
    hoisted.store.set('ratelimit:k1', 'v1')
    const s = new RateLimitStorage()
    await expect(s.getWithCache('k1')).resolves.toBe('v1')
    expect(lastRedis().get).toHaveBeenCalledWith('ratelimit:k1')
    // 第二次命中本地缓存，不再打 Redis
    await s.getWithCache('k1')
    expect(lastRedis().get).toHaveBeenCalledTimes(1)
  })

  it('Redis 无值返回 null 且不写入本地缓存（下次仍查 Redis）', async () => {
    const s = new RateLimitStorage()
    await expect(s.getWithCache('missing')).resolves.toBeNull()
    await s.getWithCache('missing')
    expect(lastRedis().get).toHaveBeenCalledTimes(2)
  })

  it('本地缓存过期后重新从 Redis 读取最新值', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const s = new RateLimitStorage({ localCacheTTL: 1000 })
    await s.setWithCache('k', 'old')
    hoisted.store.set('ratelimit:k', 'new')
    await expect(s.getWithCache('k')).resolves.toBe('old')
    vi.setSystemTime(1_000_000 + 1001)
    await expect(s.getWithCache('k')).resolves.toBe('new')
  })

  it('setWithCache 带 ttl 时透传 EX，写入后本地缓存可直接命中', async () => {
    const s = new RateLimitStorage()
    await s.setWithCache('k', 'v', 60)
    expect(lastRedis().set).toHaveBeenCalledWith('ratelimit:k', 'v', 'EX', 60)
    await expect(s.getWithCache('k')).resolves.toBe('v')
    expect(lastRedis().get).not.toHaveBeenCalled()
  })

  it('setWithCache 不带 ttl 时不透传 EX', async () => {
    const s = new RateLimitStorage()
    await s.setWithCache('k', 'v')
    expect(lastRedis().set).toHaveBeenCalledWith('ratelimit:k', 'v')
  })

  it('自定义前缀同时作用于 set 与 get 的 Redis 键', async () => {
    const s = new RateLimitStorage({ keyPrefix: 'app' })
    await s.setWithCache('x', '1')
    expect(hoisted.store.get('app:x')).toBe('1')
    s.clearLocalCache()
    await expect(s.getWithCache('x')).resolves.toBe('1')
    expect(lastRedis().get).toHaveBeenCalledWith('app:x')
  })
})

describe('RateLimitStorage del / clearLocalCache / close', () => {
  it('del 同时删除 Redis 键与本地缓存', async () => {
    const s = new RateLimitStorage()
    await s.setWithCache('k', 'v')
    await s.del('k')
    expect(lastRedis().del).toHaveBeenCalledWith('ratelimit:k')
    expect(hoisted.store.has('ratelimit:k')).toBe(false)
    // 本地缓存已清：再次 get 须回源 Redis（返回 null）
    await expect(s.getWithCache('k')).resolves.toBeNull()
    expect(lastRedis().get).toHaveBeenCalledTimes(1)
  })

  it('clearLocalCache 后 get 重新回源', async () => {
    const s = new RateLimitStorage()
    await s.setWithCache('k', 'v')
    s.clearLocalCache()
    await s.getWithCache('k')
    expect(lastRedis().get).toHaveBeenCalledTimes(1)
  })

  it('close 调用 quit 并清空本地缓存', async () => {
    const s = new RateLimitStorage()
    await s.setWithCache('k', 'v')
    await s.close()
    expect(lastRedis().quit).toHaveBeenCalledTimes(1)
    const stats = await s.getStats()
    expect(stats.localCacheSize).toBe(0)
  })
})

describe('RateLimitStorage mgetWithCache', () => {
  it('全部命中本地缓存时不调用 Redis mget', async () => {
    const s = new RateLimitStorage()
    await s.setWithCache('a', '1')
    await s.setWithCache('b', '2')
    await expect(s.mgetWithCache(['a', 'b'])).resolves.toEqual(['1', '2'])
    expect(lastRedis().mget).not.toHaveBeenCalled()
  })

  it('部分命中时只批量请求未命中键并按原序合并', async () => {
    hoisted.store.set('ratelimit:b', 'B')
    const s = new RateLimitStorage()
    await s.setWithCache('a', 'A')
    await expect(s.mgetWithCache(['a', 'b', 'c'])).resolves.toEqual(['A', 'B', null])
    expect(lastRedis().mget).toHaveBeenCalledWith('ratelimit:b', 'ratelimit:c')
  })

  it('回源命中的值写入本地缓存，null 不写', async () => {
    hoisted.store.set('ratelimit:b', 'B')
    const s = new RateLimitStorage()
    await s.mgetWithCache(['b', 'c'])
    expect(lastRedis().get).not.toHaveBeenCalled()
    await expect(s.getWithCache('b')).resolves.toBe('B')
    await s.getWithCache('c')
    expect(lastRedis().get).toHaveBeenCalledWith('ratelimit:c')
  })

  it('空数组返回空数组且不调用 Redis', async () => {
    const s = new RateLimitStorage()
    await expect(s.mgetWithCache([])).resolves.toEqual([])
    expect(lastRedis().mget).not.toHaveBeenCalled()
  })
})

describe('RateLimitStorage eval / evalWithPrefix', () => {
  it('eval 透传脚本、键数与参数', async () => {
    const s = new RateLimitStorage()
    await expect(s.eval('return 1', 2, 'x', 'y', 3)).resolves.toBe('EVAL_OK')
    expect(lastRedis().eval).toHaveBeenCalledWith('return 1', 2, 'x', 'y', 3)
  })

  it('evalWithPrefix 给每个键加前缀并以键数打头', async () => {
    const s = new RateLimitStorage({ keyPrefix: 'p' })
    await s.evalWithPrefix('s', ['k1', 'k2'], ['arg'])
    expect(lastRedis().eval).toHaveBeenCalledWith('s', 2, 'p:k1', 'p:k2', 'arg')
  })
})

describe('RateLimitStorage healthCheck / getStats', () => {
  it('ping 成功时健康检查为 true', async () => {
    const s = new RateLimitStorage()
    await expect(s.healthCheck()).resolves.toBe(true)
    expect(lastRedis().ping).toHaveBeenCalledTimes(1)
  })

  it('ping 抛错时健康检查为 false 且不向外抛', async () => {
    const s = new RateLimitStorage()
    lastRedis().ping.mockRejectedValueOnce(new Error('boom'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(s.healthCheck()).resolves.toBe(false)
    expect(spy).toHaveBeenCalled()
  })

  it('getStats 返回连接状态、本地缓存条数与内存用量', async () => {
    const s = new RateLimitStorage()
    await s.setWithCache('a', '1')
    await s.setWithCache('b', '2')
    const stats = await s.getStats()
    expect(stats.redisConnected).toBe(true)
    expect(stats.localCacheSize).toBe(2)
    expect(stats.memoryUsage).toBeDefined()
    expect(typeof stats.memoryUsage.rss).toBe('number')
  })
})
