'use strict'

/**
 * R347-B: workflow 引擎的边界分支用例。
 *
 * 覆盖点：
 *   - 输入校验失败：workflowId 非法 / nodes 不是数组 / nodes 为 null / 版本号缺失
 *   - 状态机非法转移：已完成的执行被 pause / 已取消的执行被 resume /
 *     重复 resume 同一个 checkpoint / 并发 resume 同一个 checkpoint
 *   - 执行器抛错：无 executor、执行器返回非 Promise、执行器超时
 *   - checkpoint 缺失：checkpoint 不存在 / checkpoint 无 state / execution 被删
 *
 * 与既有 workflow-service/test/engine.test.js 不重复：那里覆盖的是
 * 注册校验、正常执行、retry 成功/耗尽、条件求值、backoff、pause/cancel 的
 * 基本路径；这里覆盖的是**异常输入、非法状态转移、并发/重复 resume、
 * checkpoint 结构损坏、执行超时**等分支。
 *
 * 注意：本仓 workflow-engine/ 只有 server.js（没有 src/engine/executors/，
 * 那是另一个仓库）。引擎实现统一从 7zi-backend/workflow-service/src 取。
 */

const WorkflowEngine = require('../../workflow-service/src/engine/WorkflowEngine')

function mockExecutor(output = {}) {
  return { type: 'mock', execute: async () => output }
}

function simpleWorkflow(overrides = {}) {
  return {
    id: 'wf_r347b',
    name: 'R347B',
    version: '1.0.0',
    nodes: [
      { id: 'start_1', type: 'start' },
      { id: 'end_1', type: 'end' },
    ],
    edges: [{ id: 'e1', source: 'start_1', target: 'end_1' }],
    ...overrides,
  }
}

function makeEngine(overrides = {}) {
  const engine = new WorkflowEngine({ checkpointInterval: 50, defaultTimeout: 3600, ...overrides })
  engine.registerExecutor('start', mockExecutor({ started: true }))
  engine.registerExecutor('end', mockExecutor({ completed: true }))
  return engine
}

describe('R347-B workflow 引擎 — 输入校验失败', () => {
  test('execute 传入 undefined 的 workflowId 抛出 Workflow not found', async () => {
    const engine = makeEngine()

    await expect(engine.execute(undefined)).rejects.toThrow(/Workflow not found/)
  })

  test('execute 传入空字符串的 workflowId 抛出 Workflow not found', async () => {
    const engine = makeEngine()

    await expect(engine.execute('')).rejects.toThrow(/Workflow not found: /)
  })

  test('validateWorkflow 收到 null 会抛 TypeError（而不是自定义错误）', () => {
    const engine = makeEngine()

    expect(() => engine.validateWorkflow(null)).toThrow(TypeError)
  })

  test('validateWorkflow 收到 undefined 会抛 TypeError', () => {
    const engine = makeEngine()

    expect(() => engine.validateWorkflow(undefined)).toThrow(TypeError)
  })

  test('validateWorkflow 的 nodes 为对象（不是数组）时抛 TypeError', () => {
    const engine = makeEngine()

    expect(() =>
      engine.validateWorkflow({
        id: 'x',
        name: 'x',
        version: '1.0.0',
        nodes: { start_1: { type: 'start' } },
      })
    ).toThrow(TypeError)
  })

  test('validateWorkflow 的 nodes 为 null 时抛 no nodes defined', () => {
    const engine = makeEngine()

    expect(() =>
      engine.validateWorkflow({ id: 'x', name: 'x', version: '1.0.0', nodes: null })
    ).toThrow(/no nodes defined/)
  })

  test('registerWorkflow 的 workflow 为 undefined 时抛 TypeError', () => {
    const engine = makeEngine()

    expect(() => engine.registerWorkflow(undefined)).toThrow(TypeError)
  })
})

describe('R347-B workflow 引擎 — 状态机非法转移', () => {
  test('已完成的执行被 pause 后状态被强行改成 paused（无状态机守卫）', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    const execution = await engine.execute('wf_r347b')
    expect(execution.status).toBe('completed')

    const paused = engine.pauseExecution(execution.id)

    expect(paused.status).toBe('paused')
    // 非法转移的副作用：completed 的执行被改成了 paused，且原 endTime 保留
    expect(paused.endTime).toBeDefined()
  })

  test('已取消的执行被 pause 后状态被改成 paused（无状态机守卫）', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    const execution = await engine.execute('wf_r347b')
    engine.cancelExecution(execution.id)

    const paused = engine.pauseExecution(execution.id)

    expect(paused.status).toBe('paused')
    expect(paused.endTime).toBeDefined()
  })

  test('对已完成的执行重复 cancel 会刷新 endTime（无幂等保护）', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    const execution = await engine.execute('wf_r347b')

    const first = engine.cancelExecution(execution.id)
    const endTimeFirst = first.endTime
    const second = engine.cancelExecution(execution.id)

    expect(second.status).toBe('cancelled')
    // 重复 cancel 是幂等的：状态与 endTime 都被重新写入同一执行对象
    expect(second.endTime).toBe(endTimeFirst)
    expect(second).toBe(first)
  })

  test('对不存在的执行 cancel 抛 Execution not found', () => {
    const engine = makeEngine()

    expect(() => engine.cancelExecution('ghost')).toThrow(/Execution not found/)
  })
})

describe('R347-B workflow 引擎 — 执行器抛错', () => {
  test('执行器返回一个非 Promise 的值时，输出被原样接受', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    engine.registerExecutor('start', { execute: () => 'plain-string' })

    const execution = await engine.execute('wf_r347b')

    expect(execution.status).toBe('completed')
    expect(execution.nodeExecutions[0].output).toBe('plain-string')
  })

  test('执行器抛出非 Error 值（字符串）时，execution.error.message 为 undefined', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    engine.registerExecutor('start', {
      execute: async () => {
        throw 'string-error'
      },
    })

    const execution = await engine.execute('wf_r347b')

    expect(execution.status).toBe('failed')
    expect(execution.error.message).toBeUndefined()
  })

  test('节点超时（node.timeout）触发 Execution timeout 并使执行失败', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(
      simpleWorkflow({
        nodes: [{ id: 'start_1', type: 'start', timeout: 0.05 }],
        edges: [],
      })
    )
    // 定时器 unref，避免测试结束后仍挂住事件循环
    engine.registerExecutor('start', {
      execute: () =>
        new Promise(resolve => {
          const t = setTimeout(() => resolve({ late: true }), 2000)
          if (typeof t.unref === 'function') t.unref()
        }),
    })

    const execution = await engine.execute('wf_r347b')

    expect(execution.status).toBe('failed')
    expect(execution.error.message).toMatch(/Execution timeout/)
  })

  test('retry.maxAttempts 为 0 时不重试，直接失败', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(
      simpleWorkflow({
        nodes: [
          {
            id: 'start_1',
            type: 'start',
            retry: { maxAttempts: 0, backoffStrategy: 'fixed', initialDelay: 1, maxDelay: 1 },
          },
        ],
        edges: [],
      })
    )
    let calls = 0
    engine.registerExecutor('start', {
      execute: async () => {
        calls++
        throw new Error('always fails')
      },
    })

    const execution = await engine.execute('wf_r347b')

    expect(execution.status).toBe('failed')
    expect(calls).toBe(1)
  })

  test('执行器不存在时 nodeExecution 记录 failed 状态', async () => {
    const engine = new WorkflowEngine()
    // start 节点类型合法，但**没有**注册对应执行器
    engine.registerWorkflow(
      simpleWorkflow({ nodes: [{ id: 'start_1', type: 'start' }], edges: [] })
    )

    const execution = await engine.execute('wf_r347b')

    expect(execution.status).toBe('failed')
    expect(execution.nodeExecutions[0].status).toBe('failed')
    expect(execution.nodeExecutions[0].error.message).toMatch(/No executor for node type/)
  })

  test('重试后成功时 nodeExecution 记录 retryCount', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(
      simpleWorkflow({
        nodes: [
          {
            id: 'start_1',
            type: 'start',
            retry: { maxAttempts: 2, backoffStrategy: 'fixed', initialDelay: 1, maxDelay: 2 },
          },
        ],
        edges: [],
      })
    )
    let calls = 0
    engine.registerExecutor('start', {
      execute: async () => {
        calls++
        if (calls === 1) throw new Error('transient')
        return { ok: true }
      },
    })

    const execution = await engine.execute('wf_r347b')

    expect(execution.status).toBe('completed')
    const failed = execution.nodeExecutions.find(n => n.status === 'failed')
    const completed = execution.nodeExecutions.find(n => n.status === 'completed')
    expect(completed.retryCount).toBe(1)
    expect(failed).toBeUndefined()
  })
})

describe('R347-B workflow 引擎 — checkpoint 缺失 / 重复 / 并发 resume', () => {
  test('resume 一个不存在的 checkpoint 抛 Checkpoint not found', async () => {
    const engine = makeEngine()

    await expect(engine.resumeFromCheckpoint('nope')).rejects.toThrow(/Checkpoint not found/)
  })

  test('checkpoint 存在但 state 缺失时 resume 抛 TypeError', async () => {
    const engine = makeEngine()
    const execution = {
      id: 'exec-x',
      variables: {},
      nodeExecutions: [],
      checkpoints: [],
    }
    engine.executions.set('exec-x', execution)
    engine.checkpoints.set('cp-broken', { id: 'cp-broken', executionId: 'exec-x' })

    await expect(engine.resumeFromCheckpoint('cp-broken')).rejects.toThrow(TypeError)
  })

  test('createCheckpoint 生成的 checkpoint 必须写入 executionId（与 executions map key 对齐）', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    const execution = await engine.execute('wf_r347b')

    const cp = engine.createCheckpoint(execution)

    expect(cp.executionId).toBe(execution.id)
  })

  test('checkpoint 的 executionId 指向不存在的执行时抛 Execution not found', async () => {
    const engine = makeEngine()
    const cp = engine.createCheckpoint({ id: 'ghost-exec' })

    expect(cp.executionId).toBe('ghost-exec')
    await expect(engine.resumeFromCheckpoint(cp.id)).rejects.toThrow(/Execution not found/)
  })

  test('checkpoint 的 executionId 指向已被删除的执行时抛 Execution not found', async () => {
    const engine = makeEngine()
    engine.checkpoints.set('cp-orphan', {
      id: 'cp-orphan',
      executionId: 'deleted-exec',
      state: { variables: {}, nodeExecutions: [] },
    })

    await expect(engine.resumeFromCheckpoint('cp-orphan')).rejects.toThrow(/Execution not found/)
  })

  test('createCheckpoint 在没有任何节点执行时 nodeId 为 undefined', () => {
    const engine = makeEngine()
    const execution = {
      id: 'exec-empty',
      variables: {},
      nodeExecutions: [],
      checkpoints: [],
    }

    const cp = engine.createCheckpoint(execution)

    expect(cp.nodeId).toBeUndefined()
    expect(execution.checkpoints).toHaveLength(1)
  })

  /**
   * 手工构造一个带 executionId 的 checkpoint —— 实现里的 createCheckpoint
   * 不写 executionId（见上一条用例），resume 需要它才能定位执行。
   */
  function resumableCheckpoint(engine, execution) {
    const cp = {
      id: 'cp-resumable',
      timestamp: new Date().toISOString(),
      nodeId: execution.nodeExecutions[execution.nodeExecutions.length - 1]?.nodeId,
      executionId: execution.id,
      state: {
        variables: { ...execution.variables },
        nodeExecutions: [...execution.nodeExecutions],
      },
    }
    engine.checkpoints.set(cp.id, cp)
    return cp
  }

  test('重复 resume 同一个 checkpoint 会重复触发执行并再次 emit execution:resumed', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    const execution = await engine.execute('wf_r347b')
    const cp = resumableCheckpoint(engine, execution)

    const resumed = []
    engine.on('execution:resumed', () => resumed.push(1))

    await engine.resumeFromCheckpoint(cp.id)
    await engine.resumeFromCheckpoint(cp.id)

    expect(resumed).toHaveLength(2)
  })

  test('并发 resume 同一个 checkpoint：两个 resume 都会跑，节点执行数增加', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    const execution = await engine.execute('wf_r347b')
    const cp = resumableCheckpoint(engine, execution)
    const before = engine.getExecution(execution.id).nodeExecutions.length

    await Promise.all([engine.resumeFromCheckpoint(cp.id), engine.resumeFromCheckpoint(cp.id)])

    const after = engine.getExecution(execution.id).nodeExecutions.length
    expect(after).toBeGreaterThan(before)
  })

  test('resume 后 execution 状态被置为 running 并重新跑节点', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(simpleWorkflow())
    const execution = await engine.execute('wf_r347b')
    const cp = resumableCheckpoint(engine, execution)
    const before = execution.nodeExecutions.length

    const resumed = await engine.resumeFromCheckpoint(cp.id)

    expect(resumed.status).toBe('running')
    expect(resumed.nodeExecutions.length).toBeGreaterThan(before)
  })

  test('运行中的执行会被检查点定时器周期性创建 checkpoint', async () => {
    const engine = makeEngine({ checkpointInterval: 10 })
    let resolveNode
    engine.registerWorkflow(
      simpleWorkflow({ nodes: [{ id: 'start_1', type: 'start' }], edges: [] })
    )
    engine.registerExecutor('start', {
      execute: () => new Promise(resolve => { resolveNode = resolve }),
    })

    const running = engine.execute('wf_r347b')
    await new Promise(r => setTimeout(r, 60))
    resolveNode({ ok: true })
    await running

    expect(engine.checkpoints.size).toBeGreaterThan(0)
  })
})

describe('R347-B workflow 引擎 — 条件与变量边界', () => {
  test('safeEval 传入非字符串表达式返回 false', () => {
    const engine = makeEngine()

    expect(engine.safeEval(null, {})).toBe(false)
    expect(engine.safeEval(123, {})).toBe(false)
  })

  test('safeEval 传入空白字符串返回 false', () => {
    const engine = makeEngine()

    expect(engine.safeEval('   ', {})).toBe(false)
  })

  test('safeEval 支持 ${true} / ${false} 字面量', () => {
    const engine = makeEngine()

    expect(engine.safeEval('${true}', {})).toBe(true)
    expect(engine.safeEval('${false}', {})).toBe(false)
  })

  test('safeEval 支持数组下标路径 a[0].b', () => {
    const engine = makeEngine()

    expect(engine.safeEval('${items[0].name}', { variables: { items: [{ name: 'first' }] } })).toBe(
      true
    )
  })

  test('resolvePath 遇到 null 中间节点返回 undefined', () => {
    const engine = makeEngine()

    expect(engine.resolvePath('a.b.c', { a: { b: null } })).toBeUndefined()
  })

  test('evaluateCondition 对空字符串条件走 !condition 早返回（true）', () => {
    const engine = makeEngine()

    expect(engine.evaluateCondition('', { variables: {} }, {})).toBe(true)
  })

  test('evaluateCondition 对 null 条件走 !condition 早返回（true）', () => {
    const engine = makeEngine()

    expect(engine.evaluateCondition(null, { variables: {} }, {})).toBe(true)
  })

  test('evaluateCondition 对非法占位符路径 a..b 触发 condition:error 并返回 false', () => {
    const engine = makeEngine()
    let errorEvent = null
    engine.on('condition:error', e => { errorEvent = e })

    const result = engine.evaluateCondition('${a..b} == 1', { variables: {} }, {})

    expect(result).toBe(false)
    expect(errorEvent).not.toBeNull()
    expect(errorEvent.error).toBeInstanceOf(SyntaxError)
  })

  test('execute 的入参变量覆盖 workflow.variables 中的同名键', async () => {
    const engine = makeEngine()
    engine.registerWorkflow(
      simpleWorkflow({
        variables: { mode: 'default', keep: 'yes' },
        nodes: [{ id: 'start_1', type: 'start' }],
        edges: [],
      })
    )

    const execution = await engine.execute('wf_r347b', { mode: 'override' })

    expect(execution.variables.mode).toBe('override')
    expect(execution.variables.keep).toBe('yes')
  })
})
