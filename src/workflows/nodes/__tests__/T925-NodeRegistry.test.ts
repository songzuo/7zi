/**
 * T925 — AdvancedNodeRegistry 直测
 *
 * 覆盖：单例 / 注册 / 查找 / 注销 / 清空 / 执行器信息 / 自定义执行器注册。
 * 使用独立实例（私有构造函数）避免污染全局单例。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { AdvancedNodeRegistry, advancedNodeRegistry } from '../NodeRegistry'
import { NodeStatus, NodeType, type WorkflowNode } from '@/types/workflow'
import type { ExecutionContext, ExecutionResult, NodeExecutor } from '../../../lib/workflow/types'

/**
 * 通过原型上的私有构造函数创建独立实例，避免 clear() 破坏全局单例。
 */
function newRegistry(): AdvancedNodeRegistry {
  const Ctor = AdvancedNodeRegistry as unknown as {
    new (): AdvancedNodeRegistry
  }
  return new Ctor()
}

function fakeExecutor(handled: string[]): NodeExecutor {
  return {
    canHandle: (nodeType: string) => handled.includes(nodeType),
    validate: () => ({ valid: true, errors: [] }),
    execute: async (_context: ExecutionContext): Promise<ExecutionResult> => ({
      status: NodeStatus.SUCCESS,
      logs: [],
    }),
  }
}

describe('T925 AdvancedNodeRegistry — 单例与初始化', () => {
  it('导出的 advancedNodeRegistry 是 AdvancedNodeRegistry 实例', () => {
    expect(advancedNodeRegistry).toBeInstanceOf(AdvancedNodeRegistry)
  })

  it('getInstance 返回同一个单例', () => {
    expect(AdvancedNodeRegistry.getInstance()).toBe(AdvancedNodeRegistry.getInstance())
    expect(AdvancedNodeRegistry.getInstance()).toBe(advancedNodeRegistry)
  })

  it('构造即注册 5 种高级节点类型', () => {
    const registry = newRegistry()
    expect(registry.getRegisteredTypes().sort()).toEqual(
      [NodeType.AGENT, NodeType.CONDITION, NodeType.PARALLEL, 'loop', 'subworkflow'].sort()
    )
  })

  it('注册表按类型可取到执行器', () => {
    const registry = newRegistry()
    expect(registry.get(NodeType.CONDITION)).toBeDefined()
    expect(registry.get('loop')).toBeDefined()
    expect(registry.get(NodeType.PARALLEL)).toBeDefined()
    expect(registry.get('subworkflow')).toBeDefined()
    expect(registry.get(NodeType.AGENT)).toBeDefined()
  })
})

describe('T925 AdvancedNodeRegistry — has / get', () => {
  let registry: AdvancedNodeRegistry

  beforeEach(() => {
    registry = newRegistry()
  })

  it('has 对已注册类型返回 true', () => {
    expect(registry.has(NodeType.CONDITION)).toBe(true)
    expect(registry.has('loop')).toBe(true)
    expect(registry.has('subworkflow')).toBe(true)
  })

  it('has 对未注册类型返回 false', () => {
    expect(registry.has(NodeType.START)).toBe(false)
    expect(registry.has('nonexistent')).toBe(false)
  })

  it('get 对未注册类型返回 undefined', () => {
    expect(registry.get(NodeType.START)).toBeUndefined()
  })

  it('get 返回的对象与 canHandle 判断一致', () => {
    const exec = registry.get(NodeType.CONDITION)
    expect(exec?.canHandle(NodeType.CONDITION)).toBe(true)
    expect(exec?.canHandle(NodeType.AGENT)).toBe(false)
  })
})

describe('T925 AdvancedNodeRegistry — register', () => {
  let registry: AdvancedNodeRegistry

  beforeEach(() => {
    registry = newRegistry()
  })

  it('注册新执行器后对应内置类型可查', () => {
    const executor = fakeExecutor([NodeType.CONDITION])
    registry.register(executor)
    expect(registry.get(NodeType.CONDITION)).toBe(executor)
  })

  it('注册覆盖同类型旧执行器', () => {
    const first = registry.get(NodeType.CONDITION)
    const replacement = fakeExecutor([NodeType.CONDITION])
    registry.register(replacement)
    expect(registry.get(NodeType.CONDITION)).toBe(replacement)
    expect(registry.get(NodeType.CONDITION)).not.toBe(first)
  })

  it('canHandle 全部为 false 的执行器不注册任何类型', () => {
    const executor = fakeExecutor([])
    registry.register(executor)
    expect(registry.getRegisteredTypes()).toHaveLength(5)
  })

  it('register 只认 5 种内置类型，自定义类型（如 wait）永远注册不进来（怪癖）', () => {
    const before = registry.getRegisteredTypes().length
    registry.register(fakeExecutor(['wait']))
    expect(registry.getRegisteredTypes()).toHaveLength(before)
    expect(registry.has(NodeType.WAIT)).toBe(false)
  })
})

describe('T925 AdvancedNodeRegistry — unregister / clear', () => {
  let registry: AdvancedNodeRegistry

  beforeEach(() => {
    registry = newRegistry()
  })

  it('unregister 后该类型不可查', () => {
    registry.unregister(NodeType.CONDITION)
    expect(registry.has(NodeType.CONDITION)).toBe(false)
    expect(registry.get(NodeType.CONDITION)).toBeUndefined()
  })

  it('unregister 不存在的类型不报错', () => {
    expect(() => registry.unregister('nonexistent')).not.toThrow()
  })

  it('unregister 只影响目标类型', () => {
    registry.unregister(NodeType.CONDITION)
    expect(registry.has(NodeType.PARALLEL)).toBe(true)
  })

  it('clear 清空全部执行器', () => {
    registry.clear()
    expect(registry.getRegisteredTypes()).toHaveLength(0)
    expect(registry.has(NodeType.CONDITION)).toBe(false)
  })

  it('clear 之后 register 仍可恢复注册', () => {
    registry.clear()
    const executor = fakeExecutor([NodeType.CONDITION])
    registry.register(executor)
    expect(registry.get(NodeType.CONDITION)).toBe(executor)
  })
})

describe('T925 AdvancedNodeRegistry — getExecutorInfo', () => {
  let registry: AdvancedNodeRegistry

  beforeEach(() => {
    registry = newRegistry()
  })

  it('返回 5 条类型信息', () => {
    expect(registry.getExecutorInfo()).toHaveLength(5)
  })

  it('每条信息含 nodeType 与 hasExecutor', () => {
    for (const info of registry.getExecutorInfo()) {
      expect(typeof info.nodeType).toBe('string')
      expect(typeof info.hasExecutor).toBe('boolean')
    }
  })

  it('默认状态下所有类型 hasExecutor 为 true', () => {
    expect(registry.getExecutorInfo().every(i => i.hasExecutor)).toBe(true)
  })

  it('注销后对应条目的 hasExecutor 变 false', () => {
    registry.unregister('loop')
    const info = registry.getExecutorInfo().find(i => i.nodeType === 'loop')
    expect(info?.hasExecutor).toBe(false)
  })

  it('clear 后所有条目 hasExecutor 为 false', () => {
    registry.clear()
    expect(registry.getExecutorInfo().every(i => !i.hasExecutor)).toBe(true)
  })

  it('信息中的类型顺序为 condition/parallel/agent/loop/subworkflow', () => {
    expect(registry.getExecutorInfo().map(i => i.nodeType)).toEqual([
      NodeType.CONDITION,
      NodeType.PARALLEL,
      NodeType.AGENT,
      'loop',
      'subworkflow',
    ])
  })
})

describe('T925 AdvancedNodeRegistry — 与真实执行器集成', () => {
  it('取出的 condition 执行器可校验节点（怪癖：注册表里的执行器是内置实例）', () => {
    const registry = newRegistry()
    const executor = registry.get(NodeType.CONDITION)!
    const node: WorkflowNode = {
      id: 'c',
      type: NodeType.CONDITION,
      name: 'n',
      position: { x: 0, y: 0 },
      conditionConfig: { expression: 'a > 1' },
    }
    expect(executor.validate(node).valid).toBe(true)
  })

  it('取出的 agent 执行器能处理 agent 类型', () => {
    const registry = newRegistry()
    expect(registry.get(NodeType.AGENT)?.canHandle(NodeType.AGENT)).toBe(true)
  })

  it('取出的 loop 执行器能处理 loop 类型（怪癖：canHandle 签名是 string 而非 NodeType）', () => {
    const registry = newRegistry()
    expect(registry.get('loop')?.canHandle('loop')).toBe(true)
  })

  it('取出的 subworkflow 执行器能处理 subworkflow 类型', () => {
    const registry = newRegistry()
    expect(registry.get('subworkflow')?.canHandle('subworkflow')).toBe(true)
  })

  it('自定义执行器注册后 getExecutorInfo 仍只列内置 5 种', () => {
    const registry = newRegistry()
    registry.register(fakeExecutor(['wait']))
    expect(registry.getExecutorInfo()).toHaveLength(5)
    expect(registry.getRegisteredTypes()).not.toContain(NodeType.WAIT)
  })

  it('注册的自定义执行器（覆盖内置类型）执行入口可用', async () => {
    const registry = newRegistry()
    const executor = fakeExecutor([NodeType.CONDITION])
    registry.register(executor)
    const result = await registry.get(NodeType.CONDITION)!.execute({
      instanceId: 'i',
      workflowId: 'w',
      node: {} as WorkflowNode,
      variables: {},
      inputs: {},
      outputs: {},
      logs: [],
    })
    expect(result.status).toBe('success')
  })

  it('vi.spyOn 可用于验证注册表方法被调用', () => {
    const registry = newRegistry()
    const spy = vi.spyOn(registry, 'get')
    registry.get(NodeType.CONDITION)
    expect(spy).toHaveBeenCalledWith(NodeType.CONDITION)
  })
})
