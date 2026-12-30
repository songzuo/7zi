/**
 * R350-A 回归测试：createCheckpoint() 必须写入 executionId。
 *
 * 缺陷（修复前）：
 *   createCheckpoint() 写入 this.checkpoints 的 checkpoint 对象不带 executionId，
 *   而 resumeFromCheckpoint(checkpointId) 依赖 this.executions.get(checkpoint.executionId)
 *   找回 execution；executionId 为 undefined 时抛 "Execution not found: undefined"。
 *
 * 红→绿：先写本测试（红），再修 WorkflowEngine.js（绿）。
 */
const WorkflowEngine = require('../src/engine/WorkflowEngine')

const WORKFLOW = (id) => ({
  id,
  name: 'Test Workflow',
  version: '1.0.0',
  nodes: [
    { id: 'start_1', type: 'start', name: 'Start', position: { x: 0, y: 0 } },
    { id: 'task_1', type: 'task', name: 'Do Something', position: { x: 100, y: 0 }, data: { action: 'test', params: {} } },
    { id: 'end_1', type: 'end', name: 'End', position: { x: 200, y: 0 } },
  ],
  edges: [
    { id: 'e1', source: 'start_1', target: 'task_1' },
    { id: 'e2', source: 'task_1', target: 'end_1' },
  ],
})

function makeEngine() {
  const engine = new WorkflowEngine({
    maxParallelTasks: 10,
    checkpointInterval: 5000,
    defaultTimeout: 3600,
  })
  engine.registerExecutor('start', { type: 'start', execute: async () => ({ started: true }) })
  engine.registerExecutor('task', { type: 'task', execute: async () => ({ result: 'ok' }) })
  engine.registerExecutor('end', { type: 'end', execute: async () => ({ completed: true }) })
  return engine
}

describe('R350-A WorkflowEngine.createCheckpoint 写入 executionId', () => {
  let engine

  beforeEach(() => {
    engine = makeEngine()
  })

  afterEach(() => {
    engine.removeAllListeners()
  })

  test('checkpoint 记录里带 executionId，且等于 execution.id', async () => {
    const workflowId = 'wf-r350a-1'
    engine.registerWorkflow(WORKFLOW(workflowId))

    const execution = await engine.execute(workflowId)
    const checkpoint = engine.createCheckpoint(execution)

    expect(checkpoint).toBeDefined()
    expect(checkpoint.executionId).toBe(execution.id)
    expect(engine.checkpoints.get(checkpoint.id)).toBe(checkpoint)
  })

  test('resumeFromCheckpoint 能用 checkpoint.executionId 找回 execution（修复前抛 Execution not found: undefined）', async () => {
    const workflowId = 'wf-r350a-2'
    engine.registerWorkflow(WORKFLOW(workflowId))

    const execution = await engine.execute(workflowId)
    const cp = engine.createCheckpoint(execution)

    expect(cp.executionId).toBe(execution.id)
    expect(engine.executions.has(cp.executionId)).toBe(true)

    const resumed = await engine.resumeFromCheckpoint(cp.id)
    expect(resumed.id).toBe(execution.id)
    expect(engine.executions.has(resumed.id)).toBe(true)
  })

  test('不同执行实例的 checkpoint 各自携带自己的 executionId，不互相覆盖', async () => {
    engine.registerWorkflow(WORKFLOW('wf-r350a-3a'))
    engine.registerWorkflow(WORKFLOW('wf-r350a-3b'))

    const execA = await engine.execute('wf-r350a-3a')
    const execB = await engine.execute('wf-r350a-3b')

    expect(execA.id).not.toBe(execB.id)

    const cpA = engine.createCheckpoint(execA)
    const cpB = engine.createCheckpoint(execB)

    expect(cpA.executionId).toBe(execA.id)
    expect(cpB.executionId).toBe(execB.id)
    expect(engine.checkpoints.get(cpA.id).executionId).toBe(execA.id)
    expect(engine.checkpoints.get(cpB.id).executionId).toBe(execB.id)
  })

  test('executionId 缺失时 resumeFromCheckpoint 报 Execution not found（缺陷现场）', async () => {
    const workflowId = 'wf-r350a-4'
    engine.registerWorkflow(WORKFLOW(workflowId))

    const execution = await engine.execute(workflowId)
    const cp = engine.createCheckpoint(execution)

    const brokenCheckpoint = {
      id: cp.id,
      executionId: undefined,
      timestamp: cp.timestamp,
      nodeId: cp.nodeId,
      state: cp.state,
    }
    engine.checkpoints.set(brokenCheckpoint.id, brokenCheckpoint)

    await expect(engine.resumeFromCheckpoint(brokenCheckpoint.id))
      .rejects.toThrow(/Execution not found: undefined/)
  })
})