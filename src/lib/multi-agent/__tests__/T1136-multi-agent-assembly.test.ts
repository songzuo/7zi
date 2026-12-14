/**
 * T1136 — Multi-Agent 配置合并与资源清理修复（装配层，红→绿）
 *
 * 被测对象：src/lib/multi-agent/index.ts（createMultiAgentSystem 装配层）
 * 缺陷编号：T1136 / 缺陷组 B
 *   - B2 配置浅合并导致部分覆盖静默丢默认值
 *   - B3 显式传 config.registry = undefined 直接抛 TypeError
 *   - B4 同 agentId 重复 createProtocol 覆盖旧实例且旧实例未被 cleanup（泄漏）
 *   - B5 close() 之后仍可继续 createProtocol（无终态保护）
 *   - B6 await taskDecomposer.removeAllListeners?.() —— removeAllListeners 是同步的
 *   - B7 transport.options 的 reconnectInterval / maxRetries 被静默丢弃
 *
 * 桩点边界：仅桩 ./message-bus / ./registry / ./task-decomposer / ./protocol 四个内部模块为
 *   「可观测的假类」（它们各自已有独立单测），本文件只关心装配层把哪些参数喂给了它们。
 *   ./types（TransportType 等枚举）不桩，真跑。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { TransportType } from '../types'

const state = vi.hoisted(() => ({
  busCtorArgs: [] as { transportType: unknown; options: Record<string, unknown> }[],
  registryCtorArgs: [] as Record<string, unknown>[],
  decomposerCtorArgs: [] as {
    registry: unknown
    messageBus: unknown
    options: Record<string, unknown>
  }[],
  protocolCtorArgs: [] as {
    agentId: string
    messageBus: unknown
    registry: unknown
    taskDecomposer: unknown
  }[],
  cleanupCalls: [] as string[],
  closeCounts: { messageBus: 0, registry: 0, taskDecomposer: 0 },
  // B6 开关：让 taskDecomposer.removeAllListeners() 返回一个永不 settle 的 Promise，
  // 用于暴露「把它当 Promise await」的错误语义
  taskDecomposerRemoveAllListenersHangs: false,
}))

vi.mock('../message-bus', () => {
  class FakeMessageBus {
    constructor(transportType: unknown, options?: Record<string, unknown>) {
      state.busCtorArgs.push({ transportType, options: options ?? {} })
    }
    async close(): Promise<void> {
      state.closeCounts.messageBus += 1
    }
    // 避免紧邻的 `messageBus.removeAllListeners()` 类型错误（真实 MessageBus 继承 EventEmitter，必然拥有该方法；此处伪类只需补足签名）
    removeAllListeners(): void {}
  }
  return { MessageBus: FakeMessageBus }
})

vi.mock('../registry', () => {
  class FakeAgentRegistry {
    constructor(options?: Record<string, unknown>) {
      state.registryCtorArgs.push(options ?? {})
    }
    async close(): Promise<void> {
      state.closeCounts.registry += 1
    }
  }
  return { AgentRegistry: FakeAgentRegistry }
})

vi.mock('../task-decomposer', () => {
  class FakeTaskDecomposer {
    constructor(
      registry: unknown,
      messageBus: unknown,
      options?: Record<string, unknown>
    ) {
      state.decomposerCtorArgs.push({ registry, messageBus, options: options ?? {} })
    }
    removeAllListeners(): unknown {
      state.closeCounts.taskDecomposer += 1
      if (state.taskDecomposerRemoveAllListenersHangs) {
        // 永不 settle —— 旧实现 `await ...` 会把 close() 卡死在这里
        return new Promise<void>(() => {})
      }
      // 真实 TaskDecomposer 继承 EventEmitter，removeAllListeners 同步返回 this
      return this
    }
  }
  return {
    TaskDecomposer: FakeTaskDecomposer,
    DecompositionStrategy: { PIPELINE: 'pipeline', PARALLEL: 'parallel' },
  }
})

vi.mock('../protocol', () => {
  class FakeAgentCollaborationProtocol {
    readonly agentId: string
    constructor(
      agentId: string,
      messageBus: unknown,
      registry: unknown,
      taskDecomposer: unknown
    ) {
      this.agentId = agentId
      state.protocolCtorArgs.push({ agentId, messageBus, registry, taskDecomposer })
    }
    async cleanup(): Promise<void> {
      state.cleanupCalls.push(this.agentId)
    }
  }
  return {
    AgentCollaborationProtocol: FakeAgentCollaborationProtocol,
    PROTOCOL_VERSION: '1.0',
    PROTOCOL_MESSAGE_TYPES: {},
  }
})

// 被测模块必须在所有 vi.mock 之后导入
import { createMultiAgentSystem } from '../index'
import type { MultiAgentConfig } from '../types'

type LooseConfig = {
  messageBus?: Partial<MultiAgentConfig['messageBus']>
  registry?: Partial<MultiAgentConfig['registry']>
  taskDecomposer?: Partial<MultiAgentConfig['taskDecomposer']>
  transport?: Partial<MultiAgentConfig['transport']>
}

const loose = (config: LooseConfig): Partial<MultiAgentConfig> =>
  config as unknown as Partial<MultiAgentConfig>

describe('T1136 Multi-Agent 装配层缺陷修复', () => {
  beforeEach(() => {
    state.busCtorArgs = []
    state.registryCtorArgs = []
    state.decomposerCtorArgs = []
    state.protocolCtorArgs = []
    state.cleanupCalls = []
    state.closeCounts = { messageBus: 0, registry: 0, taskDecomposer: 0 }
    state.taskDecomposerRemoveAllListenersHangs = false
  })

  describe('B2 嵌套深合并（缺失键回落默认值）', () => {
    it('B2: config.messageBus 只给 defaultTimeout 时，其余 messageBus 默认值不再丢失', () => {
      // 修复前：嵌套对象被整体替换 → maxRetryCount / retryDelay / bufferSize 变 undefined
      createMultiAgentSystem(loose({ messageBus: { defaultTimeout: 1 } }))
      const options = state.busCtorArgs[0]!.options
      expect(options.defaultTimeout).toBe(1)
      expect(options.maxRetryCount).toBe(3)
      expect(options.retryDelay).toBe(1000)
      expect(options.bufferSize).toBe(1000)
    })

    it('B2: config.registry 只给 heartbeatInterval 时，其余 registry 默认值不再丢失', () => {
      createMultiAgentSystem(loose({ registry: { heartbeatInterval: 5 } }))
      const options = state.registryCtorArgs[0]!
      expect(options.heartbeatInterval).toBe(5)
      expect(options.heartbeatTimeout).toBe(90000)
      expect(options.cleanupInterval).toBe(60000)
    })

    it('B2: config.taskDecomposer 只给 maxSubTasks 时，enableAutoRetry 不再变 undefined', () => {
      createMultiAgentSystem(loose({ taskDecomposer: { maxSubTasks: 2 } }))
      const options = state.decomposerCtorArgs[0]!.options
      expect(options.maxSubTasks).toBe(2)
      expect(options.enableAutoRetry).toBe(true)
    })

    it('B2: transport 仍是顶层整体覆盖，type 与 options.url 同时生效', () => {
      createMultiAgentSystem({
        transport: { type: TransportType.WEBSOCKET, options: { url: 'ws://x' } },
      })
      expect(state.busCtorArgs[0]!.transportType).toBe(TransportType.WEBSOCKET)
      expect(state.busCtorArgs[0]!.options.transportUrl).toBe('ws://x')
    })

    it('B2: 显式传入 0 值仍原样透传（深合并不做 || 兜底）', () => {
      createMultiAgentSystem(loose({ messageBus: { defaultTimeout: 0 } }))
      expect(state.busCtorArgs[0]!.options.defaultTimeout).toBe(0)
    })
  })

  describe('B3 显式 undefined 回落默认配置', () => {
    it('B3: config.registry = undefined 不再抛 TypeError，回落默认 registry 配置', () => {
      expect(() => createMultiAgentSystem({ registry: undefined })).not.toThrow()
      expect(state.registryCtorArgs[0]!.heartbeatInterval).toBe(30000)
      expect(state.registryCtorArgs[0]!.heartbeatTimeout).toBe(90000)
      expect(state.registryCtorArgs[0]!.cleanupInterval).toBe(60000)
    })

    it('B3: config.transport = undefined 不再抛 TypeError，回落默认 MEMORY 传输', () => {
      expect(() => createMultiAgentSystem({ transport: undefined })).not.toThrow()
      expect(state.busCtorArgs[0]!.transportType).toBe(TransportType.MEMORY)
    })

    it('B3: config.messageBus = undefined 不再抛 TypeError，回落默认 messageBus 配置', () => {
      expect(() => createMultiAgentSystem({ messageBus: undefined })).not.toThrow()
      expect(state.busCtorArgs[0]!.options.defaultTimeout).toBe(30000)
      expect(state.busCtorArgs[0]!.options.maxRetryCount).toBe(3)
    })
  })

  describe('B4 同 agentId 重复 createProtocol 的旧实例清理', () => {
    it('B4: 同 agentId 第二次 createProtocol 时旧实例已先被 cleanup（不再泄漏）', () => {
      const system = createMultiAgentSystem()
      system.createProtocol('agent-x')
      expect(state.cleanupCalls).toHaveLength(0)
      system.createProtocol('agent-x')
      // 第二次创建时旧实例立即被清理
      expect(state.cleanupCalls).toEqual(['agent-x'])
      expect(state.protocolCtorArgs).toHaveLength(2)
    })

    it('B4: close() 时新实例也被 cleanup，累计两次 cleanup', async () => {
      const system = createMultiAgentSystem()
      system.createProtocol('agent-x')
      system.createProtocol('agent-x')
      await system.close()
      expect(state.cleanupCalls).toEqual(['agent-x', 'agent-x'])
    })

    it('B4: 不同 agentId 的协议互不影响（不被提前 cleanup）', async () => {
      const system = createMultiAgentSystem()
      system.createProtocol('agent-a')
      system.createProtocol('agent-b')
      expect(state.cleanupCalls).toHaveLength(0)
      await system.close()
      expect(state.cleanupCalls).toEqual(['agent-a', 'agent-b'])
    })
  })

  describe('B5 close() 后的终态保护', () => {
    it('B5: close() 之后 createProtocol 抛错（提示系统已关闭）', async () => {
      const system = createMultiAgentSystem()
      await system.close()
      expect(() => system.createProtocol('late-agent')).toThrow(/关闭/)
    })

    it('B5: close() 抛错后 createProtocol 同样被拒绝', async () => {
      const system = createMultiAgentSystem()
      await system.close()
      let thrown: unknown = null
      try {
        system.createProtocol('late-agent')
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(Error)
      expect((thrown as Error).message).toContain('关闭')
    })
  })

  describe('B6 removeAllListeners 的同步语义', () => {
    it(
      'B6: taskDecomposer.removeAllListeners 返回非 Promise 时 close() 不被卡死',
      async () => {
        // 真实 EventEmitter.removeAllListeners 同步返回 this；旧实现 `await` 它属于语义误导
        const system = createMultiAgentSystem()
        await expect(system.close()).resolves.toBeUndefined()
        expect(state.closeCounts.taskDecomposer).toBe(1)
      },
      2000
    )

    it(
      'B6: removeAllListeners 返回永不 settle 的 Promise 时 close() 仍能完成',
      async () => {
        // 旧实现 await 该 Promise 会让 close() 永久挂起 → 用例超时失败
        state.taskDecomposerRemoveAllListenersHangs = true
        const system = createMultiAgentSystem()
        await expect(system.close()).resolves.toBeUndefined()
        expect(state.closeCounts.messageBus).toBe(1)
        expect(state.closeCounts.registry).toBe(1)
      },
      2000
    )
  })

  describe('B7 transport.options 的 reconnectInterval / maxRetries 透传', () => {
    it('B7: transport.options.reconnectInterval / maxRetries 不再被静默丢弃', () => {
      createMultiAgentSystem({
        transport: {
          type: TransportType.WEBSOCKET,
          options: { url: 'ws://x', reconnectInterval: 100, maxRetries: 5 },
        },
      })
      const options = state.busCtorArgs[0]!.options
      expect(options.reconnectInterval).toBe(100)
      expect(options.maxRetries).toBe(5)
    })

    it('B7: 未配置 reconnectInterval / maxRetries 时传 undefined（由 MessageBus 内部兜底）', () => {
      createMultiAgentSystem({
        transport: { type: TransportType.WEBSOCKET, options: { url: 'ws://x' } },
      })
      const options = state.busCtorArgs[0]!.options
      expect(options.reconnectInterval).toBeUndefined()
      expect(options.maxRetries).toBeUndefined()
    })
  })
})
