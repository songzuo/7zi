/**
 * Database Connection Module
 * Provides database connection and query functionality
 *
 * This module is separated from index.ts to avoid circular dependencies.
 * Import from here instead of './index' when you need database connection
 * without causing circular dependencies.
 */

import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { logger } from '../logger'
import { withPerformanceLogging } from '../middleware/db-performance'

// Connection pool for better performance
let dbInstance: Database.Database | null = null
let dbPathInUse: string | null = null
let connectionCount = 0

/**
 * Prepared statement 缓存（T631 性能修复）
 *
 * 此前每次调用都调 db.prepare(sql)，重复解析成本很高。按「连接实例」维度
 * WeakMap 缓存（不同连接绝不混用；本模块路径切换时会关闭旧连接并换新
 * 实例，缓存自然按新实例隔离）；单连接上限 512 条，超出 FIFO 淘汰最旧
 * 条目。注意：仅缓存已编译的 stmt，执行错误仍由调用点按原逻辑处理。
 */
const statementCache = new WeakMap<Database.Database, Map<string, Database.Statement>>()
const STATEMENT_CACHE_MAX = 512

function prepareCached(db: Database.Database, sql: string): Database.Statement {
  let cache = statementCache.get(db)
  if (!cache) {
    cache = new Map()
    statementCache.set(db, cache)
  }
  const cached = cache.get(sql)
  if (cached) return cached
  const stmt = db.prepare(sql)
  cache.set(sql, stmt)
  if (cache.size > STATEMENT_CACHE_MAX) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  return stmt
}

/** 允许自愈（隔离损坏文件并重建空库）的环境变量开关，默认开启。 */
const DB_SELF_HEAL_ENV = 'DATABASE_AUTO_REPAIR'

/**
 * 解析当前生效的 DATABASE_PATH。
 *
 * 注意：这里刻意不再用 `process.env.DATABASE_PATH || 默认值` —— 调用方（尤其
 * 测试）把变量删掉期望回落默认路径时，空串也会静默回落。改成：显式设置了
 * （含空串）就尊重它，空串按"未设置"处理并回落默认值，这一点在报告里说明。
 */
function resolveDatabasePath(): string {
  const configured = process.env.DATABASE_PATH
  if (configured && configured.trim().length > 0) return configured
  return '/tmp/7zi-database.sqlite'
}

/** 损坏库自愈是否开启。`DATABASE_AUTO_REPAIR=false` 时只报错、不动文件。 */
function isSelfHealEnabled(): boolean {
  return process.env[DB_SELF_HEAL_ENV] !== 'false'
}

interface SqliteErrorLike {
  code?: string
  message?: string
}

/** 判断错误是否属于"库损坏"类（而非配置/权限错误）。 */
function isCorruptionError(error: unknown): boolean {
  const code = (error as SqliteErrorLike | null)?.code
  const message = ((error as SqliteErrorLike | null)?.message || '').toLowerCase()
  return (
    code === 'SQLITE_CORRUPT' ||
    code === 'SQLITE_NOTADB' ||
    code === 'SQLITE_IOERR_SHORT_READ' ||
    message.includes('database disk image is malformed') ||
    message.includes('file is not a database') ||
    message.includes('disk i/o error')
  )
}

/** 在任何写入之前先确认目录可写；只读目录直接抛错，绝不尝试自愈。 */
function assertDirectoryWritable(dbPath: string): void {
  const dir = path.dirname(path.resolve(dbPath))
  let stat: fs.Stats
  try {
    stat = fs.statSync(dir)
  } catch {
    // 目录不存在：交给 better-sqlite3 抛它自己的 "directory does not exist"，
    // 与既有测试契约保持一致，不在这里换一种错误文案。
    return
  }
  if (!stat.isDirectory()) return
  const mode = stat.mode
  const writable =
    (typeof process.getuid === 'function' && process.getuid() === stat.uid
      ? mode & 0o200
      : mode & 0o002) !== 0
  if (!writable) {
    throw new Error(
      `Database directory is not writable: ${dir} (DATABASE_PATH=${dbPath})`,
    )
  }
}

/**
 * 把探针读到损坏后，尝试把损坏文件隔离（改名保留证据，不删除），
 * 并清掉陈旧的 WAL sidecar（-wal/-shm），然后交由调用方重建空库。
 *
 * 返回 true 表示已完成隔离、可以安全重建；false 表示无文件可隔离
 * （例如 :memory: 或目录不可写）。
 */
function quarantineCorruptDatabase(dbPath: string, reason: string): boolean {
  if (dbPath === ':memory:') return false
  const backups: string[] = []
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const candidates = [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]
  let quarantined = false
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue
    const target = `${file}.corrupt-${stamp}`
    try {
      fs.renameSync(file, target)
      backups.push(target)
      quarantined = true
    } catch (error) {
      logger.error('[Database] Failed to quarantine corrupt database file', error, {
        category: 'db',
        file,
        target,
      })
    }
  }
  if (!quarantined) return false
  logger.error(
    `[Database] Corrupt database detected (${reason}); quarantined files: ${backups.join(', ')}. Starting with a fresh database.`,
    { category: 'db', dbPath, backups },
  )
  return true
}

function closeQuietly(instance: Database.Database | null): void {
  if (!instance) return
  try {
    instance.close()
  } catch {
    // 已关闭/损坏的连接：忽略，继续走重建流程
  }
}

/**
 * 打开数据库并做一次写探针。
 *
 * better-sqlite3 的 `new Database()` 对损坏文件常常"打开成功"，直到第一次
 * 查询/写入才抛 SQLITE_CORRUPT / SQLITE_IOERR_SHORT_READ。所以光看打开是否
 * 成功不够，必须真的读一次库头（quick_check）并尝试一次写事务回滚。
 */
function openDatabase(dbPath: string, verboseCallback: unknown): Database.Database {
  const instance = new Database(dbPath, {
    verbose: verboseCallback as never,
  })
  try {
    instance.pragma('quick_check', { simple: true })
    // 写探针：BEGIN IMMEDIATE + ROLLBACK。只能证明"此刻能写"，不改变数据。
    // 对 :memory: 同样安全（回滚后无残留）。
    instance.exec('BEGIN IMMEDIATE')
    try {
      instance.exec('ROLLBACK')
    } catch {
      // 没有活动事务时 ROLLBACK 会抛错；忽略即可，探针目的已达到
    }
  } catch (error) {
    closeQuietly(instance)
    throw error
  }
  return instance
}

/**
 * 打开数据库；若探针判定库损坏，隔离损坏文件后重建一个空库并返回。
 * 这是连接层的自愈入口：生产环境里 /tmp 上的默认库如果被写坏，
 * 不会再让整个进程在第一次查询时才崩。
 */
function openDatabaseWithSelfHeal(
  dbPath: string,
  verboseCallback: unknown,
): Database.Database {
  try {
    return openDatabase(dbPath, verboseCallback)
  } catch (error) {
    if (!isCorruptionError(error)) throw error
    if (!isSelfHealEnabled()) {
      logger.error(
        '[Database] Database file is corrupt and DATABASE_AUTO_REPAIR=false; refusing to rebuild automatically',
        error,
        { category: 'db', dbPath },
      )
      throw error
    }
    const reason =
      error instanceof Error ? error.message : String(error)
    if (!quarantineCorruptDatabase(dbPath, reason)) {
      // 隔离失败（多半是目录只读）：把原始损坏错误抛回去，等待运维处理
      throw error
    }
    // 重建空库
    return openDatabase(dbPath, verboseCallback)
  }
}

export interface DatabaseResult {
  changes: number
  lastInsertRowid?: number
}

export interface DatabaseStatement {
  run: (...params: unknown[]) => DatabaseResult
  get: (...params: unknown[]) => Record<string, unknown> | null
  all: (...params: unknown[]) => Record<string, unknown>[]
}

export interface DatabaseConnection {
  query: (sql: string, params?: unknown[]) => unknown
  queryRows: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => T[]
  get: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => T | null
  exec: (sql: string, params?: unknown[]) => DatabaseResult
  prepare: (sql: string) => DatabaseStatement
  pragma: (name: string, options?: { simple: boolean }) => unknown
  getConnection?: () => unknown
  batch: (statements: Array<{ sql: string; params?: unknown[] }>) => Promise<DatabaseResult[]>
  paginate?: (sql: string, pagination: unknown, params?: unknown[]) => Promise<unknown>
  // Transaction support
  beginTransaction: () => void
  commit: () => void
  rollback: () => void
  isInTransaction: () => boolean
}

/**
 * Initialize database connection with optimizations
 */
function initializeDatabase(): Database.Database {
  const dbPath = resolveDatabasePath()
  const isMemoryDatabase = dbPath === ':memory:'

  // 路径变了就必须换连接：旧实现只看 dbInstance 是否存在，DATABASE_PATH
  // 在进程内被改掉（测试套件里很常见）时仍复用旧连接，于是用例之间互相
  // 污染、跑到上一条用例创建的库上。路径一致才复用单例。
  if (dbInstance && dbPathInUse === dbPath) {
    connectionCount++
    return dbInstance
  }
  if (dbInstance) {
    // 路径切换：先关掉旧连接（清掉它可能留下的 WAL sidecar 句柄），
    // 再按新路径打开，避免新旧两个库的 -wal/-shm 混用。
    closeDatabase()
  }

  if (!isMemoryDatabase) {
    assertDirectoryWritable(dbPath)
  }

  // better-sqlite3 verbose callback type: (message?: unknown, ...additionalArgs: unknown[]) => void
  const verboseCallback =
    process.env.NODE_ENV === 'development'
      ? (((sql: unknown, ..._args: unknown[]) => {
          if (typeof sql === 'string') {
            logger.debug(sql, { category: 'db' })
          }
        }) as (message?: unknown, ...additionalArgs: unknown[]) => void)
      : undefined

  // 打开 + 探针 + 损坏自愈。损坏库会被改名隔离（保留证据）后重建空库，
  // 而不是把错误拖到第一次查询才爆，也不会静默删除生产数据文件。
  dbInstance = openDatabaseWithSelfHeal(dbPath, verboseCallback)
  dbPathInUse = dbPath

  // Enable performance optimizations (skip for memory databases and test environment)
  if (!isMemoryDatabase && process.env.NODE_ENV !== 'test') {
    dbInstance.pragma('journal_mode = WAL') // Write-Ahead Logging for better concurrency
    dbInstance.pragma('synchronous = NORMAL') // Faster writes with reasonable safety
    dbInstance.pragma('cache_size = -64000') // 64MB cache
    dbInstance.pragma('temp_store = MEMORY') // Store temp tables in memory
    dbInstance.pragma('mmap_size = 30000000000') // Use memory-mapped I/O for 30GB
    // SQLite 外键默认按连接关闭；中央连接统一开启，避免 FK 约束在普通请求路径失效。
    dbInstance.pragma('foreign_keys = ON')
    // 多进程/并发写等待上限，避免立即 SQLITE_BUSY。
    dbInstance.pragma('busy_timeout = 30000')
  }

  connectionCount = 1

  return dbInstance
}

/**
 * Get database connection from pool
 */
export async function getDatabaseAsync(): Promise<DatabaseConnection> {
  return getDatabase()
}

/**
 * Get database connection with connection pooling and transaction support
 */
export function getDatabase(): DatabaseConnection {
  const db = initializeDatabase()

  // Transaction state tracking
  let transactionDepth = 0

  const baseConnection = {
    query: (sql: string, params?: unknown[]) => {
      try {
        if (sql.trim().toLowerCase().startsWith('select')) {
          const stmt = prepareCached(db, sql)
          const result = params ? stmt.all(...params) : stmt.all()
          return Array.isArray(result) ? result : []
        } else {
          const stmt = prepareCached(db, sql)
          const result = stmt.run(...(params || []))
          return {
            changes: result?.changes ?? 0,
            lastInsertRowid:
              result?.lastInsertRowid !== undefined ? Number(result.lastInsertRowid) : undefined,
          }
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database Query Error]', error, {
          category: 'db',
          sql,
          params,
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        throw error
      }
    },

    queryRows: <T = Record<string, unknown>>(sql: string, params?: unknown[]): T[] => {
      try {
        const stmt = prepareCached(db, sql)
        const result = params && params.length > 0 ? stmt.all(...params) : stmt.all()
        return Array.isArray(result) ? (result as T[]) : []
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database QueryRows Error]', error, {
          category: 'db',
          sql,
          params,
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        throw error
      }
    },

    get: <T = Record<string, unknown>>(sql: string, params?: unknown[]): T | null => {
      try {
        const stmt = prepareCached(db, sql)
        const result = params && params.length > 0 ? stmt.get(...params) : stmt.get()
        // better-sqlite3 的 get() 无匹配时返回 undefined，
        // 但本接口声明的是 T | null —— 声明与实现不一致会让调用方
        // `if (row === null)` 判断失效。统一成 null。
        return (result ?? null) as T | null
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database Get Error]', error, {
          category: 'db',
          sql,
          params,
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        throw error
      }
    },

    exec: (sql: string, params?: unknown[]) => {
      try {
        // better-sqlite3 的 db.prepare() 只接受**单条**语句，
        // 传多语句会抛 "The supplied SQL string contains more than one statement"；
        // 而原生 db.exec() 一次能跑多条（迁移脚本、批量 DDL 都靠这个）。
        //
        // 所以：单条语句走 prepare().run()（能拿到精确的 changes /
        // lastInsertRowid）；多条语句拆开逐条跑。
        //
        // 注意：better-sqlite3 的 Database 实例**没有** totalChanges /
        // lastInsertRowid 属性（那是 node-sqlite3 的 API），
        // 所以只能用 run() 的返回值来统计。
        if (!params || params.length === 0) {
          const statements = sql
            .split(';')
            .map(stmt => stmt.trim())
            .map(stmt => {
              let rest = stmt
              while (rest.startsWith('--')) {
                const nl = rest.indexOf('\n')
                if (nl < 0) return ''
                rest = rest.slice(nl + 1).trimStart()
              }
              return rest
            })
            .filter(stmt => stmt.length > 0)

          if (statements.length > 1) {
            let changes = 0
            let lastInsertRowid: number | undefined
            for (const stmt of statements) {
              const r = prepareCached(db, stmt).run()
              changes += r?.changes ?? 0
              if (r?.lastInsertRowid !== undefined) {
                lastInsertRowid = Number(r.lastInsertRowid)
              }
            }
            return { changes, lastInsertRowid }
          }
        }

        const stmt = prepareCached(db, sql)
        // params 可能为 undefined —— 展开运算符要求可迭代对象
        const result = params ? stmt.run(...params) : stmt.run()
        return {
          changes: result?.changes ?? 0,
          lastInsertRowid:
            result?.lastInsertRowid !== undefined ? Number(result.lastInsertRowid) : undefined,
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database Exec Error]', error, {
          category: 'db',
          sql,
          params,
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        const enhancedError = new Error(`Database exec failed: ${errorMessage}`)
        enhancedError.name = 'DatabaseExecError'
        throw enhancedError
      }
    },

    prepare: (sql: string) => {
      const stmt = prepareCached(db, sql)
      return {
        run: (...params: unknown[]) => {
          try {
            const result = stmt.run(...params)
            return {
              changes: result?.changes ?? 0,
              lastInsertRowid:
                result?.lastInsertRowid !== undefined ? Number(result.lastInsertRowid) : undefined,
            }
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error)
            logger.error('[Database Prepare.Run Error]', error, {
              category: 'db',
              sql,
              params,
              error: errorMessage,
              timestamp: new Date().toISOString(),
            })
            const enhancedError = new Error(`Database prepare.run failed: ${errorMessage}`)
            enhancedError.name = 'DatabasePrepareRunError'
            throw enhancedError
          }
        },
        get: (...params: unknown[]) => {
          try {
            // 同 get()：better-sqlite3 未命中时返回 undefined，
            // 而本方法声明返回 null —— 统一成 null，别让声明和实现打架。
            return (stmt.get(...params) ?? null) as Record<string, unknown> | null
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error)
            logger.error('[Database Prepare.Get Error]', error, {
              category: 'db',
              sql,
              params,
              error: errorMessage,
              timestamp: new Date().toISOString(),
            })
            const enhancedError = new Error(`Database prepare.get failed: ${errorMessage}`)
            enhancedError.name = 'DatabasePrepareGetError'
            throw enhancedError
          }
        },
        all: (...params: unknown[]) => {
          try {
            const result = stmt.all(...params)
            return Array.isArray(result) ? (result as Record<string, unknown>[]) : []
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error)
            logger.error('[Database Prepare.All Error]', error, {
              category: 'db',
              sql,
              params,
              error: errorMessage,
              timestamp: new Date().toISOString(),
            })
            const enhancedError = new Error(`Database prepare.all failed: ${errorMessage}`)
            enhancedError.name = 'DatabasePrepareAllError'
            throw enhancedError
          }
        },
      }
    },

    pragma: (name: string, options?: { simple: boolean }) => {
      return db.pragma(name, options)
    },

    getConnection: () => db,

    batch: (statements: Array<{ sql: string; params?: unknown[] }>) => {
      try {
        const results: DatabaseResult[] = []
        const transaction = db.transaction(() => {
          for (const { sql, params } of statements) {
            const stmt = prepareCached(db, sql)
            const result = stmt.run(...(params || []))
            results.push({
              changes: result?.changes ?? 0,
              lastInsertRowid:
                result?.lastInsertRowid !== undefined ? Number(result.lastInsertRowid) : undefined,
            })
          }
        })
        transaction()
        return results
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database Batch Error]', error, {
          category: 'db',
          statementCount: statements.length,
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        const enhancedError = new Error(`Database batch failed: ${errorMessage}`)
        enhancedError.name = 'DatabaseBatchError'
        throw enhancedError
      }
    },

    // Transaction support methods
    beginTransaction: () => {
      try {
        if (transactionDepth === 0) {
          db.exec('BEGIN TRANSACTION')
          logger.debug('[Database] Transaction started', { category: 'db' })
        }
        transactionDepth++
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database BeginTransaction Error]', error, {
          category: 'db',
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        throw new Error(`Failed to begin transaction: ${errorMessage}`)
      }
    },

    commit: () => {
      try {
        if (transactionDepth === 0) {
          logger.warn('[Database] Attempted to commit with no active transaction', { category: 'db' })
          return
        }
        transactionDepth--
        if (transactionDepth === 0) {
          db.exec('COMMIT')
          logger.debug('[Database] Transaction committed', { category: 'db' })
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database Commit Error]', error, {
          category: 'db',
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        transactionDepth = 0 // Reset depth on error
        throw new Error(`Failed to commit transaction: ${errorMessage}`)
      }
    },

    rollback: () => {
      try {
        if (transactionDepth === 0) {
          logger.warn('[Database] Attempted to rollback with no active transaction', { category: 'db' })
          return
        }
        transactionDepth = 0 // Reset depth immediately
        db.exec('ROLLBACK')
        logger.debug('[Database] Transaction rolled back', { category: 'db' })
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error)
        logger.error('[Database Rollback Error]', error, {
          category: 'db',
          error: errorMessage,
          timestamp: new Date().toISOString(),
        })
        throw new Error(`Failed to rollback transaction: ${errorMessage}`)
      }
    },

    isInTransaction: () => {
      return transactionDepth > 0
    },
  }

  // Wrap with performance logging if enabled
  if (
    process.env.ENABLE_DB_PERFORMANCE_LOGGING === 'true' ||
    process.env.NODE_ENV === 'development'
  ) {
    try {
      // The wrapper mirrors the DatabaseConnection contract, but its `batch` return type
      // is declared as a Promise while the underlying implementation is synchronous.
      // Use the same explicit assertion as the fallback branch below so both paths
      // return a consistent DatabaseConnection.
      return withPerformanceLogging(baseConnection as unknown as DatabaseConnection)
    } catch {
      return baseConnection as unknown as DatabaseConnection
    }
  }

  return baseConnection as unknown as DatabaseConnection
}

/**
 * Close database connection
 */
export function closeDatabase(): void {
  if (dbInstance) {
    statementCache.delete(dbInstance)
    closeQuietly(dbInstance)
    dbInstance = null
    dbPathInUse = null
    connectionCount = 0
  }
}

/**
 * Get database statistics for monitoring
 */
export function getDatabaseStats(): {
  connectionCount: number
  isOpen: boolean
  isMemoryDatabase: boolean
} {
  return {
    connectionCount,
    isOpen: dbInstance !== null && dbInstance.open,
    isMemoryDatabase: dbPathInUse === ':memory:',
  }
}

/**
 * Execute VACUUM to optimize database
 */
export function vacuumDatabase(): void {
  if (dbInstance) {
    dbInstance.exec('VACUUM')
  }
}

/**
 * Analyze database tables for query optimization
 */
export function analyzeDatabase(): void {
  if (dbInstance) {
    dbInstance.exec('ANALYZE')
  }
}

/**
 * Get database size and statistics
 */
export function getDatabaseSize(): {
  pageSize: number
  pageCount: number
  freePages: number
  sizeInBytes: number
  sizeInMB: number
} | null {
  if (!dbInstance) return null

  try {
    const pageSize = dbInstance.pragma('page_size', { simple: true }) as number
    const pageCount = dbInstance.pragma('page_count', { simple: true }) as number
    const freePages = dbInstance.pragma('freelist_count', { simple: true }) as number
    const sizeInBytes = pageSize * pageCount

    return {
      pageSize,
      pageCount,
      freePages,
      sizeInBytes,
      sizeInMB: sizeInBytes / (1024 * 1024),
    }
  } catch {
    return null
  }
}
