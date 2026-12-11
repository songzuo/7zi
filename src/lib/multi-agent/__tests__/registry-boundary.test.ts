/**
 * AgentRegistry 边界回归测试（第75轮 T445 补充）
 *
 * 覆盖注册/注销/查询/能力索引/状态更新/容量/清理等边界场景，
 * 防止后续改动破坏既有语义。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { AgentRegistry } from '../registry'
import type { AgentInfo, AgentCapability } from '../types'

function makeAgent(overrides: Partial<AgentInfo> = {}): AgentInfo {
  return {
    id: 'agent-1',
    name: 'Test Agent',
    type: 'llm',
    capabilities: [],
    status: 'online',
    lastSeen: Date.now(),
    metadata: {},
    ...overrides,
  }
}

function makeCapability(id: string): AgentCapability {
  return {
    id,
    name: `Capability ${id}`,
    description: `desc ${id}`,
    category: 'test',
    version: '1.0.0',
  }
}

describe('AgentRegistry 边界回归', () => {
  let registry: AgentRegistry

  beforeEach(() => {
    registry = new AgentRegistry({
      heartbeatInterval: 1000,
      heartbeatTimeout: 3000,
      cleanupInterval: 60000,
    })
  })

  afterEach(async () => {
    await registry.close()
  })

  it('重复注册同一 id 应只保留一条记录', async () => {
    await registry.register(makeAgent({ id: 'dup', name: 'First' }))
    await registry.register(makeAgent({ id: 'dup', name: 'Second' }))

    expect(registry.getAllAgents()).toHaveLength(1)
    expect(registry.getAgent('dup')?.name).toBe('Second')
  })

  it('重复注册同一 id 不应在能力索引中产生重复条目', async () => {
    const cap = makeCapability('cap-x')
    await registry.register(makeAgent({ id: 'dup', capabilities: [cap] }))
    await registry.register(makeAgent({ id: 'dup', capabilities: [cap] }))

    const found = registry.findAgentsByCapability('cap-x')
    expect(found).toHaveLength(1)
    expect(found[0].id).toBe('dup')
    expect(registry.getStats().capabilities).toBe(1)
  })

  it('注销后查找应返回 undefined 且能力索引被清理', async () => {
    await registry.register(makeAgent({ id: 'gone', capabilities: [makeCapability('cap-y')] }))
    await registry.unregister('gone')

    expect(registry.getAgent('gone')).toBeUndefined()
    expect(registry.findAgentsByCapability('cap-y')).toHaveLength(0)
    expect(registry.getStats().capabilities).toBe(0)
  })

  it('注销后可以重新注册同一 id', async () => {
    await registry.register(makeAgent({ id: 'again' }))
    await registry.unregister('again')
    await expect(registry.register(makeAgent({ id: 'again' }))).resolves.not.toThrow()

    expect(registry.getAgent('again')).toBeDefined()
    expect(registry.getAllAgents()).toHaveLength(1)
  })

  it('重复注销同一 id 应幂等且不抛错', async () => {
    await registry.register(makeAgent({ id: 'twice' }))
    await expect(registry.unregister('twice')).resolves.toBeUndefined()
    await expect(registry.unregister('twice')).resolves.toBeUndefined()
    expect(registry.getAgent('twice')).toBeUndefined()
  })

  it('并发注册多个 Agent 应全部成功且互不覆盖', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        registry.register(makeAgent({ id: `concurrent-${i}`, name: `Agent ${i}` }))
      )
    )

    expect(registry.getAllAgents()).toHaveLength(20)
    expect(registry.getAgent('concurrent-7')?.name).toBe('Agent 7')
  })

  it('非法 agent id（空字符串）应被拒绝', async () => {
    await expect(registry.register(makeAgent({ id: '' }))).rejects.toThrow('Invalid agent info')
    expect(registry.getAllAgents()).toHaveLength(0)
  })

  it('缺失 name 或 capabilities 的 Agent 应被拒绝', async () => {
    await expect(
      registry.register({ ...makeAgent(), name: '' })
    ).rejects.toThrow('Invalid agent info')
    await expect(
      registry.register({ ...makeAgent(), capabilities: undefined as unknown as AgentCapability[] })
    ).rejects.toThrow('Invalid agent info')
  })

  it('超长名称应被原样保存而不截断', async () => {
    const longName = 'A'.repeat(2000)
    await registry.register(makeAgent({ id: 'long', name: longName }))

    const retrieved = registry.getAgent('long')
    expect(retrieved?.name).toHaveLength(2000)
    expect(retrieved?.name).toBe(longName)
  })

  it('包含特殊字符的名称与 id 应被原样保存', async () => {
    const weirdId = 'agent/with:特殊 字符@#'
    await registry.register(makeAgent({ id: weirdId, name: '<script>alert("x")</script> 🚀' }))

    const retrieved = registry.getAgent(weirdId)
    expect(retrieved?.name).toBe('<script>alert("x")</script> 🚀')
    expect(registry.getAgent('agent/with:特殊 字符@#')).toBeDefined()
  })

  it('批量注册大量 Agent 时不应有容量截断', async () => {
    const total = 100
    for (let i = 0; i < total; i++) {
      await registry.register(makeAgent({ id: `bulk-${i}` }))
    }

    expect(registry.getAllAgents()).toHaveLength(total)
    expect(registry.getStats().total).toBe(total)
  })

  it('close 之后注册表应被清空且统计归零', async () => {
    await registry.register(makeAgent({ id: 'a', capabilities: [makeCapability('cap-z')] }))
    await registry.close()

    expect(registry.getAllAgents()).toHaveLength(0)
    expect(registry.getStats().total).toBe(0)
    expect(registry.getStats().capabilities).toBe(0)
    expect(registry.getAgent('a')).toBeUndefined()
  })

  it('getAgentsByIds 应忽略不存在的 id', async () => {
    await registry.register(makeAgent({ id: 'exists' }))

    const result = registry.getAgentsByIds(['exists', 'missing'])
    expect(result).toHaveLength(1)
    expect(result[0].id).toBe('exists')
  })

  it('findAgentsByCapabilities 空数组应返回全部 Agent', async () => {
    await registry.register(makeAgent({ id: 'one' }))
    await registry.register(makeAgent({ id: 'two' }))

    expect(registry.findAgentsByCapabilities([])).toHaveLength(2)
  })

  it('updateStatus 对不存在的 Agent 应抛出 not found', async () => {
    await expect(registry.updateStatus('nobody', 'busy')).rejects.toThrow('not found')
  })

  it('离线 Agent 心跳后应恢复为 online', async () => {
    await registry.register(makeAgent({ id: 'sleeper', status: 'offline' }))

    await registry.heartbeat('sleeper')

    expect(registry.getAgent('sleeper')?.status).toBe('online')
  })

  it('findBestAgent 应排除 excludeIds 中的离线/在线 Agent', async () => {
    const cap = makeCapability('cap-best')
    await registry.register(makeAgent({ id: 'best-1', capabilities: [cap], status: 'online' }))
    await registry.register(makeAgent({ id: 'best-2', capabilities: [cap], status: 'online' }))

    const best = registry.findBestAgent(['cap-best'], ['best-1'])
    expect(best?.id).toBe('best-2')
  })
})
