/**
 * T652 — data-pipeline 编排补充覆盖：resolveConfig / mapAndTransform /
 * computeMaxCursor / validatePipelineConfig 边界 / sink 模式矩阵 / 隔离表。
 *
 * 全部用真实 better-sqlite3 内存库，只替换「连接」这一层，不 mock 被测逻辑。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import {
  adaptNativeDatabase,
  createDataPipeline,
  createSqliteSink,
  runPipeline,
  resolveConfig,
  mapAndTransform,
  computeMaxCursor,
  validatePipelineConfig,
  DEFAULT_QUARANTINE_TABLE,
  PipelineValidationError,
  type PipelineConfig,
  type PipelineRecord,
} from '../index'
import { normalizeRecord, collectColumns } from '../sink'
import { createSqliteSource } from '../source'
import { createSqliteCheckpointStore } from '../checkpoint'

let raw: Database.Database

beforeEach(() => {
  raw = new Database(':memory:')
  raw.exec(`
    CREATE TABLE src (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      score INTEGER,
      created_at INTEGER
    );
    CREATE TABLE dest (
      id INTEGER PRIMARY KEY,
      name TEXT,
      score INTEGER,
      created_at INTEGER,
      title TEXT,
      value INTEGER
    );
    CREATE TABLE no_pk_dest (id TEXT, name TEXT);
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

const conn = () => adaptNativeDatabase(raw)

function baseConfig(overrides: Partial<PipelineConfig> = {}): PipelineConfig {
  return {
    name: 't652-pipeline',
    source: 'src-db',
    destination: 'dest-db',
    sourceTable: 'src',
    destinationTable: 'dest',
    primaryKey: 'id',
    mode: 'upsert',
    ...overrides,
  }
}

function insertSource(rows: Array<{ id: number; name: string; score?: number; created_at?: number }>) {
  const stmt = raw.prepare('INSERT INTO src (id, name, score, created_at) VALUES (?, ?, ?, ?)')
  for (const row of rows) {
    stmt.run(row.id, row.name, row.score ?? null, row.created_at ?? null)
  }
}

function destRows(): PipelineRecord[] {
  return raw.prepare('SELECT * FROM dest ORDER BY id').all() as PipelineRecord[]
}

// ================================================================
// resolveConfig / validatePipelineConfig 边界
// ================================================================

describe('T652 / 配置解析与校验', () => {
  it('resolveConfig 补默认值（mode/batchSize/onError/maxErrors/dryRun）', () => {
    const resolved = resolveConfig(baseConfig({ mode: undefined as never }))
    expect(resolved.batchSize).toBe(100)
    expect(resolved.onError).toBe('fail-fast')
    expect(resolved.maxErrors).toBe(100)
    expect(resolved.dryRun).toBe(false)
    // 显式 undefined 会覆盖默认 mode：validatePipelineConfig 不应误报，
    // 但 resolveConfig 保持 spread 语义（记录现状用例）
    expect(resolved.mode).toBeUndefined()
  })

  it('resolveConfig 不覆盖显式传入的值', () => {
    const resolved = resolveConfig(
      baseConfig({ mode: 'replace', batchSize: 7, onError: 'skip', dryRun: true })
    )
    expect(resolved.mode).toBe('replace')
    expect(resolved.batchSize).toBe(7)
    expect(resolved.onError).toBe('skip')
    expect(resolved.dryRun).toBe(true)
  })

  it('validatePipelineConfig 拒绝 null/undefined 配置', () => {
    expect(() => validatePipelineConfig(null as never)).toThrow(PipelineValidationError)
    expect(() => validatePipelineConfig(undefined as never)).toThrow(PipelineValidationError)
  })

  it('validatePipelineConfig 拒绝负数 batchSize', () => {
    expect(() => validatePipelineConfig(baseConfig({ batchSize: -5 }))).toThrow(
      PipelineValidationError
    )
  })

  it('validatePipelineConfig 允许 mode=insert 且无 primaryKey', () => {
    const config = baseConfig({ mode: 'insert' })
    delete config.primaryKey
    expect(() => validatePipelineConfig(config)).not.toThrow()
  })

  it('validatePipelineConfig 允许 mode=replace 且无 primaryKey', () => {
    const config = baseConfig({ mode: 'replace' })
    delete config.primaryKey
    expect(() => validatePipelineConfig(config)).not.toThrow()
  })
})

// ================================================================
// mapAndTransform / computeMaxCursor / normalizeRecord / collectColumns
// ================================================================

describe('T652 / 记录变换纯函数', () => {
  it('mapAndTransform 跳过非函数 transform', () => {
    const out = mapAndTransform({ a: 1 }, baseConfig({ transforms: { a: 'nope' as never } }))
    expect(out).toEqual({ a: 1 })
  })

  it('mapAndTransform 字段映射后按目标列名转换', () => {
    const out = mapAndTransform(
      { name: 'ann' },
      baseConfig({
        fieldMapping: { name: 'title' },
        transforms: { title: (v) => String(v).toUpperCase() },
      })
    )
    expect(out.title).toBe('ANN')
    expect(out.name).toBeUndefined()
  })

  it('mapAndTransform 对 null 记录不崩并返回空对象', () => {
    expect(mapAndTransform(null as never, baseConfig())).toEqual({})
  })

  it('computeMaxCursor 跳过 null/缺失游标值', () => {
    expect(computeMaxCursor([{ c: null }, {}, { c: 3 }, { c: 2 }], 'c')).toBe(3)
    expect(computeMaxCursor([{}, { c: null }], 'c')).toBeUndefined()
    expect(computeMaxCursor([], 'c')).toBeUndefined()
  })

  it('computeMaxCursor 字符串游标取字典序最大值', () => {
    expect(computeMaxCursor([{ c: 'b' }, { c: 'a' }, { c: 'c' }], 'c')).toBe('c')
  })

  it('normalizeRecord 去掉 undefined 保留 null', () => {
    const out = normalizeRecord({ a: 1, b: undefined, c: null })
    expect(Object.keys(out)).toEqual(['a', 'c'])
    expect(out.c).toBeNull()
  })

  it('collectColumns 按首次出现顺序合并去重', () => {
    expect(collectColumns([{ a: 1, b: 2 }, { b: 3, c: 4 }, { a: 5 }])).toEqual(['a', 'b', 'c'])
    expect(collectColumns([])).toEqual([])
  })
})

// ================================================================
// sink 模式矩阵（replace / insert / upsert 边界）
// ================================================================

describe('T652 / sink 模式', () => {
  it('replace 模式整行替换（旧列非目标列清零）', async () => {
    const sink = createSqliteSink(conn())
    await sink.write([{ id: 1, name: 'a', score: 9 }], baseConfig({ mode: 'replace' }))
    await sink.write([{ id: 1, name: 'b' }], baseConfig({ mode: 'replace' }))
    const rows = destRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('b')
    expect(rows[0].score).toBeNull()
  })

  it('write 空记录直接返回 0 不触表', async () => {
    const sink = createSqliteSink(conn())
    await expect(sink.write([], baseConfig())).resolves.toEqual({ written: 0, skipped: 0 })
  })

  it('upsert 仅主键列时走 DO NOTHING（不新增不覆盖）', async () => {
    const sink = createSqliteSink(conn())
    await sink.write([{ id: 1, name: 'first' }], baseConfig({ mode: 'upsert' }))
    const result = await sink.write([{ id: 1 }], baseConfig({ mode: 'upsert' }))
    expect(destRows()).toHaveLength(1)
    expect(destRows()[0].name).toBe('first')
    expect(result.written).toBe(0)
  })

  it('upsert 目标表无主键时 ON CONFLICT 抛错（暴露配置问题）', async () => {
    const sink = createSqliteSink(conn())
    await expect(
      sink.write(
        [{ id: 'x', name: 'n' }],
        baseConfig({ mode: 'upsert', destinationTable: 'no_pk_dest' })
      )
    ).rejects.toThrow(/ON CONFLICT|UNIQUE|conflict/i)
  })

  it('insert 模式记录无任何目标列时抛 PipelineValidationError', async () => {
    const sink = createSqliteSink(conn())
    await expect(
      sink.write([{ ghost: 1 }], baseConfig({ mode: 'insert' }))
    ).rejects.toBeInstanceOf(PipelineValidationError)
  })
})

// ================================================================
// 编排：隔离表 / 断点续跑 / 回滚后逐行恢复
// ================================================================

describe('T652 / 编排边界', () => {
  it('quarantine 策略：转换坏行进隔离表且不影响好行写入', async () => {
    insertSource([
      { id: 1, name: 'ok' },
      { id: 2, name: 'bad' },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(
      baseConfig({
        mode: 'insert',
        onError: 'quarantine',
        transforms: {
          name: (v) => {
            if (v === 'bad') throw new Error('bad name')
            return v
          },
        },
      })
    )
    expect(result.stats.errors).toBe(1)
    expect(result.stats.written).toBe(1)
    expect(destRows().map((r) => r.name)).toEqual(['ok'])
    const quarantined = raw
      .prepare(`SELECT * FROM ${DEFAULT_QUARANTINE_TABLE}`)
      .all() as PipelineRecord[]
    expect(quarantined).toHaveLength(1)
    expect(String(quarantined[0].error_message)).toContain('bad name')
    expect(String(quarantined[0].payload)).toContain('bad')
  })

  it('批写失败后逐行恢复：唯一冲突行被隔离，好行仍落库', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'a' },
      { id: 3, name: 'c' },
    ])
    raw.prepare("INSERT INTO dest (id, name) VALUES (90, 'taken')").run()
    // 目标表 name 无 UNIQUE 限制（建表未加 UNIQUE），改为用主键冲突触发批失败：
    // id=1 先写成功场景用 insert 模式 + 预置 id=2
    raw.prepare("INSERT INTO dest (id, name) VALUES (2, 'pre')").run()
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(
      baseConfig({
        mode: 'insert',
        onError: 'quarantine',
        batchSize: 10,
      })
    )
    expect(result.stats.written).toBe(2)
    expect(result.stats.errors).toBe(1)
    expect(destRows().map((r) => r.id)).toEqual(expect.arrayContaining([1, 2, 3]))
  })

  it('断点续跑：第二轮只读游标之后的行', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 100 },
      { id: 2, name: 'b', created_at: 200 },
    ])
    const pipeline = createDataPipeline(conn())
    const first = await pipeline.run(baseConfig({ mode: 'insert', cursorColumn: 'created_at' }))
    expect(first.cursor).toBe(200)
    expect(await pipeline.checkpoint.load('t652-pipeline')).toBe(200)

    insertSource([{ id: 3, name: 'c', created_at: 300 }])
    const second = await pipeline.run(baseConfig({ mode: 'insert', cursorColumn: 'created_at' }))
    expect(second.stats.read).toBe(1)
    expect(second.cursor).toBe(300)
    expect(destRows().map((r) => r.id)).toEqual([1, 2, 3])
  })

  it('checkpoint store 直写后 pipeline 以水位起读', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 100 },
      { id: 2, name: 'b', created_at: 200 },
    ])
    const pipeline = createDataPipeline(conn())
    await pipeline.checkpoint.save('t652-pipeline', 150)
    const result = await pipeline.run(baseConfig({ mode: 'insert', cursorColumn: 'created_at' }))
    expect(result.stats.read).toBe(1)
    expect(destRows().map((r) => r.id)).toEqual([2])
  })

  it('fail-fast 写批错误上抛原始错误', async () => {
    insertSource([{ id: 1, name: 'a' }])
    raw.prepare("INSERT INTO dest (id, name) VALUES (1, 'pre')").run()
    const pipeline = createDataPipeline(conn())
    await expect(
      pipeline.run(baseConfig({ mode: 'insert', onError: 'fail-fast' }))
    ).rejects.toThrow(/UNIQUE|constraint/i)
  })

  it('runPipeline 可注入假时钟使 durationMs 确定', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const source = createSqliteSource(conn())
    const sink = createSqliteSink(conn())
    const checkpoint = createSqliteCheckpointStore(conn())
    let tick = 1000
    const result = await runPipeline(baseConfig({ mode: 'insert' }), {
      source,
      sink,
      checkpoint,
      now: () => (tick += 7),
    })
    expect(result.stats.durationMs).toBe(7)
    expect(result.startedAt).toBe(new Date(1007).toISOString())
  })
})
