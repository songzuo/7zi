/**
 * Data Pipeline — SQLite 目标写入器
 * @module lib/data-pipeline/sink
 *
 * 三种写入模式：
 *  - insert  ：直接 INSERT，主键冲突报错（由错误策略处理）
 *  - upsert  ：INSERT ... ON CONFLICT(pk) DO UPDATE，幂等（重复写不产生重复行）
 *  - replace ：INSERT OR REPLACE，整行替换
 *
 * 所有模式都按批（transaction）写入，保证批内要么全成要么全败。
 */

import {
  listColumns,
  quoteIdentifier,
  runInTransaction,
  tableExists,
  type SqliteDatabaseLike,
} from './sqlite'
import { PipelineValidationError, type PipelineConfig, type PipelineRecord } from './types'

export interface SinkWriteResult {
  written: number
  skipped: number
}

/** 支持写入的目标 */
export interface SqlitePipelineSink {
  write(records: PipelineRecord[], config: PipelineConfig): Promise<SinkWriteResult>
  /** 把坏行写入隔离表 */
  quarantine(
    records: Array<{ index: number; record: PipelineRecord | null; message: string }>,
    config: PipelineConfig
  ): Promise<number>
}

/** 默认隔离表名 */
export const DEFAULT_QUARANTINE_TABLE = 'pipeline_quarantine'

/**
 * 归一化记录：去掉 undefined 值，保留 null。
 * better-sqlite3 对 undefined 参数会报错，所以必须清洗。
 */
export function normalizeRecord(record: PipelineRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(record ?? {})) {
    if (value === undefined) continue
    out[key] = value
  }
  return out
}

/** 一批记录里出现的所有列名（保持首次出现顺序） */
export function collectColumns(records: PipelineRecord[]): string[] {
  const seen = new Set<string>()
  const cols: string[] = []
  for (const record of records) {
    for (const key of Object.keys(record ?? {})) {
      if (!seen.has(key)) {
        seen.add(key)
        cols.push(key)
      }
    }
  }
  return cols
}

/** 创建 SQLite 目标写入器 */
export function createSqliteSink(db: SqliteDatabaseLike): SqlitePipelineSink {
  function assertDestinationTable(config: PipelineConfig): void {
    if (!config.destinationTable || typeof config.destinationTable !== 'string') {
      throw new PipelineValidationError('destinationTable is required for SQLite sink')
    }
    if (!tableExists(db, config.destinationTable)) {
      throw new PipelineValidationError(
        `destination table does not exist: ${config.destinationTable}`
      )
    }
  }

  function assertPrimaryKey(config: PipelineConfig): void {
    if (!config.primaryKey || typeof config.primaryKey !== 'string') {
      throw new PipelineValidationError('primaryKey is required for upsert mode')
    }
  }

  function buildStatements(
    records: PipelineRecord[],
    config: PipelineConfig
  ): Array<{ sql: string; params: unknown[] }> {
    // 目标表结构是写入的准绳：源里多出来的列（没被映射、目标表也没有）
    // 直接丢弃，而不是让 SQLite 报 "no column named ..."。
    const destColumns = new Set(listColumns(db, config.destinationTable))
    const columns = collectColumns(records).filter((c) => destColumns.has(c))
    if (columns.length === 0) {
      throw new PipelineValidationError('cannot write records without any column')
    }
    const table = quoteIdentifier(config.destinationTable)
    const quotedCols = columns.map(quoteIdentifier).join(', ')
    const placeholders = columns.map(() => '?').join(', ')

    if (config.mode === 'upsert') {
      assertPrimaryKey(config)
      const pk = config.primaryKey as string
      if (!columns.includes(pk)) {
        throw new PipelineValidationError(
          `primaryKey column "${pk}" is missing from the record to write`
        )
      }
      const updateCols = columns.filter((c) => c !== pk)
      const conflictTarget = quoteIdentifier(pk)
      // 幂等核心：ON CONFLICT(pk) DO UPDATE —— 同主键重复写只更新，不新增行。
      const setClause =
        updateCols.length > 0
          ? `DO UPDATE SET ${updateCols.map((c) => `${quoteIdentifier(c)} = excluded.${quoteIdentifier(c)}`).join(', ')}`
          : `DO NOTHING`
      const sql = `INSERT INTO ${table} (${quotedCols}) VALUES (${placeholders}) ON CONFLICT(${conflictTarget}) ${setClause}`
      return records.map((record) => {
        const normalized = normalizeRecord(record)
        return {
          sql,
          params: columns.map((c) => (c in normalized ? normalized[c] : null)),
        }
      })
    }

    if (config.mode === 'replace') {
      const sql = `INSERT OR REPLACE INTO ${table} (${quotedCols}) VALUES (${placeholders})`
      return records.map((record) => {
        const normalized = normalizeRecord(record)
        return {
          sql,
          params: columns.map((c) => (c in normalized ? normalized[c] : null)),
        }
      })
    }

    // insert
    const sql = `INSERT INTO ${table} (${quotedCols}) VALUES (${placeholders})`
    return records.map((record) => {
      const normalized = normalizeRecord(record)
      return {
        sql,
        params: columns.map((c) => (c in normalized ? normalized[c] : null)),
      }
    })
  }

  async function write(
    records: PipelineRecord[],
    config: PipelineConfig
  ): Promise<SinkWriteResult> {
    if (!records || records.length === 0) {
      return { written: 0, skipped: 0 }
    }
    assertDestinationTable(config)
    const statements = buildStatements(records, config)
    let written = 0
    runInTransaction(db, () => {
      for (const stmt of statements) {
        const res = db.prepare(stmt.sql).run(...stmt.params)
        written += res?.changes ?? 0
      }
      return written
    })
    return { written, skipped: 0 }
  }

  async function quarantine(
    records: Array<{ index: number; record: PipelineRecord | null; message: string }>,
    config: PipelineConfig
  ): Promise<number> {
    if (!records || records.length === 0) return 0
    const table = quoteIdentifier(DEFAULT_QUARANTINE_TABLE)
    db.prepare(
      `CREATE TABLE IF NOT EXISTS ${table} (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         pipeline TEXT NOT NULL,
         source TEXT,
         destination TEXT,
         row_index INTEGER NOT NULL,
         payload TEXT NOT NULL,
         error_message TEXT NOT NULL,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`
    ).run()
    const insert = db.prepare(
      `INSERT INTO ${table} (pipeline, source, destination, row_index, payload, error_message)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    let count = 0
    runInTransaction(db, () => {
      for (const item of records) {
        insert.run(
          config.name ?? '',
          config.source ?? '',
          config.destination ?? '',
          item.index,
          JSON.stringify(item.record ?? null),
          item.message
        )
        count += 1
      }
      return count
    })
    return count
  }

  return { write, quarantine }
}
