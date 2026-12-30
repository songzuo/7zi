/**
 * Hot Data Cache Layer - API 级别响应缓存
 *
 * 提供高性能的 API 响应缓存，支持租户/用户隔离、TTL 自动过期、缓存统计等功能
 */

import { InMemoryStorage } from '../db/storage'

/**
 * 缓存键配置接口
 */
export interface CacheKeyConfig {
  tenantId?: string
  userId?: string
  endpoint: string
  params?: Record<string, unknown>
  version?: string
}

/**
 * 缓存配置接口
 */
export interface CacheConfig {
  ttl: number // 默认 TTL（毫秒）
  maxSize?: number // 最大缓存条目数
  maxMemory?: number // 最大内存使用（字节）
  enableStats?: boolean // 是否启用统计
  enableCompression?: boolean // 是否启用压缩
}

/**
 * 缓存统计接口
 */
export interface CacheStats {
  hits: number
  misses: number
  hitRate: number
  size: number
  memoryUsage: number
  keys: string[]
  topHitKeys: Array<{ key: string; hits: number }>
}

/**
 * 缓存项元数据
 */
interface CacheMetadata {
  hits: number
  lastAccessed: number
  compressed?: boolean
}

/**
 * 缓存键中合法的段名（generateKey 生成顺序：tenant? → user? → endpoint → params? → v?）
 */
const CACHE_KEY_SEGMENT_NAMES = ['tenant', 'user', 'endpoint', 'params', 'v'] as const

/**
 * 转义正则元字符（用于把用户输入安全地嵌入 RegExp）
 *
 * 段匹配已改为按段解析（不依赖正则），本函数保留并导出，供调用方在自行拼接
 * RegExp（例如 /api/performance/cache 的 pattern 参数）前安全转义。
 */
export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 查找下一个段起始位置（形如 `|user:`、`|endpoint:`），返回其 `|` 的下标；找不到返回 -1。
 *
 * 只在 `allowedNames`（当前段之后按固定顺序可能出现的段名）中查找，
 * 因此 params 的 JSON 值里出现的 `|` 或 `|user:` 之类文本不会破坏段边界判定。
 */
function findNextSegmentStart(key: string, fromIndex: number, allowedNames: readonly string[]): number {
  for (let i = fromIndex; i < key.length; i++) {
    if (key[i] !== '|') continue
    for (const name of allowedNames) {
      const prefix = `${name}:`
      if (key.startsWith(prefix, i + 1)) {
        return i
      }
    }
  }
  return -1
}

/**
 * 解析缓存键为「段名 → 段值」。
 *
 * generateKey() 生成的键形如：
 * `tenant:T|user:U|endpoint:E|params:k=v&k2=v2|v:1`
 *
 * 按段解析（而非正则整串匹配）可避免「段值后面必须紧跟分隔符」这类脆弱假设，
 * 同时天然免疫正则元字符注入。
 */
function parseCacheKeySegments(key: string): Partial<Record<(typeof CACHE_KEY_SEGMENT_NAMES)[number], string>> {
  const segments: Partial<Record<(typeof CACHE_KEY_SEGMENT_NAMES)[number], string>> = {}
  let pos = 0

  for (let index = 0; index < CACHE_KEY_SEGMENT_NAMES.length; index++) {
    const name = CACHE_KEY_SEGMENT_NAMES[index]
    const prefix = `${name}:`
    if (!key.startsWith(prefix, pos)) continue

    const valueStart = pos + prefix.length
    // 只允许「当前段之后」的段名作为边界，避免 params 值里的文本干扰
    const allowedNames = CACHE_KEY_SEGMENT_NAMES.slice(index + 1)
    const nextStart = findNextSegmentStart(key, valueStart, allowedNames)
    segments[name] = nextStart === -1 ? key.slice(valueStart) : key.slice(valueStart, nextStart)

    if (nextStart === -1) break
    pos = nextStart + 1
  }

  return segments
}

/**
 * 热点数据缓存类
 */
export class HotDataCache<T = unknown> {
  private storage: InMemoryStorage<{ value: T; metadata: CacheMetadata }>
  private config: Required<CacheConfig>
  private stats: Map<string, number> = new Map() // 键级命中统计
  private globalHits: number = 0
  private globalMisses: number = 0
  /** 定期清理定时器句柄（Node 环境下可 unref，避免阻塞进程退出） */
  private cleanupTimer: ReturnType<typeof setInterval> | null = null

  constructor(config: CacheConfig) {
    this.config = {
      ttl: config.ttl,
      maxSize: config.maxSize || 1000,
      maxMemory: config.maxMemory || 100 * 1024 * 1024, // 100MB
      enableStats: config.enableStats ?? true,
      enableCompression: config.enableCompression ?? false,
    }

    this.storage = new InMemoryStorage<{ value: T; metadata: CacheMetadata }>()

    // 定期清理过期项（每分钟一次）
    this.cleanupTimer = setInterval(() => this.cleanup(), 60000)
    // Node 环境下 unref，避免定时器阻止进程自然退出（浏览器环境无 unref，安全降级）
    const timer = this.cleanupTimer as unknown as { unref?: () => void }
    if (typeof timer?.unref === 'function') {
      timer.unref()
    }
  }

  /**
   * 销毁缓存实例：清理定时器并清空缓存。
   *
   * 用于测试与服务端优雅退出，避免 setInterval 泄漏导致进程无法退出。
   */
  destroy(): void {
    if (this.cleanupTimer !== null) {
      clearInterval(this.cleanupTimer)
      this.cleanupTimer = null
    }
    this.clear()
  }

  /**
   * 生成缓存键
   */
  private generateKey(config: CacheKeyConfig): string {
    const parts: string[] = []

    if (config.tenantId) {
      parts.push(`tenant:${config.tenantId}`)
    }

    if (config.userId) {
      parts.push(`user:${config.userId}`)
    }

    parts.push(`endpoint:${config.endpoint}`)

    if (config.params) {
      const sortedParams = Object.keys(config.params)
        .sort()
        .map(key => `${key}=${JSON.stringify(config.params![key])}`)
        .join('&')
      parts.push(`params:${sortedParams}`)
    }

    if (config.version) {
      parts.push(`v:${config.version}`)
    }

    return parts.join('|')
  }

  /**
   * 获取缓存值
   */
  get(keyConfig: CacheKeyConfig): T | undefined {
    const key = this.generateKey(keyConfig)
    const item = this.storage.get(key)

    if (!item) {
      this.globalMisses++
      return undefined
    }

    // 更新元数据
    item.metadata.lastAccessed = Date.now()
    item.metadata.hits++

    // 更新键级统计
    if (this.config.enableStats) {
      this.stats.set(key, (this.stats.get(key) || 0) + 1)
    }

    this.globalHits++
    return item.value
  }

  /**
   * 设置缓存值
   */
  set(keyConfig: CacheKeyConfig, value: T, ttl?: number): void {
    const key = this.generateKey(keyConfig)

    // 检查缓存大小限制
    if (this.config.maxSize && this.storage.size() >= this.config.maxSize) {
      this.evictLRU()
    }

    // 检查内存限制
    if (this.config.maxMemory) {
      const currentMemory = this.getMemoryUsage()
      const itemSize = this.estimateItemSize(key, value)

      if (currentMemory + itemSize > this.config.maxMemory) {
        this.evictLRU()
      }
    }

    const metadata: CacheMetadata = {
      hits: 0,
      lastAccessed: Date.now(),
    }

    this.storage.set(key, { value, metadata }, ttl || this.config.ttl)
  }

  /**
   * 删除缓存值
   */
  delete(keyConfig: CacheKeyConfig): boolean {
    const key = this.generateKey(keyConfig)
    const deleted = this.storage.delete(key)

    if (deleted) {
      this.stats.delete(key)
    }

    return deleted
  }

  /**
   * 检查缓存是否存在
   */
  has(keyConfig: CacheKeyConfig): boolean {
    const key = this.generateKey(keyConfig)
    return this.storage.has(key)
  }

  /**
   * 清空所有缓存
   */
  clear(): void {
    this.storage.clear()
    this.stats.clear()
    this.globalHits = 0
    this.globalMisses = 0
  }

  /**
   * 按模式删除缓存
   */
  deleteByPattern(pattern: RegExp): number {
    const keys = this.storage.keys()
    let count = 0

    // 重建 RegExp：避免带 g/y 标志时 lastIndex 造成状态化匹配（漏删/重复匹配）
    const matcher = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''))

    for (const key of keys) {
      if (matcher.test(key)) {
        this.storage.delete(key)
        this.stats.delete(key)
        count++
      }
    }

    return count
  }

  /**
   * 按段名 + 段值删除缓存（按段解析，逐段精确比较）
   *
   * 不依赖「段值两侧都有分隔符」的脆弱正则，也天然免疫正则元字符注入。
   */
  private deleteBySegment(segmentName: (typeof CACHE_KEY_SEGMENT_NAMES)[number], segmentValue: string): number {
    const keys = this.storage.keys()
    let count = 0

    for (const key of keys) {
      const segments = parseCacheKeySegments(key)
      if (segments[segmentName] !== segmentValue) continue

      this.storage.delete(key)
      this.stats.delete(key)
      count++
    }

    return count
  }

  /**
   * 按租户删除缓存
   */
  deleteByTenant(tenantId: string): number {
    return this.deleteBySegment('tenant', tenantId)
  }

  /**
   * 按用户删除缓存
   */
  deleteByUser(userId: string): number {
    return this.deleteBySegment('user', userId)
  }

  /**
   * 按端点删除缓存
   */
  deleteByEndpoint(endpoint: string): number {
    return this.deleteBySegment('endpoint', endpoint)
  }

  /**
   * 清理过期项
   */
  cleanup(): number {
    return this.storage.cleanup()
  }

  /**
   * LRU 淘汰策略
   */
  private evictLRU(): void {
    const keys = this.storage.keys()
    if (keys.length === 0) return

    let oldestKey: string | null = null
    let oldestTime = Infinity

    for (const key of keys) {
      const item = this.storage.get(key)
      if (item && item.metadata.lastAccessed < oldestTime) {
        oldestTime = item.metadata.lastAccessed
        oldestKey = key
      }
    }

    if (oldestKey) {
      this.storage.delete(oldestKey)
      this.stats.delete(oldestKey)
    }
  }

  /**
   * 估算项目大小
   */
  private estimateItemSize(key: string, value: T): number {
    return key.length + JSON.stringify(value).length + 100 // 元数据开销
  }

  /**
   * 获取内存使用量
   */
  private getMemoryUsage(): number {
    const keys = this.storage.keys()
    let total = 0

    for (const key of keys) {
      const item = this.storage.get(key)
      if (item) {
        total += this.estimateItemSize(key, item.value)
      }
    }

    return total
  }

  /**
   * 获取缓存统计
   */
  getStats(): CacheStats {
    const keys = this.storage.keys()
    const totalRequests = this.globalHits + this.globalMisses

    // 获取热门键
    const topHitKeys = Array.from(this.stats.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([key, hits]) => ({ key, hits }))

    return {
      hits: this.globalHits,
      misses: this.globalMisses,
      hitRate: totalRequests > 0 ? this.globalHits / totalRequests : 0,
      size: keys.length,
      memoryUsage: this.getMemoryUsage(),
      keys,
      topHitKeys,
    }
  }

  /**
   * 获取缓存键列表
   */
  getKeys(): string[] {
    return this.storage.keys()
  }

  /**
   * 预热缓存
   */
  warmup(items: Array<{ keyConfig: CacheKeyConfig; value: T; ttl?: number }>): void {
    for (const item of items) {
      this.set(item.keyConfig, item.value, item.ttl)
    }
  }

  /**
   * 批量获取
   */
  getMany(keyConfigs: CacheKeyConfig[]): Map<string, T> {
    const result = new Map<string, T>()

    for (const keyConfig of keyConfigs) {
      const key = this.generateKey(keyConfig)
      const value = this.get(keyConfig)
      if (value !== undefined) {
        result.set(key, value)
      }
    }

    return result
  }

  /**
   * 批量设置
   */
  setMany(items: Array<{ keyConfig: CacheKeyConfig; value: T; ttl?: number }>): void {
    for (const item of items) {
      this.set(item.keyConfig, item.value, item.ttl)
    }
  }

  /**
   * 批量删除
   */
  deleteMany(keyConfigs: CacheKeyConfig[]): number {
    let count = 0

    for (const keyConfig of keyConfigs) {
      if (this.delete(keyConfig)) {
        count++
      }
    }

    return count
  }

  /**
   * 导出缓存数据
   */
  export(): Record<string, { value: T; metadata: CacheMetadata }> {
    const result: Record<string, { value: T; metadata: CacheMetadata }> = {}

    for (const key of this.storage.keys()) {
      const item = this.storage.get(key)
      if (item) {
        result[key] = item
      }
    }

    return result
  }

  /**
   * 导入缓存数据
   */
  import(data: Record<string, { value: T; metadata: CacheMetadata }>): void {
    this.clear()

    for (const [key, item] of Object.entries(data)) {
      this.storage.set(key, item)
    }
  }
}

/**
 * 创建默认的缓存实例
 */
export const createHotDataCache = <T = unknown>(config: CacheConfig): HotDataCache<T> => {
  return new HotDataCache<T>(config)
}

/**
 * 预定义的缓存配置
 */
export const CachePresets = {
  // 短期缓存（5分钟）
  SHORT: { ttl: 5 * 60 * 1000, maxSize: 500, maxMemory: 50 * 1024 * 1024 },

  // 中期缓存（30分钟）
  MEDIUM: { ttl: 30 * 60 * 1000, maxSize: 1000, maxMemory: 100 * 1024 * 1024 },

  // 长期缓存（2小时）
  LONG: { ttl: 2 * 60 * 60 * 1000, maxSize: 2000, maxMemory: 200 * 1024 * 1024 },

  // 静态数据缓存（24小时）
  STATIC: { ttl: 24 * 60 * 60 * 1000, maxSize: 5000, maxMemory: 500 * 1024 * 1024 },
}
