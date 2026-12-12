/**
 * T925 — SubWorkflowNodeExecutor 直测
 *
 * 覆盖：校验 / 输入输出映射 / 变量解析 / 重试 / onError 策略 / 实例 ID 生成。
 * 内部模拟延时走 setTimeout，全程 fake timers。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { SubWorkflowNodeExecutor, type SubWorkflowConfig } from '../SubWorkflowNode'
import { NodeStatus, NodeType, type WorkflowNode } from '@/types/workflow'
import { createExecutionContext } from '@/lib/workflow/types'

/**
 * 让子工作流执行抛错的桩（只 mock 本类的私有方法，不 mock 外部依赖）。
 * 子工作流本身当前是模拟实现，外部无真实调用。
 */
function failSubWorkflow(executor: SubWorkflowNodeExecutor) {
  const target = executor as unknown as {
    executeSubWorkflow: (...args: unknown[]) => Promise<unknown>
  }
  return vi
    .spyOn(target, 'executeSubWorkflow')
    .mockRejectedValue(new Error('子工作流炸了'))
}

function subNode(cfg: SubWorkflowConfig, id = 'sw1'): WorkflowNode {
  return {
    id,
    type: NodeType.SUBWORKFLOW,
    name: '子工作流节点',
    position: { x: 0, y: 0 },
    subWorkflowConfig: cfg as unknown as WorkflowNode['subWorkflowConfig'],
  }
}

describe('T925 SubWorkflowNodeExecutor — 契约与校验', () => {
  let executor: SubWorkflowNodeExecutor

  beforeEach(() => {
    executor = new SubWorkflowNodeExecutor()
  })

  it('canHandle 只接受 "subworkflow"', () => {
    expect(executor.canHandle('subworkflow')).toBe(true)
    expect(executor.canHandle(NodeType.SUBWORKFLOW)).toBe(true)
    expect(executor.canHandle('sub_workflow')).toBe(false)
  })

  it('校验失败：缺少 id', () => {
    const node = subNode({ workflowId: 'w1' })
    node.id = ''
    expect(executor.validate(node).errors).toContain('子工作流节点必须包含 ID')
  })

  it('校验失败：缺少 name', () => {
    const node = subNode({ workflowId: 'w1' })
    node.name = ''
    expect(executor.validate(node).errors).toContain('子工作流节点必须包含名称')
  })

  it('校验失败：缺少 subWorkflowConfig', () => {
    const node: WorkflowNode = {
      id: 'sw',
      type: NodeType.SUBWORKFLOW,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    expect(executor.validate(node).errors).toContain('子工作流节点必须配置 subWorkflowConfig')
  })

  it('校验失败：缺少 workflowId（怪癖：types/workflow 用的是 subWorkflowId，校验只认 workflowId）', () => {
    const node = subNode({ subWorkflowId: 'child' } as unknown as SubWorkflowConfig)
    const result = executor.validate(node)
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('子工作流节点必须指定 workflowId')
  })

  it('校验失败：timeout 非正数', () => {
    const result = executor.validate(subNode({ workflowId: 'w1', timeout: -1 }))
    expect(result.errors).toContain('超时时间必须为正数')
  })

  it('校验失败：retryCount 为负数', () => {
    const result = executor.validate(subNode({ workflowId: 'w1', retryCount: -2 }))
    expect(result.errors).toContain('重试次数不能为负数')
  })

  it('校验失败：retryDelay 为负数', () => {
    const result = executor.validate(subNode({ workflowId: 'w1', retryDelay: -3 }))
    expect(result.errors).toContain('重试延迟不能为负数')
  })

  it('校验通过：合法配置', () => {
    const result = executor.validate(
      subNode({ workflowId: 'w1', timeout: 30, retryCount: 2, retryDelay: 1 })
    )
    expect(result.valid).toBe(true)
  })
})

describe('T925 SubWorkflowNodeExecutor — 执行与映射', () => {
  let executor: SubWorkflowNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new SubWorkflowNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(
    node: WorkflowNode,
    inputs: Record<string, unknown> = {},
    vars: Record<string, unknown> = {}
  ) {
    const context = createExecutionContext('i1', 'w1', node, vars, inputs, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(60_000)
    return p
  }

  it('执行成功，返回 workflowId / instanceId / inputs / outputs', async () => {
    const result = await run(subNode({ workflowId: 'child_1' }), { a: 1 })
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.output?.workflowId).toBe('child_1')
    expect(result.output?.instanceId).toMatch(/^sub_instance_/)
    expect(result.output?.inputs).toEqual({ a: 1 })
  })

  it('无 inputMapping 时把 inputs 与 variables 合并传入', async () => {
    const result = await run(subNode({ workflowId: 'child_1' }), { a: 1 }, { b: 2 })
    expect(result.output?.inputs).toEqual({ a: 1, b: 2 })
  })

  it('inputMapping 按 {目标参数: 源变量路径} 映射', async () => {
    const result = await run(
      subNode({ workflowId: 'child_1', inputMapping: { target: 'user.name' } }),
      { user: { name: '张三' } }
    )
    expect(result.output?.inputs).toEqual({ target: '张三' })
  })

  it('inputMapping 源变量不存在时映射为 undefined（怪癖：键仍存在）', async () => {
    const result = await run(
      subNode({ workflowId: 'child_1', inputMapping: { target: 'nope.deep' } }),
      { a: 1 }
    )
    const inputs = result.output?.inputs as Record<string, unknown>
    expect('target' in inputs).toBe(true)
    expect(inputs.target).toBeUndefined()
  })

  it('inputMapping 支持一级路径', async () => {
    const result = await run(
      subNode({ workflowId: 'child_1', inputMapping: { target: 'name' } }),
      { name: '李四' }
    )
    expect((result.output?.inputs as Record<string, unknown>).target).toBe('李四')
  })

  it('无 outputMapping 时原样返回子工作流输出', async () => {
    const result = await run(subNode({ workflowId: 'child_1' }))
    const outputs = result.output?.outputs as Record<string, unknown>
    expect(outputs.result).toBe('子工作流执行完成')
    expect(outputs.timestamp).toBeDefined()
  })

  it('outputMapping 按 {目标变量: 子输出参数} 映射', async () => {
    const result = await run(
      subNode({ workflowId: 'child_1', outputMapping: { final: 'result' } })
    )
    expect((result.output?.outputs as Record<string, unknown>).final).toBe('子工作流执行完成')
  })

  it('workflowVersion 缺省为 1，显式时透传', async () => {
    const r1 = await run(subNode({ workflowId: 'child_1' }))
    expect(r1.output?.workflowVersion).toBe(1)
    const r2 = await run(subNode({ workflowId: 'child_1', workflowVersion: 7 }))
    expect(r2.output?.workflowVersion).toBe(7)
  })

  it('instanceId 形如 sub_instance_<时间戳>_<随机串>', async () => {
    const result = await run(subNode({ workflowId: 'child_1' }))
    expect(String(result.output?.instanceId)).toMatch(/^sub_instance_\d+_[a-z0-9]{9}$/)
  })

  it('日志包含调用与完成记录', async () => {
    const result = await run(subNode({ workflowId: 'child_1' }))
    expect(result.logs.some(l => l.message.includes('开始执行子工作流节点'))).toBe(true)
    expect(result.logs.some(l => l.message.includes('调用子工作流: child_1'))).toBe(true)
    expect(result.logs.some(l => l.message.includes('子工作流执行完成'))).toBe(true)
  })

  it('结果带 metrics.cpuTime', async () => {
    const result = await run(subNode({ workflowId: 'child_1' }))
    expect(result.metrics?.cpuTime).toBeGreaterThanOrEqual(0)
  })
})

describe('T925 SubWorkflowNodeExecutor — 错误与重试', () => {
  let executor: SubWorkflowNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new SubWorkflowNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(node: WorkflowNode, inputs: Record<string, unknown> = {}) {
    const context = createExecutionContext('i1', 'w1', node, {}, inputs, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(120_000)
    return p
  }

  it('onError 缺省时执行失败 → FAILED + SUBWORKFLOW_EXECUTION_FAILED', async () => {
    failSubWorkflow(executor)
    const result = await run(subNode({ workflowId: 'child_1' }))
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.code).toBe('SUBWORKFLOW_EXECUTION_FAILED')
    expect(result.error?.retryable).toBe(false)
  })

  it('onError = continue 时执行失败仍返回 SUCCESS 并带 continued 标记', async () => {
    failSubWorkflow(executor)
    const result = await run(subNode({ workflowId: 'child_1', onError: 'continue' }))
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.error).toBeUndefined()
    expect((result.output as Record<string, unknown>).continued).toBe(true)
  })

  it('onError = retry 时错误标记为 retryable', async () => {
    failSubWorkflow(executor)
    const result = await run(subNode({ workflowId: 'child_1', onError: 'retry' }))
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.retryable).toBe(true)
  })

  it('retryCount > 0 时按次数重试并记录 warn 日志', async () => {
    const spy = failSubWorkflow(executor)
    const result = await run(subNode({ workflowId: 'child_1', retryCount: 2 }))
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(spy).toHaveBeenCalledTimes(3)
    expect(result.logs.filter(l => l.level === 'warn')).toHaveLength(3)
    expect(result.logs.filter(l => l.message.includes('重试第')).length).toBe(2)
  })

  it('retryCount = 0 时只调用一次', async () => {
    const spy = failSubWorkflow(executor)
    await run(subNode({ workflowId: 'child_1' }))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('subWorkflowConfig 缺失时 execute 直接抛 TypeError（取 config 发生在 try 之外）', async () => {
    const node: WorkflowNode = {
      id: 'sw',
      type: NodeType.SUBWORKFLOW,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    await expect(executor.execute(context)).rejects.toThrow(TypeError)
  })
})
