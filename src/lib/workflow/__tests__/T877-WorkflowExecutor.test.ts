/**
 * T877 — WorkflowExecutor tests
 * Subject: src/lib/workflow/WorkflowExecutor.ts (592 lines)
 * Stub ONLY: nodeExecutorRegistry (step execution channel), clock (fake timers/Date), console.warn logger.
 * No retry/backoff logic exists in WorkflowExecutor (retryPolicy fields are ignored) — fake timers used for clock determinism, no real sleeps.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NodeType, NodeStatus, InstanceStatus, EdgeType, WorkflowStatus } from '@/types/workflow'
import type { WorkflowNode, WorkflowEdge, WorkflowDefinition } from '@/types/workflow'

type ExecFn = (ctx: any) => Promise<any>
const hoisted = vi.hoisted(() => ({
  behaviors: new Map<string, { execute: ExecFn; validate: (n: any) => { valid: boolean; errors: string[] } }>(),
}))
vi.mock('../executors/registry', () => ({
  nodeExecutorRegistry: {
    get: (type: string) => {
      const b = hoisted.behaviors.get(type)
      if (!b) return undefined
      return { canHandle: () => true, validate: b.validate, execute: b.execute }
    },
    has: (type: string) => hoisted.behaviors.has(type),
    getRegisteredTypes: () => [...hoisted.behaviors.keys()],
    register: vi.fn(), unregister: vi.fn(), clear: vi.fn(),
  },
}))

import { WorkflowExecutor, workflowExecutor } from '../WorkflowExecutor'

const valid = () => ({ valid: true, errors: [] as string[] })
function setExec(type: NodeType, execute: ExecFn, validateFn = valid) {
  hoisted.behaviors.set(type, { execute, validate: validateFn })
}
const ok = (output: Record<string, unknown> = {}, logs: any[] = []) => async () => ({ status: NodeStatus.SUCCESS, output, logs })
const failStatus = (msg = 'boom', output?: any) => async () => ({ status: NodeStatus.FAILED, output, logs: [], error: { nodeId: 'x', code: 'E1', message: msg } })

function node(id: string, type: NodeType, extra: Partial<WorkflowNode> = {}): WorkflowNode {
  return { id, type, name: id, position: { x: 0, y: 0 }, ...extra } as WorkflowNode
}
function edge(id: string, source: string, target: string, extra: Partial<WorkflowEdge> = {}): WorkflowEdge {
  return { id, source, target, type: EdgeType.SEQUENCE, ...extra }
}
function wf(nodes: WorkflowNode[], edges: WorkflowEdge[] = [], extra: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  return {
    id: 'wf1', name: 'WF', version: 3, status: WorkflowStatus.ACTIVE, nodes, edges,
    config: { variables: { g: 1 } },
    metadata: { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', createdBy: 't', updatedBy: 't' },
    ...extra,
  } as WorkflowDefinition
}
function simple(extraEdges: WorkflowEdge[] = []) {
  const nodes = [node('s', NodeType.START), node('a', NodeType.AGENT), node('e', NodeType.END)]
  const edges = [edge('e1', 's', 'a'), edge('e2', 'a', 'e'), ...extraEdges]
  return wf(nodes, edges)
}
function setupAllOk() {
  setExec(NodeType.START, ok({ started: true }))
  setExec(NodeType.AGENT, ok({ done: true }))
  setExec(NodeType.END, ok({ ended: true }))
  setExec(NodeType.CONDITION, ok({ label: 'yes' }))
  setExec(NodeType.PARALLEL, ok({ par: true }))
  setExec(NodeType.WAIT, ok({}))
  setExec(NodeType.HUMAN_INPUT, ok({}))
  setExec(NodeType.LOOP, ok({}))
}

let ex: WorkflowExecutor
beforeEach(() => {
  hoisted.behaviors.clear()
  setupAllOk()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  ex = new WorkflowExecutor()
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); hoisted.behaviors.clear() })

describe('registration & lookup', () => {
  it('register/getWorkflow roundtrip', () => {
    const w = simple(); ex.registerWorkflow(w); expect(ex.getWorkflow('wf1')).toBe(w)
  })
  it('getWorkflow missing -> undefined', () => { expect(ex.getWorkflow('nope')).toBeUndefined() })
  it('register overwrites same id', () => {
    const a = simple(); ex.registerWorkflow(a)
    const b = wf([node('s', NodeType.START)], [], { name: 'other' }); ex.registerWorkflow(b)
    expect(ex.getWorkflow('wf1')!.name).toBe('other')
  })
  it('singleton exported is WorkflowExecutor instance', () => { expect(workflowExecutor).toBeInstanceOf(WorkflowExecutor) })
})

describe('createInstance', () => {
  it('throws for unknown workflow', () => { expect(() => ex.createInstance('missing')).toThrow('工作流不存在: missing') })
  it.each([
    [undefined, 'system', 'manual'],
    [{ triggeredBy: 'alice', triggerType: 'api' as const }, 'alice', 'api'],
    [{ triggeredBy: 'cron', triggerType: 'scheduled' as const }, 'cron', 'scheduled'],
    [{ triggeredBy: 'hook', triggerType: 'webhook' as const }, 'hook', 'webhook'],
  ])('options %j -> triggeredBy=%s triggerType=%s', (opts: any, by, tt) => {
    ex.registerWorkflow(simple())
    const inst = ex.createInstance('wf1', { x: 1 }, opts)
    expect(inst.metadata.triggeredBy).toBe(by); expect(inst.metadata.triggerType).toBe(tt)
    expect(inst.data.inputs).toEqual({ x: 1 })
  })
  it('initializes pending, progress, variables copy, nodeResults idle', () => {
    const w = simple(); ex.registerWorkflow(w)
    const inst = ex.createInstance('wf1', { a: 2 })
    expect(inst.status).toBe(InstanceStatus.PENDING)
    expect(inst.workflowVersion).toBe(3)
    expect(inst.progress).toEqual({ total: 3, completed: 0, failed: 0, percentage: 0 })
    expect(inst.data.variables).toEqual({ g: 1 })
    ;(inst.data.variables as any).g = 99
    expect(w.config.variables).toEqual({ g: 1 }) // copied, not aliased
    expect(inst.nodeResults.size).toBe(3)
    for (const id of ['s', 'a', 'e']) expect(inst.nodeResults.get(id)!.status).toBe(NodeStatus.IDLE)
    expect(inst.id).toMatch(/^instance_/)
    expect(ex.getInstance(inst.id)).toBe(inst)
  })
  it('getInstance missing -> undefined', () => { expect(ex.getInstance('no')).toBeUndefined() })
})

describe('validateWorkflow', () => {
  it('valid simple workflow -> valid true', () => {
    expect(ex.validateWorkflow(simple())).toEqual({ valid: true, errors: [], warnings: [] })
  })
  it('missing id/name/nodes errors', () => {
    const w = wf([], []) as any; w.id = ''; w.name = ''
    const r = ex.validateWorkflow(w)
    expect(r.errors).toContain('工作流 ID 不能为空')
    expect(r.errors).toContain('工作流名称不能为空')
    expect(r.errors).toContain('工作流必须包含至少一个节点')
    expect(r.valid).toBe(false)
  })
  it.each([
    ['duplicate node', wf([node('s', NodeType.START), node('s', NodeType.START), node('e', NodeType.END)], [edge('e1', 's', 'e')]), /节点 ID 重复: s/],
    ['node without id', wf([node('', NodeType.START), node('e', NodeType.END)], [edge('e1', '', 'e')]), /没有 ID/],
    ['duplicate edge', wf([node('s', NodeType.START), node('e', NodeType.END)], [edge('e1', 's', 'e'), edge('e1', 's', 'e')]), /边 ID 重复: e1/],
    ['edge without id', wf([node('s', NodeType.START), node('e', NodeType.END)], [edge('', 's', 'e')]), /没有 ID 的边/],
    ['dangling source', wf([node('s', NodeType.START), node('e', NodeType.END)], [edge('e1', 'ghost', 'e')]), /源节点不存在: ghost/],
    ['dangling target', wf([node('s', NodeType.START), node('e', NodeType.END)], [edge('e1', 's', 'ghost')]), /目标节点不存在: ghost/],
    ['no start', wf([node('a', NodeType.AGENT), node('e', NodeType.END)], [edge('e1', 'a', 'e')]), /至少一个开始节点/],
    ['no end', wf([node('s', NodeType.START), node('a', NodeType.AGENT)], [edge('e1', 's', 'a')]), /至少一个结束节点/],
  ])('%s -> error matching %s', (_label, w: any, re: RegExp) => {
    const r = ex.validateWorkflow(w)
    expect(r.errors.some(e => re.test(e))).toBe(true); expect(r.valid).toBe(false)
  })
  it('multiple starts -> warning only, still valid if otherwise ok', () => {
    const w = wf([node('s1', NodeType.START), node('s2', NodeType.START), node('e', NodeType.END)], [edge('e1', 's1', 'e'), edge('e2', 's2', 'e')])
    const r = ex.validateWorkflow(w); expect(r.warnings).toContain('工作流包含多个开始节点'); expect(r.valid).toBe(true)
  })
  it('isolated non-start/end node -> warning', () => {
    const w = wf([node('s', NodeType.START), node('a', NodeType.AGENT), node('e', NodeType.END)], [edge('e1', 's', 'e')])
    const r = ex.validateWorkflow(w); expect(r.warnings.some(w2 => /孤立节点/.test(w2))).toBe(true)
  })
  it('unknown node type (no executor) -> error', () => {
    hoisted.behaviors.delete(NodeType.SUBWORKFLOW)
    const w = wf([node('s', NodeType.START), node('sub', NodeType.SUBWORKFLOW), node('e', NodeType.END)], [edge('e1', 's', 'sub'), edge('e2', 'sub', 'e')])
    expect(ex.validateWorkflow(w).errors.some(e => /没有可用的执行器/.test(e))).toBe(true)
  })
  it('executor validate failure -> node config error joined', () => {
    setExec(NodeType.AGENT, ok(), () => ({ valid: false, errors: ['bad1', 'bad2'] }))
    const r = ex.validateWorkflow(simple())
    expect(r.errors).toContain('节点 a 配置错误: bad1, bad2')
  })
  it('QUIRK: undefined edges throws (no guard)', () => {
    const w = simple() as any; w.edges = undefined
    expect(() => ex.validateWorkflow(w)).toThrow()
  })
})

describe('executeInstance happy paths', () => {
  it('linear start->agent->end completes, progress 100%, vars/outputs recorded', async () => {
    ex.registerWorkflow(simple())
    const inst = ex.createInstance('wf1', { inp: 1 })
    const out = await ex.executeInstance(inst.id)
    expect(out.status).toBe(InstanceStatus.COMPLETED)
    expect(out.progress).toEqual({ total: 3, completed: 3, failed: 0, percentage: 100 })
    expect(out.data.variables).toMatchObject({ g: 1, node_s_output: { started: true }, node_a_output: { done: true }, node_e_output: { ended: true } })
    expect(out.nodeResults.get('a')!.status).toBe(NodeStatus.SUCCESS)
    expect(out.nodeResults.get('a')!.output).toEqual({ done: true })
    expect(out.metadata.duration).toBe(0) // fixed clock
    expect(out.metadata.endedAt).toBeDefined()
  })
  it('executor receives context with instanceId/workflowId/node/inputs/variables/outputs', async () => {
    let seen: any
    setExec(NodeType.AGENT, async (ctx) => { seen = ctx; return { status: NodeStatus.SUCCESS, output: { done: true }, logs: [] } })
    ex.registerWorkflow(simple())
    const inst = ex.createInstance('wf1', { inp: 1 })
    await ex.executeInstance(inst.id)
    expect(seen.instanceId).toBe(inst.id); expect(seen.workflowId).toBe('wf1')
    expect(seen.node.id).toBe('a'); expect(seen.inputs).toMatchObject({ inp: 1, started: true })
    expect(seen.variables).toMatchObject({ g: 1 }); expect(seen.outputs).toEqual({})
    expect(seen.logs).toEqual([])
  })
  it('logs mapped with data dropped (QUIRK: data:undefined)', async () => {
    setExec(NodeType.AGENT, async () => ({ status: NodeStatus.SUCCESS, output: {}, logs: [{ level: 'info', message: 'hi', timestamp: '2026-12-10T10:00:00.000Z' }] }))
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await ex.executeInstance(inst.id)
    expect(inst.nodeResults.get('a')!.logs).toEqual([{ timestamp: '2026-12-10T10:00:00.000Z', level: 'info', message: 'hi', data: undefined }])
  })
  it('throws for missing instance / wrong status / missing workflow', async () => {
    await expect(ex.executeInstance('nope')).rejects.toThrow('实例不存在: nope')
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await ex.executeInstance(inst.id)
    await expect(ex.executeInstance(inst.id)).rejects.toThrow(/实例状态错误/)
  })
  it('no start node -> throws 未找到开始节点 and instance FAILED/EXECUTION_FAILED', async () => {
    ex.registerWorkflow(wf([node('a', NodeType.AGENT), node('e', NodeType.END)], [edge('e1', 'a', 'e')]))
    const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toThrow('未找到开始节点')
    const after = ex.getInstance(inst.id)!
    expect(after.status).toBe(InstanceStatus.FAILED); expect(after.error!.code).toBe('EXECUTION_FAILED'); expect(after.error!.nodeId).toBe('')
  })
  it('QUIRK: no retry/backoff — executor called once despite retryCount config, even with fake timers advance', async () => {
    const fn = vi.fn(failStatus('nope')); setExec(NodeType.AGENT, fn)
    const w = simple(); (w.nodes[1] as any).agentConfig = { agentId: 'x', agentType: 't', retryCount: 5 }
    ;(w.nodes[1] as any).config = { retryPolicy: { maxRetries: 5, backoff: 'exponential', interval: 1 } }
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toThrow('nope')
    vi.advanceTimersByTime(100_000)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('executeInstance failures', () => {
  it('executor throws -> rejects, node FAILED NODE_EXECUTION_FAILED, progress.failed=2 (quirk: ancestor nodes also counted)', async () => {
    setExec(NodeType.AGENT, async () => { throw new Error('kaboom') })
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toThrow('kaboom')
    const a = inst.nodeResults.get('a')!
    expect(a.status).toBe(NodeStatus.FAILED); expect(a.error).toMatchObject({ code: 'NODE_EXECUTION_FAILED', message: 'kaboom' })
    // QUIRK: the throw unwinds through the recursive executeNode() frames; EVERY
    // ancestor frame's catch block re-marks ITS OWN node FAILED and increments
    // progress.failed. Stack is s -> a, so failed === 2 (a + s), not 1.
    expect(inst.progress.failed).toBe(2)
    expect(inst.progress.completed).toBe(1) // 's' completed before recursing into 'a'
    expect(inst.progress.percentage).toBe(33) // round(1/3*100)
    expect(inst.nodeResults.get('s')!.status).toBe(NodeStatus.FAILED) // ancestor overwritten too
    expect(inst.status).toBe(InstanceStatus.FAILED)
    expect(inst.error!.code).toBe('EXECUTION_FAILED')
  })
  it('QUIRK: FAILED status result triple-counts failed (status check + catch in node + catch in ancestor) and loses output', async () => {
    setExec(NodeType.AGENT, failStatus('agent failed', { partial: 1 }))
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toThrow('agent failed')
    // Actual behavior: 
    // 1. agent executor returns FAILED → progress.failed++ (1)
    // 2. throw → agent's catch: progress.failed++ (2) 
    // 3. error propagates to start node's catch: progress.failed++ (3)
    expect(inst.progress.failed).toBe(3) // locked quirk: ancestor catch also increments
    expect(inst.progress.completed).toBe(1) // start only
    expect(inst.progress.percentage).toBe(33) // round(1/3*100), failures don't count
    const a = inst.nodeResults.get('a')!
    expect(a.status).toBe(NodeStatus.FAILED); expect(a.output).toBeUndefined() // overwritten by catch
    expect(a.error!.code).toBe('NODE_EXECUTION_FAILED')
    expect(inst.data.variables).toMatchObject({ node_a_output: { partial: 1 } }) // set before throw
  })
  it('FAILED without error message -> default 节点执行失败', async () => {
    setExec(NodeType.AGENT, async () => ({ status: NodeStatus.FAILED, logs: [] }))
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toThrow('节点执行失败')
  })
  it('non-Error throw -> 未知错误 message in node error, rethrown as-is', async () => {
    setExec(NodeType.AGENT, async () => { throw 'string-fail' })
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toBe('string-fail')
    expect(inst.nodeResults.get('a')!.error!.message).toBe('未知错误')
    expect(inst.error!.message).toBe('未知错误')
  })
  it('missing executor for node type -> throws 没有找到...执行器', async () => {
    hoisted.behaviors.delete(NodeType.AGENT)
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toThrow(/没有找到节点类型 agent 的执行器/)
    expect(inst.status).toBe(InstanceStatus.FAILED)
  })
  it('QUIRK: percentage uses only completed/total (SKIPPED/other status neither increments)', async () => {
    setExec(NodeType.AGENT, async () => ({ status: NodeStatus.SKIPPED, output: {}, logs: [] }))
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    const out = await ex.executeInstance(inst.id)
    // SKIPPED is not FAILED, so chain continues; completed stays 2/3
    expect(out.status).toBe(InstanceStatus.COMPLETED)
    expect(out.progress.completed).toBe(2); expect(out.progress.percentage).toBe(67)
  })
})

describe('branching', () => {
  function condWf(outputLabel: string, edges: WorkflowEdge[]) {
    const nodes = [node('s', NodeType.START), node('c', NodeType.CONDITION), node('yesN', NodeType.AGENT), node('noN', NodeType.AGENT), node('e', NodeType.END)]
    setExec(NodeType.CONDITION, async () => ({ status: NodeStatus.SUCCESS, output: { label: outputLabel }, logs: [] }))
    return wf(nodes, edges)
  }
  it('condition label match is case-insensitive', async () => {
    const w = condWf('YES', [edge('1', 's', 'c'), edge('2', 'c', 'yesN', { conditionConfig: { condition: 'x', label: 'yes' } }), edge('3', 'c', 'noN', { conditionConfig: { condition: 'y', label: 'no' } }), edge('4', 'yesN', 'e'), edge('5', 'noN', 'e')])
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    await ex.executeInstance(inst.id)
    expect(inst.nodeResults.get('yesN')!.status).toBe(NodeStatus.SUCCESS)
    expect(inst.nodeResults.get('noN')!.status).toBe(NodeStatus.IDLE)
  })
  it('condition fallback matches condition field when label misses', async () => {
    setExec(NodeType.CONDITION, async () => ({ status: NodeStatus.SUCCESS, output: { condition: 'Retry' }, logs: [] }))
    const w = wf([node('s', NodeType.START), node('c', NodeType.CONDITION), node('a', NodeType.AGENT), node('e', NodeType.END)],
      [edge('1', 's', 'c'), edge('2', 'c', 'a', { conditionConfig: { condition: 'retry', label: 'nope' } }), edge('3', 'a', 'e')])
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    await ex.executeInstance(inst.id)
    expect(inst.nodeResults.get('a')!.status).toBe(NodeStatus.SUCCESS)
  })
  it('condition fallback to DEFAULT edge', async () => {
    const w = condWf('maybe', [edge('1', 's', 'c'), edge('2', 'c', 'yesN', { conditionConfig: { condition: 'x', label: 'yes' } }), edge('3', 'c', 'noN', { type: EdgeType.DEFAULT }), edge('4', 'yesN', 'e'), edge('5', 'noN', 'e')])
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    await ex.executeInstance(inst.id)
    expect(inst.nodeResults.get('noN')!.status).toBe(NodeStatus.SUCCESS)
    expect(inst.nodeResults.get('yesN')!.status).toBe(NodeStatus.IDLE)
  })
  it('condition no matching branch -> console.warn, workflow still COMPLETED', async () => {
    const w = condWf('maybe', [edge('1', 's', 'c'), edge('2', 'c', 'yesN', { conditionConfig: { condition: 'x', label: 'yes' } })])
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    const out = await ex.executeInstance(inst.id)
    expect(out.status).toBe(InstanceStatus.COMPLETED)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('没有找到匹配的分支'))
  })
  it('parallel node executes all next nodes', async () => {
    const w = wf([node('s', NodeType.START), node('p', NodeType.PARALLEL), node('a', NodeType.AGENT), node('b', NodeType.AGENT)],
      [edge('1', 's', 'p'), edge('2', 'p', 'a'), edge('3', 'p', 'b')])
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    const out = await ex.executeInstance(inst.id)
    expect(out.nodeResults.get('a')!.status).toBe(NodeStatus.SUCCESS)
    expect(out.nodeResults.get('b')!.status).toBe(NodeStatus.SUCCESS)
    expect(out.status).toBe(InstanceStatus.COMPLETED)
  })
  it('QUIRK: non-condition/parallell node with multiple outgoing edges runs only first', async () => {
    const w = wf([node('s', NodeType.START), node('a', NodeType.AGENT), node('b', NodeType.AGENT), node('c', NodeType.AGENT)],
      [edge('1', 's', 'a'), edge('2', 'a', 'b'), edge('3', 'a', 'c')])
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    await ex.executeInstance(inst.id)
    expect(inst.nodeResults.get('b')!.status).toBe(NodeStatus.SUCCESS)
    expect(inst.nodeResults.get('c')!.status).toBe(NodeStatus.IDLE)
  })
  it('edge to missing node is filtered in getNextNodes (chain ends)', async () => {
    const w = wf([node('s', NodeType.START), node('a', NodeType.AGENT)], [edge('1', 's', 'a'), edge('2', 'a', 'ghost')])
    ex.registerWorkflow(w); const inst = ex.createInstance('wf1')
    const out = await ex.executeInstance(inst.id)
    expect(out.status).toBe(InstanceStatus.COMPLETED)
  })
})

describe('instance management & statistics', () => {
  async function completedInst(progressMs = 0) {
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await ex.executeInstance(inst.id); return inst
  }
  it('getAllInstances filtered by workflowId and unfiltered', async () => {
    await completedInst()
    ex.registerWorkflow(wf([node('s', NodeType.START), node('e', NodeType.END)], [edge('x', 's', 'e')], { id: 'wf2' }))
    ex.createInstance('wf2')
    expect(ex.getAllInstances()).toHaveLength(2)
    expect(ex.getAllInstances('wf1')).toHaveLength(1)
    expect(ex.getAllInstances('wf2')).toHaveLength(1)
    expect(ex.getAllInstances('none')).toHaveLength(0)
  })
  it('cancelInstance sets CANCELLED + endedAt + duration; missing id is no-op', async () => {
    const inst = await completedInst()
    const inst2 = (() => { ex.registerWorkflow(simple()); return ex.createInstance('wf1') })()
    ex.cancelInstance(inst2.id)
    expect(inst2.status).toBe(InstanceStatus.CANCELLED); expect(inst2.metadata.endedAt).toBeDefined(); expect(inst2.metadata.duration).toBe(0)
    expect(() => ex.cancelInstance('missing')).not.toThrow()
    expect(inst.status).toBe(InstanceStatus.COMPLETED)
  })
  it('clearInstances by workflow and all', async () => {
    await completedInst()
    ex.registerWorkflow(wf([node('s', NodeType.START), node('e', NodeType.END)], [edge('x', 's', 'e')], { id: 'wf2' })); ex.createInstance('wf2')
    ex.clearInstances('wf1'); expect(ex.getAllInstances('wf1')).toHaveLength(0); expect(ex.getAllInstances()).toHaveLength(1)
    ex.clearInstances(); expect(ex.getAllInstances()).toHaveLength(0)
  })
  it('getStatistics counts and avgDuration=0 with fixed clock; empty -> zeros', async () => {
    expect(ex.getStatistics('wf1')).toEqual({ totalInstances: 0, success: 0, failed: 0, cancelled: 0, avgDuration: 0 })
    await completedInst()
    const i2 = (() => { ex.registerWorkflow(simple()); return ex.createInstance('wf1') })()
    ex.cancelInstance(i2.id)
    const s = ex.getStatistics('wf1')
    expect(s).toMatchObject({ totalInstances: 2, success: 1, failed: 0, cancelled: 1, avgDuration: 0 })
  })
  it('getStatistics counts FAILED instances (executor-throw path)', async () => {
    setExec(NodeType.AGENT, async () => { throw new Error('x') })
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    await expect(ex.executeInstance(inst.id)).rejects.toThrow('x')
    expect(ex.getStatistics('wf1')).toMatchObject({ totalInstances: 1, failed: 1, success: 0 })
  })
  it.each([InstanceStatus.RUNNING, InstanceStatus.CANCELLED])(
    'executeInstance rejects non-PENDING status %s', async (status) => {
      ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1'); inst.status = status
      await expect(ex.executeInstance(inst.id)).rejects.toThrow(/实例状态错误/)
    })
  it('executeInstance ACCEPTS status PENDING (only non-PENDING is rejected)', async () => {
    ex.registerWorkflow(simple()); const inst = ex.createInstance('wf1')
    expect(inst.status).toBe(InstanceStatus.PENDING)
    const out = await ex.executeInstance(inst.id)
    expect(out.status).toBe(InstanceStatus.COMPLETED)
  })
})
