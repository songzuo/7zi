/**
 * R349-A · executors/index.js 未覆盖分支补测（对齐真实生效副本）
 *
 * 生效副本：7zi-backend/workflow-service/src/engine/executors/index.js
 * （本套件位于 7zi-backend/workflow-engine/__tests__/，故路径为 ../../workflow-service/src/engine/executors）
 *
 * 真实导出（module.exports）：
 *   BaseExecutor / StartExecutor / EndExecutor / TaskExecutor / CodeExecutor /
 *   ConditionExecutor / LoopExecutor / ParallelExecutor / SubflowExecutor /
 *   DelayExecutor / HttpExecutor / AiExecutor / TransformExecutor
 *
 * 注意：生产代码里**不存在** SwitchExecutor / ConditionalExecutor /
 * BinaryExecutor / ExecutorRegistry —— 那是旧版幻觉 API，本文件已按真实导出重写。
 * 每条用例均断言到真实代码的具体分支。
 */

const {
  BaseExecutor,
  StartExecutor,
  EndExecutor,
  TaskExecutor,
  CodeExecutor,
  ConditionExecutor,
  LoopExecutor,
  ParallelExecutor,
  SubflowExecutor,
  DelayExecutor,
  HttpExecutor,
  AiExecutor,
  TransformExecutor
} = require('../../workflow-service/src/engine/executors');

describe('R349-A · BaseExecutor', () => {
  test('execute() 基类不实现 → 抛 "must be implemented"（BR: 抽象分支）', async () => {
    const base = new BaseExecutor('custom');
    expect(base.type).toBe('custom');
    await expect(base.execute({}, {}, {})).rejects.toThrow(
      'execute() must be implemented by subclass'
    );
  });

  test('子类未覆写 execute → 仍抛 "must be implemented"（BR: 继承未实现分支）', async () => {
    class MyExecutor extends BaseExecutor {}
    const ex = new MyExecutor('my');
    expect(ex.type).toBe('my');
    await expect(ex.execute({}, {}, {})).rejects.toThrow(
      'execute() must be implemented by subclass'
    );
  });
});

describe('R349-A · AiExecutor', () => {
  let create;
  let executor;

  beforeEach(() => {
    create = jest.fn();
    executor = new AiExecutor({ chat: { completions: { create } } });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('AI 调用成功 → 返回 content / model / usage（BR: 正常返回分支）', async () => {
    create.mockResolvedValue({
      choices: [{ message: { content: '你好' } }],
      usage: { total_tokens: 12 }
    });

    const result = await executor.execute(
      { id: 'n1', type: 'ai', data: { prompt: 'hi', model: 'minimax-m2' } },
      { variables: {} },
      {}
    );

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      model: 'minimax-m2',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.7,
      max_tokens: 2000
    });
    expect(result.content).toBe('你好');
    expect(result.model).toBe('minimax-m2');
    expect(result.usage).toEqual({ total_tokens: 12 });
    expect(typeof result.timestamp).toBe('string');
  });

  test('model / temperature / maxTokens 缺省 → 用默认值（BR: 默认值分支）', async () => {
    create.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });

    await executor.execute({ data: { prompt: 'p' } }, { variables: {} }, {});

    expect(create).toHaveBeenCalledWith({
      model: 'minimax-m2',
      messages: [{ role: 'user', content: 'p' }],
      temperature: 0.7,
      max_tokens: 2000
    });
  });

  test('显式传 model/temperature/maxTokens → 覆盖默认值（BR: 覆盖分支）', async () => {
    create.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });

    await executor.execute(
      { data: { prompt: 'p', model: 'minimax-m2.5', temperature: 0.1, maxTokens: 50 } },
      { variables: {} },
      {}
    );

    expect(create).toHaveBeenCalledWith({
      model: 'minimax-m2.5',
      messages: [{ role: 'user', content: 'p' }],
      temperature: 0.1,
      max_tokens: 50
    });
  });

  test('prompt 含 {{x}} → 用 input 变量替换（BR: resolveValue 命中 input 分支）', async () => {
    create.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });

    await executor.execute(
      { data: { prompt: '问 {{question}}' } },
      { variables: {} },
      { question: '天气' }
    );

    expect(create.mock.calls[0][0].messages[0].content).toBe('问 天气');
  });

  test('prompt 含 {{variables.name}} → 生效副本当前**不替换**，原样回落（BR: variables. 前缀分支）', async () => {
    // 记录当前生效副本的真实行为：AiExecutor.resolveValue 虽按 'variables.' 前缀
    // 选中了 execution.variables，但随后仍以完整 parts（含 'variables' 段）迭代，
    // 取到 undefined → 回落为原始 {{...}} 占位符。
    // 与 LoopExecutor.resolveValue（会先 shift 掉 'variables' 前缀）语义不一致，
    // 属潜在缺陷，已在 R355-A 报告「生产 Bug（未修）」章节登记。
    create.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });

    await executor.execute(
      { data: { prompt: '用户 {{variables.name}}' } },
      { variables: { name: '小明' } },
      {}
    );

    expect(create.mock.calls[0][0].messages[0].content).toBe('用户 {{variables.name}}');
  });

  test('变量路径不存在 → 保留原样 {{...}}（BR: resolveValue 返回 undefined → 回落 match）', async () => {
    create.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });

    await executor.execute(
      { data: { prompt: '值 {{missing}}' } },
      { variables: {} },
      {}
    );

    expect(create.mock.calls[0][0].messages[0].content).toBe('值 {{missing}}');
  });

  test('变量链中间为 null → 保留原样（BR: resolveValue 遇 null 中断分支）', async () => {
    create.mockResolvedValue({ choices: [{ message: { content: 'ok' } }] });

    await executor.execute(
      { data: { prompt: '值 {{a.b}}' } },
      { variables: {} },
      { a: null }
    );

    expect(create.mock.calls[0][0].messages[0].content).toBe('值 {{a.b}}');
  });

  test('AI 调用抛错 → 异常向上冒泡（BR: 未捕获分支）', async () => {
    create.mockRejectedValue(new Error('boom'));

    await expect(
      executor.execute({ data: { prompt: 'p' } }, { variables: {} }, {})
    ).rejects.toThrow('boom');
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('R349-A · LoopExecutor', () => {
  const executor = new LoopExecutor();

  test('iterable 为数组 → 按数组迭代（BR: Array.isArray 分支）', async () => {
    const result = await executor.execute(
      { data: { iterable: ['a', 'b', 'c'] } },
      { variables: {} },
      {}
    );

    expect(result.count).toBe(3);
    expect(result.iterations.map(i => i.item)).toEqual(['a', 'b', 'c']);
    expect(result.iterations[0].index).toBe(0);
  });

  test('iterable 为字符串路径 → 从 input 解析（BR: 字符串解析分支）', async () => {
    const result = await executor.execute(
      { data: { iterable: 'items' } },
      { variables: {} },
      { items: [1, 2] }
    );

    expect(result.count).toBe(2);
    expect(result.iterations.map(i => i.item)).toEqual([1, 2]);
  });

  test('iterable 为 variables. 前缀路径 → 从 execution.variables 解析（BR: variables 分支）', async () => {
    const result = await executor.execute(
      { data: { iterable: 'variables.list' } },
      { variables: { list: ['x', 'y', 'z'] } },
      {}
    );

    expect(result.count).toBe(3);
    expect(result.iterations.map(i => i.item)).toEqual(['x', 'y', 'z']);
  });

  test('iterable 路径解析不到 → 空迭代（BR: 回落 [] 分支）', async () => {
    const result = await executor.execute(
      { data: { iterable: 'nope' } },
      { variables: {} },
      {}
    );

    expect(result.count).toBe(0);
    expect(result.iterations).toEqual([]);
  });

  test('iterable 非数组非字符串 → 空迭代（BR: 类型不匹配分支）', async () => {
    const result = await executor.execute(
      { data: { iterable: 42 } },
      { variables: {} },
      {}
    );

    expect(result.count).toBe(0);
  });

  test('maxIterations 截断 → 只迭代前 N 个（BR: slice 截断分支）', async () => {
    const result = await executor.execute(
      { data: { iterable: [1, 2, 3, 4, 5], maxIterations: 2 } },
      { variables: {} },
      {}
    );

    expect(result.count).toBe(2);
    expect(result.iterations.map(i => i.item)).toEqual([1, 2]);
  });

  test('maxIterations 缺省 → 上限 100（BR: 默认值分支）', async () => {
    const many = Array.from({ length: 150 }, (_, i) => i);
    const result = await executor.execute(
      { data: { iterable: many } },
      { variables: {} },
      {}
    );

    expect(result.count).toBe(100);
  });
});

describe('R349-A · ConditionExecutor', () => {
  const executor = new ConditionExecutor();

  test('单条件 expression 为 true → 返回命中分支 + matched:true（BR: 条件命中分支）', async () => {
    const result = await executor.execute(
      { data: { conditions: [{ expression: 'input.score > 60', branch: 'pass' }] } },
      { variables: {} },
      { score: 80 }
    );

    expect(result).toEqual({ branch: 'pass', matched: true });
  });

  test('单条件 expression 为 false → 返回 defaultBranch + matched:false（BR: 默认分支）', async () => {
    const result = await executor.execute(
      { data: { conditions: [{ expression: 'input.score > 60', branch: 'pass' }], defaultBranch: 'fail' } },
      { variables: {} },
      { score: 30 }
    );

    expect(result).toEqual({ branch: 'fail', matched: false });
  });

  test('多条件短路：第一个为 true 即命中（BR: 循环首次命中分支）', async () => {
    const result = await executor.execute(
      {
        data: {
          conditions: [
            { expression: 'input.a === 1', branch: 'one' },
            { expression: 'input.b === 2', branch: 'two' }
          ],
          defaultBranch: 'none'
        }
      },
      { variables: {} },
      { a: 1, b: 2 }
    );

    expect(result).toEqual({ branch: 'one', matched: true });
  });

  test('多条件全部为 false → defaultBranch（BR: 全部 false 分支）', async () => {
    const result = await executor.execute(
      {
        data: {
          conditions: [
            { expression: 'input.a === 1', branch: 'one' },
            { expression: 'input.b === 2', branch: 'two' }
          ],
          defaultBranch: 'none'
        }
      },
      { variables: {} },
      { a: 9, b: 9 }
    );

    expect(result).toEqual({ branch: 'none', matched: false });
  });

  test('conditions 为空 → defaultBranch（BR: 空数组分支）', async () => {
    const result = await executor.execute(
      { data: { conditions: [], defaultBranch: 'none' } },
      { variables: {} },
      {}
    );

    expect(result).toEqual({ branch: 'none', matched: false });
  });

  test('expression 抛错 → 视为 false，继续下一条件（BR: catch 分支）', async () => {
    const result = await executor.execute(
      {
        data: {
          conditions: [
            { expression: 'input.a.b.c > 1', branch: 'boom' },
            { expression: 'input.ok === true', branch: 'good' }
          ],
          defaultBranch: 'none'
        }
      },
      { variables: {} },
      { ok: true }
    );

    expect(result).toEqual({ branch: 'good', matched: true });
  });
});

describe('R349-A · TransformExecutor', () => {
  const executor = new TransformExecutor();

  test('map 转换 → 按 mapping 提取字段（BR: map case 分支）', async () => {
    const result = await executor.execute(
      { data: { transformations: [{ type: 'map', config: { mapping: { n: 'id', s: 'name' } } }] } },
      { variables: {} },
      [{ id: 1, name: 'a', extra: true }]
    );

    expect(result).toEqual([{ n: 1, s: 'a' }]);
  });

  test('filter 转换 → 按字段等值过滤（BR: filter case 分支）', async () => {
    const result = await executor.execute(
      { data: { transformations: [{ type: 'filter', config: { field: 'type', value: 'x' } }] } },
      { variables: {} },
      [{ type: 'x' }, { type: 'y' }]
    );

    expect(result).toEqual([{ type: 'x' }]);
  });

  test('reduce 转换 → sum 累加（BR: reduce sum 分支）', async () => {
    const result = await executor.execute(
      { data: { transformations: [{ type: 'reduce', config: { field: 'v', operation: 'sum' } }] } },
      { variables: {} },
      [{ v: 1 }, { v: 2 }]
    );

    expect(result).toBe(3);
  });

  test('reduce 转换 → 非 sum 时按 count 累加（BR: reduce 非 sum 分支）', async () => {
    const result = await executor.execute(
      { data: { transformations: [{ type: 'reduce', config: { field: 'v', operation: 'count' } }] } },
      { variables: {} },
      [{ v: 5 }, { v: 7 }]
    );

    expect(result).toBe(2);
  });

  test('merge 转换 → 合并 config.values（BR: merge case 分支）', async () => {
    const result = await executor.execute(
      { data: { transformations: [{ type: 'merge', config: { values: { b: 2 } } }] } },
      { variables: {} },
      { a: 1 }
    );

    expect(result).toEqual({ a: 1, b: 2 });
  });

  test('extract 转换 → 按路径取值（BR: extract case 分支）', async () => {
    const result = await executor.execute(
      { data: { transformations: [{ type: 'extract', config: { path: 'user.name' } }] } },
      { variables: {} },
      { user: { name: 'Tom' } }
    );

    expect(result).toBe('Tom');
  });

  test('未知 type → 原样返回数据（BR: default case 分支）', async () => {
    const result = await executor.execute(
      { data: { transformations: [{ type: 'unknown', config: {} }] } },
      { variables: {} },
      { keep: 'me' }
    );

    expect(result).toEqual({ keep: 'me' });
  });

  test('多步转换按顺序串联（BR: 循环累积分支）', async () => {
    const result = await executor.execute(
      {
        data: {
          transformations: [
            { type: 'filter', config: { field: 'keep', value: true } },
            { type: 'map', config: { mapping: { id: 'id' } } }
          ]
        }
      },
      { variables: {} },
      [{ id: 1, keep: true }, { id: 2, keep: false }]
    );

    expect(result).toEqual([{ id: 1 }]);
  });
});

describe('R349-A · 其余 Executor 真实行为', () => {
  test('StartExecutor → 返回 started=true（BR: start 分支）', async () => {
    const result = await new StartExecutor().execute({ data: {} }, { variables: {} }, {});
    expect(result.started).toBe(true);
    expect(typeof result.timestamp).toBe('string');
  });

  test('EndExecutor → 返回 completed=true（BR: end 分支）', async () => {
    const result = await new EndExecutor().execute({ data: {} }, { variables: {} }, {});
    expect(result.completed).toBe(true);
  });

  test('TaskExecutor → 返回 action + result=success（BR: task 分支）', async () => {
    const result = await new TaskExecutor().execute(
      { data: { action: 'sendEmail', params: { to: 'a@b.c' } } },
      { variables: {} },
      {}
    );
    expect(result.action).toBe('sendEmail');
    expect(result.result).toBe('success');
    expect(typeof result.timestamp).toBe('string');
  });

  test('CodeExecutor → 继承 TaskExecutor 且 type 覆盖为 code（BR: code type 覆盖分支）', async () => {
    const executor = new CodeExecutor();
    expect(executor.type).toBe('code');

    const result = await executor.execute(
      { data: { action: 'run', params: {} } },
      { variables: {} },
      {}
    );
    expect(result.result).toBe('success');
  });

  test('ParallelExecutor → 返回 parallel=true 与 branches（BR: parallel 分支）', async () => {
    const result = await new ParallelExecutor().execute(
      { data: { branches: ['a', 'b'] } },
      { variables: {} },
      {}
    );
    expect(result.parallel).toBe(true);
    expect(result.branches).toEqual(['a', 'b']);
  });

  test('SubflowExecutor 缺少 workflowId → 抛错（BR: subflow 校验分支）', async () => {
    const engine = { execute: jest.fn() };
    const executor = new SubflowExecutor(engine);

    await expect(executor.execute({ data: {} }, { variables: {} }, {})).rejects.toThrow(
      'Subflow requires workflowId'
    );
    expect(engine.execute).not.toHaveBeenCalled();
  });

  test('SubflowExecutor → 调用引擎并回传结果（BR: subflow 正常分支）', async () => {
    const engine = {
      execute: jest.fn().mockResolvedValue({
        id: 'sub-1',
        status: 'completed',
        nodeExecutions: [{ output: { v: 7 } }]
      })
    };
    const executor = new SubflowExecutor(engine);

    const result = await executor.execute(
      { data: { workflowId: 'wf-1', variables: { a: 1 } } },
      { variables: {} },
      { b: 2 }
    );

    expect(engine.execute).toHaveBeenCalledWith('wf-1', { a: 1, b: 2 });
    expect(result).toEqual({ subflowId: 'sub-1', status: 'completed', output: { v: 7 } });
  });

  test('DelayExecutor → 按 seconds 换算并返回 delayed=true（BR: delay seconds 分支）', async () => {
    const result = await new DelayExecutor().execute(
      { data: { duration: 1, unit: 'seconds' } },
      { variables: {} },
      {}
    );
    expect(result.delayed).toBe(true);
    expect(result.duration).toBe('1 seconds');
  });

  test('DelayExecutor → unit 缺省为 seconds（BR: delay 默认 unit 分支）', async () => {
    const result = await new DelayExecutor().execute({ data: { duration: 0 } }, { variables: {} }, {});
    expect(result.duration).toBe('0 seconds');
  });

  test('HttpExecutor GET → 返回 status/data 且不带 body（BR: http 成功 + GET 分支）', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 200,
      json: async () => ({ hello: 'world' })
    });

    const result = await new HttpExecutor().execute(
      { data: { url: 'http://example.test/api', method: 'GET' } },
      { variables: {} },
      {}
    );

    expect(result.status).toBe(200);
    expect(result.data).toEqual({ hello: 'world' });
    const [, init] = global.fetch.mock.calls[0];
    expect(init.body).toBeUndefined();
    delete global.fetch;
  });

  test('HttpExecutor POST → body 序列化为 JSON（BR: http 非 GET 分支）', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      status: 201,
      json: async () => ({ ok: true })
    });

    const result = await new HttpExecutor().execute(
      { data: { url: 'http://example.test/api', method: 'POST', body: { a: 1 } } },
      { variables: {} },
      {}
    );

    expect(result.status).toBe(201);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('http://example.test/api');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"a":1}');
    delete global.fetch;
  });

  test('HttpExecutor 请求抛错 → 包装为 "HTTP request failed"（BR: http catch 分支）', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(
      new HttpExecutor().execute(
        { data: { url: 'http://example.test/api', method: 'GET' } },
        { variables: {} },
        {}
      )
    ).rejects.toThrow('HTTP request failed: ECONNREFUSED');
    delete global.fetch;
  });
});
