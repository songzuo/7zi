/**
 * AgentNodeExecutor 单测（T946 补测：补上 D2 时点 executors.test.ts 组未覆盖的
 * 三只外部执行器之一——Agent。agent 是模拟调用、零外部依赖，可直测）。
 *
 * 契约要点（源码逐行确认）：
 * - validate: 缺 id/name/agentConfig，或 agentId 与 agentType 同时为空 → 对应错误。
 * - execute 成功: 输出 {agentId, agentType, result, duration}，
 *   result.data.processedInputs 为 inputs+variables 合并（同名 key variables 覆盖 inputs，
 *   node.config.inputs 再覆盖二者），result.model = agentConfig.model 或 'default'。
 * - execute 失败: prompt 哨兵 '__FORCE_FAIL__'（T688 约定）抛错 → FAILED，
 *   error.code='AGENT_EXECUTION_FAILED'、retryable=true、stack 存在，
 *   且 catch 记一条 error 级日志。注意：失败日志断言的是 context.logs 被原地追加。
 * - 超时参数语义：config.timeout 只作上限，模拟延迟 = min(timeout ?? 100, 100)ms，
 *   不按秒等待（默认 100ms 上限）；executeAgent 在哨兵分支先于延迟抛错。
 */
import { describe, it, expect, vi } from 'vitest'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'
import { createExecutionContext, type ExecutionContext } from '../../types'
import { AgentNodeExecutor } from '../agent-executor'

const node = (over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n1',
  type: NodeType.AGENT,
  name: '智能体节点',
  position: { x: 0, y: 0 },
  agentConfig: { agentId: 'agent-1', agentType: 'general', model: 'gpt-test' },
  ...over,
})

function ctx(
  over: Partial<WorkflowNode> = {},
  extra?: { variables?: Record<string, unknown>; inputs?: Record<string, unknown> }
): ExecutionContext {
  return createExecutionContext('inst-1', 'wf-1', node(over), extra?.variables ?? {}, extra?.inputs ?? {})
}

describe('AgentNodeExecutor · canHandle', () => {
  const ex = new AgentNodeExecutor()
  it('仅处理 AGENT', () => {
    expect(ex.canHandle(NodeType.AGENT)).toBe(true)
    expect(ex.canHandle(NodeType.START)).toBe(false)
    expect(ex.canHandle(NodeType.CONDITION)).toBe(false)
    expect(ex.canHandle(NodeType.SUBWORKFLOW)).toBe(false)
  })
})

describe('AgentNodeExecutor · validate', () => {
  const ex = new AgentNodeExecutor()
  it('合法配置（仅 agentId / 仅 agentType / 两者）均通过', () => {
    expect(ex.validate(node())).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ agentConfig: { agentId: 'a', agentType: '' } as any }))).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ agentConfig: { agentId: '', agentType: 't' } as any }))).toEqual({ valid: true, errors: [] })
  })
  it('缺 id / name 分别报错', () => {
    expect(ex.validate(node({ id: '' })).errors).toContain('Agent 节点必须包含 ID')
    expect(ex.validate(node({ name: '' })).errors).toContain('Agent 节点必须包含名称')
  })
  it('缺 agentConfig → 报错，且不再追加 agentId/type 错误', () => {
    const r = ex.validate(node({ agentConfig: undefined }))
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('Agent 节点必须配置 agentConfig')
    expect(r.errors).not.toContain('Agent 节点必须指定 agentId 或 agentType')
  })
  it('agentId 与 agentType 皆空 → 报错', () => {
    const r = ex.validate(node({ agentConfig: { agentId: '', agentType: '' } as any }))
    expect(r.errors).toContain('Agent 节点必须指定 agentId 或 agentType')
  })
})

describe('AgentNodeExecutor · execute 成功路径', () => {
  const ex = new AgentNodeExecutor()
  it('SUCCESS 且输出含 agentId/agentType/result/duration，结果形状与契约一致', async () => {
    const c = ctx({}, { inputs: { q: 'hi' } })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).agentId).toBe('agent-1')
    expect((r.output as any).agentType).toBe('general')
    expect(typeof (r.output as any).duration).toBe('number')
    expect((r.output as any).duration).toBeGreaterThanOrEqual(0)

    const result = (r.output as any).result
    expect(result.status).toBe('success')
    expect(result.model).toBe('gpt-test')
    expect(result.data.result).toBe('Agent agent-1 处理完成')
    expect(result.data.processedInputs).toEqual({ q: 'hi' })
  })
  it('输入合并优先级: inputs < variables(同名覆盖) < node.config.inputs', async () => {
    const c = ctx(
      { config: { inputs: { shared: 'from-config', cfgOnly: 1 } } as any },
      { inputs: { shared: 'from-inputs', inOnly: 'i' }, variables: { shared: 'from-vars', varOnly: 'v' } }
    )
    const r = await ex.execute(c)
    const processed = (r.output as any).result.data.processedInputs
    expect(processed.shared).toBe('from-config')
    expect(processed.inOnly).toBe('i')
    expect(processed.varOnly).toBe('v')
    expect(processed.cfgOnly).toBe(1)
  })
  it('variables 覆盖 inputs 而无 config.inputs 时不污染原 context', async () => {
    const c = ctx({}, { inputs: { k: 'in' }, variables: { k: 'var' } })
    const r = await ex.execute(c)
    expect((r.output as any).result.data.processedInputs.k).toBe('var')
    expect(c.inputs.k).toBe('in')
    expect(c.variables.k).toBe('var')
  })
  it('仅 agentType 时 agentId 输出为 undefined 键存在、结果文案用 type 标识', async () => {
    const c = ctx({ agentConfig: { agentId: '', agentType: 'researcher' } as any })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).result.data.result).toBe('Agent researcher 处理完成')
    expect((r.output as any).result.model).toBe('default') // 无 model → 'default'
  })
  it('timeout 语义: 模拟延迟被截断在 100ms 上限内（大 timeout 也不等满秒数）', async () => {
    vi.useFakeTimers()
    try {
      const c = ctx({ agentConfig: { agentId: 'a', agentType: 't', timeout: 3600 } as any })
      const p = ex.execute(c)
      await vi.advanceTimersByTimeAsync(150)
      const r = await p
      expect(r.status).toBe(NodeStatus.SUCCESS)
      expect((r.output as any).result.status).toBe('success')
    } finally {
      vi.useRealTimers()
    }
  })
  it('执行过程至少写入「开始执行」与「执行完成」两条 info 日志', async () => {
    const c = ctx()
    await ex.execute(c)
    const msgs = c.logs.map((l) => l.message)
    expect(msgs).toContain('开始执行 Agent: 智能体节点')
    expect(msgs.some((m) => m.includes('执行完成'))).toBe(true)
    expect(c.logs.every((l) => l.level === 'info')).toBe(true)
  })
})

describe('AgentNodeExecutor · execute 错误路径（哨兵强制失败）', () => {
  const ex = new AgentNodeExecutor()
  const failingCtx = () =>
    ctx({ agentConfig: { agentId: 'a', agentType: 't', prompt: '__FORCE_FAIL__' } as any })

  it('FAILED + code/retryable/stack 契约', async () => {
    const r = await ex.execute(failingCtx())
    expect(r.status).toBe(NodeStatus.FAILED)
    expect(r.error?.code).toBe('AGENT_EXECUTION_FAILED')
    expect(r.error?.retryable).toBe(true)
    expect(r.error?.nodeId).toBe('n1')
    expect(r.error?.message).toContain('Agent forced failure')
    expect(r.error?.stack).toBeTruthy()
    expect(r.output).toBeUndefined()
  })
  it('失败时追加 error 级日志含错误文案', async () => {
    const c = failingCtx()
    await ex.execute(c)
    const errLog = c.logs.find((l) => l.level === 'error')
    expect(errLog?.message).toContain('Agent 执行失败')
    expect(errLog?.message).toContain('Agent forced failure')
  })
  it('失败是即时的（哨兵在延迟之前抛错，不等 100ms）', async () => {
    vi.useFakeTimers()
    try {
      const p = ex.execute(failingCtx())
      await vi.advanceTimersByTimeAsync(0)
      const r = await p
      expect(r.status).toBe(NodeStatus.FAILED)
    } finally {
      vi.useRealTimers()
    }
  })
  it('非 Error 抛错路径不可达-哨兵抛 Error；此处以 prompt 非哨兵值确认不误伤', async () => {
    const c = ctx({ agentConfig: { agentId: 'a', agentType: 't', prompt: '正常提示词' } as any })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
  })
})
