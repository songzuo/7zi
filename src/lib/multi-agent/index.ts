/**
 * Multi-Agent 协作框架
 * 支持 Agent 间异步消息传递、任务分解、协作协议
 */

// 核心类型 - 类型导出
export type {
  AgentInfo,
  AgentCapability,
  Message,
  MessageHeaders,
  Task,
  SubTask,
  TaskDependency,
  A2AMessage,
  TransportConfig,
  Subscription,
  MessageBusEvent,
  AgentRegistryEvent,
  TaskEvent,
  MultiAgentConfig,
} from './types'

// 核心类型 - 值导出
export {
  MessageType,
  MessagePriority,
  TaskStatus,
  TransportType,
  MultiAgentError,
  MultiAgentErrorType,
} from './types'

// 消息总线
export { MessageBus } from './message-bus'

// Agent 注册表
export { AgentRegistry } from './registry'

// 任务分解引擎
export { TaskDecomposer, DecompositionStrategy } from './task-decomposer'
export type { SubTaskTemplate, TaskTemplate, ITaskDecomposer } from './task-decomposer'

// 协作协议
export { AgentCollaborationProtocol, PROTOCOL_VERSION, PROTOCOL_MESSAGE_TYPES } from './protocol'
export type {
  TaskDelegatePayload,
  TaskStatusPayload,
  TaskResultPayload,
  StateSyncPayload,
  StateQueryPayload,
  CapabilityQueryPayload,
  CapabilityResponsePayload,
  IProtocol,
  IProtocolHandler,
} from './protocol'

// 便捷方法：创建完整的 Multi-Agent 系统
import { MessageBus } from './message-bus'
import { AgentRegistry } from './registry'
import { TaskDecomposer } from './task-decomposer'
import { AgentCollaborationProtocol } from './protocol'
import { TransportType, type MultiAgentConfig } from './types'

export interface MultiAgentSystem {
  messageBus: MessageBus
  registry: AgentRegistry
  taskDecomposer: TaskDecomposer
  createProtocol: (agentId: string) => AgentCollaborationProtocol
  close: () => Promise<void>
}

/**
 * 嵌套配置的深合并工具（B2 / B3）
 *
 * 语义约定：
 *   - 覆盖值 === undefined  → 视为「未提供」，回落默认值（B3：
 *     显式传 `registry: undefined` 不再把默认值打成 undefined）
 *   - 覆盖值 === 0 / '' / false → **原样保留**，绝不被默认值吞掉（B2）
 *   - 覆盖对象里不在默认键集合中的额外键 → 同样保留（便于向前兼容）
 */
function mergeSection<T extends object>(defaults: T, override?: Partial<T> | undefined): T {
  const result: T = { ...defaults }
  if (!override) {
    return result
  }
  const source = override as unknown as Record<string, unknown>
  for (const key of Object.keys(source)) {
    const value = source[key]
    // 只跳过 undefined；0 / false / '' 均为有效用户输入
    if (value !== undefined) {
      result[key as keyof T] = value as unknown as T[keyof T]
    }
  }
  return result
}

/**
 * 判断一个返回值是否为 thenable（可能是永不 settle 的 Promise）
 */
function isThenable(value: unknown): boolean {
  if (value === null) {
    return false
  }
  if (typeof value !== 'object' && typeof value !== 'function') {
    return false
  }
  const then = (value as { then?: unknown }).then
  return typeof then === 'function'
}

/**
 * 创建 Multi-Agent 系统
 */
export function createMultiAgentSystem(config?: Partial<MultiAgentConfig>): MultiAgentSystem {
  // 默认配置
  const defaultConfig: MultiAgentConfig = {
    messageBus: {
      defaultTimeout: 30000,
      maxRetryCount: 3,
      retryDelay: 1000,
      bufferSize: 1000,
    },
    registry: {
      heartbeatInterval: 30000,
      heartbeatTimeout: 90000,
      cleanupInterval: 60000,
    },
    taskDecomposer: {
      maxSubTasks: 10,
      defaultPriority: 2, // NORMAL
      enableAutoRetry: true,
    },
    transport: {
      type: TransportType.MEMORY,
    },
  }

  // B2/B3：嵌套深合并 —— 缺失键回落默认值；显式 undefined 视为未提供；
  //         0 值原样保留（不使用 || 兜底）
  const userConfig = (config ?? {}) as unknown as Record<string, unknown>
  const mergedMessageBus = mergeSection(
    defaultConfig.messageBus,
    userConfig.messageBus as Partial<MultiAgentConfig['messageBus']> | undefined
  )
  const mergedRegistry = mergeSection(
    defaultConfig.registry,
    userConfig.registry as Partial<MultiAgentConfig['registry']> | undefined
  )
  const mergedTaskDecomposer = mergeSection(
    defaultConfig.taskDecomposer,
    userConfig.taskDecomposer as Partial<MultiAgentConfig['taskDecomposer']> | undefined
  )

  // transport 是顶层整体覆盖（B2 明确要求保留该语义），
  // 但顶层显式 undefined（B3）要回落默认 MEMORY 传输
  const userTransport = userConfig.transport as MultiAgentConfig['transport'] | undefined
  const mergedTransport: MultiAgentConfig['transport'] = userTransport
    ? {
        type: userTransport.type ?? defaultConfig.transport.type,
        options: userTransport.options,
      }
    : { ...defaultConfig.transport }

  // 创建消息总线
  const messageBus = new MessageBus(mergedTransport.type, {
    transportUrl: mergedTransport.options?.url,
    defaultTimeout: mergedMessageBus.defaultTimeout,
    maxRetryCount: mergedMessageBus.maxRetryCount,
    retryDelay: mergedMessageBus.retryDelay,
    bufferSize: mergedMessageBus.bufferSize,
    // B7：透传 transport.options 的重连参数（未配置时传 undefined，由 MessageBus 内部兜底）
    reconnectInterval: mergedTransport.options?.reconnectInterval,
    maxRetries: mergedTransport.options?.maxRetries,
  })

  // 创建注册表
  const registry = new AgentRegistry({
    heartbeatInterval: mergedRegistry.heartbeatInterval,
    heartbeatTimeout: mergedRegistry.heartbeatTimeout,
    cleanupInterval: mergedRegistry.cleanupInterval,
  })

  // 创建任务分解器
  const taskDecomposer = new TaskDecomposer(registry, messageBus, {
    maxSubTasks: mergedTaskDecomposer.maxSubTasks,
    enableAutoRetry: mergedTaskDecomposer.enableAutoRetry,
  })

  // 创建协议实例的工厂方法
  const protocols = new Map<string, AgentCollaborationProtocol>()
  // B5：终态标记 —— close() 之后禁止再创建协议
  let closed = false

  const createProtocol = (agentId: string): AgentCollaborationProtocol => {
    if (closed) {
      throw new Error('系统已关闭，无法创建协议')
    }
    const protocol = new AgentCollaborationProtocol(agentId, messageBus, registry, taskDecomposer)
    // B4：同 agentId 重复创建时，先 cleanup 旧实例再放入新实例（避免旧实例泄漏）
    const previous = protocols.get(agentId)
    if (previous && previous !== protocol) {
      void Promise.resolve(previous.cleanup()).catch(() => {
        /* 旧实例清理失败不阻断新实例创建 */
      })
    }
    protocols.set(agentId, protocol)
    return protocol
  }

  // 关闭方法
  const close = async (): Promise<void> => {
    // B5：进入终态（即使后续抛错，createProtocol 也被拒绝）
    closed = true

    // 清理所有协议实例
    for (const protocol of Array.from(protocols.values())) {
      await protocol.cleanup()
    }
    protocols.clear()

    // 关闭组件
    // B6：removeAllListeners 是同步 API（EventEmitter 返回 this），
    //     旧实现 `await` 它属于语义误导；若返回的是一个 thenable
    //     （甚至是永不 settle 的 Promise），await 会把 close() 永久挂起。
    //     这里只调用不 await：同步语义被保留，thenable 也不会拖死 close()。
    try {
      const removeAll = taskDecomposer.removeAllListeners?.()
      if (isThenable(removeAll)) {
        // 明确的 thenable：仅挂一个不阻塞的后续处理（不 await，避免挂起）
        void Promise.resolve(removeAll).catch(() => {
          /* 忽略异步清理失败 */
        })
      }
    } catch (error) {
      // 同步清理失败不应阻断 close() 的其余步骤
      void error
    }
    await registry.close()
    await messageBus.close()
  }

  return {
    messageBus,
    registry,
    taskDecomposer,
    createProtocol,
    close,
  }
}

// 版本信息
export const VERSION = '1.0.0'
