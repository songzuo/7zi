/**
 * T537 QueryBuilder 核心构建测试
 * 覆盖：SELECT/WHERE/ORDER/LIMIT/分页/条件组合/参数占位与注入防护/JOIN/GROUP BY/HAVING/子查询
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { QueryBuilder, buildQuery, buildWhereQuery } from '../query-builder'

describe('T537 QueryBuilder - 基础构建', () => {
  let builder: QueryBuilder

  beforeEach(() => {
    builder = new QueryBuilder({ from: 'agents' })
  })

  it('默认生成 SELECT * FROM agents', () => {
    const { sql, params } = builder.build()
    expect(sql).toBe('SELECT * FROM agents')
    expect(params).toEqual([])
  })

  it('where 条件使用 ? 占位并把值放进 params', () => {
    const { sql, params } = builder.where('status = ?', 'active').build()
    expect(sql).toContain('WHERE status = ?')
    expect(sql).not.toContain('active')
    expect(params).toEqual(['active'])
  })

  it('多个 where 条件以 AND 连接且参数顺序与占位顺序一致', () => {
    const { sql, params } = builder
      .where('status = ?', 'active')
      .where('type = ?', 'worker')
      .build()
    expect(sql).toContain('WHERE status = ? AND type = ?')
    expect(params).toEqual(['active', 'worker'])
  })

  it('whereMany 批量添加条件', () => {
    const { sql, params } = builder.whereMany([
      { condition: 'a = ?', value: 1 },
      { condition: 'b = ?', value: 2 },
    ]).build()
    expect(sql).toContain('WHERE a = ? AND b = ?')
    expect(params).toEqual([1, 2])
  })

  it('whereIf 对 undefined/null/空串不添加条件', () => {
    const { sql, params } = builder
      .whereIf('status = ?', undefined)
      .whereIf('type = ?', null)
      .whereIf('name = ?', '')
      .build()
    expect(sql).not.toContain('WHERE')
    expect(params).toEqual([])
  })

  it('whereIf 对有效值添加条件', () => {
    const { sql, params } = builder.whereIf('status = ?', 'active').build()
    expect(sql).toContain('WHERE status = ?')
    expect(params).toEqual(['active'])
  })

  it('whereOptional 按字段生成条件并跳过空值', () => {
    const { sql, params } = builder.whereOptional(
      { status: 'active', type: '', owner: undefined, score: 0 },
      'agents.'
    ).build()
    expect(sql).toContain('WHERE agents.status = ? AND agents.score = ?')
    expect(params).toEqual(['active', 0])
  })

  it('orderBy 默认 ASC，可指定 DESC', () => {
    expect(builder.orderBy('created_at').build().sql).toContain('ORDER BY created_at ASC')
    expect(builder.orderBy('created_at', 'DESC').build().sql).toContain('ORDER BY created_at DESC')
  })

  it('paginate 生成 LIMIT ? 参数', () => {
    const { sql, params } = builder.paginate(10).build()
    expect(sql).toContain('LIMIT ?')
    expect(params).toEqual([10])
  })

  it('paginate 带 offset 生成 LIMIT ? OFFSET ?', () => {
    const { sql, params } = builder.paginate(10, 20).build()
    expect(sql).toContain('LIMIT ? OFFSET ?')
    expect(params).toEqual([10, 20])
  })

  it('select 指定列', () => {
    const { sql } = builder.select(['id', 'name']).build()
    expect(sql).toContain('SELECT id, name FROM agents')
  })

  it('distinct 生效', () => {
    expect(builder.distinct().build().sql).toContain('SELECT DISTINCT *')
    expect(builder.distinct(false).build().sql).toContain('SELECT *')
  })

  it('join / innerJoin / leftJoin 生成 JOIN 子句', () => {
    const { sql } = builder
      .innerJoin('wallets', 'agents.id = wallets.agent_id', 'w')
      .leftJoin('tasks', 'agents.id = tasks.agent_id')
      .build()
    expect(sql).toContain('INNER JOIN wallets AS w ON agents.id = wallets.agent_id')
    expect(sql).toContain('LEFT JOIN tasks ON agents.id = tasks.agent_id')
  })

  it('groupBy 与 having 生成子句，having 参数追加在末尾', () => {
    const { sql, params } = builder
      .where('status = ?', 'active')
      .groupBy(['status'])
      .having('COUNT(*) > ?', 3)
      .build()
    expect(sql).toContain('GROUP BY status')
    expect(sql).toContain('HAVING COUNT(*) > ?')
    expect(params).toEqual(['active', 3])
  })

  it('reset 清空条件与分页但保留表名', () => {
    builder.where('status = ?', 'active').paginate(5).orderBy('id')
    builder.reset()
    const { sql, params } = builder.build()
    expect(sql).toBe('SELECT * FROM agents')
    expect(params).toEqual([])
  })

  it('getConfig 返回条件浅拷贝，外部修改不影响内部', () => {
    builder.where('status = ?', 'active')
    const config = builder.getConfig()
    config.conditions!.push({ condition: 'x = ?', value: 1 })
    expect(builder.getConfig().conditions).toHaveLength(1)
  })
})

describe('T537 QueryBuilder - 参数占位与注入防护', () => {
  it('恶意字符串只作为参数值，不进入 SQL 文本', () => {
    const payload = "'; DROP TABLE agents; --"
    const { sql, params } = new QueryBuilder({ from: 'agents' })
      .where('name = ?', payload)
      .build()
    expect(sql).toBe('SELECT * FROM agents WHERE name = ?')
    expect(sql).not.toContain('DROP TABLE')
    expect(params).toEqual([payload])
  })

  it('whereOptional 的恶意值同样只进 params', () => {
    const payload = "1 OR 1=1 --"
    const { sql, params } = new QueryBuilder({ from: 'users' })
      .whereOptional({ name: payload })
      .build()
    expect(sql).toBe('SELECT * FROM users WHERE name = ?')
    expect(params).toEqual([payload])
  })

  it('LIMIT/OFFSET 使用占位符，数值进 params', () => {
    const { sql, params } = new QueryBuilder({ from: 'agents' })
      .paginate(10, 5)
      .build()
    expect(sql).toContain('LIMIT ? OFFSET ?')
    expect(sql).not.toMatch(/LIMIT 10/)
    expect(params).toEqual([10, 5])
  })

  it('布尔/数字/null 值原样进入 params', () => {
    const { params } = new QueryBuilder({ from: 't' })
      .where('a = ?', true)
      .where('b = ?', 0)
      .where('c = ?', null)
      .build()
    expect(params).toEqual([true, 0, null])
  })
})

describe('T537 QueryBuilder - 子查询', () => {
  it('字符串子查询作为 FROM 子句', () => {
    const { sql } = new QueryBuilder({ from: 'x' })
      .subquery('stats', 'SELECT COUNT(*) as total FROM agents')
      .build()
    expect(sql).toContain('FROM (SELECT COUNT(*) as total FROM agents) AS stats')
  })

  it('QueryBuilder 子查询内联构建，参数顺序与占位顺序一致', () => {
    const sub = new QueryBuilder({ from: 'agents' }).where('status = ?', 'active')
    const { sql, params } = new QueryBuilder({ from: 'x' })
      .subquery('a', sub)
      .where('outer = ?', 'v')
      .build()
    expect(sql).toContain('(SELECT * FROM agents WHERE status = ?) AS a')
    expect(sql).toContain('WHERE outer = ?')
    // 子查询占位符在 SQL 中位于外层 WHERE 之前 → 参数顺序必须 sub 在前
    expect(params).toEqual(['active', 'v'])
  })

  it('字符串子查询携带 params 时也按出现顺序追加', () => {
    const { sql, params } = new QueryBuilder({ from: 'x' })
      .subquery('a', 'SELECT * FROM t WHERE k = ?', ['k1'])
      .where('outer = ?', 'v')
      .build()
    expect(sql).toContain('(SELECT * FROM t WHERE k = ?) AS a')
    expect(params).toEqual(['k1', 'v'])
  })
})

describe('T537 QueryBuilder - 便捷函数', () => {
  it('buildQuery 返回 QueryBuilder 实例', () => {
    expect(buildQuery('agents')).toBeInstanceOf(QueryBuilder)
  })

  it('buildWhereQuery 生成带过滤/排序/分页的查询', () => {
    const { sql, params } = buildWhereQuery(
      'agents',
      { status: 'active' },
      { limit: 10, offset: 0, orderBy: 'created_at', sortOrder: 'DESC' }
    )
    expect(sql).toContain('WHERE status = ?')
    expect(sql).toContain('ORDER BY created_at DESC')
    expect(sql).toContain('LIMIT ?')
    expect(params).toEqual(['active', 10])
  })

  it('buildWhereQuery 空过滤器不生成 WHERE', () => {
    const { sql, params } = buildWhereQuery('agents', {})
    expect(sql).not.toContain('WHERE')
    expect(params).toEqual([])
  })
})
