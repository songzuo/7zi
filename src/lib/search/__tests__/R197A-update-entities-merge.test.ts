import { describe, it, expect } from 'vitest'
import { UnifiedSearchManager } from '../unified-search'
import type { UnifiedEntity } from '../types'

function makeTask(id: string, title: string): UnifiedEntity {
  return {
    id,
    type: 'task',
    name: title,
    title,
    description: 'desc',
    status: 'open',
    priority: 'medium',
    assignee: 'user-1',
    labels: [],
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  } as UnifiedEntity
}

describe('R197A: UnifiedSearchManager.updateEntities merge semantics', () => {
  it('更新单个实体不丢失同索引的其它实体（Fuse 层）', async () => {
    const manager = new UnifiedSearchManager({ enableFTS: false })
    await manager.initialize({
      tasks: [makeTask('1', 'Alpha task'), makeTask('2', 'Beta task')],
    })

    await manager.updateEntities([makeTask('1', 'Alpha updated')])

    const beta = await manager.search({ query: 'Beta' })
    expect(beta.results.some(r => r.item.id === '2')).toBe(true)

    const alpha = await manager.search({ query: 'Alpha' })
    const updated = alpha.results.find(r => r.item.id === '1')
    expect(updated?.item.title).toBe('Alpha updated')

    manager.close()
  })

  it('新增实体时已有实体保留', async () => {
    const manager = new UnifiedSearchManager({ enableFTS: false })
    await manager.initialize({ tasks: [makeTask('1', 'Alpha task')] })

    await manager.updateEntities([makeTask('9', 'Gamma task')])

    const all = await manager.search({ query: '' })
    const ids = all.results.map(r => r.item.id)
    expect(ids).toContain('1')
    expect(ids).toContain('9')

    manager.close()
  })
})
