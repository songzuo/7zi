/**
 * T837 query-analytics 测试
 *
 * Subject: src/lib/db/query-builder/query-analytics.ts
 * 原型扩展：suggestIndexes / getRecommendedIndexHint / withIndexHint / removeIndexHint
 * 挂在 ./query-builder 的 QueryBuilder.prototype 上（import 本模块副作用注册）。
 *
 * QueryBuilder 本体真跑（不 mock）：其构造只需 { from }，无外部存储依赖
 * （见 query-builder.ts constructor / _getConfig / _setIndexHint）。
 * 既有测试 query-builder-core.test.ts / query-analytics-cache-executor-t724.test.ts
 * 亦为同样用法：new QueryBuilder({ from: 'agents' })。
 *
 * 源码缺陷只锁定断言 + 报告标注，不修源码。
 */
import { describe, it, expect, vi } from 'vitest'
import { QueryBuilder, buildQuery } from '../query-builder'
import '../query-analytics'

// ---- 1. 原型方法存在性 ----------------------------------------------------

describe('T837 原型扩展存在性', () => {
  it('01 import 后 prototype 上四方法均为 function', () => {
    expect(typeof QueryBuilder.prototype.suggestIndexes).toBe('function')
    expect(typeof QueryBuilder.prototype.getRecommendedIndexHint).toBe('function')
    expect(typeof QueryBuilder.prototype.withIndexHint).toBe('function')
    expect(typeof QueryBuilder.prototype.removeIndexHint).toBe('function')
  })

  it('02 未 import analytics 时原型上不存在，import 后出现', async () => {
    vi.resetModules()
    const qb = await import('../query-builder')
    expect((qb.QueryBuilder.prototype as any).suggestIndexes).toBeUndefined()
    expect((qb.QueryBuilder.prototype as any).withIndexHint).toBeUndefined()
    await import('../query-analytics')
    expect(typeof (qb.QueryBuilder.prototype as any).suggestIndexes).toBe('function')
    expect(typeof (qb.QueryBuilder.prototype as any).getRecommendedIndexHint).toBe('function')
    expect(typeof (qb.QueryBuilder.prototype as any).withIndexHint).toBe('function')
    expect(typeof (qb.QueryBuilder.prototype as any).removeIndexHint).toBe('function')
    const b: any = new qb.QueryBuilder({ from: 'agents' }).where('status = ?', 'a')
    expect(b.suggestIndexes()).toHaveLength(1)
  })

  it('03 buildQuery() 产出的实例同样具备原型方法', () => {
    const b: any = buildQuery('agents').where('status = ?', 'a')
    expect(typeof b.suggestIndexes).toBe('function')
    expect(b.getRecommendedIndexHint()).toContain('idx_agents_status')
  })

  it('04 原型方法不出现在普通对象上（仅 QueryBuilder）', () => {
    expect(({} as any).suggestIndexes).toBeUndefined()
  })
})

// ---- 2. suggestIndexes: WHERE 等值/范围/多条件 -----------------------------

describe('T837 suggestIndexes WHERE', () => {
  it('05 等值单列 → index/90，字段与 createSql 逐项', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active').suggestIndexes()
    expect(s).toEqual([{
      table: 'agents', columns: ['status'], type: 'index',
      reason: 'WHERE clause frequently filters on status',
      createSql: 'CREATE INDEX idx_agents_status ON agents (status);', priority: 90,
    }])
  })

  it('06 范围条件 >= → 同等值建议（operator 不改变列解析）', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('score >= ?', 10).suggestIndexes()
    expect(s).toHaveLength(1)
    expect(s[0].columns).toEqual(['score']); expect(s[0].type).toBe('index'); expect(s[0].priority).toBe(90)
  })

  it('07 != 与 < 等其它比较符同样解析出列', () => {
    const a = new QueryBuilder({ from: 'agents' }).where('status != ?', 'x').suggestIndexes()
    const b = new QueryBuilder({ from: 'agents' }).where('age < ?', 30).suggestIndexes()
    expect(a[0].columns).toEqual(['status']); expect(b[0].columns).toEqual(['age'])
  })

  it('08 带表名前缀的条件 → 建议归属前缀表而非 from 表', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('wallets.balance > ?', 5).suggestIndexes()
    expect(s[0].table).toBe('wallets'); expect(s[0].columns).toEqual(['balance'])
    expect(s[0].createSql).toBe('CREATE INDEX idx_wallets_balance ON wallets (balance);')
  })

  it('09 同表多列 → composite/85，reason 与 createSql 以 ", "/\"_\" 连接', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a').where('type = ?', 'w').suggestIndexes()
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({
      type: 'composite', priority: 85, columns: ['status', 'type'],
      reason: 'WHERE clause frequently filters on status, type',
      createSql: 'CREATE INDEX idx_agents_status_type ON agents (status, type);',
    })
  })

  it('10 同列多次过滤去重 → 仍单列 index（不升级 composite）', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a').where('status = ?', 'b').suggestIndexes()
    expect(s).toHaveLength(1); expect(s[0].type).toBe('index'); expect(s[0].columns).toEqual(['status'])
  })

  it('11 跨表多条件 → 每表一条建议，按优先级排序', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a').where('type = ?', 'w')
      .where('wallets.balance > ?', 5).suggestIndexes()
    expect(s.map(x => x.table)).toEqual(['wallets', 'agents']) // 90 在 85 前
    expect(s[0]).toMatchObject({ columns: ['balance'], priority: 90 })
    expect(s[1]).toMatchObject({ columns: ['status', 'type'], priority: 85 })
  })

  it('12 无任何条件 → 空数组', () => {
    expect(new QueryBuilder({ from: 'agents' }).suggestIndexes()).toEqual([])
  })
})

// ---- 3. suggestIndexes: 畸形/不可解析状态 ----------------------------------

describe('T837 suggestIndexes 畸形状态', () => {
  it('13 IS NOT NULL 条件无比较符 → 解析失败被跳过（锁定现状）', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('status IS NOT NULL', null).suggestIndexes()
    expect(s).toEqual([])
  })

  it('14 有效条件与 IS NULL 混合 → 只为有效列出建议', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a').where('deleted_at IS NOT NULL', null).suggestIndexes()
    expect(s).toHaveLength(1); expect(s[0].columns).toEqual(['status'])
  })

  it('15 纯标点/空字符串 condition → 跳过，返回 []', () => {
    const b = new QueryBuilder({ from: 'agents', conditions: [
      { condition: '???', value: 1 }, { condition: '', value: 2 },
    ] })
    expect(b.suggestIndexes()).toEqual([])
  })

  it('16 IN 条件不被解析（锁定现状：无 [=<>!] 且非纯列名）', () => {
    const s = new QueryBuilder({ from: 'agents' }).where('id IN (?)', 1).suggestIndexes()
    expect(s).toEqual([])
  })

  it('17 conditions 字段整体缺省（仅 from 构造）→ [] 不抛错', () => {
    expect(() => new QueryBuilder({ from: 'agents' }).suggestIndexes()).not.toThrow()
    expect(new QueryBuilder({ from: 'agents' }).suggestIndexes()).toEqual([])
  })
})

// ---- 4. suggestIndexes: JOIN ------------------------------------------------

describe('T837 suggestIndexes JOIN', () => {
  it('18 无别名 JOIN → 95/composite，列取被连表侧，createSql 带 _join_', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .innerJoin('tasks', 'agents.id = tasks.agent_id').suggestIndexes()
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({
      table: 'tasks', columns: ['agent_id'], type: 'composite', priority: 95,
      reason: 'JOIN condition: agents.id = tasks.agent_id',
      createSql: 'CREATE INDEX idx_tasks_join_agent_id ON tasks (agent_id);',
    })
  })

  it('19 带别名 JOIN（ON 写原表名）→ 仍生成建议，表名用别名（锁定修复后行为）', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .leftJoin('wallets', 'agents.id = wallets.agent_id', 'w').suggestIndexes()
    expect(s).toHaveLength(1)
    expect(s[0].table).toBe('w')
    expect(s[0].columns).toEqual(['agent_id'])
    expect(s[0].createSql).toBe('CREATE INDEX idx_w_join_agent_id ON w (agent_id);')
    expect(s[0].priority).toBe(95)
  })

  it('20 JOIN ON 不引用被连表 → 无建议', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .innerJoin('tasks', 'agents.id = other.x').suggestIndexes()
    expect(s).toEqual([])
  })

  it('21 同一 JOIN ON 多列引用被连表 → 去重后多列 composite', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .innerJoin('tasks', 'agents.id = tasks.agent_id AND agents.x = tasks.agent_id AND agents.y = tasks.type_id')
      .suggestIndexes()
    expect(s[0].columns).toEqual(['agent_id', 'type_id'])
    expect(s[0].createSql).toBe('CREATE INDEX idx_tasks_join_agent_id_type_id ON tasks (agent_id, type_id);')
  })
})

// ---- 5. suggestIndexes: GROUP BY / ORDER BY --------------------------------

describe('T837 suggestIndexes GROUP BY / ORDER BY', () => {
  it('22 GROUP BY 纯列名 → 70/composite，逐字段', () => {
    const s = new QueryBuilder({ from: 'agents' }).groupBy(['status']).suggestIndexes()
    expect(s).toEqual([{
      table: 'agents', columns: ['status'], type: 'composite',
      reason: 'GROUP BY on status',
      createSql: 'CREATE INDEX idx_agents_group_status ON agents (status);', priority: 70,
    }])
  })

  it('23 GROUP BY 带点列名按前缀归表（T1030：不再整条丢弃）', () => {
    const s = new QueryBuilder({ from: 'agents' }).groupBy(['agents.status', 'type']).suggestIndexes()
    // agents.status 归 agents 表、type 无前缀也归 agents(from) → 合成一条复合建议
    expect(s).toHaveLength(1); expect(s[0].table).toBe('agents'); expect(s[0].columns).toEqual(['status', 'type'])
    expect(s[0].reason).toBe('GROUP BY on status, type')
    expect(s[0].createSql).toBe('CREATE INDEX idx_agents_group_status_type ON agents (status, type);')
  })

  it('24 GROUP BY 全为带点列 → 按前缀表产出建议（T1030）', () => {
    const s = new QueryBuilder({ from: 'agents' }).groupBy(['agents.status']).suggestIndexes()
    expect(s).toEqual([{
      table: 'agents', columns: ['status'], type: 'composite',
      reason: 'GROUP BY on status',
      createSql: 'CREATE INDEX idx_agents_group_status ON agents (status);', priority: 70,
    }])
  })

  it('24b GROUP BY 多表前缀 → 每表一条建议', () => {
    const s = new QueryBuilder({ from: 'agents' }).groupBy(['agents.status', 'wallets.balance']).suggestIndexes()
    expect(s).toHaveLength(2)
    expect(s.map(x => x.table).sort()).toEqual(['agents', 'wallets'])
    expect(s.find(x => x.table === 'wallets')!.columns).toEqual(['balance'])
  })

  it('25 ORDER BY 纯列名 DESC → 75/index，createSql 带方向与 _order 后缀', () => {
    const s = new QueryBuilder({ from: 'agents' }).orderBy('created_at', 'DESC').suggestIndexes()
    const o = s.find(x => x.reason.includes('ORDER BY'))!
    expect(o).toMatchObject({
      table: 'agents', columns: ['created_at'], type: 'index', priority: 75,
      reason: 'ORDER BY uses column created_at',
      createSql: 'CREATE INDEX idx_agents_created_at_order ON agents (created_at DESC);',
    })
  })

  it('26 ORDER BY 缺省方向 → ASC；带表前缀 → 归属前缀表', () => {
    const a = new QueryBuilder({ from: 'agents' }).orderBy('id').suggestIndexes()[0]
    expect(a.createSql).toContain('(id ASC)')
    const b = new QueryBuilder({ from: 'agents' }).orderBy('wallets.balance', 'DESC').suggestIndexes()[0]
    expect(b.table).toBe('wallets'); expect(b.columns).toEqual(['balance'])
  })

  it('27 ORDER BY 入参本身带 ASC/DESC 后缀 → 仍解析出列，方向取 sortOrder', () => {
    const o = new QueryBuilder({ from: 'agents' }).orderBy('created_at DESC').suggestIndexes()
      .find(x => x.reason.includes('ORDER BY'))!
    expect(o.columns).toEqual(['created_at'])
    expect(o.createSql).toContain('(created_at ASC)') // orderBy() 默认 ASC，内嵌 DESC 被忽略（锁定）
  })

  it('28 ORDER BY 不可解析片段 → 无 ORDER BY 建议', () => {
    const s = new QueryBuilder({ from: 'agents' }).orderBy('COUNT(*) DESC').suggestIndexes()
    expect(s).toEqual([])
  })

  it('29 组合查询（JOIN+WHERE+ORDER+GROUP）→ 建议按 95>90>75>70 降序', () => {
    const s = new QueryBuilder({ from: 'agents' })
      .innerJoin('tasks', 'agents.id = tasks.agent_id')
      .where('status = ?', 'a').orderBy('created_at', 'DESC').groupBy(['type'])
      .suggestIndexes()
    expect(s.map(x => x.priority)).toEqual([95, 90, 75, 70])
  })
})

// ---- 6. getRecommendedIndexHint --------------------------------------------

describe('T837 getRecommendedIndexHint', () => {
  it('30 无建议 → null', () => {
    expect(new QueryBuilder({ from: 'agents' }).getRecommendedIndexHint()).toBeNull()
  })

  it('31 单列最高建议 → USE INDEX (idx_<table>_<col>)', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a')
    expect(b.getRecommendedIndexHint()).toBe('USE INDEX (idx_agents_status)')
  })

  it('32 多列 composite 最高 → 下划线连列名', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a').where('type = ?', 'w')
    expect(b.getRecommendedIndexHint()).toBe('USE INDEX (idx_agents_status_type)')
  })

  it('33 JOIN(95) 压过 WHERE(90)；hint 省略 createSql 的 _join_ 段（锁定不一致）', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a').innerJoin('tasks', 'agents.id = tasks.agent_id')
    expect(b.getRecommendedIndexHint()).toBe('USE INDEX (idx_tasks_agent_id)')
    // 而 createSql 为 idx_tasks_join_agent_id —— hint 与之不一致，锁定现状
    expect(b.suggestIndexes()[0].createSql).toContain('idx_tasks_join_agent_id')
  })

  it('34 仅 ORDER BY → hint 省略 createSql 的 _order 后缀（锁定不一致）', () => {
    const b = new QueryBuilder({ from: 'agents' }).orderBy('created_at', 'DESC')
    expect(b.getRecommendedIndexHint()).toBe('USE INDEX (idx_agents_created_at)')
  })
})

// ---- 7. withIndexHint / removeIndexHint ------------------------------------

describe('T837 withIndexHint / removeIndexHint', () => {
  it('35 withIndexHint 链式恒等：返回同一实例', () => {
    const b = new QueryBuilder({ from: 'agents' })
    expect(b.withIndexHint('USE INDEX (idx_status)')).toBe(b)
  })

  it('36 withIndexHint 设置后 _getIndexHint 与 build() SQL 均体现', () => {
    const b = new QueryBuilder({ from: 'agents' }).withIndexHint('USE INDEX (idx_status)')
    expect((b as any)._getIndexHint()).toBe('USE INDEX (idx_status)')
    expect(b.build().sql).toContain('USE INDEX (idx_status)')
    expect(b.build().sql).toContain('FROM agents USE INDEX (idx_status)')
  })

  it('37 二次 withIndexHint 为覆盖而非累积（单字符串状态，锁定语义）', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .withIndexHint('USE INDEX (idx_a)').withIndexHint('FORCE INDEX (idx_b)')
    expect((b as any)._getIndexHint()).toBe('FORCE INDEX (idx_b)')
    expect(b.build().sql).toContain('FORCE INDEX (idx_b)')
    expect(b.build().sql).not.toContain('idx_a')
  })

  it('38 withIndexHint 空字符串 → 内部存空串但 build() 不输出（falsy 守卫，锁定）', () => {
    const b = new QueryBuilder({ from: 'agents' }).withIndexHint('')
    expect((b as any)._getIndexHint()).toBe('')
    expect(b.build().sql).not.toContain('USE INDEX')
    expect(b.build().sql).toBe('SELECT * FROM agents')
  })

  it('39 removeIndexHint 清除 hint 且链式恒等，build() 不再输出', () => {
    const b = new QueryBuilder({ from: 'agents' }).withIndexHint('USE INDEX (idx_status)')
    expect(b.removeIndexHint()).toBe(b)
    expect((b as any)._getIndexHint()).toBeNull()
    expect(b.build().sql).toBe('SELECT * FROM agents')
  })

  it('40 未设 hint 时 removeIndexHint 幂等（null→null，链式）', () => {
    const b = new QueryBuilder({ from: 'agents' })
    expect(b.removeIndexHint()).toBe(b)
    expect((b as any)._getIndexHint()).toBeNull()
    expect(b.build().sql).toBe('SELECT * FROM agents')
  })

  it('41 with→remove→with 可逆，终态为最后一次设置', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .withIndexHint('USE INDEX (idx_a)').removeIndexHint().withIndexHint('USE INDEX (idx_c)')
    expect((b as any)._getIndexHint()).toBe('USE INDEX (idx_c)')
  })
})

// ---- 8. 组合与不变性 --------------------------------------------------------

describe('T837 组合行为', () => {
  it('42 where → suggest → withIndexHint(getRecommendedIndexHint()) 闭环进 build()', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
    const hint = b.getRecommendedIndexHint()!
    const sql = b.withIndexHint(hint).build().sql
    expect(sql).toContain('FROM agents USE INDEX (idx_agents_status)')
    expect(sql).toContain('WHERE status = ?')
  })

  it('43 whereOptional / whereIf 组合后 suggest 反映实际加入的条件', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .whereOptional({ status: 'a', type: null, name: '' })
      .whereIf('age = ?', 0) // whereIf 只排除 undefined/null/''，0 仍加入
    const s = b.suggestIndexes()
    expect(s).toHaveLength(1)
    expect(s[0].columns).toEqual(['status', 'age'])
    expect(s[0].type).toBe('composite')
  })

  it('44 whereMany 批量条件 → composite 建议', () => {
    const b = new QueryBuilder({ from: 'agents' }).whereMany([
      { condition: 'status = ?', value: 'a' }, { condition: 'type = ?', value: 'w' },
    ])
    expect(b.suggestIndexes()[0]).toMatchObject({ type: 'composite', columns: ['status', 'type'] })
  })

  it('45 withIndexHint 可与既有链式方法任意序组合（hint 在 FROM 后、JOIN 前）', () => {
    const { sql } = new QueryBuilder({ from: 'agents' })
      .withIndexHint('USE INDEX (idx_agents_status)')
      .innerJoin('tasks', 'agents.id = tasks.agent_id')
      .where('status = ?', 'a').build()
    expect(sql).toContain('FROM agents USE INDEX (idx_agents_status) INNER JOIN tasks')
  })

  it('46 suggestIndexes 不改动 builder 状态：两次调用深相等但非同一引用', () => {
    const b = new QueryBuilder({ from: 'agents' }).where('status = ?', 'a')
    const s1 = b.suggestIndexes(); const s2 = b.suggestIndexes()
    expect(s1).toEqual(s2); expect(s1).not.toBe(s2); expect(s1[0]).not.toBe(s2[0])
    expect(b.build().sql).not.toContain('CREATE INDEX')
  })

  it('47 reset() 清除 indexHint（builder 本体行为，与 removeIndexHint 等效终态）', () => {
    const b = new QueryBuilder({ from: 'agents' })
      .where('status = ?', 'a').withIndexHint('USE INDEX (idx_status)')
    b.reset()
    expect((b as any)._getIndexHint()).toBeNull()
    expect(b.suggestIndexes()).toEqual([])
    expect(b.build().sql).toBe('SELECT * FROM agents')
  })
})
