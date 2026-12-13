/**
 * T1020 — src/lib/db/query-builder.ts 直测（补零直测缺口）
 *
 * 被测对象：src/lib/db/query-builder.ts
 *   - QueryBuilder（条件拼装、参数绑定、排序/分页、JOIN、子查询、GROUP BY/HAVING、
 *     DISTINCT、索引提示、构建结果缓存、全局查询缓存、索引建议）
 *   - buildQuery / buildWhereQuery / executeQuery
 *   - batchInsert / batchUpdate / batchDelete
 *   - clearAllCaches / getCacheStats
 *
 * 契约以真实实现为准：怪癖（SQL 拼接中的多余空格、参数顺序、子查询参数排在
 * WHERE 之后、offset=0 时不输出 OFFSET 等）按现状断言，写进报告，不改生产代码。
 *
 * 数据库用测试内自建假 db（prepare/all/run 均为 vi.fn），不引入 better-sqlite3，
 * 保证测试是纯字符串/参数契约测试且不依赖磁盘。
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
  type BuiltQuery,
} from '../query-builder'

// ---------------------------------------------------------------------------
// 假 db
// ---------------------------------------------------------------------------

interface FakeRow {
  [key: string]: unknown
}

type FakeStatement = {
  all: (...params: unknown[]) => FakeRow[]
  run: (...params: unknown[]) => { changes: number }
}

type FakePrepare = (sql: string) => FakeStatement

interface FakeDb {
  /** 与生产代码期望的 db 形状保持一致 */
  prepare: FakePrepare
  /** prepare 的 mock 句柄，用于断言调用次数 */
  prepareMock: ReturnType<typeof vi.fn<FakePrepare>>
  sqls: string[]
  calls: unknown[][]
}

function createFakeDb(rows: FakeRow[] = []): FakeDb {
  const sqls: string[] = []
  const calls: unknown[][] = []
  const prepareMock = vi.fn<FakePrepare>((sql: string) => {
    sqls.push(sql)
    return {
      all: (...params: unknown[]) => {
        calls.push(params)
        return rows
      },
      run: (...params: unknown[]) => {
        calls.push(params)
        return { changes: 1 }
      },
    }
  })
  return { prepare: prepareMock, prepareMock, sqls, calls }
}

describe('T1020 query-builder 直测', () => {
  beforeEach(() => {
    clearAllCaches()
  })

  afterEach(() => {
    clearAllCaches()
    vi.useRealTimers()
  })

  // -------------------------------------------------------------------------
  describe('基础构建', () => {
    it('默认查询为 SELECT * FROM <from>', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' }).build()
      expect(sql).toBe('SELECT * FROM agents')
      expect(params).toEqual([])
    })

    it('select 指定的列以逗号连接', () => {
      const { sql } = new QueryBuilder({ from: 'agents' }).select(['id', 'name']).build()
      expect(sql).toBe('SELECT id, name FROM agents')
    })

    it('distinct(true) 产生 DISTINCT 前缀', () => {
      const { sql } = new QueryBuilder({ from: 'agents' }).distinct(true).build()
      expect(sql).toBe('SELECT DISTINCT * FROM agents')
    })

    it('distinct(false) 不产生 DISTINCT 前缀', () => {
      const { sql } = new QueryBuilder({ from: 'agents' }).distinct(false).build()
      expect(sql).toBe('SELECT * FROM agents')
    })

    it('buildQuery 快捷函数返回等价构建器', () => {
      const { sql } = buildQuery('agents').where('status = ?', 'active').build()
      expect(sql).toContain('WHERE status = ?')
    })
  })

  // -------------------------------------------------------------------------
  describe('条件拼装与参数绑定', () => {
    it('多个 where 以 AND 连接，参数按添加顺序绑定', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .where('type = ?', 'worker')
        .where('score > ?', 10)
        .build()

      expect(sql).toContain('WHERE status = ? AND type = ? AND score > ?')
      expect(params).toEqual(['active', 'worker', 10])
    })

    it('whereMany 逐条追加条件', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .whereMany([
          { condition: 'status = ?', value: 'active' },
          { condition: 'type = ?', value: 'worker' },
        ])
        .build()

      expect(sql).toContain('WHERE status = ? AND type = ?')
      expect(params).toEqual(['active', 'worker'])
    })

    it('whereIf 只在 value 非 undefined/null/空串时追加', () => {
      const builder = new QueryBuilder({ from: 'agents' })
        .whereIf('status = ?', undefined)
        .whereIf('type = ?', null)
        .whereIf('name = ?', '')
        .whereIf('ok = ?', 'yes')

      const { sql, params } = builder.build()
      expect(sql).toContain('WHERE ok = ?')
      expect(sql).not.toContain('status = ?')
      expect(params).toEqual(['yes'])
    })

    it('whereIf 对 0 / false 仍会追加（只排除 undefined/null/空串）', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .whereIf('count = ?', 0)
        .whereIf('enabled = ?', false)
        .build()

      expect(sql).toContain('WHERE count = ? AND enabled = ?')
      expect(params).toEqual([0, false])
    })

    it('whereOptional 带前缀拼接字段名', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .whereOptional({ status: 'active', type: 'worker', skipped: null }, 'agents.')
        .build()

      expect(sql).toContain('WHERE agents.status = ? AND agents.type = ?')
      expect(params).toEqual(['active', 'worker'])
    })

    it('whereOptional 不带前缀时直接用字段名', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .whereOptional({ status: 'active' })
        .build()
      expect(sql).toContain('WHERE status = ?')
    })

    it('值以参数绑定，不参与 SQL 文本拼接（注入防护）', () => {
      const malicious = "active'; DROP TABLE agents; --"
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .where('status = ?', malicious)
        .build()

      expect(sql).not.toContain('DROP TABLE')
      expect(sql).toContain('WHERE status = ?')
      expect(params).toEqual([malicious])
    })

    it('列名/表名不做转义——标识符直插 SQL（现状怪癖，值才受保护）', () => {
      const { sql } = new QueryBuilder({ from: 'agents; DROP TABLE x' }).build()
      expect(sql).toBe('SELECT * FROM agents; DROP TABLE x')
    })
  })

  // -------------------------------------------------------------------------
  describe('排序与分页', () => {
    it('orderBy 默认 ASC', () => {
      const { sql } = new QueryBuilder({ from: 'agents' }).orderBy('created_at').build()
      expect(sql).toContain('ORDER BY created_at ASC')
    })

    it('orderBy 支持 DESC', () => {
      const { sql } = new QueryBuilder({ from: 'agents' }).orderBy('created_at', 'DESC').build()
      expect(sql).toContain('ORDER BY created_at DESC')
    })

    it('paginate 使用 LIMIT ? 绑定 limit；offset 为 0 时不输出 OFFSET', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' }).paginate(10, 0).build()
      expect(sql).toContain('LIMIT ?')
      expect(sql).not.toContain('OFFSET')
      expect(params).toEqual([10])
    })

    it('paginate offset 非 0 时追加 OFFSET ?', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' }).paginate(10, 20).build()
      expect(sql).toContain('LIMIT ? OFFSET ?')
      expect(params).toEqual([10, 20])
    })

    it('limit 为 0（falsy）时整个分页子句被跳过', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' }).paginate(0, 0).build()
      expect(sql).not.toContain('LIMIT')
      expect(sql).not.toContain('OFFSET')
      expect(params).toEqual([])
    })

    it('分页参数排在 WHERE 参数之后', () => {
      const { params } = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .paginate(10, 5)
        .build()
      expect(params).toEqual(['active', 10, 5])
    })
  })

  // -------------------------------------------------------------------------
  describe('JOIN / GROUP BY / HAVING / 子查询', () => {
    it('join 生成带别名的 JOIN 子句', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .join('LEFT', 'tasks', 'agents.id = tasks.agent_id', 't')
        .build()
      expect(sql).toContain('LEFT JOIN tasks AS t ON agents.id = tasks.agent_id')
    })

    it('join 不带别名时直接拼表名', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .innerJoin('tasks', 'agents.id = tasks.agent_id')
        .build()
      expect(sql).toContain('INNER JOIN tasks ON agents.id = tasks.agent_id')
    })

    it('leftJoin 快捷方法生成 LEFT JOIN', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .leftJoin('tasks', 'agents.id = tasks.agent_id', 't')
        .build()
      expect(sql).toContain('LEFT JOIN tasks AS t ON')
    })

    it('多个 JOIN 以空格连接', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .innerJoin('tasks', 'a.id = t.agent_id')
        .leftJoin('wallets', 'a.id = w.agent_id')
        .build()
      expect(sql).toContain('INNER JOIN tasks ON a.id = t.agent_id LEFT JOIN wallets ON a.id = w.agent_id')
    })

    it('groupBy 与 having 分别生成子句，having 参数绑定', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .groupBy(['status', 'type'])
        .having('COUNT(*) > ?', 10)
        .build()

      expect(sql).toContain('GROUP BY status, type')
      expect(sql).toContain('HAVING COUNT(*) > ?')
      expect(params).toEqual([10])
    })

    it('子查询（QueryBuilder）替换 FROM，其参数按占位符顺序排在 WHERE 参数之前（T1030）', () => {
      const sub = new QueryBuilder({ from: 'raw' }).where('kind = ?', 'a')
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .subquery('s', sub)
        .where('status = ?', 'active')
        .build()

      expect(sql).toContain('FROM (SELECT * FROM raw')
      expect(sql).toContain(') AS s')
      // FROM 子查询占位符在 WHERE 之前，故子查询参数在前、外层 WHERE 参数在后
      expect(params).toEqual(['a', 'active'])
    })

    it('子查询（字符串 SQL）替换 FROM，params 按占位符顺序排在 WHERE 之前（T1030）', () => {
      const { sql, params } = new QueryBuilder({ from: 'agents' })
        .subquery('s', 'SELECT * FROM raw WHERE id = ?', [7])
        .where('status = ?', 'active')
        .build()

      expect(sql).toContain('FROM (SELECT * FROM raw WHERE id = ?) AS s')
      expect(params).toEqual([7, 'active'])
    })

    it('多个子查询以逗号拼接（组合成 CTE 形态）', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .subquery('s1', 'SELECT 1')
        .subquery('s2', 'SELECT 2')
        .build()

      expect(sql).toContain('FROM (SELECT 1) AS s1, (SELECT 2) AS s2')
    })
  })

  // -------------------------------------------------------------------------
  describe('索引提示与索引建议', () => {
    it('withIndexHint 插在 FROM 之后', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .withIndexHint('USE INDEX (idx_status)')
        .build()
      expect(sql).toContain('FROM agents USE INDEX (idx_status)')
    })

    it('removeIndexHint 后提示消失', () => {
      const builder = new QueryBuilder({ from: 'agents' }).withIndexHint('USE INDEX (idx)')
      builder.removeIndexHint()
      expect(builder.build().sql).not.toContain('USE INDEX')
    })

    it('单列 WHERE 建议单列索引，优先级 90', () => {
      const suggestions = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .suggestIndexes()

      expect(suggestions).toHaveLength(1)
      expect(suggestions[0]).toMatchObject({
        table: 'agents',
        columns: ['status'],
        type: 'index',
        priority: 90,
      })
      expect(suggestions[0].createSql).toBe(
        'CREATE INDEX idx_agents_status ON agents (status);'
      )
    })

    it('多列 WHERE 建议复合索引，优先级 85', () => {
      const suggestions = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .where('type = ?', 'worker')
        .suggestIndexes()

      expect(suggestions).toHaveLength(1)
      expect(suggestions[0].type).toBe('composite')
      expect(suggestions[0].columns).toEqual(['status', 'type'])
      expect(suggestions[0].priority).toBe(85)
    })

    it('带表前缀的 WHERE 列归到对应表', () => {
      const suggestions = new QueryBuilder({ from: 'agents' })
        .where('wallets.status = ?', 'active')
        .suggestIndexes()
      expect(suggestions[0].table).toBe('wallets')
    })

    it('JOIN 条件建议优先级 95（高于 WHERE）', () => {
      const suggestions = new QueryBuilder({ from: 'agents' })
        .innerJoin('tasks', 't.agent_id = t.agent_id', 't')
        .suggestIndexes()
      expect(suggestions[0].priority).toBe(95)
      expect(suggestions[0].type).toBe('composite')
    })

    it('ORDER BY 单独出现时产生索引建议（T1030：纯列名可解析，优先级 75）', () => {
      const builder = new QueryBuilder({ from: 'agents' }).orderBy('created_at', 'DESC')
      const suggestions = builder.suggestIndexes()
      expect(suggestions).toHaveLength(1)
      expect(suggestions[0]).toMatchObject({
        table: 'agents', columns: ['created_at'], type: 'index', priority: 75,
      })
      expect(suggestions[0].createSql).toBe('CREATE INDEX idx_agents_created_at_order ON agents (created_at DESC);')
      expect(builder.getRecommendedIndexHint()).toBe('USE INDEX (idx_agents_created_at)')
    })

    it('ORDER BY 与 WHERE 同时存在时，两者都产生建议且 WHERE 优先级更高', () => {
      const suggestions = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .orderBy('created_at', 'DESC')
        .suggestIndexes()

      expect(suggestions).toHaveLength(2)
      expect(suggestions[0].columns).toEqual(['status'])
      expect(suggestions[0].priority).toBe(90)
      expect(suggestions[1].columns).toEqual(['created_at'])
      expect(suggestions[1].priority).toBe(75)
    })

    it('带表前缀的 GROUP BY 列按前缀表产出建议（T1030）', () => {
      const suggestions = new QueryBuilder({ from: 'agents' })
        .groupBy(['a.b'])
        .suggestIndexes()
      expect(suggestions).toHaveLength(1)
      expect(suggestions[0]).toMatchObject({ table: 'a', columns: ['b'], priority: 70 })
    })

    it('getRecommendedIndexHint 在无建议时返回 null', () => {
      expect(new QueryBuilder({ from: 'agents' }).getRecommendedIndexHint()).toBeNull()
    })

    it('getRecommendedIndexHint 返回最高优先级建议对应的 USE INDEX', () => {
      const hint = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .getRecommendedIndexHint()
      expect(hint).toBe('USE INDEX (idx_agents_status)')
    })

    it('getRecommendedIndexHint 复合列时使用下划线拼接的索引名', () => {
      const hint = new QueryBuilder({ from: 'agents' })
        .where('status = ?', 'active')
        .where('type = ?', 'worker')
        .getRecommendedIndexHint()
      expect(hint).toBe('USE INDEX (idx_agents_status_type)')
    })
  })

  // -------------------------------------------------------------------------
  describe('构建缓存与 reset', () => {
    it('build 结果被缓存：未变更时返回相同 sql', () => {
      const builder = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
      const first = builder.build()
      const second = builder.build()
      expect(second.sql).toBe(first.sql)
      expect(second.params).toEqual(first.params)
    })

    it('缓存返回的 params 是副本，外部改动不影响内部', () => {
      const builder = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
      const built = builder.build()
      built.params.push('mutated')
      expect(builder.build().params).toEqual(['active'])
    })

    it('追加条件后缓存失效，SQL 随之更新', () => {
      const builder = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
      builder.build()
      builder.where('type = ?', 'worker')
      expect(builder.build().params).toEqual(['active', 'worker'])
    })

    it('reset 清空条件/排序/分页但保留 from 与 select，并清除索引提示', () => {
      const builder = new QueryBuilder({ from: 'agents', select: ['id'] })
      builder.where('a = ?', 1).orderBy('x', 'DESC').withIndexHint('USE INDEX (i)')
      builder.reset()

      const config = builder.getConfig()
      expect(config.from).toBe('agents')
      expect(config.select).toEqual(['id'])
      expect(config.conditions).toEqual([])
      expect(config.sort).toBeUndefined()
      expect(builder.build().sql).toBe('SELECT id FROM agents')
    })

    it('getConfig 返回浅拷贝，外部改动不影响内部配置', () => {
      const builder = new QueryBuilder({ from: 'agents' }).where('a = ?', 1)
      const config = builder.getConfig()
      config.conditions = []
      expect(builder.getConfig().conditions).toHaveLength(1)
    })
  })

  // -------------------------------------------------------------------------
  describe('execute 与缓存统计', () => {
    it('execute 调用 prepare + all，并把参数透传', () => {
      const db = createFakeDb([{ id: 1 }])
      const rows = buildQuery('agents')
        .where('status = ?', 'active')
        .execute(db)

      expect(rows).toEqual([{ id: 1 }])
      expect(db.prepareMock).toHaveBeenCalledTimes(1)
      expect(db.calls[0]).toEqual(['active'])
    })

    it('启用缓存后第二次 execute 命中缓存，不再调用 db', () => {
      const db = createFakeDb([{ id: 1 }])
      const builder = buildQuery('agents').where('status = ?', 'active')
      builder.setCacheConfig({ enabled: true, ttl: 60_000 })

      builder.execute(db)
      builder.execute(db)

      expect(db.prepareMock).toHaveBeenCalledTimes(1)
      const stats = QueryBuilder.getCacheStats()
      expect(stats.hits).toBe(1)
      expect(stats.misses).toBe(1)
    })

    it('缓存键包含参数值：不同值不串缓存（T1030 修复）', () => {
      const db = createFakeDb([{ id: 1 }])
      const first = buildQuery('agents').where('status = ?', 'active')
      first.setCacheConfig({ enabled: true, ttl: 60_000 })
      first.execute(db)

      const second = buildQuery('agents').where('status = ?', 'inactive')
      second.setCacheConfig({ enabled: true, ttl: 60_000 })
      second.execute(db)

      // 值不同 → 缓存键不同 → 第二次必须重新查库（同 SQL 文本、同一 db，
      // 预编译语句可复用，故 prepare 仍只调一次，但 stmt.all 应调两次）
      expect(db.prepareMock).toHaveBeenCalledTimes(1)
      expect(db.calls).toHaveLength(2)
      expect(db.calls[0]).toEqual(['active'])
      expect(db.calls[1]).toEqual(['inactive'])
    })

    it('预编译语句按 db 实例隔离：换 db 不复用别的 db 的语句（T1030）', () => {
      const db1 = createFakeDb([{ id: 1 }])
      const db2 = createFakeDb([{ id: 2 }])
      buildQuery('agents').where('status = ?', 'active').execute(db1)
      buildQuery('agents').where('status = ?', 'active').execute(db2)

      // 同一条 SQL 在两个 db 上各 prepare 一次，互不复用
      expect(db1.prepareMock).toHaveBeenCalledTimes(1)
      expect(db2.prepareMock).toHaveBeenCalledTimes(1)
    })

    it('缓存过期后重新查库（但预编译语句被复用，prepare 不再调用）', () => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-12-14T00:00:00.000Z'))
      const db = createFakeDb([{ id: 1 }])
      const builder = buildQuery('agents').where('status = ?', 'active')
      builder.setCacheConfig({ enabled: true, ttl: 1000 })

      builder.execute(db)
      vi.setSystemTime(new Date('2026-12-14T00:00:02.000Z'))
      builder.execute(db)

      // 结果缓存过期 → 重新执行查询
      expect(db.calls).toHaveLength(2)
      // 但预编译语句缓存按 SQL 文本缓存 → prepare 只调用一次（现状怪癖）
      expect(db.prepareMock).toHaveBeenCalledTimes(1)
    })

    it('clearGlobalCache 复位统计', () => {
      QueryBuilder.clearGlobalCache()
      expect(QueryBuilder.getCacheStats()).toEqual({
        size: 0,
        hits: 0,
        misses: 0,
        hitRate: 0,
      })
    })

    it('getCacheStats 暴露结果缓存与预编译语句缓存大小', () => {
      clearAllCaches()
      const db = createFakeDb([])
      const builder = buildQuery('agents').where('status = ?', 'active')
      builder.setCacheConfig({ enabled: true })
      builder.execute(db)

      const stats = getCacheStats()
      expect(stats.queryCache.size).toBe(1)
      expect(stats.preparedStatementCache.size).toBe(1)
    })

    it('未启用结果缓存时全局结果缓存保持为空（现状：execute 不写入结果缓存）', () => {
      clearAllCaches()
      const db = createFakeDb([])
      buildQuery('agents').where('status = ?', 'active').execute(db)

      const stats = getCacheStats()
      expect(stats.queryCache.size).toBe(0)
      expect(stats.preparedStatementCache.size).toBe(1)
    })
  })

  // -------------------------------------------------------------------------
  describe('buildWhereQuery / executeQuery 快捷函数', () => {
    it('buildWhereQuery 应用过滤、排序与分页', () => {
      const { sql, params } = buildWhereQuery(
        'agents',
        { status: 'active' },
        { limit: 10, orderBy: 'created_at' }
      )

      expect(sql).toContain('WHERE status = ?')
      expect(sql).toContain('ORDER BY created_at DESC')
      expect(sql).toContain('LIMIT ?')
      expect(params).toEqual(['active', 10])
    })

    it('buildWhereQuery 缺省排序方向为 DESC', () => {
      const { sql } = buildWhereQuery('agents', {}, { orderBy: 'created_at' })
      expect(sql).toContain('ORDER BY created_at DESC')
    })

    it('buildWhereQuery 无 filters 时不产生 WHERE', () => {
      const { sql, params } = buildWhereQuery('agents', {})
      expect(sql).not.toContain('WHERE')
      expect(params).toEqual([])
    })

    it('buildWhereQuery 支持字段前缀', () => {
      const { sql } = buildWhereQuery('agents', { status: 'active' }, { prefix: 'agents.' })
      expect(sql).toContain('WHERE agents.status = ?')
    })

    it('executeQuery 走同样的拼装逻辑并返回行', () => {
      const db = createFakeDb([{ id: 1 }])
      const rows = executeQuery(db, 'agents', { status: 'active' }, { limit: 5 })
      expect(rows).toEqual([{ id: 1 }])
      expect(db.sqls[0]).toContain('WHERE status = ?')
      expect(db.calls[0]).toEqual(['active', 5])
    })
  })

  // -------------------------------------------------------------------------
  describe('批量操作', () => {
    it('batchInsert 生成 INSERT 语句并逐行执行', () => {
      const db = createFakeDb([])
      const result = batchInsert(db, 'agents', [
        { id: 1, name: 'a' },
        { id: 2, name: 'b' },
      ])

      expect(db.sqls[0]).toBe('INSERT INTO agents (id, name) VALUES (?, ?)')
      expect(db.calls).toEqual([
        [1, 'a'],
        [2, 'b'],
      ])
      expect(result).toEqual({
        successCount: 2,
        failureCount: 0,
        failedIndices: [],
        errors: [],
      })
    })

    it('batchInsert 空数组直接返回零结果（不 prepare）', () => {
      const db = createFakeDb([])
      const result = batchInsert(db, 'agents', [])
      expect(db.prepareMock).not.toHaveBeenCalled()
      expect(result.successCount).toBe(0)
      expect(result.failureCount).toBe(0)
    })

    it('batchInsert 单行失败只记该行失败索引', () => {
      let call = 0
      const prepare = vi.fn(() => ({
        run: (..._params: unknown[]) => {
          call += 1
          if (call === 2) throw new Error('row failed')
          return { changes: 1 }
        },
      }))
      const db = { prepare }

      const result = batchInsert(db, 'agents', [
        { id: 1 },
        { id: 2 },
        { id: 3 },
      ])

      expect(result.successCount).toBe(2)
      expect(result.failureCount).toBe(1)
      expect(result.failedIndices).toEqual([1])
      expect(result.errors[0].message).toBe('row failed')
    })

    it('batchInsert prepare 失败时全部行计为失败', () => {
      const db = {
        prepare: vi.fn(() => {
          throw new Error('prepare boom')
        }),
      }

      const result = batchInsert(db, 'agents', [{ id: 1 }, { id: 2 }])
      expect(result.successCount).toBe(0)
      expect(result.failureCount).toBe(2)
      expect(result.failedIndices).toEqual([0, 1])
      expect(result.errors).toHaveLength(2)
    })

    it('batchUpdate 排除条件列，SET 值在前 WHERE 值在后', () => {
      const db = createFakeDb([])
      const result = batchUpdate(
        db,
        'agents',
        [{ id: 1, status: 'active', name: 'x' }],
        ['id']
      )

      expect(db.sqls[0]).toBe('UPDATE agents SET status = ?, name = ? WHERE id = ?')
      expect(db.calls[0]).toEqual(['active', 'x', 1])
      expect(result.successCount).toBe(1)
    })

    it('batchUpdate 条件列覆盖全部列时直接返回空结果', () => {
      const db = createFakeDb([])
      const result = batchUpdate(db, 'agents', [{ id: 1 }], ['id'])
      expect(db.prepareMock).not.toHaveBeenCalled()
      expect(result.successCount).toBe(0)
      expect(result.failureCount).toBe(0)
    })

    it('batchDelete 生成 DELETE 语句并绑定条件值', () => {
      const db = createFakeDb([])
      const result = batchDelete(db, 'agents', [{ id: 1, kind: 'x' }], ['id', 'kind'])

      expect(db.sqls[0]).toBe('DELETE FROM agents WHERE id = ? AND kind = ?')
      expect(db.calls[0]).toEqual([1, 'x'])
      expect(result.successCount).toBe(1)
    })

    it('batchDelete 空数组直接返回零结果', () => {
      const db = createFakeDb([])
      const result = batchDelete(db, 'agents', [], ['id'])
      expect(db.prepareMock).not.toHaveBeenCalled()
      expect(result.successCount).toBe(0)
    })
  })

  // -------------------------------------------------------------------------
  describe('方言差异（现状：无方言抽象，统一 SQLite 风格占位符）', () => {
    it('参数占位符固定为 ?，不随方言变化', () => {
      const { sql } = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a').build()
      expect(sql).toContain('?')
      expect(sql).not.toContain('$1')
    })

    it('分页使用 LIMIT ? / OFFSET ?（SQLite/Postgres 风格，非 MySQL LIMIT n,m）', () => {
      const { sql } = new QueryBuilder({ from: 'agents' }).paginate(10, 20).build()
      expect(sql).toContain('LIMIT ? OFFSET ?')
      expect(sql).not.toContain('LIMIT 10,20')
    })

    it('索引提示原样插入（MySQL 专属语法被直接透传）', () => {
      const { sql } = new QueryBuilder({ from: 'agents' })
        .withIndexHint('FORCE INDEX (idx_status)')
        .build()
      expect(sql).toContain('FORCE INDEX (idx_status)')
    })
  })
})
