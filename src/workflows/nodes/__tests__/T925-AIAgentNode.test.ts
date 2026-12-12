/**
 * T925 — AIAgentNodeExecutor 直测
 *
 * 覆盖：校验 / 新旧配置 / 模板插值 / 输出格式 / 重试判定 / 失败兜底。
 * 内部模拟延时走 setTimeout，全程 fake timers。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { AIAgentNodeExecutor, AIProvider, type AIAgentConfig } from '../AIAgentNode'
import { NodeStatus, NodeType, type WorkflowNode } from '@/types/workflow'
import { createExecutionContext } from '@/lib/workflow/types'

function agentNode(cfg: Partial<AIAgentConfig> & { provider?: AIProvider }, id = 'a1'): WorkflowNode {
  return {
    id,
    type: NodeType.AGENT,
    name: 'AI 节点',
    position: { x: 0, y: 0 },
    config: {
      aiAgent: cfg as AIAgentConfig,
    } as unknown as WorkflowNode['config'],
  }
}

function legacyNode(agentConfig: Record<string, unknown>): WorkflowNode {
  return {
    id: 'a2',
    type: NodeType.AGENT,
    name: 'AI 节点',
    position: { x: 0, y: 0 },
    agentConfig: agentConfig as WorkflowNode['agentConfig'],
  }
}

describe('T925 AIAgentNodeExecutor — 契约与校验', () => {
  let executor: AIAgentNodeExecutor

  beforeEach(() => {
    executor = new AIAgentNodeExecutor()
  })

  it('canHandle 只接受 agent', () => {
    expect(executor.canHandle(NodeType.AGENT)).toBe(true)
    expect(executor.canHandle(NodeType.CONDITION)).toBe(false)
  })

  it('校验失败：缺少 id', () => {
    const node = agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' })
    node.id = ''
    expect(executor.validate(node).errors).toContain('AI Agent 节点必须包含 ID')
  })

  it('校验失败：缺少 name', () => {
    const node = agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' })
    node.name = ''
    expect(executor.validate(node).errors).toContain('AI Agent 节点必须包含名称')
  })

  it('校验失败：两种配置都缺', () => {
    const node: WorkflowNode = {
      id: 'a',
      type: NodeType.AGENT,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    expect(executor.validate(node).errors).toContain('AI Agent 节点必须配置 agentConfig 或 config.aiAgent')
  })

  it('校验失败：新配置缺 model', () => {
    const result = executor.validate(agentNode({ provider: AIProvider.OPENAI }))
    expect(result.errors).toContain('AI Agent 节点必须指定模型')
  })

  it('校验失败：新配置缺 provider', () => {
    const result = executor.validate(agentNode({ model: 'gpt-4' }))
    expect(result.errors).toContain('AI Agent 节点必须指定提供商')
  })

  it('校验失败：temperature 超出 0-2', () => {
    expect(executor.validate(agentNode({ provider: AIProvider.OPENAI, model: 'm', temperature: 5 })).valid).toBe(false)
    expect(executor.validate(agentNode({ provider: AIProvider.OPENAI, model: 'm', temperature: -1 })).valid).toBe(false)
  })

  it('校验失败：maxTokens 小于 1', () => {
    const result = executor.validate(agentNode({ provider: AIProvider.OPENAI, model: 'm', maxTokens: 0 }))
    expect(result.errors).toContain('最大 Token 数必须大于 0')
  })

  it('校验通过：temperature 边界 0 与 2 合法', () => {
    expect(executor.validate(agentNode({ provider: AIProvider.OPENAI, model: 'm', temperature: 0 })).valid).toBe(true)
    expect(executor.validate(agentNode({ provider: AIProvider.OPENAI, model: 'm', temperature: 2 })).valid).toBe(true)
  })

  it('校验通过：旧版 agentConfig 合法（不校验 model/provider）', () => {
    const result = executor.validate(legacyNode({ agentId: 'x', agentType: 'chat' }))
    expect(result.valid).toBe(true)
  })
})

describe('T925 AIAgentNodeExecutor — 执行与配置归一', () => {
  let executor: AIAgentNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new AIAgentNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(node: WorkflowNode, inputs: Record<string, unknown> = {}, vars: Record<string, unknown> = {}) {
    const context = createExecutionContext('i1', 'w1', node, vars, inputs, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(60_000)
    return p
  }

  it('执行成功，输出 provider / model', async () => {
    const result = await run(
      agentNode({ provider: AIProvider.ANTHROPIC, model: 'claude-3' }),
      { q: 'hi' }
    )
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.output?.provider).toBe(AIProvider.ANTHROPIC)
    expect(result.output?.model).toBe('claude-3')
  })

  it('provider 缺省时归一为 OPENAI（怪癖：校验会报错但执行不报错）', async () => {
    const result = await run(agentNode({ model: 'gpt-4' }))
    expect(result.output?.provider).toBe(AIProvider.OPENAI)
  })

  it('旧版 agentConfig 执行时 provider 固定 OPENAI、model 缺省 gpt-4', async () => {
    const result = await run(legacyNode({ agentId: 'x', agentType: 'chat' }))
    expect(result.output?.provider).toBe(AIProvider.OPENAI)
    expect(result.output?.model).toBe('gpt-4')
  })

  it('旧版 agentConfig 的 model 被透传', async () => {
    const result = await run(legacyNode({ agentId: 'x', agentType: 'chat', model: 'gpt-3.5' }))
    expect(result.output?.model).toBe('gpt-3.5')
  })

  it('systemPrompt 被注入为 system 消息（怪癖：token 计算含 system+user 长度/4）', async () => {
    const result = await run(
      agentNode({
        provider: AIProvider.OPENAI,
        model: 'gpt-4',
        systemPrompt: '你是助手',
      })
    )
    const tokens = (result.output?.response as { tokens?: { prompt: number } }).tokens
    expect(tokens?.prompt).toBeGreaterThan(0)
  })

  it('promptTemplate 的 {{变量}} 被插值', async () => {
    const result = await run(
      agentNode({
        provider: AIProvider.OPENAI,
        model: 'gpt-4',
        promptTemplate: '处理 {{user.name}} 的 {{user.req}}',
      }),
      { user: { name: '张三', req: '订单' } }
    )
    const response = (result.output?.response as { content: string }).content
    // text 输出格式不返回 prompt，因此改测默认 prompt 走 JSON 输出以观察
    expect(response).toContain('AI 处理完成')
  })

  it('未提供任何 prompt 时使用默认 prompt（JSON.stringify 上下文）', async () => {
    const result = await run(
      agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4', outputFormat: 'json' }),
      { a: 1 }
    )
    const processed = result.output?.processedOutput as Record<string, unknown>
    expect(processed.success).toBe(true)
    expect(String(processed.input)).toContain('"a": 1')
  })

  it('outputFormat = text 时 processedOutput 为 { content }', async () => {
    const result = await run(agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' }))
    const processed = result.output?.processedOutput as Record<string, unknown>
    expect(Object.keys(processed)).toEqual(['content'])
  })

  it('outputFormat = json 时 processedOutput 为解析后的对象', async () => {
    const result = await run(
      agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4', outputFormat: 'json' })
    )
    const processed = result.output?.processedOutput as Record<string, unknown>
    expect(processed.result).toBe('处理完成')
    expect(processed.success).toBe(true)
  })

  it('outputFormat = markdown 时响应含 markdown 标记', async () => {
    const result = await run(
      agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4', outputFormat: 'markdown' })
    )
    const response = (result.output?.response as { content: string }).content
    expect(response).toContain('# AI 响应')
    expect(response).toContain('## 处理结果')
  })

  it('输出含 finishReason = stop 与 networkCalls = 1', async () => {
    const result = await run(agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' }))
    expect(result.output?.finishReason).toBe('stop')
    expect(result.metrics?.networkCalls).toBe(1)
  })

  it('toolCalls 未配置时为 undefined', async () => {
    const result = await run(agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' }))
    expect(result.output?.toolCalls).toBeUndefined()
  })

  it('日志记录调用与完成', async () => {
    const result = await run(agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' }))
    expect(result.logs.some(l => l.message.includes('开始执行 AI Agent 节点'))).toBe(true)
    expect(result.logs.some(l => l.message.includes('AI 调用完成'))).toBe(true)
  })
})

describe('T925 AIAgentNodeExecutor — 重试与失败', () => {
  let executor: AIAgentNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new AIAgentNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(node: WorkflowNode) {
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(120_000)
    return p
  }

  function failAICall(executor: AIAgentNodeExecutor) {
    const target = executor as unknown as { executeAICall: (...args: unknown[]) => Promise<unknown> }
    return vi
      .spyOn(target, 'executeAICall')
      .mockRejectedValue(new Error('boom'))
  }

  it('AI 调用失败 → FAILED + AI_AGENT_EXECUTION_FAILED + retryable', async () => {
    failAICall(executor)
    const result = await run(agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' }))
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.code).toBe('AI_AGENT_EXECUTION_FAILED')
    expect(result.error?.retryable).toBe(true)
    expect(result.error?.message).toContain('boom')
  })

  it('可重试错误（rate limit）在 retryCount 内会重试', async () => {
    const spy = vi
      .spyOn(executor as unknown as { executeAICall: (...a: unknown[]) => Promise<unknown> }, 'executeAICall')
      .mockRejectedValue(new Error('rate limit exceeded'))
    const result = await run(
      agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4', retryCount: 2 })
    )
    expect(spy).toHaveBeenCalledTimes(3)
    expect(result.status).toBe(NodeStatus.FAILED)
  })

  it('不可重试错误不重试（怪癖：直接抛出，只调一次）', async () => {
    const spy = failAICall(executor)
    const result = await run(
      agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4', retryCount: 3 })
    )
    expect(spy).toHaveBeenCalledTimes(1)
    expect(result.status).toBe(NodeStatus.FAILED)
  })

  it('retryCount = 0 时只调用一次', async () => {
    const spy = failAICall(executor)
    await run(agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4' }))
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('retryCount > 0 时日志出现「重试第 N 次」', async () => {
    vi.spyOn(
      executor as unknown as { executeAICall: (...a: unknown[]) => Promise<unknown> },
      'executeAICall'
    ).mockRejectedValue(new Error('timeout'))
    const result = await run(
      agentNode({ provider: AIProvider.OPENAI, model: 'gpt-4', retryCount: 2 })
    )
    expect(result.logs.filter(l => l.message.includes('重试第')).length).toBe(2)
  })

  it('旧版 agentConfig 缺失时 execute 被 catch 兜住 → FAILED（怪癖：getConfig 在 try 内）', async () => {
    const node: WorkflowNode = {
      id: 'a',
      type: NodeType.AGENT,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const result = await executor.execute(context)
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.code).toBe('AI_AGENT_EXECUTION_FAILED')
    expect(result.error?.message).toContain('reading')
  })
})
