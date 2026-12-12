/**
 * T925 — LoopNodeExecutor 直测
 *
 * 覆盖：validate 分支 / fixed / while / doWhile / forEach / break / continue /
 *       最大迭代保护 / 集合类型错误 / 不支持的循环类型。
 * 循环体用 setTimeout(10ms) 模拟，全程 fake timers，无 sleep。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { LoopNodeExecutor, LoopType } from '../LoopNode'
import { NodeStatus, NodeType, type WorkflowNode } from '@/types/workflow'
import { createExecutionContext } from '@/lib/workflow/types'

interface LoopCfg {
  type: LoopType
  iterations?: number
  condition?: string
  maxIterations?: number
  collection?: string
  itemVariable?: string
  indexVariable?: string
  breakCondition?: string
  continueCondition?: string
}

function makeNode(cfg: LoopCfg, id = 'loop_1'): WorkflowNode {
  return {
    id,
    type: NodeType.LOOP,
    name: '循环节点',
    position: { x: 0, y: 0 },
    loopConfig: cfg as unknown as WorkflowNode['loopConfig'],
  }
}

describe('T925 LoopNodeExecutor — 基本契约与校验', () => {
  let executor: LoopNodeExecutor

  beforeEach(() => {
    executor = new LoopNodeExecutor()
  })

  it('canHandle 只接受 "loop"', () => {
    expect(executor.canHandle('loop')).toBe(true)
    expect(executor.canHandle('condition')).toBe(false)
    expect(executor.canHandle('LOOP')).toBe(false)
  })

  it('校验通过：固定次数循环', () => {
    const result = executor.validate(makeNode({ type: LoopType.FIXED, iterations: 3 }))
    expect(result.valid).toBe(true)
    expect(result.errors).toHaveLength(0)
  })

  it('校验失败：缺少 id', () => {
    const node = makeNode({ type: LoopType.FIXED, iterations: 1 })
    node.id = ''
    expect(executor.validate(node).errors).toContain('循环节点必须包含 ID')
  })

  it('校验失败：缺少 name', () => {
    const node = makeNode({ type: LoopType.FIXED, iterations: 1 })
    node.name = ''
    expect(executor.validate(node).errors).toContain('循环节点必须包含名称')
  })

  it('校验失败：缺少 loopConfig', () => {
    const node: WorkflowNode = {
      id: 'l',
      type: NodeType.LOOP,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    expect(executor.validate(node).errors).toContain('循环节点必须配置 loopConfig')
  })

  it('校验失败：固定循环缺少 iterations', () => {
    const result = executor.validate(makeNode({ type: LoopType.FIXED }))
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('固定次数循环必须指定正整数的循环次数')
  })

  it('校验失败：固定循环 iterations 为 0 或负数', () => {
    expect(executor.validate(makeNode({ type: LoopType.FIXED, iterations: 0 })).valid).toBe(false)
    expect(executor.validate(makeNode({ type: LoopType.FIXED, iterations: -3 })).valid).toBe(false)
  })

  it('校验失败：条件循环缺少 condition', () => {
    const result = executor.validate(makeNode({ type: LoopType.WHILE }))
    expect(result.valid).toBe(false)
    expect(result.errors).toContain('条件循环必须指定循环条件')
  })

  it('校验失败：maxIterations 为负数', () => {
    const result = executor.validate(
      makeNode({ type: LoopType.WHILE, condition: 'x < 1', maxIterations: -5 })
    )
    expect(result.errors).toContain('最大循环次数必须为正整数')
  })

  it('maxIterations 为 0 时校验通过（怪癖：`config.maxIterations &&` 把 0 当缺省）', () => {
    const result = executor.validate(
      makeNode({ type: LoopType.WHILE, condition: 'x < 1', maxIterations: 0 })
    )
    expect(result.valid).toBe(true)
    expect(result.errors).toHaveLength(0)
  })

  it('校验失败：forEach 缺少 collection', () => {
    const result = executor.validate(makeNode({ type: LoopType.FOR_EACH, itemVariable: 'it' }))
    expect(result.errors).toContain('迭代循环必须指定集合变量名')
  })

  it('校验失败：forEach 缺少 itemVariable', () => {
    const result = executor.validate(makeNode({ type: LoopType.FOR_EACH, collection: 'items' }))
    expect(result.errors).toContain('迭代循环必须指定迭代变量名')
  })

  it('校验失败：表达式含不安全内容', () => {
    const result = executor.validate(
      makeNode({ type: LoopType.WHILE, condition: 'eval("1")' })
    )
    expect(result.errors).toContain('循环条件表达式包含不安全的内容')
  })

  it('校验失败：break/continue 条件不安全', () => {
    const result = executor.validate(
      makeNode({
        type: LoopType.FIXED,
        iterations: 1,
        breakCondition: 'process.exit(1)',
        continueCondition: 'require("fs")',
      })
    )
    expect(result.errors).toContain('跳出条件表达式包含不安全的内容')
    expect(result.errors).toContain('继续条件表达式包含不安全的内容')
  })
})

describe('T925 LoopNodeExecutor — 固定次数循环', () => {
  let executor: LoopNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new LoopNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(node: WorkflowNode, inputs: Record<string, unknown> = {}, vars: Record<string, unknown> = {}) {
    const context = createExecutionContext('i1', 'w1', node, vars, inputs, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(120_000)
    return p
  }

  it('执行固定次数循环，iterations 等于配置值', async () => {
    const result = await run(makeNode({ type: LoopType.FIXED, iterations: 3 }))
    expect(result.status).toBe(NodeStatus.SUCCESS)
    expect(result.output?.iterations).toBe(3)
    expect(result.output?.brokeOut).toBe(false)
    expect(result.output?.loopType).toBe(LoopType.FIXED)
  })

  it('iterations 缺省时按 1 次执行（怪癖：`|| 1` 兜底）', async () => {
    const result = await run(makeNode({ type: LoopType.FIXED }))
    expect(result.output?.iterations).toBe(1)
  })

  it('iterations 超过 1000 时被 DEFAULT_MAX_ITERATIONS 截断（怪癖：上限 1000）', async () => {
    const result = await run(makeNode({ type: LoopType.FIXED, iterations: 5000 }))
    expect(result.output?.iterations).toBe(1000)
  })

  it('breakCondition 触发时提前跳出，iterations 记为 i+1（怪癖：计数含跳出那一轮）', async () => {
    const result = await run(
      makeNode({ type: LoopType.FIXED, iterations: 10, breakCondition: 'index >= 3' })
    )
    expect(result.output?.brokeOut).toBe(true)
    expect(result.output?.brokeAt).toBe(3)
    expect(result.output?.iterations).toBe(4)
  })

  it('breakCondition 为假时正常跑完', async () => {
    const result = await run(
      makeNode({ type: LoopType.FIXED, iterations: 4, breakCondition: 'index >= 99' })
    )
    expect(result.output?.brokeOut).toBe(false)
    expect(result.output?.iterations).toBe(4)
  })

  it('执行结果包含 metrics.cpuTime 与 memoryUsage', async () => {
    const result = await run(makeNode({ type: LoopType.FIXED, iterations: 2 }))
    expect(result.metrics?.cpuTime).toBeGreaterThanOrEqual(0)
    expect(result.metrics?.memoryUsage).toBeGreaterThan(0)
  })

  it('日志中记录循环类型与迭代次数', async () => {
    const node = makeNode({ type: LoopType.FIXED, iterations: 2 })
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(60_000)
    const result = await p
    expect(result.logs.some(l => l.message.includes('开始执行循环节点'))).toBe(true)
    expect(result.logs.some(l => l.message.includes('共 2 次迭代'))).toBe(true)
  })
})

describe('T925 LoopNodeExecutor — 条件循环 / do-while', () => {
  let executor: LoopNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new LoopNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(node: WorkflowNode, vars: Record<string, unknown> = {}) {
    const context = createExecutionContext('i1', 'w1', node, vars, {}, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(200_000)
    return p
  }

  it('while 条件为假时一次都不执行（iterations = 0）', async () => {
    const result = await run(makeNode({ type: LoopType.WHILE, condition: 'false' }))
    expect(result.output?.iterations).toBe(0)
    expect(result.output?.conditionMet).toBe(false)
    expect(result.output?.lastConditionValue).toBe(false)
  })

  it('while 条件依赖 index 时按 index 递增收敛（怪癖：index 从 0 起）', async () => {
    const result = await run(makeNode({ type: LoopType.WHILE, condition: 'index < 3' }))
    expect(result.output?.iterations).toBe(3)
  })

  it('while 条件为真时按 maxIterations 收敛', async () => {
    const result = await run(
      makeNode({ type: LoopType.WHILE, condition: 'true', maxIterations: 3 })
    )
    expect(result.output?.iterations).toBe(3)
    expect(result.output?.brokeOut).toBe(false)
  })

  it('while 条件依赖外部变量时永远成立跑到 maxIterations（怪癖：循环体不改写 variables）', async () => {
    const result = await run(
      makeNode({ type: LoopType.WHILE, condition: 'counter < 2', maxIterations: 10 }),
      { counter: 0 }
    )
    expect(result.output?.iterations).toBe(10)
    expect(result.output?.conditionMet).toBe(true)
  })

  it('while 命中 breakCondition 时 brokeOut 为 true', async () => {
    const result = await run(
      makeNode({
        type: LoopType.WHILE,
        condition: 'true',
        maxIterations: 50,
        breakCondition: 'index >= 2',
      })
    )
    expect(result.output?.brokeOut).toBe(true)
    expect(result.output?.brokeAt).toBe(2)
    expect(result.output?.iterations).toBe(3)
  })

  it('while 缺省 maxIterations 时上限为 1000', async () => {
    const result = await run(makeNode({ type: LoopType.WHILE, condition: 'true' }))
    expect(result.output?.iterations).toBe(1000)
  })

  it('do-while 至少执行一次（怪癖：条件为假也执行 1 轮）', async () => {
    const result = await run(makeNode({ type: LoopType.DO_WHILE, condition: 'false' }))
    expect(result.output?.iterations).toBe(1)
    expect(result.output?.loopType).toBe(LoopType.DO_WHILE)
  })

  it('do-while 条件持续为真时按 maxIterations 收敛', async () => {
    const result = await run(
      makeNode({ type: LoopType.DO_WHILE, condition: 'true', maxIterations: 4 })
    )
    expect(result.output?.iterations).toBe(4)
  })

  it('do-while 命中 breakCondition 时提前跳出', async () => {
    const result = await run(
      makeNode({
        type: LoopType.DO_WHILE,
        condition: 'true',
        maxIterations: 20,
        breakCondition: 'index >= 1',
      })
    )
    expect(result.output?.brokeOut).toBe(true)
    expect(result.output?.brokeAt).toBe(1)
    expect(result.output?.iterations).toBe(2)
  })
})

describe('T925 LoopNodeExecutor — 集合迭代', () => {
  let executor: LoopNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new LoopNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function run(
    node: WorkflowNode,
    vars: Record<string, unknown> = {},
    inputs: Record<string, unknown> = {}
  ) {
    const context = createExecutionContext('i1', 'w1', node, vars, inputs, {})
    const p = executor.execute(context)
    await vi.advanceTimersByTimeAsync(120_000)
    return p
  }

  it('遍历集合并返回 items', async () => {
    const result = await run(
      makeNode({ type: LoopType.FOR_EACH, collection: 'items', itemVariable: 'it' }),
      { items: ['a', 'b', 'c'] }
    )
    expect(result.output?.iterations).toBe(3)
    expect(result.output?.items).toEqual(['a', 'b', 'c'])
    expect(result.output?.brokeOut).toBe(false)
  })

  it('集合为空时 iterations 为 0', async () => {
    const result = await run(
      makeNode({ type: LoopType.FOR_EACH, collection: 'items', itemVariable: 'it' }),
      { items: [] }
    )
    expect(result.output?.iterations).toBe(0)
    expect(result.output?.items).toEqual([])
  })

  it('集合不是数组时执行失败（怪癖：错误信息里带变量名）', async () => {
    const result = await run(
      makeNode({ type: LoopType.FOR_EACH, collection: 'items', itemVariable: 'it' }),
      { items: 'not-an-array' }
    )
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.code).toBe('LOOP_EXECUTION_FAILED')
    expect(result.error?.message).toContain('集合变量 items 不是数组类型')
    expect(result.error?.retryable).toBe(false)
  })

  it('maxIterations 截断集合遍历长度', async () => {
    const result = await run(
      makeNode({
        type: LoopType.FOR_EACH,
        collection: 'items',
        itemVariable: 'it',
        maxIterations: 2,
      }),
      { items: [1, 2, 3, 4] }
    )
    expect(result.output?.iterations).toBe(2)
    expect(result.output?.items).toEqual([1, 2])
  })

  it('continueCondition 命中的项被跳过且不计入 items（怪癖）', async () => {
    const result = await run(
      makeNode({
        type: LoopType.FOR_EACH,
        collection: 'items',
        itemVariable: 'it',
        continueCondition: 'it === 2',
      }),
      { items: [1, 2, 3] }
    )
    expect(result.output?.items).toEqual([1, 3])
    expect(result.output?.iterations).toBe(2)
  })

  it('breakCondition 命中时 iterations 记为当前下标（怪癖：不含跳出项）', async () => {
    const result = await run(
      makeNode({
        type: LoopType.FOR_EACH,
        collection: 'items',
        itemVariable: 'it',
        breakCondition: 'it === 2',
      }),
      { items: [1, 2, 3] }
    )
    expect(result.output?.brokeOut).toBe(true)
    expect(result.output?.brokeAt).toBe(1)
    expect(result.output?.iterations).toBe(1)
  })

  it('遍历时可通过 index 变量访问下标（怪癖：额外注入 index_0_based 键）', async () => {
    const result = await run(
      makeNode({
        type: LoopType.FOR_EACH,
        collection: 'items',
        itemVariable: 'it',
        breakCondition: 'index === 1',
      }),
      { items: ['x', 'y', 'z'] }
    )
    expect(result.output?.brokeAt).toBe(1)
    expect(result.output?.currentIndex).toBe(1)
  })
})

describe('T925 LoopNodeExecutor — 异常路径', () => {
  let executor: LoopNodeExecutor

  beforeEach(() => {
    vi.useFakeTimers()
    executor = new LoopNodeExecutor()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('不支持的循环类型导致 FAILED（怪癖：错误码 LOOP_EXECUTION_FAILED）', async () => {
    const node = makeNode({ type: 'nope' as LoopType })
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    const result = await executor.execute(context)
    expect(result.status).toBe(NodeStatus.FAILED)
    expect(result.error?.code).toBe('LOOP_EXECUTION_FAILED')
    expect(result.error?.message).toContain('不支持的循环类型')
  })

  it('node.loopConfig 缺失时 execute 直接抛 TypeError（未捕获，因取 config 发生在 try 之外）', async () => {
    const node: WorkflowNode = {
      id: 'l',
      type: NodeType.LOOP,
      name: 'n',
      position: { x: 0, y: 0 },
    }
    const context = createExecutionContext('i1', 'w1', node, {}, {}, {})
    await expect(executor.execute(context)).rejects.toThrow(TypeError)
  })
})
