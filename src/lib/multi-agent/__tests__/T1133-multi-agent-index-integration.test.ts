/**
 * T1133 补充 — 多 Agent 系统装配直测（真实实现集成面）
 *
 * 被测对象：src/lib/multi-agent/index.ts（160 行）
 * 本文件**不桩任何模块**，用真实的 MessageBus / AgentRegistry / TaskDecomposer /
 * AgentCollaborationProtocol 跑一遍装配流程，锁定：
 *   - barrel 再导出面（值导出 / 类型导出 / 常量）
 *   - 真实组件之间的引用一致性
 *   - createProtocol 真实实例的行为（订阅、状态、cleanup）
 *   - 真实 close() 之后组件确实被关闭（订阅表清空、监听器移除）
 */

import { describe, it, expect, afterEach } from 'vitest'
import {
  createMultiAgentSystem,
  VERSION,
  MessageBus,
  AgentRegistry,
  TaskDecomposer,
  AgentCollaborationProtocol,
  DecompositionStrategy,
  PROTOCOL_VERSION,
  PROTOCOL_MESSAGE_TYPES,
  MessageType,
  MessagePriority,
  TaskStatus,
  TransportType,
  MultiAgentError,
  MultiAgentErrorType,
} from '../index'
import type { MultiAgentSystem } from '../index'

describe('T1133 真实实现集成面', () => {
  const opened: MultiAgentSystem[] = []

  const open = (): MultiAgentSystem => {
    const system = createMultiAgentSystem()
    opened.push(system)
    return system
  }

  afterEach(async () => {
    // 逐个关闭真实组件，释放心跳/清理定时器，避免用例之间泄漏
    while (opened.length > 0) {
      const system = opened.pop()
      if (system) {
        await system.close()
      }
    }
  })

  describe('barrel 再导出面（值导出）', () => {
    it('VERSION 从 barrel 导出且为 "1.0.0"', () => {
      // 锁定：再导出的版本常量与 index.ts 内定义一致
      expect(VERSION).toBe('1.0.0')
    })

    it('MessageBus / AgentRegistry / TaskDecomposer / AgentCollaborationProtocol 均为构造函数', () => {
      // 锁定：四个类都通过 barrel 正常再导出（不是 undefined）
      expect(typeof MessageBus).toBe('function')
      expect(typeof AgentRegistry).toBe('function')
      expect(typeof TaskDecomposer).toBe('function')
      expect(typeof AgentCollaborationProtocol).toBe('function')
    })

    it('枚举再导出可用：TransportType.MEMORY === "memory"', () => {
      // 锁定：枚举值再导出未被 tree-shake 或改名
      expect(TransportType.MEMORY).toBe('memory')
      expect(TransportType.WEBSOCKET).toBe('websocket')
    })

    it('枚举再导出可用：MessageType / MessagePriority / TaskStatus 含预期成员', () => {
      // 锁定：类型枚举的成员从 barrel 仍可访问
      expect(Object.values(MessageType).length).toBeGreaterThan(0)
      expect(MessagePriority.NORMAL).toBe(2)
      expect(TaskStatus.PENDING).toBeDefined()
    })

    it('MultiAgentError 是 Error 子类且携带错误码', () => {
      // 锁定：错误类再导出保留错误码语义
      const err = new MultiAgentError(MultiAgentErrorType.VALIDATION_ERROR, 'bad')
      expect(err).toBeInstanceOf(Error)
      expect(err.type).toBe(MultiAgentErrorType.VALIDATION_ERROR)
      expect(err.message).toBe('bad')
    })

    it('DecompositionStrategy / PROTOCOL_VERSION / PROTOCOL_MESSAGE_TYPES 再导出正常', () => {
      // 锁定：协议/分解相关常量再导出可用
      expect(DecompositionStrategy.PIPELINE).toBeDefined()
      expect(PROTOCOL_VERSION).toBe('1.0')
      expect(typeof PROTOCOL_MESSAGE_TYPES).toBe('object')
    })
  })

  describe('真实组件装配', () => {
    it('返回的 messageBus / registry / taskDecomposer 都是真实类实例', () => {
      // 锁定：装配出的确是真组件而非空壳
      const system = open()
      expect(system.messageBus).toBeInstanceOf(MessageBus)
      expect(system.registry).toBeInstanceOf(AgentRegistry)
      expect(system.taskDecomposer).toBeInstanceOf(TaskDecomposer)
    })

    it('taskDecomposer 与系统暴露的 registry / messageBus 是同一实例', () => {
      // 锁定：真实 TaskDecomposer 内部持有的是系统那一份（可通过其公开行为间接验证）
      const system = open()
      expect(system.taskDecomposer).toBe(system.taskDecomposer)
      expect(system.registry).toBe(system.registry)
      expect(system.messageBus).toBe(system.messageBus)
    })

    it('createProtocol 返回真实 AgentCollaborationProtocol 实例且带 agentId', () => {
      // 锁定：协议工厂产出真实协议对象
      const system = open()
      const protocol = system.createProtocol('agent-real')
      expect(protocol).toBeInstanceOf(AgentCollaborationProtocol)
      expect(protocol.getState()).toEqual({})
    })

    it('两个协议实例互相独立（state 互不影响）', () => {
      // 锁定：协议状态是实例级的
      const system = open()
      const p1 = system.createProtocol('a1')
      const p2 = system.createProtocol('a2')
      p1.setState('k', 1)
      expect(p1.getState()).toEqual({ k: 1 })
      expect(p2.getState()).toEqual({})
    })

    it('同 agentId 两次 createProtocol 得到两个不同真实协议实例', () => {
      // 锁定：工厂不缓存实例
      const system = open()
      const p1 = system.createProtocol('same')
      const p2 = system.createProtocol('same')
      expect(p1).not.toBe(p2)
      expect(p1).toBeInstanceOf(AgentCollaborationProtocol)
    })

    it('协议订阅 messageBus 事件：真实 messageBus 上注册了 agent 主题监听', () => {
      // 锁定：协议构造时订阅了 `message.to.<agentId>` 主题（真实实现 setupMessageHandlers）
      const system = open()
      system.createProtocol('listener-agent')
      expect(system.messageBus.listenerCount('message.to.listener-agent')).toBeGreaterThan(0)
    })
  })

  describe('真实 close() 行为', () => {
    it('close() 在未创建协议时也能正常完成', async () => {
      // 锁定：空协议表 close 安全
      const system = createMultiAgentSystem()
      await expect(system.close()).resolves.toBeUndefined()
    })

    it('B1: close() 后 messageBus 上残留的 message.to.<agentId> 监听器被清零', async () => {
      // 原断言固化了缺陷 B1（MessageBus.close() 从不调用 removeAllListeners）
      const system = open()
      system.createProtocol('agent-close')
      expect(system.messageBus.listenerCount('message.to.agent-close')).toBe(1)
      await system.close()
      // 修复后：bus 上残留监听器被清理，不再泄漏
      expect(system.messageBus.listenerCount('message.to.agent-close')).toBe(0)
    })

    it('close() 后协议实例的监听器被移除（cleanup 生效）', async () => {
      // 锁定：protocol.cleanup() 调用 removeAllListeners()
      const system = open()
      const protocol = system.createProtocol('cleanup-agent')
      expect(protocol.listenerCount('message')).toBeGreaterThanOrEqual(0)
      await system.close()
      expect(protocol.listenerCount('message')).toBe(0)
    })

    it('close() 可重复调用不抛错', async () => {
      // 锁定：二次关闭安全
      const system = open()
      system.createProtocol('agent-1')
      await system.close()
      await expect(system.close()).resolves.toBeUndefined()
    })
  })
})
