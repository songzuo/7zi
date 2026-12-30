/**
 * R349-A 回归测试：断点续跑 executionId 缺陷
 *
 * 缺陷（修复前必然失败）：
 *   WorkflowEngine.createCheckpoint() 构造的 checkpoint 对象没有写入
 *   executionId 字段，而 resumeFromCheckpoint() 依赖
 *   `this.executions.get(checkpoint.executionId)` 找回执行上下文
 *   → checkpoint.executionId 恒为 undefined
 *   → resumeFromCheckpoint() 必然抛 `Execution not found: undefined`。
 *
 * 本文件中的用例在修复前必须失败（红），修复后必须通过（绿）。
 */

const WorkflowEngine = require('../../src/engine/WorkflowEngine');

class MockExecutor {
  constructor(type = 'mock', delay = 1) {
    this.type = type;
    this.delay = delay;
  }

  async execute(node) {
    await new Promise(resolve => setTimeout(resolve, this.delay));
    return { executed: node.type, nodeId: node.id };
  }
}

function buildWorkflow(id) {
  return {
    id,
    name: 'Checkpoint ExecutionId Workflow',
    version: '1.0.0',
    nodes: [
      { id: 'start', type: 'start' },
      { id: 'task', type: 'task' },
      { id: 'end', type: 'end' }
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'task' },
      { id: 'e2', source: 'task', target: 'end' }
    ]
  };
}

describe('R349-A · createCheckpoint/resumeFromCheckpoint executionId', () => {
  let engine;

  beforeEach(() => {
    engine = new WorkflowEngine({ checkpointInterval: 100, defaultTimeout: 60 });
    engine.registerExecutor('start', new MockExecutor('start'));
    engine.registerExecutor('task', new MockExecutor('task'));
    engine.registerExecutor('end', new MockExecutor('end'));
  });

  test('createCheckpoint() 必须写入 executionId，且与 executions map 的 key 一致', async () => {
    engine.registerWorkflow(buildWorkflow('wf_r349a_ckpt_id'));

    const execution = await engine.execute('wf_r349a_ckpt_id');
    const checkpoint = engine.createCheckpoint(execution);

    // 修复前：checkpoint.executionId === undefined
    expect(checkpoint.executionId).toBeDefined();
    // executions map 的 key 就是 execution.id（execute() 中两者同源）
    expect(checkpoint.executionId).toBe(execution.id);
    expect(engine.executions.has(checkpoint.executionId)).toBe(true);
  });

  test('resumeFromCheckpoint() 不得抛 "Execution not found: undefined"', async () => {
    engine.registerWorkflow(buildWorkflow('wf_r349a_resume'));

    const execution = await engine.execute('wf_r349a_resume');
    const checkpoint = engine.createCheckpoint(execution);

    await expect(engine.resumeFromCheckpoint(checkpoint.id)).resolves.toBeDefined();
  });

  test('resumeFromCheckpoint() 能恢复执行上下文并继续跑完工作流', async () => {
    engine.registerWorkflow(buildWorkflow('wf_r349a_resume_full'));

    const execution = await engine.execute('wf_r349a_resume_full');
    const checkpoint = engine.createCheckpoint(execution);

    const resumed = await engine.resumeFromCheckpoint(checkpoint.id);

    expect(resumed).toBe(execution);
    expect(resumed.status).toBe('running');
    expect(Array.isArray(resumed.nodeExecutions)).toBe(true);
  });

  test('pauseExecution() 生成的检查点同样带 executionId，可直接续跑', async () => {
    engine.registerWorkflow(buildWorkflow('wf_r349a_pause'));

    const execution = await engine.execute('wf_r349a_pause');
    const paused = engine.pauseExecution(execution.id);

    const checkpoint = paused.checkpoints[paused.checkpoints.length - 1];
    expect(checkpoint.executionId).toBe(execution.id);

    const resumed = await engine.resumeFromCheckpoint(checkpoint.id);
    expect(resumed.id).toBe(execution.id);
  });
});
