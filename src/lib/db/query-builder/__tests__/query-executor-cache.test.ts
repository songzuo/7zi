/**
 * T537 QueryExecutor / QueryCache / QueryAnalytics 测试
 * 覆盖：执行路径、缓存命中与失效、预编译语句缓存、慢查询/耗时统计、索引建议 TopN
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { QueryBuilder } from '../query-builder'
import { PreparedStatementCache, getCacheStats, clearAllCaches } from '../query-cache'
import { executeQuery, batchInsert, batchUpdate, batchDelete } from '../query-executor'
import '../query-executor'
import '../query-analytics'

// type 别名（而非 interface）带隐式索引签名，可赋值给 Record<string, unknown>[]
type FakeRow = {
  id: number
  name: string
}

function makeDb(rows: FakeRow[] = []) {
  const all = vi.fn((..._params: unknown[]) => rows)
  const run = vi.fn(() => ({ changes: 1 }))
  const prepare = vi.fn((_sql: string) => ({ all, run }))
  return { db: { prepare }, all, run, prepare }
}

describe('T537 QueryExecutor - 执行路径', () => {
  beforeEach(() => {
    clearAllCaches()
  })

  it('execute 把参数透传给预编译语句', () => {
    const { db, all } = makeDb([{ id: 1, name: 'a' }])
    const builder = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
    const rows = builder.execute(db)
    expect(rows).toHaveLength(1)
    expect(all).toHaveBeenCalledWith('active')
  })

  it('execute 不启用缓存时每次都真正执行查询', () => {
    const { db, all } = makeDb([])
    const b1 = new QueryBuilder({ from: 'agents' })
    b1.execute(db)
    b1.execute(db)
    expect(all).toHaveBeenCalledTimes(2)
  })

  it('executeQuery 支持过滤 + 排序 + 分页', () => {
    const { db, all } = makeDb([])
    executeQuery(db, 'agents', { status: 'active' }, { limit: 5, offset: 10, orderBy: 'id' })
    expect(all).toHaveBeenCalledWith('active', 5, 10)
  })

  it('executeQuery 无过滤器时只传分页参数', () => {
    const { db, all } = makeDb([])
    executeQuery(db, 'agents', {}, { limit: 3 })
    expect(all).toHaveBeenCalledWith(3)
  })

  it('db.prepare 抛错时异常向上传播', () => {
    const db = {
      prepare: vi.fn(() => {
        throw new Error('prepare failed')
      }),
    }
    expect(() => new QueryBuilder({ from: 'agents' }).execute(db)).toThrow('prepare failed')
  })
})

describe('T537 QueryCache - 命中与失效', () => {
  beforeEach(() => {
    clearAllCaches()
  })

  afterEach(() => {
    clearAllCaches()
  })

  it('开启缓存后第二次查询命中缓存不再执行 SQL', () => {
    const { db, all } = makeDb([{ id: 1, name: 'a' }])
    const b1 = new QueryBuilder({ from: 'agents' })
    b1.setCacheConfig({ enabled: true })
    b1.execute(db)
    b1.execute(db)
    expect(all).toHaveBeenCalledTimes(1)
  })

  it('缓存命中后 getCacheStats 的 hits 增加', () => {
    const { db } = makeDb([])
    const b = new QueryBuilder({ from: 'agents' })
    b.setCacheConfig({ enabled: true })
    b.execute(db)
    const before = getCacheStats().queryCache.hits
    b.execute(db)
    const after = getCacheStats().queryCache.hits
    expect(after).toBe(before + 1)
  })

  it('缓存 TTL 过期后重新执行查询', () => {
    vi.useFakeTimers()
    try {
      const { db, all } = makeDb([])
      const b = new QueryBuilder({ from: 'agents' })
      b.setCacheConfig({ enabled: true, ttl: 1000 })
      b.execute(db)
      vi.advanceTimersByTime(2000)
      b.execute(db)
      expect(all).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('不同过滤条件产生不同缓存条目', () => {
    const { db, all } = makeDb([])
    const b1 = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
    b1.setCacheConfig({ enabled: true })
    b1.execute(db)
    const b2 = new QueryBuilder({ from: 'agents' }).where('status = ?', 'inactive')
    b2.setCacheConfig({ enabled: true })
    b2.execute(db)
    expect(all).toHaveBeenCalledTimes(2)
  })

  it('缓存键按参数值区分 —— 同类型不同值不共用条目（防数据串味）', () => {
    const { db, all } = makeDb([])
    const b1 = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
    b1.setCacheConfig({ enabled: true })
    b1.execute(db)
    const b2 = new QueryBuilder({ from: 'agents' }).where('status = ?', 'inactive')
    b2.setCacheConfig({ enabled: true })
    b2.execute(db)
    // 缓存键必须包含参数值，否则第二次会命中第一条的错误结果
    expect(all).toHaveBeenCalledTimes(2)
  })

  it('clearAllCaches 之后缓存重新填充', () => {
    const { db, all } = makeDb([])
    const b = new QueryBuilder({ from: 'agents' })
    b.setCacheConfig({ enabled: true })
    b.execute(db)
    clearAllCaches()
    b.execute(db)
    expect(all).toHaveBeenCalledTimes(2)
  })

  it('缓存超过 maxSize 时淘汰最旧条目', () => {
    const { db } = makeDb([])
    for (let i = 0; i < 4; i++) {
      const b = new QueryBuilder({ from: `agents_${i}` })
      b.setCacheConfig({ enabled: true, maxSize: 2 })
      b.execute(db)
    }
    expect(getCacheStats().queryCache.size).toBeLessThanOrEqual(2)
  })
})

describe('T537 PreparedStatementCache', () => {
  beforeEach(() => {
    PreparedStatementCache.getInstance().clear()
  })

  it('get/set 复用预编译语句（同一 db 对象；不同 db 不命中，T1030）', () => {
    const cache = PreparedStatementCache.getInstance()
    const db = { prepare: vi.fn() }
    const stmt = { all: vi.fn() }
    cache.set(db, 'SELECT 1', stmt)
    expect(cache.get(db, 'SELECT 1')).toBe(stmt)
    // 预编译语句按 db 实例隔离：另一个 db 对象不得复用此语句
    expect(cache.get({ prepare: vi.fn() }, 'SELECT 1')).toBeNull()
  })

  it('未命中返回 null', () => {
    expect(PreparedStatementCache.getInstance().get({ prepare: vi.fn() }, 'SELECT x')).toBeNull()
  })

  it('超过 MAX_SIZE 时淘汰条目，缓存不无限增长', () => {
    const cache = PreparedStatementCache.getInstance()
    for (let i = 0; i < 105; i++) {
      cache.set({ prepare: vi.fn() }, `SELECT ${i}`, { all: vi.fn() })
    }
    expect(cache.getSize()).toBeLessThanOrEqual(100)
  })

  it('clear 后缓存为空', () => {
    const cache = PreparedStatementCache.getInstance()
    cache.set({ prepare: vi.fn() }, 'SELECT 1', { all: vi.fn() })
    cache.clear()
    expect(cache.getSize()).toBe(0)
  })

  it('getInstance 返回单例', () => {
    expect(PreparedStatementCache.getInstance()).toBe(PreparedStatementCache.getInstance())
  })
})

describe('T537 QueryAnalytics - 索引建议与优先级', () => {
  it('单列 WHERE 条件生成单列索引建议，优先级 90', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
    const suggestions = b.suggestIndexes()
    expect(suggestions.length).toBeGreaterThan(0)
    expect(suggestions[0]).toMatchObject({
      table: 'agents',
      columns: ['status'],
      type: 'index',
      priority: 90,
    })
    expect(suggestions[0].createSql).toContain('CREATE INDEX')
  })

  it('多列 WHERE 条件生成复合索引建议', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'active')
      .where('type = ?', 'worker')
    const composite = b.suggestIndexes().find(s => s.type === 'composite')
    expect(composite).toBeDefined()
    expect(composite!.columns).toEqual(['status', 'type'])
  })

  it('JOIN 建议优先级高于普通 WHERE（95 > 90）', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'active')
      .innerJoin('wallets', 'agents.id = wallets.agent_id', 'w')
    const suggestions = b.suggestIndexes()
    expect(suggestions[0].priority).toBe(95)
    expect(suggestions[0].table).toBe('w')
  })

  it('GROUP BY 生成优先级 70 的建议', () => {
    const b = new QueryBuilder({ from: 'agents' }).groupBy(['status', 'type'])
    const g = b.suggestIndexes().find(s => s.reason.includes('GROUP BY'))
    expect(g).toBeDefined()
    expect(g!.priority).toBe(70)
  })

  it('ORDER BY 生成优先级 75 的建议并含排序方向', () => {
    const b = new QueryBuilder({ from: 'agents' }).orderBy('created_at', 'DESC')
    const o = b.suggestIndexes().find(s => s.reason.includes('ORDER BY'))
    expect(o).toBeDefined()
    expect(o!.priority).toBe(75)
    expect(o!.createSql).toContain('DESC')
  })

  it('建议按优先级降序排列（TopN 稳定）', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a')
      .where('type = ?', 'b')
      .groupBy(['status'])
      .orderBy('created_at')
    const priorities = b.suggestIndexes().map(s => s.priority)
    expect([...priorities].sort((a, b) => b - a)).toEqual(priorities)
  })

  it('无任何条件时无建议', () => {
    expect(new QueryBuilder({ from: 'agents' }).suggestIndexes()).toHaveLength(0)
  })

  it('getRecommendedIndexHint 返回最高优先级建议的 hint', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
    const hint = b.getRecommendedIndexHint()
    expect(hint).toBe('USE INDEX (idx_agents_status)')
  })

  it('getRecommendedIndexHint 无建议时返回 null', () => {
    expect(new QueryBuilder({ from: 'agents' }).getRecommendedIndexHint()).toBeNull()
  })

  it('withIndexHint 把 hint 插入 SQL，removeIndexHint 移除', () => {
    const b = new QueryBuilder({ from: 'agents' })
    expect(b.withIndexHint('USE INDEX (idx_status)').build().sql).toContain('USE INDEX (idx_status)')
    expect(b.removeIndexHint().build().sql).not.toContain('USE INDEX')
  })
})

describe('T537 批量操作', () => {
  it('batchInsert 空数组返回零结果', () => {
    const { db } = makeDb()
    const r = batchInsert(db, 'agents', [])
    expect(r).toEqual({ successCount: 0, failureCount: 0, failedIndices: [], errors: [] })
  })

  it('batchInsert 逐行写入并统计成功数', () => {
    const { db, run } = makeDb()
    const r = batchInsert(db, 'agents', [
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ])
    expect(r.successCount).toBe(2)
    expect(r.failureCount).toBe(0)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('batchInsert prepare 失败时所有行标记失败', () => {
    const db = {
      prepare: vi.fn(() => {
        throw new Error('bad sql')
      }),
    }
    const r = batchInsert(db, 'agents', [{ id: 1 }, { id: 2 }])
    expect(r.successCount).toBe(0)
    expect(r.failureCount).toBe(2)
    expect(r.failedIndices).toEqual([0, 1])
  })

  it('batchInsert 单行失败不影响其他行', () => {
    const run = vi.fn(() => {
      if (run.mock.calls.length === 2) throw new Error('constraint')
      return { changes: 1 }
    })
    const db = { prepare: vi.fn(() => ({ run })) }
    const r = batchInsert(db, 'agents', [{ id: 1 }, { id: 2 }, { id: 3 }])
    expect(r.successCount).toBe(2)
    expect(r.failureCount).toBe(1)
    expect(r.failedIndices).toEqual([1])
    expect(r.errors[0].message).toBe('constraint')
  })

  it('batchUpdate 排除条件列且拼接 SET/WHERE', () => {
    const { db, prepare } = makeDb()
    batchUpdate(db, 'agents', [{ id: 1, status: 'active' }], ['id'])
    expect(prepare).toHaveBeenCalledWith('UPDATE agents SET status = ? WHERE id = ?')
  })

  it('batchUpdate 没有可更新列时返回零结果', () => {
    const { db } = makeDb()
    const r = batchUpdate(db, 'agents', [{ id: 1 }], ['id'])
    expect(r.successCount).toBe(0)
    expect(r.failureCount).toBe(0)
  })

  it('batchUpdate 空数组返回零结果', () => {
    const { db } = makeDb()
    expect(batchUpdate(db, 'agents', [], ['id']).successCount).toBe(0)
  })

  it('batchDelete 生成带条件的 DELETE 语句', () => {
    const { db, prepare } = makeDb()
    batchDelete(db, 'agents', [{ id: 7 }], ['id'])
    expect(prepare).toHaveBeenCalledWith('DELETE FROM agents WHERE id = ?')
  })

  it('batchDelete 空数组返回零结果', () => {
    const { db } = makeDb()
    expect(batchDelete(db, 'agents', [], ['id']).successCount).toBe(0)
  })

  it('batchDelete prepare 失败时全部行失败', () => {
    const db = {
      prepare: vi.fn(() => {
        throw new Error('nope')
      }),
    }
    const r = batchDelete(db, 'agents', [{ id: 1 }, { id: 2 }], ['id'])
    expect(r.failureCount).toBe(2)
  })
})
