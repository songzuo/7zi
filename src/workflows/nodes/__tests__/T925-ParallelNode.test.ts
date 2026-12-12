/**
 * T925 — ParallelNodeExecutor 直测
 *
 * 覆盖：校验 / 默认配置 / 聚合策略 / 失败策略 / 分批执行 / 分支条件跳过 /
 *       限流与指标。分支模拟用 setTimeout，全程 fake timers。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ParallelNodeExecutor,
  FailureStrategy,
  AggregationStrategy,
  type ParallelBranch,
  type ParallelConfig,
} from '../ParallelNode'
import { NodeStatus, NodeType, type WorkflowNode } from '@/types/workflow'
import { createExecutionContext } from '@/lib/workflow/types'

function parallelNode(
  branches: ParallelBranch[],
  overrides: Partial<ParallelConfig> = {},
  id = 'p1'
): WorkflowNode {
  return {
    id,
    type: NodeType.PARALLEL,
    name: '并行节点',
    position: { x: 0, y: 0 },
    config: {
      parallel: {
        branches,
        failureStrategy: FailureStrategy.CONTINUE_ON_ERROR,
        aggregationStrategy: AggregationStrategy.ALL,
        ...overrides,
      },
    } as unknown as WorkflowNode['config'],
  }
}

describe('T925 ParallelNodeExecutor — 契约与校验', () => {
  let executor: ParallelNodeExecutor

  beforeEach(() => {
    executor = new ParallelNodeExecutor()
  })

  it('canHandle 只接受 parallel', () => {
    expect(executor.canHandle(NodeType.PARALLEL)).toBe(true)
    expect(executor.canHandle(NodeType.CONDITION)).toBe(false)
  })

  it('校验通过：无任何配置也合法（怪癖：不要求 branches）', () => {
    const node: WorkflowNode = {
      id: 'p',
      type: NodeType.PARALLEL,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    expect(executor.validate(node).valid).toBe(true)
  })

  it('校验失败：缺少 id', () => {
    const node = parallelNode([{ id: 'b1', name: 'B1' }])
    node.id = ''
    expect(executor.validate(node).errors).toContain('并行节点必须包含 ID')
  })

  it('校验失败：缺少 name', () => {
    const node = parallelNode([{ id: 'b1', name: 'B1' }])
    node.name = ''
    expect(executor.validate(node).errors).toContain('并行节点必须包含名称')
  })

  it('校验失败：分支缺 ID', () => {
    const result = executor.validate(parallelNode([{ id: '', name: 'B1' }]))
    expect(result.errors).toContain('分支 1 缺少 ID')
  })

  it('校验失败：分支 ID 重复', () => {
    const result = executor.validate(
      parallelNode([
        { id: 'b1', name: 'A' },
        { id: 'b1', name: 'B' },
      ])
    )
    expect(result.errors).toContain('分支 ID 重复: b1')
  })

  it('校验失败：分支缺名称', () => {
    const result = executor.validate(parallelNode([{ id: 'b1', name: '' }]))
    expect(result.errors).toContain('分支 1 缺少名称')
  })

  it('校验失败：分支条件表达式不安全', () => {
    const result = executor.validate(
      parallelNode([{ id: 'b1', name: 'B1', condition: 'eval("1")' }])
    )
    expect(result.errors).toContain('分支 1 的condition表达式包含不安全的内容')
  })

  it('校验通过：分支配置合法', () => {
    const result = executor.validate(
      parallelNode([
        { id: 'b1', name: 'B1' },
        { id: 'b2', name: 'B2', condition: 'x > 1' },
      ])
    )
    expect(result.valid).toBe(true)
  })
})

describe('T925 ParallelNodeExecutor — 执行与聚合', () => {
  let executor: ParallelNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new ParallelNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(node: WorkflowNode, inputs: Record<string, unknown> = {}) {
    const context = createExecutionContext('i1', 'w1', node, {}, inputs, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(60_000)
    return p
  }

  it('无 config.parallel 时使用默认两个分支（怪癖：默认配置硬编码）', async () => {
    const node: WorkflowNode = {
      id: 'p',
      type: NodeType.PARALLEL,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    const result = await run(node)
    expect(result.output?.totalBranches).toBe(2)
    expect(result.output?.completedBranches).toBe(2)
  })

  it('全部分支成功 → SUCCESS，successRate = 100', async () => {
    const result = await run(
      parallelNode([
        { id: 'b1', name: 'A' },
        { id: 'b2', name: 'B' },
      ])
    )
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.output?.totalBranches).toBe(2)
    expect(result.output?.completedBranches).toBe(2)
    expect(result.output?.failedBranches).toBe(0)
    expect(result.output?.successRate).toBe(100)
  })

  it('聚合策略 ALL 返回 branchResults / aggregated / count', async () => {
    const result = await run(
      parallelNode([{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }], {
        aggregationStrategy: AggregationStrategy.ALL,
      })
    )
    const agg = result.output?.aggregatedOutput as Record<string, unknown>
    expect(agg.aggregated).toBe(true)
    expect(agg.count).toBe(2)
    expect((agg.branchResults as unknown[]).length).toBe(2)
  })

  it('聚合策略 FIRST 返回第一个成功分支的 output', async () => {
    const result = await run(
      parallelNode([{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }], {
        aggregationStrategy: AggregationStrategy.FIRST,
      })
    )
    const agg = result.output?.aggregatedOutput as Record<string, unknown>
    expect(agg.result).toBe('分支 A 执行完成')
  })

  it('聚合策略 LAST 返回最后一个成功分支的 output', async () => {
    const result = await run(
      parallelNode([{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }], {
        aggregationStrategy: AggregationStrategy.LAST,
      })
    )
    const agg = result.output?.aggregatedOutput as Record<string, unknown>
    expect(agg.result).toBe('分支 B 执行完成')
  })

  it('聚合策略 ANY 在有成功时返回第一个成功的 output', async () => {
    const result = await run(
      parallelNode([{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }], {
        aggregationStrategy: AggregationStrategy.ANY,
      })
    )
    const agg = result.output?.aggregatedOutput as Record<string, unknown>
    expect(agg.result).toBe('分支 A 执行完成')
  })

  it('分支输出携带 inputs+variables 合并后的 context', async () => {
    const result = await run(parallelNode([{ id: 'b1', name: 'A' }]), { k: 1 })
    const branches = result.output?.branches as Array<Record<string, unknown>>
    const data = branches[0]!.output as Record<string, unknown>
    expect(data.data).toEqual({ k: 1 })
  })

  it('metrics.networkCalls 等于分支数', async () => {
    const result = await run(parallelNode([{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }]))
    expect(result.metrics?.networkCalls).toBe(2)
  })

  it('分支结果含 startedAt / completedAt', async () => {
    const result = await run(parallelNode([{ id: 'b1', name: 'A' }]))
    const branches = result.output?.branches as Array<Record<string, unknown>>
    expect(typeof branches[0]!.startedAt).toBe('string')
    expect(typeof branches[0]!.completedAt).toBe('string')
  })
})

describe('T925 ParallelNodeExecutor — 条件跳过与分批', () => {
  let executor: ParallelNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new ParallelNodeExecutor()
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

  it('条件不满足的分支被 SKIPPED 且不计入 completedBranches', async () => {
    const result = await run(
      parallelNode([
        { id: 'b1', name: 'A', condition: 'run === true' },
        { id: 'b2', name: 'B' },
      ]),
      { run: false }
    )
    const branches = result.output?.branches as Array<Record<string, unknown>>
    expect(branches[0]!.status).toBe(NodeStatus.SKIPPED)
    expect(result.output?.completedBranches).toBe(1)
    expect(result.output?.totalBranches).toBe(2)
  })

  it('分支条件为真时正常执行', async () => {
    const result = await run(
      parallelNode([{ id: 'b1', name: 'A', condition: 'run === true' }]),
      { run: true }
    )
    const branches = result.output?.branches as Array<Record<string, unknown>>
    expect(branches[0]!.status).toBe(NodeStatus.SUCCESS)
  })

  it('maxConcurrency 小于分支数时走分批执行', async () => {
    const result = await run(
      parallelNode(
        [
          { id: 'b1', name: 'A' },
          { id: 'b2', name: 'B' },
          { id: 'b3', name: 'C' },
        ],
        { maxConcurrency: 2 }
      )
    )
    expect(result.output?.totalBranches).toBe(3)
    expect(result.output?.completedBranches).toBe(3)
    expect(result.logs.some(l => l.message.includes('分为 2 批执行'))).toBe(true)
  })

  it('maxConcurrency 等于分支数时不进入分批路径', async () => {
    const result = await run(
      parallelNode(
        [
          { id: 'b1', name: 'A' },
          { id: 'b2', name: 'B' },
        ],
        { maxConcurrency: 2 }
      )
    )
    expect(result.logs.some(l => l.message.includes('分为'))).toBe(false)
  })

  it('分支 timeout 决定模拟延时上限（怪癖：timeout*100 毫秒）', async () => {
    const result = await run(parallelNode([{ id: 'b1', name: 'A', timeout: 1 }]))
    const branches = result.output?.branches as Array<Record<string, unknown>>
    expect(branches[0]!.status).toBe(NodeStatus.SUCCESS)
  })
})

describe('T925 ParallelNodeExecutor — 失败策略', () => {
  let executor: ParallelNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new ParallelNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(node: WorkflowNode) {
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(60_000)
    return p
  }

  it('continueOnPartialFailure 为 false 且存在失败时节点 FAILED', async () => {
    // 用空 branches 触发 allFailed 路径（totalBranches=0 → failedBranches=0，
    // allFailed 为 true）—— 这是当前实现的边界行为
    const result = await run(parallelNode([], { continueOnPartialFailure: false }))
    expect(result.output?.totalBranches).toBe(0)
    expect(result.status).toBe(NodeStatus.FAILED)
  })

  it('空分支列表 + continueOnPartialFailure 为 true 时也 FAILED（怪癖：0/0 被判 allFailed）', async () => {
    const result = await run(parallelNode([]))
    expect(result.output?.totalBranches).toBe(0)
    expect(result.output?.successRate).toBe(0)
    expect(result.status).toBe(NodeStatus.FAILED)
  })

  it('FAIL_FAST 策略下所有分支成功时正常 SUCCESS', async () => {
    const result = await run(
      parallelNode([{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }], {
        failureStrategy: FailureStrategy.FAIL_FAST,
      })
    )
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.output?.completedBranches).toBe(2)
  })

  it('WAIT_ALL 策略下所有分支成功时正常 SUCCESS', async () => {
    const result = await run(
      parallelNode([{ id: 'b1', name: 'A' }, { id: 'b2', name: 'B' }], {
        failureStrategy: FailureStrategy.WAIT_ALL,
      })
    )
    expect(result.status).toBe(NodeStatus.SUCCESS)
  })

  it('failureStrategy 未配置时缺省为 CONTINUE_ON_ERROR', async () => {
    const node: WorkflowNode = {
      id: 'p',
      type: NodeType.PARALLEL,
      name: 'n',
      position: { x: 0, y: 0 },
      config: {
        parallel: { branches: [{ id: 'b1', name: 'A' }] },
      } as unknown as WorkflowNode['config'],
    }
    const result = await run(node)
    expect(result.output?.totalBranches).toBe(1)
    expect(result.status).toBe(NodeStatus.SUCCESS)
  })
})
