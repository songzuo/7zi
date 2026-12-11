import type { CacheStore } from './types'

/**
 * RedisLikeClient：只依赖 CacheStore 真正需要的方法子集。
 * `ioredis` 的实例（src/lib/redis/client.ts 的 getRedisClient() 返回值）满足此结构，
 * 因此不需要为此引入框架适配层。status 为 ioredis 的就绪标志，缺失时视为可用。
 */
export interface RedisLikeClient {
  get(key: string): Promise<string | null>
  set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown>
  del(...keys: string[]): Promise<number>
  ping?(): Promise<string>
  status?: string
}

export class RedisCacheStore implements CacheStore {
  readonly name = 'redis'

  constructor(private readonly client: RedisLikeClient) {}

  async isAvailable(): Promise<boolean> {
    if (this.client.status && this.client.status !== 'ready') return false
    return true
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key)
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.set(key, value, 'EX', Math.max(1, Math.floor(ttlSeconds)))
  }

  async delete(key: string): Promise<boolean> {
    return (await this.client.del(key)) > 0
  }
}

/**
 * 从 ioredis 客户端构造 Redis 存储。
 * 客户端未配置（getRedisClient() 在无 REDIS_URL/REDIS_HOST 时返回 undefined）
 * 或未连接时返回不可用的存储，由 CacheAside 自动切到 fallback —— fail-open。
 */
export function createRedisCacheStore(client: RedisLikeClient | undefined): CacheStore {
  if (!client) {
    return {
      name: 'redis-unconfigured',
      async isAvailable() {
        return false
      },
      async get() {
        throw new Error('redis client not configured')
      },
      async set() {
        throw new Error('redis client not configured')
      },
      async delete() {
        throw new Error('redis client not configured')
      },
    }
  }
  return new RedisCacheStore(client)
}
