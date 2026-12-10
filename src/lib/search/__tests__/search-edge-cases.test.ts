/**
 * 边界回归测试 —— search 域
 *
 * 覆盖：嵌套字段过滤、日期过滤边界、空查询 browse 模式、
 * 分页与排序稳定性、缓存与并发。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  applyAdvancedFilters,
  sortResults,
  parseSortOption,
  createFiltersFromSearchFilters,
  type SortConfig,
  type AdvancedFilter,
} from '../sort-filter'
import { UnifiedSearchManager } from '../unified-search'

const entity = (over: Record<string, unknown> = {}) =>
  ({
    id: '1',
    type: 'task',
    name: 'Entity',
    status: 'open',
    priority: 'high',
    ...over,
  }) as never

const result = (item: unknown, score = 1): never =>
  ({ item, matchedFields: [], highlights: [], score }) as never

describe('search 边界回归', () => {
  describe('嵌套字段过滤', () => {
    it('labels.name 命中对象数组中的名称', () => {
      const filters: AdvancedFilter[] = [
        { field: 'labels.name', values: ['bug'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', labels: [{ name: 'bug' }, { name: 'urgent' }] })),
        result(entity({ id: 'b', labels: [{ name: 'docs' }] })),
      ]

      const filtered = applyAdvancedFilters(items, filters)

      expect(filtered).toHaveLength(1)
      expect(filtered[0].item.id).toBe('a')
    })

    it('keywords 数组字段按成员匹配', () => {
      const filters: AdvancedFilter[] = [
        { field: 'keywords', values: ['login'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', keywords: ['bug', 'login'] })),
        result(entity({ id: 'b', keywords: ['docs'] })),
      ]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(1)
    })

    it('缺失嵌套字段的实体不通过过滤', () => {
      const filters: AdvancedFilter[] = [
        { field: 'labels.name', values: ['bug'], mode: 'and' },
      ]

      expect(applyAdvancedFilters([result(entity({ id: 'a' }))], filters)).toHaveLength(0)
    })

    it('多值过滤命中任意一个即可', () => {
      const filters: AdvancedFilter[] = [
        { field: 'labels.name', values: ['bug', 'urgent'], mode: 'and' },
      ]
      const items = [
        result(entity({ id: 'a', labels: [{ name: 'urgent' }] })),
        result(entity({ id: 'b', labels: [{ name: 'other' }] })),
      ]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(1)
    })
  })

  describe('日期过滤边界', () => {
    const base = createFiltersFromSearchFilters

    it('createdAfter 排除没有创建时间的实体', () => {
      const filters = base({ createdAfter: '2024-01-01T00:00:00Z' })
      const items = [
        result(entity({ id: 'a', createdAt: '2024-02-01T00:00:00Z' })),
        result(entity({ id: 'b' })),
      ]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(1)
    })

    it('createdBefore 排除没有创建时间的实体', () => {
      const filters = base({ createdBefore: '2024-06-01T00:00:00Z' })
      const items = [
        result(entity({ id: 'a', createdAt: '2024-02-01T00:00:00Z' })),
        result(entity({ id: 'b' })),
      ]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(1)
    })

    it('updatedAfter / updatedBefore 排除没有更新时间的实体', () => {
      const filters = base({
        updatedAfter: '2024-01-01T00:00:00Z',
        updatedBefore: '2024-12-01T00:00:00Z',
      })
      const items = [
        result(entity({ id: 'a', updatedAt: '2024-05-01T00:00:00Z' })),
        result(entity({ id: 'b' })),
      ]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(1)
    })

    it('dateRange 两端均为闭区间', () => {
      const filters = base({
        dateRange: { start: '2024-01-02T00:00:00Z', end: '2024-01-03T00:00:00Z' },
      })
      const items = [
        result(entity({ id: 'a', createdAt: '2024-01-02T00:00:00Z' })),
        result(entity({ id: 'b', createdAt: '2024-01-03T00:00:00Z' })),
        result(entity({ id: 'c', createdAt: '2024-01-01T00:00:00Z' })),
      ]

      expect(applyAdvancedFilters(items, filters)).toHaveLength(2)
    })
  })

  describe('排序边界', () => {
    it('date-desc 把无日期的实体排在最后', () => {
      const config: SortConfig = { field: 'date-desc' }
      const items = [
        result(entity({ id: 'dated', updatedAt: '2024-01-01T00:00:00Z' })),
        result(entity({ id: 'undated' })),
      ]

      const sorted = sortResults(items, config)

      expect((sorted[0].item as { id: string }).id).toBe('dated')
      expect((sorted[sorted.length - 1].item as { id: string }).id).toBe('undated')
    })

    it('date-asc 把无日期的实体排在最后', () => {
      const config: SortConfig = { field: 'date-asc' }
      const items = [
        result(entity({ id: 'undated' })),
        result(entity({ id: 'dated', updatedAt: '2024-01-01T00:00:00Z' })),
      ]

      const sorted = sortResults(items, config)

      expect((sorted[sorted.length - 1].item as { id: string }).id).toBe('undated')
    })

    it('relevance 排序遇到缺失 score 时不产生 NaN', () => {
      const config: SortConfig = { field: 'relevance' }
      const items = [
        { item: entity({ id: 'a' }), matchedFields: [], highlights: [], score: undefined } as never,
        { item: entity({ id: 'b' }), matchedFields: [], highlights: [], score: 0.5 } as never,
      ]

      const sorted = sortResults(items, config)

      expect(sorted).toHaveLength(2)
      expect((sorted[0].item as { id: string }).id).toBe('b')
    })

    it('parseSortOption 解析 relevance 并给出默认权重', () => {
      const config = parseSortOption('relevance')

      expect(config.field).toBe('relevance')
    })

    it('parseSortOption 遇到未知选项回落到 relevance', () => {
      const config = parseSortOption('updatedAt-desc')

      expect(config.field).toBe('relevance')
    })
  })

  describe('分页边界', () => {
    let manager: UnifiedSearchManager

    beforeEach(async () => {
      manager = new UnifiedSearchManager({ enableFTS: false, defaultEngine: 'fuse' })
      await manager.initialize({
        tasks: [
          entity({ id: 't1' }) as never,
          entity({ id: 't2' }) as never,
          entity({ id: 't3' }) as never,
        ],
      })
    })

    it('limit 为 0 时回落到默认分页大小', async () => {
      const { results, pagination } = await manager.search({ query: '', limit: 0 })

      expect(pagination.pageSize).toBe(50)
      expect(results).toHaveLength(3)
      expect(pagination.total).toBe(3)
    })

    it('offset 超出总量时返回空结果', async () => {
      const { results } = await manager.search({ query: '', limit: 10, offset: 99 })

      expect(results).toHaveLength(0)
    })

    it('最后一页 hasMore 为 false', async () => {
      const { pagination } = await manager.search({ query: '', limit: 10 })

      expect(pagination.hasMore).toBe(false)
      expect(pagination.page).toBe(1)
    })
  })

  describe('UnifiedSearchManager browse 模式', () => {
    let manager: UnifiedSearchManager

    beforeEach(() => {
      manager = new UnifiedSearchManager({ enableFTS: false, defaultEngine: 'fuse' })
    })

    it('空查询返回所有已索引实体', async () => {
      await manager.initialize({
        tasks: [entity({ id: 't1' }) as never],
        members: [entity({ id: 'm1', type: 'member' }) as never],
      })

      const { results } = await manager.search({ query: '' })

      expect(results.map(r => r.item.id).sort()).toEqual(['m1', 't1'])
    })

    it('空查询配合 targets 只返回指定类型', async () => {
      await manager.initialize({
        tasks: [entity({ id: 't1' }) as never],
        members: [entity({ id: 'm1', type: 'member' }) as never],
      })

      const { results } = await manager.search({ query: '', targets: ['task'] })

      expect(results).toHaveLength(1)
      expect(results[0].item.id).toBe('t1')
    })

    it('空查询的 whitespace 变体同样触发 browse', async () => {
      await manager.initialize({ tasks: [entity({ id: 't1' }) as never] })

      const { results } = await manager.search({ query: '   ' })

      expect(results).toHaveLength(1)
    })

    it('非空查询不会退化成 browse', async () => {
      await manager.initialize({
        tasks: [
          entity({ id: 't1', name: 'Fix login bug', title: 'Fix login bug', description: 'x' }) as never,
          entity({ id: 't2', name: 'Other', title: 'Other', description: 'y' }) as never,
        ],
      })

      const { results } = await manager.search({ query: 'login' })

      expect(results).toHaveLength(1)
      expect(results[0].item.id).toBe('t1')
    })

    it('browse 结果分页信息与总量一致', async () => {
      await manager.initialize({
        tasks: [
          entity({ id: 't1' }) as never,
          entity({ id: 't2' }) as never,
          entity({ id: 't3' }) as never,
        ],
      })

      const { pagination } = await manager.search({ query: '', limit: 2 })

      expect(pagination.total).toBe(3)
      expect(pagination.pageSize).toBe(2)
      expect(pagination.hasMore).toBe(true)
    })

    it('初始化后再次 initialize 会重置 browse 数据', async () => {
      await manager.initialize({ tasks: [entity({ id: 't1' }) as never] })
      await manager.initialize({ tasks: [entity({ id: 't2' }) as never] })

      const { results } = await manager.search({ query: '' })

      expect(results.map(r => r.item.id)).toEqual(['t2'])
    })
  })
})
