/**
 * T563 - 正常操作测试
 * 测试正常的工作流调度和执行流程
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { WorkflowScheduler, ScheduleTaskStatus } from '../scheduler'
import { enhancedWorkflowExecutor } from '../executor'
import { TriggerType, TriggerStatus } from '../triggers'
import { WorkflowDefinition, NodeType, EdgeType } from '@/types/workflow'

// Mock 执行器
vi.mock('../executor', () => ({
  enhancedWorkflowExecutor: {
    registerWorkflow: vi.fn(),
    createInstance: vi.fn(),
    executeInstance: vi.fn(),
    cancelInstance: vi.fn(),
    clearInstances: vi.fn(),
  },
}))

describe('WorkflowScheduler Normal Operation', () => {
  let scheduler: WorkflowScheduler
  let mockWorkflow: WorkflowDefinition

  beforeEach(() => {
    scheduler = new WorkflowScheduler({
      maxConcurrentTasks: 2,
      taskQueueSize: 10,
      taskTimeout: 5000,
    })

    mockWorkflow = {
      id: 'test-workflow',
      name: '测试工作流',
      version: 1,
      status: 'active' as any,
      nodes: [
        {
          id: 'start',
          type: NodeType.START,
          name: '开始',
          position: { x: 100, y: 100 },
        },
        {
          id: 'end',
          type: NodeType.END,
          name: '结束',
          position: { x: 300, y: 100 },
        },
      ],
      edges: [
        {
          id: 'edge1',
          source: 'start',
          target: 'end',
          type: EdgeType.SEQUENCE,
        },
      ],
      config: {
        variables: {},
      },
      metadata: {
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        createdBy: 'test',
        updatedBy: 'test',
      },
    }

    vi.mocked(enhancedWorkflowExecutor.createInstance).mockReturnValue({
      id: 'instance-123',
      workflowId: 'test-workflow',
      workflowVersion: 1,
      status: 'pending' as any,
      progress: {
        total: 2,
        completed: 0,
        failed: 0,
        percentage: 0,
      },
      nodeResults: new Map(),
      data: {
        inputs: {},
        outputs: {},
        variables: {},
      },
      metadata: {
        startedAt: new Date().toISOString(),
        triggeredBy: 'system',
        triggerType: 'manual',
      },
    } as any)

    vi.mocked(enhancedWorkflowExecutor.executeInstance).mockResolvedValue({
      id: 'instance-123',
      workflowId: 'test-workflow',
      workflowVersion: 1,
      status: 'completed' as any,
      progress: {
        total: 2,
        completed: 2,
        failed: 0,
        percentage: 100,
      },
      nodeResults: new Map(),
      data: {
        inputs: {},
        outputs: {},
        variables: {},
      },
      metadata: {
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString(),
        duration: 1000,
        triggeredBy: 'system',
        triggerType: 'manual',
      },
    } as any)
  })

  afterEach(async () => {
    await scheduler.stop()
  })

  it('应该注册工作流到执行器', () => {
    scheduler.registerWorkflow(mockWorkflow)

    expect(enhancedWorkflowExecutor.registerWorkflow).toHaveBeenCalledWith(mockWorkflow)
  })

  it('应该成功触发工作流', async () => {
    scheduler.registerWorkflow(mockWorkflow)

    const task = await scheduler.triggerWorkflow('test-workflow', { testData: 'value' })

    expect(task).toBeDefined()
    expect(task.workflowId).toBe('test-workflow')
    // [T616 语义对齐] 旧断言期望 PENDING 已过时：triggerWorkflow 创建任务时先设
    // PENDING（scheduler.ts:173），随即同步调用 processQueue()（:194）；
    // processQueue 从队列 shift 取任务（:383）并同步进入 executeTask()，
    // executeTask 在第一个 await 之前同步把状态改为 RUNNING（:402）。
    // 默认配置 maxConcurrentTasks=2 时首个任务必然被立即拾取，故 await 返回时
    // 观察到 RUNNING（mock executeInstance 已 resolve 时微任务续跑后也可能已
    // COMPLETED，见 executeTask 的 await Promise.race :429 → 置 COMPLETED :435）。
    // PENDING 仅在并发已满、任务留在队列等待时可见（:378 的上限守卫）。
    expect([ScheduleTaskStatus.RUNNING, ScheduleTaskStatus.COMPLETED]).toContain(task.status)
    expect(task.inputs).toEqual({ testData: 'value' })
  })

  it('应该执行工作流实例', async () => {
    scheduler.registerWorkflow(mockWorkflow)

    const task = await scheduler.triggerWorkflow('test-workflow')

    // 等待任务开始执行（使用 fake timer）
    await new Promise(resolve => setTimeout(resolve, 100))

    expect(enhancedWorkflowExecutor.createInstance).toHaveBeenCalled()
  })

  it('应该限制并发任务数', async () => {
    scheduler.registerWorkflow(mockWorkflow)

    // 触发多个任务（超过最大并发数）
    const tasks: any[] = []
    for (let i = 0; i < 5; i++) {
      tasks.push(scheduler.triggerWorkflow('test-workflow'))
    }

    await Promise.all(tasks)

    const allTasks = scheduler.getAllTasks()
    const runningTasks = allTasks.filter(t => t.status === ScheduleTaskStatus.RUNNING)

    // 并发数不应超过配置的最大值
    expect(runningTasks.length).toBeLessThanOrEqual(2)
  })

  it('应该限制任务队列大小', async () => {
    scheduler = new WorkflowScheduler({
      maxConcurrentTasks: 1,
      taskQueueSize: 3, // 队列大小为 3
    })

    scheduler.registerWorkflow(mockWorkflow)

    // 触发大量任务
    const tasks: any[] = []
    for (let i = 0; i < 10; i++) {
      try {
        tasks.push(scheduler.triggerWorkflow('test-workflow'))
      } catch (error) {
        // 队列满了，应该抛出错误
        expect((error as Error).message).toBe('任务队列已满')
      }
    }

    // [T616 语义对齐] 旧断言「成功数 ≤ 3」与构造参数自相矛盾、且不符现行实现，
    // 故更新。源码依据（src/lib/workflow/scheduler.ts）：
    //   - taskQueueSize 是「等待队列」长度上限，不是总 accepted 上限：
    //     triggerWorkflow 仅在 taskQueue.length >= taskQueueSize 时抛「任务队列已满」
    //     （:186-188），成功入队后立刻同步 processQueue()（:190 push → :194 调用）；
    //   - processQueue() 从队头 shift 取走任务执行（:383），并以 runningTasks.size
    //     对照 maxConcurrentTasks 做并发上限守卫（:378）。因此一旦有空闲并发槽位，
    //     任务立刻出队进入 RUNNING，这个「已接受」任务不占 taskQueue 长度。
    //   - 本用例 maxConcurrentTasks=1：首个触发即出队执行（不占队列长度），
    //     随后队列最多容纳 3 个等待任务，第 5 次触发起队列已满（>=3）抛错，
    //     故 accepted 总数 = 1（运行中）+ 3（等待）= 4（实测 4）。
    // 旧断言把 taskQueueSize=3 误当成 accepted 总量上限，与其上方注释
    // 「队列大小为 3」口径不一致（注释说的是等待队列，断言数的是总量）。
    const successfulTasks = await Promise.allSettled(tasks)
    const successCount = successfulTasks.filter(r => r.status === 'fulfilled').length

    // accepted = maxConcurrentTasks(1，立即出队执行) + taskQueueSize(3，等待队列) = 4
    expect(successCount).toBe(4)
  })
})
