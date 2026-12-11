/**
 * T804 — data-pipeline/pipeline.ts 直测
 *
 * 覆盖：resolveConfig / mapAndTransform / computeMaxCursor 纯函数、
 * runPipeline（deps 全 fake：fail-fast/skip/quarantine/maxErrors/dryRun/
 * checkpoint/批写退化逐行/batchSize 分片）、validatePipelineConfig。
 * 断言以被测源码现状为准；源码缺陷只锁定行为并标注，不修源码。
 */
import { describe, it, expect, vi } from 'vitest'
import {
  PipelineRunError,
  resolveConfig,
  mapAndTransform,
  computeMaxCursor,
  runPipeline,
  validatePipelineConfig,
} from '../pipeline'
import { PipelineValidationError, type PipelineConfig, type PipelineRecord } from '../types'

function baseConfig(over: Partial<PipelineConfig> = {}): PipelineConfig {
  return {
    name: 'p1',
    source: 'src-db',
    destination: 'dst-db',
    sourceTable: 'src_t',
    destinationTable: 'dst_t',
    mode: 'insert',
    ...over,
  } as PipelineConfig
}

interface FakeOpts {
  writeImpl?: (records: PipelineRecord[]) => Promise<{ written: number; skipped: number }>
  checkpointValue?: string | number | undefined
  nowSeq?: number[]
}

function makeDeps(records: PipelineRecord[], opts: FakeOpts = {}) {
  const source = {
    read: vi.fn(async (_c: PipelineConfig, _since?: string | number) => records),
    readBatch: vi.fn(async () => records),
    maxCursor: vi.fn(async () => undefined),
  }
  const sink = {
    write: vi.fn(
      opts.writeImpl ??
        (async (recs: PipelineRecord[]) => ({ written: recs.length, skipped: 0 }))
    ),
    quarantine: vi.fn(async () => 0),
  }
  const checkpoint = {
    load: vi.fn(async (_n: string) => opts.checkpointValue),
    save: vi.fn(async (_n: string, _c: string | number) => {}),
  }
  let nowIdx = 0
  const now = opts.nowSeq
    ? () => opts.nowSeq![Math.min(nowIdx++, opts.nowSeq!.length - 1)]
    : () => 1_700_000_000_000
  return { source: source as never, sink: sink as never, checkpoint, now, _source: source, _sink: sink }
}

const badTransform = (v: unknown) => {
  if (v === 'BAD') throw new Error('bad value')
  return v
}

// ---------- resolveConfig ----------
describe('resolveConfig', () => {
  it('合并默认值（mode/batchSize/dryRun/onError/maxErrors）', () => {
    const c = resolveConfig(baseConfig())
    expect(c.mode).toBe('insert') // baseConfig 显式 insert 覆盖默认 upsert
    expect(c.batchSize).toBe(100)
    expect(c.dryRun).toBe(false)
    expect(c.onError).toBe('fail-fast')
    expect(c.maxErrors).toBe(100)
  })

  it('默认 mode 为 upsert（未给 mode 时）', () => {
    const c = resolveConfig({ name: 'p', sourceTable: 's', destinationTable: 'd' } as PipelineConfig)
    expect(c.mode).toBe('upsert')
  })

  it('显式值覆盖默认', () => {
    const c = resolveConfig(baseConfig({ mode: 'replace', batchSize: 5, dryRun: true, onError: 'skip', maxErrors: 3 }))
    expect([c.mode, c.batchSize, c.dryRun, c.onError, c.maxErrors]).toEqual(['replace', 5, true, 'skip', 3])
  })

  it('LOCKED-BUG: 显式 undefined 会覆盖默认（浅展开语义，batchSize/onError 变 undefined）', () => {
    // 源码 {...DEFAULT, ...config}：config 里键存在但值为 undefined 时覆盖默认值。
    // runPipeline 对这些字段有二次兜底（batchSize||100, onError??'fail-fast'），故影响被掩盖。
    const c = resolveConfig(baseConfig({ batchSize: undefined, onError: undefined }))
    expect(c.batchSize).toBeUndefined()
    expect(c.onError).toBeUndefined()
  })

  it('不污染 DEFAULT_PIPELINE_CONFIG（返回新对象）', () => {
    const c = resolveConfig(baseConfig({ batchSize: 7 }))
    c.batchSize = 999
    expect(resolveConfig(baseConfig()).batchSize).toBe(100)
  })
})

// ---------- mapAndTransform ----------
describe('mapAndTransform', () => {
  it('字段映射：源列名→目标列名，未映射列原样保留', () => {
    const out = mapAndTransform({ a: 1, b: 2 }, baseConfig({ fieldMapping: { a: 'A' } }))
    expect(out).toEqual({ A: 1, b: 2 })
  })

  it('映射先行：转换按目标列名执行且拿到映射后的值', () => {
    const seen: unknown[] = []
    const out = mapAndTransform(
      { old: 'x' },
      baseConfig({
        fieldMapping: { old: 'new' },
        transforms: { new: (v) => { seen.push(v); return String(v).toUpperCase() } },
      })
    )
    expect(seen).toEqual(['x'])
    expect(out).toEqual({ new: 'X' })
  })

  it('转换函数收到 snapshot 副本：后续转换不回溯改写先前捕获的 snapshot', () => {
    const snapshots: PipelineRecord[] = []
    const out = mapAndTransform(
      { a: 1, b: 2 },
      baseConfig({
        transforms: {
          a: (v, row) => { snapshots.push(row); return 100 },
          b: (v, row) => { snapshots.push(row); return 200 },
        },
      })
    )
    expect(out).toEqual({ a: 100, b: 200 })
    // 第一次捕获的 snapshot 里 a 仍是 1（副本语义，不被后续写回溯）
    expect(snapshots[0]).toEqual({ a: 1, b: 2 })
    expect(snapshots[1]).toEqual({ a: 100, b: 2 })
    expect(snapshots[0]).not.toBe(out)
  })

  it('非函数 transform 被跳过', () => {
    const cfg = baseConfig({ transforms: { a: 'not-a-fn' as never } })
    expect(mapAndTransform({ a: 5 }, cfg)).toEqual({ a: 5 })
  })

  it('空记录 / null 记录返回空对象', () => {
    expect(mapAndTransform({}, baseConfig())).toEqual({})
    expect(mapAndTransform(null as never, baseConfig())).toEqual({})
  })

  it('transform 目标列不存在时以 undefined 入参调用并可新增列', () => {
    const out = mapAndTransform({ a: 1 }, baseConfig({ transforms: { z: (v) => (v === undefined ? 'created' : v) } }))
    expect(out).toEqual({ a: 1, z: 'created' })
  })

  it('无 mapping/transforms 时等价浅拷贝，源记录不被改写', () => {
    const rec = { a: 1 }
    const out = mapAndTransform(rec, baseConfig())
    expect(out).toEqual({ a: 1 })
    out.a = 9
    expect(rec.a).toBe(1)
  })
})

// ---------- computeMaxCursor ----------
describe('computeMaxCursor', () => {
  it('无 cursorColumn 返回 undefined', () => {
    expect(computeMaxCursor([{ id: 5 }])).toBeUndefined()
    expect(computeMaxCursor([{ id: 5 }], '')).toBeUndefined()
  })

  it('空批 / 全部缺列 返回 undefined', () => {
    expect(computeMaxCursor([], 'id')).toBeUndefined()
    expect(computeMaxCursor([{ x: 1 }], 'id')).toBeUndefined()
  })

  it('跳过 null/undefined 值', () => {
    expect(computeMaxCursor([{ id: null }, { id: undefined }, { id: 3 }], 'id')).toBe(3)
    expect(computeMaxCursor([{ id: null }], 'id')).toBeUndefined()
  })

  it('数值游标取数值最大', () => {
    expect(computeMaxCursor([{ id: 2 }, { id: 10 }, { id: 1 }], 'id')).toBe(10)
  })

  it('字符串游标取字典序最大', () => {
    expect(computeMaxCursor([{ ts: '2026-01-01' }, { ts: '2026-12-01' }, { ts: '2025-06-01' }], 'ts')).toBe('2026-12-01')
  })

  it('LOCKED: 混合类型降级为字符串比较（"9" > "10" 字典序）', () => {
    // compareCursor: 非双数字时 String() 比较 → '9' > '10'
    expect(computeMaxCursor([{ id: 10 }, { id: '9' }], 'id')).toBe('9')
  })
})

// ---------- validatePipelineConfig ----------
describe('validatePipelineConfig', () => {
  const cases: Array<[string, unknown, string]> = [
    ['config 为 null', null, 'pipeline config is required'],
    ['config 非对象', 'x', 'pipeline config is required'],
    ['缺 name', baseConfig({ name: '' }), 'pipeline name is required'],
    ['缺 sourceTable', baseConfig({ sourceTable: '' }), 'sourceTable is required'],
    ['缺 destinationTable', baseConfig({ destinationTable: '' }), 'destinationTable is required'],
    ['upsert 缺 primaryKey', baseConfig({ mode: 'upsert' }), 'primaryKey is required for upsert mode'],
    ['非法 mode', baseConfig({ mode: 'merge' as never }), 'unsupported pipeline mode: merge'],
    ['非法 onError', baseConfig({ onError: 'ignore' as never }), 'unsupported error policy: ignore'],
    ['batchSize=0', baseConfig({ batchSize: 0 }), 'batchSize must be a positive number'],
    ['batchSize 负数', baseConfig({ batchSize: -1 }), 'batchSize must be a positive number'],
    ['batchSize 非数字', baseConfig({ batchSize: '10' as never }), 'batchSize must be a positive number'],
    ['batchSize NaN', baseConfig({ batchSize: NaN }), 'batchSize must be a positive number'],
  ]
  for (const [label, cfg, msg] of cases) {
    it(`拒绝：${label}`, () => {
      expect(() => validatePipelineConfig(cfg as PipelineConfig)).toThrow(PipelineValidationError)
      expect(() => validatePipelineConfig(cfg as PipelineConfig)).toThrow(msg)
    })
  }

  it('合法配置（insert 无 pk / upsert 有 pk）不抛', () => {
    expect(() => validatePipelineConfig(baseConfig())).not.toThrow()
    expect(() => validatePipelineConfig(baseConfig({ mode: 'upsert', primaryKey: 'id' }))).not.toThrow()
    expect(() => validatePipelineConfig(baseConfig({ batchSize: 1 }))).not.toThrow()
  })
})

// ---------- runPipeline ----------
describe('runPipeline', () => {
  it('happy path：统计 read/transformed/written + 注入时钟耗时 + 时间戳', async () => {
    const deps = makeDeps([{ a: 1 }, { a: 2 }], { nowSeq: [1000, 1250] })
    const res = await runPipeline(baseConfig(), deps)
    expect(res.success).toBe(true)
    expect(res.pipeline).toBe('p1')
    expect(res.stats).toMatchObject({ read: 2, transformed: 2, written: 2, skipped: 0, errors: 0, durationMs: 250 })
    expect(res.startedAt).toBe(new Date(1000).toISOString())
    expect(res.finishedAt).toBe(new Date(1250).toISOString())
    expect(res.dryRun).toBe(false)
    expect(deps._sink.write).toHaveBeenCalledTimes(1)
  })

  it('字段映射端到端：sink 收到映射+转换后的记录', async () => {
    const deps = makeDeps([{ old: 'x', keep: 1 }])
    await runPipeline(
      baseConfig({ fieldMapping: { old: 'new' }, transforms: { new: (v) => String(v).toUpperCase() } }),
      deps
    )
    expect(deps._sink.write.mock.calls[0][0]).toEqual([{ new: 'X', keep: 1 }])
  })

  it('fail-fast（转换抛错）：抛原始错误实例且中断（sink 未调）', async () => {
    const boom = new Error('boom-transform')
    const deps = makeDeps([{ v: 'BAD' }, { v: 'ok' }])
    await expect(
      runPipeline(baseConfig({ transforms: { v: (v) => { if (v === 'BAD') throw boom; return v } } }), deps)
    ).rejects.toBe(boom)
    expect(deps._sink.write).not.toHaveBeenCalled()
  })

  it('fail-fast（批写抛错）：抛原始错误', async () => {
    const boom = new Error('boom-write')
    const deps = makeDeps([{ a: 1 }], { writeImpl: async () => { throw boom } })
    await expect(runPipeline(baseConfig(), deps)).rejects.toBe(boom)
  })

  it('skip：坏行跳过并计数 skipped/errors，整轮成功', async () => {
    const deps = makeDeps([{ v: 'ok' }, { v: 'BAD' }, { v: 'ok2' }])
    const res = await runPipeline(baseConfig({ onError: 'skip', transforms: { v: badTransform } }), deps)
    expect(res.success).toBe(true)
    expect(res.stats).toMatchObject({ read: 3, transformed: 2, written: 2, skipped: 1, errors: 1 })
    expect(deps._sink.write.mock.calls[0][0]).toEqual([{ v: 'ok' }, { v: 'ok2' }])
    expect(res.errors).toHaveLength(1)
    expect(res.errors[0]).toMatchObject({ index: 1, message: 'bad value' })
    expect(res.errors[0].record).toEqual({ v: 'BAD' })
    expect(deps._sink.quarantine).not.toHaveBeenCalled()
  })

  it('quarantine：坏行入隔离且 sink.quarantine 被调（skipped 不增，LOCKED）', async () => {
    const deps = makeDeps([{ v: 'BAD' }, { v: 'ok' }])
    const res = await runPipeline(baseConfig({ onError: 'quarantine', transforms: { v: badTransform } }), deps)
    expect(res.stats).toMatchObject({ errors: 1, skipped: 0, written: 1 })
    expect(deps._sink.quarantine).toHaveBeenCalledTimes(1)
    const items = deps._sink.quarantine.mock.calls[0][0]
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ index: 0, message: 'bad value' })
  })

  it('maxErrors 超限：抛 PipelineRunError 且 errors 数组完整传递', async () => {
    const deps = makeDeps([{ v: 'BAD' }, { v: 'BAD' }, { v: 'ok' }])
    let caught: unknown
    try {
      await runPipeline(baseConfig({ onError: 'skip', maxErrors: 1, transforms: { v: badTransform } }), deps)
    } catch (e) { caught = e }
    expect(caught).toBeInstanceOf(PipelineRunError)
    expect((caught as PipelineRunError).errors).toHaveLength(2)
    expect((caught as PipelineRunError).message).toContain('exceeded maxErrors (1)')
    expect(deps._sink.write).not.toHaveBeenCalled()
  })

  it('maxErrors 恰等上限不抛（errors == maxErrors 放行）', async () => {
    const deps = makeDeps([{ v: 'BAD' }, { v: 'BAD' }, { v: 'ok' }])
    const res = await runPipeline(baseConfig({ onError: 'skip', maxErrors: 2, transforms: { v: badTransform } }), deps)
    expect(res.success).toBe(true)
    expect(res.stats.errors).toBe(2)
  })

  it('批写失败退化逐行：救回可写行，坏行按 skip 计入', async () => {
    const deps = makeDeps([{ v: 1 }, { v: 2 }, { v: 3 }], {
      writeImpl: async (recs) => {
        if (recs.length > 1) throw new Error('batch failed')
        if (recs[0].v === 2) throw new Error('row2 failed')
        return { written: 1, skipped: 0 }
      },
    })
    const res = await runPipeline(baseConfig({ onError: 'skip' }), deps)
    expect(res.success).toBe(true)
    expect(res.stats).toMatchObject({ written: 2, skipped: 1, errors: 1 })
    expect(res.errors[0]).toMatchObject({ index: 1, message: 'row2 failed' })
    // write 调用：1 次批 + 3 次逐行
    expect(deps._sink.write).toHaveBeenCalledTimes(4)
  })

  it('批写逐行退化超 maxErrors：抛 PipelineRunError', async () => {
    const deps = makeDeps([{ v: 1 }, { v: 2 }], {
      writeImpl: async () => { throw new Error('always fail') },
    })
    await expect(runPipeline(baseConfig({ onError: 'quarantine', maxErrors: 1 }), deps))
      .rejects.toBeInstanceOf(PipelineRunError)
  })

  it('dryRun：不写 sink、不推进 checkpoint，written = valid 数', async () => {
    const deps = makeDeps([{ id: 1 }, { id: 2 }])
    const res = await runPipeline(baseConfig({ dryRun: true, cursorColumn: 'id' }), {
      ...deps, checkpoint: deps.checkpoint,
    })
    expect(deps._sink.write).not.toHaveBeenCalled()
    expect(deps.checkpoint.save).not.toHaveBeenCalled()
    expect(res.stats.written).toBe(2)
    expect(res.dryRun).toBe(true)
    expect(res.cursor).toBe(2)
  })

  it('dryRun 下 quarantine 仍被调用（LOCKED：隔离写入不随 dryRun 跳过）', async () => {
    const deps = makeDeps([{ v: 'BAD' }, { v: 'ok' }])
    const res = await runPipeline(
      baseConfig({ dryRun: true, onError: 'quarantine', transforms: { v: badTransform } }), deps)
    expect(deps._sink.write).not.toHaveBeenCalled()
    expect(deps._sink.quarantine).toHaveBeenCalledTimes(1)
    expect(res.stats.written).toBe(1)
  })

  it('checkpoint 续跑：load 结果作为 since 传给 source.read', async () => {
    const deps = makeDeps([{ id: 9 }], { checkpointValue: 42 })
    await runPipeline(baseConfig({ cursorColumn: 'id' }), deps)
    expect(deps.checkpoint.load).toHaveBeenCalledWith('p1')
    expect(deps._source.read.mock.calls[0][1]).toBe(42)
  })

  it('无 cursorColumn 时不读 checkpoint（since=undefined，LOCKED）', async () => {
    const deps = makeDeps([{ a: 1 }], { checkpointValue: 42 })
    await runPipeline(baseConfig(), deps)
    expect(deps.checkpoint.load).not.toHaveBeenCalled()
    expect(deps._source.read.mock.calls[0][1]).toBeUndefined()
  })

  it('checkpoint save：真跑且 cursor 存在时保存 max(cursor)；游标取自原始记录', async () => {
    const deps = makeDeps([{ id: 3 }, { id: 7 }, { id: 5 }])
    const res = await runPipeline(baseConfig({ cursorColumn: 'id' }), deps)
    expect(res.cursor).toBe(7)
    expect(deps.checkpoint.save).toHaveBeenCalledWith('p1', 7)
  })

  it('cursor 全 null/缺列时不 save（LOCKED：undefined 不推进）', async () => {
    const deps = makeDeps([{ id: null }, { x: 1 }])
    const res = await runPipeline(baseConfig({ cursorColumn: 'id' }), deps)
    expect(res.cursor).toBeUndefined()
    expect(deps.checkpoint.save).not.toHaveBeenCalled()
  })

  it('batchSize 分片：write 按批调用且批次内容正确', async () => {
    const deps = makeDeps([{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }, { n: 5 }])
    const res = await runPipeline(baseConfig({ batchSize: 2 }), deps)
    expect(deps._sink.write).toHaveBeenCalledTimes(3)
    expect(deps._sink.write.mock.calls.map((c) => (c[0] as PipelineRecord[]).length)).toEqual([2, 2, 1])
    expect(res.stats.written).toBe(5)
  })

  it('sink.write 返回的 skipped 累加进 stats', async () => {
    const deps = makeDeps([{ a: 1 }, { a: 2 }], {
      writeImpl: async (recs) => ({ written: recs.length - 1, skipped: 1 }),
    })
    const res = await runPipeline(baseConfig(), deps)
    expect(res.stats).toMatchObject({ written: 1, skipped: 1 })
  })

  it('空源：不调 write，统计全零，成功返回', async () => {
    const deps = makeDeps([])
    const res = await runPipeline(baseConfig({ cursorColumn: 'id' }), deps)
    expect(res.success).toBe(true)
    expect(res.stats).toMatchObject({ read: 0, transformed: 0, written: 0 })
    expect(deps._sink.write).not.toHaveBeenCalled()
    expect(deps.checkpoint.save).not.toHaveBeenCalled()
  })

  it('非法配置在读取前抛 PipelineValidationError（source.read 未调）', async () => {
    const deps = makeDeps([{ a: 1 }])
    await expect(runPipeline(baseConfig({ name: '' }), deps)).rejects.toBeInstanceOf(PipelineValidationError)
    expect(deps._source.read).not.toHaveBeenCalled()
  })

  it('无 checkpoint 依赖时正常运行（可选依赖）', async () => {
    const deps = makeDeps([{ a: 1 }])
    const res = await runPipeline(baseConfig({ cursorColumn: 'id' }), { source: deps.source, sink: deps.sink, now: deps.now })
    expect(res.success).toBe(true)
    expect(res.cursor).toBeUndefined() // 记录无 id 列
  })
})
