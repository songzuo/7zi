/**
 * T537 audit-log/storage memory 后端测试
 * 覆盖：写入/查询/过滤/排序/分页/淘汰/统计/删除/包含选项/异常
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { MemoryAuditStorage } from '../memory-storage'
import type { AuditEvent } from '../../types'

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'e1',
    timestamp: new Date('2026-01-01T00:00:00Z'),
    level: 'info',
    category: 'security',
    action: 'login',
    status: 'success',
    severity: 'low',
    message: 'user logged in',
    user: {
      userId: 'u1',
      username: 'alice',
      email: 'alice@example.com',
      organizationId: 'org1',
      sessionId: 's1',
    },
    resource: { type: 'session', id: 'r1', name: 'session-1' },
    details: { ip: '127.0.0.1' },
    changes: [{ field: 'a', oldValue: 1, newValue: 2 }],
    metadata: { trace: 't1' },
    tags: ['auth'],
    ...overrides,
  } as AuditEvent
}

describe('T537 MemoryAuditStorage - 写入与查询', () => {
  let storage: MemoryAuditStorage

  beforeEach(() => {
    storage = new MemoryAuditStorage()
  })

  it('写入后可按 ID 取回', async () => {
    await storage.write(makeEvent())
    const found = await storage.getById('e1')
    expect(found).not.toBeNull()
    expect(found!.id).toBe('e1')
  })

  it('不存在的 ID 返回 null', async () => {
    expect(await storage.getById('missing')).toBeNull()
  })

  it('writeBatch 批量写入', async () => {
    await storage.writeBatch([
      makeEvent({ id: 'a' }),
      makeEvent({ id: 'b' }),
    ])
    expect(storage.getAll()).toHaveLength(2)
  })

  it('查询返回 total/page/pageSize/totalPages', async () => {
    await storage.writeBatch([
      makeEvent({ id: 'a' }),
      makeEvent({ id: 'b' }),
      makeEvent({ id: 'c' }),
    ])
    const res = await storage.query({ pagination: { page: 1, pageSize: 2 } })
    expect(res.total).toBe(3)
    expect(res.page).toBe(1)
    expect(res.pageSize).toBe(2)
    expect(res.totalPages).toBe(2)
    expect(res.data).toHaveLength(2)
  })

  it('默认按时间倒序', async () => {
    await storage.writeBatch([
      makeEvent({ id: 'old', timestamp: new Date('2026-01-01T00:00:00Z') }),
      makeEvent({ id: 'new', timestamp: new Date('2026-01-02T00:00:00Z') }),
    ])
    const res = await storage.query({})
    expect(res.data[0].id).toBe('new')
  })

  it('超出范围的页返回空数组但 total 不变', async () => {
    await storage.write(makeEvent({ id: 'a' }))
    const res = await storage.query({ pagination: { page: 5, pageSize: 10 } })
    expect(res.data).toHaveLength(0)
    expect(res.total).toBe(1)
  })

  it('查询 duration 为非负数', async () => {
    await storage.write(makeEvent())
    const res = await storage.query({})
    expect(res.duration).toBeGreaterThanOrEqual(0)
  })
})

describe('T537 MemoryAuditStorage - 过滤与排序', () => {
  let storage: MemoryAuditStorage

  beforeEach(async () => {
    storage = new MemoryAuditStorage()
    await storage.writeBatch([
      makeEvent({ id: 'a', level: 'info', category: 'security', action: 'login', status: 'success', severity: 'low' }),
      makeEvent({
        id: 'b',
        level: 'error',
        category: 'data',
        action: 'delete',
        status: 'failure',
        severity: 'critical',
        timestamp: new Date('2026-01-03T00:00:00Z'),
      }),
    ])
  })

  it('按级别过滤', async () => {
    const res = await storage.query({ filter: { levels: ['error'] } })
    expect(res.total).toBe(1)
    expect(res.data[0].id).toBe('b')
  })

  it('按类别过滤', async () => {
    const res = await storage.query({ filter: { categories: ['security'] } })
    expect(res.data[0].id).toBe('a')
  })

  it('按用户 ID 过滤', async () => {
    const res = await storage.query({ filter: { userIds: ['u1'] } })
    expect(res.total).toBe(2)
    const res2 = await storage.query({ filter: { userIds: ['other'] } })
    expect(res2.total).toBe(0)
  })

  it('按动作过滤', async () => {
    const res = await storage.query({ filter: { actions: ['delete'] } })
    expect(res.data[0].id).toBe('b')
  })

  it('按状态过滤', async () => {
    const res = await storage.query({ filter: { statuses: ['failure'] } })
    expect(res.data[0].id).toBe('b')
  })

  it('按严重程度过滤', async () => {
    const res = await storage.query({ filter: { severities: ['critical'] } })
    expect(res.data[0].id).toBe('b')
  })

  it('按资源类型过滤', async () => {
    const res = await storage.query({ filter: { resourceTypes: ['session'] } })
    expect(res.total).toBe(2)
  })

  it('按标签过滤', async () => {
    const res = await storage.query({ filter: { tags: ['auth'] } })
    expect(res.total).toBe(2)
    const res2 = await storage.query({ filter: { tags: ['nope'] } })
    expect(res2.total).toBe(0)
  })

  it('按时间范围过滤', async () => {
    const res = await storage.query({
      filter: {
        timeRange: {
          start: new Date('2026-01-02T00:00:00Z'),
          end: new Date('2026-01-04T00:00:00Z'),
        },
      },
    })
    expect(res.total).toBe(1)
    expect(res.data[0].id).toBe('b')
  })

  it('全文搜索命中 message', async () => {
    const res = await storage.query({ filter: { searchQuery: 'logged' } })
    expect(res.total).toBe(2)
  })

  it('全文搜索命中 username', async () => {
    const res = await storage.query({ filter: { searchQuery: 'alice' } })
    expect(res.total).toBe(2)
  })

  it('全文搜索未命中返回空', async () => {
    const res = await storage.query({ filter: { searchQuery: 'zzz-not-exist' } })
    expect(res.total).toBe(0)
  })

  it('按关联事件 ID 过滤', async () => {
    await storage.write(makeEvent({ id: 'c', correlationId: 'corr-1' }))
    const res = await storage.query({ filter: { correlationId: 'corr-1' } })
    expect(res.total).toBe(1)
  })

  it('按会话 ID 过滤', async () => {
    const res = await storage.query({ filter: { sessionIds: ['s1'] } })
    expect(res.total).toBe(2)
  })

  it('按客户端 IP 过滤', async () => {
    await storage.write(
      makeEvent({ id: 'd', request: { clientIp: '10.0.0.1', userAgent: 'ua', method: 'GET', path: '/x' } })
    )
    const res = await storage.query({ filter: { clientIps: ['10.0.0.1'] } })
    expect(res.total).toBe(1)
  })

  it('按级别升序排序', async () => {
    const res = await storage.query({ sort: { field: 'level', order: 'asc' } })
    expect(res.data[0].id).toBe('a')
  })

  it('按 severity 降序排序', async () => {
    const res = await storage.query({ sort: { field: 'severity', order: 'desc' } })
    expect(res.data[0].id).toBe('b')
  })

  it('按 category 排序稳定', async () => {
    const res = await storage.query({ sort: { field: 'category', order: 'asc' } })
    expect(res.data).toHaveLength(2)
  })

  it('按 timestamp 升序排序', async () => {
    const res = await storage.query({ sort: { field: 'timestamp', order: 'asc' } })
    expect(res.data[0].id).toBe('a')
  })
})

describe('T537 MemoryAuditStorage - 删除与统计', () => {
  let storage: MemoryAuditStorage

  beforeEach(async () => {
    storage = new MemoryAuditStorage()
    await storage.writeBatch([
      makeEvent({ id: 'a', category: 'security', level: 'info' }),
      makeEvent({ id: 'b', category: 'data', level: 'error' }),
    ])
  })

  it('delete 删除指定事件并返回 true', async () => {
    expect(await storage.delete('a')).toBe(true)
    expect(storage.getAll()).toHaveLength(1)
  })

  it('删除不存在的 ID 返回 false', async () => {
    expect(await storage.delete('nope')).toBe(false)
  })

  it('删除后索引重建，剩余事件仍可按 ID 取回', async () => {
    await storage.delete('a')
    expect(await storage.getById('b')).not.toBeNull()
  })

  it('deleteByFilter 按条件批量删除并返回数量', async () => {
    const deleted = await storage.deleteByFilter({ levels: ['info'] })
    expect(deleted).toBe(1)
    expect(storage.getAll()).toHaveLength(1)
  })

  it('deleteByFilter 无匹配时返回 0', async () => {
    expect(await storage.deleteByFilter({ levels: ['critical'] })).toBe(0)
  })

  it('getStats 统计总数与分类计数', async () => {
    const stats = await storage.getStats()
    expect(stats.totalEvents).toBe(2)
    expect(stats.byCategory.security).toBe(1)
    expect(stats.byCategory.data).toBe(1)
    expect(stats.byLevel.info).toBe(1)
    expect(stats.byLevel.error).toBe(1)
  })

  it('getStats storageSize 大于 0', async () => {
    const stats = await storage.getStats()
    expect(stats.storageSize).toBeGreaterThan(0)
  })

  it('clear 清空全部数据', () => {
    storage.clear()
    expect(storage.getAll()).toHaveLength(0)
  })

  it('cleanup 内存后端返回 0', async () => {
    expect(await storage.cleanup()).toBe(0)
  })

  it('close 不抛异常', async () => {
    await expect(storage.close()).resolves.toBeUndefined()
  })
})

describe('T537 MemoryAuditStorage - 淘汰与包含选项', () => {
  it('超过 maxEvents 时淘汰最旧事件', async () => {
    const storage = new MemoryAuditStorage({ maxEvents: 2 })
    await storage.writeBatch([
      makeEvent({ id: 'a' }),
      makeEvent({ id: 'b' }),
      makeEvent({ id: 'c' }),
    ])
    const all = storage.getAll()
    expect(all).toHaveLength(2)
    expect(all.map(e => e.id)).toEqual(['b', 'c'])
  })

  it('淘汰后被淘汰事件的 ID 不再可查', async () => {
    const storage = new MemoryAuditStorage({ maxEvents: 1 })
    await storage.write(makeEvent({ id: 'a' }))
    await storage.write(makeEvent({ id: 'b' }))
    expect(await storage.getById('a')).toBeNull()
    expect(await storage.getById('b')).not.toBeNull()
  })

  it('默认不传 include 开关时保留 details/changes/metadata', async () => {
    const storage = new MemoryAuditStorage()
    await storage.write(makeEvent())
    const res = await storage.query({})
    expect(res.data[0].details).toBeDefined()
    expect(res.data[0].changes).toBeDefined()
    expect(res.data[0].metadata).toBeDefined()
  })

  it('includeDetails=false 时裁剪 details', async () => {
    const storage = new MemoryAuditStorage()
    await storage.write(makeEvent())
    const res = await storage.query({ includeDetails: false })
    expect(res.data[0].details).toBeUndefined()
  })

  it('includeChanges=false 时裁剪 changes', async () => {
    const storage = new MemoryAuditStorage()
    await storage.write(makeEvent())
    const res = await storage.query({ includeChanges: false })
    expect(res.data[0].changes).toBeUndefined()
  })

  it('includeMetadata=false 时裁剪 metadata', async () => {
    const storage = new MemoryAuditStorage()
    await storage.write(makeEvent())
    const res = await storage.query({ includeMetadata: false })
    expect(res.data[0].metadata).toBeUndefined()
  })
})
