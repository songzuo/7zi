/**
 * Cache-Aside 组合入口（T610）
 * 与现有 src/lib/cache/index.ts 的 CacheManager / MultiLevelCache 并存，
 * 新接口推荐使用本目录的 CacheAside（见 docs/performance/caching-design.md §9）。
 */
import { CacheAside } from './cache-aside'
import { MemoryCacheStore } from './memory-store'
import { createRedisCacheStore } from './redis-store'
import type { RedisLikeClient } from './redis-store'

export { CacheAside } from './cache-aside'
export { MemoryCacheStore } from './memory-store'
export type { MemoryCacheStoreOptions } from './memory-store'
export { RedisCacheStore, createRedisCacheStore } from './redis-store'
export type { RedisLikeClient } from './redis-store'
export { jitteredTtl } from './types'
export type { CacheStore, CacheAsideMetrics, CacheAsideOptions, GetOrLoadOptions } from './types'

/**
 * 按现有 Redis 连接层（src/lib/redis/client.ts）装配 CacheAside：
 * Redis 未配置时主存自动不可用，全部读写走内存 fallback（fail-open）。
 * 不在此处直接 import getRedisClient —— 调用方注入，方便测试与无 Redis 场景。
 */
export function createCacheAside(redisClient?: RedisLikeClient) {
  return new CacheAside({
    store: createRedisCacheStore(redisClient),
    fallback: new MemoryCacheStore({ maxEntries: 10_000 }),
  })
}
