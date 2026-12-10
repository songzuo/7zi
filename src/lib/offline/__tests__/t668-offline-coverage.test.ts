/**
 * T668 离线同步覆盖补齐（offline-store / sync-manager / useOfflineSync / types / index）
 * 外部边界：IndexedDB fake（helpers/fake-indexeddb）、transport 注入、fake timers、console。
 * 被测实现真实运行；不 mock 被测模块。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import {
  saveOfflineData, getOfflineData, getAllOfflineData, getUnsyncedData,
  deleteOfflineData, clearOfflineData, addPendingOperation, updatePendingOperation,
  getPendingOperations, deletePendingOperation, clearPendingOperations,
  getPendingOperationsCount, saveNetworkStatus, getNetworkStatus,
  generateId, generateOfflineId, isIndexedDBAvailable, closeDatabase, batchSaveOfflineData,
} from '../offline-store'
import {
  useSyncManager, setSyncTransport, getSyncTransport, defaultSyncTransport,
  getSyncSummary, createSyncOperation, initNetworkListener,
} from '../sync-manager'
import { useOfflineSync, usePendingCount, useOfflineData, useOfflineReady, useOnline, useNetworkStatus } from '../useOfflineSync'
import { DEFAULT_SYNC_CONFIG, STORAGE_KEYS, OFFLINE_ENTITIES } from '../types'
import * as offlineIndex from '../index'
import { createFakeIndexedDB, type FakeIndexedDBController } from './helpers/fake-indexeddb'

const data = (id: string, over: any = {}): any => ({
  id, entityType: 'tasks', data: { v: id }, localVersion: 1, updatedAt: new Date(), synced: false, ...over,
})
const op = (id: string, over: any = {}): any => ({
  id, type: 'update', entityType: 'tasks', entityId: `e-${id}`, data: { v: id },
  createdAt: new Date(), retryCount: 0, status: 'pending', ...over,
})

let fake: FakeIndexedDBController
beforeEach(() => {
  fake = createFakeIndexedDB('offline-storage'); fake.install(); closeDatabase()
  useSyncManager.getState().stopAutoSync()
  useSyncManager.setState({
    isOnline: true, isSyncing: false, pendingCount: 0, lastSyncAt: null, lastSyncResult: null, conflictCount: 0,
    config: { ...DEFAULT_SYNC_CONFIG },
    networkStatus: { isOnline: true },
  })
  setSyncTransport(async () => ({ success: true }))
})
afterEach(() => {
  useSyncManager.getState().stopAutoSync(); setSyncTransport(null); closeDatabase(); fake.uninstall(); vi.useRealTimers(); vi.restoreAllMocks()
})

describe('T668 offline-store 数据 CRUD', () => {
  it('save+get 往返保留 payload 与 synced 标志', async () => {
    await saveOfflineData('tasks', data('1', { synced: true }))
    const r: any = await getOfflineData('tasks', '1')
    expect(r.data).toEqual({ v: '1' }); expect(r.synced).toBe(true)
  })
  it('get 不存在返回 null', async () => { expect(await getOfflineData('tasks', 'nope')).toBeNull() })
  it('get 按 entityType 隔离（异类型同 id 不命中）', async () => {
    await saveOfflineData('tasks', data('1')); expect(await getOfflineData('tags' as any, '1')).toBeNull()
  })
  it('save 同键覆盖', async () => {
    await saveOfflineData('tasks', data('1')); await saveOfflineData('tasks', data('1', { data: { v: 'x' } }))
    expect(((await getOfflineData<any>('tasks', '1')) as any).data.v).toBe('x')
    expect(await getAllOfflineData('tasks')).toHaveLength(1)
  })
  it('getAll 只返回本类型', async () => {
    await batchSaveOfflineData('tasks', [data('a'), data('b')]); await saveOfflineData('tags' as any, data('c', { entityType: 'tags' }))
    expect((await getAllOfflineData('tasks')).map((d: any) => d.id).sort()).toEqual(['a', 'b'])
  })
  it('getUnsynced 只返回 synced=false', async () => {
    await batchSaveOfflineData('tasks', [data('u'), data('s', { synced: true })])
    expect((await getUnsyncedData('tasks')).map((d: any) => d.id)).toEqual(['u'])
  })
  it('deleteOfflineData 删除后 get 为 null 且幂等', async () => {
    await saveOfflineData('tasks', data('d')); await deleteOfflineData('tasks', 'd')
    expect(await getOfflineData('tasks', 'd')).toBeNull()
    await expect(deleteOfflineData('tasks', 'd')).resolves.toBeUndefined()
  })
  it('clearOfflineData 只清本类型', async () => {
    await batchSaveOfflineData('tasks', [data('a'), data('b')]); await saveOfflineData('tags' as any, data('c', { entityType: 'tags' }))
    await clearOfflineData('tasks')
    expect(await getAllOfflineData('tasks')).toHaveLength(0); expect(await getAllOfflineData('tags' as any)).toHaveLength(1)
  })
  it('batchSave 空数组不抛且无副作用', async () => {
    await expect(batchSaveOfflineData('tasks', [])).resolves.toBeUndefined()
    expect(await getAllOfflineData('tasks')).toHaveLength(0)
  })
})

describe('T668 offline-store 操作队列与网络状态', () => {
  it('add+update+get(status) 往返', async () => {
    await addPendingOperation(op('o1')); await updatePendingOperation(op('o1', { status: 'failed', retryCount: 2, lastError: 'x' }))
    const failed: any = await getPendingOperations('failed'); expect(failed[0].retryCount).toBe(2); expect(failed[0].lastError).toBe('x')
  })
  it('getPendingOperations 无参返回全部状态', async () => {
    await addPendingOperation(op('a')); await addPendingOperation(op('b', { status: 'failed' }))
    expect(await getPendingOperations()).toHaveLength(2)
  })
  it('deletePendingOperation + count 同步下降', async () => {
    await addPendingOperation(op('a')); await addPendingOperation(op('b')); expect(await getPendingOperationsCount()).toBe(2)
    await deletePendingOperation('a'); expect(await getPendingOperationsCount()).toBe(1)
  })
  it('clearPendingOperations 清空且 count=0', async () => {
    await addPendingOperation(op('a')); await clearPendingOperations(); expect(await getPendingOperationsCount()).toBe(0)
  })
  it('saveNetworkStatus/getNetworkStatus 往返', async () => {
    await saveNetworkStatus({ isOnline: false, connectionType: 'cellular', downlink: 5, rtt: 80 } as any)
    const s: any = await getNetworkStatus(); expect(s.isOnline).toBe(false); expect(s.connectionType).toBe('cellular'); expect(s.rtt).toBe(80)
  })
  it('getNetworkStatus 无记录返回 null', async () => { expect(await getNetworkStatus()).toBeNull() })
  it('generateId 格式与唯一性（多次不重复）', () => {
    const ids = new Set(Array.from({ length: 50 }, () => generateId())); expect(ids.size).toBe(50)
    expect(generateId()).toMatch(/^\d+_[a-z0-9]+$/)
  })
  it('generateOfflineId 与 generateId 同源格式', () => { expect(generateOfflineId()).toMatch(/^\d+_[a-z0-9]+$/) })
  it('isIndexedDBAvailable 在 fake 安装时为 true', () => { expect(isIndexedDBAvailable()).toBe(true) })
  it('closeDatabase 后再次操作可重开（惰性重连）', async () => {
    await saveOfflineData('tasks', data('r')); closeDatabase(); await saveOfflineData('tasks', data('r2'))
    expect(await getOfflineData('tasks', 'r2')).not.toBeNull()
  })
})

describe('T668 sync-manager 行为', () => {
  const reset = () => useSyncManager.setState({ isOnline: true, isSyncing: false, pendingCount: 0, conflictCount: 0, lastSyncResult: null, config: { ...DEFAULT_SYNC_CONFIG } })
  it('startSync 离线时短路返回零计数', async () => {
    reset(); useSyncManager.getState().setOnline(false)
    const r = await useSyncManager.getState().startSync(); expect(r).toMatchObject({ successCount: 0, failedCount: 0, errors: [] })
  })
  it('startSync 进行中并发调用短路', async () => {
    reset(); await addPendingOperation(op('c1')); setSyncTransport(async () => { await new Promise(r => setTimeout(r, 20)); return { success: true } })
    const p1 = useSyncManager.getState().startSync(); const r2 = await useSyncManager.getState().startSync()
    expect(r2.successCount).toBe(0); await p1
  })
  it('startSync 成功删除操作并更新 lastSyncAt/pendingCount', async () => {
    reset(); await addPendingOperation(op('s1')); const r = await useSyncManager.getState().startSync()
    expect(r.successCount).toBe(1); expect(await getPendingOperations()).toHaveLength(0)
    expect(useSyncManager.getState().lastSyncAt).toBeInstanceOf(Date); expect(useSyncManager.getState().pendingCount).toBe(0)
  })
  it('startSync 传输失败指数退避 retryCount+1 并回 pending', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.setSystemTime(new Date('2024-06-01T00:00:00Z')); reset()
    setSyncTransport(async () => ({ success: false, error: 'Network error' })); await addPendingOperation(op('f1'))
    const r = await useSyncManager.getState().startSync(); expect(r.failedCount).toBe(1)
    const [o]: any = await getPendingOperations('pending'); expect(o.retryCount).toBe(1); expect(o.nextRetryAt).toBe(Date.now() + 5000)
    await vi.runAllTimersAsync()
  })
  it('startSync 超 maxRetry 转 failed', async () => {
    reset(); setSyncTransport(async () => ({ success: false, error: 'Network error' }))
    await addPendingOperation(op('f2', { retryCount: DEFAULT_SYNC_CONFIG.maxRetryCount }))
    await useSyncManager.getState().startSync()
    const [o]: any = await getPendingOperations('failed'); expect(o.lastError).toContain('Max retry')
  })
  it('processOperation conflict client-wins 强制重发并计 conflictCount', async () => {
    reset(); useSyncManager.getState().updateConfig({ conflictResolution: 'client-wins' })
    let calls = 0; setSyncTransport(async (o: any) => { calls++; return calls === 1 ? { success: false, error: 'Conflict' } : { success: true } })
    expect(await useSyncManager.getState().processOperation(op('x'))).toBe(true)
    expect(calls).toBe(2); expect(useSyncManager.getState().conflictCount).toBe(1)
  })
  it('processOperation server-wins 冲突返回 false 且计 conflict', async () => {
    reset(); setSyncTransport(async () => ({ success: false, error: 'Conflict' }))
    expect(await useSyncManager.getState().processOperation(op('x'))).toBe(false); expect(useSyncManager.getState().conflictCount).toBe(1)
  })
  it('processOperation transport 抛错返回 false 不上抛', async () => {
    reset(); setSyncTransport(async () => { throw new Error('boom') })
    await expect(useSyncManager.getState().processOperation(op('x'))).resolves.toBe(false)
  })
  it('retryFailed 重置 failed 并在线同步', async () => {
    reset(); await addPendingOperation(op('rf', { status: 'failed', retryCount: 3, lastError: 'e' }))
    await useSyncManager.getState().retryFailed(); expect(await getPendingOperations()).toHaveLength(0)
  })
  it('clearQueue 清空存储并 pendingCount=0', async () => {
    await addPendingOperation(op('a')); await useSyncManager.getState().clearQueue()
    expect(await getPendingOperationsCount()).toBe(0); expect(useSyncManager.getState().pendingCount).toBe(0)
  })
  it('refreshPendingCount 读存储计数', async () => {
    await addPendingOperation(op('a')); await addPendingOperation(op('b')); await useSyncManager.getState().refreshPendingCount()
    expect(useSyncManager.getState().pendingCount).toBe(2)
  })
  it('updateConfig 合并且 autoSyncInterval 触发重启定时器', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    useSyncManager.getState().updateConfig({ autoSyncInterval: 12345, batchSize: 7 })
    expect(useSyncManager.getState().config.batchSize).toBe(7); expect(useSyncManager.getState().syncInterval).not.toBeNull()
    useSyncManager.getState().stopAutoSync(); expect(useSyncManager.getState().syncInterval).toBeNull()
  })
  it('setOnline 离线→在线触发自动同步（浮动 Promise 已捕获）', async () => {
    reset(); useSyncManager.getState().setOnline(false); await addPendingOperation(op('auto'))
    useSyncManager.getState().setOnline(true)
    await waitFor(() => expect(useSyncManager.getState().lastSyncResult?.successCount).toBe(1))
  })
  it('setSyncTransport(null) 恢复默认且 getSyncTransport 一致', () => {
    setSyncTransport(async () => ({ success: true })); expect(getSyncTransport()).not.toBe(defaultSyncTransport)
    setSyncTransport(null); expect(getSyncTransport()).toBe(defaultSyncTransport)
  })
  it('defaultSyncTransport 返回 success 布尔结构', async () => {
    const r = await defaultSyncTransport(op('x')); expect(typeof r.success).toBe('boolean'); if (!r.success) expect(r.error).toBeTruthy()
  })
  it('getSyncSummary 反映状态', async () => {
    useSyncManager.setState({ isOnline: false, pendingCount: 3 })
    expect(getSyncSummary()).toMatchObject({ isOnline: false, pendingCount: 3 })
  })
  it('createSyncOperation 入队返回 id 且 pendingCount+1', async () => {
    useSyncManager.getState().setOnline(false) // 离线避免延迟自动同步干扰
    const id = await createSyncOperation('create', 'tasks', 'e9', { v: 1 })
    expect(typeof id).toBe('string'); expect(await getPendingOperationsCount()).toBe(1)
  })
  it('addToQueue 在线 1s 后延迟触发同步（fake timers）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.setSystemTime(new Date('2024-01-01T00:00:00Z')); reset()
    const id = await useSyncManager.getState().addToQueue({ type: 'create', entityType: 'tasks', entityId: 'e1', data: {} })
    expect(id).toBeTruthy(); await vi.advanceTimersByTimeAsync(1000)
    expect(useSyncManager.getState().lastSyncResult?.successCount).toBe(1)
  })
  it('initNetworkListener online/offline 事件切换状态且清理移除监听', async () => {
    const cleanup = initNetworkListener()
    act(() => { window.dispatchEvent(new Event('offline')) }); expect(useSyncManager.getState().isOnline).toBe(false)
    await waitFor(() => expect(useSyncManager.getState().networkStatus.isOnline).toBe(false))
    act(() => { window.dispatchEvent(new Event('online')) }); expect(useSyncManager.getState().isOnline).toBe(true)
    cleanup(); act(() => { window.dispatchEvent(new Event('offline')) }); expect(useSyncManager.getState().isOnline).toBe(true)
  })
})

describe('T668 types/index 常量', () => {
  it('DEFAULT_SYNC_CONFIG 关键默认值', () => {
    expect(DEFAULT_SYNC_CONFIG).toMatchObject({ autoSyncInterval: 30000, maxRetryCount: 3, retryDelay: 5000, batchSize: 50, offlineEnabled: true, conflictResolution: 'server-wins' })
  })
  it('STORAGE_KEYS/OFFLINE_ENTITIES 非空且无重复值', () => {
    expect(Object.values(STORAGE_KEYS).length).toBe(new Set(Object.values(STORAGE_KEYS)).size)
    expect(Object.values(OFFLINE_ENTITIES)).toContain('tasks')
    expect(Object.keys(STORAGE_KEYS)).toContain('SYNC_QUEUE')
  })
  it('index 桶文件导出核心符号', () => {
    const keys = Object.keys(offlineIndex)
    expect(keys).toContain('useSyncManager'); expect(keys).toContain('saveOfflineData'); expect(keys).toContain('useOfflineSync')
  })
})

describe('T668 Hooks（useOfflineSync/usePendingCount/useOfflineData/useOfflineReady）', () => {
  it('useOfflineSync 暴露状态与函数', () => {
    const { result } = renderHook(() => useOfflineSync())
    expect(result.current.isOnline).toBe(true); expect(typeof result.current.syncNow).toBe('function')
    expect(typeof result.current.queueOperation).toBe('function'); expect(result.current.networkStatus.isOnline).toBe(true)
  })
  it('useOnline/useNetworkStatus 镜像 store', () => {
    useSyncManager.setState({ isOnline: false, networkStatus: { isOnline: false } })
    const a = renderHook(() => useOnline()); const b = renderHook(() => useNetworkStatus())
    expect(a.result.current).toBe(false); expect(b.result.current.isOnline).toBe(false)
  })
  it('usePendingCount 初始读取存储计数', async () => {
    await addPendingOperation(op('a')); await addPendingOperation(op('b'))
    const { result } = renderHook(() => usePendingCount())
    await waitFor(() => expect(result.current).toBe(2))
  })
  it('useOfflineData 加载已有数据后 loading=false', async () => {
    await saveOfflineData('tasks', data('h1', { data: { title: 'hi' } }))
    const { result } = renderHook(() => useOfflineData<any>('tasks', 'h1'))
    await waitFor(() => expect(result.current.loading).toBe(false)); expect(result.current.data?.title).toBe('hi')
  })
  it('useOfflineData 不存在数据 data=null 无 error', async () => {
    const { result } = renderHook(() => useOfflineData<any>('tasks', 'missing'))
    await waitFor(() => expect(result.current.loading).toBe(false)); expect(result.current.data).toBeNull(); expect(result.current.error).toBeNull()
  })
  it('useOfflineData saveData 在线落盘并可读回', async () => {
    const { result } = renderHook(() => useOfflineData<any>('tasks', 'sv1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { expect(await result.current.saveData({ v: 9 })).toBe(true) })
    expect(((await getOfflineData<any>('tasks', 'sv1')) as any).data.v).toBe(9)
  })
  it('useOfflineData saveData 离线只落盘不入队', async () => {
    const before = await getPendingOperationsCount(); useSyncManager.setState({ isOnline: false }); Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    const { result } = renderHook(() => useOfflineData<any>('tasks', 'sv2'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { expect(await result.current.saveData({ v: 1 })).toBe(true) })
    // 允许延迟同步入队时序：离线分支不应新增 pending（saveData 内部 if(isOnline) 跳过）
    expect(await getPendingOperationsCount()).toBe(before); Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  })
  it('useOfflineData deleteData 清数据并返回 true', async () => {
    await saveOfflineData('tasks', data('del1'))
    const { result } = renderHook(() => useOfflineData<any>('tasks', 'del1'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => { expect(await result.current.deleteData()).toBe(true) })
    expect(result.current.data).toBeNull(); expect(await getOfflineData('tasks', 'del1')).toBeNull()
  })
  it('useOfflineReady 无缓存时 isReady=true hasData=false', async () => {
    const { result } = renderHook(() => useOfflineReady())
    await waitFor(() => expect(result.current.isReady).toBe(true)); expect(result.current.hasData).toBe(false)
  })
  it('useOfflineReady 有任务缓存时 hasData=true', async () => {
    await saveOfflineData('tasks', data('c1'))
    const { result } = renderHook(() => useOfflineReady())
    await waitFor(() => expect(result.current.isReady).toBe(true)); expect(result.current.hasData).toBe(true)
  })
  it('useOfflineSync.syncNow 等价 startSync 结果', async () => {
    await addPendingOperation(op('sn'))
    const { result } = renderHook(() => useOfflineSync())
    await act(async () => { const r = await result.current.syncNow(); expect(r.successCount).toBe(1) })
  })
  it('useOfflineSync.queueOperation 入队', async () => {
    useSyncManager.getState().setOnline(false)
    const { result } = renderHook(() => useOfflineSync())
    await act(async () => { const id = await result.current.queueOperation('delete', 'tasks', 'e1', {}); expect(id).toBeTruthy() })
    expect(await getPendingOperationsCount()).toBe(1)
  })
})

describe('T668 回归：浮动 Promise 无 catch（B-04 相关）', () => {
  // 原指 sync-manager:472 / useOfflineSync:130,138 当前均已带 .catch；
  // 同域其余定时器/自动同步浮动 Promise 已补 .catch(() => {})。以下用例锁死行为：
  // 存储层故障时这些路径不得产生 unhandled rejection（以错误不应冒泡、Hook 保持可用断言）。
  it('usePendingCount 存储故障时不崩溃且保持 0', async () => {
    fake.uninstall(); (globalThis as any).indexedDB = { open: () => { const r: any = {}; queueMicrotask(() => r.onerror?.()); return r } }
    closeDatabase()
    const { result } = renderHook(() => usePendingCount())
    await act(async () => { await new Promise(r => setTimeout(r, 30)) })
    expect(result.current).toBe(0)
  })
  it('60s 刷新定时器在 refreshPendingCount 故障时不产生未捕获异常', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    const spy = vi.spyOn(useSyncManager.getState(), 'refreshPendingCount').mockRejectedValue(new Error('idb down'))
    const { unmount } = renderHook(() => useOfflineSync())
    await act(async () => { await vi.advanceTimersByTimeAsync(60000) })
    unmount(); spy.mockRestore()
  })
  it('autoSync 定时器在 startSync 故障路径下不抛出到定时器回调', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.setSystemTime(new Date('2024-01-01T00:00:00Z'))
    const spy = vi.spyOn(useSyncManager.getState(), 'startSync').mockRejectedValue(new Error('down'))
    useSyncManager.getState().startAutoSync()
    await vi.advanceTimersByTimeAsync(30000); expect(spy).toHaveBeenCalled()
    useSyncManager.getState().stopAutoSync(); spy.mockRestore()
  })
  it('initNetworkListener 初始化失败（存储拒绝）不产生未捕获 rejection', async () => {
    fake.uninstall(); (globalThis as any).indexedDB = { open: () => { const r: any = {}; queueMicrotask(() => r.onerror?.()); return r } }
    closeDatabase(); const errors: unknown[] = []
    const onUnhandled = (e: PromiseRejectionEvent) => errors.push(e.reason)
    process.on?.('unhandledRejection', onUnhandled as any)
    const cleanup = initNetworkListener(); await new Promise(r => setTimeout(r, 30)); cleanup()
    expect(errors).toHaveLength(0)
  })
})
