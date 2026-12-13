/**
 * Query Cache - 查询缓存机制
 *
 * 提供全局查询缓存和预编译语句缓存
 */

import { QueryBuilder, QueryCacheConfig } from './query-builder'

/**
 * 预编译语句缓存条目
 */
interface PreparedStatementCacheEntry {
  sql: string
  stmt: { all: (...params: unknown[]) => unknown[] }
  lastUsed: number
  useCount: number
}

/**
 * 全局预编译语句缓存 (单例模式)
 */
export class PreparedStatementCache {
  private static instance: PreparedStatementCache
  // 按 db 对象身份隔离：Map<db, Map<sql, entry>>。
  // 旧实现只按 SQL 文本做键，同一 SQL 在不同 db 上会复用别的 db 的预编译语句
  //（跨连接/跨租户串语句）。null/undefined db 沿用旧无守卫语义：共用一个哨兵桶，
  // 不抛错、prepare 不会被调用。
  private static readonly NULL_DB: object = {}
  private cache = new Map<object, Map<string, PreparedStatementCacheEntry>>()
  private readonly DEFAULT_TTL = 5 * 60 * 1000 // 5分钟
  private readonly MAX_SIZE = 100

  private constructor() {}

  static getInstance(): PreparedStatementCache {
    if (!PreparedStatementCache.instance) {
      PreparedStatementCache.instance = new PreparedStatementCache()
    }
    return PreparedStatementCache.instance
  }

  private dbKey(db: unknown): object {
    return db !== null && (typeof db === 'object' || typeof db === 'function')
      ? (db as object)
      : PreparedStatementCache.NULL_DB
  }

  private getDbCache(db: unknown, create = false): Map<string, PreparedStatementCacheEntry> | undefined {
    const key = this.dbKey(db)
    let dbCache = this.cache.get(key)
    if (!dbCache && create) {
      dbCache = new Map<string, PreparedStatementCacheEntry>()
      this.cache.set(key, dbCache)
    }
    return dbCache
  }

  get(db: { prepare: (sql: string) => unknown }, sql: string) {
    const entry = this.getDbCache(db)?.get(sql)
    if (entry) {
      entry.lastUsed = Date.now()
      entry.useCount++
      // 类型断言 - 我们知道这是有效的 prepared statement
      return entry.stmt as { all: (...params: unknown[]) => unknown[] }
    }
    return null
  }

  set(
    db: { prepare: (sql: string) => unknown },
    sql: string,
    stmt: { all: (...params: unknown[]) => unknown[] }
  ) {
    const dbCache = this.getDbCache(db, true)!
    const isNew = !dbCache.has(sql)
    // 检查缓存大小限制：按全部 db 的条目总数计，满时先淘汰最久未使用条目。
    // 注意保持旧语义：同 key 覆盖也走同一分支——仅新 key 才触发淘汰，
    // 避免覆盖已有 key 时凭空丢失一条无关条目导致 size 下降。
    if (isNew && this.getSize() >= this.MAX_SIZE) {
      this.evictOldest()
    }
    dbCache.set(sql, {
      sql,
      stmt,
      lastUsed: Date.now(),
      useCount: 1,
    })
  }

  clear() {
    this.cache.clear()
  }

  getSize(): number {
    let size = 0
    this.cache.forEach(dbCache => {
      size += dbCache.size
    })
    return size
  }

  private evictOldest() {
    let oldestDbCache: Map<string, PreparedStatementCacheEntry> | undefined
    let oldestKey: string | null = null
    let oldestTime = Infinity

    this.cache.forEach(dbCache => {
      dbCache.forEach((entry, key) => {
        // 平局策略：时间戳相等时不替换候选，保留最先遇到的条目。
        // Map 按插入序遍历，故同毫秒写入时淘汰的是最旧插入者，
        // 而非旧实现 `<=` 选中的最后插入者（BUG-T724-3）。
        if (entry.lastUsed < oldestTime) {
          oldestTime = entry.lastUsed
          oldestDbCache = dbCache
          oldestKey = key
        }
      })
    })

    if (oldestDbCache && oldestKey !== null) {
      oldestDbCache.delete(oldestKey)
    }
  }
}

/**
 * 全局查询缓存 - 存储在 QueryBuilder 类中
 * 为了保持向后兼容,我们在 QueryBuilder 类中添加静态方法
 */

// 扩展 QueryBuilder 类以添加缓存方法
declare module './query-builder' {
  interface QueryBuilder {
    setCacheConfig(config: QueryCacheConfig): this
    _getCacheKey(): string
  }
}

// 为 QueryBuilder 添加缓存方法
QueryBuilder.prototype.setCacheConfig = function (config: QueryCacheConfig): QueryBuilder {
  this._setCacheConfig(config)
  return this
}

/**
 * 生成缓存键 (QueryBuilder 的私有方法)
 */
QueryBuilder.prototype._getCacheKey = function (): string {
  const config = this._getConfig()
  // 注意：缓存键**必须包含参数值**。
  //
  // 原实现只把 condition 文本和 typeof value 放进键里：
  //   conditions: config.conditions?.map(c => ({ condition: c.condition, type: typeof c.value }))
  // 于是 `WHERE status = 'active'` 与 `WHERE status = 'inactive'` 生成**同一个键**
  // —— 第二次查询直接命中第一条的缓存并返回错误数据（跨条件数据串味，
  // 属于数据正确性缺陷，而不只是缓存命中率问题）。
  const key = JSON.stringify({
    from: config.from,
    conditions: config.conditions?.map(c => ({ condition: c.condition, value: c.value })),
    sort: config.sort,
    pagination: config.pagination,
    select: config.select,
    joins: config.joins?.map(j => ({ type: j.type, table: j.table, on: j.on, alias: j.alias })),
    groupBy: config.groupBy,
    having: config.having?.map(h => ({ condition: h.condition, value: h.value })),
    distinct: config.distinct,
    indexHint: this._getIndexHint(),
  })
  return key
}

/**
 * 获取缓存统计信息
 * @returns 缓存统计
 */
export function getCacheStats() {
  const cacheInstance = PreparedStatementCache.getInstance()
  const cacheSize = cacheInstance.getSize()

  return {
    queryCache: QueryBuilder.getCacheStats(),
    preparedStatementCache: {
      size: cacheSize,
    },
  }
}

/**
 * 清空所有缓存 (查询缓存 + 预编译语句缓存)
 * @example
 * clearAllCaches();
 */
export function clearAllCaches() {
  QueryBuilder.clearGlobalCache()
  PreparedStatementCache.getInstance().clear()
}
