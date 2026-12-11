/**
 * Data Pipeline — SQLite 源读取器
 * @module lib/data-pipeline/source
 *
 * 职责：
 *  - 从 SQLite 表按 batchSize 分页读取
 *  - 支持增量游标（cursorColumn + since）：只取游标值 **大于** since 的行
 *  - 排序稳定，保证断点续跑不漏行不重行
 */

import {
  quoteIdentifier,
  tableExists,
  type SqliteDatabaseLike,
} from './sqlite'
import { PipelineValidationError, type PipelineConfig, type PipelineRecord } from './types'

/** 支持分页读取的源 */
export interface SqlitePipelineSource {
  /** 读取全部（受 since 约束）记录 */
  read(config: PipelineConfig, since?: string | number): Promise<PipelineRecord[]>
  /** 读取一批（受 since + limit 约束）记录 */
  readBatch(
    config: PipelineConfig,
    since?: string | number,
    limit?: number
  ): Promise<PipelineRecord[]>
  /** 读取结果里携带的最大游标值（无游标列时返回 undefined） */
  maxCursor(config: PipelineConfig, since?: string | number): Promise<string | number | undefined>
}

/** 游标比较：数字按数值比，字符串按字典序比，混合时降级为字符串比较 */
export function compareCursor(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') {
    return a === b ? 0 : a < b ? -1 : 1
  }
  const sa = a === null || a === undefined ? '' : String(a)
  const sb = b === null || b === undefined ? '' : String(b)
  return sa === sb ? 0 : sa < sb ? -1 : 1
}

/** 从记录里取游标值（记录里没有该列时返回 undefined） */
export function extractCursor(record: PipelineRecord, cursorColumn?: string): unknown {
  if (!cursorColumn) return undefined
  const value = record?.[cursorColumn]
  // 文档契约：记录里没有该列时返回 undefined（旧实现返回 null，
  // 与 computeMaxCursor 的 undefined 判定叠加后形成隐含双空值语义）
  return value === undefined ? undefined : value
}

/**
 * 创建 SQLite 源读取器。
 * @param db 任意满足 SqliteDatabaseLike 的连接（better-sqlite3 原生连接、仓库 db 层连接、内存库）
 */
export function createSqliteSource(db: SqliteDatabaseLike): SqlitePipelineSource {
  function assertSourceTable(config: PipelineConfig): void {
    if (!config.sourceTable || typeof config.sourceTable !== 'string') {
      throw new PipelineValidationError('sourceTable is required for SQLite source')
    }
    if (!tableExists(db, config.sourceTable)) {
      throw new PipelineValidationError(`source table does not exist: ${config.sourceTable}`)
    }
  }

  function buildQuery(
    config: PipelineConfig,
    since: string | number | undefined,
    limit: number | undefined,
    offset: number
  ): { sql: string; params: unknown[] } {
    const table = quoteIdentifier(config.sourceTable)
    const cursorColumn = config.cursorColumn
    const params: unknown[] = []
    let where = ''
    if (cursorColumn && since !== undefined && since !== null) {
      where = ` WHERE ${quoteIdentifier(cursorColumn)} > ?`
      params.push(since)
    }
    // 排序：有游标列就按游标列升序（无游标列按 rowid，保持稳定顺序）
    // 视图没有 rowid（tableExists 把 view 也算作存在的源，见 sqlite.ts），
    // 对视图 ORDER BY rowid 会直接抛 SqliteError，故视图无游标时不加排序。
    let orderBy: string
    if (cursorColumn) {
      orderBy = ` ORDER BY ${quoteIdentifier(cursorColumn)} ASC`
    } else {
      const meta = db
        .prepare(`SELECT type FROM sqlite_master WHERE name = ? LIMIT 1`)
        .get(config.sourceTable) as { type?: unknown } | undefined
      orderBy = meta?.type === 'view' ? '' : ' ORDER BY rowid ASC'
    }
    let sql = `SELECT * FROM ${table}${where}${orderBy}`
    if (limit !== undefined && limit > 0) {
      sql += ' LIMIT ? OFFSET ?'
      params.push(limit, offset)
    }
    return { sql, params }
  }

  async function readBatch(
    config: PipelineConfig,
    since?: string | number,
    limit?: number
  ): Promise<PipelineRecord[]> {
    assertSourceTable(config)
    const { sql, params } = buildQuery(config, since, limit, 0)
    const rows = db.prepare(sql).all(...params)
    return rows as PipelineRecord[]
  }

  async function read(
    config: PipelineConfig,
    since?: string | number
  ): Promise<PipelineRecord[]> {
    assertSourceTable(config)
    const batchSize =
      typeof config.batchSize === 'number' && config.batchSize > 0 ? config.batchSize : 100
    const out: PipelineRecord[] = []
    let offset = 0
    // 分页读取：每次一批，最后一批可能不足 batchSize
    for (;;) {
      const { sql, params } = buildQuery(config, since, batchSize, offset)
      const rows = db.prepare(sql).all(...params) as PipelineRecord[]
      out.push(...rows)
      if (rows.length < batchSize) break
      offset += batchSize
    }
    return out
  }

  async function maxCursor(
    config: PipelineConfig,
    since?: string | number
  ): Promise<string | number | undefined> {
    assertSourceTable(config)
    const cursorColumn = config.cursorColumn
    if (!cursorColumn) return undefined
    const table = quoteIdentifier(config.sourceTable)
    const col = quoteIdentifier(cursorColumn)
    const params: unknown[] = []
    let where = ''
    if (since !== undefined && since !== null) {
      where = ` WHERE ${col} > ?`
      params.push(since)
    }
    const row = db.prepare(`SELECT MAX(${col}) AS m FROM ${table}${where}`).get(...params) as
      | { m?: unknown }
      | undefined
    const value = row?.m
    if (value === undefined || value === null) return undefined
    return value as string | number
  }

  return { read, readBatch, maxCursor }
}
