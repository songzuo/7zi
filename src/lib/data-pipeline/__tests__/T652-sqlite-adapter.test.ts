/**
 * T652 — data-pipeline 覆盖补齐：sqlite 适配层 / source / sink / checkpoint
 *
 * 真实缺陷回归（修复前探针实测）：
 * - runInTransaction 把 db.transaction 解绑裸调用：better-sqlite3 原生连接
 *   的 transaction(fn) 依赖 this[cppdb]，裸调用抛
 *   TypeError "Cannot read properties of undefined (reading 'Symbol()')"。
 *   同文件所有既有测试都经 adaptNativeDatabase 包装（无 transaction 属性），
 *   恰好绕开了这条崩溃路径。
 * - adaptNativeDatabase 只转发 prepare，把原生 transaction 丢掉：
 *   sink 声称的「按批 transaction 写入、批内全成全败」经适配器后不成立，
 *   批写中途失败会留下半截数据。
 * - extractCursor 文档契约返回 undefined，旧实现返回 null。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import {
  adaptNativeDatabase,
  adaptDbLayerConnection,
  toSqliteDatabase,
  quoteIdentifier,
  listColumns,
  tableExists,
  hasPrimaryKey,
  runInTransaction,
  type DbLayerConnection,
} from '../sqlite'
import { createSqliteSink } from '../sink'
import { createSqliteSource, compareCursor, extractCursor } from '../source'
import {
  createSqliteCheckpointStore,
  createMemoryCheckpointStore,
  createDbLayerCheckpointStore,
} from '../checkpoint'
import type { PipelineConfig } from '../types'

let raw: Database.Database

beforeEach(() => {
  raw = new Database(':memory:')
  raw.exec(`
    CREATE TABLE dest (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      score INTEGER,
      created_at INTEGER
    );
    CREATE VIEW dest_view AS SELECT id, name FROM dest;
    CREATE TABLE no_pk (a TEXT, b TEXT);
  `)
})

afterEach(() => {
  try {
    raw.close()
  } catch {
    /* ignore */
  }
  vi.useRealTimers()
})

function baseConfig(overrides: Partial<PipelineConfig> = {}): PipelineConfig {
  return {
    name: 't652-pipeline',
    source: 'src-db',
    destination: 'dest-db',
    sourceTable: 'dest',
    destinationTable: 'dest',
    primaryKey: 'id',
    mode: 'upsert',
    ...overrides,
  }
}

function destRows(): Record<string, unknown>[] {
  return raw.prepare('SELECT * FROM dest ORDER BY id').all() as Record<string, unknown>[]
}

// ================================================================
// runInTransaction / adaptNativeDatabase（真实缺陷回归）
// ================================================================

describe('T652 / runInTransaction', () => {
  it('原生 better-sqlite3 连接：事务内写入生效（绑定 this 修复回归）', () => {
    const result = runInTransaction(raw as never, () => {
      raw.prepare('INSERT INTO dest (id, name) VALUES (?, ?)').run(1, 'a')
      return 'done'
    })
    expect(result).toBe('done')
    expect(destRows()).toHaveLength(1)
  })

  it('原生 better-sqlite3 连接：回调抛错时整批回滚', () => {
    runInTransaction(raw as never, () => {
      raw.prepare('INSERT INTO dest (id, name) VALUES (?, ?)').run(1, 'a')
    })
    expect(() =>
      runInTransaction(raw as never, () => {
        raw.prepare('INSERT INTO dest (id, name) VALUES (?, ?)').run(2, 'b')
        throw new Error('mid-batch failure')
      })
    ).toThrow('mid-batch failure')
    expect(destRows().map((r) => r.id)).toEqual([1])
  })

  it('adaptNativeDatabase 转发原生 transaction：sink 整批回滚不留半截', async () => {
    // 第二行 name 为 UNIQUE 冲突，批写中途失败；
    // 若 transaction 被适配器丢弃，第一行会残留半截数据。
    const sink = createSqliteSink(adaptNativeDatabase(raw))
    await expect(
      sink.write(
        [
          { id: 1, name: 'dup' },
          { id: 2, name: 'dup' },
        ],
        baseConfig({ mode: 'insert' })
      )
    ).rejects.toThrow()
    expect(destRows()).toHaveLength(0)
  })

  it('无 transaction 属性的连接：runInTransaction 直接执行回调', () => {
    const plain = adaptNativeDatabase(raw)
    // 删掉 transaction 模拟老式/同类连接
    delete (plain as { transaction?: unknown }).transaction
    const out = runInTransaction(plain, () => 42)
    expect(out).toBe(42)
  })

  it('createSqliteSink 直吃原生连接可写', async () => {
    const sink = createSqliteSink(raw as never)
    const result = await sink.write(
      [{ id: 1, name: 'a' }],
      baseConfig({ mode: 'insert' })
    )
    expect(result.written).toBe(1)
    expect(destRows()).toHaveLength(1)
  })

  it('adaptDbLayerConnection 形状：prepare/all/get/run 透传', () => {
    const shaped: DbLayerConnection = {
      prepare(sql: string) {
        const stmt = raw.prepare(sql)
        return {
          run: (...params: unknown[]) => {
            const r = stmt.run(...params)
            return { changes: r.changes }
          },
          get: (...params: unknown[]) => stmt.get(...params) ?? null,
          all: (...params: unknown[]) => stmt.all(...params),
        }
      },
    }
    const db = adaptDbLayerConnection(shaped)
    db.prepare('INSERT INTO dest (id, name) VALUES (?, ?)').run(7, 'g')
    const row = db.prepare('SELECT name FROM dest WHERE id = ?').get(7) as Record<
      string,
      unknown
    >
    expect(row.name).toBe('g')
    const all = db.prepare('SELECT id FROM dest ORDER BY id').all() as Record<
      string,
      unknown
    >[]
    expect(all).toHaveLength(1)
  })

  it('toSqliteDatabase 原样返回同一引用', () => {
    const db = adaptNativeDatabase(raw)
    expect(toSqliteDatabase(db)).toBe(db)
  })
})

// ================================================================
// 标识符与表结构探测
// ================================================================

describe('T652 / sqlite 探测辅助', () => {
  it('quoteIdentifier 转义内部双引号防注入', () => {
    expect(quoteIdentifier('a"b')).toBe('"a""b"')
    expect(quoteIdentifier('plain')).toBe('"plain"')
    expect(quoteIdentifier('x"; DROP TABLE dest; --')).toBe('"x""; DROP TABLE dest; --"')
  })

  it('listColumns 返回列名；不存在的表返回空', () => {
    const cols = listColumns(adaptNativeDatabase(raw), 'dest')
    expect(cols).toContain('id')
    expect(cols).toContain('name')
    expect(listColumns(adaptNativeDatabase(raw), 'no_such')).toEqual([])
  })

  it('tableExists 区分表/视图/缺失', () => {
    const db = adaptNativeDatabase(raw)
    expect(tableExists(db, 'dest')).toBe(true)
    expect(tableExists(db, 'dest_view')).toBe(true)
    expect(tableExists(db, 'ghost')).toBe(false)
  })

  it('hasPrimaryKey 只认单列主键列', () => {
    const db = adaptNativeDatabase(raw)
    expect(hasPrimaryKey(db, 'dest', 'id')).toBe(true)
    expect(hasPrimaryKey(db, 'dest', 'name')).toBe(false)
    expect(hasPrimaryKey(db, 'no_pk', 'a')).toBe(false)
  })

  it('listColumns 对注入式表名只做字面查询不报错', () => {
    const db = adaptNativeDatabase(raw)
    expect(() => listColumns(db, 'dest"; DROP TABLE dest; --')).not.toThrow()
    expect(destRows()).toHaveLength(0)
    expect(tableExists(db, 'dest')).toBe(true)
  })
})

// ================================================================
// compareCursor / extractCursor（契约修复回归）
// ================================================================

describe('T652 / 游标工具', () => {
  it('extractCursor 缺失列返回 undefined（文档契约回归）', () => {
    expect(extractCursor({ a: 1 }, 'missing')).toBeUndefined()
    expect(extractCursor(null as never, 'c')).toBeUndefined()
    expect(extractCursor({}, undefined)).toBeUndefined()
  })

  it('extractCursor 保留 null 值本身（列存在且为 null）', () => {
    expect(extractCursor({ c: null }, 'c')).toBeNull()
    expect(extractCursor({ c: 0 }, 'c')).toBe(0)
  })

  it('compareCursor 数字按数值、字符串按字典序', () => {
    expect(compareCursor(10, 9)).toBeGreaterThan(0)
    expect(compareCursor('b', 'a')).toBeGreaterThan(0)
    expect(compareCursor('a', 'a')).toBe(0)
    expect(compareCursor(null, '')).toBe(0)
    expect(compareCursor(undefined, null)).toBe(0)
  })

  it('compareCursor 混合类型降级字符串比较', () => {
    expect(compareCursor(10, '9')).toBeLessThan(0) // '10' < '9'
    expect(compareCursor('9', 10)).toBeGreaterThan(0)
  })
})

// ================================================================
// checkpoint 扩展面
// ================================================================

describe('T652 / checkpoint', () => {
  it('sqlite store：空 name 的 load 返回 undefined，save 抛错', async () => {
    const store = createSqliteCheckpointStore(adaptNativeDatabase(raw))
    expect(await store.load('')).toBeUndefined()
    await expect(store.save('', 1)).rejects.toThrow()
  })

  it('sqlite store：null/undefined 游标 save 抛错；0 游标可存', async () => {
    const store = createSqliteCheckpointStore(adaptNativeDatabase(raw))
    await expect(store.save('p', null as never)).rejects.toThrow()
    await store.save('p', 0)
    expect(await store.load('p')).toBe(0)
  })

  it('sqlite store：list 返回已存条目名（含字符串游标）', async () => {
    const store = createSqliteCheckpointStore(adaptNativeDatabase(raw))
    await store.save('a', 42)
    await store.save('b', '2026-01-01')
    const listed = await store.list()
    const byName = new Map(listed.map((entry) => [entry.name, entry.cursor]))
    expect(byName.size).toBe(2)
    expect(String(byName.get('a'))).toBe('42')
    expect(byName.get('b')).toBe('2026-01-01')
  })

  it('sqlite store：自定义表名隔离', async () => {
    const db = adaptNativeDatabase(raw)
    const storeA = createSqliteCheckpointStore(db, 'cp_a')
    const storeB = createSqliteCheckpointStore(db, 'cp_b')
    await storeA.save('shared-name', 1)
    expect(await storeA.load('shared-name')).toBe(1)
    expect(await storeB.load('shared-name')).toBeUndefined()
  })

  it('memory store：clear 后 load 为空，list 同步缩减', async () => {
    const store = createMemoryCheckpointStore()
    await store.save('x', 7)
    await store.save('y', 's')
    await store.clear('x')
    expect(await store.load('x')).toBeUndefined()
    expect((await store.list()).map((entry) => entry.name)).toEqual(['y'])
  })

  it('db-layer store：load 还原数值游标、save 覆盖旧值', async () => {
    const shaped: DbLayerConnection = {
      prepare(sql: string) {
        const stmt = raw.prepare(sql)
        return {
          run: (...params: unknown[]) => {
            const r = stmt.run(...params)
            return { changes: r.changes }
          },
          get: (...params: unknown[]) => (stmt.get(...params) ?? null) as unknown,
          all: (...params: unknown[]) => stmt.all(...params),
        }
      },
    }
    // createDbLayerCheckpointStore 走 conn.exec 建表
    const conn = {
      ...shaped,
      exec: (sql: string) => {
        raw.exec(sql)
        return { changes: 0 }
      },
    } as DbLayerConnection & { exec: (sql: string) => { changes: number } }
    const store = createDbLayerCheckpointStore(conn, 'cp_dblayer')
    await store.save('n', 9)
    expect(await store.load('n')).toBe(9)
    await store.save('n', 'x1')
    expect(await store.load('n')).toBe('x1')
    expect(await store.load('missing')).toBeUndefined()
  })

  it('sqlite store 与 memory store 对同一数值游标 load 结果一致', async () => {
    const sqlite = createSqliteCheckpointStore(adaptNativeDatabase(raw))
    const memory = createMemoryCheckpointStore()
    await sqlite.save('k', 123)
    await memory.save('k', 123)
    expect(await sqlite.load('k')).toBe(await memory.load('k'))
    expect(await sqlite.load('k')).toBe(123)
  })
})

// ================================================================
// source maxCursor / 读取边界
// ================================================================

describe('T652 / source', () => {
  beforeEach(() => {
    raw.exec(
      "INSERT INTO dest (id, name, created_at) VALUES (1,'a',100),(2,'b',200),(3,'c',300),(4,'d',null)"
    )
  })

  it('maxCursor 返回最大游标；带 since 只看之后', async () => {
    const source = createSqliteSource(adaptNativeDatabase(raw))
    const config = baseConfig({ cursorColumn: 'created_at' })
    expect(await source.maxCursor(config)).toBe(300)
    expect(await source.maxCursor(config, 250)).toBe(300)
    expect(await source.maxCursor(config, 300)).toBeUndefined()
  })

  it('maxCursor 无游标列返回 undefined；源表非空也如此', async () => {
    const source = createSqliteSource(adaptNativeDatabase(raw))
    expect(await source.maxCursor(baseConfig({ cursorColumn: undefined as never }))).toBeUndefined()
  })

  it('read 带 since 排除游标不大于 since 的行', async () => {
    const source = createSqliteSource(adaptNativeDatabase(raw))
    const rows = await source.read(baseConfig({ cursorColumn: 'created_at', batchSize: 100 }), 150)
    expect(rows.map((r) => r.id)).toEqual([2, 3])
  })
})
