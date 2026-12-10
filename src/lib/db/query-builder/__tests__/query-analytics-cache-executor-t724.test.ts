/**
 * T724 query-analytics / query-cache / query-executor 系统覆盖
 * 仅 mock DB 边界（prepare/all/run）与计时器；suggestIndexes/parseColumnName/_getCacheKey 真跑。
 * 不触碰 query-builder.ts 本体逻辑（仅经其公开 API 构造配置）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { QueryBuilder } from '../query-builder'
import { PreparedStatementCache, getCacheStats, clearAllCaches } from '../query-cache'
import { executeQuery, batchInsert, batchUpdate, batchDelete } from '../query-executor'
import '../query-executor'
import '../query-analytics'
import '../query-cache'

function makeDb(rows: unknown[] = []) {
  const all = vi.fn((..._p: unknown[]) => rows)
  const run = vi.fn(() => ({ changes: 2 }))
  const prepare = vi.fn((_sql: string) => ({ all, run }))
  return { db: { prepare }, all, run, prepare }
}
function execBuilder(db: unknown, cfg?: Parameters<QueryBuilder['setCacheConfig']>[0]) {
  const b = new QueryBuilder({ from: 'agents' })
  if (cfg) b.setCacheConfig(cfg)
  return b.execute(db as never)
}

beforeEach(() => { clearAllCaches() })
afterEach(() => { clearAllCaches(); vi.restoreAllMocks() })

describe('T724 suggestIndexes-parseColumnName', () => {
  it('1 ORDER BY 纯列名 DESC 生成 75 建议且 SQL 含 _order 与 DESC', () => {
    const s = new QueryBuilder({ from: 'agents' }).orderBy('created_at', 'DESC').suggestIndexes()
    const o = s.find(x => x.reason.includes('ORDER BY'))
    expect(o).toMatchObject({ table: 'agents', columns: ['created_at'], type: 'index', priority: 75 })
    expect(o!.createSql).toBe('CREATE INDEX idx_agents_created_at_order ON agents (created_at DESC);')
  })
  it('2 ORDER BY 默认 ASC', () => {
    const o = new QueryBuilder({ from: 'agents' }).orderBy('id').suggestIndexes().find(x => x.reason.includes('ORDER BY'))
    expect(o!.createSql).toContain('(id ASC)')
  })
  it('3 ORDER BY 带表前缀纯列名解析出表', () => {
    const o = new QueryBuilder({ from: 'agents' }).orderBy('wallets.balance', 'DESC').suggestIndexes().find(x => x.reason.includes('ORDER BY'))
    expect(o!.table).toBe('wallets'); expect(o!.columns).toEqual(['balance'])
  })
  it('4 ORDER BY 列名带 ASC 后缀文本仍解析', () => {
    const o = new QueryBuilder({ from: 'agents' }).orderBy('created_at ASC').suggestIndexes().find(x => x.reason.includes('ORDER BY'))
    expect(o!.columns).toEqual(['created_at'])
  })
  it('5 WHERE >= 运算符解析列名', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('score >= ?', 10).suggestIndexes()
    expect(s[0]).toMatchObject({ table: 'agents', columns: ['score'], priority: 90 })
  })
  it('6 WHERE != 运算符解析列名', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('status != ?', 'x').suggestIndexes()
    expect(s[0].columns).toEqual(['status'])
  })
  it('7 WHERE 带表前缀条件按限定表分组（与 from 不同表）', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('wallets.balance > ?', 5).suggestIndexes()
    expect(s[0].table).toBe('wallets'); expect(s[0].columns).toEqual(['balance'])
  })
  it('8 同列重复条件去重为单列索引', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a').where('status = ?', 'b').suggestIndexes()
    const w = s.filter(x => x.reason.startsWith('WHERE'))
    expect(w).toHaveLength(1); expect(w[0].columns).toEqual(['status']); expect(w[0].type).toBe('index')
  })
  it('9 两列 WHERE 生成复合索引且 createSql 正确', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a').where('type = ?', 'w').suggestIndexes()
    const c = s.find(x => x.type === 'composite' && x.priority === 85)!
    expect(c.createSql).toBe('CREATE INDEX idx_agents_status_type ON agents (status, type);')
    expect(c.reason).toContain('status, type')
  })
  it('10 不同片段（无运算符无纯列名形态）不产生 WHERE 建议', () => {
    // 'status IS NOT NULL' 无 =<>! 且非纯列名 → parseColumnName 返回 null
    const s = new QueryBuilder({ from: 'agents' }).where('status IS NOT NULL', null).suggestIndexes()
    expect(s.filter(x => x.reason.startsWith('WHERE'))).toHaveLength(0)
  })
  it('11 混合可解析与不可解析条件：仅可解析列进建议', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a').where('deleted_at IS NOT NULL', null).suggestIndexes()
    const w = s.filter(x => x.reason.startsWith('WHERE'))
    expect(w).toHaveLength(1); expect(w[0].columns).toEqual(['status'])
  })
  it('12 无 from 条件时 getRecommendedIndexHint 为 null 且 suggestIndexes 空', () => {
    const b = new QueryBuilder({ from: 'agents' })
    expect(b.suggestIndexes()).toEqual([]); expect(b.getRecommendedIndexHint()).toBeNull()
  })
})

describe('T724 suggestIndexes-GROUP BY / JOIN', () => {
  it('13 GROUP BY 单列纯列名生成 70 复合型建议（type 恒 composite）', () => {
    const g = new QueryBuilder({ from: 'agents' }).groupBy(['status']).suggestIndexes().find(x => x.reason.includes('GROUP BY'))!
    expect(g).toMatchObject({ table: 'agents', columns: ['status'], type: 'composite', priority: 70 })
    expect(g.createSql).toBe('CREATE INDEX idx_agents_group_status ON agents (status);')
  })
  it('14 GROUP BY 限定列（带点）被过滤 —— 记录为真实 bug 的当前行为', () => {
    // BUG-T724-1: query-analytics.ts:206 filter(!includes('.')) 把 agents.status 整列丢弃
    const s = new QueryBuilder({ from: 'agents' }).groupBy(['agents.status', 'type']).suggestIndexes()
    const g = s.find(x => x.reason.includes('GROUP BY'))!
    expect(g.columns).toEqual(['type']) // 期望应为 ['status','type']（见报告）
  })
  it('15 GROUP BY 全为限定列时不生成 GROUP BY 建议', () => {
    const s = new QueryBuilder({ from: 'agents' }).groupBy(['agents.status']).suggestIndexes()
    expect(s.find(x => x.reason.includes('GROUP BY'))).toBeUndefined()
  })
  it('16 JOIN 无别名：用原表名收集 ON 列生成 95 建议', () => {
    const s = new QueryBuilder({ from: 'agents' }).innerJoin('tasks', 'agents.id = tasks.agent_id').suggestIndexes()
    const j = s.find(x => x.priority === 95)!
    expect(j.table).toBe('tasks'); expect(j.columns).toEqual(['agent_id'])
    expect(j.createSql).toContain('idx_tasks_join_agent_id')
  })
  it('17 JOIN 别名且 ON 用别名限定列', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .innerJoin('wallets', 'agents.id = wallets.agent_id', 'w')
      .suggestIndexes()
    // 表名取别名，ON 里原表名 wallets 也被收集（修复后行为）
    const j = s.find(x => x.priority === 95)!
    expect(j.table).toBe('w').valueOf; expect(j.table).toBe('w'); expect(j.columns).toEqual(['agent_id'])
  })
  it('18 JOIN ON 条件无限定列时不生成 95 建议', () => {
    const s = new QueryBuilder({ from: 'agents' }).innerJoin('tasks', '1 = 1').suggestIndexes()
    expect(s.find(x => x.priority === 95)).toBeUndefined()
  })
  it('19 优先级全序：JOIN95 > WHERE单90 > WHERE复合85 > ORDER75 > GROUP70', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a').where('type = ?', 'w')
      .innerJoin('tasks', 'agents.id = tasks.agent_id')
      .groupBy(['status']).orderBy('created_at')
    const pri = b.suggestIndexes().map(x => x.priority)
    expect(pri).toEqual([95, 85, 75, 70]) // 两列 WHERE 为复合85条，无单列90条
    expect([...pri].sort((a, bb) => bb - a)).toEqual(pri)
  })
  it('20 getRecommendedIndexHint 复合最高建议拼接下划线', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a').where('type = ?', 'w')
    expect(b.getRecommendedIndexHint()).toBe('USE INDEX (idx_agents_status_type)')
  })
  it('21 getRecommendedIndexHint JOIN 最高优先级用表名而非 join 索引名 —— 记录 bug 的当前行为', () => {
    // BUG-T724-2: createSql 为 idx_w_join_agent_id，但 hint 拼成 idx_w_agent_id，与真实索引名不一致
    const b = new QueryBuilder({ from: 'agents' }).innerJoin('wallets', 'agents.id = wallets.agent_id', 'w')
    expect(b.getRecommendedIndexHint()).toBe('USE INDEX (idx_w_agent_id)')
  })
  it('22 withIndexHint/removeIndexHint 链式返回 this 并影响 _getCacheKey', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a')
    const k1 = (b as never as { _getCacheKey(): string })._getCacheKey()
    expect(b.withIndexHint('USE INDEX (idx_x)')).toBe(b)
    const k2 = (b as never as { _getCacheKey(): string })._getCacheKey()
    expect(k2).not.toBe(k1); expect(k2).toContain('idx_x')
    expect(b.removeIndexHint()).toBe(b)
    expect((b as never as { _getCacheKey(): string })._getCacheKey()).toBe(k1)
  })
})

describe('T724 query-cache', () => {
  it('23 _getCacheKey 同条件同值相同', () => {
    const mk = () => new QueryBuilder({ from: 'agents' }).where('status = ?', 'a')
    const k = (x: QueryBuilder) => (x as never as { _getCacheKey(): string })._getCacheKey()
    expect(k(mk())).toBe(k(mk()))
  })
  it('24 _getCacheKey 不同值不同键（防串味）', () => {
    const k = (v: string) => (new QueryBuilder({ from: 'agents' }).where('status = ?', v) as never as { _getCacheKey(): string })._getCacheKey()
    expect(k('active')).not.toBe(k('inactive'))
  })
  it('25 _getCacheKey 数值与字符串值可区分', () => {
    const k = (v: unknown) => (new QueryBuilder({ from: 'agents' }).where('id = ?', v) as never as { _getCacheKey(): string })._getCacheKey()
    expect(k(1)).not.toBe(k('1'))
  })
  it('26 _getCacheKey 排序/分页/select 变化产生不同键', () => {
    const k = (b: QueryBuilder) => (b as never as { _getCacheKey(): string })._getCacheKey()
    const base = k(new QueryBuilder({ from: 'agents' }))
    expect(k(new QueryBuilder({ from: 'agents' }).orderBy('id', 'DESC'))).not.toBe(base)
    expect(k(new QueryBuilder({ from: 'agents' }).paginate(10, 20))).not.toBe(base)
    expect(k(new QueryBuilder({ from: 'agents' }).select(['id']))).not.toBe(base)
  })
  it('27 _getCacheKey having 值参与键', () => {
    const k = (v: number) => (new QueryBuilder({ from: 'agents' }).groupBy(['status']).having('COUNT(*) > ?', v) as never as { _getCacheKey(): string })._getCacheKey()
    expect(k(1)).not.toBe(k(2))
  })
  it('28 TTL 内命中、过期失效后重查（假计时器）', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    try {
      const { db, all } = makeDb([{ id: 1 }])
      const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true, ttl: 1000 })
      b.execute(db as never); vi.advanceTimersByTime(500); b.execute(db as never)
      expect(all).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(600); b.execute(db as never)
      expect(all).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })
  it('29 hits/misses 计数随命中与未命中变化', () => {
    const { db } = makeDb([])
    const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true })
    const s0 = getCacheStats().queryCache as { hits: number; misses: number }
    b.execute(db as never); b.execute(db as never)
    const s1 = getCacheStats().queryCache as { hits: number; misses: number }
    expect(s1.hits).toBe(s0.hits + 1); expect(s1.misses).toBe(s0.misses + 1)
  })
  it('30 clearAllCaches 清空查询缓存与预编译缓存', () => {
    const { db, all } = makeDb([])
    const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true })
    b.execute(db as never)
    expect(getCacheStats().preparedStatementCache.size).toBeGreaterThan(0)
    clearAllCaches()
    expect(getCacheStats().preparedStatementCache.size).toBe(0)
    b.execute(db as never); expect(all).toHaveBeenCalledTimes(2)
  })
  it('31 PreparedStatementCache 单例、未命中 null、set 后 get 同对象、useCount 递增不可见但对象一致', () => {
    const c = PreparedStatementCache.getInstance()
    expect(PreparedStatementCache.getInstance()).toBe(c)
    const { db } = makeDb()
    expect(c.get(db, 'SELECT 1')).toBeNull()
    const stmt = { all: vi.fn(() => []) }
    c.set(db, 'SELECT 1', stmt as never)
    expect(c.get(db, 'SELECT 1')).toBe(stmt)
    expect(c.getSize()).toBe(1); c.clear(); expect(c.getSize()).toBe(0)
  })
  it('32 PreparedStatementCache 超 MAX_SIZE 不超限 —— BUG-T724-3 同毫秒淘汰选错受害者', () => {
    // BUG-T724-3: query-cache.ts:88 `entry.lastUsed <= oldestTime` 在同毫秒下末位条目胜出，
    // 淘汰的是最新插入而非最旧；S0 长期残留、新写入被反复淘汰（size 仍受上限约束）。
    const c = PreparedStatementCache.getInstance(); const { db } = makeDb()
    const first = { all: vi.fn(() => []) }
    c.set(db, 'S0', first as never)
    for (let i = 1; i <= 105; i++) c.set(db, `S${i}`, { all: vi.fn(() => []) } as never)
    expect(c.getSize()).toBeLessThanOrEqual(100)
    expect(c.get(db, 'S0')).not.toBeNull() // 期望 null（最旧淘汰）——当前实际残留，见报告
  })
  it('33 execute useCache=false 显式参数覆盖启用配置且不写缓存', () => {
    const { db, all } = makeDb([])
    const b = new QueryBuilder({ from: 'agents' }); b.setCacheConfig({ enabled: true })
    b.execute(db as never, false); b.execute(db as never, false)
    expect(all).toHaveBeenCalledTimes(2)
  })
  it('34 execute useCache=true 在默认禁用配置下仍命中缓存', () => {
    const { db, all } = makeDb([{ id: 9 }])
    const b = new QueryBuilder({ from: 'agents' })
    b.execute(db as never, true); b.execute(db as never, true)
    expect(all).toHaveBeenCalledTimes(1)
  })
  it('35 全局查询缓存超 maxSize —— BUG-T724-4 同毫秒淘汰选错受害者', () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date())
    try {
      const { db, all } = makeDb([])
      for (let i = 0; i < 5; i++) {
        const b = new QueryBuilder({ from: 'agents' }).where('id = ?', i)
        b.setCacheConfig({ enabled: true, maxSize: 2 })
        b.execute(db as never)
      }
      // 仅最后两个键应可命中
      const before = all.mock.calls.length
      const last = new QueryBuilder({ from: 'agents' }).where('id = ?', 4); last.setCacheConfig({ enabled: true, maxSize: 2 })
      last.execute(db as never)
      expect(all).toHaveBeenCalledTimes(before) // 命中，未新增执行
      const first = new QueryBuilder({ from: 'agents' }).where('id = ?', 0); first.setCacheConfig({ enabled: true, maxSize: 2 })
      first.execute(db as never)
      expect(all).toHaveBeenCalledTimes(before) // BUG-T724-4: 期望 before+1（最旧淘汰），实际最旧仍命中
    } finally { vi.useRealTimers() }
  })
})

describe('T724 query-executor-batch', () => {
  it('36 executeQuery prefix/orderBy/select/limit 组合参数透传', () => {
    const { db, all } = makeDb([])
    executeQuery(db as never, 'agents', { status: 'active' }, { prefix: 'agents.', limit: 2, orderBy: 'id', sortOrder: 'ASC', select: ['id'] })
    expect(all).toHaveBeenCalled()
    const args = (all as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(args[0]).toBe('active'); expect(args).toContain(2)
  })
  it('37 batchInsert 列顺序取首行 + 占位符正确', () => {
    const { db, run, prepare } = makeDb()
    const r = batchInsert(db as never, 't', [{ a: 1, b: 2 }, { a: 3, b: 4 }])
    expect(r).toMatchObject({ successCount: 2, failureCount: 0 })
    expect(prepare).toHaveBeenCalledWith('INSERT INTO t (a, b) VALUES (?, ?)')
    expect(run).toHaveBeenCalledWith(3, 4)
  })
  it('38 batchInsert 中途失败收集 failedIndices', () => {
    const run = vi.fn((v: unknown) => { if (v === 2) throw new Error('dup'); return { changes: 1 } })
    const db = { prepare: vi.fn(() => ({ run })) }
    const r = batchInsert(db as never, 't', [{ a: 1 }, { a: 2 }, { a: 3 }])
    expect(r.successCount).toBe(2); expect(r.failureCount).toBe(1); expect(r.failedIndices).toEqual([1])
    expect((r.errors[0] as Error).message).toBe('dup')
  })
  it('39 batchUpdate 无可更新列（全为条件列）短路返回零且不 prepare', () => {
    const { db, prepare } = makeDb()
    const r = batchUpdate(db as never, 't', [{ id: 1 }], ['id'])
    expect(r).toEqual({ successCount: 0, failureCount: 0, failedIndices: [], errors: [] })
    expect(prepare).not.toHaveBeenCalled()
  })
  it('40 batchUpdate 多条件列 AND 拼接与参数顺序（更新值在前条件在后）', () => {
    const { db, run, prepare } = makeDb()
    batchUpdate(db as never, 't', [{ id: 1, tenant: 7, name: 'x' }], ['id', 'tenant'])
    expect(prepare).toHaveBeenCalledWith('UPDATE t SET name = ? WHERE id = ? AND tenant = ?')
    expect(run).toHaveBeenCalledWith('x', 1, 7)
  })
  it('41 batchDelete 中途失败与 prepare 失败两级降级', () => {
    const run = vi.fn((v: unknown) => { if (v === 2) throw new Error('locked'); return { changes: 1 } })
    const r1 = batchDelete({ prepare: vi.fn(() => ({ run })) } as never, 't', [{ id: 1 }, { id: 2 }], ['id'])
    expect(r1).toMatchObject({ successCount: 1, failureCount: 1 }); expect(r1.failedIndices).toEqual([1])
    const r2 = batchDelete({ prepare: vi.fn(() => { throw new Error('no table') }) } as never, 't', [{ id: 1 }, { id: 2 }], ['id'])
    expect(r2.failureCount).toBe(2); expect(r2.failedIndices).toEqual([0, 1]); expect(r2.errors).toHaveLength(2)
  })
  it('42 getCacheStats 结构含 queryCache 与 preparedStatementCache.size', () => {
    execBuilder(makeDb().db, { enabled: true })
    const s = getCacheStats()
    expect(s.queryCache).toBeTypeOf('object')
    expect(s.preparedStatementCache.size).toBeGreaterThanOrEqual(1)
  })
})
