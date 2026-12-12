/**
 * LRU Cache Implementation
 *
 * A thread-safe, efficient LRU (Least Recently Used) cache with TTL support.
 * Combines features from multiple implementations into a unified solution.
 *
 * @module lib/cache/lru-cache
 * @version 1.0.0
 * @author 7zi Team
 * @license MIT
 *
 * @example
 * import { LRUCache, createCache } from '@/lib/cache/lru-cache';
 *
 * const cache = new LRUCache<string>(100);
 * cache.set('key', 'value', 60000); // 1 minute TTL
 * const value = cache.get('key');
 */

/**
 * LRU Cache with TTL support
 *
 * Features:
 * - TTL (Time-To-Live) for automatic expiration
 * - LRU eviction when size limit is reached
 * - O(1) get/set operations using Map
 * - Thread-safe for single-threaded JS environments
 *
 * @template T - Type of cached values
 * @example
 * const cache = new LRUCache<MyType>(100);
 * cache.set('key', value, 60000);
 * const value = cache.get('key');
 */
export class LRUCache<T> {
  private store: Map<string, { value: T; expiresAt: number; lastAccess: number }>
  private maxSize: number

  /**
   * Creates a new LRU cache
   * @param {number} maxSize - Maximum number of entries (default: 100)
   */
  constructor(maxSize: number = 100) {
    this.store = new Map()
    // 负容量与 0 同样归一为「禁用」（Math.floor 避免小数名额语义含糊）
    this.maxSize = Math.max(0, Math.floor(maxSize))
  }

  /**
   * Stores a value in the cache
   * @param {string} key - Cache key
   * @param {T} value - Value to cache
   * @param {number} ttl - Time-to-live in milliseconds (default: 5 minutes)
   */
  set(key: string, value: T, ttl: number = 5 * 60 * 1000): void {
    // 容量 <=0 的缓存是「禁用」语义：任何写入都不落地。
    // 否则 size>=maxSize(0) 恒成立、evictLRU 对空 Map 无操作后仍会 set 进去，
    // 容量约束被彻底绕过。
    if (this.maxSize <= 0) return
    // ttl <= 0 表示「不缓存」：写入即过期，任何后续 get/has 都应未命中。
    // 若仍落地，同一毫秒内 expiresAt == now 且比较为 now > expiresAt，
    // 会错误命中一次，与调用方「禁用缓存」的意图相悖。
    if (!(ttl > 0)) return

    const now = Date.now()
    const expiresAt = now + ttl

    // Remove oldest entry if at capacity (and not updating existing key)
    if (this.store.size >= this.maxSize && !this.store.has(key)) {
      this.evictLRU()
    }

    // For existing key, delete first to update order (Map preserves insertion order)
    if (this.store.has(key)) {
      this.store.delete(key)
    }

    this.store.set(key, {
      value,
      expiresAt,
      lastAccess: now,
    })
  }

  /**
   * Retrieves a value from the cache
   * Updates the last access time for LRU tracking
   * @param {string} key - Cache key
   * @returns {T | null} Cached value or null if not found/expired
   */
  get(key: string): T | null {
    const entry = this.store.get(key)

    if (!entry) {
      return null
    }

    const now = Date.now()

    // Check if expired
    if (now > entry.expiresAt) {
      // 过期项**不立刻删除**：它仍占着一个名额，
      // 直到下次淘汰清扫（evictLRU）时被清掉。
      //
      // 立刻删除的话，容量判断会基于「有效条目数」而不是「实际占位」，
      // 于是本该被淘汰的 LRU 条目会活下来（缓存实际超出 maxSize），
      // 而真正过期的条目却因为 get 时被删掉了、白占名额。
      return null
    }

    // Update last access time (move to end of Map)
    entry.lastAccess = now
    this.store.delete(key)
    this.store.set(key, entry)

    return entry.value
  }

  /**
   * Deletes a specific entry from the cache
   * @param {string} key - Cache key
   */
  delete(key: string): void {
    this.store.delete(key)
  }

  /**
   * Clears all entries from the cache
   */
  clear(): void {
    this.store.clear()
  }

  /**
   * Checks if a key exists and is not expired
   * @param {string} key - Cache key
   * @returns {boolean} True if key exists and is valid
   */
  has(key: string): boolean {
    const entry = this.store.get(key)
    if (!entry) return false

    const now = Date.now()
    if (now > entry.expiresAt) {
      // 同 get()：过期项保留名额，等淘汰清扫时统一清理
      return false
    }

    // has() 是一次「访问」，语义上等同于 get()：命中即刷新 LRU 顺序。
    // 否则「用 has() 探活」的热键因为没走 get() 会被优先淘汰。
    entry.lastAccess = now
    this.store.delete(key)
    this.store.set(key, entry)

    return true
  }

  /**
   * Removes the least recently used entry
   * @private
   */
  private evictLRU(): void {
    if (this.store.size === 0) return

    // 优先清理已过期条目：
    // 过期条目占着名额却取不到值，淘汰它们不损失任何可用数据。
    // 不这么做的话，会把仍在有效期内的 key 淘汰掉，
    // 而已过期的 key 反而留在缓存里继续占位。
    const now = Date.now()
    for (const [key, entry] of this.store) {
      if (now > entry.expiresAt) {
        this.store.delete(key)
      }
    }

    if (this.store.size === 0) return

    // 清扫过期条目后若已腾出名额，就不要再淘汰有效条目：
    // 否则一次 set 会无谓地多删一个仍在有效期内的 LRU 条目（见 T555 回归）。
    if (this.store.size < this.maxSize) return

    // Map preserves insertion order, so the first key is the LRU
    const lruKey = this.store.keys().next().value
    if (lruKey) {
      this.delete(lruKey)
    }
  }

  /**
   * Gets the current number of entries in the cache
   * @returns {number} Cache size
   */
  get size(): number {
    return this.store.size
  }

  /**
   * Get cache size (method version for internal use)
   * @returns {number} Cache size
   */
  getCacheSize(): number {
    return this.store.size
  }
}

// Global LRU cache instance shared by createCache()
const globalCache = new LRUCache<unknown>(200)

/**
 * Creates a cache instance with a specific TTL
 * Wraps the global cache with a fixed TTL
 *
 * @template T - Type of cached values
 * @param {number} ttl - Time-to-live in milliseconds (default: 5 minutes)
 * @returns {Object} Cache interface with set, get, delete, has methods
 *
 * @example
 * const cache = createCache<MyType>(60000);
 * cache.set('key', value);
 * const value = cache.get('key');
 */
export function createCache<T>(ttl: number = 5 * 60 * 1000) {
  return {
    set: (key: string, value: T) => globalCache.set(key, value, ttl),
    get: (key: string) => globalCache.get(key) as T | null,
    delete: (key: string) => globalCache.delete(key),
    has: (key: string) => globalCache.has(key),
    clear: () => globalCache.clear(),
    get size(): number {
      return globalCache.size
    },
  }
}
