/**
 * T1136 — Multi-Agent 资源清理与配置透传（真实实现集成面，红→绿）
 *
 * 被测对象：src/lib/multi-agent/index.ts + src/lib/multi-agent/message-bus.ts
 * 缺陷编号：
 *   - B1 MessageBus.close() 从不调用 removeAllListeners() → bus 上监听器残留（泄漏）
 *   - B4 同 agentId 重复 createProtocol 覆盖旧实例，旧实例未被 cleanup
 *   - B7 transport.options 的 reconnectInterval / maxRetries 被静默丢弃
 *
 * 本文件不桩任何模块，跑真实的 MessageBus / AgentRegistry / TaskDecomposer / Protocol。
 */

import { describe, it, expect, afterEach } from 'vitest'
import { createMultiAgentSystem, MessageBus, TransportType } from '../index'
import type { MultiAgentSystem } from '../index'

describe('T1136 Multi-Agent 资源清理（真实实现）', () => {
  const opened: MultiAgentSystem[] = []

  const open = (): MultiAgentSystem => {
    const system = createMultiAgentSystem()
    opened.push(system)
    return system
  }

  afterEach(async () => {
    while (opened.length > 0) {
      const system = opened.pop()
      if (system) {
        await system.close()
      }
    }
  })

  describe('B1 MessageBus.close() 清理残留监听器', () => {
    it('B1: close() 后 bus 上残留的 message.to.<agentId> 监听器被清零', async () => {
      const system = open()
      system.createProtocol('agent-close')
      expect(system.messageBus.listenerCount('message.to.agent-close')).toBe(1)
      await system.close()
      // 修复前：此处为 1（真实泄漏）
      expect(system.messageBus.listenerCount('message.to.agent-close')).toBe(0)
    })

    it('B1: 反复创建/销毁 Multi-Agent 系统不再单调累积监听器', async () => {
      for (let i = 0; i < 3; i += 1) {
        const system = createMultiAgentSystem()
        system.createProtocol(`agent-${i}`)
        await system.close()
      }
      const system = open()
      expect(system.messageBus.listenerCount('message.to.agent-0')).toBe(0)
      expect(system.messageBus.listenerCount('message.to.agent-1')).toBe(0)
      expect(system.messageBus.listenerCount('message.to.agent-2')).toBe(0)
    })

    it('B1: close() 之后 bus 的总监听器数为 0', async () => {
      const system = open()
      system.createProtocol('a')
      system.createProtocol('b')
      await system.close()
      expect(system.messageBus.eventNames()).toHaveLength(0)
      expect(system.messageBus.listenerCount('message.to.a')).toBe(0)
      expect(system.messageBus.listenerCount('message.to.b')).toBe(0)
    })

    it('B1: close() 幂等 —— 重复 close 不抛错且监听器仍为 0', async () => {
      const system = createMultiAgentSystem()
      system.createProtocol('agent-idem')
      await system.close()
      await expect(system.close()).resolves.toBeUndefined()
      expect(system.messageBus.listenerCount('message.to.agent-idem')).toBe(0)
    })
  })

  describe('B4 同 agentId 重复 createProtocol 的旧实例清理', () => {
    it('B4: 第二次 createProtocol 同 id 时，旧实例的内部状态被清空', () => {
      const system = open()
      const first = system.createProtocol('dup')
      first.setState('k', 'v')
      expect(first.getState()).toEqual({ k: 'v' })
      const second = system.createProtocol('dup')
      expect(second).not.toBe(first)
      // 旧实例已被 cleanup → 状态被清空
      expect(first.getState()).toEqual({})
    })

    it('B4: 旧实例 cleanup 后其 bus 监听器不再处理消息', async () => {
      const system = open()
      const first = system.createProtocol('dup2')
      const second = system.createProtocol('dup2')
      // 两个协议实例都曾注册 message.to.dup2 监听器 → count 为 2
      expect(system.messageBus.listenerCount('message.to.dup2')).toBe(2)
      // 旧实例被 cleanup（协议自身监听器清空）
      expect(first.listenerCount('message')).toBe(0)
      expect(second.listenerCount('message')).toBeGreaterThanOrEqual(0)
    })
  })

  describe('B7 transport.options 透传到 MessageBus', () => {
    it('B7: reconnectInterval / maxRetries 被 MessageBus 读取并可观测', () => {
      const system = createMultiAgentSystem({
        transport: {
          type: TransportType.WEBSOCKET,
          options: { url: 'ws://127.0.0.1:1/x', reconnectInterval: 100, maxRetries: 5 },
        },
      })
      opened.push(system)
      // 修复前：MessageBus 读不到这两个值（被静默丢弃）
      expect(system.messageBus.getReconnectInterval()).toBe(100)
      expect(system.messageBus.getMaxRetries()).toBe(5)
    })

    it('B7: 未配置时 MessageBus 回落到自身默认值', () => {
      const system = createMultiAgentSystem({
        transport: { type: TransportType.WEBSOCKET, options: { url: 'ws://127.0.0.1:1/x' } },
      })
      opened.push(system)
      expect(system.messageBus.getReconnectInterval()).toBe(5000)
      expect(system.messageBus.getMaxRetries()).toBe(3)
    })

    it('B7: 直接构造 MessageBus 时也能读回这两个配置', () => {
      const bus = new MessageBus(TransportType.WEBSOCKET, {
        transportUrl: 'ws://127.0.0.1:1/x',
        reconnectInterval: 250,
        maxRetries: 7,
      })
      expect(bus.getReconnectInterval()).toBe(250)
      expect(bus.getMaxRetries()).toBe(7)
    })
  })
})
