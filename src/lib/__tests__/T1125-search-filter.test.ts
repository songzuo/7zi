/**
 * T1125 — search-filter 遗留分支补测（新文件）
 *
 * 针对既有 search-filter.test.ts / search-filter-enhanced.test.ts 未覆盖的分支：
 * - searchItems 的 exactMatch 全字段相等分支（score=3*weight）
 * - highlightSearchTerm 的 fuzzy 橙标 / pinyin 蓝标分支（含转义）
 * - fuzzyMatch 的 query 为空 / text 为空短路径（经 highlight 触发）
 * - extract*Options 的空数组早退、重复值计数累加
 * - applyFilters 空 items + 有活动过滤器的早退
 * - 缓存键隔离（includeHighlights / minScore 不同配置不串味）
 * - getCacheStats / clearAllCaches 的计数与清空语义
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  searchItems,
  highlightSearchTerm,
  applyFilters,
  extractFilterOptions,
  extractLabelOptions,
  extractAssigneeOptions,
  clearAllCaches,
  getCacheStats,
} from '../search-filter'
import type { SearchConfig, FilterConfig } from '@/types/search-filter'

interface Item {
  id: number
  title: string
  tag: string
}

const items: Item[] = [
  { id: 1, title: 'Hello World', tag: 'a' },
  { id: 2, title: 'hello there', tag: 'b' },
  { id: 3, title: '登录页面', tag: 'a' },
  { id: 4, title: '完全无关的内容', tag: 'c' },
]

beforeEach(() => {
  clearAllCaches()
})

describe('T1125 searchItems exactMatch 分支', () => {
  it('exactMatch 时全字段相等得 3*weight 高分且不匹配子串', () => {
    const config: SearchConfig = { target: 'all', exactMatch: true, fields: ['title'] }
    const results = searchItems(items, 'hello world', config)
    expect(results).toHaveLength(1)
    expect(results[0].item.id).toBe(1)
    expect(results[0].score).toBe(3)
    expect(results[0].matchedFields).toContain('title')
  })

  it('exactMatch 时部分子串不匹配', () => {
    const config: SearchConfig = { target: 'all', exactMatch: true, fields: ['title'] }
    const results = searchItems(items, 'hello', config)
    expect(results).toHaveLength(0)
  })

  it('exactMatch 叠加 fieldWeights 时分数按权重放大', () => {
    const config: SearchConfig = {
      target: 'all',
      exactMatch: true,
      fields: ['title'],
      fieldWeights: { title: 2 },
    }
    const results = searchItems(items, 'hello world', config)
    expect(results[0].score).toBe(6)
  })
})

describe('T1125 highlightSearchTerm fuzzy / pinyin 分支', () => {
  it('fuzzy 高亮使用橙色 mark 且保留未命中部分', () => {
    // 'wrld' 不是 'Hello World' 的子串，编辑距离 1（缺 o）→ 走 fuzzy 分支
    const result = highlightSearchTerm('Hello World', 'wrld', { fuzzyMatch: true })
    expect(result).toContain('bg-orange-200')
    expect(result).toContain('<mark')
    expect(result).toContain('Hello')
  })

  it('fuzzy 未达阈值时返回转义后原文（不渲染脚本标签）', () => {
    const result = highlightSearchTerm('<b>Hello</b>', 'zzzzzz', { fuzzyMatch: true })
    expect(result).not.toContain('<b>')
    expect(result).toContain('&lt;b&gt;')
  })

  it('pinyin 高亮使用蓝色 mark 并定位中文片段', () => {
    // QUIRK: highlight 的拼音分支用带空格的 toPinyin 串（'deng lu xi tong'），
    // 连续拼音 'denglu' 永远 indexOf 不中；仅单音节查询（如 'deng'）能命中蓝标分支。
    const result = highlightSearchTerm('登录系统', 'deng', { pinyinMatch: true })
    expect(result).toContain('bg-blue-200')
    expect(result).toContain('<mark')
    expect(result).not.toContain('bg-yellow-200')
  })

  it('QUIRK LOCK: 连续拼音查询在 highlight 侧永不命中（带空格拼音串不含子串）', () => {
    const result = highlightSearchTerm('登录系统', 'denglu', { pinyinMatch: true })
    expect(result).not.toContain('<mark')
  })

  it('pinyin 未命中时返回转义后原文', () => {
    const result = highlightSearchTerm('登录系统', 'xyzabc', { pinyinMatch: true })
    expect(result).not.toContain('<mark')
  })

  it('空文本 + fuzzy 配置走 fuzzyMatch 空文本短路径返回原文', () => {
    const result = highlightSearchTerm('', 'abc', { fuzzyMatch: true })
    expect(result).toBe('')
  })

  it('先精确后模糊：精确子串优先于 fuzzy（黄色 mark）', () => {
    const result = highlightSearchTerm('Hello World', 'World', { fuzzyMatch: true })
    expect(result).toContain('bg-yellow-200')
    expect(result).not.toContain('bg-orange-200')
  })
})

describe('T1125 extract*Options 分支', () => {
  it('extractFilterOptions 空数组早退返回空', () => {
    expect(extractFilterOptions<Item>([], 'tag')).toEqual([])
  })

  it('extractFilterOptions 重复值计数累加且按计数降序', () => {
    const list: Item[] = [
      { id: 1, title: 'a', tag: 'x' },
      { id: 2, title: 'b', tag: 'x' },
      { id: 3, title: 'c', tag: 'y' },
    ]
    const opts = extractFilterOptions(list, 'tag')
    expect(opts[0]).toMatchObject({ value: 'x', count: 2 })
    expect(opts[1]).toMatchObject({ value: 'y', count: 1 })
  })

  it('extractLabelOptions 空数组早退且无 labels 的 issue 也可处理', () => {
    expect(extractLabelOptions([])).toEqual([])
    const opts = extractLabelOptions([
      { labels: [{ name: 'bug', color: 'd73a4a' }] },
      {},
      { labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'ui', color: '0366d6' }] },
    ])
    expect(opts[0]).toMatchObject({ value: 'bug', count: 2 })
    expect(opts[1]).toMatchObject({ value: 'ui', count: 1 })
  })

  it('extractAssigneeOptions 空数组早退', () => {
    expect(extractAssigneeOptions([])).toEqual([])
  })

  it('extractAssigneeOptions 同一登录名计数累加并带头像', () => {
    const opts = extractAssigneeOptions([
      { assignee: { login: 'ann', avatar_url: 'https://x/ann.png' } },
      { assignee: { login: 'ann', avatar_url: 'https://x/ann.png' } },
      { assignee: null },
      {},
    ])
    expect(opts).toHaveLength(1)
    expect(opts[0]).toMatchObject({ value: 'ann', count: 2, icon: 'https://x/ann.png' })
  })
})

describe('T1125 applyFilters 早退分支', () => {
  it('空 items + 有活动过滤器时早退空数组', () => {
    const filters: FilterConfig<Item>[] = [{ id: 'tag', label: 'Tag', type: 'custom', options: [] }]
    expect(applyFilters<Item>([], filters, { tag: ['a'] })).toEqual([])
  })

  it('有活动过滤器但对应 filter 全被 disabled 时返回原数组', () => {
    const filters: FilterConfig<Item>[] = [{ id: 'tag', label: 'Tag', type: 'custom', options: [], enabled: false }]
    expect(applyFilters(items, filters, { tag: ['a'] })).toEqual(items)
  })
})

describe('T1125 缓存键隔离与统计', () => {
  it('includeHighlights 不同配置不串味（各自独立的 highlights 结果）', () => {
    const withH = searchItems(items, 'hello', { target: 'all', includeHighlights: true })
    const withoutH = searchItems(items, 'hello', { target: 'all', includeHighlights: false })
    expect(withH.length).toBe(withoutH.length)
    // 无 highlights 的结果应为空 highlights 数组（若串味会拿到带高亮的那份）
    expect(withoutH.every(r => r.highlights.length === 0)).toBe(true)
  })

  it('minScore 不同配置不串味：高门槛过滤掉低分结果', () => {
    const low = searchItems(items, 'hello', { target: 'all', minScore: 0 })
    const high = searchItems(items, 'hello', { target: 'all', minScore: 999 })
    expect(low.length).toBeGreaterThan(0)
    expect(high).toHaveLength(0)
  })

  it('getCacheStats 反映缓存条数，clearAllCaches 清空后归零', () => {
    searchItems(items, 'hello', { target: 'all' })
    const after = getCacheStats()
    expect(after.total).toBeGreaterThan(0)
    clearAllCaches()
    expect(getCacheStats().total).toBe(0)
  })

  it('同配置二次搜索命中缓存且结果一致', () => {
    const a = searchItems(items, 'hello', { target: 'all' })
    const b = searchItems(items, 'hello', { target: 'all' })
    expect(a.map(r => r.item.id)).toEqual(b.map(r => r.item.id))
  })
})
