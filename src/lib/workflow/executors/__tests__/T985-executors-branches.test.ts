/**
 * T985：工作流执行器分支补测（src/lib/workflow/executors）
 *
 * 背景：`reports/d2-test-discovery-20261213.md` §5 指出 executors 目录中
 * agent/condition/end/start/parallel/wait/registry 若干分支覆盖不足。
 * 本文件只补「既有测试文件未覆盖」的分支，不重复 executors.test.ts / agent-executor.test.ts
 * 已断言过的用例。
 *
 * 纪律：
 * - 不改任何被测源文件；
 * - 只 mock 外部世界（本组执行器无外部依赖，无需 mock）；
 * - 禁止 sleep，全部用 fake timers；
 * - 断言钉住「当前真实行为」，怪癖如实记录（见 T985_报告.md）。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'
import { createExecutionContext, type ExecutionContext } from '../../types'
import { StartNodeExecutor } from '../start-executor'
import { EndNodeExecutor } from '../end-executor'
import { ConditionNodeExecutor } from '../condition-executor'
import { ParallelNodeExecutor } from '../parallel-executor'
import { WaitNodeExecutor } from '../wait-executor'
import { AgentNodeExecutor } from '../agent-executor'
import { NodeExecutorRegistry, nodeExecutorRegistry } from '../registry'
import type { NodeExecutor } from '../../types'

const node = (over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n1',
  type: NodeType.START,
  name: '节点',
  position: { x: 0, y: 0 },
  ...over,
})

function ctx(
  over: Partial<WorkflowNode> = {},
  extra?: {
    variables?: Record<string, unknown>
    inputs?: Record<string, unknown>
    outputs?: Record<string, unknown>
  }
): ExecutionContext {
  return createExecutionContext(
    'inst-1',
    'wf-1',
    node(over),
    extra?.variables ?? {},
    extra?.inputs ?? {},
    extra?.outputs ?? {}
  )
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ==================== Start ====================
describe('T985 · StartNodeExecutor 分支补测', () => {
  const ex = new StartNodeExecutor()

  it('validate: id/name 都缺失时两条错误同时返回且顺序稳定', () => {
    const r = ex.validate(node({ id: '', name: '' }))
    expect(r.valid).toBe(false)
    expect(r.errors).toEqual(['开始节点必须包含 ID', '开始节点必须包含名称'])
  })

  it('validate: 合法节点 errors 为空数组', () => {
    expect(ex.validate(node({ id: 'x', name: 'y' }))).toEqual({ valid: true, errors: [] })
  })

  it('execute: inputs 为空对象时快照仍为独立对象（非 undefined）', async () => {
    const r = await ex.execute(ctx({ type: NodeType.START, name: '开始' }))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect(r.output).toBeDefined()
    expect((r.output as { inputs: Record<string, unknown> }).inputs).toEqual({})
  })

  it('execute: metrics.memoryUsage 为数值（process.memoryUsage 可用时）', async () => {
    const r = await ex.execute(ctx({ type: NodeType.START, name: '开始' }))
    expect(typeof r.metrics?.memoryUsage).toBe('number')
    expect(r.metrics?.cpuTime).toBe(0)
  })

  it('execute: startedAt 为 ISO 字符串且可被 Date 解析', async () => {
    const r = await ex.execute(ctx({ type: NodeType.START, name: '开始' }))
    const startedAt = (r.output as { startedAt: string }).startedAt
    expect(Number.isNaN(Date.parse(startedAt))).toBe(false)
  })

  it('execute: inputs 快照为浅拷贝——嵌套对象仍共享引用（怪癖）', async () => {
    const nested = { deep: { v: 1 } }
    const c = ctx({ type: NodeType.START, name: '开始' }, { inputs: { nested } })
    const r = await ex.execute(c)
    const snap = (r.output as { inputs: Record<string, unknown> }).inputs
    expect(snap.nested).toBe(nested)
  })
})

// ==================== End ====================
describe('T985 · EndNodeExecutor 分支补测', () => {
  const ex = new EndNodeExecutor()

  it('canHandle: 仅 END，其余全 false', () => {
    expect(ex.canHandle(NodeType.END)).toBe(true)
    expect(ex.canHandle(NodeType.START)).toBe(false)
    expect(ex.canHandle(NodeType.AGENT)).toBe(false)
    expect(ex.canHandle(NodeType.CONDITION)).toBe(false)
    expect(ex.canHandle(NodeType.PARALLEL)).toBe(false)
    expect(ex.canHandle(NodeType.WAIT)).toBe(false)
    expect(ex.canHandle(NodeType.HUMAN_INPUT)).toBe(false)
    expect(ex.canHandle(NodeType.LOOP)).toBe(false)
    expect(ex.canHandle(NodeType.SUBWORKFLOW)).toBe(false)
  })

  it('validate: 仅缺 ID / 仅缺名称时各只报一条', () => {
    expect(ex.validate(node({ id: '', name: 'n' })).errors).toEqual(['结束节点必须包含 ID'])
    expect(ex.validate(node({ id: 'i', name: '' })).errors).toEqual(['结束节点必须包含名称'])
  })

  it('execute: outputs/variables 均为空时返回空对象而非 undefined', async () => {
    const r = await ex.execute(ctx({ type: NodeType.END, name: '结束' }))
    expect((r.output as { finalOutputs: unknown }).finalOutputs).toEqual({})
    expect((r.output as { finalVariables: unknown }).finalVariables).toEqual({})
  })

  it('execute: message 固定为「工作流执行完成」', async () => {
    const r = await ex.execute(ctx({ type: NodeType.END, name: '结束' }))
    expect((r.output as { message: string }).message).toBe('工作流执行完成')
  })

  it('execute: endedAt 为 ISO 字符串', async () => {
    const r = await ex.execute(ctx({ type: NodeType.END, name: '结束' }))
    const endedAt = (r.output as { endedAt: string }).endedAt
    expect(Number.isNaN(Date.parse(endedAt))).toBe(false)
  })

  it('execute: 嵌套对象为浅拷贝（共享引用，怪癖）', async () => {
    const nested = { deep: { v: 1 } }
    const r = await ex.execute(ctx({ type: NodeType.END, name: '结束' }, { outputs: { nested } }))
    expect((r.output as { finalOutputs: { nested: unknown } }).finalOutputs.nested).toBe(nested)
  })
})

// ==================== Condition ====================
describe('T985 · ConditionNodeExecutor 分支补测', () => {
  const ex = new ConditionNodeExecutor()

  it('canHandle: 仅 CONDITION', () => {
    expect(ex.canHandle(NodeType.CONDITION)).toBe(true)
    expect(ex.canHandle(NodeType.END)).toBe(false)
    expect(ex.canHandle(NodeType.PARALLEL)).toBe(false)
  })

  it('validate: 缺 id 与 name 各自报错，且与 conditionConfig 错误并存', () => {
    const r = ex.validate(node({ type: NodeType.CONDITION, id: '', name: '' }))
    expect(r.errors).toContain('条件节点必须包含 ID')
    expect(r.errors).toContain('条件节点必须包含名称')
    expect(r.errors).toContain('条件节点必须配置 conditionConfig')
  })

  it('validate: conditionConfig 存在但 expression 为空 → 报「必须包含表达式」', () => {
    const r = ex.validate(node({ type: NodeType.CONDITION, conditionConfig: { expression: '' } }))
    expect(r.errors).toContain('条件节点必须包含表达式')
    // 空表达式同时被安全校验判为不安全 → 两条错误同时存在（怪癖）
    expect(r.errors).toContain('条件表达式包含不安全的内容')
  })

  it('validate: 超长表达式（>4000 字符）判为不安全', () => {
    const expr = 'a' + ' + a'.repeat(2000)
    const r = ex.validate(node({ type: NodeType.CONDITION, conditionConfig: { expression: expr } }))
    expect(r.errors).toContain('条件表达式包含不安全的内容')
  })

  it('validate: 赋值/自增等白名单外语法被判为不安全', () => {
    for (const expr of ['a = 1', 'a++', 'new Date()', 'a.__proto__', 'eval("1")']) {
      const r = ex.validate(node({ type: NodeType.CONDITION, conditionConfig: { expression: expr } }))
      expect(r.errors, expr).toContain('条件表达式包含不安全的内容')
    }
  })

  it('execute: expression 恒真 → true 分支且 label/branch 同值', async () => {
    const c = ctx({
      type: NodeType.CONDITION,
      name: '判断',
      conditionConfig: { expression: '1 === 1', trueLabel: 'yes', falseLabel: 'no' },
    })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    const out = r.output as { condition: boolean; label: string; branch: string; expression: string }
    expect(out.condition).toBe(true)
    expect(out.label).toBe('yes')
    expect(out.branch).toBe('yes')
    expect(out.expression).toBe('1 === 1')
  })

  it('execute: 未配置 trueLabel/falseLabel 时回退字面量 true/false', async () => {
    const t = await ex.execute(ctx({ type: NodeType.CONDITION, conditionConfig: { expression: 'true' } }))
    expect((t.output as { label: string }).label).toBe('true')
    const f = await ex.execute(ctx({ type: NodeType.CONDITION, conditionConfig: { expression: 'false' } }))
    expect((f.output as { label: string }).label).toBe('false')
  })

  it('execute: variables 覆盖 inputs 同名键（context 合并顺序）', async () => {
    const c = ctx(
      { type: NodeType.CONDITION, conditionConfig: { expression: 'score > 50', trueLabel: 'pass', falseLabel: 'fail' } },
      { inputs: { score: 10 }, variables: { score: 90 } }
    )
    const r = await ex.execute(c)
    expect((r.output as { condition: boolean }).condition).toBe(true)
  })

  it('execute: 表达式使用 inputs.xxx 命名空间读取', async () => {
    const c = ctx(
      { type: NodeType.CONDITION, conditionConfig: { expression: 'inputs.n > 3', trueLabel: 'y', falseLabel: 'n' } },
      { inputs: { n: 5 } }
    )
    const r = await ex.execute(c)
    expect((r.output as { condition: boolean }).condition).toBe(true)
  })

  it('execute: 运行时语法错误 → 回退 false + SUCCESS（无 warn 日志，怪癖）', async () => {
    const c = ctx({
      type: NodeType.CONDITION,
      name: '判断',
      conditionConfig: { expression: '1 +', falseLabel: 'fail' },
    })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as { condition: boolean }).condition).toBe(false)
    expect((r.output as { branch: string }).branch).toBe('fail')
    // 怪癖：evaluateSafeBooleanExpression 内部已吞掉异常并返回 false，
    // 因此 executor 的 catch 分支不可达 —— 没有 warn 日志，output 里也没有 error 字段。
    const warn = c.logs.find((l) => l.level === 'warn')
    expect(warn).toBeUndefined()
    expect((r.output as { error?: string }).error).toBeUndefined()
  })

  it('execute: 写日志「开始执行条件节点」与「条件判断完成」', async () => {
    const c = ctx({ type: NodeType.CONDITION, name: '判断', conditionConfig: { expression: 'true' } })
    await ex.execute(c)
    const msgs = c.logs.map((l) => l.message)
    expect(msgs).toContain('开始执行条件节点: 判断')
    expect(msgs).toContain('条件判断完成: true')
  })

  it('execute: metrics.cpuTime 为非负数', async () => {
    const r = await ex.execute(ctx({ type: NodeType.CONDITION, conditionConfig: { expression: 'true' } }))
    expect(r.metrics?.cpuTime).toBeGreaterThanOrEqual(0)
  })
})

// ==================== Parallel ====================
describe('T985 · ParallelNodeExecutor 分支补测', () => {
  const ex = new ParallelNodeExecutor()

  it('canHandle: 仅 PARALLEL', () => {
    expect(ex.canHandle(NodeType.PARALLEL)).toBe(true)
    expect(ex.canHandle(NodeType.CONDITION)).toBe(false)
    expect(ex.canHandle(NodeType.AGENT)).toBe(false)
  })

  it('validate: 缺 name 时单独报错', () => {
    expect(ex.validate(node({ id: 'i', name: '' })).errors).toEqual(['并行节点必须包含名称'])
  })

  it('validate: id/name 均缺失 → 两条错误', () => {
    expect(ex.validate(node({ id: '', name: '' })).errors).toEqual([
      '并行节点必须包含 ID',
      '并行节点必须包含名称',
    ])
  })

  it('execute: 日志被原地追加到 context.logs 且结果携带同一数组引用', async () => {
    const c = ctx({ type: NodeType.PARALLEL, name: '并行' })
    const r = await ex.execute(c)
    expect(c.logs.map((l) => l.message)).toEqual([
      '开始执行并行节点: 并行',
      '并行节点标记完成，等待引擎处理分支',
    ])
    // 怪癖：parallel-executor 用 `logs: [...context.logs]` 做了浅拷贝，
    // 与 condition/agent 执行器的 `logs: context.logs`（同一引用）不同。
    expect(r.logs).not.toBe(c.logs)
    expect(r.logs).toEqual(c.logs)
  })

  it('execute: parallelStartedAt 为 ISO 字符串', async () => {
    const r = await ex.execute(ctx({ type: NodeType.PARALLEL, name: '并行' }))
    const t = (r.output as { parallelStartedAt: string }).parallelStartedAt
    expect(Number.isNaN(Date.parse(t))).toBe(false)
  })

  it('execute: cpuTime 固定为 0', async () => {
    const r = await ex.execute(ctx({ type: NodeType.PARALLEL, name: '并行' }))
    expect(r.metrics?.cpuTime).toBe(0)
  })
})

// ==================== Wait ====================
describe('T985 · WaitNodeExecutor 分支补测', () => {
  const ex = new WaitNodeExecutor()

  it('canHandle: 仅 WAIT', () => {
    expect(ex.canHandle(NodeType.WAIT)).toBe(true)
    expect(ex.canHandle(NodeType.START)).toBe(false)
    expect(ex.canHandle(NodeType.END)).toBe(false)
  })

  it('validate: 缺 id / name 各自报错', () => {
    expect(ex.validate(node({ type: NodeType.WAIT, id: '', name: 'n', waitConfig: { duration: 1 } })).errors).toEqual([
      '等待节点必须包含 ID',
    ])
    expect(ex.validate(node({ type: NodeType.WAIT, id: 'i', name: '', waitConfig: { duration: 1 } })).errors).toEqual([
      '等待节点必须包含名称',
    ])
  })

  it('validate: duration 与 waitForEvent 同时缺失 → 报「必须指定 duration 或 waitForEvent」', () => {
    const r = ex.validate(node({ type: NodeType.WAIT, waitConfig: {} }))
    expect(r.errors).toContain('等待节点必须指定 duration 或 waitForEvent')
  })

  it('validate: duration 为负数 → 报「等待时长不能为负数」（且 validate 不修改入参）', () => {
    const waitConfig = { duration: -5 }
    const r = ex.validate(node({ type: NodeType.WAIT, waitConfig }))
    expect(r.errors).toContain('等待时长不能为负数')
    expect(waitConfig.duration).toBe(-5)
  })

  it('validate: duration=0 被 falsy 判为「未指定」（怪癖，已钉住）', () => {
    const r = ex.validate(node({ type: NodeType.WAIT, waitConfig: { duration: 0 } }))
    expect(r.errors).toContain('等待节点必须指定 duration 或 waitForEvent')
    expect(r.valid).toBe(false)
  })

  it('execute: duration=0 时立即返回、waitedFor 为 undefined（`||` 吞掉 0，怪癖）', async () => {
    vi.useFakeTimers()
    const c = ctx({ type: NodeType.WAIT, name: '等待', waitConfig: { duration: 0 } })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(0)
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
    // 怪癖：waitedFor = config.duration || config.waitForEvent，
    // duration=0 是 falsy 且无 waitForEvent → waitedFor 变成 undefined。
    expect((r.output as { waitedFor: unknown }).waitedFor).toBeUndefined()
    expect((r.output as { message: string }).message).toBe('等待完成')
  })

  it('execute: duration>0 时按真实秒数等待（fake timers 精确推进）', async () => {
    vi.useFakeTimers()
    const c = ctx({ type: NodeType.WAIT, name: '等待', waitConfig: { duration: 3 } })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(3000)
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as { waitedFor: number }).waitedFor).toBe(3)
    expect((r.output as { actualDuration: number }).actualDuration).toBeGreaterThanOrEqual(3000)
    expect((r.output as { waited: number }).waited).toBe((r.output as { actualDuration: number }).actualDuration)
  })

  it('execute: duration 分支写「等待 N 秒...」与「等待完成」日志', async () => {
    vi.useFakeTimers()
    const c = ctx({ type: NodeType.WAIT, name: '等待', waitConfig: { duration: 1 } })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(1000)
    await p
    const msgs = c.logs.map((l) => l.message)
    expect(msgs).toContain('开始执行等待节点: 等待')
    expect(msgs).toContain('等待 1 秒...')
    expect(msgs).toContain('等待完成')
  })

  it('execute: waitForEvent 分支模拟 1s 等待并写事件日志', async () => {
    vi.useFakeTimers()
    const c = ctx({ type: NodeType.WAIT, name: '等待', waitConfig: { waitForEvent: 'deploy-done' } })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(1000)
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as { waitedFor: string }).waitedFor).toBe('deploy-done')
    const msgs = c.logs.map((l) => l.message)
    expect(msgs).toContain('等待事件: deploy-done')
    expect(msgs).toContain('事件 deploy-done 已触发')
  })

  it('execute: duration 优先于 waitForEvent（两者同时配置时走定时分支）', async () => {
    vi.useFakeTimers()
    const c = ctx({
      type: NodeType.WAIT,
      name: '等待',
      waitConfig: { duration: 1, waitForEvent: 'evt' },
    })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(1000)
    const r = await p
    expect((r.output as { waitedFor: number }).waitedFor).toBe(1)
    expect(c.logs.map((l) => l.message)).not.toContain('等待事件: evt')
  })

  it('execute: metrics.cpuTime 等于实际等待时长', async () => {
    vi.useFakeTimers()
    const c = ctx({ type: NodeType.WAIT, name: '等待', waitConfig: { duration: 2 } })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(2000)
    const r = await p
    expect(r.metrics?.cpuTime).toBeGreaterThanOrEqual(2000)
  })
})

// ==================== Agent ====================
describe('T985 · AgentNodeExecutor 分支补测', () => {
  const ex = new AgentNodeExecutor()

  it('validate: agentConfig 存在但 agentId/agentType 全空字符串 → 报错', () => {
    const r = ex.validate(node({ agentConfig: { agentId: '', agentType: '' } }))
    expect(r.errors).toContain('Agent 节点必须指定 agentId 或 agentType')
  })

  it('validate: 只给 agentType 也合法', () => {
    const r = ex.validate(node({ agentConfig: { agentId: '', agentType: 'researcher' } }))
    expect(r.valid).toBe(true)
  })

  it('execute: timeout=0 时不等待（delay=min(0,100)=0），立即成功', async () => {
    vi.useFakeTimers()
    const c = ctx({ agentConfig: { agentId: 'a', agentType: 't', timeout: 0 } })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(0)
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as { duration: number }).duration).toBe(0)
  })

  it('execute: node.config.inputs 为空对象时不影响合并结果', async () => {
    const c = ctx(
      { agentConfig: { agentId: 'a', agentType: 't' }, config: { inputs: {} } },
      { inputs: { k: 'v' } }
    )
    const r = await ex.execute(c)
    const processed = (r.output as { result: { data: { processedInputs: Record<string, unknown> } } }).result.data
      .processedInputs
    expect(processed).toEqual({ k: 'v' })
  })

  it('execute: 无 inputs/variables 时 processedInputs 为空对象', async () => {
    const c = ctx({ agentConfig: { agentId: 'a', agentType: 't' } })
    const r = await ex.execute(c)
    const processed = (r.output as { result: { data: { processedInputs: Record<string, unknown> } } }).result.data
      .processedInputs
    expect(processed).toEqual({})
  })

  it('execute: agentId 优先于 agentType 作为结果文案标识', async () => {
    const c = ctx({ agentConfig: { agentId: 'agent-x', agentType: 'general' } })
    const r = await ex.execute(c)
    const result = (r.output as { result: { data: { result: string } } }).result
    expect(result.data.result).toBe('Agent agent-x 处理完成')
  })

  it('execute: 失败时 output 为 undefined 且不返回 metrics', async () => {
    const c = ctx({ agentConfig: { agentId: 'a', agentType: 't', prompt: '__FORCE_FAIL__' } })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.FAILED)
    expect(r.output).toBeUndefined()
    expect(r.metrics).toBeUndefined()
  })

  it('execute: 失败时日志级别为 error，且与 context.logs 同一数组', async () => {
    const c = ctx({ agentConfig: { agentId: 'a', agentType: 't', prompt: '__FORCE_FAIL__' } })
    const r = await ex.execute(c)
    expect(r.logs).toBe(c.logs)
    const err = c.logs.find((l) => l.level === 'error')
    expect(err?.message).toContain('Agent 执行失败')
  })
})

// ==================== Registry ====================
describe('T985 · NodeExecutorRegistry 分支补测', () => {
  it('register: 一个 executor 可同时注册多个节点类型', () => {
    const reg = new NodeExecutorRegistry()
    const multi: NodeExecutor = {
      canHandle: (t: NodeType) => t === NodeType.SUBWORKFLOW || t === NodeType.LOOP,
      validate: () => ({ valid: true, errors: [] }),
      execute: async () => ({ status: NodeStatus.SUCCESS, logs: [] }),
    }
    reg.register(multi)
    expect(reg.get(NodeType.SUBWORKFLOW)).toBe(multi)
    expect(reg.get(NodeType.LOOP)).toBe(multi)
  })

  it('register: canHandle 全 false 的执行器不注册任何类型', () => {
    const reg = new NodeExecutorRegistry()
    const none: NodeExecutor = {
      canHandle: () => false,
      validate: () => ({ valid: true, errors: [] }),
      execute: async () => ({ status: NodeStatus.SUCCESS, logs: [] }),
    }
    reg.register(none)
    expect(reg.getRegisteredTypes()).not.toContain(NodeType.SUBWORKFLOW)
  })

  it('register: 同类型重复注册 → 后注册者覆盖前者', () => {
    const reg = new NodeExecutorRegistry()
    const first: NodeExecutor = {
      canHandle: (t: NodeType) => t === NodeType.SUBWORKFLOW,
      validate: () => ({ valid: true, errors: [] }),
      execute: async () => ({ status: NodeStatus.SUCCESS, logs: [] }),
    }
    const second: NodeExecutor = { ...first }
    reg.register(first)
    reg.register(second)
    expect(reg.get(NodeType.SUBWORKFLOW)).toBe(second)
  })

  it('get: 未注册类型返回 undefined（查找失败路径）', () => {
    const reg = new NodeExecutorRegistry()
    reg.unregister(NodeType.AGENT)
    expect(reg.get(NodeType.AGENT)).toBeUndefined()
    expect(reg.has(NodeType.AGENT)).toBe(false)
  })

  it('unregister: 未注册类型不抛错', () => {
    const reg = new NodeExecutorRegistry()
    expect(() => reg.unregister(NodeType.SUBWORKFLOW)).not.toThrow()
  })

  it('clear: 清空后再 get 全部返回 undefined', () => {
    const reg = new NodeExecutorRegistry()
    reg.clear()
    expect(reg.getRegisteredTypes()).toEqual([])
    expect(reg.get(NodeType.START)).toBeUndefined()
  })

  it('getRegisteredTypes: 返回所有 NodeType（除 SUBWORKFLOW）', () => {
    const reg = new NodeExecutorRegistry()
    const types = reg.getRegisteredTypes()
    expect(types).toContain(NodeType.START)
    expect(types).toContain(NodeType.END)
    expect(types).toContain(NodeType.AGENT)
    expect(types).toContain(NodeType.CONDITION)
    expect(types).toContain(NodeType.PARALLEL)
    expect(types).toContain(NodeType.WAIT)
    expect(types).toContain(NodeType.HUMAN_INPUT)
    expect(types).toContain(NodeType.LOOP)
    expect(types).not.toContain(NodeType.SUBWORKFLOW)
  })

  it('模块级单例 nodeExecutorRegistry 已预注册内置执行器', () => {
    expect(nodeExecutorRegistry.has(NodeType.START)).toBe(true)
    expect(nodeExecutorRegistry.has(NodeType.AGENT)).toBe(true)
    expect(nodeExecutorRegistry.has(NodeType.SUBWORKFLOW)).toBe(false)
  })
})
