/**
 * 离线同步管理器
 * @module lib/offline/sync-manager
 * @description 管理离线数据同步的核心逻辑
 */

import { create } from 'zustand'
import {
  type PendingOperation,
  type SyncResult,
  type SyncConfig,
  type NetworkStatus,
  type OfflineEntityType,
  DEFAULT_SYNC_CONFIG,
} from './types'
import {
  getPendingOperations,
  deletePendingOperation,
  updatePendingOperation,
  getPendingOperationsCount,
  saveNetworkStatus,
  getNetworkStatus,
  generateId,
} from './offline-store'

/**
 * 同步管理器状态
 */
interface SyncManagerState {
  /** 是否在线 */
  isOnline: boolean
  /** 是否正在同步 */
  isSyncing: boolean
  /** 待同步操作数量 */
  pendingCount: number
  /** 最后同步时间 */
  lastSyncAt: Date | null
  /** 最后同步结果 */
  lastSyncResult: SyncResult | null
  /** 同步配置 */
  config: SyncConfig
  /** 同步间隔定时器 */
  syncInterval: NodeJS.Timeout | null
  /** 最近一次同步过程中遇到的冲突数（processOperation 内部累加） */
  conflictCount: number
  /** 网络状态 */
  networkStatus: NetworkStatus

  // Actions
  /** 设置在线状态 */
  setOnline: (isOnline: boolean) => void
  /** 开始同步 */
  startSync: () => Promise<SyncResult>
  /** 添加操作到队列 */
  addToQueue: (
    operation: Omit<PendingOperation, 'id' | 'createdAt' | 'retryCount' | 'status'>
  ) => Promise<string>
  /** 处理操作 */
  processOperation: (operation: PendingOperation) => Promise<boolean>
  /** 重试失败的操作 */
  retryFailed: () => Promise<void>
  /** 清空队列 */
  clearQueue: () => Promise<void>
  /** 更新配置 */
  updateConfig: (config: Partial<SyncConfig>) => void
  /** 启动自动同步 */
  startAutoSync: () => void
  /** 停止自动同步 */
  stopAutoSync: () => void
  /** 刷新待处理数量 */
  refreshPendingCount: () => Promise<void>
}

/**
 * 同步传输层返回结果
 */
export interface SyncTransportResult {
  success: boolean
  error?: string
}

/**
 * 同步传输层签名
 */
export type SyncTransport = (operation: PendingOperation) => Promise<SyncTransportResult>

/**
 * 默认传输层（模拟 API 调用，实际项目中替换为真实 API）
 */
export async function defaultSyncTransport(
  _operation: PendingOperation
): Promise<SyncTransportResult> {
  // 模拟网络延迟
  await new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 200))

  // 模拟 90% 成功率
  if (Math.random() > 0.1) {
    return { success: true }
  }

  return { success: false, error: 'Network error' }
}

/**
 * 当前使用的传输层。
 *
 * 为什么要可替换：
 *  1. 冲突解决分支（server-wins / client-wins / manual）在默认传输层下
 *     永远走不到 —— 默认实现只可能返回 'Network error'，永远不会返回
 *     'Conflict'，于是 conflictCount 恒为 0，冲突合并逻辑形同虚设。
 *  2. 测试无法确定性地制造「网络失败 / 冲突」两种结局。
 * 所以把传输层做成可替换的依赖（默认仍是上面的模拟实现）。
 */
let syncTransport: SyncTransport = defaultSyncTransport

/**
 * 替换同步传输层；传 undefined / null 恢复默认实现。
 */
export function setSyncTransport(transport?: SyncTransport | null): void {
  syncTransport = transport ?? defaultSyncTransport
}

/**
 * 获取当前同步传输层
 */
export function getSyncTransport(): SyncTransport {
  return syncTransport
}

/**
 * 单条操作的执行结果
 */
interface OperationOutcome {
  /** 是否同步成功 */
  success: boolean
  /** 是否命中冲突 */
  conflict: boolean
}

/**
 * 执行单个待同步操作（内部实现，startSync 与 processOperation 共用）
 */
async function executeOperation(
  operation: PendingOperation,
  config: SyncConfig
): Promise<OperationOutcome> {
  try {
    const result = await syncTransport(operation)

    if (result.success) {
      return { success: true, conflict: false }
    }

    // 处理冲突
    if (result.error === 'Conflict') {
      if (config.conflictResolution === 'client-wins') {
        // 强制覆盖服务器
        const forceResult = await syncTransport({
          ...operation,
          data: { ...operation.data, _force: true },
        })
        return { success: forceResult.success, conflict: true }
      }
      // server-wins / manual：放弃本地更改，交给上层标记为冲突
      return { success: false, conflict: true }
    }

    return { success: false, conflict: false }
  } catch (_error) {
    return { success: false, conflict: false }
  }
}

/**
 * 同步管理器 Store
 */
export const useSyncManager = create<SyncManagerState>((set, get) => ({
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  isSyncing: false,
  pendingCount: 0,
  lastSyncAt: null,
  lastSyncResult: null,
  config: DEFAULT_SYNC_CONFIG,
  syncInterval: null,
  conflictCount: 0,
  networkStatus: {
    isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  },

  setOnline: isOnline => {
    const wasOffline = !get().isOnline && isOnline

    set(state => ({
      isOnline,
      networkStatus: {
        ...state.networkStatus,
        isOnline,
        lastOnlineAt: isOnline ? new Date() : state.networkStatus.lastOnlineAt,
        lastOfflineAt: !isOnline ? new Date() : state.networkStatus.lastOfflineAt,
      },
    }))

    // 保存网络状态失败不阻塞状态更新，但必须可见（IndexedDB 不可用等情形）
    saveNetworkStatus(get().networkStatus).catch((error: unknown) => {
      console.warn('[offline-sync] 网络状态持久化失败', error)
    })

    // 如果从离线恢复到在线，自动开始同步
    if (wasOffline && get().config.offlineEnabled) {
      get().startSync().catch(() => {})
    }
  },

  startSync: async () => {
    const { isOnline, isSyncing, config } = get()

    if (!isOnline || isSyncing) {
      return {
        successCount: 0,
        failedCount: 0,
        conflictCount: 0,
        errors: [],
        duration: 0,
      }
    }

    set({ isSyncing: true })
    const startTime = Date.now()

    const result: SyncResult = {
      successCount: 0,
      failedCount: 0,
      conflictCount: 0,
      errors: [],
      duration: 0,
    }

    try {
      // 获取待同步操作
      const operations = await getPendingOperations('pending')

      // 队列顺序：按创建时间升序（FIFO）。
      // IndexedDB 的 index.getAll 只保证「按索引键 + 主键」排序，不等于入队顺序，
      // 跨会话持久化后更不能依赖插入顺序，所以这里显式按 createdAt 排。
      const sorted = [...operations].sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      )

      // 批量处理
      for (let i = 0; i < sorted.length; i += config.batchSize) {
        const batch = sorted.slice(i, i + config.batchSize)

        for (const operation of batch) {
          // 退避：还没到重试时间的操作本轮跳过（保持 pending）
          if (operation.nextRetryAt && operation.nextRetryAt > Date.now()) {
            continue
          }

          try {
            // 更新状态为 syncing
            await updatePendingOperation({ ...operation, status: 'syncing' })

            const outcome = await executeOperation(operation, config)

            if (outcome.success) {
              // client-wins 强制重发成功同样属于冲突已解决，应计入冲突数
              if (outcome.conflict) {
                result.conflictCount++
              }
              result.successCount++
              await deletePendingOperation(operation.id)
            } else {
              if (outcome.conflict) {
                result.conflictCount++
                result.errors.push({
                  operationId: operation.id,
                  type: 'conflict',
                  message: `Conflict resolved by "${config.conflictResolution}"`,
                  timestamp: new Date(),
                })
              }

              result.failedCount++

              // 检查是否需要重试
              if (operation.retryCount < config.maxRetryCount) {
                // 指数退避：retryDelay * 2^retryCount
                const backoff = config.retryDelay * Math.pow(2, operation.retryCount)
                await updatePendingOperation({
                  ...operation,
                  status: 'pending',
                  retryCount: operation.retryCount + 1,
                  nextRetryAt: Date.now() + backoff,
                })
              } else {
                await updatePendingOperation({
                  ...operation,
                  status: 'failed',
                  lastError: 'Max retry count exceeded',
                })
              }
            }
          } catch (error) {
            result.failedCount++
            result.errors.push({
              operationId: operation.id,
              type: 'unknown',
              message: error instanceof Error ? error.message : 'Unknown error',
              timestamp: new Date(),
            })
          }
        }
      }

      result.duration = Date.now() - startTime

      set({
        isSyncing: false,
        lastSyncAt: new Date(),
        lastSyncResult: result,
      })

      // 刷新待处理数量
      await get().refreshPendingCount()

      return result
    } catch (error) {
      result.errors.push({
        operationId: '',
        type: 'unknown',
        message: error instanceof Error ? error.message : 'Sync failed',
        timestamp: new Date(),
      })

      set({ isSyncing: false, lastSyncResult: result })
      return result
    }
  },

  addToQueue: async operationData => {
    const operation: PendingOperation = {
      id: generateId(),
      ...operationData,
      createdAt: new Date(),
      retryCount: 0,
      status: 'pending',
    }

    await (await import('./offline-store')).addPendingOperation(operation)

    set(state => ({ pendingCount: state.pendingCount + 1 }))

    // 如果在线，尝试立即同步
    if (get().isOnline && get().config.offlineEnabled) {
      // 延迟同步，等待更多操作积累
      setTimeout(() => {
        if (!get().isSyncing) {
          get().startSync().catch(() => {})
        }
      }, 1000)
    }

    return operation.id
  },

  processOperation: async operation => {
    const { config } = get()
    const outcome = await executeOperation(operation, config)

    if (outcome.conflict) {
      set(state => ({ conflictCount: state.conflictCount + 1 }))
    }

    return outcome.success
  },

  retryFailed: async () => {
    const failedOps = await getPendingOperations('failed')

    for (const op of failedOps) {
      await updatePendingOperation({
        ...op,
        status: 'pending',
        retryCount: 0,
        lastError: undefined,
        nextRetryAt: undefined,
      })
    }

    // 开始同步
    if (get().isOnline) {
      await get().startSync()
    }
  },

  clearQueue: async () => {
    const { clearPendingOperations } = await import('./offline-store')
    await clearPendingOperations()
    set({ pendingCount: 0 })
  },

  updateConfig: newConfig => {
    set(state => ({
      config: { ...state.config, ...newConfig },
    }))

    // 如果改变了自动同步间隔，重启定时器
    if (newConfig.autoSyncInterval !== undefined) {
      get().stopAutoSync()
      get().startAutoSync()
    }
  },

  startAutoSync: () => {
    const { config, syncInterval } = get()

    // 先清除旧的定时器
    if (syncInterval) {
      clearInterval(syncInterval)
    }

    // 设置新的定时器
    const interval = setInterval(() => {
      if (get().isOnline && !get().isSyncing) {
        get().startSync().catch(() => {})
      }
    }, config.autoSyncInterval)

    set({ syncInterval: interval })
  },

  stopAutoSync: () => {
    const { syncInterval } = get()
    if (syncInterval) {
      clearInterval(syncInterval)
      set({ syncInterval: null })
    }
  },

  refreshPendingCount: async () => {
    const count = await getPendingOperationsCount()
    set({ pendingCount: count })
  },
}))

// ============================================================================
// 初始化网络监听
// ============================================================================

/**
 * 初始化网络状态监听
 */
export function initNetworkListener(): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }

  const handleOnline = () => {
    useSyncManager.getState().setOnline(true)
  }

  const handleOffline = () => {
    useSyncManager.getState().setOnline(false)
  }

  window.addEventListener('online', handleOnline)
  window.addEventListener('offline', handleOffline)

  // 初始化网络状态
  useSyncManager.getState().setOnline(navigator.onLine)

  // 恢复网络状态（忽略错误）
  getNetworkStatus()
    .then(status => {
      if (status) {
        useSyncManager.setState({ networkStatus: status })
      }
    })
    .catch(() => {})

  // 刷新待处理数量（忽略错误）
  useSyncManager
    .getState()
    .refreshPendingCount()
    .catch(() => {})

  // 返回清理函数
  return () => {
    window.removeEventListener('online', handleOnline)
    window.removeEventListener('offline', handleOffline)
  }
}

/**
 * 获取同步状态摘要
 */
export function getSyncSummary(): {
  isOnline: boolean
  isSyncing: boolean
  pendingCount: number
  lastSyncAt: Date | null
} {
  const state = useSyncManager.getState()
  return {
    isOnline: state.isOnline,
    isSyncing: state.isSyncing,
    pendingCount: state.pendingCount,
    lastSyncAt: state.lastSyncAt,
  }
}

/**
 * 创建待同步操作
 */
export async function createSyncOperation(
  type: PendingOperation['type'],
  entityType: OfflineEntityType,
  entityId: string,
  data: Record<string, unknown>
): Promise<string> {
  return useSyncManager.getState().addToQueue({
    type,
    entityType,
    entityId,
    data,
  })
}

export default useSyncManager
