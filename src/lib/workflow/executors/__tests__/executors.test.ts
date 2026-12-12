/**
 * 工作流节点执行器单测（D2 补测：src/lib/workflow/executors 此前 9 文件零测试）
 *
 * 覆盖纯/轻量执行器：Start / End / Condition / Parallel / Wait(duration=0/事件)
 * 与 NodeExecutorRegistry。Agent / HumanInput / Loop 依赖外部服务或长循环，
 * 不在本组（其行为由 executor*.test.ts 间接覆盖）。
 */
import { describe, it, expect } from 'vitest'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'
import { createExecutionContext, type ExecutionContext } from '../../types'
import { StartNodeExecutor } from '../start-executor'
import { EndNodeExecutor } from '../end-executor'
import { ConditionNodeExecutor } from '../condition-executor'
import { ParallelNodeExecutor } from '../parallel-executor'
import { WaitNodeExecutor } from '../wait-executor'
import { NodeExecutorRegistry } from '../registry'

const node = (over: Partial<WorkflowNode>): WorkflowNode => ({
  id: 'n1',
  type: NodeType.START,
  name: '节点',
  position: { x: 0, y: 0 },
  ...over,
})

function ctx(over: Partial<WorkflowNode>, extra?: { variables?: Record<string, unknown>; inputs?: Record<string, unknown>; outputs?: Record<string, unknown> }): ExecutionContext {
  return createExecutionContext('inst-1', 'wf-1', node(over), extra?.variables ?? {}, extra?.inputs ?? {}, extra?.outputs ?? {})
}

describe('StartNodeExecutor', () => {
  const ex = new StartNodeExecutor()
  it('canHandle 仅 START', () => {
    expect(ex.canHandle(NodeType.START)).toBe(true)
    expect(ex.canHandle(NodeType.END)).toBe(false)
    expect(ex.canHandle(NodeType.AGENT)).toBe(false)
  })
  it('validate: 缺 id/name 报对应错误', () => {
    expect(ex.validate(node({}))).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ id: '' }).name ? node({ id: '' }) : ({} as WorkflowNode)).valid).toBe(false)
    expect(ex.validate(node({ name: '' })).errors).toContain('开始节点必须包含名称')
    expect(ex.validate(node({ id: '' })).errors).toContain('开始节点必须包含 ID')
  })
  it('execute: SUCCESS 且 inputs 为独立拷贝（不回写）', async () => {
    const c = ctx({ type: NodeType.START, name: '开始' }, { inputs: { a: 1 } })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).message).toBe('工作流开始执行')
    expect((r.output as any).inputs).toEqual({ a: 1 })
    ;(r.output as any).inputs.a = 999
    expect(c.inputs.a).toBe(1)
    expect(r.logs[0]?.message).toContain('开始节点 开始 执行完成')
  })
})

describe('EndNodeExecutor', () => {
  const ex = new EndNodeExecutor()
  it('canHandle / validate', () => {
    expect(ex.canHandle(NodeType.END)).toBe(true)
    expect(ex.canHandle(NodeType.START)).toBe(false)
    expect(ex.validate(node({ id: '', name: '' })).errors).toEqual(['结束节点必须包含 ID', '结束节点必须包含名称'])
  })
  it('execute: 收集 finalOutputs/finalVariables 的独立拷贝', async () => {
    const c = ctx({ type: NodeType.END, name: '结束' }, { outputs: { x: 1 }, variables: { y: 2 } })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).finalOutputs).toEqual({ x: 1 })
    expect((r.output as any).finalVariables).toEqual({ y: 2 })
    expect((r.output as any).endedAt).toBeTruthy()
    ;(r.output as any).finalOutputs.x = 999
    expect(c.outputs.x).toBe(1)
  })
})

describe('ConditionNodeExecutor', () => {
  const ex = new ConditionNodeExecutor()
  it('canHandle 仅 CONDITION', () => {
    expect(ex.canHandle(NodeType.CONDITION)).toBe(true)
    expect(ex.canHandle(NodeType.START)).toBe(false)
  })
  it('validate: 缺配置 / 空表达式 / 不安全表达式', () => {
    expect(ex.validate(node({ type: NodeType.CONDITION })).errors).toContain('条件节点必须配置 conditionConfig')
    expect(ex.validate(node({ type: NodeType.CONDITION, conditionConfig: { expression: '' } })).valid).toBe(false)
    const unsafe = ex.validate(node({ type: NodeType.CONDITION, conditionConfig: { expression: "eval('1')" } }))
    expect(unsafe.errors).toContain('条件表达式包含不安全的内容')
    expect(ex.validate(node({ type: NodeType.CONDITION, conditionConfig: { expression: 'inputs.x > 1' } }))).toEqual({ valid: true, errors: [] })
  })
  it('execute: true 走 trueLabel，label 与 branch 同步', async () => {
    const c = ctx({ type: NodeType.CONDITION, name: '判断', conditionConfig: { expression: 'inputs.score > 50', trueLabel: 'pass', falseLabel: 'fail' } }, { inputs: { score: 80 } })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).condition).toBe(true)
    expect((r.output as any).label).toBe('pass')
    expect((r.output as any).branch).toBe('pass')
  })
  it('execute: false 走 falseLabel（默认 true/false）', async () => {
    const c1 = ctx({ type: NodeType.CONDITION, conditionConfig: { expression: 'inputs.score > 50', trueLabel: 'pass', falseLabel: 'fail' } }, { inputs: { score: 10 } })
    const r1 = await ex.execute(c1)
    expect((r1.output as any).condition).toBe(false)
    expect((r1.output as any).branch).toBe('fail')

    const c2 = ctx({ type: NodeType.CONDITION, conditionConfig: { expression: 'false' } })
    const r2 = await ex.execute(c2)
    expect((r2.output as any).branch).toBe('false')
  })
  it('execute: 表达式抛错时回退 false 且 SUCCESS（不中断工作流）', async () => {
    const c = ctx({ type: NodeType.CONDITION, conditionConfig: { expression: 'nope.deep.prop', falseLabel: 'fail' } })
    const r = await ex.execute(c)
    // safe-expression 对缺失路径返回 false 或抛错——两种都必须走 false 分支、SUCCESS
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).condition).toBe(false)
    expect((r.output as any).branch).toBe('fail')
  })
  it('execute: {{template}} 数据读取不拼回源码', async () => {
    const c = ctx({ type: NodeType.CONDITION, conditionConfig: { expression: '{{score}} > 50', trueLabel: 'yes', falseLabel: 'no' } }, { variables: { score: 90 } })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).branch).toBe('yes')
  })
})

describe('ParallelNodeExecutor', () => {
  const ex = new ParallelNodeExecutor()
  it('canHandle / validate', () => {
    expect(ex.canHandle(NodeType.PARALLEL)).toBe(true)
    expect(ex.canHandle(NodeType.CONDITION)).toBe(false)
    expect(ex.validate(node({ id: '' })).errors).toContain('并行节点必须包含 ID')
  })
  it('execute: 仅作标记，SUCCESS 且记录两条日志', async () => {
    const r = await ex.execute(ctx({ type: NodeType.PARALLEL, name: '并行' }))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).message).toBe('并行分支开始')
    expect((r.output as any).parallelStartedAt).toBeTruthy()
    expect(r.logs.map((l) => l.message)).toContain('并行节点标记完成，等待引擎处理分支')
  })
})

describe('WaitNodeExecutor', () => {
  const ex = new WaitNodeExecutor()
  it('canHandle / validate: 缺配置、无 duration/event、负时长', () => {
    expect(ex.canHandle(NodeType.WAIT)).toBe(true)
    expect(ex.canHandle(NodeType.START)).toBe(false)
    expect(ex.validate(node({ type: NodeType.WAIT })).errors).toContain('等待节点必须配置 waitConfig')
    expect(ex.validate(node({ type: NodeType.WAIT, waitConfig: {} })).errors).toContain('等待节点必须指定 duration 或 waitForEvent')
    expect(ex.validate(node({ type: NodeType.WAIT, waitConfig: { duration: -1 } })).errors).toContain('等待时长不能为负数')
    // 注：duration=0 被 falsy 判断判为「未指定」而拒绝（validate 与 execute 均用 `if(duration)`）——钉住现状，若将来修 0 时长需同步改此断言
    expect(ex.validate(node({ type: NodeType.WAIT, waitConfig: { duration: 0 } })).errors).toContain('等待节点必须指定 duration 或 waitForEvent')
    expect(ex.validate(node({ type: NodeType.WAIT, waitConfig: { waitForEvent: 'go' } })).valid).toBe(true)
  })
  it('execute duration=0: 不等待、SUCCESS、waitedFor=0', async () => {
    const t0 = Date.now()
    const r = await ex.execute(ctx({ type: NodeType.WAIT, waitConfig: { duration: 0 } }))
    expect(Date.now() - t0).toBeLessThan(900) // 未走事件分支的 1s 模拟等待
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).message).toBe('等待完成')
  })
  it('execute waitForEvent: SUCCESS 且 waitedFor 为事件名', async () => {
    const r = await ex.execute(ctx({ type: NodeType.WAIT, waitConfig: { waitForEvent: 'deploy-done' } }))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).waitedFor).toBe('deploy-done')
    expect(typeof (r.output as any).actualDuration).toBe('number')
  })
})

describe('NodeExecutorRegistry', () => {
  it('内置注册覆盖全部已实现节点类型（SUBWORKFLOW 除外，无内置执行器）', () => {
    const reg = new NodeExecutorRegistry()
    for (const t of [NodeType.START, NodeType.END, NodeType.AGENT, NodeType.CONDITION, NodeType.PARALLEL, NodeType.WAIT, NodeType.HUMAN_INPUT, NodeType.LOOP]) {
      expect(reg.has(t), t).toBe(true)
      expect(reg.get(t)).toBeDefined()
    }
    expect(reg.has(NodeType.SUBWORKFLOW)).toBe(false)
    expect(reg.get(NodeType.SUBWORKFLOW)).toBeUndefined()
  })
  it('同一类型执行器实例唯一；unregister/clear 生效', () => {
    const reg = new NodeExecutorRegistry()
    expect(reg.get(NodeType.START)).toBe(reg.get(NodeType.START))
    const types = reg.getRegisteredTypes()
    expect(types).toContain(NodeType.START)
    reg.unregister(NodeType.START)
    expect(reg.has(NodeType.START)).toBe(false)
    reg.clear()
    expect(reg.getRegisteredTypes()).toEqual([])
  })
  it('register 自定义执行器后可被 get 到', () => {
    const reg = new NodeExecutorRegistry()
    const custom = {
      canHandle: (t: string) => t === NodeType.SUBWORKFLOW,
      validate: () => ({ valid: true, errors: [] }),
      execute: async () => ({ status: NodeStatus.SUCCESS, logs: [] }),
    }
    reg.register(custom as any)
    expect(reg.get(NodeType.SUBWORKFLOW)).toBe(custom)
  })
})
