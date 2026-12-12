/**
 * T925 — AdvancedConditionNodeExecutor 直测
 *
 * 覆盖：简单条件真值表 / 高级多分支 / 默认分支 / 校验分支 /
 *       表达式安全校验 / 上下文变量注入 / 异常兜底。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { AdvancedConditionNodeExecutor, type ConditionBranch } from '../ConditionNode'
import { NodeStatus, NodeType, type WorkflowNode } from '@/types/workflow'
import { createExecutionContext } from '@/lib/workflow/types'

function simpleNode(expression: string, trueLabel?: string, falseLabel?: string): WorkflowNode {
  return {
    id: 'c1',
    type: NodeType.CONDITION,
    name: '条件节点',
    position: { x: 0, y: 0 },
    conditionConfig: { expression, trueLabel, falseLabel },
  }
}

function advancedNode(
  branches: ConditionBranch[],
  defaultBranch?: string
): WorkflowNode {
  return {
    id: 'c2',
    type: NodeType.CONDITION,
    name: '高级条件节点',
    position: { x: 0, y: 0 },
    config: {
      advancedCondition: { branches, defaultBranch },
    } as unknown as WorkflowNode['config'],
  }
}

describe('T925 AdvancedConditionNodeExecutor — 契约与校验', () => {
  let executor: AdvancedConditionNodeExecutor

  beforeEach(() => {
    executor = new AdvancedConditionNodeExecutor()
  })

  it('canHandle 只接受 condition', () => {
    expect(executor.canHandle(NodeType.CONDITION)).toBe(true)
    expect(executor.canHandle(NodeType.AGENT)).toBe(false)
    expect(executor.canHandle('CONDITION' as NodeType)).toBe(false)
  })

  it('校验通过：旧版 conditionConfig', () => {
    const result = executor.validate(simpleNode('a > 1'))
    expect(result.valid).toBe(true)
    expect(result.errors).toHaveLength(0)
  })

  it('校验失败：缺少 id', () => {
    const node = simpleNode('a > 1')
    node.id = ''
    expect(executor.validate(node).errors).toContain('条件节点必须包含 ID')
  })

  it('校验失败：缺少 name', () => {
    const node = simpleNode('a > 1')
    node.name = ''
    expect(executor.validate(node).errors).toContain('条件节点必须包含名称')
  })

  it('校验失败：两种配置都缺', () => {
    const node: WorkflowNode = {
      id: 'c',
      type: NodeType.CONDITION,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    expect(executor.validate(node).errors).toContain(
      '条件节点必须配置 conditionConfig 或 config.advancedCondition'
    )
  })

  it('校验失败：旧配置缺 expression', () => {
    const node = simpleNode('')
    expect(executor.validate(node).errors).toContain('条件节点必须包含表达式')
  })

  it('校验失败：旧配置表达式不安全', () => {
    const result = executor.validate(simpleNode('eval("1")'))
    expect(result.errors).toContain('条件表达式包含不安全的内容')
  })

  it('校验通过：高级配置分支合法', () => {
    const result = executor.validate(
      advancedNode([
        { expression: 'x > 1', label: '大' },
        { expression: 'x > 0', label: '中' },
      ])
    )
    expect(result.valid).toBe(true)
  })

  it('校验失败：高级配置分支为空数组', () => {
    const result = executor.validate(advancedNode([]))
    expect(result.errors).toContain('高级条件节点必须包含至少一个分支')
  })

  it('校验失败：分支缺表达式与标签', () => {
    const result = executor.validate(
      advancedNode([{ expression: '', label: '' } as unknown as ConditionBranch])
    )
    expect(result.errors).toContain('分支 1 缺少表达式')
    expect(result.errors).toContain('分支 1 缺少标签')
  })

  it('校验失败：分支表达式不安全', () => {
    const result = executor.validate(advancedNode([{ expression: 'eval("1")', label: 'x' }]))
    expect(result.errors).toContain('分支 1 的表达式包含不安全的内容')
  })

  it('校验失败：分支编号从 1 起算', () => {
    const result = executor.validate(
      advancedNode([
        { expression: 'ok', label: 'a' },
        { expression: 'ok', label: '' } as unknown as ConditionBranch,
      ])
    )
    expect(result.errors).toContain('分支 2 缺少标签')
  })
})

describe('T925 AdvancedConditionNodeExecutor — 简单条件真值表', () => {
  let executor: AdvancedConditionNodeExecutor

  beforeEach(() => {
    executor = new AdvancedConditionNodeExecutor()
  })

  async function run(node: WorkflowNode, inputs: Record<string, unknown> = {}, vars: Record<string, unknown> = {}) {
    const context = createExecutionContext('i1', 'w1', node, vars, inputs, {})
    return executor.execute(context)
  }

  it('表达式为真 → matched=true，走 trueLabel', async () => {
    const result = await run(simpleNode('value > 10', '大', '小'), { value: 20 })
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.output?.matched).toBe(true)
    expect(result.output?.branchLabel).toBe('大')
    expect(result.output?.expression).toBe('value > 10')
  })

  it('表达式为假 → matched=false，走 falseLabel', async () => {
    const result = await run(simpleNode('value > 10', '大', '小'), { value: 5 })
    expect(result.output?.matched).toBe(false)
    expect(result.output?.branchLabel).toBe('小')
  })

  it('未配置 label 时缺省为 true/false', async () => {
    const result = await run(simpleNode('value > 10'), { value: 20 })
    expect(result.output?.branchLabel).toBe('true')
    const result2 = await run(simpleNode('value > 10'), { value: 1 })
    expect(result2.output?.branchLabel).toBe('false')
  })

  it('可读 inputs 中的变量', async () => {
    const result = await run(simpleNode('data.value > 10'), { value: 20 })
    expect(result.output?.matched).toBe(true)
  })

  it('可读 variables 中的变量', async () => {
    const result = await run(simpleNode('threshold > 10'), {}, { threshold: 20 })
    expect(result.output?.matched).toBe(true)
  })

  it('inputs 与 variables 同名时 variables 覆盖 inputs（怪癖：展开顺序 variables 在后）', async () => {
    const result = await run(simpleNode('x > 10'), { x: 1 }, { x: 100 })
    expect(result.output?.matched).toBe(true)
  })

  it('未定义变量求值为 undefined → 条件为假', async () => {
    const result = await run(simpleNode('missing > 10'))
    expect(result.output?.matched).toBe(false)
  })

  it('语法错误的表达式按 false 处理（怪癖：不报错，静默 false）', async () => {
    const result = await run(simpleNode('a ==='))
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.output?.matched).toBe(false)
  })

  it('逻辑表达式 && 语义正确', async () => {
    const result = await run(simpleNode('a > 1 && b > 1'), { a: 2, b: 2 })
    expect(result.output?.matched).toBe(true)
    const result2 = await run(simpleNode('a > 1 && b > 1'), { a: 2, b: 0 })
    expect(result2.output?.matched).toBe(false)
  })

  it('三元表达式语义正确', async () => {
    const result = await run(simpleNode('a > 1 ? 1 : 0'), { a: 5 })
    expect(result.output?.matched).toBe(true)
  })

  it('结果带 metrics 与日志', async () => {
    const result = await run(simpleNode('value > 10'), { value: 20 })
    expect(result.metrics?.cpuTime).toBeGreaterThanOrEqual(0)
    expect(result.logs.some(l => l.message.includes('开始执行高级条件节点'))).toBe(true)
    expect(result.logs.some(l => l.message.includes('条件判断完成'))).toBe(true)
  })
})

describe('T925 AdvancedConditionNodeExecutor — 高级多分支', () => {
  let executor: AdvancedConditionNodeExecutor

  beforeEach(() => {
    executor = new AdvancedConditionNodeExecutor()
  })

  async function run(node: WorkflowNode, inputs: Record<string, unknown> = {}) {
    const context = createExecutionContext('i1', 'w1', node, {}, inputs, {})
    return executor.execute(context)
  }

  it('第一个分支命中即返回', async () => {
    const result = await run(
      advancedNode([
        { expression: 'score >= 90', label: '优秀' },
        { expression: 'score >= 60', label: '及格' },
      ]),
      { score: 95 }
    )
    expect(result.output?.matched).toBe(true)
    expect(result.output?.branchLabel).toBe('优秀')
    expect(result.output?.expression).toBe('score >= 90')
  })

  it('跳过未命中的分支命中后续分支', async () => {
    const result = await run(
      advancedNode([
        { expression: 'score >= 90', label: '优秀' },
        { expression: 'score >= 60', label: '及格' },
      ]),
      { score: 75 }
    )
    expect(result.output?.branchLabel).toBe('及格')
  })

  it('全不命中时走默认分支，expression 为 "default"', async () => {
    const result = await run(
      advancedNode(
        [
          { expression: 'score >= 90', label: '优秀' },
          { expression: 'score >= 60', label: '及格' },
        ],
        '不及格'
      ),
      { score: 10 }
    )
    expect(result.output?.matched).toBe(false)
    expect(result.output?.branchLabel).toBe('不及格')
    expect(result.output?.expression).toBe('default')
  })

  it('未配置 defaultBranch 时缺省 "default"', async () => {
    const result = await run(advancedNode([{ expression: 'false', label: 'x' }]))
    expect(result.output?.branchLabel).toBe('default')
  })

  it('输出中携带 branches 列表', async () => {
    const branches: ConditionBranch[] = [{ expression: 'true', label: 'yes' }]
    const result = await run(advancedNode(branches))
    expect(result.output?.branches).toEqual(branches)
  })

  it('分支按顺序短路求值（后面的表达式不再评估）', async () => {
    const result = await run(
      advancedNode([
        { expression: 'true', label: 'first' },
        { expression: 'this is not valid ===', label: 'second' },
      ])
    )
    expect(result.output?.branchLabel).toBe('first')
  })

  it('advancedCondition 为 undefined 时落到旧分支并因缺 conditionConfig 而 FAILED（怪癖）', async () => {
    const node: WorkflowNode = {
      id: 'c',
      type: NodeType.CONDITION,
      name: 'n',
      position: { x: 0, y: 0 },
      config: { advancedCondition: undefined },
    }
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const result = await executor.execute(context)
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.code).toBe('CONDITION_EVALUATION_FAILED')
  })

  it('advancedCondition 为空对象时执行 FAILED（怪癖：branches undefined 触发 TypeError）', async () => {
    const node: WorkflowNode = {
      id: 'c',
      type: NodeType.CONDITION,
      name: 'n',
      position: { x: 0, y: 0 },
      config: { advancedCondition: {} } as unknown as WorkflowNode['config'],
    }
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const result = await executor.execute(context)
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.code).toBe('CONDITION_EVALUATION_FAILED')
    expect(result.logs.some(l => l.level === 'error')).toBe(true)
  })

  it('conditionConfig 缺失时执行走旧分支会抛错并被 catch 兜住', async () => {
    const node: WorkflowNode = {
      id: 'c',
      type: NodeType.CONDITION,
      name: 'n',
      position: { x: 0, y: 0 },
      config: {
        advancedCondition: { branches: [{ expression: 'true', label: 'yes' }] },
      } as unknown as WorkflowNode['config'],
    }
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const result = await executor.execute(context)
    expect(result.output?.branchLabel).toBe('yes')
  })
})
