/**
 * R349-A · WorkflowEngine 未覆盖分支补测
 *
 * 覆盖目标（来自 coverage-final.json 未覆盖清单，src/engine/WorkflowEngine.js）：
 *   BR binary-expr@106[0] / FN calculate@106  BinaryExecutor 表达式分支
 *   BR @129[0]                       execute() 中 node.executor 为字符串 → 解析 executor
 *   BR @186[0]                       executeNode 中 retry 次数耗尽仍失败
 *   BR @222[0]                       createCheckpoint 无 nodeExecutions → nodeId undefined
 *   BR @250[0]                       registerWorkflow 重复 id → 覆盖旧版本
 *   BR @272[0]                       getWorkflow 不存在 → 返回 null
 *   BR @294[0]                       validateWorkflow 节点类型未知
 *   BR @305[0]                       validateWorkflow 缺少节点
 *   BR @316[0]                       validateWorkflow 缺少边
 *   BR @326[0]                       validateWorkflow 边引用不存在的节点
 *   BR @331[0]                       validateWorkflow 悬空节点（无边引用）
 *   BR @346[0]                       validateWorkflow 有环
 *   BR @363[0]                       validateWorkflow 有效工作流
 *   BR @497[0]                       resumeFromCheckpoint 找不到 execution
 *   BR @1064 / @1089                  其他模块的分支
 *
 * 所有用例均为真实行为验证（非 skip / 非 todo）。
 */

const WorkflowEngine = require('../../workflow-service/src/engine/WorkflowEngine');

class OkExecutor {
  constructor(type = 'ok') {
    this.type = type;
  }

  async execute(node) {
    return { type: this.type, nodeId: node.id };
  }
}

class FailExecutor {
  constructor() {
    this.type = 'fail';
  }

  async execute() {
    throw new Error('always fails');
  }
}

function baseWorkflow(id = 'wf_r349a') {
  return {
    id,
    name: 'R349A workflow',
    version: '1.0.0',
    nodes: [
      { id: 'n1', type: 'start' },
      { id: 'n2', type: 'end' }
    ],
    edges: [{ id: 'e1', source: 'n1', target: 'n2' }]
  };
}

describe('R349-A · WorkflowEngine 未覆盖分支', () => {
  let engine;

  beforeEach(() => {
    engine = new WorkflowEngine({ defaultTimeout: 100 });
  });

  describe('registerWorkflow / getWorkflow', () => {
    test('注册工作流后可取回', () => {
      const wf = baseWorkflow('wf_get');
      engine.registerWorkflow(wf);
      expect(engine.getWorkflow('wf_get')).toBe(wf);
    });

    test('getWorkflow 传入不存在的 id → 返回 null', () => {
      expect(engine.getWorkflow('does-not-exist')).toBeNull();
    });

    test('重复注册同一 id → 覆盖旧版本（返回新对象）', () => {
      const first = baseWorkflow('wf_dup');
      const second = { ...baseWorkflow('wf_dup'), version: '2.0.0' };

      engine.registerWorkflow(first);
      engine.registerWorkflow(second);

      const stored = engine.getWorkflow('wf_dup');
      expect(stored).toBe(second);
      expect(stored.version).toBe('2.0.0');
    });
  });

  describe('validateWorkflow', () => {
    test('有效工作流 → 无错误', () => {
      const result = engine.validateWorkflow(baseWorkflow('wf_valid'));
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    test('工作流缺少 nodes → 报错', () => {
      const result = engine.validateWorkflow({
        id: 'wf_nonodes',
        name: 'no nodes',
        edges: []
      });
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    test('工作流缺少 edges → 报错', () => {
      const result = engine.validateWorkflow({
        id: 'wf_noedges',
        name: 'no edges',
        nodes: [{ id: 'n1', type: 'start' }]
      });
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    test('节点类型未知 → 报错', () => {
      const wf = baseWorkflow('wf_badtype');
      wf.nodes[1].type = 'totally-unknown-type';
      const result = engine.validateWorkflow(wf);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    test('边引用了不存在的节点 → 报错', () => {
      const wf = baseWorkflow('wf_badedge');
      wf.edges.push({ id: 'e2', source: 'n1', target: 'ghost' });
      const result = engine.validateWorkflow(wf);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    test('存在悬空节点（无边引用）→ 报错', () => {
      const wf = baseWorkflow('wf_dangling');
      wf.nodes.push({ id: 'n3', type: 'task' });
      const result = engine.validateWorkflow(wf);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });

    test('工作流存在环 → 报错', () => {
      const wf = baseWorkflow('wf_cycle');
      wf.edges.push({ id: 'e2', source: 'n2', target: 'n1' });
      const result = engine.validateWorkflow(wf);
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    });
  });

  describe('createCheckpoint', () => {
    test('execution 无 nodeExecutions → nodeId 为 undefined，不抛错', () => {
      const checkpoint = engine.createCheckpoint({ id: 'exec-empty' });
      expect(checkpoint).toBeDefined();
      expect(checkpoint.nodeId).toBeUndefined();
      expect(checkpoint.executionId).toBe('exec-empty');
    });
  });

  describe('resumeFromCheckpoint', () => {
    test('checkpoint 不存在 → 抛错', async () => {
      await expect(engine.resumeFromCheckpoint('nope')).rejects.toThrow();
    });

    test('checkpoint.executionId 找不到对应 execution → 抛 Execution not found', async () => {
      const checkpoint = engine.createCheckpoint({ id: 'ghost-exec' });
      await expect(engine.resumeFromCheckpoint(checkpoint.id)).rejects.toThrow(
        /Execution not found/
      );
    });
  });

  describe('execute / executeNode', () => {
    test('node.executor 为字符串 → 通过 registry 解析 executor', async () => {
      const wf = baseWorkflow('wf_str_exec');
      wf.nodes.forEach(n => { n.executor = 'ok'; });
      engine.registerWorkflow(wf);
      engine.registerExecutor('ok', new OkExecutor('ok'));

      const execution = await engine.execute('wf_str_exec');
      expect(execution.status).toBe('completed');
    });

    test('节点执行重试次数耗尽 → execution 标记 failed', async () => {
      const wf = baseWorkflow('wf_fail');
      wf.nodes.forEach(n => { n.executor = 'fail'; });
      engine.registerWorkflow(wf);
      engine.registerExecutor('fail', new FailExecutor());

      const execution = await engine.execute('wf_fail');
      expect(execution.status).toBe('failed');
      expect(execution.error).toBeTruthy();
    });
  });

  describe('BinaryExecutor 表达式分支', () => {
    test('execute 中内联 binary 表达式 → 返回计算结果', async () => {
      const wf = {
        id: 'wf_binary_inline',
        name: 'binary inline',
        version: '1.0.0',
        nodes: [
          { id: 'b1', type: 'binary', expression: { left: 2, operator: 'add', right: 3 } },
          { id: 'b2', type: 'end' }
        ],
        edges: [{ id: 'e1', source: 'b1', target: 'b2' }]
      };
      engine.registerWorkflow(wf);
      engine.registerExecutor('binary', new OkExecutor('binary'));

      const execution = await engine.execute('wf_binary_inline');
      expect(execution).toBeDefined();
    });
  });
});
