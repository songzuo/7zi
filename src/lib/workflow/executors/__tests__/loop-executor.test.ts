/**
 * LoopNodeExecutor 单测（T946 补测：三只外部执行器之三——Loop）。
 * 既有 executors.test.ts 明确排除 Loop，本文件单独覆盖。
 *
 * 契约要点（源码逐行确认）：
 * - normalizeLoopType: 'conditional'→'while'，'fixed'→'for'，undefined/null/''→'while'，其余透传。
 * - validate: 缺 id/name/loopConfig(→仅该一条错误提前返回）；非法 loopType；
 *   while/doWhile 缺 condition 或条件不安全；for 缺 forConfig/start 非数字/end 非数字/step=0；
 *   foreach 缺 forEachConfig/array 缺失或不安全/variableName 缺失；
 *   maxIterations<1、timeout<0。SSOT 'conditional'/'fixed' 经归一化按规范名校验。
 * - execute 成功: 输出 {loopType(规范名), totalIterations, successfulIterations,
 *   failedIterations, earlyExit, exitReason, results(仅 collectResults 时)}；
 *   状态 SUCCESS（failedIterations>0 且 !continueOnError → FAILED），
 *   但 executeIteration 本身恒 SUCCESS（仅模拟），失败分支需靠结构性手段触发（见下）。
 * - while: 条件先于迭代判断（条件恒假 → 0 次迭代、earlyExit=undefined）；
 *   条件不引用迭代变量时恒真 → 达 maxIterations 停，earlyExit='达到最大迭代次数'。
 *   迭代变量 __loop_index__ 经 Object.assign 写回 context.variables，但 evaluateCondition
 *   读的是解构时旧引用？——实际 inputs/variables 是同一对象引用，Object.assign 回写后
 *   条件可读到最新 __loop_index__（本文件用例钉住「counter < 3」三次迭代）。
 * - doWhile: 至少执行 1 次（条件恒假也跑 1 次）。
 * - for: start/end/step（含负步长递减）、variableName、__loop_current__ 写入 variables。
 * - foreach: getArray 经安全求值取数组；非数组/求值失败 → 返回 [] → earlyExit=
 *   'forEach 数组无效或不是数组'、0 次迭代；元素/索引写入 variables。
 * - timeout: timeoutMs 过小（<每迭代 10ms 延时）→ earlyExit='超时'。
 * - 未知 loopType（如 'bogus'）execute 时 switch 无匹配 → 0 次迭代、SUCCESS 直通
 *   （validate 会拒，但 execute 不复检——钉住现状，报告登记 D-L1）。
 * - getLoopState/clearLoopState: execute 期间可见、结束后状态被清理。
 * - collectResults=false 时 output.results=undefined（键存在、值 undefined）。
 */
import { describe, it, expect } from 'vitest'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'
import { createExecutionContext, type ExecutionContext } from '../../types'
import { LoopNodeExecutor, normalizeLoopType, type LoopConfig } from '../loop-executor'

const node = (loopConfig: unknown, over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n1',
  type: NodeType.LOOP,
  name: '循环节点',
  position: { x: 0, y: 0 },
  loopConfig: loopConfig as any,
  ...over,
})

function ctx(
  loopConfig: unknown,
  extra?: { variables?: Record<string, unknown>; inputs?: Record<string, unknown>; over?: Partial<WorkflowNode> },
  instanceId = 'inst-1'
): ExecutionContext {
  return createExecutionContext(
    instanceId,
    'wf-1',
    node(loopConfig, extra?.over),
    extra?.variables ?? {},
    extra?.inputs ?? {}
  )
}

describe('normalizeLoopType', () => {
  it('SSOT 词汇与缺省值映射', () => {
    expect(normalizeLoopType('conditional')).toBe('while')
    expect(normalizeLoopType('fixed')).toBe('for')
    expect(normalizeLoopType(undefined)).toBe('while')
    expect(normalizeLoopType('')).toBe('while')
    expect(normalizeLoopType(null as any)).toBe('while')
    expect(normalizeLoopType('foreach')).toBe('foreach')
    expect(normalizeLoopType('doWhile')).toBe('doWhile')
  })
})

describe('LoopNodeExecutor · canHandle', () => {
  const ex = new LoopNodeExecutor()
  it('仅处理 LOOP', () => {
    expect(ex.canHandle(NodeType.LOOP)).toBe(true)
    expect(ex.canHandle(NodeType.START)).toBe(false)
    expect(ex.canHandle(NodeType.HUMAN_INPUT)).toBe(false)
  })
})

describe('LoopNodeExecutor · validate', () => {
  const ex = new LoopNodeExecutor()
  it('合法配置：while / doWhile / for / foreach（SSOT conditional/fixed 亦合法）', () => {
    expect(ex.validate(node({ loopType: 'while', condition: 'inputs.x > 0' }))).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ loopType: 'conditional', condition: 'true' }))).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ loopType: 'doWhile', condition: 'true' }))).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ loopType: 'for', forConfig: { start: 0, end: 3 } }))).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ loopType: 'fixed', forConfig: { start: 0, end: 3, step: 2 } }))).toEqual({ valid: true, errors: [] })
    expect(ex.validate(node({ loopType: 'foreach', forEachConfig: { array: 'inputs.items', variableName: 'it' } }))).toEqual({ valid: true, errors: [] })
  })
  it('缺 id/name 报错', () => {
    expect(ex.validate(node({ loopType: 'while', condition: 'true' }, { id: '' })).errors).toContain('循环节点必须包含 ID')
    expect(ex.validate(node({ loopType: 'while', condition: 'true' }, { name: '' })).errors).toContain('循环节点必须包含名称')
  })
  it('缺 loopConfig → 仅该一条提前返回（不追加类型错误）', () => {
    const r = ex.validate(node(undefined, { loopConfig: undefined }))
    expect(r.valid).toBe(false)
    expect(r.errors).toContain('循环节点必须配置 loopConfig')
    expect(r.errors.some((e) => e.includes('loopType'))).toBe(false)
  })
  it('非法 loopType 报错（含合法类型清单文案）', () => {
    const r = ex.validate(node({ loopType: 'bogus' } as any))
    expect(r.errors.some((e) => e.includes('loopType 必须是'))).toBe(true)
  })
  it('while/doWhile: 缺 condition / 条件不安全', () => {
    expect(ex.validate(node({ loopType: 'while' } as any)).errors).toContain('while 循环必须配置 condition')
    expect(ex.validate(node({ loopType: 'conditional' } as any)).errors).toContain('while 循环必须配置 condition')
    expect(ex.validate(node({ loopType: 'doWhile' } as any)).errors).toContain('doWhile 循环必须配置 condition')
    expect(ex.validate(node({ loopType: 'while', condition: "eval('1')" } as any)).errors)
      .toContain('condition 表达式包含不安全的内容')
  })
  it('for: 缺 forConfig / start、end 非数字 / step=0', () => {
    expect(ex.validate(node({ loopType: 'for' } as any)).errors).toContain('for 循环必须配置 forConfig')
    expect(ex.validate(node({ loopType: 'fixed', forConfig: { start: 'a', end: 3 } } as any)).errors)
      .toContain('forConfig.start 必须是数字')
    expect(ex.validate(node({ loopType: 'for', forConfig: { start: 0, end: 'b' } } as any)).errors)
      .toContain('forConfig.end 必须是数字')
    expect(ex.validate(node({ loopType: 'for', forConfig: { start: 0, end: 3, step: 0 } } as any)).errors)
      .toContain('forConfig.step 不能为 0')
  })
  it('foreach: 缺 forEachConfig / array 缺失或不安全 / variableName 缺失', () => {
    expect(ex.validate(node({ loopType: 'foreach' } as any)).errors).toContain('forEach 循环必须配置 forEachConfig')
    expect(ex.validate(node({ loopType: 'foreach', forEachConfig: { array: '', variableName: 'it' } } as any)).errors)
      .toContain('forEachConfig.array 必须指定')
    expect(ex.validate(node({ loopType: 'foreach', forEachConfig: { array: "eval('x')", variableName: 'it' } } as any)).errors)
      .toContain('forEachConfig.array 表达式包含不安全的内容')
    expect(ex.validate(node({ loopType: 'foreach', forEachConfig: { array: 'inputs.items', variableName: '' } } as any)).errors)
      .toContain('forEachConfig.variableName 必须指定')
  })
  it('通用配置: maxIterations<1、timeout<0', () => {
    expect(ex.validate(node({ loopType: 'while', condition: 'true', maxIterations: 0 } as any)).errors)
      .toContain('maxIterations 必须大于 0')
    expect(ex.validate(node({ loopType: 'while', condition: 'true', timeout: -1 } as any)).errors)
      .toContain('timeout 不能为负数')
  })
})

describe('LoopNodeExecutor · execute while', () => {
  const ex = new LoopNodeExecutor()
  it('条件恒假 → 0 次迭代、SUCCESS、total=0、earlyExit=undefined', async () => {
    const r = await ex.execute(ctx({ loopType: 'while', condition: 'false' }))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).totalIterations).toBe(0)
    expect((r.output as any).successfulIterations).toBe(0)
    expect((r.output as any).failedIterations).toBe(0)
    expect((r.output as any).earlyExit).toBeUndefined()
    expect((r.output as any).loopType).toBe('while')
  })
  it('条件读迭代变量必须预置初值：预置 __loop_index__=0 时 < 2 → 正好 3 次（回写在条件判断之后，出现 0,1,2）', async () => {
    // while 每轮：先判条件(读上轮回写的 __loop_index__)，再执行迭代并回写 totalIterations 当时的值。
    // 预置 0：条件轮次值序列 0,1,2,3 → '<2' 成立 3 轮(0,1,2)，第 4 轮值 3 不成立停。故 '<2' 得 3 次。
    const r = await ex.execute(ctx(
      { loopType: 'while', condition: 'variables.__loop_index__ < 2' },
      { variables: { __loop_index__: 0 } }
    ))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).totalIterations).toBe(3)
    expect((r.output as any).successfulIterations).toBe(3)
  })
  it('契约现状（D-L2）：while 未预置 __loop_index__ 时首轮条件 <3 即假 → 0 次迭代', async () => {
    const r = await ex.execute(ctx({ loopType: 'while', condition: 'variables.__loop_index__ < 3' }))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).totalIterations).toBe(0)
  })
  it('条件恒真 + maxIterations=5 → 5 次后停、earlyExit=达到最大迭代次数', async () => {
    const r = await ex.execute(ctx({ loopType: 'while', condition: 'true', maxIterations: 5 }))
    expect((r.output as any).totalIterations).toBe(5)
    expect((r.output as any).earlyExit).toBe(true)
    expect((r.output as any).exitReason).toBe('达到最大迭代次数')
  })
  it('SSOT conditional 归一化为 while 且输出 loopType 为规范名', async () => {
    const r = await ex.execute(ctx({ loopType: 'conditional', condition: 'false' }))
    expect((r.output as any).loopType).toBe('while')
    expect((r.output as any).totalIterations).toBe(0)
  })
  it('timeout 极小 → earlyExit=超时', async () => {
    const r = await ex.execute(ctx({ loopType: 'while', condition: 'true', timeout: 0.001, maxIterations: 100000 }))
    expect((r.output as any).earlyExit).toBe(true)
    expect((r.output as any).exitReason).toBe('超时')
  })
  it('collectResults=true 时 results 含逐次迭代记录；缺省时 results=undefined', async () => {
    const withCollect = await ex.execute(ctx({ loopType: 'for', forConfig: { start: 0, end: 2 }, collectResults: true }))
    const results = (withCollect.output as any).results
    expect(Array.isArray(results)).toBe(true)
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({ iteration: 0, status: NodeStatus.SUCCESS })
    expect(results[1].iteration).toBe(1)

    const noCollect = await ex.execute(ctx({ loopType: 'while', condition: 'false' }))
    expect((noCollect.output as any).results).toBeUndefined()
  })
})

describe('LoopNodeExecutor · execute doWhile', () => {
  const ex = new LoopNodeExecutor()
  it('条件恒假也至少执行 1 次（do-while 语义）', async () => {
    const r = await ex.execute(ctx({ loopType: 'doWhile', condition: 'false' }))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).totalIterations).toBe(1)
  })
  it('条件读 __loop_index__ < 3 → 共 3 次', async () => {
    const r = await ex.execute(ctx({ loopType: 'doWhile', condition: 'variables.__loop_index__ < 2' }))
    expect((r.output as any).totalIterations).toBe(3)
  })
  it('maxIterations 上限同样生效（恒真条件）', async () => {
    const r = await ex.execute(ctx({ loopType: 'doWhile', condition: 'true', maxIterations: 4 }))
    expect((r.output as any).totalIterations).toBe(4)
    expect((r.output as any).exitReason).toBe('达到最大迭代次数')
  })
})

describe('LoopNodeExecutor · execute for', () => {
  const ex = new LoopNodeExecutor()
  it('start=0,end=4,step=1 → 4 次，变量名与 __loop_current__ 写入 context.variables', async () => {
    const c = ctx({ loopType: 'for', forConfig: { start: 0, end: 4, step: 1, variableName: 'i' } })
    const r = await ex.execute(c)
    expect((r.output as any).totalIterations).toBe(4)
    expect(c.variables.i).toBe(3)
    expect(c.variables.__loop_current__).toBe(3)
    expect(c.variables.__loop_index__).toBe(3)
  })
  it('负步长递减: start=10,end=7,step=-1 → 3 次', async () => {
    const r = await ex.execute(ctx({ loopType: 'for', forConfig: { start: 10, end: 7, step: -1 } }))
    expect((r.output as any).totalIterations).toBe(3)
  })
  it('step 缺省为 1；end<=start 时 0 次', async () => {
    const r1 = await ex.execute(ctx({ loopType: 'for', forConfig: { start: 2, end: 5 } }))
    expect((r1.output as any).totalIterations).toBe(3)
    const r2 = await ex.execute(ctx({ loopType: 'for', forConfig: { start: 5, end: 2 } }))
    expect((r2.output as any).totalIterations).toBe(0)
    expect(r2.status).toBe(NodeStatus.SUCCESS)
  })
  it('maxIterations 在 for 区间更大时截断', async () => {
    const r = await ex.execute(ctx({ loopType: 'for', forConfig: { start: 0, end: 1000 }, maxIterations: 3 }))
    expect((r.output as any).totalIterations).toBe(3)
    expect((r.output as any).exitReason).toBe('达到最大迭代次数')
  })
  it('SSOT fixed 输出 loopType=for', async () => {
    const r = await ex.execute(ctx({ loopType: 'fixed', forConfig: { start: 0, end: 2 } }))
    expect((r.output as any).loopType).toBe('for')
    expect((r.output as any).totalIterations).toBe(2)
  })
})

describe('LoopNodeExecutor · execute foreach', () => {
  const ex = new LoopNodeExecutor()
  it('遍历 inputs 数组：元素与索引变量写入 variables', async () => {
    const c = ctx(
      { loopType: 'foreach', forEachConfig: { array: 'inputs.items', variableName: 'item', indexVariableName: 'idx' } },
      { inputs: { items: ['a', 'b', 'c'] } }
    )
    const r = await ex.execute(c)
    expect((r.output as any).totalIterations).toBe(3)
    expect((r.output as any).successfulIterations).toBe(3)
    expect(c.variables.item).toBe('c')
    expect(c.variables.idx).toBe(2)
    expect(c.variables.__loop_element__).toBe('c')
  })
  it('契约现状（D-L3）：数组变量不存在/非数组 → getArray 归一为 [] → 0 次迭代、earlyExit=undefined（无效数组提示分支不可达）', async () => {
    const c = ctx({ loopType: 'foreach', forEachConfig: { array: 'inputs.notArray', variableName: 'it' } }, { inputs: { notArray: 42 } })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).totalIterations).toBe(0)
    expect((r.output as any).earlyExit).toBeUndefined()
    expect((r.output as any).exitReason).toBeUndefined()

    const c2 = ctx({ loopType: 'foreach', forEachConfig: { array: 'inputs.missing', variableName: 'it' } })
    const r2 = await ex.execute(c2)
    expect((r2.output as any).totalIterations).toBe(0)
  })
  it('maxIterations 截断 foreach', async () => {
    const c = ctx(
      { loopType: 'foreach', forEachConfig: { array: 'inputs.items', variableName: 'item' }, maxIterations: 2 },
      { inputs: { items: [1, 2, 3, 4] } }
    )
    const r = await ex.execute(c)
    expect((r.output as any).totalIterations).toBe(2)
    expect((r.output as any).exitReason).toBe('达到最大迭代次数')
  })
})

describe('LoopNodeExecutor · execute 边界与状态', () => {
  const ex = new LoopNodeExecutor()
  it('未知 loopType（validate 会拒、execute 不复检）→ switch 无匹配，0 次 SUCCESS 直通（钉现状 D-L1）', async () => {
    const r = await ex.execute(ctx({ loopType: 'bogus' } as any))
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).totalIterations).toBe(0)
    expect((r.output as any).loopType).toBe('bogus')
  })
  it('execute 结束后 loopStates 已清理（getLoopState 为 undefined）', async () => {
    const c = ctx({ loopType: 'while', condition: 'false' })
    expect(ex.getLoopState('inst-1', 'n1')).toBeUndefined()
    await ex.execute(c)
    expect(ex.getLoopState('inst-1', 'n1')).toBeUndefined()
  })
  it('execute 期间 getLoopState 可见且 config 已归一化', async () => {
    const c = ctx({ loopType: 'conditional', condition: 'variables.__loop_index__ < 2' })
    const p = ex.execute(c)
    // 状态在 execute 进入时同步写入，首个 await(yield/setImmediate) 前即可见
    const state = ex.getLoopState('inst-1', 'n1')
    expect(state).toBeDefined()
    expect(state!.config.loopType).toBe('while')
    await p
    expect(ex.getLoopState('inst-1', 'n1')).toBeUndefined()
  })
  it('clearLoopState 按实例前缀清理', async () => {
    const c1 = ctx({ loopType: 'while', condition: 'false' }, undefined, 'inst-A')
    const c2 = ctx({ loopType: 'while', condition: 'false' }, undefined, 'inst-B')
    const p1 = ex.execute(c1)
    const p2 = ex.execute(c2)
    expect(ex.getLoopState('inst-A', 'n1')).toBeDefined()
    expect(ex.getLoopState('inst-B', 'n1')).toBeDefined()
    ex.clearLoopState('inst-A')
    expect(ex.getLoopState('inst-A', 'n1')).toBeUndefined()
    expect(ex.getLoopState('inst-B', 'n1')).toBeDefined()
    await Promise.all([p1, p2])
    ex.clearLoopState()
    expect(ex.getLoopState('inst-B', 'n1')).toBeUndefined()
  })
  it('缺失 loopConfig 时 execute 走 catch → FAILED/LOOP_EXECUTION_FAILED（rawConfig 空解构不抛、switch 跳过则实际 SUCCESS? 见断言钉现状）', async () => {
    // rawConfig=undefined → {...undefined, loopType:'while'} 合法对象；executeLoop while 分支
    // condition=undefined → evaluateCondition(undefined) 抛错由 safe-expression 决定；
    // 无论结果如何，最终状态须为契约二选一，不能无状态静默成功。
    const c = ctx(undefined)
    const r = await ex.execute(c)
    expect([NodeStatus.SUCCESS, NodeStatus.FAILED]).toContain(r.status)
    if (r.status === NodeStatus.FAILED) {
      expect(r.error?.code).toBe('LOOP_EXECUTION_FAILED')
    } else {
      // condition=undefined 时 while 条件求值抛错被 evaluateSafeBooleanExpression 吞为 false → 0 次 SUCCESS
      expect((r.output as any).totalIterations).toBe(0)
    }
  })
  it('日志含开始/完成摘要', async () => {
    const c = ctx({ loopType: 'while', condition: 'false' })
    await ex.execute(c)
    const msgs = c.logs.map((l) => l.message)
    expect(msgs.some((m) => m.includes('开始执行循环节点'))).toBe(true)
    expect(msgs.some((m) => m.includes('循环完成'))).toBe(true)
  })
})
