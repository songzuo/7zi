/**
 * R197-A: SQLiteFTSManager 检索缓存失效回归。
 *
 * 缺陷：`search()` 结果按 (query, indices, sortBy, limit, offset) 缓存，
 * 但 `createIndex` / `upsertItems` / `removeItems` 三处写操作从不失效缓存，
 * 删除条目后重复查询仍返回已删除条目（幽灵结果）。
 * 修复：三处写方法在更新元数据后调用既有 `clearCache()`。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { SQLiteFTSManager } from '@/lib/search/sqlite-fts'
import type { UnifiedEntity } from '@/lib/search/types'

function task(id: string, title: string): UnifiedEntity {
  return {
    id,
    type: 'task',
    name: title,
    title,
    description: 'd',
    status: 'open',
    priority: 'high',
    assignee: 'a',
    labels: [],
    createdAt: '',
    updatedAt: '',
  } as UnifiedEntity
}

describe('SQLiteFTSManager 缓存失效（R197-A）', () => {
  let manager: SQLiteFTSManager | undefined

  afterEach(() => {
    manager?.close()
    manager = undefined
  })

  function createManager(): SQLiteFTSManager {
    manager = new SQLiteFTSManager({ inMemory: true })
    manager.initialize()
    return manager
  }

  it('removeItems 后重复查询不再返回已删除条目', () => {
    const m = createManager()
    m.createIndex(
      { id: 'tasks', name: 'T', fields: ['title'], enabled: true },
      [task('1', 'Alpha')]
    )

    expect(m.search('Alpha', { indices: ['tasks'] })).toHaveLength(1)

    m.removeItems('tasks', ['1'])

    expect(m.search('Alpha', { indices: ['tasks'] })).toHaveLength(0)
  })

  it('upsertItems 新增条目后可被检索到', () => {
    const m = createManager()
    m.createIndex(
      { id: 'tasks', name: 'T', fields: ['title'], enabled: true },
      [task('1', 'Alpha')]
    )

    // 先缓存一次查询结果，再写入新条目
    expect(m.search('Beta', { indices: ['tasks'] })).toHaveLength(0)

    m.upsertItems('tasks', [task('2', 'Beta')])

    expect(m.search('Beta', { indices: ['tasks'] })).toHaveLength(1)
  })

  it('createIndex 重建后旧缓存不残留', () => {
    const m = createManager()
    m.createIndex(
      { id: 'tasks', name: 'T', fields: ['title'], enabled: true },
      [task('1', 'Alpha')]
    )
    expect(m.search('Alpha', { indices: ['tasks'] })).toHaveLength(1)

    m.createIndex(
      { id: 'tasks', name: 'T', fields: ['title'], enabled: true },
      [task('9', 'Gamma')]
    )

    expect(m.search('Alpha', { indices: ['tasks'] })).toHaveLength(0)
    expect(m.search('Gamma', { indices: ['tasks'] })).toHaveLength(1)
  })

  it('upsertItems 更新同 id 条目标题后按新标题检索', () => {
    const m = createManager()
    m.createIndex(
      { id: 'tasks', name: 'T', fields: ['title'], enabled: true },
      [task('1', 'Alpha')]
    )
    expect(m.search('Alpha', { indices: ['tasks'] })).toHaveLength(1)

    m.upsertItems('tasks', [task('1', 'Delta')])

    expect(m.search('Alpha', { indices: ['tasks'] })).toHaveLength(0)
    expect(m.search('Delta', { indices: ['tasks'] })).toHaveLength(1)
  })
})
