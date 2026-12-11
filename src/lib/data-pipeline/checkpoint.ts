/**
 * Data Pipeline — 游标持久化（checkpoint）
 * @module lib/data-pipeline/checkpoint
 *
 * 基于仓库已有的 db 层（src/lib/db）或任意 SQLite 连接保存断点，
 * 供断点续跑使用。表结构：
 *
 *   pipeline_checkpoints (
 *     name         TEXT PRIMARY KEY,
 *     cursor_value TEXT NOT NULL,
 *     updated_at   TEXT NOT NULL
 *   )
 *
 * 游标值统一以字符串存储；数值游标 load 时会还原为 number。
 */

import { quoteIdentifier, type DbLayerConnection, type SqliteDatabaseLike } from './sqlite'
import type { PipelineCheckpoint } from './types'

/** 默认 checkpoint 表名 */
export const DEFAULT_CHECKPOINT_TABLE = 'pipeline_checkpoints'

export interface SqliteCheckpointStore extends PipelineCheckpoint {
  /** 删除某个 checkpoint */
  clear(name: string): Promise<void>
  /** 列出全部 checkpoint */
  list(): Promise<Array<{ name: string; cursor: string | number }>>
}

function ensureTable(db: SqliteDatabaseLike, table: string): void {
  db.prepare(
    `CREATE TABLE IF NOT EXISTS ${quoteIdentifier(table)} (
       name TEXT PRIMARY KEY,
       cursor_value TEXT NOT NULL,
       updated_at TEXT NOT NULL
     )`
  ).run()
}

/**
 * 创建基于 SQLite 的 checkpoint 存储。
 * @param db 任意满足 SqliteDatabaseLike 的连接
 * @param table checkpoint 表名，默认 pipeline_checkpoints
 */
export function createSqliteCheckpointStore(
  db: SqliteDatabaseLike,
  table: string = DEFAULT_CHECKPOINT_TABLE
): SqliteCheckpointStore {
  const tableName = table || DEFAULT_CHECKPOINT_TABLE

  async function load(name: string): Promise<string | number | undefined> {
    if (!name) return undefined
    ensureTable(db, tableName)
    const row = db
      .prepare(`SELECT cursor_value FROM ${quoteIdentifier(tableName)} WHERE name = ?`)
      .get(name) as { cursor_value?: unknown } | undefined
    const raw = row?.cursor_value
    if (raw === undefined || raw === null) return undefined
    const text = String(raw)
    // 数值游标还原成 number，避免 `cursor > ?` 比较时类型错乱
    if (text !== '' && !Number.isNaN(Number(text)) && /^-?\d+(\.\d+)?$/.test(text)) {
      return Number(text)
    }
    return text
  }

  async function save(name: string, cursor: string | number): Promise<void> {
    if (!name) throw new Error('checkpoint name is required')
    if (cursor === undefined || cursor === null) {
      throw new Error('checkpoint cursor is required')
    }
    ensureTable(db, tableName)
    db.prepare(
      `INSERT INTO ${quoteIdentifier(tableName)} (name, cursor_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET cursor_value = excluded.cursor_value,
                                       updated_at = excluded.updated_at`
    ).run(name, String(cursor), new Date().toISOString())
  }

  async function clear(name: string): Promise<void> {
    ensureTable(db, tableName)
    db.prepare(`DELETE FROM ${quoteIdentifier(tableName)} WHERE name = ?`).run(name)
  }

  async function list(): Promise<Array<{ name: string; cursor: string | number }>> {
    ensureTable(db, tableName)
    const rows = db
      .prepare(`SELECT name, cursor_value FROM ${quoteIdentifier(tableName)}`)
      .all() as Array<{ name?: unknown; cursor_value?: unknown }>
    return rows.map((row) => ({
      name: String(row.name ?? ''),
      cursor: String(row.cursor_value ?? ''),
    }))
  }

  return { load, save, clear, list }
}

/** 内存版 checkpoint（测试 / 无 db 场景） */
export function createMemoryCheckpointStore(): SqliteCheckpointStore {
  const store = new Map<string, string | number>()
  return {
    async load(name: string) {
      return store.get(name)
    },
    async save(name: string, cursor: string | number) {
      store.set(name, cursor)
    },
    async clear(name: string) {
      store.delete(name)
    },
    async list() {
      return Array.from(store.entries()).map(([name, cursor]) => ({ name, cursor }))
    },
  }
}

/**
 * 基于仓库 db 层（src/lib/db/connection 的 DatabaseConnection）的 checkpoint 存储。
 * 与 createSqliteCheckpointStore 的区别：走仓库统一的连接池 / 日志 / 自愈逻辑，
 * 而不是自己 new 一个 better-sqlite3 连接。
 *
 * @param conn 仓库 db 层的连接（getDatabaseAsync() 的返回值）
 * @param table checkpoint 表名，默认 pipeline_checkpoints
 */
export function createDbLayerCheckpointStore(
  conn: DbLayerConnection,
  table: string = DEFAULT_CHECKPOINT_TABLE
): SqliteCheckpointStore {
  const tableName = table || DEFAULT_CHECKPOINT_TABLE
  const quoted = quoteIdentifier(tableName)

  const ensure = (): void => {
    conn.exec(
      `CREATE TABLE IF NOT EXISTS ${quoted} (
         name TEXT PRIMARY KEY,
         cursor_value TEXT NOT NULL,
         updated_at TEXT NOT NULL
       )`
    )
  }

  const restore = (raw: unknown): string | number | undefined => {
    if (raw === undefined || raw === null) return undefined
    const text = String(raw)
    if (text !== '' && /^-?\d+(\.\d+)?$/.test(text)) return Number(text)
    return text
  }

  return {
    async load(name: string) {
      if (!name) return undefined
      ensure()
      const row = conn
        .prepare(`SELECT cursor_value FROM ${quoted} WHERE name = ?`)
        .get(name) as { cursor_value?: unknown } | null
      return restore(row?.cursor_value)
    },
    async save(name: string, cursor: string | number) {
      if (!name) throw new Error('checkpoint name is required')
      if (cursor === undefined || cursor === null) {
        throw new Error('checkpoint cursor is required')
      }
      ensure()
      conn
        .prepare(
          `INSERT INTO ${quoted} (name, cursor_value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(name) DO UPDATE SET cursor_value = excluded.cursor_value,
                                           updated_at = excluded.updated_at`
        )
        .run(name, String(cursor), new Date().toISOString())
    },
    async clear(name: string) {
      ensure()
      conn.prepare(`DELETE FROM ${quoted} WHERE name = ?`).run(name)
    },
    async list() {
      ensure()
      const rows = conn.prepare(`SELECT name, cursor_value FROM ${quoted}`).all() as Array<{
        name?: unknown
        cursor_value?: unknown
      }>
      return rows.map((row) => ({
        name: String(row.name ?? ''),
        cursor: String(row.cursor_value ?? ''),
      }))
    },
  }
}
