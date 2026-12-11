/**
 * CacheAside（T610 示例实现）
 *
 * 读：查主存（Redis）→ 未命中查内存 fallback → 再未命中 singleflight 合并回源 → 回填
 * 写：业务侧先写 DB，再调用 invalidate() 删缓存（顺序铁律见设计文档 §6）
 *
 * 对现有 CacheManager.getOrSet 的补强：进程内 singleflight 防击穿、
 * 空值负缓存防穿透、TTL 抖动防雪崩、Redis 不可用时内存 fallback、异常 fail-open。
 * 说明：singleflight 是进程内的，多副本部署下仍是单机收敛；跨进程分布式锁见设计文档 §5.2（P2）。
 */
import { logger } from '@/lib/logger'
import type {
  CacheAsideMetrics,
  CacheAsideOptions,
  CacheStore,
  GetOrLoadOptions,
} from './types'
import { jitteredTtl } from './types'

/** 负缓存哨兵值（带版本前缀，避免与业务真实序列化结果撞车） */
const NULL_SENTINEL = '__7zi_null__:v1'

export class CacheAside {
  private readonly store: CacheStore
  private readonly fallback?: CacheStore
  private readonly namespace: string
  private readonly defaultTtlSeconds: number
  private readonly negativeTtlSeconds: number
  private readonly jitterRatio: number
  private readonly random: () => number
  /** key -> 进行中的回源 Promise（singleflight） */
  private readonly inflight = new Map<string, Promise<unknown>>()
  private readonly metrics: CacheAsideMetrics = {
    hits: 0,
    misses: 0,
    negativeHits: 0,
    loads: 0,
    loadErrors: 0,
    storeErrors: 0,
    fallbackHits: 0,
    singleflightJoined: 0,
  }

  constructor(options: CacheAsideOptions) {
    this.store = options.store
    this.fallback = options.fallback
    this.namespace = options.namespace ?? '7zi'
    this.defaultTtlSeconds = options.defaultTtlSeconds ?? 60
    this.negativeTtlSeconds = options.negativeTtlSeconds ?? 30
    this.jitterRatio = options.jitterRatio ?? 0.2
    this.random = options.random ?? Math.random
  }

  /** 统一 key 空间：{namespace}:{key}，内存与 Redis 同一格式 */
  private namespaced(key: string): string {
    return `${this.namespace}:${key}`
  }

  /**
   * 读取缓存值。未命中（无值/已过期/哨兵）统一返回 null，
   * 哨兵命中会额外计入 negativeHits 以便观测穿透防护效果。
   */
  async get<T>(key: string): Promise<T | null> {
    const decoded = await this.readRaw(key)
    if (decoded === null || decoded === NULL_SENTINEL) return null
    return JSON.parse(decoded) as T
  }

  /**
   * Cache-Aside 读取：命中直接返回；未命中才调用 loader 回源并回填。
   * loader 的异常原样透出（业务错误不应被缓存吞掉），但存储层异常不会影响返回值（fail-open）。
   */
  async getOrLoad<T>(
    key: string,
    loader: () => Promise<T>,
    options: GetOrLoadOptions = {},
  ): Promise<T> {
    const namespacedKey = this.namespaced(key)
    const pending = this.inflight.get(namespacedKey)
    if (pending) {
      this.metrics.singleflightJoined++
      return pending as Promise<T>
    }

    const task = this.loadThrough(namespacedKey, loader, options)
    this.inflight.set(namespacedKey, task as Promise<unknown>)
    try {
      return await task
    } finally {
      this.inflight.delete(namespacedKey)
    }
  }

  /** 主动失效：主存与 fallback 都删。删除失败只记日志不抛错。 */
  async invalidate(key: string): Promise<void> {
    const namespacedKey = this.namespaced(key)
    for (const [label, store] of [
      ['store', this.store],
      ['fallback', this.fallback],
    ] as const) {
      if (!store) continue
      try {
        if (await store.isAvailable()) await store.delete(namespacedKey)
      } catch (error) {
        this.metrics.storeErrors++
        logger.warn(`[CacheAside] invalidate ${label} failed`, { error, key })
      }
    }
  }

  getMetrics(): Readonly<CacheAsideMetrics> {
    return { ...this.metrics }
  }

  private async loadThrough<T>(
    namespacedKey: string,
    loader: () => Promise<T>,
    options: GetOrLoadOptions,
  ): Promise<T> {
    const cached = await this.readRaw(namespacedKey)
    if (cached !== null) {
      if (cached === NULL_SENTINEL) {
        this.metrics.negativeHits++
        return null as T
      }
      this.metrics.hits++
      return JSON.parse(cached) as T
    }

    this.metrics.misses++
    this.metrics.loads++
    let value: T
    try {
      value = await loader()
    } catch (error) {
      this.metrics.loadErrors++
      throw error
    }

    if (value === null && options.cacheNull !== false) {
      await this.writeRaw(namespacedKey, NULL_SENTINEL, this.negativeTtlSeconds)
    } else if (value !== null && value !== undefined) {
      const ttl = jitteredTtl(options.ttlSeconds ?? this.defaultTtlSeconds, this.jitterRatio, this.random)
      await this.writeRaw(namespacedKey, JSON.stringify(value), ttl)
    }
    return value
  }

  /** 读主存，失败则降级 fallback；两边都读不到返回 null（视为 miss）。 */
  private async readRaw(namespacedKey: string): Promise<string | null> {
    try {
      if (await this.store.isAvailable()) {
        const value = await this.store.get(namespacedKey)
        if (value !== null) return value
      } else if (this.fallback) {
        this.metrics.fallbackHits++
      }
    } catch (error) {
      this.metrics.storeErrors++
      logger.warn('[CacheAside] primary store read failed, trying fallback', { error, key: namespacedKey })
    }

    if (this.fallback) {
      try {
        const value = await this.fallback.get(namespacedKey)
        if (value !== null) this.metrics.fallbackHits++
        return value
      } catch (error) {
        this.metrics.storeErrors++
        logger.warn('[CacheAside] fallback read failed', { error, key: namespacedKey })
      }
    }
    return null
  }

  /** 写主存（可用时），不可用/失败时写入 fallback；仍失败只记日志，不影响已回源的值。 */
  private async writeRaw(namespacedKey: string, raw: string, ttlSeconds: number): Promise<void> {
    try {
      if (await this.store.isAvailable()) {
        await this.store.set(namespacedKey, raw, ttlSeconds)
        return
      }
      this.metrics.fallbackHits++
    } catch (error) {
      this.metrics.storeErrors++
      logger.warn('[CacheAside] primary store write failed, trying fallback', { error, key: namespacedKey })
    }

    if (this.fallback) {
      try {
        await this.fallback.set(namespacedKey, raw, ttlSeconds)
      } catch (error) {
        this.metrics.storeErrors++
        logger.warn('[CacheAside] fallback write failed', { error, key: namespacedKey })
      }
    }
  }
}
