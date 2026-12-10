/**
 * T851 query-executor.ts 直测
 *
 * 分工：
 * - query-executor-cache.test.ts (T537)：execute 基础透传、缓存命中/TTL、PreparedStatementCache 基础、批量操作基础冒烟。
 * - query-analytics-cache-executor-t724.test.ts (T724)：suggestIndexes 全面、_getCacheKey、缓存计数、批量操作若干边界（36-42）。
 * - 本文件 (T851)：聚焦 executeQuery/execute 的 SQL 拼装细节（prepare 捕获 SQL 文本）、
 *   whereOptional 跳过值语义经 executeQuery 的可见效果、limit=0/offset=0 等 falsy 边界、
 *   PreparedStatementCache 复用计数（prepare 只调一次）、缓存未命中计数、stmt.all 抛错传播、
 *   三个 batch* 的参数顺序/多行失败汇总/异形行列错位/prepare 失败 errors 同一实例等未覆盖面。
 *
 * 桩点：仅桩 DB 通道 (prepare/all/run) 与 Date.now（经 vi.useFakeTimers/setSystemTime），
 * QueryBuilder.build / whereOptional / execute 拼装与缓存逻辑全部真跑。无真实 sleep。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { QueryBuilder } from '../query-builder'
import { PreparedStatementCache, getCacheStats, clearAllCaches } from '../query-cache'
import { executeQuery, batchInsert, batchUpdate, batchDelete } from '../query-executor'
import '../query-executor'
import '../query-cache'

type Row = Record<string, unknown>

function makeDb(rows: Row[] = []) {
  const all = vi.fn((..._p: unknown[]) => rows)
  const run = vi.fn(() => ({ changes: 1 }))
  const prepare = vi.fn((_sql: string) => ({ all, run }))
  return { db: { prepare }, all, run, prepare }
}
function sqlOf(prepare: ReturnType<typeof vi.fn>): string {
  return prepare.mock.calls[0][0] as string
}

beforeEach(() => { clearAllCaches() })
afterEach(() => { clearAllCaches(); vi.restoreAllMocks(); vi.useRealTimers() })

describe('T851 executeQuery — SQL 拼装（prepare 捕获）', () => {
  it('1 无 options：SELECT * FROM <table>，无参数', () => {
    const { db, all, prepare } = makeDb([{ id: 1 }])
    const rows = executeQuery(db as never, 'agents', {})
    expect(rows).toEqual([{ id: 1 }])
    expect(sqlOf(prepare)).toBe('SELECT * FROM agents')
    expect(all).toHaveBeenCalledWith()
  })

  it('2 单过滤器拼 = ? 且参数透传', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', { status: 'active' })
    expect(sqlOf(prepare)).toBe('SELECT * FROM agents WHERE status = ?')
    expect(all).toHaveBeenCalledWith('active')
  })

  it('3 多过滤器 AND 连接、参数按 Object.entries 顺序', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', { status: 'active', type: 'worker' })
    expect(sqlOf(prepare)).toContain('status = ? AND type = ?')
    expect(all).toHaveBeenCalledWith('active', 'worker')
  })

  it('4 prefix 拼到每个字段名前', () => {
    const { db, prepare } = makeDb([])
    executeQuery(db as never, 'agents', { status: 'a', type: 'w' }, { prefix: 'agents.' })
    expect(sqlOf(prepare)).toContain('agents.status = ? AND agents.type = ?')
  })

  it('5 whereOptional 跳过 null/undefined/空字符串值（仅有效条件进 SQL 与参数）', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', { a: null, b: undefined, c: '', d: 0, e: 'x' })
    // 0 不跳过（检查 !== '' 且非 null/undefined），其余跳过
    expect(sqlOf(prepare)).toBe('SELECT * FROM agents WHERE d = ? AND e = ?')
    expect(all).toHaveBeenCalledWith(0, 'x')
  })

  it('6 false 值不跳过', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', { deleted: false })
    expect(sqlOf(prepare)).toContain('deleted = ?')
    expect(all).toHaveBeenCalledWith(false)
  })

  it('7 orderBy 未给 sortOrder 默认 DESC（executeQuery 层默认值）', () => {
    const { db, prepare } = makeDb([])
    executeQuery(db as never, 'agents', {}, { orderBy: 'created_at' })
    expect(sqlOf(prepare)).toContain('ORDER BY created_at DESC')
  })

  it('8 orderBy 显式 ASC', () => {
    const { db, prepare } = makeDb([])
    executeQuery(db as never, 'agents', {}, { orderBy: 'id', sortOrder: 'ASC' })
    expect(sqlOf(prepare)).toContain('ORDER BY id ASC')
  })

  it('9 无 orderBy 时不拼 ORDER BY（sortOrder 单独给出无效）', () => {
    const { db, prepare } = makeDb([])
    executeQuery(db as never, 'agents', {}, { sortOrder: 'ASC' })
    expect(sqlOf(prepare)).not.toContain('ORDER BY')
  })

  it('10 limit+offset：LIMIT ? OFFSET ?，参数尾随', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', { status: 'a' }, { limit: 5, offset: 10 })
    expect(sqlOf(prepare)).toContain('LIMIT ? OFFSET ?')
    expect(all).toHaveBeenCalledWith('a', 5, 10)
  })

  it('11 offset=0（falsy）时不拼 OFFSET、参数不含 0 —— build() 层现状锁定', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', {}, { limit: 5, offset: 0 })
    expect(sqlOf(prepare)).toContain('LIMIT ?')
    expect(sqlOf(prepare)).not.toContain('OFFSET')
    expect(all).toHaveBeenCalledWith(5)
  })

  it('12 limit=0：executeQuery 传入 paginate，但 build() 中 !limit 不拼 LIMIT（现状锁定）', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', {}, { limit: 0 })
    expect(sqlOf(prepare)).not.toContain('LIMIT')
    expect(all).toHaveBeenCalledWith()
  })

  it('13 未给 limit 时不调用 paginate（offset 单独给出无效）', () => {
    const { db, prepare, all } = makeDb([])
    executeQuery(db as never, 'agents', {}, { offset: 10 })
    expect(sqlOf(prepare)).not.toContain('LIMIT')
    expect(all).toHaveBeenCalledWith()
  })

  it('14 select 替换 * 为列清单', () => {
    const { db, prepare } = makeDb([])
    executeQuery(db as never, 'agents', {}, { select: ['id', 'name'] })
    expect(sqlOf(prepare)).toBe('SELECT id, name FROM agents')
  })

  it('15 select 空数组：拼 SELECT （折叠空白后）—— 锁定现状', () => {
    const { db, prepare } = makeDb([])
    executeQuery(db as never, 'agents', {}, { select: [] })
    // [].join(', ') === '' → "SELECT  FROM agents" 归一化为 "SELECT FROM agents"
    expect(sqlOf(prepare)).toBe('SELECT FROM agents')
  })

  it('16 filters=null：守卫跳过 whereOptional，不抛错', () => {
    const { db, prepare } = makeDb([])
    expect(() => executeQuery(db as never, 'agents', null as never)).not.toThrow()
    expect(sqlOf(prepare)).toBe('SELECT * FROM agents')
  })

  it('17 组合全量：过滤+prefix+排序+分页+select 的完整 SQL', () => {
    const { db, all, prepare } = makeDb([])
    executeQuery(db as never, 'agents', { status: 'active' }, {
      prefix: 'agents.', orderBy: 'created_at', sortOrder: 'DESC',
      limit: 10, offset: 20, select: ['id', 'status'],
    })
    expect(sqlOf(prepare)).toBe(
      'SELECT id, status FROM agents WHERE agents.status = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
    expect(all).toHaveBeenCalledWith('active', 10, 20)
  })
})

describe('T851 execute — PreparedStatementCache 复用与错误传播', () => {
  it('18 同 SQL 第二次 execute 复用 stmt：db.prepare 只调用一次（缓存禁用时仍走语句缓存）', () => {
    const { db, all, prepare } = makeDb([{ id: 1 }])
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a')
    b.execute(db as never, false)
    b.execute(db as never, false)
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(all).toHaveBeenCalledTimes(2)
  })

  it('19 不同 SQL 各 prepare 一次', () => {
    const { db, prepare } = makeDb([])
    new QueryBuilder({ from: 'agents' }).where('status = ?', 'a').execute(db as never, false)
    new QueryBuilder({ from: 'agents' }).where('status = ?', 'b').execute(db as never, false)
    // 语句缓存键为 SQL 文本（不含参数值），两条 SQL 文本相同 → 实际只 prepare 一次
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('20 stmt.all 抛错向上传播（execute 不吞错）', () => {
    const db = { prepare: vi.fn(() => ({ all: vi.fn(() => { throw new Error('exec boom') }) })) }
    expect(() => new QueryBuilder({ from: 'agents' }).execute(db as never, false)).toThrow('exec boom')
  })

  it('21 stmt.all 抛错时不写结果缓存：同查询再次执行仍真正调用 all', () => {
    clearAllCaches()
    let calls = 0
    const db = {
      prepare: vi.fn(() => ({
        all: vi.fn(() => { calls++; if (calls === 1) throw new Error('first fails'); return [{ id: 9 }] }),
      })),
    }
    const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true })
    expect(() => b.execute(db as never)).toThrow('first fails')
    expect(b.execute(db as never)).toEqual([{ id: 9 }])
    expect(calls).toBe(2)
  })

  it('22 缓存未命中时 misses 每次 +1（禁用缓存也计 miss）', () => {
    const { db } = makeDb([])
    const before = getCacheStats().queryCache.misses
    new QueryBuilder({ from: 'agents' }).execute(db as never, false)
    new QueryBuilder({ from: 'agents' }).execute(db as never, false)
    expect(getCacheStats().queryCache.misses).toBe(before + 2)
  })

  it('23 缓存开启时命中返回同一数组引用（cached.data 原样返回）', () => {
    const rows = [{ id: 1 }]
    const { db, all } = makeDb(rows)
    const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true })
    const r1 = b.execute(db as never)
    const r2 = b.execute(db as never)
    expect(r1).toBe(rows); expect(r2).toBe(rows); expect(all).toHaveBeenCalledTimes(1)
  })

  it('24 executeQuery useCache 透传：useCache=true 时二次调用命中（all 只 1 次）', () => {
    const { db, all } = makeDb([{ id: 2 }])
    executeQuery(db as never, 'agents', { status: 'a' }, { useCache: true })
    executeQuery(db as never, 'agents', { status: 'a' }, { useCache: true })
    expect(all).toHaveBeenCalledTimes(1)
  })

  it('25 TTL 恰在边界：now-ts === ttl 时视为过期（< 判定）', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      const { db, all } = makeDb([])
      const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true, ttl: 1000 })
      b.execute(db as never)
      vi.advanceTimersByTime(999); b.execute(db as never)
      expect(all).toHaveBeenCalledTimes(1) // 999 < 1000 命中
      vi.advanceTimersByTime(1); b.execute(db as never)
      expect(all).toHaveBeenCalledTimes(2) // 1000 !< 1000 过期
    } finally { vi.useRealTimers() }
  })

  it('26 ttl=0 时回退默认 60000（cacheConfig.ttl || 60000）', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      const { db, all } = makeDb([])
      const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true, ttl: 0 })
      b.execute(db as never)
      vi.advanceTimersByTime(30000); b.execute(db as never)
      expect(all).toHaveBeenCalledTimes(1) // 30s < 默认 60s 仍命中
    } finally { vi.useRealTimers() }
  })

  it('27 maxSize 淘汰：不同时间戳下最旧条目被淘汰（size<=maxSize 且最旧键重查执行 SQL）', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      const { db, all } = makeDb([])
      for (let i = 0; i < 3; i++) {
        const b = new QueryBuilder({ from: 'agents' }).where('id = ?', i)
        b.setCacheConfig({ enabled: true, maxSize: 2 })
        b.execute(db as never)
        vi.advanceTimersByTime(10) // 拉开时间戳，避免同毫秒淘汰歧义（双树行为一致的断言面）
      }
      expect(getCacheStats().queryCache.size).toBeLessThanOrEqual(2)
      const before = all.mock.calls.length
      const newest = new QueryBuilder({ from: 'agents' }).where('id = ?', 2); newest.setCacheConfig({ enabled: true, maxSize: 2 })
      newest.execute(db as never)
      expect(all).toHaveBeenCalledTimes(before) // 最新仍在缓存
      const oldest = new QueryBuilder({ from: 'agents' }).where('id = ?', 0); oldest.setCacheConfig({ enabled: true, maxSize: 2 })
      oldest.execute(db as never)
      expect(all).toHaveBeenCalledTimes(before + 1) // 最旧已被淘汰，重查执行
    } finally { vi.useRealTimers() }
  })
})

describe('T851 batchInsert — 参数拼装与失败汇总', () => {
  it('28 单行单列：SQL 与参数', () => {
    const { db, run, prepare } = makeDb()
    const r = batchInsert(db as never, 't', [{ a: 1 }])
    expect(sqlOf(prepare)).toBe('INSERT INTO t (a) VALUES (?)')
    expect(run).toHaveBeenCalledWith(1)
    expect(r).toEqual({ successCount: 1, failureCount: 0, failedIndices: [], errors: [] })
  })

  it('29 列名取首行 Object.keys 顺序，后续行按该列序取值（后行多出的列忽略）', () => {
    const { db, run, prepare } = makeDb()
    batchInsert(db as never, 't', [{ a: 1, b: 2 }, { b: 4, a: 3, c: 99 }])
    expect(sqlOf(prepare)).toBe('INSERT INTO t (a, b) VALUES (?, ?)')
    expect(run).toHaveBeenNthCalledWith(1, 1, 2)
    expect(run).toHaveBeenNthCalledWith(2, 3, 4) // c=99 被忽略，按首行列序
  })

  it('30 后续行缺列时取 undefined 占位透传 run', () => {
    const { db, run } = makeDb()
    batchInsert(db as never, 't', [{ a: 1, b: 2 }, { a: 3 }])
    expect(run).toHaveBeenNthCalledWith(2, 3, undefined)
  })

  it('31 prepare 只调用一次（整批共用 stmt）', () => {
    const { db, prepare } = makeDb()
    batchInsert(db as never, 't', [{ a: 1 }, { a: 2 }, { a: 3 }])
    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('32 多行失败：failedIndices 与 errors 按行顺序一一对应', () => {
    const run = vi.fn((v: unknown) => { if (v === 2 || v === 4) throw new Error(`bad-${v}`); return { changes: 1 } })
    const db = { prepare: vi.fn(() => ({ run })) }
    const r = batchInsert(db as never, 't', [{ a: 1 }, { a: 2 }, { a: 3 }, { a: 4 }])
    expect(r.successCount).toBe(2); expect(r.failureCount).toBe(2)
    expect(r.failedIndices).toEqual([1, 3])
    expect(r.errors.map(e => (e as Error).message)).toEqual(['bad-2', 'bad-4'])
  })

  it('33 prepare 失败：errors 每行同一错误实例（Array.from 填充同一引用）', () => {
    const err = new Error('no such table')
    const db = { prepare: vi.fn(() => { throw err }) }
    const r = batchInsert(db as never, 't', [{ a: 1 }, { a: 2 }])
    expect(r.failureCount).toBe(2)
    expect(r.errors[0]).toBe(err); expect(r.errors[1]).toBe(err)
    expect(r.failedIndices).toEqual([0, 1])
  })

  it('34 空数组短路：不 prepare、零结果', () => {
    const { db, prepare } = makeDb()
    expect(batchInsert(db as never, 't', [])).toEqual({ successCount: 0, failureCount: 0, failedIndices: [], errors: [] })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('35 run 返回 changes 不影响计数（恒按不抛错计成功）', () => {
    const run = vi.fn(() => ({ changes: 0 }))
    const db = { prepare: vi.fn(() => ({ run })) }
    const r = batchInsert(db as never, 't', [{ a: 1 }, { a: 2 }])
    expect(r.successCount).toBe(2)
  })
})

describe('T851 batchUpdate — SET/WHERE 参数顺序', () => {
  it('36 多更新列：SET 顺序按首行键序（排除条件列后），参数更新值在前条件在后', () => {
    const { db, run, prepare } = makeDb()
    batchUpdate(db as never, 't', [{ id: 1, name: 'x', age: 3 }], ['id'])
    expect(sqlOf(prepare)).toBe('UPDATE t SET name = ?, age = ? WHERE id = ?')
    expect(run).toHaveBeenCalledWith('x', 3, 1)
  })

  it('37 conditionColumns 为空数组：WHERE 子句为空拼出尾随 WHERE（现状锁定）', () => {
    const { db, run, prepare } = makeDb()
    batchUpdate(db as never, 't', [{ a: 1 }], [])
    expect(sqlOf(prepare)).toBe('UPDATE t SET a = ? WHERE ')
    expect(run).toHaveBeenCalledWith(1)
  })

  it('38 条件列存在但行内缺失：条件值 undefined 透传', () => {
    const { db, run } = makeDb()
    batchUpdate(db as never, 't', [{ name: 'x' }], ['id'])
    expect(run).toHaveBeenCalledWith('x', undefined)
  })

  it('39 prepare 失败全行失败且 errors 同一实例', () => {
    const err = new Error('readonly')
    const db = { prepare: vi.fn(() => { throw err }) }
    const r = batchUpdate(db as never, 't', [{ id: 1, v: 'a' }, { id: 2, v: 'b' }], ['id'])
    expect(r).toMatchObject({ successCount: 0, failureCount: 2 })
    expect(r.failedIndices).toEqual([0, 1])
    expect(r.errors[0]).toBe(err); expect(r.errors[1]).toBe(err)
  })

  it('40 单行 run 抛错：其余行继续、计数正确', () => {
    const run = vi.fn((v: unknown) => { if (v === 'bad') throw new Error('constraint'); return { changes: 1 } })
    const db = { prepare: vi.fn(() => ({ run })) }
    const r = batchUpdate(db as never, 't', [{ id: 1, v: 'ok' }, { id: 2, v: 'bad' }, { id: 3, v: 'ok2' }], ['id'])
    expect(r.successCount).toBe(2); expect(r.failedIndices).toEqual([1])
    expect((r.errors[0] as Error).message).toBe('constraint')
  })
})

describe('T851 batchDelete — 条件拼装', () => {
  it('41 多条件列 AND：参数按 conditionColumns 顺序', () => {
    const { db, run, prepare } = makeDb()
    batchDelete(db as never, 't', [{ tenant: 7, id: 1 }], ['id', 'tenant'])
    expect(sqlOf(prepare)).toBe('DELETE FROM t WHERE id = ? AND tenant = ?')
    expect(run).toHaveBeenCalledWith(1, 7)
  })

  it('42 conditionColumns 为空：拼尾随 WHERE 空子句（现状锁定）', () => {
    const { db, run, prepare } = makeDb()
    batchDelete(db as never, 't', [{ id: 1 }], [])
    expect(sqlOf(prepare)).toBe('DELETE FROM t WHERE ')
    expect(run).toHaveBeenCalledWith()
  })

  it('43 prepare 只调用一次、多行共用', () => {
    const { db, prepare, run } = makeDb()
    const r = batchDelete(db as never, 't', [{ id: 1 }, { id: 2 }, { id: 3 }], ['id'])
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(3)
    expect(r.successCount).toBe(3)
  })

  it('44 中途失败后继续执行后续行', () => {
    const run = vi.fn((v: unknown) => { if (v === 1) throw new Error('locked'); return { changes: 1 } })
    const db = { prepare: vi.fn(() => ({ run })) }
    const r = batchDelete(db as never, 't', [{ id: 1 }, { id: 2 }], ['id'])
    expect(r).toMatchObject({ successCount: 1, failureCount: 1 })
    expect(r.failedIndices).toEqual([0])
    expect(run).toHaveBeenCalledTimes(2)
  })
})
