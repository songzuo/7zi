/**
 * T850 — src/lib/db/query-builder/query-cache.ts 直测
 *
 * 分工：
 * - src/lib/db/__tests__/query-cache-modules.test.ts (T541)：测 query-cache-config /
 *   cache-key-generator / query-cache-init 三个相邻模块，不涉及本文件。
 * - src/lib/db/query-cache-layer.test.ts：测 QueryCacheManager / QueryCacheKeys
 *   (L1/L2 两级结果缓存)，与本文件的预编译语句缓存 + QueryBuilder 缓存键无关。
 * - 本文件：PreparedStatementCache 单例（get/set/clear/getSize/淘汰）+
 *   QueryBuilder.prototype._getCacheKey / setCacheConfig 挂载 + getCacheStats /
 *   clearAllCaches 组合导出。
 *
 * 桩点：仅桩底层 DB 通道——db.prepare（计数、返回可区分 stmt）；缓存逻辑真跑。
 * 时间：用 vi.spyOn(Date, 'now') 可控桩，禁止真实 sleep 断言正向结果。
 *
 * 已知现状/quirks（以工作区源码为准锁定）：
 * 1. DEFAULT_TTL=5min 字段存在但从未被读取——条目永不因 TTL 过期，get()
 *    不检查 lastUsed 与当前时间的差。锁定：TTL 过期后仍命中。
 * 2. MAX_SIZE=100 硬编码；set 满时先 evictOldest 再写入。evict 用 Infinity 初值
 *    + 严格 `<` 比较：同毫秒平局时保留最先遇到的条目（插入序最旧者被淘汰，
 *    T1030 修复 BUG-T724-3 的 `<=` 末位胜出误淘汰）。
 * 3. get(db, sql) / set(db, sql) 按 db 对象身份隔离（T1030）：同一 SQL 在不同
 *    db 上互不命中，避免跨连接复用别的 db 的预编译语句。缓存类本身从不调用
 *    db.prepare；null/undefined db 沿用旧无守卫语义，共用哨兵桶、不抛错。
 * 4. _getCacheKey 用 JSON.stringify(整个配置子集)：条件值进键（active≠inactive）、
 *    undefined 字段被 JSON 丢弃（键中不存在该字段，vs null 保留）。
 *    部署树旧版只放 typeof value → active 与 inactive 同键（数据串味缺陷）。
 * 5. set 同 key 覆盖：条目原样替换，useCount 重置为 1、lastUsed 刷新、size 不增。
 * 6. 淘汰按 lastUsed 最小者（LRU 近似，get 命中会刷新 lastUsed）；同毫秒多条时
 *    `<=` 使迭代中最后扫到的最老条目胜出（Map 插入序决定）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { QueryBuilder } from '../query-builder'
import { PreparedStatementCache, getCacheStats, clearAllCaches } from '../query-cache'

type Stmt = { all: (...p: unknown[]) => unknown[] }
const mkStmt = (tag: string): Stmt => ({ all: () => [tag] })
const mkDb = () => {
  const prepare = vi.fn((sql: string) => mkStmt(`prepared:${sql}`))
  return { prepare }
}

let cache: PreparedStatementCache
let sharedDb: ReturnType<typeof mkDb>
let nowSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  clearAllCaches()
  sharedDb = mkDb()
  cache = PreparedStatementCache.getInstance()
  nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
})
afterEach(() => {
  nowSpy.mockRestore()
  clearAllCaches()
})

const setNow = (t: number) => nowSpy.mockReturnValue(t)
const qb = () => new QueryBuilder({ from: 'agents' })

describe('PreparedStatementCache 单例与基础存取', () => {
  it('getInstance 恒返回同一实例', () => {
    expect(PreparedStatementCache.getInstance()).toBe(cache)
    expect(PreparedStatementCache.getInstance()).toBe(PreparedStatementCache.getInstance())
  })

  it('空缓存 getSize=0，未命中 get 返回 null', () => {
    expect(cache.getSize()).toBe(0)
    expect(cache.get(sharedDb, 'SELECT 1')).toBeNull()
  })

  it('set 后 get 命中并返回同一 stmt 对象引用', () => {
    const stmt = mkStmt('s1')
    cache.set(sharedDb, 'SELECT * FROM agents', stmt)
    expect(cache.get(sharedDb, 'SELECT * FROM agents')).toBe(stmt)
    expect(cache.getSize()).toBe(1)
  })

  it('不同 sql 互不干扰，各自命中各自 stmt', () => {
    const a = mkStmt('a'), b = mkStmt('b')
    cache.set(sharedDb, 'SELECT a', a)
    cache.set(sharedDb, 'SELECT b', b)
    expect(cache.get(sharedDb, 'SELECT a')).toBe(a)
    expect(cache.get(sharedDb, 'SELECT b')).toBe(b)
    expect(cache.getSize()).toBe(2)
  })

  it('stmt.all 可真实调用并透传参数', () => {
    const stmt = { all: vi.fn((...p: unknown[]) => p) }
    cache.set(sharedDb, 'SELECT ?', stmt)
    const hit = cache.get(sharedDb, 'SELECT ?')!
    expect(hit.all(1, 'x')).toEqual([1, 'x'])
    expect(stmt.all).toHaveBeenCalledTimes(1)
    expect(stmt.all).toHaveBeenCalledWith(1, 'x')
  })

  it('以 sql 字符串为键：大小写/空白敏感，不做规范化', () => {
    cache.set(sharedDb, 'SELECT 1', mkStmt('upper'))
    expect(cache.get(sharedDb, 'select 1')).toBeNull()
    expect(cache.get(sharedDb, 'SELECT 1 ')).toBeNull()
    expect(cache.get(sharedDb, 'SELECT  1')).toBeNull()
    expect(cache.get(sharedDb, 'SELECT 1')).not.toBeNull()
  })

  it('空字符串 sql 是合法键（无守卫）', () => {
    const stmt = mkStmt('empty')
    cache.set(sharedDb, '', stmt)
    expect(cache.get(sharedDb, '')).toBe(stmt)
  })

  it('畸形入参无守卫：db 为 null/undefined 不抛错且 prepare 从不被调用', () => {
    const db = sharedDb
    const stmt = mkStmt('s')
    expect(() => cache.set(null as never, 'SELECT 1', stmt)).not.toThrow()
    expect(cache.get(null as never, 'SELECT 1')).toBe(stmt)
    expect(() => cache.get(undefined as never, 'SELECT 1')).not.toThrow()
    expect(db.prepare).not.toHaveBeenCalled()
  })

  it('按 db 对象身份隔离：同 SQL 在不同 db 上不命中（T1030 跨 db 串语句修复）', () => {
    const stmt = mkStmt('s')
    const otherDb = mkDb()
    cache.set(sharedDb, 'SELECT 1', stmt)
    expect(cache.get(sharedDb, 'SELECT 1')).toBe(stmt)
    // 换一个 db 对象：不得复用别的 db 的预编译语句
    expect(cache.get(otherDb, 'SELECT 1')).toBeNull()
    expect(cache.get({ prepare: () => { throw new Error('must not be called') } }, 'SELECT 1')).toBeNull()
    // 两个 db 各存同一 SQL 时互不干扰，各自命中各自 stmt
    const stmt2 = mkStmt('s2')
    cache.set(otherDb, 'SELECT 1', stmt2)
    expect(cache.get(sharedDb, 'SELECT 1')).toBe(stmt)
    expect(cache.get(otherDb, 'SELECT 1')).toBe(stmt2)
    expect(cache.getSize()).toBe(2)
  })

  it('同 key 重复 set 覆盖条目：size 不增，最新 stmt 胜出', () => {
    cache.set(sharedDb, 'SELECT 1', mkStmt('v1'))
    cache.set(sharedDb, 'SELECT 1', mkStmt('v2'))
    expect(cache.getSize()).toBe(1)
    expect(cache.get(sharedDb, 'SELECT 1')!.all()).toEqual(['v2'])
  })

  it('clear() 清空全部条目且幂等', () => {
    cache.set(sharedDb, 'a', mkStmt('a'))
    cache.set(sharedDb, 'b', mkStmt('b'))
    cache.clear()
    expect(cache.getSize()).toBe(0)
    expect(cache.get(sharedDb, 'a')).toBeNull()
    expect(() => cache.clear()).not.toThrow()
    expect(cache.getSize()).toBe(0)
  })
})

describe('PreparedStatementCache 容量上限与淘汰', () => {
  const fill = (n: number, startT = 1_000_000) => {
    for (let i = 0; i < n; i++) {
      setNow(startT + i)
      cache.set(sharedDb, `SELECT ${i}`, mkStmt(`s${i}`))
    }
  }

  it('容量上限 100：写入第 101 条先淘汰最久未使用者，size 恒为 100', () => {
    fill(100)
    expect(cache.getSize()).toBe(100)
    setNow(1_000_200)
    cache.set(sharedDb, 'SELECT new', mkStmt('new'))
    expect(cache.getSize()).toBe(100)
    expect(cache.get(sharedDb, 'SELECT 0')).toBeNull() // 最老被淘汰
    expect(cache.get(sharedDb, 'SELECT 99')).not.toBeNull()
    expect(cache.get(sharedDb, 'SELECT new')).not.toBeNull()
  })

  it('get 命中刷新 lastUsed：被访问的条目不被淘汰，未访问的最老者被淘汰', () => {
    fill(100)
    setNow(2_000_000)
    expect(cache.get(sharedDb, 'SELECT 0')).not.toBeNull() // 刷新 SELECT 0
    setNow(2_000_001)
    cache.set(sharedDb, 'SELECT new', mkStmt('new'))
    expect(cache.get(sharedDb, 'SELECT 0')).not.toBeNull()
    expect(cache.get(sharedDb, 'SELECT 1')).toBeNull() // 现在最老的是 1
  })

  it('满容时覆盖已有 key 不淘汰无关条目：size 保持 100，仅替换该条目（T1030）', () => {
    fill(100)
    setNow(3_000_000)
    cache.set(sharedDb, 'SELECT 50', mkStmt('v2'))
    // 覆盖已有 key 不是新增条目，不应触发淘汰、无关条目不丢失
    expect(cache.getSize()).toBe(100)
    expect(cache.get(sharedDb, 'SELECT 0')).not.toBeNull()
    expect(cache.get(sharedDb, 'SELECT 1')).not.toBeNull()
    expect(cache.get(sharedDb, 'SELECT 50')!.all()).toEqual(['v2'])
  })

  it('同毫秒写入满 100 条再写入：淘汰最旧插入者（Infinity 初值 + 严格 < 平局保留首个）', () => {
    setNow(5_000_000)
    for (let i = 0; i < 100; i++) cache.set(sharedDb, `S${i}`, mkStmt(`s${i}`))
    expect(cache.getSize()).toBe(100)
    cache.set(sharedDb, 'S-new', mkStmt('new'))
    expect(cache.getSize()).toBe(100)
    // 同毫秒全部 lastUsed 相等，严格 < 使最先遇到的 S0 胜出被淘汰
    expect(cache.get(sharedDb, 'S0')).toBeNull()
    expect(cache.get(sharedDb, 'S99')).not.toBeNull()
    expect(cache.get(sharedDb, 'S-new')).not.toBeNull()
  })

  it('连续写入 150 条：size 始终不超过 100，最后 100 条保留', () => {
    fill(150)
    expect(cache.getSize()).toBe(100)
    for (let i = 0; i < 50; i++) expect(cache.get(sharedDb, `SELECT ${i}`)).toBeNull()
    for (let i = 50; i < 150; i++) expect(cache.get(sharedDb, `SELECT ${i}`)).not.toBeNull()
  })

  it('未满上限时 set 不淘汰任何条目', () => {
    fill(99)
    setNow(9_000_000)
    cache.set(sharedDb, 'SELECT last', mkStmt('last'))
    expect(cache.getSize()).toBe(100)
    for (let i = 0; i < 99; i++) expect(cache.get(sharedDb, `SELECT ${i}`)).not.toBeNull()
    expect(cache.get(sharedDb, 'SELECT last')).not.toBeNull()
  })
})

describe('PreparedStatementCache TTL 现状（字段存在但未生效）', () => {
  it('声明 TTL=5min 远过期后条目仍命中（get 不检查过期，quirk 锁定）', () => {
    setNow(1_000_000)
    const stmt = mkStmt('ttl')
    cache.set(sharedDb, 'SELECT ttl', stmt)
    setNow(1_000_000 + 5 * 60 * 1000 + 1) // 超过 DEFAULT_TTL
    expect(cache.get(sharedDb, 'SELECT ttl')).toBe(stmt)
    setNow(1_000_000 + 24 * 60 * 60 * 1000) // 一天后
    expect(cache.get(sharedDb, 'SELECT ttl')).toBe(stmt)
    expect(cache.getSize()).toBe(1)
  })

  it('useCount/lastUsed 内部字段不对外暴露：条目仅经 get/set 行为可观测', () => {
    cache.set(sharedDb, 'SELECT x', mkStmt('x'))
    cache.get(sharedDb, 'SELECT x')
    cache.get(sharedDb, 'SELECT x')
    const hit = cache.get(sharedDb, 'SELECT x')!
    expect(Object.keys(hit)).toEqual(['all'])
  })
})

describe('QueryBuilder 缓存键 _getCacheKey（经 query-cache.ts 挂载）', () => {
  const keyOf = (b: QueryBuilder) => (b as unknown as { _getCacheKey(): string })._getCacheKey()

  it('挂载存在：setCacheConfig 与 _getCacheKey 已注入原型', () => {
    const b = qb() as unknown as Record<string, unknown>
    expect(typeof b.setCacheConfig).toBe('function')
    expect(typeof b._getCacheKey).toBe('function')
  })

  it('同配置两次生成键严格相等（确定性）', () => {
    const a = qb().where('status = ?', 'active').orderBy('id')
    const b2 = qb().where('status = ?', 'active').orderBy('id')
    expect(keyOf(a)).toBe(keyOf(b2))
    expect(keyOf(a)).toBe(keyOf(a))
  })

  it('条件值进入键：status=active 与 status=inactive 键不同（数据串味修复锁定）', () => {
    const a = keyOf(qb().where('status = ?', 'active'))
    const b2 = keyOf(qb().where('status = ?', 'inactive'))
    expect(a).not.toBe(b2)
    expect(a).toContain('"value":"active"')
    expect(b2).toContain('"value":"inactive"')
  })

  it('数值条件值进键：1 与 2 不同、1 与 "1" 不同（JSON 类型敏感）', () => {
    expect(keyOf(qb().where('n = ?', 1))).not.toBe(keyOf(qb().where('n = ?', 2)))
    expect(keyOf(qb().where('n = ?', 1))).not.toBe(keyOf(qb().where('n = ?', '1')))
  })

  it('from 不同 → 键不同', () => {
    expect(keyOf(new QueryBuilder({ from: 'agents' })))
      .not.toBe(keyOf(new QueryBuilder({ from: 'users' })))
  })

  it('select 不同 → 键不同；默认 select=[*]', () => {
    expect(keyOf(qb())).not.toBe(keyOf(qb().select(['id'])))
    expect(keyOf(qb())).toContain('"select":["*"]')
  })

  it('sort 不同 → 键不同（列与方向均敏感）', () => {
    const base = keyOf(qb().orderBy('id', 'ASC'))
    expect(base).not.toBe(keyOf(qb().orderBy('name', 'ASC')))
    expect(base).not.toBe(keyOf(qb().orderBy('id', 'DESC')))
  })

  it('pagination 不同 → 键不同', () => {
    expect(keyOf(qb().paginate(10, 0))).not.toBe(keyOf(qb().paginate(20, 0)))
    expect(keyOf(qb().paginate(10, 0))).not.toBe(keyOf(qb().paginate(10, 5)))
  })

  it('joins 进键：类型/表/on/alias 任一不同键不同', () => {
    const base = qb().join('INNER', 'wallets', 'a.id=w.id', 'w')
    expect(keyOf(base)).not.toBe(keyOf(qb().join('LEFT', 'wallets', 'a.id=w.id', 'w')))
    expect(keyOf(base)).not.toBe(keyOf(qb().join('INNER', 'tasks', 'a.id=w.id', 'w')))
    expect(keyOf(base)).not.toBe(keyOf(qb().join('INNER', 'wallets', 'a.id=x.id', 'w')))
    expect(keyOf(base)).not.toBe(keyOf(qb().join('INNER', 'wallets', 'a.id=w.id', 'z')))
    expect(keyOf(base)).toBe(keyOf(qb().innerJoin('wallets', 'a.id=w.id', 'w')))
  })

  it('groupBy / distinct 进键', () => {
    expect(keyOf(qb().groupBy(['status']))).not.toBe(keyOf(qb()))
    expect(keyOf(qb().groupBy(['status']))).not.toBe(keyOf(qb().groupBy(['type'])))
    expect(keyOf(qb().distinct(true))).not.toBe(keyOf(qb().distinct(false)))
    expect(keyOf(qb())).not.toBe(keyOf(qb().distinct(true)))
  })

  it('having 条件值进键（非仅条件文本）', () => {
    const a = keyOf(qb().having('COUNT(*) > ?', 5))
    expect(a).not.toBe(keyOf(qb().having('COUNT(*) > ?', 6)))
    expect(a).toContain('"having":[{"condition":"COUNT(*) > ?","value":5}]')
  })

  it('undefined 字段被 JSON 丢弃；但构造默认 conditions=[] 仍进键', () => {
    const k = keyOf(qb())
    const parsed = JSON.parse(k)
    expect(parsed.conditions).toEqual([]) // 构造器默认 conditions: []
    expect(parsed).not.toHaveProperty('sort')
    expect(parsed).not.toHaveProperty('pagination')
    expect(parsed).not.toHaveProperty('joins')
    expect(parsed).not.toHaveProperty('having')
    expect(parsed.from).toBe('agents')
    expect(parsed.indexHint).toBeNull()
  })

  it('条件顺序敏感：where(a).where(b) 与 where(b).where(a) 键不同', () => {
    const a = qb().where('a = ?', 1).where('b = ?', 2)
    const b2 = qb().where('b = ?', 2).where('a = ?', 1)
    expect(keyOf(a)).not.toBe(keyOf(b2))
  })

  it('键为合法 JSON 且只含白名单字段（subqueries 不进键，quirk 锁定）', () => {
    const b2 = qb().subquery('stats', 'SELECT 1')
    const parsed = JSON.parse(keyOf(b2))
    expect(Object.keys(parsed).sort()).toEqual(
      ['conditions', 'from', 'indexHint', 'select'].sort(),
    )
    expect(parsed).not.toHaveProperty('subqueries')
    // 因此带/不带子查询（其余配置相同）的键相同 —— 现状锁定，非期望行为
    expect(keyOf(b2)).toBe(keyOf(qb()))
  })

  it('indexHint 进键：通过 _setIndexHint 设置后键变化且含提示值', () => {
    const b2 = qb() as unknown as { _setIndexHint(h: string | null): void }
    const def = keyOf(qb())
    b2._setIndexHint('USE INDEX (idx_status)')
    const withHint = keyOf(b2 as unknown as QueryBuilder)
    expect(withHint).not.toBe(def)
    expect(JSON.parse(withHint).indexHint).toBe('USE INDEX (idx_status)')
  })
})

describe('setCacheConfig 挂载与配置合并', () => {
  type QBExt = QueryBuilder & {
    setCacheConfig(c: { enabled?: boolean; ttl?: number; maxSize?: number }): QueryBuilder
    _getCacheConfig(): { enabled: boolean; ttl: number; maxSize: number }
  }

  it('返回 this 支持链式调用', () => {
    const b = qb() as QBExt
    expect(b.setCacheConfig({ enabled: true })).toBe(b)
  })

  it('默认缓存配置 enabled=false/ttl=60000/maxSize=50', () => {
    const b = qb() as QBExt
    expect(b._getCacheConfig()).toEqual({ enabled: false, ttl: 60000, maxSize: 50 })
  })

  it('局部合并：只传 ttl 时 enabled/maxSize 保留默认', () => {
    const b = qb() as QBExt
    b.setCacheConfig({ ttl: 1234 })
    expect(b._getCacheConfig()).toEqual({ enabled: false, ttl: 1234, maxSize: 50 })
  })

  it('多次调用累积合并且不影响其他实例', () => {
    const a = qb() as QBExt, b2 = qb() as QBExt
    a.setCacheConfig({ enabled: true })
    a.setCacheConfig({ maxSize: 9 })
    expect(a._getCacheConfig()).toEqual({ enabled: true, ttl: 60000, maxSize: 9 })
    expect(b2._getCacheConfig()).toEqual({ enabled: false, ttl: 60000, maxSize: 50 })
  })

  it('setCacheConfig 不改变 _getCacheKey（配置不进查询键）', () => {
    const a = qb().where('x = ?', 1) as QBExt
    const k1 = (a as unknown as { _getCacheKey(): string })._getCacheKey()
    a.setCacheConfig({ enabled: true, ttl: 1, maxSize: 1 })
    expect((a as unknown as { _getCacheKey(): string })._getCacheKey()).toBe(k1)
  })
})

describe('getCacheStats / clearAllCaches 组合导出', () => {
  it('空缓存时 stats 结构完整且计数为零', () => {
    const s = getCacheStats()
    expect(s.preparedStatementCache).toEqual({ size: 0 })
    expect(s.queryCache.size).toBe(0)
    expect(s.queryCache.hits).toBe(0)
    expect(s.queryCache.misses).toBe(0)
    expect(s.queryCache.hitRate).toBe(0)
  })

  it('preparedStatementCache.size 随 set/clear 实时变化', () => {
    cache.set(sharedDb, 'a', mkStmt('a'))
    cache.set(sharedDb, 'b', mkStmt('b'))
    expect(getCacheStats().preparedStatementCache.size).toBe(2)
    cache.clear()
    expect(getCacheStats().preparedStatementCache.size).toBe(0)
  })

  it('queryCache 段透传 QueryBuilder.getCacheStats（全局缓存手动写入后可见）', () => {
    const g = QueryBuilder._getGlobalCache()
    g.set('k1', { data: [1], timestamp: Date.now(), hits: 0 })
    QueryBuilder._incrementCacheHits()
    QueryBuilder._incrementCacheHits()
    QueryBuilder._incrementCacheMisses()
    const s = getCacheStats()
    expect(s.queryCache.size).toBe(1)
    expect(s.queryCache.hits).toBe(2)
    expect(s.queryCache.misses).toBe(1)
    expect(s.queryCache.hitRate).toBeCloseTo(2 / 3)
  })

  it('clearAllCaches 同时清空预编译缓存与查询全局缓存并重置计数', () => {
    cache.set(sharedDb, 'a', mkStmt('a'))
    QueryBuilder._getGlobalCache().set('k1', { data: 1, timestamp: 1, hits: 0 })
    QueryBuilder._incrementCacheHits()
    QueryBuilder._incrementCacheMisses()
    clearAllCaches()
    expect(cache.getSize()).toBe(0)
    expect(cache.get(sharedDb, 'a')).toBeNull()
    const s = getCacheStats()
    expect(s.queryCache.size).toBe(0)
    expect(s.queryCache.hits).toBe(0)
    expect(s.queryCache.misses).toBe(0)
    expect(s.queryCache.hitRate).toBe(0)
  })

  it('单例隔离的边界：clear() 只清预编译缓存，不动 QueryBuilder 全局缓存', () => {
    cache.set(sharedDb, 'a', mkStmt('a'))
    QueryBuilder._getGlobalCache().set('k1', { data: 1, timestamp: 1, hits: 0 })
    cache.clear()
    expect(cache.getSize()).toBe(0)
    expect(getCacheStats().queryCache.size).toBe(1)
  })
})
