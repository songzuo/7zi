/**
 * T700-data-pipeline-coverage — 管道阶段编排/转换/错误处理/重试恢复/状态
 *
 * 全部真实实现（better-sqlite3 内存库），仅连接层用真实 better-sqlite3，
 * 不 mock 被测逻辑。覆盖既有 T652/T677/主测试未触达的分支：
 *  - createDataPipeline 工厂端到端（断点续跑、dryRun 不推进）
 *  - 写批失败逐行恢复的 skip/quarantine 计数与隔离落表
 *  - 负数 maxErrors 回退默认、字符串游标续跑、null 游标行
 *  - sink 的 DO NOTHING / replace 清列 / mode 未定义回退 insert
 *  - source 乱序插入按游标排序、since=null 语义
 *  - checkpoint 数值还原（含前导零）、空 list 建表
 *  - mapAndTransform 映射冲突覆盖序、transform 缺列补默认
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import {
  adaptNativeDatabase,
  createDataPipeline,
  createDbLayerCheckpointStore,
  createMemoryCheckpointStore,
  createSqliteCheckpointStore,
  createSqliteSink,
  createSqliteSource,
  hasPrimaryKey,
  listColumns,
  mapAndTransform,
  runPipeline,
  validatePipelineConfig,
  DEFAULT_QUARANTINE_TABLE,
  PipelineValidationError,
  type PipelineConfig,
} from '../index'

let raw: Database.Database

beforeEach(() => {
  raw = new Database(':memory:')
  raw.exec(`
    CREATE TABLE src (id INTEGER PRIMARY KEY, name TEXT, seq INTEGER, ts TEXT);
    CREATE TABLE dest (id INTEGER PRIMARY KEY, name TEXT UNIQUE, seq INTEGER, ts TEXT);
    CREATE TABLE comp (a INTEGER, b INTEGER, v TEXT, PRIMARY KEY (a, b));
  `)
})
afterEach(() => {
  try { raw.close() } catch { /* ignore */ }
  vi.useRealTimers()
})

const conn = () => adaptNativeDatabase(raw)
function srcRows(rows: Array<Record<string, unknown>>) {
  const st = raw.prepare('INSERT INTO src (id,name,seq,ts) VALUES (?,?,?,?)')
  for (const r of rows) st.run(r.id ?? null, r.name ?? null, r.seq ?? null, r.ts ?? null)
}
function destRows(): Array<Record<string, unknown>> {
  return raw.prepare('SELECT * FROM dest ORDER BY id').all() as Array<Record<string, unknown>>
}
function base(overrides: Partial<PipelineConfig> = {}): PipelineConfig {
  return {
    name: 't700-pipe', source: 's', destination: 'd',
    sourceTable: 'src', destinationTable: 'dest',
    primaryKey: 'id', mode: 'upsert', ...overrides,
  }
}
function deps(extra: object = {}) {
  return { source: createSqliteSource(conn()), sink: createSqliteSink(conn()), ...extra }
}

// ---------- 工厂端到端 ----------
describe('T700 / createDataPipeline 工厂', () => {
  it('工厂 run 写入后 checkpoint 落在同库，第二轮只读增量', async () => {
    srcRows([{ id: 1, name: 'a', seq: 10 }, { id: 2, name: 'b', seq: 20 }])
    const pipe = createDataPipeline(conn())
    const cfg = base({ cursorColumn: 'seq' })
    const r1 = await pipe.run(cfg)
    expect(r1.stats.written).toBe(2)
    expect(await pipe.checkpoint.load('t700-pipe')).toBe(20)
    srcRows([{ id: 3, name: 'c', seq: 30 }])
    const r2 = await pipe.run(cfg)
    expect(r2.stats.read).toBe(1)
    expect(destRows().map((r) => r.id)).toEqual([1, 2, 3])
  })

  it('工厂 dryRun 不落库不推进水位，紧接着真跑读到同一批', async () => {
    srcRows([{ id: 1, name: 'a', seq: 5 }])
    const pipe = createDataPipeline(conn())
    const cfg = base({ cursorColumn: 'seq' })
    await pipe.run({ ...cfg, dryRun: true })
    expect(destRows()).toHaveLength(0)
    expect(await pipe.checkpoint.load('t700-pipe')).toBeUndefined()
    const real = await pipe.run(cfg)
    expect(real.stats.read).toBe(1)
    expect(destRows()).toHaveLength(1)
  })

  it('工厂暴露的 source/sink 与 run 共用同一连接', async () => {
    srcRows([{ id: 1, name: 'a' }])
    const pipe = createDataPipeline(conn())
    const read = await pipe.source.read(base())
    expect(read).toHaveLength(1)
    await pipe.sink.write([{ id: 9, name: 'z' }], base({ mode: 'insert' }))
    expect(raw.prepare('SELECT name FROM dest WHERE id=9').get()).toEqual({ name: 'z' })
  })
})

// ---------- 错误处理：写批失败逐行恢复 ----------
describe('T700 / 写失败逐行恢复', () => {
  it('skip 策略：批写唯一冲突失败后逐行恢复，好行落库坏行计数', async () => {
    srcRows([{ id: 1, name: 'dup' }, { id: 2, name: 'dup' }, { id: 3, name: 'ok' }])
    const res = await runPipeline(base({ mode: 'insert', onError: 'skip' }), deps())
    expect(res.stats.written).toBe(2)
    expect(res.stats.skipped).toBeGreaterThanOrEqual(1)
    expect(res.stats.errors).toBe(1)
    expect(destRows().map((r) => r.name).sort()).toEqual(['dup', 'ok'])
  })

  it('quarantine 策略：写失败行进隔离表且 payload 是已映射记录', async () => {
    srcRows([{ id: 1, name: 'dup' }, { id: 2, name: 'dup' }])
    const res = await runPipeline(
      base({ mode: 'insert', onError: 'quarantine', fieldMapping: { name: 'name' } }),
      deps(),
    )
    expect(res.stats.written).toBe(1)
    expect(res.stats.errors).toBe(1)
    const q = raw.prepare(`SELECT * FROM ${DEFAULT_QUARANTINE_TABLE}`).all() as Array<Record<string, unknown>>
    expect(q).toHaveLength(1)
    expect(JSON.parse(String(q[0].payload))).toMatchObject({ id: 2, name: 'dup' })
    expect(q[0].pipeline).toBe('t700-pipe')
    expect(String(q[0].error_message)).toContain('UNIQUE')
  })

  it('skip 转换错误记录含原始行与下标，transformed 只数成功行', async () => {
    srcRows([{ id: 1, name: 'good' }, { id: 2, name: 'bad' }, { id: 3, name: 'good2' }])
    const res = await runPipeline(
      base({ mode: 'insert', onError: 'skip', transforms: { name: (v) => { if (v === 'bad') throw new Error('nope'); return v } } }),
      deps(),
    )
    expect(res.stats.transformed).toBe(2)
    expect(res.errors).toHaveLength(1)
    expect(res.errors[0].index).toBe(1)
    expect(res.errors[0].record).toMatchObject({ id: 2, name: 'bad' })
  })

  it('quarantine 转换抛字符串时 message 被 String 化并落隔离表', async () => {
    srcRows([{ id: 1, name: 'x' }])
    const res = await runPipeline(
      base({ mode: 'insert', onError: 'quarantine', transforms: { name: () => { throw 'str-err' } } }),
      deps(),
    )
    expect(res.errors[0].message).toBe('str-err')
    const q = raw.prepare(`SELECT error_message FROM ${DEFAULT_QUARANTINE_TABLE}`).all() as Array<Record<string, unknown>>
    expect(q[0].error_message).toBe('str-err')
  })

  it('负数 maxErrors 回退默认上限：少量错误不整轮失败', async () => {
    srcRows([{ id: 1, name: 'bad' }, { id: 2, name: 'ok' }])
    const res = await runPipeline(
      base({ mode: 'insert', onError: 'skip', maxErrors: -5, transforms: { name: (v) => { if (v === 'bad') throw new Error('x'); return v } } }),
      deps(),
    )
    expect(res.success).toBe(true)
    expect(res.stats.errors).toBe(1)
    expect(destRows()).toHaveLength(1)
  })

  it('源表不存在时 runPipeline 原样上抛校验错误（不吞）', async () => {
    await expect(runPipeline(base({ sourceTable: 'no_such' }), deps()))
      .rejects.toThrow(PipelineValidationError)
  })
})

// ---------- 游标与 checkpoint 状态 ----------
describe('T700 / 游标状态', () => {
  it('字符串游标续跑：只读 ts 大于水位的行', async () => {
    srcRows([
      { id: 1, name: 'a', ts: '2026-01-01' },
      { id: 2, name: 'b', ts: '2026-01-02' },
      { id: 3, name: 'c', ts: '2026-01-03' },
    ])
    const ck = createMemoryCheckpointStore()
    await ck.save('t700-pipe', '2026-01-01')
    const res = await runPipeline(base({ cursorColumn: 'ts' }), deps({ checkpoint: ck }))
    expect(res.stats.read).toBe(2)
    expect(res.cursor).toBe('2026-01-03')
    expect(await ck.load('t700-pipe')).toBe('2026-01-03')
  })

  it('null 游标行被写入但不参与水位计算', async () => {
    srcRows([{ id: 1, name: 'a', seq: null }, { id: 2, name: 'b', seq: 7 }, { id: 3, name: 'c', seq: null }])
    const ck = createMemoryCheckpointStore()
    const res = await runPipeline(base({ cursorColumn: 'seq' }), deps({ checkpoint: ck }))
    expect(res.stats.written).toBe(3)
    expect(res.cursor).toBe(7)
    expect(await ck.load('t700-pipe')).toBe(7)
  })

  it('无 checkpoint 依赖时结果仍带 cursor 且不报错', async () => {
    srcRows([{ id: 1, name: 'a', seq: 42 }])
    const res = await runPipeline(base({ cursorColumn: 'seq' }), deps())
    expect(res.cursor).toBe(42)
  })

  it('空增量时不覆盖既有水位', async () => {
    srcRows([{ id: 1, name: 'a', seq: 9 }])
    const ck = createMemoryCheckpointStore()
    await ck.save('t700-pipe', 99)
    const res = await runPipeline(base({ cursorColumn: 'seq' }), deps({ checkpoint: ck }))
    expect(res.stats.read).toBe(0)
    expect(res.cursor).toBeUndefined()
    expect(await ck.load('t700-pipe')).toBe(99)
  })

  it('注入时钟序列决定 startedAt/durationMs/finishedAt', async () => {
    srcRows([{ id: 1, name: 'a' }])
    const times = [1000, 1250]
    let i = 0
    const now = () => times[Math.min(i++, times.length - 1)]
    const res = await runPipeline(base({ mode: 'insert' }), deps({ now }))
    expect(res.startedAt).toBe(new Date(1000).toISOString())
    expect(res.stats.durationMs).toBe(250)
    expect(res.finishedAt).toBe(new Date(1250).toISOString())
  })
})

// ---------- source 排序与 since ----------
describe('T700 / source', () => {
  it('乱序插入后按 cursorColumn 升序读取', async () => {
    srcRows([{ id: 3, name: 'c', seq: 30 }, { id: 1, name: 'a', seq: 10 }, { id: 2, name: 'b', seq: 20 }])
    const rows = await createSqliteSource(conn()).read(base({ cursorColumn: 'seq' }))
    expect(rows.map((r) => r.seq)).toEqual([10, 20, 30])
  })

  it('maxCursor 传 since=null 视为不过滤', async () => {
    srcRows([{ id: 1, name: 'a', seq: 3 }, { id: 2, name: 'b', seq: 8 }])
    const src = createSqliteSource(conn())
    expect(await src.maxCursor(base({ cursorColumn: 'seq' }), null as never)).toBe(8)
  })

  it('readBatch 带 since 且 limit 小于总量只回首批', async () => {
    srcRows([{ id: 1, name: 'a', seq: 1 }, { id: 2, name: 'b', seq: 2 }, { id: 3, name: 'c', seq: 3 }])
    const rows = await createSqliteSource(conn()).readBatch(base({ cursorColumn: 'seq' }), 0, 2)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.id)).toEqual([1, 2])
  })
})

// ---------- sink 模式分支 ----------
describe('T700 / sink 分支', () => {
  it('upsert 仅主键列走 DO NOTHING：不覆盖既有行且 written=0', async () => {
    raw.prepare("INSERT INTO dest (id,name) VALUES (1,'orig')").run()
    const sink = createSqliteSink(conn())
    const out = await sink.write([{ id: 1 }], base())
    expect(out.written).toBe(0)
    expect(raw.prepare('SELECT name FROM dest WHERE id=1').get()).toEqual({ name: 'orig' })
  })

  it('replace 只写部分列时其余列被整行替换清零', async () => {
    raw.prepare("INSERT INTO dest (id,name,seq) VALUES (1,'orig',5)").run()
    const sink = createSqliteSink(conn())
    await sink.write([{ id: 1, seq: 9 }], base({ mode: 'replace' }))
    expect(raw.prepare('SELECT * FROM dest WHERE id=1').get()).toMatchObject({ id: 1, name: null, seq: 9 })
  })

  it('mode 未定义时 sink 回退 insert 语义', async () => {
    const sink = createSqliteSink(conn())
    const cfg = base({ mode: undefined as never })
    await sink.write([{ id: 1, name: 'a' }], cfg)
    expect(destRows()).toHaveLength(1)
    await expect(sink.write([{ id: 1, name: 'a' }], cfg)).rejects.toThrow()
  })

  it('write 目标表名为空在触表前抛校验', async () => {
    const sink = createSqliteSink(conn())
    await expect(sink.write([{ id: 1 }], base({ destinationTable: '' })))
      .rejects.toThrow(PipelineValidationError)
  })

  it('异构记录缺列填 null：第二行缺 name 列落库为 null', async () => {
    const sink = createSqliteSink(conn())
    await sink.write([{ id: 1, name: 'a' }, { id: 2 }], base({ mode: 'insert' }))
    expect(raw.prepare('SELECT name FROM dest WHERE id=2').get()).toEqual({ name: null })
  })

  it('quarantine 直写隔离表字段完整（source/destination/created_at）', async () => {
    const sink = createSqliteSink(conn())
    const n = await sink.quarantine([{ index: 4, record: { id: 4 }, message: 'boom' }], base())
    expect(n).toBe(1)
    const row = raw.prepare(`SELECT * FROM ${DEFAULT_QUARANTINE_TABLE}`).get() as Record<string, unknown>
    expect(row).toMatchObject({ pipeline: 't700-pipe', source: 's', destination: 'd', row_index: 4, error_message: 'boom' })
    expect(String(row.created_at)).toMatch(/^\d{4}-\d{2}-\d{2}/)
  })
})

// ---------- 转换/映射细节 ----------
describe('T700 / mapAndTransform 细节', () => {
  it('两个源列映射到同一目标列时后写覆盖先写（按记录键序）', () => {
    const out = mapAndTransform({ a: 1, b: 2 }, base({ fieldMapping: { a: 'x', b: 'x' } }))
    expect(out).toEqual({ x: 2 })
  })

  it('transform 收到缺失列的 undefined 并可补默认值', () => {
    const seen: unknown[] = []
    const out = mapAndTransform({ id: 1 }, base({
      transforms: { name: (v) => { seen.push(v); return v ?? 'default' } },
    }))
    expect(seen).toEqual([undefined])
    expect(out.name).toBe('default')
  })

  it('transform 返回 undefined 时键存在但值为 undefined', () => {
    const out = mapAndTransform({ id: 1, name: 'a' }, base({ transforms: { name: () => undefined } }))
    expect('name' in out).toBe(true)
    expect(out.name).toBeUndefined()
  })

  it('transform 新增目标表不存在的列：管道写入时被 sink 安全丢弃', async () => {
    srcRows([{ id: 1, name: 'a' }])
    const res = await runPipeline(
      base({ mode: 'insert', transforms: { ghost: () => 'boo' } }),
      deps(),
    )
    expect(res.stats.written).toBe(1)
    expect(destRows()).toHaveLength(1)
  })

  it('batchSize=1 时逐批写入三行总数正确', async () => {
    srcRows([{ id: 1, name: 'a' }, { id: 2, name: 'b' }, { id: 3, name: 'c' }])
    const res = await runPipeline(base({ mode: 'insert', batchSize: 1 }), deps())
    expect(res.stats.written).toBe(3)
    expect(destRows()).toHaveLength(3)
  })
})

// ---------- checkpoint / sqlite 细节 ----------
describe('T700 / checkpoint 与 sqlite 细节', () => {
  it('sqlite checkpoint 空库 list 返回 [] 且建表后可存取', async () => {
    const store = createSqliteCheckpointStore(conn())
    expect(await store.list()).toEqual([])
    await store.save('p', '2026-01-01')
    expect(await store.load('p')).toBe('2026-01-01')
  })

  it('db-layer checkpoint 前导零数字字符串还原为 number', async () => {
    const dbLayer = {
      prepare(sql: string) {
        const st = raw.prepare(sql)
        return {
          run: (...p: unknown[]) => { const r = st.run(...p); return { changes: r.changes } },
          get: (...p: unknown[]) => st.get(...p) ?? null,
          all: (...p: unknown[]) => st.all(...p),
        }
      },
      exec: (sql: string) => { raw.exec(sql); return { changes: 0 } },
    }
    const store = createDbLayerCheckpointStore(dbLayer as never)
    await store.save('p', '00123')
    expect(await store.load('p')).toBe(123)
  })

  it('复合主键表 hasPrimaryKey 对每个成员列返回 true', () => {
    expect(hasPrimaryKey(conn(), 'comp', 'a')).toBe(true)
    expect(hasPrimaryKey(conn(), 'comp', 'b')).toBe(true)
    expect(hasPrimaryKey(conn(), 'comp', 'v')).toBe(false)
  })

  it('listColumns 对刚建表按声明顺序返回', () => {
    expect(listColumns(conn(), 'src')).toEqual(['id', 'name', 'seq', 'ts'])
  })

  it('validate 拒绝大小写错误的 mode 与 onError', () => {
    expect(() => validatePipelineConfig(base({ mode: 'UPSERT' as never })))
      .toThrow(/unsupported pipeline mode/)
    expect(() => validatePipelineConfig(base({ onError: 'Skip' as never })))
      .toThrow(/unsupported error policy/)
  })

  it('内存 checkpoint clear 不存在的 name 不抛且 list 不受影响', async () => {
    const store = createMemoryCheckpointStore()
    await store.save('a', 1)
    await expect(store.clear('missing')).resolves.toBeUndefined()
    expect(await store.list()).toEqual([{ name: 'a', cursor: 1 }])
  })
})
