/**
 * T661 新增覆盖（rate-limit 域）：storage-factory / event-logger / status
 * - storage-factory 之前零测试：getStorageType/getStorageStatus/shouldUseRedis/withFallback + 可用性缓存（fake timers）
 * - event-logger 之前零测试：store/get（时间过滤+排序）/坏 JSON 跳过/stats/cleanup/top offenders
 * - status.ts：窗口计数、耗尽、token-bucket 分支
 * 时间用 fake timers；Redis 只是外部边界，用内存假客户端mock；被测逻辑真实引用生产实现。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const h = vi.hoisted(() => ({
  store: new Map<string, string>(),
  calls: [] as string[],
  redisAvailable: true,
}))

vi.mock('@/lib/redis/client', () => ({
  getRedisClient: () => ({
    setex: vi.fn(async (key: string, _ttl: number, val: string) => {
      h.store.set(key, val)
      return 'OK'
    }),
    keys: vi.fn(async () => [...h.store.keys()]),
    get: vi.fn(async (key: string) => h.store.get(key) ?? null),
    del: vi.fn(async (key: string) => (h.store.delete(key) ? 1 : 0)),
  }),
  isRedisAvailable: vi.fn(async () => {
    h.calls.push('isRedisAvailable')
    return h.redisAvailable
  }),
  redisCommand: vi.fn(async (fn: () => Promise<unknown>, fallback: unknown) => {
    try {
      return await fn()
    } catch {
      return fallback
    }
  }),
}))

import {
  getStorageType,
  getStorageStatus,
  shouldUseRedis,
  withFallback,
  getCachedRedisAvailability,
  clearRedisAvailabilityCache,
  getMemoryStorage,
} from '../storage-factory'
import {
  storeRateLimitEvent,
  getRateLimitEvents,
  getRateLimitStats,
  cleanupOldRateLimitEvents,
  getTopOffenders,
  type RateLimitEvent,
} from '../event-logger'
import { getRateLimitStatus } from '../status'
import { checkTokenBucket } from '../token-bucket'
import { checkSlidingWindow } from '../sliding-window'
import { getMemoryStore } from '../memory-store'

const ENV_KEYS = ['ENABLE_REDIS_RATE_LIMIT', 'REDIS_URL', 'REDIS_HOST'] as const

function mkEvent(over: Partial<RateLimitEvent> = {}): RateLimitEvent {
  return {
    timestamp: Date.now(),
    identifier: 'user:1',
    path: '/api/x',
    exceeded: false,
    algorithm: 'sliding-window',
    ipAddress: '1.2.3.4',
    result: { allowed: true, remaining: 9 } as never,
    ...over,
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-09T00:00:00.000Z'))
  h.store.clear()
  h.calls.length = 0
  h.redisAvailable = true
  clearRedisAvailabilityCache()
  for (const k of ENV_KEYS) delete process.env[k]
})

afterEach(() => {
  vi.useRealTimers()
  for (const k of ENV_KEYS) delete process.env[k]
})

describe('storage-factory: shouldUseRedis 环境门控', () => {
  it('无任何环境变量时不走 Redis', () => {
    expect(shouldUseRedis()).toBe(false)
  })

  it('ENABLE_REDIS_RATE_LIMIT=true 且有 REDIS_URL 时走 Redis', () => {
    process.env.ENABLE_REDIS_RATE_LIMIT = 'true'
    process.env.REDIS_URL = 'redis://localhost:6379'
    expect(shouldUseRedis()).toBe(true)
    expect(shouldUseRedis({ forceMemory: true })).toBe(false)
  })

  it('只开开关但没有 REDIS_URL/REDIS_HOST 时不走 Redis；REDIS_HOST 也可以', () => {
    process.env.ENABLE_REDIS_RATE_LIMIT = 'true'
    expect(shouldUseRedis()).toBe(false)
    process.env.REDIS_HOST = 'localhost'
    expect(shouldUseRedis()).toBe(true)
  })
})

describe('storage-factory: getStorageType / getStorageStatus', () => {
  it('forceMemory 时短路为 memory 且不查 Redis 可用性', async () => {
    expect(await getStorageType({ forceMemory: true })).toBe('memory')
    expect(h.calls.filter(c => c === 'isRedisAvailable')).toHaveLength(0)
  })

  it('Redis 可用返回 redis，不可用回落 memory', async () => {
    expect(await getStorageType()).toBe('redis')
    h.redisAvailable = false
    expect(await getStorageType()).toBe('memory')
  })

  it('getStorageStatus：failOpen 默认 true，显式 false 为 false', async () => {
    expect(await getStorageStatus()).toMatchObject({ type: 'redis', redisAvailable: true, failOpen: true })
    expect((await getStorageStatus({ failOpen: false })).failOpen).toBe(false)
    expect(getMemoryStorage()).toBe(getMemoryStore())
  })
})

describe('storage-factory: getCachedRedisAvailability 5 秒缓存', () => {
  it('TTL 内复用缓存不再调 isRedisAvailable，过期后重新探测', async () => {
    expect(await getCachedRedisAvailability()).toBe(true)
    h.redisAvailable = false
    expect(await getCachedRedisAvailability()).toBe(true) // 仍是缓存值
    expect(h.calls.filter(c => c === 'isRedisAvailable')).toHaveLength(1)

    vi.advanceTimersByTime(5001)
    expect(await getCachedRedisAvailability()).toBe(false)
    expect(h.calls.filter(c => c === 'isRedisAvailable')).toHaveLength(2)
  })

  it('clearRedisAvailabilityCache 后立即重新探测', async () => {
    await getCachedRedisAvailability()
    h.redisAvailable = false
    clearRedisAvailabilityCache()
    expect(await getCachedRedisAvailability()).toBe(false)
  })
})

describe('storage-factory: withFallback', () => {
  const okRedis = async () => 'redis-result'
  const okMemory = async () => 'memory-result'
  const failRedis = async () => {
    throw new Error('redis down')
  }

  it('未启用 Redis 时直接走内存', async () => {
    expect(await withFallback(okRedis, okMemory)).toBe('memory-result')
  })

  it('启用且可用时走 Redis 成功路径', async () => {
    process.env.ENABLE_REDIS_RATE_LIMIT = 'true'
    process.env.REDIS_URL = 'redis://localhost:6379'
    expect(await withFallback(okRedis, okMemory)).toBe('redis-result')
  })

  it('Redis 操作抛错且 fail-open（默认）时回落内存', async () => {
    process.env.ENABLE_REDIS_RATE_LIMIT = 'true'
    process.env.REDIS_URL = 'redis://localhost:6379'
    expect(await withFallback(failRedis, okMemory)).toBe('memory-result')
  })

  it('failOpen=false 时 Redis 抛错直接上抛', async () => {
    process.env.ENABLE_REDIS_RATE_LIMIT = 'true'
    process.env.REDIS_URL = 'redis://localhost:6379'
    await expect(withFallback(failRedis, okMemory, { failOpen: false })).rejects.toThrow('redis down')
  })

  it('启用 Redis 但不可用时走内存', async () => {
    process.env.ENABLE_REDIS_RATE_LIMIT = 'true'
    process.env.REDIS_URL = 'redis://localhost:6379'
    h.redisAvailable = false
    expect(await withFallback(okRedis, okMemory)).toBe('memory-result')
  })
})

describe('event-logger：存取 / 过滤 / 排序', () => {
  it('store 后可按默认 pattern 取回并按 timestamp 升序', async () => {
    const t0 = Date.now()
    // 实现以 `ratelimit:events:${Date.now()}` 为键，同毫秒存储会互相覆盖，故推进 fake 时间
    await storeRateLimitEvent(mkEvent({ timestamp: t0 + 2000, path: '/b' }))
    vi.setSystemTime(t0 + 2000)
    await storeRateLimitEvent(mkEvent({ timestamp: t0, path: '/a' }))
    const events = await getRateLimitEvents()
    expect(events.map(e => e.path)).toEqual(['/a', '/b'])
  })

  it('按 startTime/endTime 过滤（键内嵌时间戳，闭区间）', async () => {
    const t0 = Date.now()
    await storeRateLimitEvent(mkEvent({ timestamp: t0 }))
    vi.setSystemTime(t0 + 10_000)
    await storeRateLimitEvent(mkEvent({ timestamp: t0 + 10_000 }))
    expect(await getRateLimitEvents(t0 + 1)).toHaveLength(1)
    expect(await getRateLimitEvents(t0, t0)).toHaveLength(1)
    expect(await getRateLimitEvents(undefined, t0 - 1)).toHaveLength(0)
  })

  it('坏 JSON 的事件被跳过不抛异常', async () => {
    h.store.set(`ratelimit:events:${Date.now()}`, '{not-json')
    await storeRateLimitEvent(mkEvent())
    const events = await getRateLimitEvents()
    expect(events).toHaveLength(1)
  })
})

describe('event-logger：统计 / 清理 / 罪犯榜', () => {
  it('getRateLimitStats 按 path/algorithm/ip 聚合，exceeded 单独计数', async () => {
    const t0 = Date.now()
    await storeRateLimitEvent(mkEvent({ path: '/a', exceeded: true, ipAddress: '9.9.9.9' }))
    vi.setSystemTime(t0 + 1)
    await storeRateLimitEvent(mkEvent({ path: '/a', algorithm: 'token-bucket' }))
    vi.setSystemTime(t0 + 2)
    await storeRateLimitEvent(mkEvent({ path: '/b', ipAddress: undefined }))
    const stats = await getRateLimitStats()
    expect(stats.totalEvents).toBe(3)
    expect(stats.exceededEvents).toBe(1)
    expect(stats.byPath).toEqual({ '/a': 2, '/b': 1 })
    expect(stats.byAlgorithm['token-bucket']).toBe(1)
    expect(stats.byIP['9.9.9.9']).toBe(1)
    expect(stats.byIP['1.2.3.4']).toBe(1)
    expect(Object.keys(stats.byIP)).toHaveLength(2)
  })

  it('cleanupOldRateLimitEvents 只删早于阈值的存量并返回删除数', async () => {
    const t0 = Date.now()
    vi.setSystemTime(t0 - 8 * 24 * 3600 * 1000)
    await storeRateLimitEvent(mkEvent({ timestamp: t0 - 8 * 24 * 3600 * 1000 }))
    vi.setSystemTime(t0)
    await storeRateLimitEvent(mkEvent({ timestamp: t0 }))
    expect(await cleanupOldRateLimitEvents(7)).toBe(1)
    expect(await getRateLimitEvents()).toHaveLength(1)
  })

  it('getTopOffenders 按 path:ip 聚合 exceed 次数并截断到 limit', async () => {
    const t0 = Date.now() + 100_000
    vi.setSystemTime(t0)
    await storeRateLimitEvent(mkEvent({ path: '/login', ipAddress: '1.1.1.1', exceeded: true }))
    vi.setSystemTime(t0 + 1)
    await storeRateLimitEvent(mkEvent({ path: '/login', ipAddress: '1.1.1.1', exceeded: true }))
    vi.setSystemTime(t0 + 2)
    await storeRateLimitEvent(mkEvent({ path: '/login', ipAddress: '2.2.2.2', exceeded: true }))
    vi.setSystemTime(t0 + 3)
    await storeRateLimitEvent(mkEvent({ path: '/ok', exceeded: false }))
    const top = await getTopOffenders(1)
    expect(top).toEqual([{ path: '/login', ipAddress: '1.1.1.1', violations: 2 }])
  })
})

describe('status.ts：getRateLimitStatus', () => {
  it('滑动窗口：计数后 remaining=limit-count，超限后 allowed=false 且 remaining=0', async () => {
    const cfg = { algorithm: 'sliding-window' as const, limit: 2, window: 60 }
    await checkSlidingWindow({ key: '/api/t661:u1', limit: 2, window: 60, forceMemory: true })
    const s1 = await getRateLimitStatus('/api/t661', 'u1', cfg)
    expect(s1).toMatchObject({ allowed: true, remaining: 1, currentCount: 1, limit: 2 })

    await checkSlidingWindow({ key: '/api/t661:u1', limit: 2, window: 60, forceMemory: true })
    const s2 = await getRateLimitStatus('/api/t661', 'u1', cfg)
    expect(s2).toMatchObject({ allowed: false, remaining: 0, currentCount: 2 })
  })

  it('未传 identifier 时用 unknown 键；新键计数为 0', async () => {
    const s = await getRateLimitStatus('/api/t661-new')
    expect(s).toMatchObject({ allowed: true, remaining: 60, currentCount: 0, algorithm: 'sliding-window' })
  })

  it('token-bucket 分支：消耗后 tokensAvailable 透出、remaining 向下取整', async () => {
    await checkTokenBucket({
      key: '/api/t661tb:u2',
      capacity: 5,
      refillRate: 0,
      window: 60,
      forceMemory: true,
    })
    const s = await getRateLimitStatus('/api/t661tb', 'u2', {
      algorithm: 'token-bucket',
      limit: 5,
      window: 60,
    })
    expect(s?.algorithm).toBe('token-bucket')
    expect(s?.tokensAvailable).toBe(4)
    expect(s?.remaining).toBe(4)
    expect(s?.allowed).toBe(true)
    expect(s?.resetTime).toBe(Date.now() + 60_000)
  })
})
