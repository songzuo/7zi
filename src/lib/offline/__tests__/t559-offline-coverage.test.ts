/**
 * T559 新增覆盖（offline 同步队列 + 批量/查询边界）
 *
 * 覆盖此前零/弱覆盖面：sync-manager 的 FIFO 排序、指数退避与 nextRetryAt 跳过、
 * 冲突策略（client-wins 强制 / server-wins 放弃）、超重试上限转 failed、
 * retryFailed 重置、setOnline 离线→在线自动同步触发（fake timers）；
 * offline-store 的批量覆盖语义、批量后查询、重复 add 冲突。
 *
 * 外部边界：IndexedDB（fake-indexeddb 替身）、同步传输层（setSyncTransport 注入）、
 * 定时器（fake timers）。被测实现全部真实运行。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  batchSaveOfflineData,
  getAllOfflineData,
  getOfflineData,
  addPendingOperation,
  getPendingOperations,
  closeDatabase,
} from '../offline-store'
import {
  useSyncManager,
  setSyncTransport,
  createSyncOperation,
} from '../sync-manager'
import type { OfflineData, PendingOperation } from '../types'
import { createFakeIndexedDB, type FakeIndexedDBController } from './helpers/fake-indexeddb'

function makeData(id: string, over: Partial<OfflineData<any>> = {}): OfflineData<any> {
  return {
    id,
    entityType: 'tasks',
    data: { title: `draft-${id}` },
    localVersion: 1,
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
    synced: false,
    ...over,
  }
}

function makeOp(id: string, over: Partial<PendingOperation> = {}): PendingOperation {
  return {
    id,
    type: 'update',
    entityType: 'tasks',
    entityId: `entity-${id}`,
    data: { value: id },
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    retryCount: 0,
    status: 'pending',
    ...over,
  }
}

describe('T559 offline 批量与查询边界', () => {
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

  it('batchSave 后逐条可读回且同批重复 id 后写覆盖（边界）', async () => {
    await batchSaveOfflineData('tasks', [
      makeData('b-1'),
      makeData('b-2', { data: { v: 1 } }),
      makeData('b-2', { data: { v: 2 } }),
    ])
    const all = await getAllOfflineData<any>('tasks')
    expect(all).toHaveLength(2)
    expect((await getOfflineData<any>('tasks', 'b-2'))?.data.v).toBe(2)
    expect((await getOfflineData<any>('tasks', 'b-1'))?.data).toEqual({ title: 'draft-b-1' })
  })

  it('addPendingOperation 重复 id 抛 ConstraintError（异常）', async () => {
    await addPendingOperation(makeOp('dup'))
    await expect(addPendingOperation(makeOp('dup'))).rejects.toThrow()
  })

  it('getPendingOperations 按 status 过滤 synced 状态', async () => {
    await addPendingOperation(makeOp('s-1', { status: 'synced' }))
    await addPendingOperation(makeOp('s-2', { status: 'pending' }))
    const synced = await getPendingOperations('synced')
    expect(synced.map(o => o.id)).toEqual(['s-1'])
  })
})

describe('T559 sync-manager 同步行为（fake timers）', () => {
  let fake: FakeIndexedDBController

  beforeEach(() => {
    fake = createFakeIndexedDB('offline-storage')
    fake.install()
    closeDatabase()
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    })
    vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'))
    const st = useSyncManager.getState()
    st.stopAutoSync()
    useSyncManager.setState({
      isOnline: true,
      isSyncing: false,
      pendingCount: 0,
      lastSyncAt: null,
      lastSyncResult: null,
      conflictCount: 0,
      config: {
        autoSyncInterval: 30000,
        maxRetryCount: 3,
        retryDelay: 5000,
        batchSize: 50,
        offlineEnabled: true,
        conflictResolution: 'server-wins',
      },
    })
  })

  afterEach(() => {
    setSyncTransport(null)
    useSyncManager.getState().stopAutoSync()
    vi.useRealTimers()
    closeDatabase()
    fake.uninstall()
  })

  it('startSync 按 createdAt FIFO 顺序处理（正常）', async () => {
    const order: string[] = []
    setSyncTransport(async op => {
      order.push(op.id)
      return { success: true }
    })
    // 乱序入队：后入队的 createdAt 更早
    await addPendingOperation(
      makeOp('late', { createdAt: new Date('2024-01-01T00:02:00.000Z') })
    )
    await addPendingOperation(
      makeOp('early', { createdAt: new Date('2024-01-01T00:01:00.000Z') })
    )

    const result = await useSyncManager.getState().startSync()
    expect(result.successCount).toBe(2)
    expect(order).toEqual(['early', 'late'])
    expect(useSyncManager.getState().pendingCount).toBe(0)
  })

  it('传输失败时指数退避：retryCount+1 且 nextRetryAt 按 2^n 增长（边界）', async () => {
    setSyncTransport(async () => ({ success: false, error: 'Network error' }))
    await addPendingOperation(makeOp('op-1', { retryCount: 1 }))

    const t0 = Date.now()
    const result = await useSyncManager.getState().startSync()
    expect(result.failedCount).toBe(1)

    const [op] = await getPendingOperations('pending')
    expect(op.retryCount).toBe(2)
    expect(op.nextRetryAt).toBe(t0 + 5000 * Math.pow(2, 1))
  })

  it('nextRetryAt 未到的操作本轮跳过（边界）', async () => {
    const transport = vi.fn(async () => ({ success: true }))
    setSyncTransport(transport)
    await addPendingOperation(makeOp('future', { nextRetryAt: Date.now() + 60_000 }))

    const result = await useSyncManager.getState().startSync()
    expect(result.successCount).toBe(0)
    expect(transport).not.toHaveBeenCalled()
    expect(await getPendingOperations('pending')).toHaveLength(1)
  })

  it('超过 maxRetryCount 后转 failed（异常边界）', async () => {
    setSyncTransport(async () => ({ success: false, error: 'Network error' }))
    await addPendingOperation(makeOp('op-1', { retryCount: 3 })) // 已达上限 3

    const result = await useSyncManager.getState().startSync()
    expect(result.failedCount).toBe(1)
    const failed = await getPendingOperations('failed')
    expect(failed).toHaveLength(1)
    expect(failed[0].lastError).toBe('Max retry count exceeded')
  })

  it('retryFailed 把 failed 重置为 pending 且 retryCount 归零', async () => {
    setSyncTransport(async () => ({ success: true }))
    await addPendingOperation(
      makeOp('op-1', { status: 'failed', retryCount: 3, lastError: 'boom' })
    )

    await useSyncManager.getState().retryFailed()
    // 重置后立即同步（在线）成功 → 队列清空
    expect(await getPendingOperations()).toHaveLength(0)
  })

  it('client-wins 冲突时以 _force 重发并计入成功与冲突数', async () => {
    useSyncManager.getState().updateConfig({ conflictResolution: 'client-wins' })
    const seen: PendingOperation[] = []
    setSyncTransport(async op => {
      seen.push(op)
      if ((op.data as any)._force) return { success: true }
      return { success: false, error: 'Conflict' }
    })
    await addPendingOperation(makeOp('op-1'))

    const result = await useSyncManager.getState().startSync()
    expect(result.successCount).toBe(1)
    expect(result.conflictCount).toBe(1)
    expect(seen).toHaveLength(2)
    expect((seen[1].data as any)._force).toBe(true)
  })

  it('server-wins 冲突时放弃本地更改并计入失败+冲突（异常）', async () => {
    setSyncTransport(async () => ({ success: false, error: 'Conflict' }))
    await addPendingOperation(makeOp('op-1', { retryCount: 3 }))

    const result = await useSyncManager.getState().startSync()
    expect(result.conflictCount).toBe(1)
    expect(result.failedCount).toBe(1)
    expect(result.successCount).toBe(0)
    expect(await getPendingOperations('failed')).toHaveLength(1)
  })

  it('setOnline 离线→在线时自动触发同步（fake timers）', async () => {
    const transport = vi.fn(async () => ({ success: true }))
    setSyncTransport(transport)
    useSyncManager.getState().setOnline(false)
    await addPendingOperation(makeOp('op-1'))

    // 恢复在线：触发自动同步；fake timers 下等待微任务/定时器推进
    useSyncManager.getState().setOnline(true)
    await vi.waitFor(() => expect(transport).toHaveBeenCalled())
    expect(await getPendingOperations('pending')).toHaveLength(0)
  })

  it('createSyncOperation 入队后可被同步消费（正常）', async () => {
    setSyncTransport(async () => ({ success: true }))
    const id = await createSyncOperation('create', 'tasks', 'task-99', { title: 'x' })
    expect(typeof id).toBe('string')
    expect(id.length).toBeGreaterThan(0)

    // addToQueue 在线时延迟 1000ms 触发同步 → fake timers 推进
    vi.advanceTimersByTime(1000)
    await vi.waitFor(() => expect(useSyncManager.getState().pendingCount).toBe(0))
  })
})
