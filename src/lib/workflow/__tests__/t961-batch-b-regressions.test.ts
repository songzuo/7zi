/**
 * T961 批次B回归测试：锁定本轮修复的真实行为（取消语义、错误码透传、祖先不误标、
 * startTime 时序、自循环拒绝、wait 别名、条件安全拒绝、调度器取消/队列语义、doWhile）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  VisualWorkflowOrchestrator,
  type NodeExecutorHandler,
} from '../VisualWorkflowOrchestrator'
import { normalizeLoopType, LoopNodeExecutor } from '../executors/loop-executor'
import { createExecutionContext } from '../types'
import { WorkflowScheduler } from '../scheduler'
import { enhancedWorkflowExecutor } from '../executor'

// WorkflowScheduler 构造器只接收 config，执行器是模块单例 enhancedWorkflowExecutor，
// 无法经构造参数注入（与 scheduler.test.ts 既有模式一致：用 vi.mock 拦截单例）。
vi.mock('../executor', () => ({
  enhancedWorkflowExecutor: {
    registerWorkflow: vi.fn(),
    createInstance: vi.fn(() => ({ id: 'inst-1', workflowId: 'w1' })),
    executeInstance: vi.fn(async () => undefined),
    cancelInstance: vi.fn(),
    getInstance: vi.fn(() => ({ status: InstanceStatus.COMPLETED })),
    clearInstances: vi.fn(),
  },
}))
import {
  WorkflowDefinition,
  WorkflowNode,
  WorkflowEdge,
  NodeType,
  NodeStatus,
  InstanceStatus,
  EdgeType,
} from '@/types/workflow'

function node(id: string, type: NodeType, extra: Partial<WorkflowNode> = {}): WorkflowNode {
  return { id, type, name: `N-${id}`, position: { x: 0, y: 0 }, ...extra }
}
function edge(id: string, source: string, target: string): WorkflowEdge {
  return { id, source, target, type: EdgeType.SEQUENCE }
}
function wf(
  id: string,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[]
): WorkflowDefinition {
  return {
    id,
    name: id,
    version: 1,
    status: 'active',
    nodes,
    edges,
    config: { variables: {} },
    metadata: {
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: 'test',
      updatedBy: 'test',
    },
  }
}
function linear(): WorkflowDefinition {
  return wf(
    'lin',
    [
      node('start', NodeType.START),
      node('a', NodeType.AGENT, { agentConfig: { agentId: 'x', agentType: 't' } }),
      node('end', NodeType.END),
    ],
    [edge('e1', 'start', 'a'), edge('e2', 'a', 'end')]
  )
}

describe('T961: cancel does not get overwritten', () => {
  it('cancel during execution keeps CANCELLED, in-flight node not SUCCESS, downstream never runs', async () => {
    const orch = new VisualWorkflowOrchestrator()
    let release!: () => void
    const gate = new Promise<void>(r => (release = r))
    const seen: string[] = []
    const handler: NodeExecutorHandler = {
      execute: async n => {
        seen.push(n.id)
        await gate
        return { success: true, nodeId: n.id, output: {}, duration: 1, logs: [] }
      },
      validate: () => ({ valid: true, errors: [] }),
    }
    orch.registerExecutor(NodeType.AGENT, handler)
    const p = orch.execute(linear())
    await vi.waitFor(() => expect(seen).toContain('a'))
    const inst = orch.getAllInstances()[0]
    orch.cancel(inst.id)
    release()
    const done = await p
    expect(done.status).toBe(InstanceStatus.CANCELLED)
    expect(done.nodeResults.get('a')?.status).not.toBe(NodeStatus.SUCCESS)
    expect(seen).not.toContain('end')
  })

  it('cancel before completion is preserved even when downstream throws after cancel', async () => {
    const orch = new VisualWorkflowOrchestrator()
    let release!: () => void
    const gate = new Promise<void>(r => (release = r))
    const handler: NodeExecutorHandler = {
      execute: async n => {
        await gate
        return { success: true, nodeId: n.id, output: {}, duration: 1, logs: [] }
      },
      validate: () => ({ valid: true, errors: [] }),
    }
    orch.registerExecutor(NodeType.AGENT, handler)
    const p = orch.execute(linear())
    await vi.waitFor(() => {
      expect(orch.getAllInstances()[0]?.status).toBe(InstanceStatus.RUNNING)
    })
    const inst = orch.getAllInstances()[0]
    orch.cancel(inst.id)
    release()
    await expect(p).resolves.toBeDefined()
    expect(orch.getInstance(inst.id)?.status).toBe(InstanceStatus.CANCELLED)
  })
})

describe('T961: error code propagation + ancestor not mislabeled', () => {
  it('instance.error preserves custom code and failed node id', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const handler: NodeExecutorHandler = {
      execute: async () => ({
        success: false,
        nodeId: 'a',
        error: { code: 'CUSTOM_X', message: 'boom' },
        duration: 1,
        logs: [],
      }),
      validate: () => ({ valid: true, errors: [] }),
    }
    orch.registerExecutor(NodeType.AGENT, handler)
    await expect(orch.execute(linear())).rejects.toThrow('boom')
    const inst = orch.getAllInstances()[0]
    expect(inst.error?.code).toBe('CUSTOM_X')
    expect(inst.error?.nodeId).toBe('a')
  })

  it('ancestor START stays SUCCESS when downstream fails; failed counts once', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const handler: NodeExecutorHandler = {
      execute: async () => {
        throw new Error('kaboom')
      },
      validate: () => ({ valid: true, errors: [] }),
    }
    orch.registerExecutor(NodeType.AGENT, handler)
    await expect(orch.execute(linear())).rejects.toThrow('kaboom')
    const inst = orch.getAllInstances()[0]
    expect(inst.nodeResults.get('start')?.status).toBe(NodeStatus.SUCCESS)
    expect(inst.nodeResults.get('a')?.status).toBe(NodeStatus.FAILED)
    expect(inst.progress.failed).toBe(1)
  })

  it('thrown error without code falls back to EXECUTION_FAILED', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const handler: NodeExecutorHandler = {
      execute: async () => {
        throw new Error('plain')
      },
      validate: () => ({ valid: true, errors: [] }),
    }
    orch.registerExecutor(NodeType.AGENT, handler)
    await expect(orch.execute(linear())).rejects.toThrow('plain')
    expect(orch.getAllInstances()[0].error?.code).toBe('EXECUTION_FAILED')
  })
})

describe('T961: node startTime refreshed at execution start', () => {
  it('downstream startTime >= upstream endTime in sequential chain', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const inst = await orch.execute(linear())
    const a = inst.nodeResults.get('a')!
    const end = inst.nodeResults.get('end')!
    expect(new Date(end.startTime).getTime()).toBeGreaterThanOrEqual(
      new Date(a.endTime!).getTime()
    )
  })
})

describe('T961: self-loop validation', () => {
  it('validate rejects self-loop edge with clear error', () => {
    const orch = new VisualWorkflowOrchestrator()
    const w = wf(
      'sl',
      [
        node('start', NodeType.START),
        node('a', NodeType.AGENT, { agentConfig: { agentId: 'x', agentType: 't' } }),
        node('end', NodeType.END),
      ],
      [edge('e1', 'start', 'a'), edge('e2', 'a', 'a'), edge('e3', 'a', 'end')]
    )
    const v = orch.validateWorkflow(w)
    expect(v.valid).toBe(false)
    expect(v.errors.some(e => e.includes('Self-loop'))).toBe(true)
  })

  it('execute on self-loop workflow rejects instead of hanging', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const w = wf(
      'sl2',
      [
        node('start', NodeType.START),
        node('a', NodeType.AGENT, { agentConfig: { agentId: 'x', agentType: 't' } }),
        node('end', NodeType.END),
      ],
      [edge('e1', 'start', 'a'), edge('e2', 'a', 'a'), edge('e3', 'a', 'end')]
    )
    await expect(orch.execute(w)).rejects.toThrow('Self-loop')
  })

  it('non-loop cycle (a->b->a) still validates true (only self-loop rejected)', () => {
    const orch = new VisualWorkflowOrchestrator()
    const w = wf(
      'cyc',
      [
        node('start', NodeType.START),
        node('a', NodeType.AGENT, { agentConfig: { agentId: 'x', agentType: 't' } }),
        node('b', NodeType.AGENT, { agentConfig: { agentId: 'y', agentType: 't' } }),
        node('end', NodeType.END),
      ],
      [
        edge('e1', 'start', 'a'),
        edge('e2', 'a', 'b'),
        edge('e3', 'b', 'a'),
        edge('e4', 'b', 'end'),
      ]
    )
    expect(orch.validateWorkflow(w).valid).toBe(true)
  })
})

describe('T961: executor output aliases', () => {
  it('WAIT output: waited === actualDuration, waitedFor === configured seconds', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const w = wf(
      'w',
      [
        node('start', NodeType.START),
        node('wait', NodeType.WAIT, { waitConfig: { duration: 0.05 } }),
        node('end', NodeType.END),
      ],
      [edge('e1', 'start', 'wait'), edge('e2', 'wait', 'end')]
    )
    const inst = await orch.execute(w)
    const out = inst.nodeResults.get('wait')?.output as {
      waitedFor: number
      waited: number
      actualDuration: number
    }
    expect(out.waitedFor).toBe(0.05)
    expect(out.waited).toBe(out.actualDuration)
    expect(out.waited).toBeGreaterThanOrEqual(45)
  })

  it('PARALLEL output fields are exactly {message, parallelStartedAt} (no fake parallel flag)', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const w = wf(
      'p',
      [
        node('start', NodeType.START),
        node('par', NodeType.PARALLEL),
        node('a', NodeType.AGENT, { agentConfig: { agentId: 'x', agentType: 't' } }),
        node('end', NodeType.END),
      ],
      [edge('e1', 'start', 'par'), edge('e2', 'par', 'a'), edge('e3', 'a', 'end')]
    )
    const inst = await orch.execute(w)
    const out = inst.nodeResults.get('par')?.output as Record<string, unknown>
    expect(Object.keys(out).sort()).toEqual(['message', 'parallelStartedAt'])
    expect('parallel' in out).toBe(false)
  })
})

describe('T961: condition safety + runtime fallback', () => {
  it('unsafe expression rejected at validation mentioning 不安全', () => {
    const orch = new VisualWorkflowOrchestrator()
    const w = wf(
      'c',
      [
        node('start', NodeType.START),
        node('cond', NodeType.CONDITION, {
          conditionConfig: { expression: 'invalid {{{{' },
        }),
        node('end', NodeType.END),
      ],
      [edge('e1', 'start', 'cond'), edge('e2', 'cond', 'end')]
    )
    const v = orch.validateWorkflow(w)
    expect(v.valid).toBe(false)
    expect(v.errors.some(e => e.includes('不安全'))).toBe(true)
  })

  it('safe expression evaluating false completes with condition=false (not failed)', async () => {
    const orch = new VisualWorkflowOrchestrator()
    const w = wf(
      'c2',
      [
        node('start', NodeType.START),
        node('cond', NodeType.CONDITION, {
          conditionConfig: { expression: '1 > 2' },
        }),
        node('end', NodeType.END),
      ],
      [
        edge('e1', 'start', 'cond'),
        { ...edge('e2', 'cond', 'end'), type: EdgeType.DEFAULT },
      ]
    )
    const inst = await orch.execute(w)
    expect(inst.status).toBe(InstanceStatus.COMPLETED)
    expect(inst.nodeResults.get('cond')?.output?.condition).toBe(false)
  })
})

describe('T961: loop vocab + doWhile', () => {
  it('normalizeLoopType mapping locked', () => {
    expect(normalizeLoopType('conditional')).toBe('while')
    expect(normalizeLoopType('fixed')).toBe('for')
    expect(normalizeLoopType('while')).toBe('while')
    expect(normalizeLoopType('doWhile')).toBe('doWhile')
    expect(normalizeLoopType('foreach')).toBe('foreach')
    expect(normalizeLoopType(undefined)).toBe('while')
  })

  it('doWhile executes at least once even when condition is false', async () => {
    const ex = new LoopNodeExecutor()
    const n = node('loop-1', NodeType.LOOP, {
      loopConfig: { loopType: 'doWhile' as never, condition: 'false', maxIterations: 5 },
    })
    const ctx = createExecutionContext(
      'inst1',
      'wf1',
      n,
      {},
      {},
      {}
    )
    const r = await ex.execute(ctx)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect(r.output?.totalIterations).toBe(1)
  })

  it('while with false condition executes zero iterations', async () => {
    const ex = new LoopNodeExecutor()
    const n = node('loop-1', NodeType.LOOP, {
      loopConfig: { loopType: 'conditional', condition: 'false', maxIterations: 5 },
    })
    const ctx = createExecutionContext('inst1', 'wf1', n, {}, {}, {})
    const r = await ex.execute(ctx)
    expect(r.output?.totalIterations).toBe(0)
  })

  it('validate: empty id rejected with ID error', () => {
    const ex = new LoopNodeExecutor()
    const n = node('', NodeType.LOOP, {
      loopConfig: { loopType: 'conditional', condition: 'true' },
    })
    const v = ex.validate(n)
    expect(v.valid).toBe(false)
    expect(v.errors).toContain('循环节点必须包含 ID')
  })
})

describe('T961: scheduler cancel + queue semantics', () => {
  // 调度器始终调用模块单例，先在 mock 上重置为健康默认行为
  beforeEach(() => {
    vi.mocked(enhancedWorkflowExecutor.createInstance).mockReset()
    vi.mocked(enhancedWorkflowExecutor.createInstance).mockReturnValue({
      id: 'inst-1',
      workflowId: 'w1',
    } as unknown as ReturnType<typeof enhancedWorkflowExecutor.createInstance>)
    vi.mocked(enhancedWorkflowExecutor.executeInstance).mockReset()
    vi.mocked(enhancedWorkflowExecutor.executeInstance).mockResolvedValue(
      undefined as unknown as ReturnType<typeof enhancedWorkflowExecutor.executeInstance> extends Promise<infer T> ? T : never
    )
    vi.mocked(enhancedWorkflowExecutor.cancelInstance).mockReset()
    vi.mocked(enhancedWorkflowExecutor.cancelInstance).mockReturnValue(
      undefined as unknown as ReturnType<typeof enhancedWorkflowExecutor.cancelInstance>
    )
  })

  function makeScheduler() {
    const executor = enhancedWorkflowExecutor
    const scheduler = new WorkflowScheduler({
      maxConcurrentTasks: 1,
      taskTimeout: 5000,
    })
    scheduler.registerWorkflow({
      id: 'w1',
      name: 'W',
      version: 1,
      status: 'active',
      nodes: [
        { id: 's', type: 'start', name: 'S', position: { x: 0, y: 0 } },
        { id: 'e', type: 'end', name: 'E', position: { x: 1, y: 0 } },
      ],
      edges: [],
      config: {},
      metadata: {
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'test',
        updatedBy: 'test',
      },
    } as never)
    return { scheduler, executor }
  }

  it('cancelTask after completion still calls cancelInstance (idempotent downstream)', async () => {
    const { scheduler, executor } = makeScheduler()
    const task = await scheduler.triggerWorkflow('w1')
    await vi.waitFor(() =>
      expect(
        (scheduler.getTask(task.id) as { status: string } | undefined)?.status
      ).toBe('completed')
    )
    await scheduler.cancelTask(task.id)
    expect(executor.cancelInstance).toHaveBeenCalledTimes(1)
    await scheduler.stop()
  })

  it('triggerWorkflow returns RUNNING task under sync pickup (empty slot)', async () => {
    const { scheduler, executor } = makeScheduler()
    // executeInstance 挂起：任务保持 RUNNING 可观察（mock 立即 resolve 会在返回前完成）
    executor.executeInstance.mockImplementation(() => new Promise<never>(() => undefined))
    const task = await scheduler.triggerWorkflow('w1')
    expect(task.status).toBe('running')
    expect(executor.createInstance).toHaveBeenCalled()
    await scheduler.stop()
  })

  it('taskQueueSize caps pending only: maxConcurrent=1, queue=3 accepts 4 total', async () => {
    const executor = enhancedWorkflowExecutor
    vi.mocked(executor.executeInstance).mockImplementation(
      () => new Promise<never>(() => undefined)
    )
    const scheduler = new WorkflowScheduler({
      maxConcurrentTasks: 1,
      taskQueueSize: 3,
      taskTimeout: 60000,
    })
    scheduler.registerWorkflow({
      id: 'w1',
      name: 'W',
      version: 1,
      status: 'active',
      nodes: [
        { id: 's', type: 'start', name: 'S', position: { x: 0, y: 0 } },
        { id: 'e', type: 'end', name: 'E', position: { x: 1, y: 0 } },
      ],
      edges: [],
      config: {},
      metadata: {
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'test',
        updatedBy: 'test',
      },
    } as never)
    // 同一宏任务内连发 10 次（不 await）：首个被取走 RUNNING，其余 3 个留在 pending 队列，
    // 第 5 次起队列已满被拒。pending-only 上限（见 scheduler.ts 判队长 + t563 T616 记录）。
    const results: Promise<unknown>[] = []
    for (let i = 0; i < 10; i++) {
      const p = scheduler.triggerWorkflow('w1') as Promise<unknown>
      p.catch(() => undefined)
      results.push(p)
    }
    const settled = await Promise.allSettled(results)
    const accepted = settled.filter(r => r.status === 'fulfilled').length
    expect(accepted).toBe(4)
    const stats = scheduler.getStatistics()
    expect(stats.pendingTasks).toBe(3)
    expect(stats.runningTasks).toBe(1)
    await scheduler.stop()
  })
})
