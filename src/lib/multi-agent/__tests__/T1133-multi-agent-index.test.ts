/**
 * T1133 — 多 Agent 系统装配直测（装配层 / 配置合并逻辑）
 *
 * 被测对象：src/lib/multi-agent/index.ts（160 行）
 * 覆盖目标：`createMultiAgentSystem` 的默认配置、**顶层浅合并**语义、组件构造参数透传、
 *          `createProtocol` 工厂与 `close()` 关闭流程；以及 `VERSION` 常量。
 *
 * 桩点边界（最小化）：仅桩 `./message-bus` / `./registry` / `./task-decomposer` / `./protocol`
 *   四个内部模块为「可观测的假类」——因为它们各自已有独立单测，本文件只关心装配层把
 *   哪些参数喂给了它们。`./types`（TransportType 等枚举）不桩，真跑。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { TransportType } from '../types'

// 记录假类构造入参与生命周期调用的可观测状态（vi.hoisted 保证在 vi.mock 工厂之前初始化）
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
}))

vi.mock('../message-bus', () => {
  class FakeMessageBus {
    constructor(transportType: unknown, options?: Record<string, unknown>) {
      state.busCtorArgs.push({ transportType, options: options ?? {} })
    }
    async close(): Promise<void> {
      state.closeCounts.messageBus += 1
    }
    // 补足 EventEmitter 接口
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
    async removeAllListeners(): Promise<void> {
      state.closeCounts.taskDecomposer += 1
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
import { createMultiAgentSystem, VERSION } from '../index'
import type { MultiAgentSystem } from '../index'
import type { MultiAgentConfig } from '../types'

// 宽松配置构造器：装配层接受 Partial<MultiAgentConfig>，但嵌套对象在类型上仍是完整的，
// 而真实运行时的「浅合并」允许嵌套缺字段。这里用 unknown + 收窄的方式表达这种「故意不完整」
// 的配置，避免使用不安全的类型断言。
type LooseConfig = {
  messageBus?: Partial<MultiAgentConfig['messageBus']>
  registry?: Partial<MultiAgentConfig['registry']>
  taskDecomposer?: Partial<MultiAgentConfig['taskDecomposer']>
  transport?: Partial<MultiAgentConfig['transport']>
}

const loose = (config: LooseConfig): Partial<MultiAgentConfig> =>
  config as unknown as Partial<MultiAgentConfig>

describe('T1133 createMultiAgentSystem 装配层', () => {
  beforeEach(() => {
    state.busCtorArgs = []
    state.registryCtorArgs = []
    state.decomposerCtorArgs = []
    state.protocolCtorArgs = []
    state.cleanupCalls = []
    state.closeCounts = { messageBus: 0, registry: 0, taskDecomposer: 0 }
  })

  describe('导出面与返回结构', () => {
    it('VERSION 常量恒为字符串 "1.0.0"', () => {
      // 锁定：版本号是硬编码字面量，非从 package.json 读取
      expect(VERSION).toBe('1.0.0')
      expect(typeof VERSION).toBe('string')
    })

    it('createMultiAgentSystem 返回完整的 MultiAgentSystem 五件套', () => {
      // 锁定：返回对象恰好暴露 messageBus / registry / taskDecomposer / createProtocol / close
      const system: MultiAgentSystem = createMultiAgentSystem()
      expect(system).toBeTruthy()
      expect(Object.keys(system).sort()).toEqual(
        ['close', 'createProtocol', 'messageBus', 'registry', 'taskDecomposer'].sort()
      )
      expect(typeof system.createProtocol).toBe('function')
      expect(typeof system.close).toBe('function')
    })

    it('createProtocol 是工厂函数：两次调用得到两个不同实例', () => {
      // 锁定：协议实例按需新建，不复用缓存对象
      const system = createMultiAgentSystem()
      const p1 = system.createProtocol('agent-a')
      const p2 = system.createProtocol('agent-a')
      expect(p1).not.toBe(p2)
      expect(p1).toBeTruthy()
      expect(p2).toBeTruthy()
    })
  })

  describe('默认配置（不传 config）', () => {
    it('MessageBus 以 TransportType.MEMORY 作为第一个构造参数', () => {
      // 锁定：默认传输类型是内存传输
      createMultiAgentSystem()
      expect(state.busCtorArgs).toHaveLength(1)
      expect(state.busCtorArgs[0]!.transportType).toBe(TransportType.MEMORY)
      expect(state.busCtorArgs[0]!.transportType).toBe('memory')
    })

    it('默认 messageBus.defaultTimeout = 30000 被透传给 MessageBus', () => {
      // 锁定：默认超时 30 秒
      createMultiAgentSystem()
      expect(state.busCtorArgs[0]!.options.defaultTimeout).toBe(30000)
    })

    it('默认 messageBus.maxRetryCount = 3 被透传给 MessageBus', () => {
      // 锁定：默认最大重试次数 3 次
      createMultiAgentSystem()
      expect(state.busCtorArgs[0]!.options.maxRetryCount).toBe(3)
    })

    it('默认 messageBus.retryDelay = 1000 被透传给 MessageBus', () => {
      // 锁定：默认重试间隔 1 秒
      createMultiAgentSystem()
      expect(state.busCtorArgs[0]!.options.retryDelay).toBe(1000)
    })

    it('默认 messageBus.bufferSize = 1000 被透传给 MessageBus', () => {
      // 锁定：默认缓冲 1000 条
      createMultiAgentSystem()
      expect(state.busCtorArgs[0]!.options.bufferSize).toBe(1000)
    })

    it('默认配置下 transportUrl 键存在但值为 undefined', () => {
      // 锁定：index 恒传 transportUrl 键（值 undefined），不是省略键
      createMultiAgentSystem()
      const options = state.busCtorArgs[0]!.options
      expect('transportUrl' in options).toBe(true)
      expect(options.transportUrl).toBeUndefined()
    })

    it('默认 registry.heartbeatInterval = 30000 被透传给 AgentRegistry', () => {
      // 锁定：默认心跳间隔 30 秒
      createMultiAgentSystem()
      expect(state.registryCtorArgs[0]!.heartbeatInterval).toBe(30000)
    })

    it('默认 registry.heartbeatTimeout = 90000 被透传给 AgentRegistry', () => {
      // 锁定：默认心跳超时 90 秒
      createMultiAgentSystem()
      expect(state.registryCtorArgs[0]!.heartbeatTimeout).toBe(90000)
    })

    it('默认 registry.cleanupInterval = 60000 被透传给 AgentRegistry', () => {
      // 锁定：默认清理间隔 60 秒
      createMultiAgentSystem()
      expect(state.registryCtorArgs[0]!.cleanupInterval).toBe(60000)
    })

    it('默认 taskDecomposer.maxSubTasks = 10 被透传给 TaskDecomposer', () => {
      // 锁定：默认最多拆 10 个子任务
      createMultiAgentSystem()
      expect(state.decomposerCtorArgs[0]!.options.maxSubTasks).toBe(10)
    })

    it('默认 taskDecomposer.enableAutoRetry = true 被透传给 TaskDecomposer', () => {
      // 锁定：默认开启自动重试
      createMultiAgentSystem()
      expect(state.decomposerCtorArgs[0]!.options.enableAutoRetry).toBe(true)
    })

    it('怪癖：默认 taskDecomposer.defaultPriority = 2 从未被传给 TaskDecomposer', () => {
      // 怪癖锁定：默认配置里写了 defaultPriority: 2，但 new TaskDecomposer 只传
      // maxSubTasks / enableAutoRetry，defaultPriority 被静默丢弃
      createMultiAgentSystem()
      const options = state.decomposerCtorArgs[0]!.options
      expect('defaultPriority' in options).toBe(false)
      expect(options.defaultPriority).toBeUndefined()
    })
  })

  describe('配置合并语义（顶层浅合并）', () => {
    it('B2: config.messageBus 只给 defaultTimeout 时，其余 messageBus 默认值不再丢失', () => {
      // 原断言固化了缺陷 B2（嵌套对象被整体替换）：maxRetryCount / retryDelay / bufferSize
      // 会变成 undefined。现改为断言深合并后的默认值被保留。
      createMultiAgentSystem(loose({ messageBus: { defaultTimeout: 1 } }))
      const options = state.busCtorArgs[0]!.options
      expect(options.defaultTimeout).toBe(1)
      expect(options.maxRetryCount).toBe(3)
      expect(options.retryDelay).toBe(1000)
      expect(options.bufferSize).toBe(1000)
    })

    it('B2: config.registry 只给 heartbeatInterval 时，其余 registry 默认值不再丢失', () => {
      // 原断言固化了缺陷 B2（嵌套对象被整体替换）：
      // heartbeatTimeout / cleanupInterval 会变成 undefined。现改为断言深合并后的默认值被保留。
      createMultiAgentSystem(loose({ registry: { heartbeatInterval: 5 } }))
      const options = state.registryCtorArgs[0]!
      expect(options.heartbeatInterval).toBe(5)
      expect(options.heartbeatTimeout).toBe(90000)
      expect(options.cleanupInterval).toBe(60000)
    })

    it('B2: config.taskDecomposer 只给 maxSubTasks 时，enableAutoRetry 不再丢失', () => {
      // 原断言固化了缺陷 B2（嵌套对象被整体替换）：enableAutoRetry 会变成 undefined。
      // 现改为断言深合并后的默认值被保留。
      createMultiAgentSystem(loose({ taskDecomposer: { maxSubTasks: 2 } }))
      const options = state.decomposerCtorArgs[0]!.options
      expect(options.maxSubTasks).toBe(2)
      expect(options.enableAutoRetry).toBe(true)
    })

    it('浅合并只影响被显式传入的顶层键，未传入的顶层键保留默认值', () => {
      // 锁定：顶层键级替换 —— 只覆盖 messageBus 时 registry / taskDecomposer 仍是默认值
      createMultiAgentSystem(loose({ messageBus: { defaultTimeout: 7 } }))
      expect(state.registryCtorArgs[0]!.heartbeatInterval).toBe(30000)
      expect(state.decomposerCtorArgs[0]!.options.maxSubTasks).toBe(10)
    })

    it('config.transport.type 覆盖默认 MEMORY 传输类型', () => {
      // 锁定：transport 是顶层键，可被整体覆盖
      createMultiAgentSystem({ transport: { type: TransportType.WEBSOCKET } })
      expect(state.busCtorArgs[0]!.transportType).toBe(TransportType.WEBSOCKET)
    })

    it('config.transport.options.url 被透传为 MessageBus 的 transportUrl', () => {
      // 锁定：只有 url 被映射成 transportUrl
      createMultiAgentSystem({
        transport: { type: TransportType.WEBSOCKET, options: { url: 'ws://x' } },
      })
      expect(state.busCtorArgs[0]!.options.transportUrl).toBe('ws://x')
    })

    it('B7: transport.options 的 reconnectInterval / maxRetries 不再被索引层丢弃', () => {
      // 修复前：index 只读取 transport.options.url，其余 transport 选项全部丢弃。
      // 现改为透传 reconnectInterval / maxRetries 到 MessageBus（MessageBus 侧若暂不支持消费，
      // 至少要透传并消费）。
      createMultiAgentSystem({
        transport: {
          type: TransportType.WEBSOCKET,
          options: { url: 'ws://x', reconnectInterval: 100, maxRetries: 9 },
        },
      })
      const options = state.busCtorArgs[0]!.options
      expect(options.reconnectInterval).toBe(100)
      expect(options.maxRetries).toBe(9)
      expect('reconnectInterval' in options).toBe(true)
      expect('maxRetries' in options).toBe(true)
    })

    it('B7: 未配置 reconnectInterval / maxRetries 时 MessageBus 回落到自身默认值 (5000 / 3)', () => {
      // 修复前：index 只读取 transport.options.url，其余 transport 选项全部丢弃。
      createMultiAgentSystem({
        transport: { type: TransportType.WEBSOCKET, options: { url: 'ws://x' } },
      })
      const options = state.busCtorArgs[0]!.options
      expect(options.reconnectInterval).toBeUndefined()
      expect(options.maxRetries).toBeUndefined()
    })

    it('显式传入 0 值不会被默认值兜底（index 层原样透传），且 0 仍保留到 MessageBus', () => {
      // 锁定：index 层不做 `||` 兜底，0 原样传给 MessageBus（兜底发生在 MessageBus 内部）
      createMultiAgentSystem(loose({ messageBus: { defaultTimeout: 0 } }))
      expect(state.busCtorArgs[0]!.options.defaultTimeout).toBe(0)
    })

    it('修复 B3：config.registry = undefined 不再抛 TypeError，回落默认 registry 配置', () => {
      // 原断言固化了缺陷 B3（浅合并把显式的 undefined 当成「覆盖」导致访问 .heartbeatInterval 崩溃）
      expect(() => createMultiAgentSystem({ registry: undefined })).not.toThrow()
      expect(state.registryCtorArgs[0]!.heartbeatInterval).toBe(30000)
      expect(state.registryCtorArgs[0]!.heartbeatTimeout).toBe(90000)
      expect(state.registryCtorArgs[0]!.cleanupInterval).toBe(60000)
    })

    it('修复 B3：config.transport = undefined 不再抛 TypeError，回落默认 MEMORY 传输类型', () => {
      // 原断言固化了缺陷 B3（同上，transport 为 undefined 时读取 .type 崩溃）
      expect(() => createMultiAgentSystem({ transport: undefined })).not.toThrow()
      expect(state.busCtorArgs[0]!.transportType).toBe(TransportType.MEMORY)
    })

    it('修复 B3：config.messageBus = undefined 不再抛 TypeError，回落默认 messageBus 配置', () => {
      // 原断言固化了缺陷 B3（messageBus 为 undefined 时读取 .defaultTimeout 崩溃）
      expect(() => createMultiAgentSystem({ messageBus: undefined })).not.toThrow()
      expect(state.busCtorArgs[0]!.options.defaultTimeout).toBe(30000)
      expect(state.busCtorArgs[0]!.options.maxRetryCount).toBe(3)
      expect(state.busCtorArgs[0]!.options.retryDelay).toBe(1000)
      expect(state.busCtorArgs[0]!.options.bufferSize).toBe(1000)
    })

    it('两次调用 createMultiAgentSystem 各自独立创建组件，互不共享实例', () => {
      // 锁定：每次调用都新建全套组件，不存在单例缓存
      const s1 = createMultiAgentSystem()
      const s2 = createMultiAgentSystem()
      expect(s1.messageBus).not.toBe(s2.messageBus)
      expect(s1.registry).not.toBe(s2.registry)
      expect(s1.taskDecomposer).not.toBe(s2.taskDecomposer)
      expect(state.busCtorArgs).toHaveLength(2)
      expect(state.registryCtorArgs).toHaveLength(2)
      expect(state.decomposerCtorArgs).toHaveLength(2)
    })
  })

  describe('组件装配与依赖注入', () => {
    it('TaskDecomposer 收到的 registry 与 messageBus 正是系统对外暴露的那两个实例', () => {
      // 锁定：三个组件互相引用的是同一批对象
      const system = createMultiAgentSystem()
      const ctor = state.decomposerCtorArgs[0]!
      expect(ctor.registry).toBe(system.registry)
      expect(ctor.messageBus).toBe(system.messageBus)
    })

    it('createProtocol 创建的协议绑定同一 messageBus / registry / taskDecomposer', () => {
      // 锁定：协议工厂共享系统级组件
      const system = createMultiAgentSystem()
      system.createProtocol('agent-1')
      const ctor = state.protocolCtorArgs[0]!
      expect(ctor.messageBus).toBe(system.messageBus)
      expect(ctor.registry).toBe(system.registry)
      expect(ctor.taskDecomposer).toBe(system.taskDecomposer)
      expect(ctor.agentId).toBe('agent-1')
    })

    it('多次 createProtocol 时每个协议都独立绑定系统级组件', () => {
      // 锁定：协议之间互相隔离，只共享底层组件
      const system = createMultiAgentSystem()
      system.createProtocol('agent-1')
      system.createProtocol('agent-2')
      expect(state.protocolCtorArgs).toHaveLength(2)
      expect(state.protocolCtorArgs[0]!.messageBus).toBe(state.protocolCtorArgs[1]!.messageBus)
      expect(state.protocolCtorArgs[0]!.agentId).toBe('agent-1')
      expect(state.protocolCtorArgs[1]!.agentId).toBe('agent-2')
    })
  })

  describe('close() 关闭流程', () => {
    it('close() 在未创建任何协议时也能正常完成（不抛错）', async () => {
      // 锁定：空协议表时 close 是安全的空操作
      const system = createMultiAgentSystem()
      await expect(system.close()).resolves.toBeUndefined()
      expect(state.cleanupCalls).toHaveLength(0)
    })

    it('close() 逐个对已创建协议调用 cleanup()', async () => {
      // 锁定：每个协议实例都会被清理
      const system = createMultiAgentSystem()
      system.createProtocol('agent-1')
      system.createProtocol('agent-2')
      await system.close()
      expect(state.cleanupCalls).toHaveLength(2)
      expect(state.cleanupCalls).toContain('agent-1')
      expect(state.cleanupCalls).toContain('agent-2')
    })

    it('B4: 同一 agentId 重复 createProtocol 时旧实例已先被 cleanup（不再泄漏）', async () => {
      // 原断言固化了缺陷 B4（protocols 是 Map<agentId, protocol>，同 id 覆盖 → 前一个实例泄漏且不被 cleanup）
      const system = createMultiAgentSystem()
      system.createProtocol('agent-x')
      // 第一次创建不触发 cleanup
      expect(state.cleanupCalls).toHaveLength(0)
      system.createProtocol('agent-x')
      // 第二次创建时旧实例已被 cleanup
      expect(state.cleanupCalls).toEqual(['agent-x'])
      await system.close()
      // 关闭时新实例也被 cleanup，累计两次 cleanup
      expect(state.cleanupCalls).toEqual(['agent-x', 'agent-x'])
    })

    it('close() 调用了 taskDecomposer.removeAllListeners()', async () => {
      // 锁定：分解器的监听器在关闭时被移除
      const system = createMultiAgentSystem()
      await system.close()
      expect(state.closeCounts.taskDecomposer).toBe(1)
    })

    it('close() 调用了 registry.close()', async () => {
      // 锁定：注册表被关闭（心跳/清理定时器随之清除）
      const system = createMultiAgentSystem()
      await system.close()
      expect(state.closeCounts.registry).toBe(1)
    })

    it('close() 调用了 messageBus.close()', async () => {
      // 锁定：消息总线被关闭
      const system = createMultiAgentSystem()
      await system.close()
      expect(state.closeCounts.messageBus).toBe(1)
    })

    it('close() 可重复调用而不抛错（第二次不会再 cleanup 协议）', async () => {
      // 锁定：protocols 表在第一次 close 后被清空，第二次 close 无协议可清理
      const system = createMultiAgentSystem()
      system.createProtocol('agent-1')
      await system.close()
      await expect(system.close()).resolves.toBeUndefined()
      expect(state.cleanupCalls).toHaveLength(1)
      expect(state.closeCounts.registry).toBe(2)
      expect(state.closeCounts.messageBus).toBe(2)
    })

    it('close() 之后再 createProtocol 抛出错误（终态保护）', async () => {
      // T1136/B5：close() 后禁止再创建协议，防止无人清理资源
      const system = createMultiAgentSystem()
      await system.close()
      // 修复后：close() 后创建协议会抛出错误，防止资源泄漏
      await expect(() => system.createProtocol('late-agent')).toThrow('系统已关闭，无法创建协议')
      // 且关闭后再次 close 仍然幂等
      await expect(system.close()).resolves.toBeUndefined()
    })

    it('关闭后创建新系统仍可正常工作', async () => {
      // 终态保护不影响新系统的创建
      const system = createMultiAgentSystem()
      await system.close()
      const newSystem = createMultiAgentSystem()
      expect(newSystem).toBeTruthy()
      await newSystem.close()
    })
  })
})
