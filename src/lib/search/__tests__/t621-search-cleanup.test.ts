/**
 * T621 代码质量清理回归测试
 *
 * 1) SearchIndexManager：Fuse 不暴露集合，旧 upsertItem/removeItem 操作恒空
 *    临时数组 —— upsert 会把整个索引清空成只剩一项、remove 会清空整个索引。
 * 2) AdvancedSearchManager.removeItems / 缓存命中计数 + 索引变更清缓存。
 * 3) UnifiedSearchManager.removeEntities（此前两处 TODO：删了还能搜到）与空
 *    query 全量列出、cacheHit 追踪、resultsByType 按过滤全集统计。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { SearchIndexManager } from '@/lib/search/index-manager'
import { AdvancedSearchManager } from '@/lib/search/advanced-search'
import { UnifiedSearchManager } from '@/lib/search/unified-search'
import type { UnifiedEntity } from '@/lib/search/types'

function task(id: string, title: string): UnifiedEntity {
  return {
    id,
    type: 'task',
    name: title,
    title,
    description: `${title} description`,
    status: 'open',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  } as UnifiedEntity
}

describe('T621 SearchIndexManager upsert/remove 不再清空索引', () => {
  let manager: SearchIndexManager

  beforeEach(async () => {
    manager = new SearchIndexManager()
    await manager.initialize()
    manager.updateIndex('tasks', [task('1', 'Alpha'), task('2', 'Beta'), task('3', 'Gamma')])
  })

  it('upsert 新实体不丢已有实体', () => {
    manager.upsertItem('tasks', task('4', 'Delta'))
    expect(manager.getIndexMetadata('tasks')?.itemCount).toBe(4)
    expect(manager.getAllItems().map(i => i.id).sort()).toEqual(['1', '2', '3', '4'])
  })

  it('upsert 已有 id 是更新而非新增，且不清空其余实体', () => {
    manager.upsertItem('tasks', task('2', 'Beta v2'))
    expect(manager.getIndexMetadata('tasks')?.itemCount).toBe(3)
    const updated = manager.getAllItems().find(i => i.id === '2')
    expect((updated as { title?: string })?.title).toBe('Beta v2')
    expect(manager.getAllItems().map(i => i.id).sort()).toEqual(['1', '2', '3'])
  })

  it('removeItem 只删目标实体并返回 true，删不存在项返回 false 不动集合', () => {
    expect(manager.removeItem('tasks', '2')).toBe(true)
    expect(manager.getIndexMetadata('tasks')?.itemCount).toBe(2)
    expect(manager.getAllItems().map(i => i.id).sort()).toEqual(['1', '3'])

    expect(manager.removeItem('tasks', 'missing')).toBe(false)
    expect(manager.getIndexMetadata('tasks')?.itemCount).toBe(2)
  })

  it('removeItem 对不存在的索引抛错（与 updateIndex 一致）', () => {
    expect(() => manager.removeItem('nope', '1')).toThrow(/not found/)
  })

  it('clearAll 后 upsert 仍可重新写入（镜像同步清空）', () => {
    manager.clearAll()
    expect(manager.getIndexMetadata('tasks')?.itemCount).toBe(0)
    manager.upsertItem('tasks', task('9', 'Omega'))
    expect(manager.getAllItems().map(i => i.id)).toEqual(['9'])
  })
})

describe('T621 AdvancedSearchManager removeItems 与缓存', () => {
  let manager: AdvancedSearchManager<UnifiedEntity>

  beforeEach(() => {
    manager = new AdvancedSearchManager<UnifiedEntity>()
    manager.createIndex('tasks', [task('1', 'Alpha'), task('2', 'Beta'), task('3', 'Gamma')])
  })

  it('removeItems 删除指定实体且后续搜索不再命中', () => {
    expect(manager.removeItems('tasks', ['2'])).toBe(1)
    expect(manager.search('Beta')).toHaveLength(0)
    expect(manager.search('Alpha').length).toBeGreaterThan(0)
  })

  it('removeItems 对不存在的索引/实体返回 0 且不报错', () => {
    expect(manager.removeItems('missing-index', ['1'])).toBe(0)
    expect(manager.removeItems('tasks', ['nope'])).toBe(0)
    expect(manager.removeItems('tasks', [])).toBe(0)
  })

  it('索引变更后旧缓存不返回已删除结果（getCacheStats 可见命中计数）', () => {
    expect(manager.search('Beta').length).toBeGreaterThan(0)
    // 再次同 query 应命中 LRU
    const hitsBefore = manager.getCacheStats().searchCache.hits
    manager.search('Beta')
    expect(manager.getCacheStats().searchCache.hits).toBe(hitsBefore + 1)

    manager.removeItems('tasks', ['2'])
    // 缓存已清：同 query 不应再返回已删实体（且计为 miss）
    const missesBefore = manager.getCacheStats().searchCache.misses
    expect(manager.search('Beta')).toHaveLength(0)
    expect(manager.getCacheStats().searchCache.misses).toBe(missesBefore + 1)
  })
})

describe('T621 UnifiedSearchManager removeEntities / 空查询 / 统计', () => {
  let manager: UnifiedSearchManager

  beforeEach(async () => {
    manager = new UnifiedSearchManager({ enableFTS: false, defaultEngine: 'fuse' })
    await manager.initialize({
      tasks: [task('1', 'Fix login bug'), task('2', 'Update documentation')],
    })
  })

  it('removeEntities 后实体在 fuse 与 memory 引擎下都搜不到，返回实际删除数', async () => {
    const beforeFuse = await manager.search({ query: 'login bug', engine: 'fuse' })
    expect(beforeFuse.results.length).toBeGreaterThan(0)

    await expect(manager.removeEntities(['1'])).resolves.toBe(1)

    const afterFuse = await manager.search({ query: 'login bug', engine: 'fuse' })
    expect(afterFuse.results).toHaveLength(0)
    const afterMemory = await manager.search({ query: 'login bug', engine: 'memory' })
    expect(afterMemory.results).toHaveLength(0)
    // 其余实体不受影响
    const rest = await manager.search({ query: 'documentation', engine: 'fuse' })
    expect(rest.results.length).toBeGreaterThan(0)
  })

  it('removeEntities 删除不存在 id 返回 0，空数组返回 0', async () => {
    await expect(manager.removeEntities(['ghost'])).resolves.toBe(0)
    await expect(manager.removeEntities([])).resolves.toBe(0)
  })

  it('空 query 列出全部实体（筛选/分页的基集），且分页 offset 生效', async () => {
    const page1 = await manager.search({ query: '', limit: 1, offset: 0 })
    const page2 = await manager.search({ query: '', limit: 1, offset: 1 })
    expect(page1.pagination.total).toBe(2)
    expect(page1.results).toHaveLength(1)
    expect(page2.results).toHaveLength(1)
    expect(page2.results[0].item.id).not.toBe(page1.results[0].item.id)
    expect(page1.pagination.hasMore).toBe(true)
    expect(page2.pagination.hasMore).toBe(false)
  })

  it('resultsByType 按过滤全集统计（limit 切片不丢类型）且 cacheHit 如实回报', async () => {
    const first = await manager.search({ query: 'login', limit: 1 })
    expect(first.statistics.resultsByType.task).toBeGreaterThan(0)
    expect(first.statistics.cacheHit).toBe(false)

    const second = await manager.search({ query: 'login', limit: 1 })
    expect(second.statistics.cacheHit).toBe(true)
    expect(second.results.length).toBe(first.results.length)
  })
})
