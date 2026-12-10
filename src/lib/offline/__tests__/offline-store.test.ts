/**
 * offline-store 深度覆盖测试
 *
 * 覆盖：离线数据 CRUD / 批量 / 未同步过滤 / 待同步操作队列 / 网络状态 /
 *       工具函数 / 连接生命周期
 *
 * 外部边界替身：global.indexedDB（见 helpers/fake-indexeddb.ts）。
 * 被测逻辑（offline-store 的真实实现）全部照常运行，没有被 mock 掉。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  saveOfflineData,
  batchSaveOfflineData,
  getOfflineData,
  getAllOfflineData,
  getUnsyncedData,
  deleteOfflineData,
  clearOfflineData,
  addPendingOperation,
  updatePendingOperation,
  getPendingOperations,
  deletePendingOperation,
  clearPendingOperations,
  getPendingOperationsCount,
  saveNetworkStatus,
  getNetworkStatus,
  generateOfflineId,
  generateId,
  closeDatabase,
  isIndexedDBAvailable,
} from '../offline-store'
import type { OfflineData, PendingOperation } from '../types'
import { createFakeIndexedDB, type FakeIndexedDBController } from './helpers/fake-indexeddb'

/* eslint-disable @typescript-eslint/no-explicit-any */

function makeData(
  id: string,
  entityType: string,
  overrides: Partial<OfflineData> = {}
): OfflineData<any> {
  return {
    id,
    entityType,
    data: { title: `draft-${id}` },
    localVersion: 1,
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
    synced: false,
    ...overrides,
  }
}

function makeOperation(
  id: string,
  overrides: Partial<PendingOperation> = {}
): PendingOperation {
  return {
    id,
    type: 'update',
    entityType: 'tasks',
    entityId: `entity-${id}`,
    data: { value: id },
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    retryCount: 0,
    status: 'pending',
    ...overrides,
  }
}

describe('offline-store', () => {
  let fake: FakeIndexedDBController

  beforeEach(() => {
    fake = createFakeIndexedDB('offline-storage')
    fake.install()
    closeDatabase()
  })

  afterEach(() => {
    closeDatabase()
    fake.uninstall()
  })

  describe('离线数据 CRUD（正常）', () => {
    it('保存后能按 entityType + id 读回同一条数据', async () => {
      const data = makeData('task-1', 'tasks')
      await saveOfflineData('tasks', data)

      const loaded = await getOfflineData<any>('tasks', 'task-1')

      expect(loaded).not.toBeNull()
      expect(loaded?.id).toBe('task-1')
      expect(loaded?.data).toEqual({ title: 'draft-task-1' })
    })

    it('读不存在的 id 返回 null（边界）', async () => {
      const loaded = await getOfflineData('tasks', 'does-not-exist')
      expect(loaded).toBeNull()
    })

    it('同 id 不同 entityType 互不干扰（边界：复合主键）', async () => {
      await saveOfflineData('tasks', makeData('same-id', 'tasks', { data: { from: 'tasks' } }))
      await saveOfflineData('tags', makeData('same-id', 'tags', { data: { from: 'tags' } }))

      const fromTasks = await getOfflineData<any>('tasks', 'same-id')
      const fromTags = await getOfflineData<any>('tags', 'same-id')

      expect(fromTasks?.data.from).toBe('tasks')
      expect(fromTags?.data.from).toBe('tags')
    })

    it('重复保存同一 key 是覆盖而不是追加（边界）', async () => {
      await saveOfflineData('tasks', makeData('task-1', 'tasks', { data: { v: 1 } }))
      await saveOfflineData('tasks', makeData('task-1', 'tasks', { data: { v: 2 } }))

      const all = await getAllOfflineData<any>('tasks')
      expect(all).toHaveLength(1)
      expect(all[0].data.v).toBe(2)
    })
  })

  describe('批量与查询（正常 / 边界）', () => {
    it('批量保存多条数据后能全部读回', async () => {
      await batchSaveOfflineData('tasks', [
        makeData('b-1', 'tasks'),
        makeData('b-2', 'tasks'),
        makeData('b-3', 'tasks'),
      ])

      const all = await getAllOfflineData<any>('tasks')
      expect(all).toHaveLength(3)
      expect(all.map(d => d.id).sort()).toEqual(['b-1', 'b-2', 'b-3'])
    })

    it('批量保存空数组不报错（边界）', async () => {
      await expect(batchSaveOfflineData('tasks', [])).resolves.toBeUndefined()
      expect(await getAllOfflineData('tasks')).toHaveLength(0)
    })

    it('getAllOfflineData 只返回对应 entityType', async () => {
      await saveOfflineData('tasks', makeData('t-1', 'tasks'))
      await saveOfflineData('tags', makeData('g-1', 'tags'))

      const tasks = await getAllOfflineData('tasks')
      const tags = await getAllOfflineData('tags')

      expect(tasks).toHaveLength(1)
      expect(tasks[0].entityType).toBe('tasks')
      expect(tags).toHaveLength(1)
      expect(tags[0].entityType).toBe('tags')
    })

    it('getUnsyncedData 只返回 synced=false 的数据', async () => {
      await saveOfflineData('tasks', makeData('u-1', 'tasks', { synced: false }))
      await saveOfflineData('tasks', makeData('u-2', 'tasks', { synced: true }))
      await saveOfflineData('tasks', makeData('u-3', 'tasks', { synced: false }))

      const unsynced = await getUnsyncedData<any>('tasks')

      expect(unsynced).toHaveLength(2)
      expect(unsynced.map(d => d.id).sort()).toEqual(['u-1', 'u-3'])
    })

    it('删除单条数据后不再能读回', async () => {
      await saveOfflineData('tasks', makeData('d-1', 'tasks'))
      await deleteOfflineData('tasks', 'd-1')

      expect(await getOfflineData('tasks', 'd-1')).toBeNull()
    })

    it('删除不存在的 id 不报错（边界）', async () => {
      await expect(deleteOfflineData('tasks', 'ghost')).resolves.toBeUndefined()
    })

    it('clearOfflineData 只清理指定 entityType', async () => {
      await saveOfflineData('tasks', makeData('c-1', 'tasks'))
      await saveOfflineData('tasks', makeData('c-2', 'tasks'))
      await saveOfflineData('tags', makeData('c-3', 'tags'))

      await clearOfflineData('tasks')

      expect(await getAllOfflineData('tasks')).toHaveLength(0)
      expect(await getAllOfflineData('tags')).toHaveLength(1)
    })
  })

  describe('待同步操作队列（正常 / 边界 / 异常）', () => {
    it('入队后按 status 过滤能取到', async () => {
      await addPendingOperation(makeOperation('op-1'))
      await addPendingOperation(makeOperation('op-2', { status: 'failed' }))

      const pending = await getPendingOperations('pending')
      const failed = await getPendingOperations('failed')

      expect(pending.map(o => o.id)).toEqual(['op-1'])
      expect(failed.map(o => o.id)).toEqual(['op-2'])
    })

    it('不传 status 时返回全部操作', async () => {
      await addPendingOperation(makeOperation('op-1'))
      await addPendingOperation(makeOperation('op-2', { status: 'failed' }))

      const all = await getPendingOperations()
      expect(all).toHaveLength(2)
    })

    it('更新操作是覆盖语义（同 id 只剩一条）', async () => {
      await addPendingOperation(makeOperation('op-1', { retryCount: 0 }))

      await updatePendingOperation(
        makeOperation('op-1', { retryCount: 2, status: 'failed', lastError: 'boom' })
      )

      const all = await getPendingOperations()
      expect(all).toHaveLength(1)
      expect(all[0].retryCount).toBe(2)
      expect(all[0].status).toBe('failed')
      expect(all[0].lastError).toBe('boom')
    })

    it('退避字段 nextRetryAt 能被持久化并读回', async () => {
      const nextRetryAt = Date.now() + 60_000
      await addPendingOperation(makeOperation('op-1', { nextRetryAt }))

      const [op] = await getPendingOperations('pending')
      expect(op.nextRetryAt).toBe(nextRetryAt)
    })

    it('删除操作后队列里不再有它', async () => {
      await addPendingOperation(makeOperation('op-1'))
      await deletePendingOperation('op-1')

      expect(await getPendingOperations()).toHaveLength(0)
      expect(await getPendingOperationsCount()).toBe(0)
    })

    it('清空队列把所有操作都清掉', async () => {
      await addPendingOperation(makeOperation('op-1'))
      await addPendingOperation(makeOperation('op-2'))

      await clearPendingOperations()

      expect(await getPendingOperations()).toHaveLength(0)
    })

    it('pending 数量与实际入队条数一致', async () => {
      expect(await getPendingOperationsCount()).toBe(0)

      await addPendingOperation(makeOperation('op-1'))
      await addPendingOperation(makeOperation('op-2'))
      await addPendingOperation(makeOperation('op-3'))

      expect(await getPendingOperationsCount()).toBe(3)
    })
  })

  describe('网络状态持久化（正常 / 边界）', () => {
    it('保存后能读回网络状态', async () => {
      await saveNetworkStatus({
        isOnline: false,
        lastOnlineAt: new Date('2024-05-01T10:00:00.000Z'),
        connectionType: 'wifi',
      })

      const status = await getNetworkStatus()

      expect(status?.isOnline).toBe(false)
      expect(status?.connectionType).toBe('wifi')
      expect(status?.lastOnlineAt).toBeInstanceOf(Date)
    })

    it('没有任何记录时返回 null（边界）', async () => {
      expect(await getNetworkStatus()).toBeNull()
    })

    it('重复保存网络状态是覆盖而不是追加（边界：固定主键 current）', async () => {
      await saveNetworkStatus({ isOnline: true })
      await saveNetworkStatus({ isOnline: false })

      const status = await getNetworkStatus()
      expect(status?.isOnline).toBe(false)
      expect(await getPendingOperationsCount()).toBe(0)
    })
  })

  describe('工具函数与连接生命周期（正常 / 异常）', () => {
    it('generateOfflineId 生成时间戳+随机串且不重复', () => {
      const id1 = generateOfflineId()
      const id2 = generateOfflineId()

      expect(id1).toMatch(/^\d+_[a-z0-9]+$/)
      expect(id1).not.toBe(id2)
    })

    it('generateId 是 generateOfflineId 的别名', () => {
      expect(generateId()).toMatch(/^\d+_[a-z0-9]+$/)
    })

    it('isIndexedDBAvailable 在有 indexedDB 时为 true', () => {
      expect(isIndexedDBAvailable()).toBe(true)
    })

    it('isIndexedDBAvailable 在没有 indexedDB 时为 false（异常边界）', () => {
      delete (globalThis as any).indexedDB
      expect(isIndexedDBAvailable()).toBe(false)
    })

    it('closeDatabase 之后重新操作会自动重建连接（跨会话持久化）', async () => {
      await saveOfflineData('tasks', makeData('persist-1', 'tasks'))

      closeDatabase()

      const reloaded = await getOfflineData<any>('tasks', 'persist-1')
      expect(reloaded?.id).toBe('persist-1')
    })
  })
})
