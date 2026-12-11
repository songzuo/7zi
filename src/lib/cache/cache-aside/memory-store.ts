import type { CacheStore } from './types'

interface MemoryEntry {
  value: string
  expiresAt: number
}

export interface MemoryCacheStoreOptions {
  /** 容量上限（条）。超出时先清过期条目，仍超限则淘汰最先插入的旧条目。默认 10000 */
  maxEntries?: number
  name?: string
}

/**
 * 内存 CacheStore：懒过期（读时校验 + 写时顺带清理），不启动定时器，
 * 避免 serverless/测试环境下句柄泄漏。语义与 Redis 存储保持一致。
 */
export class MemoryCacheStore implements CacheStore {
  readonly name: string
  private entries = new Map<string, MemoryEntry>()
  private readonly maxEntries: number

  constructor(options: MemoryCacheStoreOptions = {}) {
    this.name = options.name ?? 'memory'
    this.maxEntries = Math.max(1, options.maxEntries ?? 10_000)
  }

  async isAvailable(): Promise<boolean> {
    return true
  }

  async get(key: string): Promise<string | null> {
    const entry = this.entries.get(key)
    if (!entry) return null
    if (Date.now() >= entry.expiresAt) {
      this.entries.delete(key)
      return null
    }
    return entry.value
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      this.evictOne()
    }
    this.entries.set(key, { value, expiresAt: Date.now() + Math.max(1, ttlSeconds) * 1000 })
  }

  async delete(key: string): Promise<boolean> {
    return this.entries.delete(key)
  }

  /** 当前条目数（测试/观测用） */
  size(): number {
    return this.entries.size
  }

  private evictOne(): void {
    const now = Date.now()
    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt) {
        this.entries.delete(key)
        return
      }
    }
    // 无过期条目：淘汰 Map 中最先插入的一条
    const oldest = this.entries.keys().next().value as string | undefined
    if (oldest !== undefined) this.entries.delete(oldest)
  }
}
