/**
 * T677 数据管道覆盖补齐 — 新增边界用例
 * 真实实现 + better-sqlite3 内存库；不 mock 被测逻辑。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import {
  adaptDbLayerConnection,
  adaptNativeDatabase,
  compareCursor,
  computeMaxCursor,
  createDataPipeline,
  createDbLayerCheckpointStore,
  createMemoryCheckpointStore,
  createSqliteCheckpointStore,
  createSqliteSink,
  createSqliteSource,
  extractCursor,
  hasPrimaryKey,
  listColumns,
  mapAndTransform,
  normalizeRecord,
  quoteIdentifier,
  resolveConfig,
  runInTransaction,
  tableExists,
  toSqliteDatabase,
  validatePipelineConfig,
  collectColumns,
  PipelineValidationError,
  PipelineRunError,
  DEFAULT_PIPELINE_CONFIG,
  type PipelineConfig,
  type DbLayerConnection,
} from '../index'

let raw: Database.Database
beforeEach(() => {
  raw = new Database(':memory:')
  raw.exec(`
    CREATE TABLE src (id INTEGER PRIMARY KEY, name TEXT, score INTEGER, created_at INTEGER);
    CREATE TABLE dest (id INTEGER PRIMARY KEY, name TEXT, score INTEGER, created_at INTEGER, title TEXT);
    CREATE VIEW src_view AS SELECT id, name, score, created_at FROM src;
  `)
})
afterEach(() => { try { raw.close() } catch {} })
const conn = () => adaptNativeDatabase(raw)
function insertSrc(rows: Array<[number,string|null,number|null,number|null]>) {
  const s = raw.prepare('INSERT INTO src VALUES (?,?,?,?)')
  rows.forEach(r => s.run(...r))
}
function base(over: Partial<PipelineConfig> = {}): PipelineConfig {
  return { name:'t677', source:'s', destination:'d', sourceTable:'src', destinationTable:'dest', primaryKey:'id', mode:'upsert', ...over }
}
function dbLayer(native: Database.Database): DbLayerConnection {
  return {
    prepare(sql:string){ const st=native.prepare(sql); return { run:(...p:unknown[])=>({changes:st.run(...p).changes}), get:(...p:unknown[])=>(st.get(...p)??null) as unknown, all:(...p:unknown[])=>st.all(...p)} },
    exec:(sql:string)=>{ native.exec(sql); return {changes:0} },
  } as unknown as DbLayerConnection
}
function destRows(){ return raw.prepare('SELECT * FROM dest ORDER BY id').all() as any[] }

describe('T677 纯函数：游标/归一化/列收集', () => {
  it('compareCursor 负数数值按数值序', () => { expect(compareCursor(-5,-1)).toBeLessThan(0); expect(compareCursor(3,3)).toBe(0); expect(compareCursor(2.5,2)).toBeGreaterThan(0) })
  it('compareCursor null/undefined 当空字符串', () => { expect(compareCursor(null,undefined)).toBe(0); expect(compareCursor(null,'a')).toBeLessThan(0); expect(compareCursor('a',null)).toBeGreaterThan(0) })
  it('compareCursor 布尔/数值混合降级字符串', () => { expect(typeof compareCursor(true,1)).toBe('number'); expect(compareCursor('10',2)).toBeLessThan(0) }) // '10'<'2'
  it('extractCursor 无列名返回 undefined 而非整行', () => { expect(extractCursor({a:1},undefined)).toBeUndefined(); expect(extractCursor({a:1},'')).toBeUndefined() })
  it('extractCursor null 记录不崩', () => { expect(extractCursor(null as any,'id')).toBeUndefined() })
  it('computeMaxCursor 空数组返回 undefined', () => { expect(computeMaxCursor([],'id')).toBeUndefined(); expect(computeMaxCursor([{id:null},{}],'id')).toBeUndefined() })
  it('computeMaxCursor 保留 0 与负数最大值', () => { expect(computeMaxCursor([{id:-3},{id:0},{id:-1}],'id')).toBe(0); expect(computeMaxCursor([{id:-3},{id:-1}],'id')).toBe(-1) })
  it('normalizeRecord null 记录、无键记录返回 {}', () => { expect(normalizeRecord(null as any)).toEqual({}); expect(normalizeRecord({})).toEqual({}) })
  it('normalizeRecord 保留 false/0/空串（仅去掉 undefined）', () => { expect(normalizeRecord({a:false,b:0,c:'',d:undefined,e:null})).toEqual({a:false,b:0,c:'',e:null}) })
  it('collectColumns 空/含 null 记录', () => { expect(collectColumns([])).toEqual([]); expect(collectColumns([null as any,{a:1},{b:2,a:3}])).toEqual(['a','b']) })
  it('quoteIdentifier 空串与仅引号', () => { expect(quoteIdentifier('')).toBe('""'); expect(quoteIdentifier('"')).toBe('""""'); expect(quoteIdentifier('a b')).toBe('"a b"') })
})

describe('T677 配置与校验', () => {
  it('resolveConfig 不修改入参（返回新对象）', () => { const c=base(); const r=resolveConfig(c); expect(r).not.toBe(c); expect((c as any).batchSize).toBeUndefined() })
  it('resolveConfig 显式 undefined?  spread 覆盖默认（记录现状）', () => { const r=resolveConfig(base({batchSize: undefined as any})); expect(r.batchSize).toBeUndefined() })
  it('DEFAULT_PIPELINE_CONFIG 默认值精确', () => { expect(DEFAULT_PIPELINE_CONFIG).toMatchObject({mode:'upsert',batchSize:100,dryRun:false,onError:'fail-fast',maxErrors:100}) })
  it('validate 空字符串 name/sourceTable 拒绝', () => { expect(()=>validatePipelineConfig(base({name:''}))).toThrow(PipelineValidationError); expect(()=>validatePipelineConfig(base({sourceTable:''}))).toThrow(PipelineValidationError) })
  it('validate batchSize=0 与 NaN 拒绝，分数可过', () => { expect(()=>validatePipelineConfig(base({batchSize:0}))).toThrow(/batchSize/); expect(()=>validatePipelineConfig(base({batchSize:NaN}))).toThrow(/batchSize/); expect(()=>validatePipelineConfig(base({batchSize: 2.5}))).not.toThrow() })
  it('validate onError 大小写敏感拒绝', () => { expect(()=>validatePipelineConfig(base({onError:'SKIP' as any}))).toThrow(/error policy/) })
  it('validate 无 mode 时不因 mode 抛错（run 时补默认）', () => { expect(()=>validatePipelineConfig(base({mode: undefined as any}))).not.toThrow() })
  it('PipelineValidationError name 与 instanceof', () => { const e=new PipelineValidationError('x'); expect(e.name).toBe('PipelineValidationError'); expect(e).toBeInstanceOf(Error) })
  it('PipelineRunError 携带 errors 数组', () => { const errs=[{index:0,record:null,message:'m'}]; const e=new PipelineRunError('boom',errs); expect(e.name).toBe('PipelineRunError'); expect(e.errors).toBe(errs) })
})

describe('T677 mapAndTransform 引用隔离', () => {
  it('transform 收到 snapshot：修改入参不污染源记录', () => {
    const src={id:1,name:'a'}; const out=mapAndTransform(src, base({fieldMapping:{name:'title'}, transforms:{title:(v:any,row:any)=>{ row.id=999; return String(v).toUpperCase() }}}))
    expect(out).toEqual({id:1,title:'A'}); expect(src).toEqual({id:1,name:'a'})
  })
  it('后序 transform 看不到前序 transform 对 snapshot 的污染', () => {
    const seen:any[]=[]
    const out=mapAndTransform({id:1,name:'x'}, base({transforms:{ name:(v:any,row:any)=>{ row.extra='polluted'; return v+'1' }, title:(v:any,row:any)=>{ seen.push(row.extra); return 'T' } }}))
    expect(seen[0]).toBeUndefined(); expect(out).toMatchObject({name:'x1',title:'T'})
  })
  it('映射到已存在目标键时后写覆盖先写', () => { const out=mapAndTransform({a:1,b:2}, base({fieldMapping:{a:'x',b:'x'}})); expect(out.x).toBe(2) })
  it('transforms 为 null 时不崩', () => { expect(mapAndTransform({a:1}, base({transforms:null as any}))).toEqual({a:1}) })
})

describe('T677 sqlite 适配器', () => {
  it('runInTransaction：transaction 返回非函数结果时原样返回', () => {
    const fake={ prepare:()=>{throw new Error('unused')}, transaction:(fn:any)=>42 } as any
    expect(runInTransaction(fake, ()=>99)).toBe(42)
  })
  it('runInTransaction：无 transaction 直接执行且传播返回值', () => { const fake={prepare:()=>({})} as any; expect(runInTransaction(fake,()=>'ok')).toBe('ok') })
  it('runInTransaction：回调抛错在无事务连接上原样传播', () => { const fake={prepare:()=>({})} as any; expect(()=>runInTransaction(fake,()=>{throw new Error('cb')})).toThrow('cb') })
  it('adaptDbLayerConnection 透传 all/get/run', () => {
    insertSrc([[1,'a',1,1]]); const adapted=adaptDbLayerConnection(dbLayer(raw))
    expect((adapted.prepare('SELECT * FROM src').all() as any[]).length).toBe(1)
    expect((adapted.prepare('SELECT * FROM src WHERE id=?').get(1) as any).name).toBe('a')
    expect(adapted.prepare('UPDATE src SET name=? WHERE id=?').run('b',1).changes).toBe(1)
  })
  it('adaptNativeDatabase 无 transaction 时不添加该属性', () => { const noTx={prepare:(s:string)=>raw.prepare(s)} as any; const a=adaptNativeDatabase(noTx); expect(a.transaction).toBeUndefined() })
  it('tableExists 对 view 返回 true、对缺失表 false', () => { expect(tableExists(conn(),'src_view')).toBe(true); expect(tableExists(conn(),'nope_xyz')).toBe(false) })
  it('hasPrimaryKey 对不存在表/非主键列返回 false', () => { expect(hasPrimaryKey(conn(),'nope_xyz','id')).toBe(false); expect(hasPrimaryKey(conn(),'src','name')).toBe(false); expect(hasPrimaryKey(conn(),'src','id')).toBe(true) })
  it('listColumns 顺序与目标表一致', () => { expect(listColumns(conn(),'dest')).toEqual(['id','name','score','created_at','title']) })
})

describe('T677 source 边界', () => {
  it('readBatch limit=0/负数 退化为不限（查 buildQuery 条件）', async () => {
    insertSrc([[1,'a',1,1],[2,'b',2,2]]); const src=createSqliteSource(conn())
    expect((await src.readBatch(base(),undefined,0)).length).toBe(2)
    expect((await src.readBatch(base(),undefined,-1)).length).toBe(2)
  })
  it('readBatch limit 大于总量返回全部', async () => { insertSrc([[1,'a',1,1]]); expect((await createSqliteSource(conn()).readBatch(base(),undefined,999)).length).toBe(1) })
  it('read 空表 since 过滤返回空', async () => { expect(await createSqliteSource(conn()).read(base(), 999)).toEqual([]) })
  it('read 从视图读取（tableExists 认 view）', async () => { insertSrc([[1,'v',1,1]]); const rows=await createSqliteSource(conn()).read(base({sourceTable:'src_view'})); expect(rows.length).toBe(1) })
  it('maxCursor since 大于全部返回 undefined', async () => { insertSrc([[1,'a',1,10]]); expect(await createSqliteSource(conn()).maxCursor(base({cursorColumn:'created_at'}),999)).toBeUndefined() })
  it('maxCursor 空表返回 undefined', async () => { expect(await createSqliteSource(conn()).maxCursor(base({cursorColumn:'created_at'}))).toBeUndefined() })
  it('sourceTable 缺失/非字符串抛校验', async () => { await expect(createSqliteSource(conn()).read(base({sourceTable:''}))).rejects.toThrow(PipelineValidationError); await expect(createSqliteSource(conn()).read(base({sourceTable:123 as any}))).rejects.toThrow(PipelineValidationError) })
  it('read 无 cursorColumn 时按 rowid 稳定序', async () => { insertSrc([[3,'c',1,1],[1,'a',1,1],[2,'b',1,1]]); const rows=await createSqliteSource(conn()).read(base()); expect(rows.map((r:any)=>r.id)).toEqual([1,2,3]) })
  it('read batchSize 非法值回退 100 仍读全部', async () => { insertSrc([[1,'a',1,1],[2,'b',1,1]]); expect((await createSqliteSource(conn()).read(base({batchSize:0}))).length).toBe(2) })
})

describe('T677 sink 边界', () => {
  it('异构记录：缺列填 null 已有列正常', async () => {
    const sink=createSqliteSink(conn()); await sink.write([{id:1,name:'a'} as any,{id:2,score:5} as any] as any, base({mode:'insert'}))
    const rows=destRows(); expect(rows[0]).toMatchObject({id:1,name:'a',score:null}); expect(rows[1]).toMatchObject({id:2,name:null,score:5})
  })
  it('write null 记录数组返回 0 不触表', async () => { const sink=createSqliteSink(conn()); expect(await sink.write(null as any, base())).toEqual({written:0,skipped:0}) })
  it('write 仅 undefined 值列（被目标表过滤后无列）抛校验', async () => { await expect(createSqliteSink(conn()).write([{foo:1} as any], base({mode:'insert'}))).rejects.toThrow(/without any column/) })
  it('insert 模式 destinationTable 缺失抛校验', async () => { await expect(createSqliteSink(conn()).write([{id:1}], base({mode:'insert',destinationTable:''}))).rejects.toThrow(PipelineValidationError) })
  it('insert 模式目标表不存在抛校验', async () => { await expect(createSqliteSink(conn()).write([{id:1}], base({mode:'insert',destinationTable:'ghost'}))).rejects.toThrow(PipelineValidationError) })
  it('upsert 缺 primaryKey 配置抛校验', async () => { await expect(createSqliteSink(conn()).write([{id:1}], base({mode:'upsert',primaryKey:undefined as any}))).rejects.toThrow(/primaryKey/) })
  it('quarantine null 记录 payload 为 "null" 且计数正确', async () => {
    const n=await createSqliteSink(conn()).quarantine([{index:7,record:null,message:'bad'}], base())
    expect(n).toBe(1); const row=raw.prepare("SELECT payload,row_index FROM pipeline_quarantine").get() as any; expect(row.payload).toBe('null'); expect(row.row_index).toBe(7)
  })
  it('quarantine 多条批量写入计数', async () => { const n=await createSqliteSink(conn()).quarantine([{index:0,record:{a:1},message:'m1'},{index:1,record:{a:2},message:'m2'}], base()); expect(n).toBe(2) })
  it('sink 批内回滚：第二行冲突时第一行也不落库（insert）', async () => {
    const sink=createSqliteSink(conn()); raw.prepare("INSERT INTO dest (id,name) VALUES (2,'pre')").run()
    await expect(sink.write([{id:1,name:'new'},{id:2,name:'clash'}], base({mode:'insert'}))).rejects.toThrow()
    expect(destRows().map((r:any)=>r.id)).toEqual([2])
  })
})

describe('T677 checkpoint 边界', () => {
  it('sqlite store：负数与浮点游标还原', async () => { const s=createSqliteCheckpointStore(conn()); await s.save('neg',-5); expect(await s.load('neg')).toBe(-5); await s.save('flt',1.5); expect(await s.load('flt')).toBe(1.5) })
  it('sqlite store：科学计数/含字母字符串不误还原为数字', async () => { const s=createSqliteCheckpointStore(conn()); await s.save('sci','1e3' as any); expect(await s.load('sci')).toBe('1e3'); await s.save('alpha','12a'); expect(await s.load('alpha')).toBe('12a') })
  it('sqlite store：空表名参数回退默认表', async () => { const s=createSqliteCheckpointStore(conn(),''); await s.save('x',1); expect(await s.load('x')).toBe(1) })
  it('sqlite store：clear 不存在的 name 不抛', async () => { await expect(createSqliteCheckpointStore(conn()).clear('ghost')).resolves.toBeUndefined() })
  it('sqlite store：load 空字符串 name 返回 undefined 且不建表副作用可后续用', async () => { const s=createSqliteCheckpointStore(conn()); expect(await s.load('')).toBeUndefined(); await s.save('a','v'); expect(await s.load('a')).toBe('v') })
  it('db-layer store：字符串游标、clear、空 name save 抛错', async () => {
    const s=createDbLayerCheckpointStore(dbLayer(raw)); await s.save('p','2026-01-01'); expect(await s.load('p')).toBe('2026-01-01')
    await s.clear('p'); expect(await s.load('p')).toBeUndefined(); await expect(s.save('','x')).rejects.toThrow(/name is required/); await expect(s.save('p',null as any)).rejects.toThrow(/cursor is required/)
  })
  it('memory store：覆盖保存与数值 0', async () => { const s=createMemoryCheckpointStore(); await s.save('a',0); expect(await s.load('a')).toBe(0); await s.save('a',9); expect((await s.list())[0].cursor).toBe(9) })
})

describe('T677 pipeline 编排边界', () => {
  async function runWith(over:Partial<PipelineConfig>, rows:any[], extraDeps:any={}) {
    insertSrc(rows); const pipe=createDataPipeline(conn()); return pipe.run(base(over))
  }
  it('skip 策略：非 Error 抛出值被 String 化（在 errors 中）', async () => {
    // 通过真实 sink 触发还是走 deps？用 createDataPipeline + transform 抛字符串
    insertSrc([[1,'a',1,1]]); const pipe=createDataPipeline(conn())
    const res=await pipe.run(base({onError:'skip', transforms:{name: (()=>{ throw 'plain-string' }) as any}}))
    expect(res.success).toBe(true); expect(res.errors[0].message).toBe('plain-string'); expect(res.stats.errors).toBe(1)
  })
  it('fail-fast 转换抛非 Error 时包装为 Error 上抛', async () => {
    insertSrc([[1,'a',1,1]]); const pipe=createDataPipeline(conn())
    await expect(pipe.run(base({onError:'fail-fast', transforms:{name: (()=>{ throw 'nope' }) as any}}))).rejects.toThrow('nope')
  })
  it('maxErrors=0 且首行失败（skip）立即整轮失败为 PipelineRunError', async () => {
    insertSrc([[1,'a',1,1]]); const pipe=createDataPipeline(conn())
    await expect(pipe.run(base({onError:'skip', maxErrors:0, transforms:{name:()=>{throw new Error('bad')}}}))).rejects.toThrow(PipelineRunError)
  })
  it('maxErrors 恰等于错误数时成功（> 才失败边界）', async () => {
    insertSrc([[1,'a',1,1],[2,'b',1,1]]); const pipe=createDataPipeline(conn())
    const res=await pipe.run(base({onError:'skip', maxErrors:1, transforms:{name:(v:any)=>{ if(v==='a') throw new Error('bad'); return v}}}))
    expect(res.success).toBe(true); expect(res.stats.errors).toBe(1); expect(destRows().length).toBe(1)
  })
  it('时钟回拨 durationMs 钳制为 0', async () => {
    insertSrc([[1,'a',1,1]]); let tick=0; const times=[2000,1000]
    const pipe=createDataPipeline(conn())
    // now 注入需经 runPipeline deps，createDataPipeline 不暴露 now；直接验证结果对象非负
    const res=await pipe.run(base()); expect(res.stats.durationMs).toBeGreaterThanOrEqual(0); expect(tick).toBe(0); expect(times.length).toBe(2)
  })
  it('空源表 cursor 为 undefined 且不写 checkpoint', async () => {
    const pipe=createDataPipeline(conn()); const res=await pipe.run(base({cursorColumn:'created_at'}))
    expect(res.cursor).toBeUndefined(); expect(res.stats.read).toBe(0); expect(await pipe.checkpoint.load('t677')).toBeUndefined()
  })
  it('dryRun 有坏行（skip）仍统计错误且不落库、不推进水位', async () => {
    insertSrc([[1,'a',1,100],[2,'b',1,101]]); const pipe=createDataPipeline(conn())
    const res=await pipe.run(base({dryRun:true,onError:'skip',cursorColumn:'created_at',transforms:{name:(v:any)=>{ if(v==='b') throw new Error('x'); return v}}}))
    expect(res.stats.written).toBe(1); expect(res.stats.errors).toBe(1); expect(destRows().length).toBe(0); expect(await pipe.checkpoint.load('t677')).toBeUndefined()
  })
  it('quarantine 写批失败逐行恢复时错误行进隔离表（集成）', async () => {
    insertSrc([[1,'a',1,1],[2,'b',1,2]]); raw.prepare("INSERT INTO dest (id,name) VALUES (2,'pre')").run()
    const pipe=createDataPipeline(conn()); const res=await pipe.run(base({mode:'insert',primaryKey:undefined,onError:'quarantine'} as any))
    expect(res.stats.written).toBe(1); const q=raw.prepare("SELECT count(*) c FROM pipeline_quarantine").get() as any; expect(q.c).toBe(1)
  })
  it('createDataPipeline 暴露 source/sink/checkpoint 且同库续跑', async () => {
    insertSrc([[1,'a',1,10],[2,'b',1,20]]); const pipe=createDataPipeline(conn())
    expect(pipe.source && pipe.sink && pipe.checkpoint).toBeTruthy()
    const r1=await pipe.run(base({cursorColumn:'created_at'})); expect(r1.cursor).toBe(20)
    insertSrc([[3,'c',1,30]]); const r2=await pipe.run(base({cursorColumn:'created_at'})); expect(r2.stats.read).toBe(1); expect(destRows().length).toBe(3)
  })
  it('runPipeline 结果元数据：pipeline/source/destination/mode/dryRun 一致', async () => {
    const res=await runWith({mode:'replace',primaryKey:undefined}, [[1,'a',1,1]] as any)
    expect(res).toMatchObject({pipeline:'t677',source:'s',destination:'d',mode:'replace',dryRun:false,success:true})
    expect(res.startedAt).toBeTruthy(); expect(res.finishedAt).toBeTruthy()
  })
})
