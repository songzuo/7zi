/**
 * Data Pipeline — SQLite 适配层
 * @module lib/data-pipeline/sqlite
 *
 * 管道内部只依赖一个极小的 SQLite 抽象（prepare → all/get/run），
 * 这样既能吃 better-sqlite3 原生连接，也能吃仓库里 `src/lib/db` 的
 * DatabaseConnection（它已经自带事务/日志包装），测试还能塞内存库。
 */

/** 单条 SQL 语句的最小抽象 */
export interface SqliteStatementLike {
  all(...params: unknown[]): unknown[]
  get(...params: unknown[]): unknown
  run(...params: unknown[]): { changes?: number }
}

/** 数据库连接的最小抽象 */
export interface SqliteDatabaseLike {
  prepare(sql: string): SqliteStatementLike
  /**
   * 可选事务包装（better-sqlite3 原生连接提供）。
   * 注意：实现必须能脱离调用者 `this` 工作，或由调用方 `.call(db, fn)` 绑定；
   * 见 runInTransaction 的说明。
   */
  transaction?: (fn: () => unknown) => unknown
}

/**
 * 运行时探测事务包装（better-sqlite3 原生连接提供 db.transaction）。
 * 不写进接口签名，避免与 better-sqlite3 的重载类型不兼容。
 */
export function runInTransaction<T>(db: SqliteDatabaseLike, fn: () => T): T {
  const candidate = (db as unknown as {
    transaction?: (fn: () => unknown) => unknown
  }).transaction
  if (typeof candidate === 'function') {
    // better-sqlite3 的 transaction(fn) 依赖 `this`（`this[cppdb]`）构造事务控制器，
    // 把它从 db 上拆下来裸调用会丢 `this` 并抛 TypeError
    // "Cannot read properties of undefined (reading 'Symbol()')"。
    const wrapped = candidate.call(db, fn)
    if (typeof wrapped === 'function') {
      return (wrapped as () => T)()
    }
    // 已经是执行结果
    return wrapped as T
  }
  return fn()
}

/** better-sqlite3 原生 Database 的类型（局部声明，避免顶层依赖） */
export interface NativeSqliteDatabase {
  prepare(sql: string): {
    all(...params: unknown[]): unknown[]
    get(...params: unknown[]): unknown
    run(...params: unknown[]): { changes?: number }
  }
  /** better-sqlite3 原生连接提供的事务包装（可选，老版本/同类连接可能没有） */
  transaction?: (fn: () => unknown) => unknown
}

/** 仓库 db 层的 DatabaseConnection 的最小形状 */
export interface DbLayerConnection {
  prepare(sql: string): {
    run(...params: unknown[]): { changes?: number }
    get(...params: unknown[]): unknown
    all(...params: unknown[]): unknown[]
  }
  /** 仓库 db 层 DatabaseConnection 的原生 exec（多条语句 DDL / 事务用） */
  exec(sql: string, params?: unknown[]): unknown
}

/** 把任意符合 SqliteDatabaseLike 的对象原样返回（已经是目标形状） */
export function toSqliteDatabase(db: SqliteDatabaseLike): SqliteDatabaseLike {
  return db
}

/**
 * 把 better-sqlite3 原生连接包装成管道内部接口。
 * better-sqlite3 的 `all()` 返回行数组，`get()` 无匹配时返回 undefined。
 */
export function adaptNativeDatabase(db: NativeSqliteDatabase): SqliteDatabaseLike {
  const adapted: SqliteDatabaseLike = {
    prepare(sql: string): SqliteStatementLike {
      const stmt = db.prepare(sql)
      return {
        all: (...params: unknown[]) => stmt.all(...params),
        get: (...params: unknown[]) => stmt.get(...params),
        run: (...params: unknown[]) => stmt.run(...params),
      }
    },
  }
  // 旧实现只转发 prepare，把 transaction 丢了 —— 经过 adaptNativeDatabase 的
  // 连接实际是无事务裸跑的，sink 声称的「批内全成全败」对原生连接并不成立。
  // 这里转发原生 transaction（绑定到原生 db 上调用，避开 this 脱绑）。
  const nativeTransaction = (db as NativeSqliteDatabase).transaction
  if (typeof nativeTransaction === 'function') {
    adapted.transaction = ((fn: () => unknown) =>
      nativeTransaction.call(db, fn)) as SqliteDatabaseLike['transaction']
  }
  return adapted
}

/**
 * 把仓库 db 层（src/lib/db/connection）的 DatabaseConnection 包装成管道内部接口。
 */
export function adaptDbLayerConnection(conn: DbLayerConnection): SqliteDatabaseLike {
  return {
    prepare(sql: string): SqliteStatementLike {
      const stmt = conn.prepare(sql)
      return {
        all: (...params: unknown[]) => stmt.all(...params),
        get: (...params: unknown[]) => stmt.get(...params),
        run: (...params: unknown[]) => stmt.run(...params),
      }
    },
  }
}

/** 标识符转义：只允许裸标识符被双引号包裹，杜绝 SQL 注入 */
export function quoteIdentifier(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`
}

/** 读取表的列名列表（PRAGMA table_info） */
export function listColumns(db: SqliteDatabaseLike, table: string): string[] {
  const rows = db.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all()
  return rows
    .map((row) => (row as { name?: unknown })?.name)
    .filter((name): name is string => typeof name === 'string')
}

/** 表是否存在 */
export function tableExists(db: SqliteDatabaseLike, table: string): boolean {
  const row = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name = ? LIMIT 1`
    )
    .get(table)
  return row !== undefined && row !== null
}

/**
 * 表上是否声明了 primary key（PRAGMA table_info 的 pk 字段 > 0）。
 * 只认单列主键；复合主键不在本管道支持范围内。
 */
export function hasPrimaryKey(db: SqliteDatabaseLike, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${quoteIdentifier(table)})`).all()
  return rows.some((row) => {
    const r = row as { name?: unknown; pk?: unknown }
    return r?.name === column && typeof r.pk === 'number' && r.pk > 0
  })
}
