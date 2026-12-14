/**
 * T1124: QueryBuilder 直测补强（与既有 query-builder.test.ts 互补）
 *
 * 覆盖：whereMany/whereIf/whereOptional、子查询参数顺序、索引提示、
 * reset/getConfig、suggestIndexes/getRecommendedIndexHint、execute 缓存与
 * 预编译语句隔离、buildWhereQuery/executeQuery、batchInsert/Update/Delete。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  QueryBuilder,
  buildQuery,
  buildWhereQuery,
  executeQuery,
  batchInsert,
  batchUpdate,
  batchDelete,
  clearAllCaches,
  getCacheStats,
} from '../query-builder'

type Row = Record<string, unknown>

interface FakeStmtAll {
  all: (...params: unknown[]) => Row[]
}
interface FakeStmtRun {
  run: (...params: unknown[]) => { changes: number }
}

function makeDb(rows: Row[]) {
  const prepare = vi.fn((_sql: string) => ({
    all: vi.fn((..._params: unknown[]) => rows),
  }))
  return { prepare: prepare as unknown as (sql: string) => FakeStmtAll, prepareSpy: prepare }
}

function makeRunDb(runImpl?: () => { changes: number }) {
  const prepare = vi.fn((_sql: string) => ({
    run: vi.fn((..._params: unknown[]) =>
      runImpl ? runImpl() : { changes: 1 },
    ),
  }))
  return { prepare: prepare as unknown as (sql: string) => FakeStmtRun, prepareSpy: prepare }
}

describe('T1124 QueryBuilder 直测', () => {
  beforeEach(() => {
    clearAllCaches()
  })
  afterEach(() => {
    clearAllCaches()
    vi.restoreAllMocks()
  })

  // ---- 构造与默认 ----
  describe('构造与默认', () => {
    it('默认 select 为 * 且无 WHERE', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' }).build()
      expect(sql).toBe('SELECT * FROM agents')
      expect(params).toEqual([])
    })

    it('构造时传入 conditions 直接生效', () => {
      const { sql, params } = new QueryBuilder({
        from: 'agents',
        conditions: [{ condition: 'status = ?', value: 'active' }],
      }).build()
      expect(sql).toContain('WHERE status = ?')
      expect(params).toEqual(['active'])
    })

    it('构造时传入 joins/sort/pagination/select/distinct 全部生效', () => {
      const { sql, params } = new QueryBuilder({
        from: 'agents',
        select: ['id'],
        joins: [{ type: 'LEFT', table: 'wallets', on: 'agents.id = wallets.agent_id' }],
        sort: { orderBy: 'created_at', sortOrder: 'DESC' },
        pagination: { limit: 5, offset: 10 },
        distinct: true,
      }).build()
      expect(sql).toContain('SELECT DISTINCT id FROM agents')
      expect(sql).toContain('LEFT JOIN wallets ON agents.id = wallets.agent_id')
      expect(sql).toContain('ORDER BY created_at DESC')
      expect(sql).toContain('LIMIT ? OFFSET ?')
      expect(params).toEqual([5, 10])
    })

    it('buildQuery 快捷函数返回可链式构建的实例', () => {
      const { sql, params } = buildQuery('agents')
        .where('status = ?', 'active')
        .orderBy('created_at', 'DESC')
        .paginate(10, 0)
        .build()
      expect(sql).toContain('SELECT * FROM agents')
      expect(sql).toContain('WHERE status = ?')
      expect(sql).toContain('ORDER BY created_at DESC')
      expect(sql).toContain('LIMIT ?')
      expect(params).toEqual(['active', 10])
    })
  })

  // ---- whereIf / whereOptional / whereMany ----
  describe('条件性 WHERE', () => {
    it('whereIf 在值为 undefined 时不加条件', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .whereIf('type = ?', undefined)
        .build()
      expect(sql).not.toContain('WHERE')
      expect(params).toEqual([])
    })

    it('whereIf 在值为 null 时不加条件', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .whereIf('type = ?', null)
        .build()
      expect(sql).not.toContain('WHERE')
      expect(params).toEqual([])
    })

    it('whereIf 在值为空字符串时不加条件', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .whereIf('type = ?', '')
        .build()
      expect(sql).not.toContain('WHERE')
      expect(params).toEqual([])
    })

    it('whereIf 在值为 0 时仍加条件（与文档 falsy 描述不同，以实现为准锁定）', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .whereIf('count = ?', 0)
        .build()
      expect(sql).toContain('WHERE count = ?')
      expect(params).toEqual([0])
    })

    it('whereIf 在值为 false 时仍加条件（锁定实现语义）', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .whereIf('enabled = ?', false)
        .build()
      expect(sql).toContain('WHERE enabled = ?')
      expect(params).toEqual([false])
    })

    it('whereOptional 跳过 undefined/null/空串，仅保留有效项', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .whereOptional({ status: 'active', type: undefined, name: null, tag: '' })
        .build()
      expect(sql).toContain('WHERE status = ?')
      expect(sql).not.toContain('type')
      expect(params).toEqual(['active'])
    })

    it('whereOptional 支持字段前缀', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .whereOptional({ status: 'active', type: 'worker' }, 'agents.')
        .build()
      expect(sql).toContain('WHERE agents.status = ? AND agents.type = ?')
      expect(params).toEqual(['active', 'worker'])
    })

    it('whereOptional 保留 0 与 false 值', () => {
      const { params } = new QueryBuilder({ from: 't' })
        .whereOptional({ count: 0, enabled: false })
        .build()
      expect(params).toEqual([0, false])
    })

    it('whereMany 按顺序添加多个 AND 条件', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .whereMany([
          { condition: 'status = ?', value: 'active' },
          { condition: 'type = ?', value: 'worker' },
          { condition: 'count > ?', value: 3 },
        ])
        .build()
      expect(sql).toContain('WHERE status = ? AND type = ? AND count > ?')
      expect(params).toEqual(['active', 'worker', 3])
    })

    it('whereMany 空数组不产生 WHERE', () => {
      const { sql, params } = new QueryBuilder({ from: 't' }).whereMany([]).build()
      expect(sql).not.toContain('WHERE')
      expect(params).toEqual([])
    })
  })

  // ---- 分页 / 排序 / 选择列 ----
  describe('分页排序选择列', () => {
    it('paginate limit=0 时不生成 LIMIT 子句（锁定 falsy 语义）', () => {
      const { sql, params } = new QueryBuilder({ from: 't' }).paginate(0, 0).build()
      expect(sql).not.toContain('LIMIT')
      expect(params).toEqual([])
    })

    it('paginate 仅 limit 无 offset 时只有 LIMIT ?', () => {
      const { sql, params } = new QueryBuilder({ from: 't' }).paginate(20).build()
      expect(sql).toContain('LIMIT ?')
      expect(sql).not.toContain('OFFSET')
      expect(params).toEqual([20])
    })

    it('orderBy 默认 ASC', () => {
      const { sql } = new QueryBuilder({ from: 't' }).orderBy('created_at').build()
      expect(sql).toContain('ORDER BY created_at ASC')
    })

    it('select 覆盖默认列', () => {
      const { sql } = new QueryBuilder({ from: 't' }).select(['a', 'b']).build()
      expect(sql).toContain('SELECT a, b FROM t')
    })

    it('distinct(false) 不输出 DISTINCT', () => {
      const { sql } = new QueryBuilder({ from: 't' }).distinct(false).build()
      expect(sql).not.toContain('DISTINCT')
    })
  })

  // ---- GROUP BY / HAVING ----
  describe('GROUP BY / HAVING', () => {
    it('GROUP BY 多列拼接', () => {
      const { sql } = new QueryBuilder({ from: 't' }).groupBy(['status', 'type']).build()
      expect(sql).toContain('GROUP BY status, type')
    })

    it('HAVING 参数排在 WHERE 与 LIMIT 之间', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .where('status = ?', 'active')
        .groupBy(['status'])
        .having('COUNT(*) > ?', 10)
        .paginate(5, 0)
        .build()
      expect(sql).toContain('HAVING COUNT(*) > ?')
      expect(params).toEqual(['active', 10, 5])
    })

    it('多次 having 以 AND 连接', () => {
      const { sql, params } = new QueryBuilder({ from: 't' })
        .having('COUNT(*) > ?', 5)
        .having('SUM(score) < ?', 100)
        .build()
      expect(sql).toContain('HAVING COUNT(*) > ? AND SUM(score) < ?')
      expect(params).toEqual([5, 100])
    })
  })

  // ---- 子查询 ----
  describe('子查询', () => {
    it('字符串子查询作 FROM + 参数顺序在 WHERE 之前', () => {
      const { sql, params } = new QueryBuilder({ from: 'outer' })
        .subquery('s', 'SELECT id FROM inner_t WHERE k = ?', ['x'])
        .where('outer = ?', 'y')
        .build()
      expect(sql).toContain('(SELECT id FROM inner_t WHERE k = ?) AS s')
      // 子查询占位符先于 WHERE，参数必须同序：[子查询参数, WHERE 参数]
      expect(params).toEqual(['x', 'y'])
    })

    it('QueryBuilder 子查询的参数同样排在 WHERE 之前', () => {
      const inner = buildQuery('inner_t').where('k = ?', 'x')
      const { sql, params } = new QueryBuilder({ from: 'outer' })
        .subquery('s', inner)
        .where('outer = ?', 'y')
        .build()
      // 内部 SQL 由模板拼接，子句间可能有额外空格，用正则容忍
      expect(sql).toMatch(/\(SELECT \* FROM inner_t\s+WHERE k = \?\) AS s/)
      expect(params).toEqual(['x', 'y'])
    })

    it('多个子查询以逗号组合', () => {
      const { sql } = new QueryBuilder({ from: 'base' })
        .subquery('a', 'SELECT 1')
        .subquery('b', 'SELECT 2')
        .build()
      expect(sql).toContain('(SELECT 1) AS a, (SELECT 2) AS b')
    })
  })

  // ---- 索引提示 ----
  describe('索引提示', () => {
    it('withIndexHint 出现在 FROM 之后', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .withIndexHint('USE INDEX (idx_status)')
        .build()
      expect(sql).toContain('FROM agents USE INDEX (idx_status)')
    })

    it('removeIndexHint 移除提示', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .withIndexHint('USE INDEX (idx_status)')
        .removeIndexHint()
        .build()
      expect(sql).not.toContain('USE INDEX')
      expect(sql).toBe('SELECT * FROM agents')
    })
  })

  // ---- reset / getConfig / 缓存失效 ----
  describe('reset / getConfig / 构建缓存', () => {
    it('reset 清空条件/分页/排序/提示但保留 from 与 select', () => {
      const b = new QueryBuilder({ from: 'agents' })
        .select(['id', 'name'])
        .where('status = ?', 'active')
        .paginate(10, 20)
        .orderBy('created_at')
        .withIndexHint('USE INDEX (x)')
      b.reset()
      const { sql, params } = b.build()
      expect(sql).toBe('SELECT id, name FROM agents')
      expect(params).toEqual([])
    })

    it('getConfig 返回浅拷贝，改返回值不影响内部 conditions 数组', () => {
      const b = new QueryBuilder({ from: 't' }).where('a = ?', 1)
      const cfg = b.getConfig()
      cfg.conditions!.push({ condition: 'b = ?', value: 2 })
      const { sql, params } = b.build()
      expect(sql).toContain('WHERE a = ?')
      expect(sql).not.toContain('b = ?')
      expect(params).toEqual([1])
    })

    it('build 缓存：连续 build 两次结果一致且参数数组互不共享引用', () => {
      const b = new QueryBuilder({ from: 't' }).where('a = ?', 1)
      const first = b.build()
      const second = b.build()
      expect(second.sql).toBe(first.sql)
      expect(second.params).toEqual(first.params)
      expect(second.params).not.toBe(first.params)
      first.params.push('mutated')
      expect(b.build().params).toEqual([1])
    })

    it('链式调用修改后 build 缓存失效结果更新', () => {
      const b = new QueryBuilder({ from: 't' }).where('a = ?', 1)
      expect(b.build().params).toEqual([1])
      b.where('b = ?', 2)
      const { sql, params } = b.build()
      expect(sql).toContain('WHERE a = ? AND b = ?')
      expect(params).toEqual([1, 2])
    })
  })

  // ---- suggestIndexes / getRecommendedIndexHint ----
  describe('索引建议', () => {
    it('WHERE 单列产生 index 建议（优先级 90）', () => {
      const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
      const s = b.suggestIndexes()
      expect(s.length).toBeGreaterThanOrEqual(1)
      const top = s[0]
      expect(top.table).toBe('agents')
      expect(top.columns).toEqual(['status'])
      expect(top.type).toBe('index')
      expect(top.priority).toBe(90)
      expect(top.createSql).toContain('CREATE INDEX idx_agents_status ON agents (status);')
    })

    it('WHERE 两列同表产生 composite 建议', () => {
      const b = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .where('type = ?', 'worker')
      const s = b.suggestIndexes()
      const composite = s.find(x => x.type === 'composite' && x.priority === 85)
      expect(composite).toBeDefined()
      expect(composite!.columns).toEqual(['status', 'type'])
    })

    it('带表前缀的 WHERE 列按前缀归表', () => {
      const b = new QueryBuilder({ from: 'agents' }).where('agents.status = ?', 'active')
      const s = b.suggestIndexes()
      expect(s[0].table).toBe('agents')
      expect(s[0].columns).toEqual(['status'])
    })

    it('JOIN 别名场景下建议表名为别名且优先级最高（95）', () => {
      const b = new QueryBuilder({ from: 'agents' }).leftJoin(
        'wallets',
        'agents.id = w.agent_id',
        'w',
      )
      const s = b.suggestIndexes()
      const joinSug = s.find(x => x.priority === 95)
      expect(joinSug).toBeDefined()
      expect(joinSug!.table).toBe('w')
      expect(joinSug!.columns).toContain('agent_id')
    })

    it('ORDER BY 纯列名产生建议（优先级 75）', () => {
      const b = new QueryBuilder({ from: 'agents' }).orderBy('created_at', 'DESC')
      const s = b.suggestIndexes()
      const orderSug = s.find(x => x.priority === 75)
      expect(orderSug).toBeDefined()
      expect(orderSug!.columns).toEqual(['created_at'])
      expect(orderSug!.createSql).toContain('(created_at DESC)')
    })

    it('GROUP BY 产生建议（优先级 70）', () => {
      const b = new QueryBuilder({ from: 'agents' }).groupBy(['status'])
      const s = b.suggestIndexes()
      const groupSug = s.find(x => x.priority === 70)
      expect(groupSug).toBeDefined()
      expect(groupSug!.columns).toEqual(['status'])
    })

    it('无任何可分析条件时建议为空且推荐提示为 null', () => {
      const b = new QueryBuilder({ from: 'agents' })
      expect(b.suggestIndexes()).toEqual([])
      expect(b.getRecommendedIndexHint()).toBeNull()
    })

    it('getRecommendedIndexHint 返回最高优先级单列提示', () => {
      const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
      expect(b.getRecommendedIndexHint()).toBe('USE INDEX (idx_agents_status)')
    })
  })

  // ---- execute / 缓存 / 预编译隔离 ----
  describe('execute 与缓存', () => {
    it('execute 未启用缓存时每次 prepare 且参数正确传递', () => {
      const rows: Row[] = [{ id: 1 }]
      const db = makeDb(rows)
      const b = new QueryBuilder({ from: 't' }).where('a = ?', 1)
      const result = b.execute(db)
      expect(result).toEqual(rows)
      expect(db.prepareSpy).toHaveBeenCalledTimes(1)
      const sqlArg = db.prepareSpy.mock.calls[0][0] as string
      const stmt = db.prepareSpy.mock.results[0].value as FakeStmtAll
      expect(sqlArg).toContain('WHERE a = ?')
      expect(stmt.all).toHaveBeenCalledWith(1)
    })

    it('启用缓存后第二次 execute 命中且不重新 prepare', () => {
      const rows: Row[] = [{ id: 1 }]
      const db = makeDb(rows)
      const b = new QueryBuilder({ from: 't' })
        .setCacheConfig({ enabled: true, ttl: 60000 })
        .where('a = ?', 1)
      b.execute(db)
      const prepareCallsAfterFirst = db.prepareSpy.mock.calls.length
      const second = b.execute(db)
      expect(second).toEqual(rows)
      expect(db.prepareSpy.mock.calls.length).toBe(prepareCallsAfterFirst)
      const stats = QueryBuilder.getCacheStats()
      expect(stats.hits).toBeGreaterThanOrEqual(1)
    })

    it('不同条件生成不同缓存键，互不命中', () => {
      const db = makeDb([{ id: 1 }])
      const b1 = new QueryBuilder({ from: 't' })
        .setCacheConfig({ enabled: true })
        .where('a = ?', 1)
      const b2 = new QueryBuilder({ from: 't' })
        .setCacheConfig({ enabled: true })
        .where('a = ?', 2)
      b1.execute(db)
      expect(QueryBuilder.getCacheStats().size).toBe(1)
      b2.execute(db)
      expect(QueryBuilder.getCacheStats().size).toBe(2)
    })

    it('clearGlobalCache 后统计归零', () => {
      const db = makeDb([{ id: 1 }])
      new QueryBuilder({ from: 't' })
        .setCacheConfig({ enabled: true })
        .where('a = ?', 1)
        .execute(db)
      QueryBuilder.clearGlobalCache()
      const stats = QueryBuilder.getCacheStats()
      expect(stats.size).toBe(0)
      expect(stats.hits).toBe(0)
      expect(stats.misses).toBe(0)
      expect(stats.hitRate).toBe(0)
    })

    it('execute 参数 useCache=false 显式覆盖启用配置（不走缓存）', () => {
      const db = makeDb([{ id: 1 }])
      const b = new QueryBuilder({ from: 't' })
        .setCacheConfig({ enabled: true })
        .where('a = ?', 1)
      b.execute(db, false)
      expect(QueryBuilder.getCacheStats().size).toBe(0)
    })

    it('预编译语句按 db 隔离：同 SQL 不同 dbcard 各自 prepare', () => {
      const sql = 'SELECT * FROM t WHERE a = ?'
      const db1 = makeDb([{ id: 1 }])
      const db2 = makeDb([{ id: 2 }])
      new QueryBuilder({ from: 't' }).where('a = ?', 1).execute(db1)
      new QueryBuilder({ from: 't' }).where('a = ?', 1).execute(db2)
      expect(db1.prepareSpy).toHaveBeenCalledTimes(1)
      expect(db2.prepareSpy).toHaveBeenCalledTimes(1)
      // 再次对 db1 执行同 SQL 应复用 db1 的预编译语句，不再 prepare
      new QueryBuilder({ from: 't' }).where('a = ?', 1).execute(db1)
      expect(db1.prepareSpy).toHaveBeenCalledTimes(1)
      expect(sql).toContain('WHERE')
    })

    it('缓存 TTL 过期后回源执行', () => {
      vi.spyOn(Date, 'now')
      let now = 1_000_000
      vi.mocked(Date.now).mockImplementation(() => now)
      const db = makeDb([{ id: 1 }])
      const b = new QueryBuilder({ from: 't' })
        .setCacheConfig({ enabled: true, ttl: 1000 })
        .where('a = ?', 1)
      b.execute(db)
      const callsAfterFirst = db.prepareSpy.mock.calls.length
      now += 2000 // 超过 TTL
      b.execute(db)
      // 过期回源：结果缓存层失效后仍走预编译缓存，所以 prepare 次数不变，
      // 但 misses 应增加——通过 stats 间接验证回源路径已执行
      expect(db.prepareSpy.mock.calls.length).toBe(callsAfterFirst)
      expect(QueryBuilder.getCacheStats().misses).toBeGreaterThanOrEqual(2)
      vi.restoreAllMocks()
    })
  })

  // ---- buildWhereQuery / executeQuery ----
  describe('快捷函数 buildWhereQuery / executeQuery', () => {
    it('buildWhereQuery 组合过滤+排序+分页+选列', () => {
      const { sql, params } = buildWhereQuery(
        'agents',
        { status: 'active', type: undefined },
        { limit: 10, offset: 20, orderBy: 'created_at', sortOrder: 'ASC', select: ['id'] },
      )
      expect(sql).toContain('SELECT id FROM agents')
      expect(sql).toContain('WHERE status = ?')
      expect(sql).toContain('ORDER BY created_at ASC')
      expect(sql).toContain('LIMIT ? OFFSET ?')
      expect(params).toEqual(['active', 10, 20])
    })

    it('buildWhereQuery 默认排序方向为 DESC', () => {
      const { sql } = buildWhereQuery('agents', {}, { orderBy: 'created_at' })
      expect(sql).toContain('ORDER BY created_at DESC')
    })

    it('buildWhereQuery 空 filters 不产生 WHERE', () => {
      const { sql, params } = buildWhereQuery('agents', {})
      expect(sql).not.toContain('WHERE')
      expect(params).toEqual([])
    })

    it('executeQuery 端到端走 prepare+all', () => {
      const rows: Row[] = [{ id: 7 }]
      const db = makeDb(rows)
      const result = executeQuery(db, 'agents', { status: 'active' }, { limit: 3 })
      expect(result).toEqual(rows)
      const sqlArg = db.prepareSpy.mock.calls[0][0] as string
      expect(sqlArg).toContain('WHERE status = ?')
      expect(sqlArg).toContain('LIMIT ?')
    })

    it('getCacheStats 聚合查询缓存与预编译缓存', () => {
      const stats = getCacheStats()
      expect(stats.queryCache).toBeDefined()
      expect(typeof stats.queryCache.size).toBe('number')
      expect(typeof stats.preparedStatementCache.size).toBe('number')
    })
  })

  // ---- batchInsert / batchUpdate / batchDelete ----
  describe('批量操作', () => {
    it('batchInsert 空数组直接返回零统计且不 prepare', () => {
      const db = makeRunDb()
      const result = batchInsert(db, 't', [])
      expect(result).toEqual({ successCount: 0, failureCount: 0, failedIndices: [], errors: [] })
      expect(db.prepareSpy).not.toHaveBeenCalled()
    })

    it('batchInsert 成功写入并生成正确的 INSERT SQL 与参数顺序', () => {
      const db = makeRunDb()
      const result = batchInsert(db, 'agents', [
        { id: 1, name: 'a' },
        { id: 2, name: 'b' },
      ])
      expect(result.successCount).toBe(2)
      expect(result.failureCount).toBe(0)
      expect(db.prepareSpy.mock.calls[0][0]).toBe('INSERT INTO agents (id, name) VALUES (?, ?)')
      const stmt = db.prepareSpy.mock.results[0].value as FakeStmtRun
      expect(stmt.run).toHaveBeenCalledWith(1, 'a')
      expect(stmt.run).toHaveBeenCalledWith(2, 'b')
    })

    it('batchInsert 部分行失败时记录失败索引与错误', () => {
      let call = 0
      const db = makeRunDb(() => {
        call++
        if (call === 2) throw new Error('duplicate key')
        return { changes: 1 }
      })
      const result = batchInsert(db, 't', [{ id: 1 }, { id: 2 }, { id: 3 }])
      expect(result.successCount).toBe(2)
      expect(result.failureCount).toBe(1)
      expect(result.failedIndices).toEqual([1])
      expect(result.errors[0]).toBeInstanceOf(Error)
      expect((result.errors[0] as Error).message).toBe('duplicate key')
    })

    it('batchInsert prepare 失败时全部行标记失败', () => {
      const db = {
        prepare: vi.fn(() => {
          throw new Error('no table')
        }) as unknown as (sql: string) => FakeStmtRun,
      }
      const result = batchInsert(db, 't', [{ id: 1 }, { id: 2 }])
      expect(result.successCount).toBe(0)
      expect(result.failureCount).toBe(2)
      expect(result.failedIndices).toEqual([0, 1])
      expect(result.errors).toHaveLength(2)
    })

    it('batchUpdate 按条件列生成 SET/WHERE 且参数为更新值在前、条件值在后', () => {
      const db = makeRunDb()
      const result = batchUpdate(db, 'agents', [{ id: 1, status: 'active' }], ['id'])
      expect(result.successCount).toBe(1)
      expect(db.prepareSpy.mock.calls[0][0]).toBe('UPDATE agents SET status = ? WHERE id = ?')
      const stmt = db.prepareSpy.mock.results[0].value as FakeStmtRun
      expect(stmt.run).toHaveBeenCalledWith('active', 1)
    })

    it('batchUpdate 当更新列为空（仅条件列）时直接返回零统计', () => {
      const db = makeRunDb()
      const result = batchUpdate(db, 't', [{ id: 1 }], ['id'])
      expect(result).toEqual({ successCount: 0, failureCount: 0, failedIndices: [], errors: [] })
      expect(db.prepareSpy).not.toHaveBeenCalled()
    })

    it('batchUpdate 空数组直接返回零统计', () => {
      const db = makeRunDb()
      const result = batchUpdate(db, 't', [], ['id'])
      expect(result.successCount).toBe(0)
      expect(result.failureCount).toBe(0)
      expect(db.prepareSpy).not.toHaveBeenCalled()
    })

    it('batchDelete 生成 DELETE SQL 并按条件列传参', () => {
      const db = makeRunDb()
      const result = batchDelete(db, 't', [{ id: 1 }, { id: 2 }], ['id'])
      expect(result.successCount).toBe(2)
      expect(db.prepareSpy.mock.calls[0][0]).toBe('DELETE FROM t WHERE id = ?')
      const stmt = db.prepareSpy.mock.results[0].value as FakeStmtRun
      expect(stmt.run).toHaveBeenCalledWith(1)
      expect(stmt.run).toHaveBeenCalledWith(2)
    })

    it('batchDelete 空数组直接返回零统计且不 prepare', () => {
      const db = makeRunDb()
      const result = batchDelete(db, 't', [], ['id'])
      expect(result.successCount).toBe(0)
      expect(db.prepareSpy).not.toHaveBeenCalled()
    })

    it('batchDelete 部分失败记录失败索引', () => {
      const db = makeRunDb(() => {
        throw new Error('locked')
      })
      const result = batchDelete(db, 't', [{ id: 1 }], ['id'])
      expect(result.successCount).toBe(0)
      expect(result.failureCount).toBe(1)
      expect(result.failedIndices).toEqual([0])
      expect((result.errors[0] as Error).message).toBe('locked')
    })
  })
})
