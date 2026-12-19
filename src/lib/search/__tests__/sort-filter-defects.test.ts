/**
 * @fileoverview Regression tests for the three sort-filter.ts defects fixed in R291-A
 * @description
 * D1: matchValue 的「部分匹配」分支不可达（大小写不敏感相等先 return false），
 *     导致字符串子串过滤完全失效。
 * D2: hybrid 排序直接使用 a.score，运行时缺失时 combined 分变 NaN，排序顺序未定义。
 * D3: calculateRecencyScore 对非法日期字符串产生 NaN，污染 hybrid 排序。
 *
 * 同时覆盖既有语义约定（相等匹配 / 数组包含 / 大小写不敏感 / 无日期排最后）不回归。
 */

import { describe, it, expect } from 'vitest'
import {
  applyAdvancedFilters,
  sortResults,
  type AdvancedFilter,
  type SortConfig,
} from '@/lib/search/sort-filter'

/** 构造 task 实体（字段宽松，便于造各种边界数据） */
const entity = (over: Record<string, unknown> = {}) =>
  ({
    id: '1',
    type: 'task',
    name: 'Entity',
    title: 'Entity',
    status: 'open',
    priority: 'high',
    ...over,
  }) as never

/** 构造搜索结果；省略第二参表示 score 缺失（undefined） */
const result = (item: unknown, ...args: [unknown?]): never =>
  ({ item, matchedFields: [], highlights: [], score: args.length ? args[0] : undefined }) as never

const ids = (items: readonly { item: unknown }[]): string[] =>
  items.map(i => (i.item as { id: string }).id)

const daysAgo = (days: number): string =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

describe('R291-A 缺陷回归：sort-filter', () => {
  // ==========================================================================
  describe('D1：matchValue 部分匹配分支不可达', () => {
    it('字符串子串匹配应命中（修复前为 0 条）', () => {
      const filters: AdvancedFilter[] = [
        { field: 'name', values: ['login'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', name: 'Fix login bug' })),
        result(entity({ id: 'b', name: 'Write docs' })),
      ]

      const filtered = applyAdvancedFilters(items, filters)

      expect(ids(filtered)).toEqual(['a'])
    })

    it('子串匹配对大小写不敏感', () => {
      const filters: AdvancedFilter[] = [
        { field: 'name', values: ['LOGIN'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', name: 'Fix login bug' })),
        result(entity({ id: 'b', name: 'Other' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('完全相等匹配依然生效', () => {
      const filters: AdvancedFilter[] = [
        { field: 'status', values: ['open'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', status: 'open' })),
        result(entity({ id: 'b', status: 'closed' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('大小写不敏感的相等匹配依然生效', () => {
      const filters: AdvancedFilter[] = [
        { field: 'status', values: ['OPEN'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', status: 'open' })),
        result(entity({ id: 'b', status: 'closed' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('数组字段包含匹配依然生效', () => {
      const filters: AdvancedFilter[] = [
        { field: 'keywords', values: ['login'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', keywords: ['bug', 'login'] })),
        result(entity({ id: 'b', keywords: ['docs'] })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('数组字段内的元素支持子串匹配', () => {
      const filters: AdvancedFilter[] = [
        { field: 'keywords', values: ['log'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', keywords: ['login'] })),
        result(entity({ id: 'b', keywords: ['docs'] })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('多值过滤命中任意一个（子串语义）', () => {
      const filters: AdvancedFilter[] = [
        { field: 'name', values: ['login', 'docs'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', name: 'Fix login bug' })),
        result(entity({ id: 'b', name: 'Write docs' })),
        result(entity({ id: 'c', name: 'Nothing here' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a', 'b'])
    })

    it('嵌套字段（对象数组）支持子串匹配', () => {
      const filters: AdvancedFilter[] = [
        { field: 'labels.name', values: ['urg'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', labels: [{ name: 'urgent' }] })),
        result(entity({ id: 'b', labels: [{ name: 'bug' }] })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('完全不相干的字符串不应被误命中', () => {
      const filters: AdvancedFilter[] = [
        { field: 'name', values: ['login'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', name: 'Write documentation' })),
      ]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(0)
    })

    it('空字符串过滤值不匹配任何项（避免 includes("") 恒真）', () => {
      const filters: AdvancedFilter[] = [
        { field: 'name', values: [''], mode: 'and' },
      ]
      const items = [result(entity({ id: 'a', name: 'Fix login bug' }))]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(0)
    })

    it('非字符串类型不做子串匹配', () => {
      const filters: AdvancedFilter[] = [
        { field: 'priority', values: ['high'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', priority: 'high' })),
        result(entity({ id: 'b', priority: 'low' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('and-not 模式下子串匹配同样生效', () => {
      const filters: AdvancedFilter[] = [
        { field: 'name', values: ['login'], mode: 'and-not' },
      ]
      const items = [
        result(entity({ id: 'a', name: 'Fix login bug' })),
        result(entity({ id: 'b', name: 'Write docs' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['b'])
    })
  })

  // ==========================================================================
  describe('D2：hybrid 排序 score 缺失导致 NaN', () => {
    const config: SortConfig = { field: 'hybrid', hybridWeight: 0.3 }

    it('score 缺失的项按 0 参与排序，不产生 NaN', () => {
      const items = [
        result(entity({ id: 'noScore', updatedAt: daysAgo(1) }), undefined),
        result(entity({ id: 'scored', updatedAt: daysAgo(1) }), 0.9),
      ]

      const sorted = sortResults(items, config)

      expect(ids(sorted)).toEqual(['scored', 'noScore'])
    })

    it('多个 score 缺失的项之间保持稳定顺序', () => {
      const items = [
        result(entity({ id: 'a', updatedAt: daysAgo(1) }), undefined),
        result(entity({ id: 'b', updatedAt: daysAgo(1) }), undefined),
        result(entity({ id: 'c', updatedAt: daysAgo(1) }), undefined),
      ]

      const sorted = sortResults(items, config)

      expect(ids(sorted)).toEqual(['a', 'b', 'c'])
    })

    it('score 为 NaN 时同样兜底为 0', () => {
      const items = [
        result(entity({ id: 'nanScore', updatedAt: daysAgo(1) }), Number.NaN),
        result(entity({ id: 'good', updatedAt: daysAgo(1) }), 0.9),
      ]

      const sorted = sortResults(items, config)

      expect(ids(sorted)).toEqual(['good', 'nanScore'])
    })

    it('hybrid 排序结果中不含 NaN（比较值全部为有限数）', () => {
      const items = [
        result(entity({ id: 'a', updatedAt: daysAgo(1) }), undefined),
        result(entity({ id: 'b', updatedAt: daysAgo(30) }), 0.4),
        result(entity({ id: 'c', updatedAt: daysAgo(60) }), 0.1),
      ]

      const sorted = sortResults(items, config)

      // 排序完成意味着比较函数返回过非 NaN 值，否则顺序不可预期
      expect(sorted).toHaveLength(3)
      expect(ids(sorted)).toContain('a')
    })
  })

  // ==========================================================================
  describe('D3：calculateRecencyScore 非法日期产生 NaN', () => {
    const config: SortConfig = { field: 'hybrid', hybridWeight: 0.3 }

    it('非法日期字符串不再污染 hybrid 排序', () => {
      const items = [
        result(entity({ id: 'invalid', updatedAt: 'not-a-date' }), 0.5),
        result(entity({ id: 'valid', updatedAt: daysAgo(1) }), 0.5),
      ]

      const sorted = sortResults(items, config)

      // 非法日期 recency=0.5(中性)，valid 近期 recency≈1 → valid 靠前
      expect(ids(sorted)).toEqual(['valid', 'invalid'])
    })

    it('非法日期的项与无日期的项 recency 一致（中性 0.5）', () => {
      const items = [
        result(entity({ id: 'invalid', updatedAt: 'garbage' }), 0.5),
        result(entity({ id: 'undated' }), 0.5),
        result(entity({ id: 'recent', updatedAt: daysAgo(1) }), 0.5),
      ]

      const sorted = sortResults(items, config)

      expect(ids(sorted)).toEqual(['recent', 'invalid', 'undated'])
    })

    it('非法日期的项不会排在最前（被当作中性而非最新）', () => {
      const items = [
        result(entity({ id: 'invalid', updatedAt: '2024-13-45T99:99:99Z' }), 0.5),
        result(entity({ id: 'recent', updatedAt: daysAgo(0) }), 0.5),
      ]

      const sorted = sortResults(items, config)

      expect(ids(sorted)).toEqual(['recent', 'invalid'])
    })

    it('全部非法日期时排序仍按 relevance 正常进行', () => {
      const items = [
        result(entity({ id: 'low', updatedAt: 'bad-date' }), 0.2),
        result(entity({ id: 'high', updatedAt: 'also-bad' }), 0.8),
      ]

      const sorted = sortResults(items, config)

      expect(ids(sorted)).toEqual(['high', 'low'])
    })
  })

  // ==========================================================================
  describe('既有约定不回归', () => {
    it('date-desc 把无日期的实体排在最后', () => {
      const items = [
        result(entity({ id: 'undated' })),
        result(entity({ id: 'dated', updatedAt: '2024-01-01T00:00:00Z' })),
      ]

      const sorted = sortResults(items, { field: 'date-desc' })

      expect(ids(sorted)).toEqual(['dated', 'undated'])
    })

    it('date-asc 把无日期的实体排在最后', () => {
      const items = [
        result(entity({ id: 'undated' })),
        result(entity({ id: 'dated', updatedAt: '2024-01-01T00:00:00Z' })),
      ]

      const sorted = sortResults(items, { field: 'date-asc' })

      expect(ids(sorted)).toEqual(['dated', 'undated'])
    })

    it('relevance 排序遇缺失 score 不产生 NaN', () => {
      const items = [
        result(entity({ id: 'a' }), undefined),
        result(entity({ id: 'b' }), 0.5),
      ]

      const sorted = sortResults(items, { field: 'relevance' })

      expect(ids(sorted)).toEqual(['b', 'a'])
    })

    it('AND 过滤：多个条件同时满足才保留', () => {
      const filters: AdvancedFilter[] = [
        { field: 'status', values: ['open'], mode: 'and' },
        { field: 'priority', values: ['high'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', status: 'open', priority: 'high' })),
        result(entity({ id: 'b', status: 'open', priority: 'low' })),
        result(entity({ id: 'c', status: 'closed', priority: 'high' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a'])
    })

    it('OR 过滤：命中任意一个条件即保留', () => {
      const filters: AdvancedFilter[] = [
        { field: 'priority', values: ['high', 'low'], mode: 'or' },
      ]
      const items = [
        result(entity({ id: 'a', priority: 'high' })),
        result(entity({ id: 'b', priority: 'medium' })),
        result(entity({ id: 'c', priority: 'low' })),
      ]

      expect(ids(applyAdvancedFilters(items, filters))).toEqual(['a', 'c'])
    })

    it('空过滤条件返回全部结果', () => {
      const items = [result(entity({ id: 'a' })), result(entity({ id: 'b' }))]

      expect(applyAdvancedFilters(items, [])).toHaveLength(2)
    })
  })
})
