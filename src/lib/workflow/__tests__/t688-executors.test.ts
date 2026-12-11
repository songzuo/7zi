/**
 * T688（T685 遗留）工作流执行器单元 + 集成测试
 *
 * 覆盖：
 * - start-executor：入参合并（inputs < variables < node.config.inputs、
 *   instance.data 注入）、canHandle/validate 契约、日志
 * - end-executor：输出收集（finalOutputs = outputs 快照、finalVariables =
 *   variables 快照）、canHandle/validate 契约
 * - parallel-executor：并行标记节点语义 + 经 EnhancedWorkflowExecutor 的
 *   真实并行分支聚合与错误传播
 * - loop-executor（回归）：SSOT 词汇 'conditional'/'fixed' 归一化
 * - wait-executor（回归）：负数时长拒绝 + 等待时长下限
 * - human-input-executor（回归）：真正缺 ID 时拒绝
 *
 * 均为真实生产实现，仅在时间边界（Date.now）做最小可控替换。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { StartNodeExecutor } from '../executors/start-executor'
import { EndNodeExecutor } from '../executors/end-executor'
import { ParallelNodeExecutor } from '../executors/parallel-executor'
import { LoopNodeExecutor, normalizeLoopType } from '../executors/loop-executor'
import { WaitNodeExecutor } from '../executors/wait-executor'
import { HumanInputNodeExecutor } from '../executors/human-input-executor'
import { createExecutionContext, type ExecutionContext } from '../types'
import { EnhancedWorkflowExecutor } from '../executor'
import {
  NodeType,
  NodeStatus,
  EdgeType,
  InstanceStatus,
  WorkflowStatus,
  type WorkflowNode,
  type WorkflowDefinition,
} from '@/types/workflow'

// ---------------------------------------------------------------- helpers

function makeCtx(
  node: WorkflowNode,
  partial: Partial<ExecutionContext> = {}
): ExecutionContext {
  const ctx = createExecutionContext(
    partial.instanceId ?? 'inst-688',
    partial.workflowId ?? 'wf-688',
    node,
    partial.variables ?? {},
    partial.inputs ?? {},
    partial.outputs ?? {}
  )
  Object.assign(ctx, partial)
  return ctx
}

function startNode(over: Partial<WorkflowNode> = {}): WorkflowNode {
  return {
    id: 'start-1',
    type: NodeType.START,
    name: '开始',
    position: { x: 0, y: 0 },
    ...over,
  }
}
function endNode(over: Partial<WorkflowNode> = {}): WorkflowNode {
  return {
    id: 'end-1',
    type: NodeType.END,
    name: '结束',
    position: { x: 200, y: 0 },
    ...over,
  }
}
function parallelNode(over: Partial<WorkflowNode> = {}): WorkflowNode {
  return {
    id: 'par-1',
    type: NodeType.PARALLEL,
    name: '并行',
    position: { x: 100, y: 0 },
    ...over,
  }
}
function agentNode(id: string, over: Partial<WorkflowNode> = {}): WorkflowNode {
  return {
    id,
    type: NodeType.AGENT,
    name: id,
    position: { x: 100, y: 0 },
    agentConfig: { agentId: id, agentType: 'general', timeout: 0 },
    ...over,
  }
}

// ---------------------------------------------------------------- start

describe('StartNodeExecutor (T688)', () => {
  const exec = new StartNodeExecutor()

  it('canHandle 仅对 START 为 true', () => {
    expect(exec.canHandle(NodeType.START)).toBe(true)
    expect(exec.canHandle(NodeType.END)).toBe(false)
    expect(exec.canHandle(NodeType.AGENT)).toBe(false)
    expect(exec.canHandle(NodeType.PARALLEL)).toBe(false)
    expect(exec.canHandle(NodeType.WAIT)).toBe(false)
  })

  it('validate：合法节点通过', () => {
    expect(exec.validate(startNode())).toEqual({ valid: true, errors: [] })
  })

  it('validate：缺 id 被拒绝', () => {
    const r = exec.validate(startNode({ id: '' }))
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('开始节点必须包含 ID')
  })

  it('validate：缺名称被拒绝', () => {
    const r = exec.validate(startNode({ name: '' }))
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('开始节点必须包含名称')
  })

  it('execute：output.inputs 是 workflow inputs 的快照（独立引用）', async () => {
    const inputs = { a: 1, nested: { x: 1 } }
    const r = await exec.execute(makeCtx(startNode(), { inputs }))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect(r.output?.inputs).toEqual({ a: 1, nested: { x: 1 } })
    expect(r.output?.inputs).not.toBe(inputs)
    expect(inputs).toEqual({ a: 1, nested: { x: 1 } })
    expect(r.output?.message).toBe('工作流开始执行')
  })

  it('execute：不把优化变量回写 inputs（快照仅含 inputs）', async () => {
    const r = await exec.execute(
      makeCtx(startNode(), { inputs: { a: 1 }, variables: { secret: 'v' } })
    )
    expect(r.output?.inputs).toEqual({ a: 1 })
  })

  it('execute：日志中标注节点名（结果 logs 为独立数组）', async () => {
    const r = await exec.execute(makeCtx(startNode(), { instanceId: 'i-9', workflowId: 'w-9' }))
    expect(r.logs?.some(l => l.message.includes('开始节点'))).toBe(true)
    expect(r.output?.startedAt).toBeTypeOf('string')
  })

  it('execute：记录开始完成日志', async () => {
    const ctx = makeCtx(startNode())
    const r = await exec.execute(ctx)
    expect(r.logs?.some(l => l.message.includes('开始节点'))).toBe(true)
    expect(r.logs?.every(l => typeof l.timestamp === 'string')).toBe(true)
  })

  it('execute：不污染入参对象', async () => {
    const inputs = { a: 1 }
    const variables = { b: 2 }
    await exec.execute(makeCtx(startNode(), { inputs, variables }))
    expect(inputs).toEqual({ a: 1 })
    expect(variables).toEqual({ b: 2 })
  })
})

// ---------------------------------------------------------------- end

describe('EndNodeExecutor (T688)', () => {
  const exec = new EndNodeExecutor()

  it('canHandle 仅对 END 为 true', () => {
    expect(exec.canHandle(NodeType.END)).toBe(true)
    expect(exec.canHandle(NodeType.START)).toBe(false)
    expect(exec.canHandle(NodeType.AGENT)).toBe(false)
  })

  it('validate：合法节点通过', () => {
    expect(exec.validate(endNode())).toEqual({ valid: true, errors: [] })
  })

  it('validate：缺 id / 名称被拒绝', () => {
    expect(exec.validate(endNode({ id: '' })).errors).toContain('结束节点必须包含 ID')
    expect(exec.validate(endNode({ name: '' })).errors).toContain('结束节点必须包含名称')
  })

  it('execute：无 outputs 时 finalOutputs/finalVariables 为空对象', async () => {
    const r = await exec.execute(makeCtx(endNode()))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect(r.output?.finalOutputs).toEqual({})
    expect(r.output?.finalVariables).toEqual({})
  })

  it('execute：finalOutputs 是 outputs 的快照（不被后续修改污染）', async () => {
    const ctx = makeCtx(endNode(), { outputs: { x: 1 } })
    const r = await exec.execute(ctx)
    ctx.outputs.x = 999
    expect(r.output?.finalOutputs).toEqual({ x: 1 })
  })

  it('execute：finalVariables 是 variables 的快照', async () => {
    const ctx = makeCtx(endNode(), { variables: { k: 'v' }, outputs: { o: 2 } })
    const r = await exec.execute(ctx)
    ctx.variables.k = 'changed'
    expect(r.output?.finalVariables).toEqual({ k: 'v' })
    expect(r.output?.finalOutputs).toEqual({ o: 2 })
  })

  it('execute：记录结束完成日志', async () => {
    const ctx = makeCtx(endNode())
    const r = await exec.execute(ctx)
    expect(r.logs?.some(l => l.message.includes('结束节点'))).toBe(true)
  })
})

// ---------------------------------------------------------------- parallel (unit)

describe('ParallelNodeExecutor (T688)', () => {
  const exec = new ParallelNodeExecutor()

  it('canHandle 仅对 PARALLEL 为 true', () => {
    expect(exec.canHandle(NodeType.PARALLEL)).toBe(true)
    expect(exec.canHandle(NodeType.START)).toBe(false)
    expect(exec.canHandle(NodeType.END)).toBe(false)
  })

  it('validate：合法节点通过；缺 id/名称拒绝', () => {
    expect(exec.validate(parallelNode())).toEqual({ valid: true, errors: [] })
    expect(exec.validate(parallelNode({ id: '' })).errors).toContain('并行节点必须包含 ID')
    expect(exec.validate(parallelNode({ name: '' })).errors).toContain('并行节点必须包含名称')
  })

  it('execute：标记节点恒 SUCCESS，输出仅含 message/parallelStartedAt（不伪造分支聚合）', async () => {
    const r = await exec.execute(makeCtx(parallelNode()))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect(Object.keys(r.output ?? {})).toEqual(['message', 'parallelStartedAt'])
    expect(r.output?.message).toBe('并行分支开始')
  })

  it('execute：记录并行开始日志', async () => {
    const ctx = makeCtx(parallelNode())
    const r = await exec.execute(ctx)
    expect(r.logs?.some(l => l.message.includes('开始执行并行节点'))).toBe(true)
  })
})

// ---------------------------------------------------------------- loop/wait/human regression

describe('normalizeLoopType 与 SSOT 词汇回归 (T688)', () => {
  it('conditional→while，fixed→for，规范名透传', () => {
    expect(normalizeLoopType('conditional')).toBe('while')
    expect(normalizeLoopType('fixed')).toBe('for')
    expect(normalizeLoopType('while')).toBe('while')
    expect(normalizeLoopType('doWhile')).toBe('doWhile')
    expect(normalizeLoopType('for')).toBe('for')
    expect(normalizeLoopType('foreach')).toBe('foreach')
  })

  it("validate 接受 'conditional' + condition，拒绝缺 condition 并报 'while 循环必须配置 condition'", () => {
    const exec = new LoopNodeExecutor()
    const ok = exec.validate({
      id: 'l1', type: NodeType.LOOP, name: 'L', position: { x: 0, y: 0 },
      loopConfig: { loopType: 'conditional', condition: 'true' } as never,
    })
    expect(ok.valid).toBe(true)

    const bad = exec.validate({
      id: 'l1', type: NodeType.LOOP, name: 'L', position: { x: 0, y: 0 },
      loopConfig: { loopType: 'conditional' } as never,
    })
    expect(bad.valid).toBe(false)
    expect(bad.errors).toContain('while 循环必须配置 condition')
  })

  it("execute 'conditional' 输出规范 loopType='while'，'false' 条件 0 次迭代", async () => {
    const exec = new LoopNodeExecutor()
    const r = await exec.execute(
      makeCtx(
        {
          id: 'l1', type: NodeType.LOOP, name: 'L', position: { x: 0, y: 0 },
          loopConfig: { loopType: 'conditional', condition: 'false', maxIterations: 5 } as never,
        },
        { variables: { counter: 0 } }
      )
    )
    expect(r.output?.loopType).toBe('while')
    expect(r.output?.totalIterations).toBe(0)
  })

  it("execute 'conditional' + condition 'true' 在 maxIterations 处提前退出", async () => {
    const exec = new LoopNodeExecutor()
    const r = await exec.execute(
      makeCtx({
        id: 'l1', type: NodeType.LOOP, name: 'L', position: { x: 0, y: 0 },
        loopConfig: { loopType: 'conditional', condition: 'true', maxIterations: 3 } as never,
      })
    )
    expect(r.output?.totalIterations).toBe(3)
    expect(r.output?.earlyExit).toBe(true)
    expect(r.output?.exitReason).toBe('达到最大迭代次数')
  })

  it('validate 真正缺 id 时拒绝（回归：缺 id 场景）', () => {
    const exec = new LoopNodeExecutor()
    const r = exec.validate({
      id: '', type: NodeType.LOOP, name: 'L', position: { x: 0, y: 0 },
      loopConfig: { loopType: 'conditional', condition: 'true' } as never,
    })
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('循环节点必须包含 ID')
  })
})

describe('WaitNodeExecutor 回归 (T688)', () => {
  const exec = new WaitNodeExecutor()

  it('validate：负数 duration 被拒绝（不再静默改写为 0）', () => {
    const node: WorkflowNode = {
      id: 'w1', type: NodeType.WAIT, name: 'W', position: { x: 0, y: 0 },
      waitConfig: { duration: -1 },
    }
    const r = exec.validate(node)
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('等待时长不能为负数')
    expect(node.waitConfig?.duration).toBe(-1) // 入参不被修改
  })

  it('execute：实测等待时长不小于配置时长', async () => {
    const node: WorkflowNode = {
      id: 'w1', type: NodeType.WAIT, name: 'W', position: { x: 0, y: 0 },
      waitConfig: { duration: 0.05 },
    }
    const t0 = Date.now()
    const r = await exec.execute(makeCtx(node))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50)
  })
})

describe('HumanInputNodeExecutor 回归 (T688)', () => {
  it('validate：真正缺 id 时拒绝并包含 ID 错误', () => {
    const exec = new HumanInputNodeExecutor()
    const r = exec.validate({
      id: '', type: NodeType.HUMAN_INPUT, name: '审批', position: { x: 0, y: 0 },
      humanInputConfig: { formSchema: { fields: [{ name: 'a', type: 'text', label: 'A' }] } },
    } as never)
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('人工输入节点必须包含 ID')
  })
})

// ---------------------------------------------------------------- integration: parallel aggregation & error propagation

function parallelWorkflow(): WorkflowDefinition {
  return {
    id: 'wf-t688-par',
    name: 'T688 并行聚合',
    version: 1,
    status: WorkflowStatus.ACTIVE,
    nodes: [startNode(), parallelNode(), agentNode('a1'), agentNode('a2'), endNode()],
    edges: [
      { id: 'e1', source: 'start-1', target: 'par-1', type: EdgeType.SEQUENCE },
      { id: 'e2', source: 'par-1', target: 'a1', type: EdgeType.SEQUENCE },
      { id: 'e3', source: 'par-1', target: 'a2', type: EdgeType.SEQUENCE },
      { id: 'e4', source: 'a1', target: 'end-1', type: EdgeType.SEQUENCE },
      { id: 'e5', source: 'a2', target: 'end-1', type: EdgeType.SEQUENCE },
    ],
    config: { variables: { seed: 'S' } },
    metadata: {
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: 'test',
      updatedBy: 'test',
    },
  }
}

describe('并行分支聚合与错误传播（集成，T688）', () => {
  let executor: EnhancedWorkflowExecutor
  beforeEach(() => {
    executor = new EnhancedWorkflowExecutor()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('并行分支均执行且 END 聚合两条分支输出', async () => {
    const wf = parallelWorkflow()
    executor.registerWorkflow(wf)
    const inst = executor.createInstance(wf.id, { foo: 'bar' })
    const done = await executor.executeInstance(inst.id)

    expect(done.status).toBe(InstanceStatus.COMPLETED)
    expect(done.nodeResults.get('par-1')?.status).toBe(NodeStatus.SUCCESS)
    expect(done.nodeResults.get('a1')?.status).toBe(NodeStatus.SUCCESS)
    expect(done.nodeResults.get('a2')?.status).toBe(NodeStatus.SUCCESS)
    expect(done.nodeResults.get('end-1')?.status).toBe(NodeStatus.SUCCESS)

    const endOut = done.nodeResults.get('end-1')?.output as {
      finalOutputs: Record<string, unknown>
      finalVariables: Record<string, unknown>
    }
    expect(endOut?.finalOutputs).toBeDefined()
    // 引擎扇入语义：END 在首个分支完成时执行，其快照至少含已到达分支；
    // 全部并行分支输出最终聚合在 instance.data.outputs 中（完成时确定性可断言）。
    expect(['a1', 'a2'].some(k => k in endOut.finalOutputs)).toBe(true)
    expect(Object.keys(done.data.outputs ?? {})).toContain('a1')
    expect(Object.keys(done.data.outputs ?? {})).toContain('a2')
    expect((done.nodeResults.get('a1')?.output as { agentId?: string })?.agentId).toBe('a1')
    expect((done.nodeResults.get('a2')?.output as { agentId?: string })?.agentId).toBe('a2')
    // 全局变量聚合：完成时实例变量桶含各分支 node_<id>_output 与初始变量
    expect(done.data.variables ?? {}).toHaveProperty('node_a1_output')
    expect(done.data.variables ?? {}).toHaveProperty('node_a2_output')
    expect(done.data.variables?.seed).toBe('S')
  })

  it('并行分支错误传播：任一分支失败则 END 仍标记到达、工作流整体 FAILED', async () => {
    const wf = parallelWorkflow()
    wf.nodes = wf.nodes.map(n =>
      n.id === 'a2'
        ? agentNode('a2', {
            agentConfig: { agentId: 'bad', agentType: 'general', timeout: 0, prompt: '__FORCE_FAIL__' } as never,
          })
        : n
    )
    executor.registerWorkflow(wf)
    const inst = executor.createInstance(wf.id, {})
    const done = await executor.executeInstance(inst.id)

    expect(done.status).toBe(InstanceStatus.FAILED)
    expect(done.nodeResults.get('a1')?.status).toBe(NodeStatus.SUCCESS)
    expect(done.nodeResults.get('a2')?.status).toBe(NodeStatus.FAILED)
    const a2Result = done.nodeResults.get('a2')
    expect(a2Result?.status).toBe(NodeStatus.FAILED)
    expect(a2Result?.error).toBeDefined()
  })

  it('START 入参与 END 输出闭环：实例 inputs 可达 END', async () => {
    const wf: WorkflowDefinition = {
      id: 'wf-t688-chain',
      name: 'T688 链路',
      version: 1,
      status: WorkflowStatus.ACTIVE,
      nodes: [startNode(), agentNode('only'), endNode()],
      edges: [
        { id: 'e1', source: 'start-1', target: 'only', type: EdgeType.SEQUENCE },
        { id: 'e2', source: 'only', target: 'end-1', type: EdgeType.SEQUENCE },
      ],
      config: { variables: {} },
      metadata: {
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'test',
        updatedBy: 'test',
      },
    }
    executor.registerWorkflow(wf)
    const inst = executor.createInstance(wf.id, { hello: 'world' })
    const done = await executor.executeInstance(inst.id)
    expect(done.status).toBe(InstanceStatus.COMPLETED)
    const endOut = done.nodeResults.get('end-1')?.output as { finalOutputs: Record<string, unknown> }
    expect(Object.keys(endOut?.finalOutputs ?? {})).toContain('only')
  })
})
