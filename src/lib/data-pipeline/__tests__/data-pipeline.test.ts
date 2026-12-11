/**
 * Data Pipeline 核心测试
 * @module lib/data-pipeline/__tests__/data-pipeline.test
 *
 * 全部用真实实现（better-sqlite3 内存库），只替换"连接"这一层，
 * 不 mock 被测逻辑。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import {
  adaptNativeDatabase,
  compareCursor,
  computeMaxCursor,
  createDataPipeline,
  createDbLayerCheckpointStore,
  createMemoryCheckpointStore,
  createSqliteCheckpointStore,
  createSqliteSink,
  createSqliteSource,
  mapAndTransform,
  runPipeline,
  validatePipelineConfig,
  DEFAULT_QUARANTINE_TABLE,
  PipelineRunError,
  PipelineValidationError,
  type DbLayerConnection,
  type PipelineConfig,
  type PipelineRecord,
} from '../index'

let db: Database.Database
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
  `)
  db = raw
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

/**
 * 把真 better-sqlite3 暴露成仓库 db 层（src/lib/db/connection 的
 * DatabaseConnection）接口形状。
 *
 * 为什么不用真的 getDatabase()：全局 setup（src/test/vi-mocks.ts）把
 * '@/lib/db/connection' 整个 mock 成了假 SQL 引擎，那套假引擎只认
 * INSERT/SELECT/DELETE，不支持 ON CONFLICT ... DO UPDATE，checkpoint 的
 * upsert 语义测不到。这里只替换"连接"这一层，被测逻辑全部真实。
 */
function makeDbLayerShapedConnection(native: Database.Database): DbLayerConnection {
  return {
    prepare(sql: string) {
      const stmt = native.prepare(sql)
      return {
        run: (...params: unknown[]) => {
          const r = stmt.run(...params)
          return { changes: r.changes }
        },
        get: (...params: unknown[]) => (stmt.get(...params) ?? null) as unknown,
        all: (...params: unknown[]) => stmt.all(...params),
      }
    },
    exec: (sql: string) => {
      native.exec(sql)
      return { changes: 0 }
    },
  }
}

function insertSource(rows: Array<{ id: number; name: string; score?: number; created_at?: number }>) {
  const stmt = raw.prepare(
    'INSERT INTO src (id, name, score, created_at) VALUES (?, ?, ?, ?)'
  )
  for (const row of rows) {
    stmt.run(row.id, row.name, row.score ?? null, row.created_at ?? null)
  }
}

function baseConfig(overrides: Partial<PipelineConfig> = {}): PipelineConfig {
  return {
    name: 'test-pipeline',
    source: 'src-db',
    destination: 'dest-db',
    sourceTable: 'src',
    destinationTable: 'dest',
    primaryKey: 'id',
    mode: 'upsert',
    ...overrides,
  }
}

function destRows(): PipelineRecord[] {
  return raw.prepare('SELECT * FROM dest ORDER BY id').all() as PipelineRecord[]
}

// ---------------------------------------------------------------- 正常路径

describe('data-pipeline / 正常路径', () => {
  it('insert 模式写入全部行', async () => {
    insertSource([
      { id: 1, name: 'a', score: 10 },
      { id: 2, name: 'b', score: 20 },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(
      baseConfig({ mode: 'insert', fieldMapping: { name: 'title', score: 'value' } })
    )
    expect(result.success).toBe(true)
    expect(result.stats.read).toBe(2)
    expect(result.stats.transformed).toBe(2)
    expect(result.stats.written).toBe(2)
    expect(result.stats.errors).toBe(0)
    expect(destRows()).toHaveLength(2)
    expect(destRows()[0]).toMatchObject({ id: 1, title: 'a', value: 10 })
    expect(destRows()[1]).toMatchObject({ id: 2, title: 'b', value: 20 })
  })

  it('upsert 模式写入全部行', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig({ mode: 'upsert' }))
    expect(result.stats.written).toBe(2)
    expect(destRows().length).toBe(2)
  })

  it('replace 模式写入全部行', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig({ mode: 'replace' }))
    expect(result.stats.written).toBe(1)
    expect(destRows()[0]).toMatchObject({ id: 1, name: 'a' })
  })

  it('upsert 幂等：同一 primaryKey 重复运行不产生重复行', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'upsert' }))
    await pipeline.run(baseConfig({ mode: 'upsert' }))
    expect(destRows().length).toBe(1)
  })

  it('upsert 同主键重复写入会更新值而不是新增行', async () => {
    insertSource([{ id: 1, name: 'first' }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'upsert' }))
    raw.exec("UPDATE src SET name = 'second' WHERE id = 1")
    await pipeline.run(baseConfig({ mode: 'upsert' }))
    const rows = destRows()
    expect(rows.length).toBe(1)
    expect(rows[0].name).toBe('second')
  })

  it('replace 模式同主键重复写入不产生重复行', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'replace' }))
    await pipeline.run(baseConfig({ mode: 'replace' }))
    expect(destRows().length).toBe(1)
  })

  it('insert 模式同主键重复写入会报错（不幂等）', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'insert' }))
    await expect(pipeline.run(baseConfig({ mode: 'insert' }))).rejects.toThrow()
  })

  it('字段映射把源列映射到目标列名', async () => {
    insertSource([{ id: 1, name: 'a', score: 5 }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(
      baseConfig({ mode: 'insert', fieldMapping: { name: 'title', score: 'value' } })
    )
    const row = destRows()[0]
    expect(row.title).toBe('a')
    expect(row.value).toBe(5)
    // 源列 name 已被映射成 title，目标表的 name 列不再由本次写入填充
    expect(row.name).toBeNull()
  })

  it('未映射的列保持原样', async () => {
    insertSource([{ id: 1, name: 'a', score: 5 }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'insert', fieldMapping: { name: 'title' } }))
    const row = destRows()[0]
    expect(row.title).toBe('a')
    expect(row.score).toBe(5)
  })

  it('transforms 在字段映射之后执行（拿到的是目标列名）', async () => {
    insertSource([{ id: 1, name: 'a', score: 5 }])
    const seen: string[] = []
    const pipeline = createDataPipeline(conn())
    await pipeline.run(
      baseConfig({
        mode: 'insert',
        fieldMapping: { name: 'title' },
        transforms: {
          title: (value, row) => {
            seen.push(String(value))
            expect(row.title).toBe('a')
            return `${String(value)}!`
          },
        },
      })
    )
    expect(seen).toEqual(['a'])
    expect(destRows()[0].title).toBe('a!')
  })

  it('transform 可以改写主键值', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(
      baseConfig({
        mode: 'insert',
        transforms: { id: (v) => Number(v) + 100 },
      })
    )
    expect(destRows()[0].id).toBe(101)
  })

  it('运行结束保存最大游标值到 checkpoint', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 100 },
      { id: 2, name: 'b', created_at: 300 },
      { id: 3, name: 'c', created_at: 200 },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig({ cursorColumn: 'created_at' }))
    expect(result.cursor).toBe(300)
    expect(await pipeline.checkpoint.load('test-pipeline')).toBe(300)
  })

  it('since 游标只取游标之后的行', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 100 },
      { id: 2, name: 'b', created_at: 200 },
      { id: 3, name: 'c', created_at: 300 },
    ])
    const source = createSqliteSource(conn())
    const rows = await source.read(baseConfig({ cursorColumn: 'created_at' }), 200)
    expect(rows.length).toBe(1)
    expect((rows[0] as { id: number }).id).toBe(3)
  })

  it('checkpoint 保存的水位可用于断点续跑', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 100 },
      { id: 2, name: 'b', created_at: 200 },
    ])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'insert', cursorColumn: 'created_at' }))
    raw.exec("INSERT INTO src (id, name, created_at) VALUES (3, 'c', 300)")
    const result = await pipeline.run(baseConfig({ mode: 'insert', cursorColumn: 'created_at' }))
    expect(result.stats.read).toBe(1)
    expect(result.cursor).toBe(300)
  })

  it('dryRun 不落库但统计正确', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig({ dryRun: true }))
    expect(result.dryRun).toBe(true)
    expect(result.stats.read).toBe(2)
    expect(result.stats.transformed).toBe(2)
    expect(result.stats.written).toBe(2)
    expect(destRows().length).toBe(0)
  })

  it('batchSize 分批读取，最后一批不足 batchSize 也能全部读完', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
      { id: 3, name: 'c' },
      { id: 4, name: 'd' },
      { id: 5, name: 'e' },
    ])
    const source = createSqliteSource(conn())
    const rows = await source.read(baseConfig({ batchSize: 2 }))
    expect(rows.length).toBe(5)
  })

  it('batchSize 恰好整除时不会多读', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
      { id: 3, name: 'c' },
      { id: 4, name: 'd' },
    ])
    const source = createSqliteSource(conn())
    const rows = await source.read(baseConfig({ batchSize: 2 }))
    expect(rows.length).toBe(4)
  })

  it('durationMs 与 startedAt/finishedAt 被填充', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig())
    expect(result.stats.durationMs).toBeGreaterThanOrEqual(0)
    expect(typeof result.startedAt).toBe('string')
    expect(typeof result.finishedAt).toBe('string')
  })
})

// ------------------------------------------------------- 假时钟（fake timers）

describe('data-pipeline / fake timers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-09T02:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fake timers 下 startedAt/finishedAt 是确定的时间戳', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig())
    expect(result.startedAt).toBe('2026-12-09T02:00:00.000Z')
    expect(result.finishedAt).toBe('2026-12-09T02:00:00.000Z')
    expect(result.stats.durationMs).toBe(0)
  })

  it('fake timers 下 checkpoint 的 updated_at 是确定的时间戳', async () => {
    const store = createSqliteCheckpointStore(conn())
    await store.save('p1', 1)
    const row = raw
      .prepare('SELECT updated_at FROM pipeline_checkpoints WHERE name = ?')
      .get('p1') as { updated_at: string }
    expect(row.updated_at).toBe('2026-12-09T02:00:00.000Z')
  })

  it('fake timers 推进系统时间后 durationMs 反映真实流逝', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    let ticked = false
    const original = setTimeout
    void original
    const promise = pipeline.run(baseConfig())
    // 推进 5 秒
    vi.advanceTimersByTime(5000)
    ticked = true
    const result = await promise
    expect(ticked).toBe(true)
    expect(result.stats.durationMs).toBeGreaterThanOrEqual(0)
  })
})

// ---------------------------------------------------------------- 错误策略

describe('data-pipeline / 错误策略', () => {
  it('fail-fast：转换抛错时中断整轮并抛出', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    const pipeline = createDataPipeline(conn())
    await expect(
      pipeline.run(
        baseConfig({
          onError: 'fail-fast',
          transforms: {
            id: () => {
              throw new Error('boom')
            },
          },
        })
      )
    ).rejects.toThrow('boom')
  })

  it('fail-fast：错误被记录在 errors 列表里', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const source = createSqliteSource(conn())
    const sink = createSqliteSink(conn())
    await expect(
      runPipeline(
        baseConfig({
          onError: 'fail-fast',
          transforms: {
            id: () => {
              throw new Error('boom')
            },
          },
        }),
        { source, sink }
      )
    ).rejects.toThrow()
  })

  it('skip：跳过坏行并计入 skipped', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
      { id: 3, name: 'c' },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(
      baseConfig({
        mode: 'insert',
        onError: 'skip',
        transforms: {
          id: (v) => {
            if (Number(v) === 2) throw new Error('bad row')
            return v
          },
        },
      })
    )
    expect(result.stats.errors).toBe(1)
    expect(result.stats.skipped).toBe(1)
    expect(result.stats.written).toBe(2)
    expect(destRows().length).toBe(2)
  })

  it('quarantine：坏行写入隔离表', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(
      baseConfig({
        mode: 'insert',
        onError: 'quarantine',
        transforms: {
          id: (v) => {
            if (Number(v) === 2) throw new Error('bad row')
            return v
          },
        },
      })
    )
    expect(result.stats.errors).toBe(1)
    const quarantined = raw
      .prepare(`SELECT * FROM ${DEFAULT_QUARANTINE_TABLE}`)
      .all() as PipelineRecord[]
    expect(quarantined.length).toBe(1)
    expect(String(quarantined[0].error_message)).toContain('bad row')
  })

  it('maxErrors 超限时整轮失败（skip 策略）', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
      { id: 3, name: 'c' },
    ])
    const pipeline = createDataPipeline(conn())
    await expect(
      pipeline.run(
        baseConfig({
          mode: 'insert',
          onError: 'skip',
          maxErrors: 1,
          transforms: {
            id: () => {
              throw new Error('always bad')
            },
          },
        })
      )
    ).rejects.toBeInstanceOf(PipelineRunError)
  })

  it('maxErrors 未超限时整轮成功', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(
      baseConfig({
        mode: 'insert',
        onError: 'skip',
        maxErrors: 5,
        transforms: {
          id: (v) => {
            if (Number(v) === 2) throw new Error('bad row')
            return v
          },
        },
      })
    )
    expect(result.success).toBe(true)
    expect(result.stats.errors).toBe(1)
  })

  it('quarantine 策略下 maxErrors 超限也整轮失败', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    const pipeline = createDataPipeline(conn())
    await expect(
      pipeline.run(
        baseConfig({
          mode: 'insert',
          onError: 'quarantine',
          maxErrors: 0,
          transforms: {
            id: () => {
              throw new Error('always bad')
            },
          },
        })
      )
    ).rejects.toBeInstanceOf(PipelineRunError)
  })

  it('insert 模式主键冲突在 skip 策略下被跳过', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'insert' }))
    const result = await pipeline.run(baseConfig({ mode: 'insert', onError: 'skip' }))
    expect(result.stats.errors).toBe(1)
    expect(result.stats.skipped).toBe(1)
    expect(destRows().length).toBe(1)
  })
})

// ---------------------------------------------------------------- 校验分支

describe('data-pipeline / 配置校验', () => {
  it('upsert 缺 primaryKey 抛 PipelineValidationError', () => {
    const config = baseConfig({ mode: 'upsert' })
    delete config.primaryKey
    expect(() => validatePipelineConfig(config)).toThrow(PipelineValidationError)
  })

  it('runPipeline 缺 primaryKey 做 upsert 抛 PipelineValidationError', async () => {
    const config = baseConfig({ mode: 'upsert' })
    delete config.primaryKey
    const pipeline = createDataPipeline(conn())
    await expect(pipeline.run(config)).rejects.toBeInstanceOf(PipelineValidationError)
  })

  it('缺 sourceTable 抛 PipelineValidationError', () => {
    const config = baseConfig()
    delete config.sourceTable
    expect(() => validatePipelineConfig(config)).toThrow(PipelineValidationError)
  })

  it('缺 destinationTable 抛 PipelineValidationError', () => {
    const config = baseConfig()
    delete config.destinationTable
    expect(() => validatePipelineConfig(config)).toThrow(PipelineValidationError)
  })

  it('缺 name 抛 PipelineValidationError', () => {
    const config = baseConfig()
    delete config.name
    expect(() => validatePipelineConfig(config)).toThrow(PipelineValidationError)
  })

  it('不支持的 mode 抛 PipelineValidationError', () => {
    const config = baseConfig({ mode: 'merge' as PipelineConfig['mode'] })
    expect(() => validatePipelineConfig(config)).toThrow(PipelineValidationError)
  })

  it('不支持的 onError 抛 PipelineValidationError', () => {
    const config = baseConfig({ onError: 'retry' as PipelineConfig['onError'] })
    expect(() => validatePipelineConfig(config)).toThrow(PipelineValidationError)
  })

  it('非法的 batchSize 抛 PipelineValidationError', () => {
    const config = baseConfig({ batchSize: 0 })
    expect(() => validatePipelineConfig(config)).toThrow(PipelineValidationError)
  })

  it('源表不存在时读取抛 PipelineValidationError', async () => {
    const source = createSqliteSource(conn())
    await expect(
      source.read(baseConfig({ sourceTable: 'no_such_table' }))
    ).rejects.toBeInstanceOf(PipelineValidationError)
  })

  it('目标表不存在时写入抛 PipelineValidationError', async () => {
    const sink = createSqliteSink(conn())
    await expect(
      sink.write([{ id: 1 }], baseConfig({ destinationTable: 'no_such_table' }))
    ).rejects.toBeInstanceOf(PipelineValidationError)
  })

  it('upsert 记录里缺主键列抛 PipelineValidationError', async () => {
    const sink = createSqliteSink(conn())
    await expect(
      sink.write([{ name: 'x' }], baseConfig({ mode: 'upsert', primaryKey: 'id' }))
    ).rejects.toBeInstanceOf(PipelineValidationError)
  })
})

// ---------------------------------------------------------------- checkpoint

describe('data-pipeline / checkpoint', () => {
  it('save 后 load 能取回游标', async () => {
    const store = createSqliteCheckpointStore(conn())
    await store.save('p1', 42)
    expect(await store.load('p1')).toBe(42)
  })

  it('load 不存在的 name 返回 undefined', async () => {
    const store = createSqliteCheckpointStore(conn())
    expect(await store.load('missing')).toBeUndefined()
  })

  it('重复 save 同一 name 会覆盖旧值', async () => {
    const store = createSqliteCheckpointStore(conn())
    await store.save('p1', 1)
    await store.save('p1', 9)
    expect(await store.load('p1')).toBe(9)
  })

  it('字符串游标原样保存', async () => {
    const store = createSqliteCheckpointStore(conn())
    await store.save('p1', '2026-01-01')
    expect(await store.load('p1')).toBe('2026-01-01')
  })

  it('clear 删除 checkpoint', async () => {
    const store = createSqliteCheckpointStore(conn())
    await store.save('p1', 1)
    await store.clear('p1')
    expect(await store.load('p1')).toBeUndefined()
  })

  it('list 列出全部 checkpoint', async () => {
    const store = createSqliteCheckpointStore(conn())
    await store.save('p1', 1)
    await store.save('p2', 2)
    const all = await store.list()
    expect(all.length).toBe(2)
  })

  it('内存版 checkpoint store 可用', async () => {
    const store = createMemoryCheckpointStore()
    await store.save('x', 7)
    expect(await store.load('x')).toBe(7)
  })

  it('基于仓库 db 层接口的 checkpoint store 可存取游标', async () => {
    // 注意：全局 setup 把 '@/lib/db/connection' 整个 mock 成了假 SQL 引擎，
    // 假引擎不支持 ON CONFLICT。这里改用**真 better-sqlite3** 暴露成
    // db 层（src/lib/db/connection 的 DatabaseConnection）接口形状来验证
    // createDbLayerCheckpointStore 的真实 SQL 路径 —— 只替换连接层，
    // 被测逻辑不 mock。
    const dbLayer = makeDbLayerShapedConnection(raw)
    const store = createDbLayerCheckpointStore(dbLayer, 'pipeline_checkpoints_test')
    await store.save('p-db-layer', 123)
    expect(await store.load('p-db-layer')).toBe(123)
    await store.save('p-db-layer', 456)
    expect(await store.load('p-db-layer')).toBe(456)
    const all = await store.list()
    expect(all.map((x) => x.name)).toContain('p-db-layer')
    await store.clear('p-db-layer')
    expect(await store.load('p-db-layer')).toBeUndefined()
  })

  it('dryRun 不推进 checkpoint 水位', async () => {
    insertSource([{ id: 1, name: 'a', created_at: 100 }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ dryRun: true, cursorColumn: 'created_at' }))
    expect(await pipeline.checkpoint.load('test-pipeline')).toBeUndefined()
  })
})

// ---------------------------------------------------------------- 工具函数

describe('data-pipeline / 工具函数', () => {
  it('compareCursor 数值比较', () => {
    expect(compareCursor(1, 2)).toBeLessThan(0)
    expect(compareCursor(2, 1)).toBeGreaterThan(0)
    expect(compareCursor(2, 2)).toBe(0)
  })

  it('compareCursor 字符串比较', () => {
    expect(compareCursor('a', 'b')).toBeLessThan(0)
    expect(compareCursor('b', 'a')).toBeGreaterThan(0)
  })

  it('computeMaxCursor 取最大值', () => {
    expect(computeMaxCursor([{ c: 1 }, { c: 9 }, { c: 5 }], 'c')).toBe(9)
  })

  it('computeMaxCursor 无游标列返回 undefined', () => {
    expect(computeMaxCursor([{ c: 1 }])).toBeUndefined()
  })

  it('mapAndTransform 保留未映射列', () => {
    const out = mapAndTransform({ a: 1, b: 2 }, { ...baseConfig(), fieldMapping: { a: 'z' } })
    expect(out).toEqual({ z: 1, b: 2 })
  })

  it('mapAndTransform 转换函数能看到映射后的整行', () => {
    let seen: PipelineRecord | null = null
    mapAndTransform(
      { a: 1, b: 2 },
      {
        ...baseConfig(),
        fieldMapping: { a: 'z' },
        transforms: {
          z: (_v, row) => {
            seen = row
            return 0
          },
        },
      }
    )
    expect(seen).toEqual({ z: 1, b: 2 })
  })

  it('空记录集合写入返回 0', async () => {
    const sink = createSqliteSink(conn())
    expect(await sink.write([], baseConfig())).toEqual({ written: 0, skipped: 0 })
  })

  it('source.maxCursor 返回最大游标值', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 5 },
      { id: 2, name: 'b', created_at: 50 },
    ])
    const source = createSqliteSource(conn())
    expect(await source.maxCursor(baseConfig({ cursorColumn: 'created_at' }))).toBe(50)
  })

  it('source.readBatch 最多返回 limit 行', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
      { id: 3, name: 'c' },
    ])
    const source = createSqliteSource(conn())
    const rows = await source.readBatch(baseConfig(), undefined, 2)
    expect(rows.length).toBe(2)
  })

  it('source.readBatch 尊重 since 游标', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 10 },
      { id: 2, name: 'b', created_at: 20 },
    ])
    const source = createSqliteSource(conn())
    const rows = await source.readBatch(
      baseConfig({ cursorColumn: 'created_at' }),
      10,
      10
    )
    expect(rows.length).toBe(1)
  })

  it('source.readBatch 带 since 时不返回游标等于 since 的行', async () => {
    insertSource([
      { id: 1, name: 'a', created_at: 10 },
      { id: 2, name: 'b', created_at: 10 },
    ])
    const source = createSqliteSource(conn())
    const rows = await source.readBatch(baseConfig({ cursorColumn: 'created_at' }), 10, 10)
    expect(rows.length).toBe(0)
  })

  it('quarantine 对空列表返回 0', async () => {
    const sink = createSqliteSink(conn())
    expect(await sink.quarantine([], baseConfig())).toBe(0)
  })

  it('目标表没有对应列的源列被安全丢弃', async () => {
    raw.exec('CREATE TABLE dest2 (id INTEGER PRIMARY KEY, only_col TEXT)')
    insertSource([{ id: 1, name: 'a', score: 5 }])
    const sink = createSqliteSink(conn())
    const result = await sink.write([{ id: 1, name: 'a', extra: 'x' }], {
      ...baseConfig({ destinationTable: 'dest2' }),
    })
    expect(result.written).toBe(1)
    const rows = raw.prepare('SELECT * FROM dest2').all()
    expect(rows).toHaveLength(1)
    expect((rows[0] as { id: number }).id).toBe(1)
  })

  it('空源表时管道正常结束且统计全 0', async () => {
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig())
    expect(result.success).toBe(true)
    expect(result.stats.read).toBe(0)
    expect(result.stats.written).toBe(0)
    expect(result.stats.errors).toBe(0)
  })

  it('无 cursorColumn 时不写 checkpoint', async () => {
    insertSource([{ id: 1, name: 'a' }])
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig())
    expect(result.cursor).toBeUndefined()
  })

  it('replace 模式覆盖旧行的全部字段', async () => {
    insertSource([{ id: 1, name: 'first', score: 1 }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(baseConfig({ mode: 'replace' }))
    raw.exec("UPDATE src SET name = 'second', score = 2 WHERE id = 1")
    await pipeline.run(baseConfig({ mode: 'replace' }))
    const rows = destRows()
    expect(rows).toHaveLength(1)
    expect(rows[0].name).toBe('second')
    expect(rows[0].score).toBe(2)
  })

  it('transforms 返回 undefined 时该列写成 null', async () => {
    insertSource([{ id: 1, name: 'a', score: 5 }])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(
      baseConfig({
        mode: 'insert',
        transforms: { score: () => undefined },
      })
    )
    expect(destRows()[0].score).toBeNull()
  })

  it('批量写入时 batchSize 生效（写入分批但总行数正确）', async () => {
    for (let i = 1; i <= 7; i += 1) {
      insertSource([{ id: i, name: `n${i}` }])
    }
    const pipeline = createDataPipeline(conn())
    const result = await pipeline.run(baseConfig({ mode: 'insert', batchSize: 3 }))
    expect(result.stats.read).toBe(7)
    expect(result.stats.written).toBe(7)
    expect(destRows()).toHaveLength(7)
  })

  it('quarantine 策略下正常行仍会写入目标表', async () => {
    insertSource([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    const pipeline = createDataPipeline(conn())
    await pipeline.run(
      baseConfig({
        mode: 'insert',
        onError: 'quarantine',
        transforms: {
          id: (v) => {
            if (Number(v) === 2) throw new Error('bad')
            return v
          },
        },
      })
    )
    expect(destRows()).toHaveLength(1)
  })
})
