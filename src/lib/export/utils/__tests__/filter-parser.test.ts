/**
 * @fileoverview FilterParser 过滤/排序/分页单元测试
 * @description 覆盖：各类操作符、AND/OR 组合、排序、分页、query、SQL WHERE 构建
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { FilterParser } from '../filter-parser'
import type { FilterCondition } from '../filter-parser'

type Row = {
  id: number
  name: string
  age: number
  score: number | null
  tags: string[]
  createdAt: Date
} & Record<string, unknown>

const ROWS: Row[] = [
  { id: 1, name: 'Alice', age: 30, score: 90, tags: ['a', 'b'], createdAt: new Date('2026-01-01') },
  { id: 2, name: 'bob', age: 25, score: 70, tags: ['b'], createdAt: new Date('2026-02-01') },
  { id: 3, name: 'Charlie', age: 35, score: null, tags: [], createdAt: new Date('2026-03-01') },
]

describe('FilterParser', () => {
  let parser: FilterParser

  beforeEach(() => {
    parser = new FilterParser()
  })

  describe('applyFilter 各操作符', () => {
    it('eq 应大小写不敏感地比较字符串', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'eq', value: 'alice' })).toBe(true)
    })

    it('eq 比较数字应严格相等', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'eq', value: 30 })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'eq', value: 31 })).toBe(false)
    })

    it('ne 应为 eq 的取反', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'ne', value: 'bob' })).toBe(true)
    })

    it('gt / gte / lt / lte 应正确比较数字', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'gt', value: 29 })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'gte', value: 30 })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'lt', value: 29 })).toBe(false)
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'lte', value: 30 })).toBe(true)
    })

    it('gt 比较 Date 应按时间戳', () => {
      const f: FilterCondition = { field: 'createdAt', operator: 'gt', value: new Date('2025-12-31') }
      expect(parser.applyFilter(ROWS[0], f)).toBe(true)
    })

    it('like 应为不区分大小写的包含', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'like', value: 'AL' })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'like', value: 'zz' })).toBe(false)
    })

    it('notLike 应为 like 的取反', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'notLike', value: 'zz' })).toBe(true)
    })

    it('in 应匹配数组中的任一元素', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'id', operator: 'in', value: [1, 2] })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'id', operator: 'in', value: [9] })).toBe(false)
    })

    it('in 传入非数组应返回 false', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'id', operator: 'in', value: 1 })).toBe(false)
    })

    it('notIn 应为 in 的取反', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'id', operator: 'notIn', value: [9] })).toBe(true)
    })

    it('between 应为闭区间', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'between', value: [30, 35] })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'between', value: [31, 35] })).toBe(false)
    })

    it('isNull 应匹配 null 与 undefined', () => {
      expect(parser.applyFilter(ROWS[2], { field: 'score', operator: 'isNull', value: null })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'score', operator: 'isNull', value: null })).toBe(false)
    })

    it('isNotNull 应排除 null', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'score', operator: 'isNotNull', value: null })).toBe(true)
      expect(parser.applyFilter(ROWS[2], { field: 'score', operator: 'isNotNull', value: null })).toBe(false)
    })

    it('startsWith / endsWith 应不区分大小写', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'startsWith', value: 'al' })).toBe(true)
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'endsWith', value: 'CE' })).toBe(true)
    })

    it('startsWith 作用于非字符串应返回 false', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'age', operator: 'startsWith', value: '3' })).toBe(false)
    })

    it('未知操作符应放行（返回 true）并记录告警', () => {
      expect(parser.applyFilter(ROWS[0], { field: 'name', operator: 'unknown' as never, value: 1 })).toBe(true)
    })
  })

  describe('applyFilters 组合', () => {
    it('空过滤条件应原样返回数据', () => {
      expect(parser.applyFilters(ROWS, [])).toHaveLength(3)
    })

    it('多个 AND 条件应全部满足', () => {
      const filters: FilterCondition[] = [
        { field: 'age', operator: 'gte', value: 30 },
        { field: 'name', operator: 'like', value: 'a' },
      ]
      const result = parser.applyFilters(ROWS, filters)
      expect(result.map(r => r.id)).toEqual([1, 3])
    })

    it('logic=or 的多个条件应取并集', () => {
      const filters: FilterCondition[] = [
        { field: 'name', operator: 'eq', value: 'Alice', logic: 'or' },
        { field: 'name', operator: 'eq', value: 'bob', logic: 'or' },
      ]
      const result = parser.applyFilters(ROWS, filters)
      expect(result.map(r => r.id)).toEqual([1, 2])
    })

    it('仅有 OR 条件时也应生效（不返回全量）', () => {
      const filters: FilterCondition[] = [
        { field: 'name', operator: 'eq', value: 'Alice', logic: 'or' },
      ]
      expect(parser.applyFilters(ROWS, filters).map(r => r.id)).toEqual([1])
    })

    it('AND 条件在 OR 之后应收窄结果', () => {
      const filters: FilterCondition[] = [
        { field: 'name', operator: 'eq', value: 'Alice', logic: 'or' },
        { field: 'age', operator: 'gte', value: 31 },
      ]
      expect(parser.applyFilters(ROWS, filters)).toEqual([])
    })

    it('OR 组与 AND 组按条件顺序求值（并集）', () => {
      const filters: FilterCondition[] = [
        { field: 'age', operator: 'gte', value: 30 },
        { field: 'name', operator: 'eq', value: 'bob', logic: 'or' },
      ]
      const result = parser.applyFilters(ROWS, filters)
      expect(result.map(r => r.id).sort()).toEqual([1, 2, 3])
    })

    it('AND 与 OR 混合时 OR 行应被并入结果', () => {
      const filters: FilterCondition[] = [
        { field: 'age', operator: 'gte', value: 25 },
        { field: 'name', operator: 'eq', value: 'Charlie', logic: 'or' },
      ]
      const result = parser.applyFilters(ROWS, filters)
      expect(result.map(r => r.id).sort()).toEqual([1, 2, 3])
    })

    it('无匹配时返回空数组', () => {
      const filters: FilterCondition[] = [{ field: 'age', operator: 'gt', value: 1000 }]
      expect(parser.applyFilters(ROWS, filters)).toEqual([])
    })

    it('不应修改原数组', () => {
      const original = [...ROWS]
      parser.applyFilters(ROWS, [{ field: 'age', operator: 'gt', value: 26 }])
      expect(ROWS).toEqual(original)
    })
  })

  describe('sort', () => {
    it('空排序选项应原样返回', () => {
      expect(parser.sort(ROWS, [])).toHaveLength(3)
    })

    it('asc 应升序排列', () => {
      const sorted = parser.sort(ROWS, [{ field: 'age', order: 'asc' }])
      expect(sorted.map(r => r.age)).toEqual([25, 30, 35])
    })

    it('desc 应降序排列', () => {
      const sorted = parser.sort(ROWS, [{ field: 'age', order: 'desc' }])
      expect(sorted.map(r => r.age)).toEqual([35, 30, 25])
    })

    it('多字段排序应按顺序依次比较', () => {
      const sorted = parser.sort(ROWS, [
        { field: 'age', order: 'asc' },
        { field: 'name', order: 'desc' },
      ])
      expect(sorted[0].age).toBe(25)
    })

    it('null 值应排在后面（升序）', () => {
      const sorted = parser.sort(ROWS, [{ field: 'score', order: 'asc' }])
      expect(sorted[sorted.length - 1].score).toBeNull()
    })

    it('字符串字段应按字典序', () => {
      const sorted = parser.sort(ROWS, [{ field: 'name', order: 'asc' }])
      expect(sorted[0].name).toBe('Alice')
    })

    it('不应修改原数组顺序', () => {
      const original = [...ROWS]
      parser.sort(ROWS, [{ field: 'age', order: 'desc' }])
      expect(ROWS).toEqual(original)
    })
  })

  describe('paginate', () => {
    it('应返回第一页数据与总页数', () => {
      const res = parser.paginate(ROWS, { page: 1, pageSize: 2 })
      expect(res.data.map(r => r.id)).toEqual([1, 2])
      expect(res.total).toBe(3)
      expect(res.totalPages).toBe(2)
    })

    it('page 小于 1 时应被规范为 1', () => {
      const res = parser.paginate(ROWS, { page: 0, pageSize: 2 })
      expect(res.page).toBe(1)
      expect(res.data.map(r => r.id)).toEqual([1, 2])
    })

    it('pageSize 小于 1 时应被规范为 1', () => {
      const res = parser.paginate(ROWS, { page: 1, pageSize: 0 })
      expect(res.pageSize).toBe(1)
      expect(res.data).toHaveLength(1)
    })

    it('超出范围的页应返回空数据', () => {
      const res = parser.paginate(ROWS, { page: 99, pageSize: 2 })
      expect(res.data).toEqual([])
      expect(res.total).toBe(3)
    })
  })

  describe('query', () => {
    it('应依次执行过滤、排序、分页', () => {
      const res = parser.query(ROWS, {
        filters: [{ field: 'age', operator: 'gte', value: 25 }],
        sort: [{ field: 'age', order: 'desc' }],
        pagination: { page: 1, pageSize: 2 },
      })
      expect(res.total).toBe(3)
      expect(res.data.map(r => r.age)).toEqual([35, 30])
      expect(res.pagination.totalPages).toBe(2)
    })

    it('无分页时 totalPages 应为 1', () => {
      const res = parser.query(ROWS, {})
      expect(res.pagination.totalPages).toBe(1)
      expect(res.data).toHaveLength(3)
    })

    it('select 应只保留指定字段', () => {
      const res = parser.query(ROWS, { select: ['name'] })
      expect(Object.keys(res.data[0])).toEqual(['name'])
    })
  })

  describe('buildSQLWhere', () => {
    it('空过滤条件应返回空 SQL', () => {
      expect(parser.buildSQLWhere([])).toEqual({ sql: '', params: [] })
    })

    it('eq 应生成占位符并把值放进 params', () => {
      const { sql, params } = parser.buildSQLWhere([{ field: 'age', operator: 'eq', value: 30 }])
      expect(sql).toBe('age = ?')
      expect(params).toEqual([30])
    })

    it('like 应给值加通配符', () => {
      const { sql, params } = parser.buildSQLWhere([{ field: 'name', operator: 'like', value: 'a' }])
      expect(sql).toBe('name LIKE ?')
      expect(params).toEqual(['%a%'])
    })

    it('in 应生成对应数量的占位符', () => {
      const { sql, params } = parser.buildSQLWhere([{ field: 'id', operator: 'in', value: [1, 2, 3] }])
      expect(sql).toBe('id IN (?, ?, ?)')
      expect(params).toEqual([1, 2, 3])
    })

    it('between 应生成两个占位符', () => {
      const { sql, params } = parser.buildSQLWhere([{ field: 'age', operator: 'between', value: [1, 2] }])
      expect(sql).toBe('age BETWEEN ? AND ?')
      expect(params).toEqual([1, 2])
    })

    it('isNull / isNotNull 不应产生参数', () => {
      const { sql, params } = parser.buildSQLWhere([{ field: 'x', operator: 'isNull', value: null }])
      expect(sql).toBe('x IS NULL')
      expect(params).toEqual([])
    })

    it('多个条件应以 AND 连接', () => {
      const { sql } = parser.buildSQLWhere([
        { field: 'a', operator: 'eq', value: 1 },
        { field: 'b', operator: 'eq', value: 2 },
      ])
      expect(sql).toBe('a = ? AND b = ?')
    })

    it('logic=or 时应以 OR 连接', () => {
      const { sql } = parser.buildSQLWhere([
        { field: 'a', operator: 'eq', value: 1 },
        { field: 'b', operator: 'eq', value: 2, logic: 'or' },
      ])
      expect(sql).toBe('a = ? OR b = ?')
    })

    it('字段名中的非法字符应被剔除（防注入）', () => {
      const { sql } = parser.buildSQLWhere([
        { field: 'a; DROP TABLE users--', operator: 'eq', value: 1 },
      ])
      expect(sql).toBe('aDROPTABLEusers = ?')
      expect(sql).not.toContain(';')
    })

    it('未知操作符应被跳过', () => {
      const { sql, params } = parser.buildSQLWhere([
        { field: 'a', operator: 'unknown' as never, value: 1 },
      ])
      expect(sql).toBe('')
      expect(params).toEqual([])
    })
  })
})
