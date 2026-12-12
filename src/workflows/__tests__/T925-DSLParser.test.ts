/**
 * T925 — DSLParser 直测
 *
 * 锁定当前实际行为（含已确认怪癖），断言不迎合实现。
 * 不修改生产源码；仅使用 fake timers 固定 Date.now()，便于断言自动生成的 ID。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DSLParser,
  dslParser,
  type DSLWorkflowDefinition,
  type DSLParseResult,
  type DSLNodeDefinition,
} from '../DSLParser'
import { EdgeType, NodeStatus, NodeType, WorkflowStatus } from '@/types/workflow'

/** DSL 输入在运行时允许缺省 id/type，测试用宽松类型表达（生产接口要求 id 必填）。 */
type LooseNode = Partial<DSLNodeDefinition> & Record<string, unknown>
type LooseEdge = {
  from: string
  to: string
  id?: string
  type?: string
  condition?: string
  label?: string
}
type LooseWorkflow = Omit<DSLWorkflowDefinition, 'nodes' | 'edges'> & {
  nodes: LooseNode[]
  edges?: LooseEdge[]
}

/** 以宽松类型调用 parseDSL（运行时行为由被测实现决定）。 */
function parseLoose(parser: DSLParser, definition: LooseWorkflow): DSLParseResult {
  return parser.parseDSL(definition as unknown as DSLWorkflowDefinition)
}

const FIXED_NOW = 1_700_000_000_000

function ok(result: DSLParseResult): DSLParseResult & { workflow: NonNullable<DSLParseResult['workflow']> } {
  expect(result.success).toBe(true)
  expect(result.workflow).toBeDefined()
  return result as DSLParseResult & { workflow: NonNullable<DSLParseResult['workflow']> }
}

describe('T925 DSLParser — 入口与基本契约', () => {
  let parser: DSLParser

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    parser = new DSLParser()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('导出的 dslParser 是 DSLParser 单例', () => {
    expect(dslParser).toBeInstanceOf(DSLParser)
  })

  it('parseJSON 对合法 JSON 返回 success=true 且带 workflow', () => {
    const result = parser.parseJSON(
      JSON.stringify({
        name: 'wf',
        nodes: [
          { id: 's', type: 'start' },
          { id: 'e', type: 'end' },
        ],
        edges: [{ id: 'e1', from: 's', to: 'e' }],
      })
    )
    const r = ok(result)
    expect(r.workflow.name).toBe('wf')
    expect(r.workflow.nodes).toHaveLength(2)
    expect(r.errors).toEqual([])
    expect(Array.isArray(r.warnings)).toBe(true)
  })

  it('parseJSON 对畸形 JSON 返回失败且错误前缀为「JSON 解析失败」', () => {
    const result = parser.parseJSON('{ not json')
    expect(result.success).toBe(false)
    expect(result.workflow).toBeUndefined()
    expect(result.errors[0]).toMatch(/^JSON 解析失败: /)
    expect(result.warnings).toEqual([])
  })

  it('parseJSON 对空字符串返回失败（怪癖：JSON.parse("") 抛错）', () => {
    const result = parser.parseJSON('')
    expect(result.success).toBe(false)
    expect(result.errors[0]).toMatch(/^JSON 解析失败: /)
  })

  it('parseJSON 收到 null 时整段被 catch 兜住（怪癖：报错来自 parseDSL 内部而非 JSON 层）', () => {
    const result = parser.parseJSON('null')
    expect(result.success).toBe(false)
    expect(result.errors[0]).toMatch(/^JSON 解析失败: /)
  })

  it('parseJSON 收到数字字面量时给出「名称为空 + 至少一个节点」两条错误', () => {
    const result = parser.parseJSON('123')
    expect(result.success).toBe(false)
    expect(result.errors).toHaveLength(2)
    expect(result.errors).toContain('工作流名称不能为空')
    expect(result.errors).toContain('工作流必须包含至少一个节点')
  })

  it('缺少 name 时报错「工作流名称不能为空」', () => {
    const result = parseLoose(parser, { name: '', nodes: [{ id: 'a', type: 'start' }] })
    expect(result.success).toBe(false)
    expect(result.errors).toContain('工作流名称不能为空')
  })

  it('缺少 nodes 时报错「工作流必须包含至少一个节点」', () => {
    const result = parseLoose(parser, { name: 'wf', nodes: [] })
    expect(result.success).toBe(false)
    expect(result.errors).toContain('工作流必须包含至少一个节点')
  })

  it('name 与 nodes 同时非法时两条错误都返回且 workflow 为 undefined', () => {
    const result = parseLoose(parser, { name: '', nodes: [] })
    expect(result.success).toBe(false)
    expect(result.workflow).toBeUndefined()
    expect(result.errors.length).toBe(2)
  })
})

describe('T925 DSLParser — 工作流元数据与默认值', () => {
  let parser: DSLParser

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    parser = new DSLParser()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('缺省 id 走 `workflow_${Date.now()}`（怪癖：时间戳即 ID）', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.id).toBe(`workflow_${FIXED_NOW}`)
  })

  it('显式 id 优先于自动生成', () => {
    const r = ok(parseLoose(parser, { id: 'my_wf', name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.id).toBe('my_wf')
  })

  it('缺省 version 为 1', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.version).toBe(1)
  })

  it('version 为 0 时被 `|| 1` 吞掉（怪癖：0 变成 1）', () => {
    const r = ok(parseLoose(parser, { name: 'wf', version: 0, nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.version).toBe(1)
  })

  it('status 恒为 DRAFT', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.status).toBe(WorkflowStatus.DRAFT)
    expect(r.workflow.status).toBe(NodeStatus ? r.workflow.status : r.workflow.status)
  })

  it('metadata.createdBy / updatedBy 固定为 dsl_parser', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.metadata.createdBy).toBe('dsl_parser')
    expect(r.workflow.metadata.updatedBy).toBe('dsl_parser')
  })

  it('variables 缺省为空对象', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.config.variables).toEqual({})
  })

  it('variables 原样透传', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        variables: { a: 1, b: 'x' },
        nodes: [{ id: 'a', type: 'start' }],
      })
    )
    expect(r.workflow.config.variables).toEqual({ a: 1, b: 'x' })
  })
})

describe('T925 DSLParser — 节点类型规范化与节点默认值', () => {
  let parser: DSLParser

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    parser = new DSLParser()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('节点缺省 id 走 `node_${index}`', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ type: 'start' }, { type: 'end' }],
      })
    )
    expect(r.workflow.nodes[0]!.id).toBe('node_0')
    expect(r.workflow.nodes[1]!.id).toBe('node_1')
  })

  it('节点缺省 name 时回退到原始 type 字符串（怪癖：不会用「节点 N」）', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ type: 'start' }, { type: 'end' }],
      })
    )
    expect(r.workflow.nodes[0]!.name).toBe('start')
    expect(r.workflow.nodes[1]!.name).toBe('end')
  })

  it('节点 type 缺失时直接抛 TypeError（怪癖：normalizeNodeType 未防 undefined）', () => {
    expect(() => parseLoose(parser, { name: 'wf', nodes: [{ id: 'a' } as unknown as DSLNodeDefinition] })).toThrow(
      /toLowerCase/
    )
  })

  it('节点缺省 position 为 {x:100, y:index*100}', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
      })
    )
    expect(r.workflow.nodes[0]!.position).toEqual({ x: 100, y: 0 })
    expect(r.workflow.nodes[1]!.position).toEqual({ x: 100, y: 100 })
  })

  it('显式 position 被保留', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start', position: { x: 7, y: 9 } }],
      })
    )
    expect(r.workflow.nodes[0]!.position).toEqual({ x: 7, y: 9 })
  })

  it('节点 config 缺省为空对象', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.workflow.nodes[0]!.config).toEqual({})
  })

  it('类型别名映射：ai→AGENT、if→CONDITION、delay→WAIT', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          { id: 'a', type: 'ai' },
          { id: 'b', type: 'if' },
          { id: 'c', type: 'delay' },
        ],
      })
    )
    expect(r.workflow.nodes[0]!.type).toBe(NodeType.AGENT)
    expect(r.workflow.nodes[1]!.type).toBe(NodeType.CONDITION)
    expect(r.workflow.nodes[2]!.type).toBe(NodeType.WAIT)
  })

  it('类型别名映射：foreach→LOOP、call→SUBWORKFLOW、human→HUMAN_INPUT', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          { id: 'a', type: 'foreach' },
          { id: 'b', type: 'call' },
          { id: 'c', type: 'human' },
        ],
      })
    )
    expect(r.workflow.nodes[0]!.type).toBe(NodeType.LOOP)
    expect(r.workflow.nodes[1]!.type).toBe(NodeType.SUBWORKFLOW)
    expect(r.workflow.nodes[2]!.type).toBe(NodeType.HUMAN_INPUT)
  })

  it('类型大小写不敏感（怪癖：小写匹配失败时原样返回大写串）', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'START' }] }))
    expect(r.workflow.nodes[0]!.type).toBe(NodeType.START)
  })

  it('未知类型原样保留（怪癖：不报错）', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'custom_thing' }] }))
    expect(r.workflow.nodes[0]!.type).toBe('custom_thing')
  })
})

describe('T925 DSLParser — 专用配置抽取', () => {
  let parser: DSLParser

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    parser = new DSLParser()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('agent 节点抽取 agentConfig（怪癖：未提供的字段是 undefined 键而非省略）', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          {
            id: 'a',
            type: 'agent',
            agentId: 'agent-1',
            agentType: 'chat',
            prompt: 'hello',
            model: 'gpt-4',
            timeout: 30,
            retryCount: 2,
          },
        ],
      })
    )
    expect(r.workflow.nodes[0]!.agentConfig).toEqual({
      agentId: 'agent-1',
      agentType: 'chat',
      prompt: 'hello',
      model: 'gpt-4',
      timeout: 30,
      retryCount: 2,
    })
  })

  it('condition 节点抽取 conditionConfig，label 缺省为 true/false', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'c', type: 'condition', expression: 'x > 1' }],
      })
    )
    expect(r.workflow.nodes[0]!.conditionConfig).toEqual({
      expression: 'x > 1',
      trueLabel: 'true',
      falseLabel: 'false',
    })
  })

  it('condition 节点在缺少 expression 时回退到 condition 字段', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'c', type: 'condition', condition: 'y > 2', trueLabel: 'T', falseLabel: 'F' }],
      })
    )
    expect(r.workflow.nodes[0]!.conditionConfig).toEqual({
      expression: 'y > 2',
      trueLabel: 'T',
      falseLabel: 'F',
    })
  })

  it('condition 节点带 branches 时写入 config.advancedCondition', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          {
            id: 'c',
            type: 'condition',
            expression: 'x',
            branches: [{ expression: 'x > 1', label: 'big' }],
            defaultBranch: 'small',
          },
        ],
      })
    )
    const cfg = r.workflow.nodes[0]!.config as Record<string, unknown>
    expect(cfg.advancedCondition).toEqual({
      branches: [{ expression: 'x > 1', label: 'big' }],
      defaultBranch: 'small',
    })
  })

  it('wait 节点抽取 waitConfig，duration 缺省为 undefined', () => {
    const r = ok(
      parseLoose(parser, { name: 'wf', nodes: [{ id: 'w', type: 'wait', duration: 5, event: 'done' }] })
    )
    expect(r.workflow.nodes[0]!.waitConfig).toEqual({ duration: 5, waitForEvent: 'done' })
  })

  it('wait 节点 duration 缺省时回退到 wait 字段', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'w', type: 'wait', wait: 3 }] }))
    expect(r.workflow.nodes[0]!.waitConfig).toEqual({ duration: 3, waitForEvent: undefined })
  })

  it('loop 节点抽取 loopConfig，type 缺省 fixed、item/index 变量名缺省值', () => {
    const r = ok(
      parseLoose(parser, { name: 'wf', nodes: [{ id: 'l', type: 'loop', iterations: 3 }] })
    )
    expect(r.workflow.nodes[0]!.loopConfig).toEqual({
      type: 'fixed',
      iterations: 3,
      condition: undefined,
      collection: undefined,
      itemVariable: 'item',
      indexVariable: 'index',
      maxIterations: undefined,
    })
  })

  it('loop 节点的 loopType 字段决定 config.type', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'l', type: 'loop', loopType: 'forEach', collection: 'items', item: 'it' }],
      })
    )
    const cfg = r.workflow.nodes[0]!.loopConfig as unknown as Record<string, unknown>
    expect(cfg.type).toBe('forEach')
    expect(cfg.collection).toBe('items')
    expect(cfg.itemVariable).toBe('it')
  })

  it('subworkflow 节点抽取 subWorkflowConfig，workflowId 支持 workflowId / targetWorkflow 两种来源', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          { id: 's1', type: 'subworkflow', workflowId: 'w1' },
          { id: 's2', type: 'subworkflow', targetWorkflow: 'w2' },
        ],
      })
    )
    const c1 = r.workflow.nodes[0]!.subWorkflowConfig as unknown as Record<string, unknown>
    const c2 = r.workflow.nodes[1]!.subWorkflowConfig as unknown as Record<string, unknown>
    expect(c1.workflowId).toBe('w1')
    expect(c2.workflowId).toBe('w2')
  })

  it('subworkflow 节点的 workflowVersion 取自节点 version 字段（怪癖：与工作流 version 同名）', () => {
    const r = ok(
      parseLoose(parser, { name: 'wf', nodes: [{ id: 's', type: 'subworkflow', workflowId: 'w1', version: 3 }] })
    )
    const cfg = r.workflow.nodes[0]!.subWorkflowConfig as unknown as Record<string, unknown>
    expect(cfg.workflowVersion).toBe(3)
  })

  it('parallel 节点带 branches 时写入 config.parallel 并给默认策略', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          {
            id: 'p',
            type: 'parallel',
            branches: [{ id: 'b1', name: 'B1' }],
          },
        ],
      })
    )
    const cfg = r.workflow.nodes[0]!.config as Record<string, unknown>
    expect(cfg.parallel).toEqual({
      branches: [{ id: 'b1', name: 'B1' }],
      failureStrategy: 'continue_on_error',
      aggregationStrategy: 'all',
    })
  })

  it('parallel 节点缺省时不会生成 config.parallel', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'p', type: 'parallel' }] }))
    const cfg = r.workflow.nodes[0]!.config as Record<string, unknown>
    expect(cfg.parallel).toBeUndefined()
  })
})

describe('T925 DSLParser — 边与连线语法', () => {
  let parser: DSLParser

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    parser = new DSLParser()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('边缺省 id 走 `edge_${from}_${to}`', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
        edges: [{ from: 'a', to: 'b' }],
      })
    )
    expect(r.workflow.edges[0]!.id).toBe('edge_a_b')
  })

  it('边缺省 type 为 SEQUENCE', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
        edges: [{ from: 'a', to: 'b' }],
      })
    )
    expect(r.workflow.edges[0]!.type).toBe(EdgeType.SEQUENCE)
  })

  it('边 type 命中枚举时原样使用', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
        edges: [{ from: 'a', to: 'b', type: 'condition' }],
      })
    )
    expect(r.workflow.edges[0]!.type).toBe(EdgeType.CONDITION)
  })

  it('边 type 大写串无法归一化，回退 SEQUENCE（怪癖：归一化比较的是枚举值而非键名）', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
        edges: [{ from: 'a', to: 'b', type: 'PARALLEL' }],
      })
    )
    expect(r.workflow.edges[0]!.type).toBe(EdgeType.SEQUENCE)
  })

  it('边 type 完全未知时回退 SEQUENCE（怪癖：静默降级）', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
        edges: [{ from: 'a', to: 'b', type: 'teleport' }],
      })
    )
    expect(r.workflow.edges[0]!.type).toBe(EdgeType.SEQUENCE)
  })

  it('边带 condition 时写入 conditionConfig', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
        edges: [{ from: 'a', to: 'b', condition: 'x>1', label: 'yes' }],
      })
    )
    expect(r.workflow.edges[0]!.conditionConfig).toEqual({ condition: 'x>1', label: 'yes' })
  })

  it('connections 快捷语法 "a -> b -> c" 生成 2 条边，id 为 edge_0/edge_1', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          { id: 'a', type: 'start' },
          { id: 'b', type: 'agent' },
          { id: 'c', type: 'end' },
        ],
        connections: ['a -> b -> c'],
      })
    )
    expect(r.workflow.edges).toHaveLength(2)
    expect(r.workflow.edges[0]!.id).toBe('edge_0')
    expect(r.workflow.edges[0]!.source).toBe('a')
    expect(r.workflow.edges[0]!.target).toBe('b')
    expect(r.workflow.edges[1]!.source).toBe('b')
    expect(r.workflow.edges[1]!.target).toBe('c')
    expect(r.workflow.edges[0]!.type).toBe(EdgeType.SEQUENCE)
  })

  it('connections 条件语法 "a --[cond]--> b" 解析出 condition/label（但源节点被污染）', () => {
    const result = parseLoose(parser, {
      name: 'wf',
      nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
      connections: ['a --[x > 1]--> b'],
    })
    // 怪癖：split(/\s*->\s*/) 先把 "--[x > 1]-->" 拆坏，
    // 条件正则 /^(.+?)\s*--\[(.+?)\]--$/ 匹配不上，source 残留 "--[x > 1]-"
    expect(result.success).toBe(false)
    expect(result.errors[0]).toBe('边的源节点不存在: a --[x > 1]-')
  })

  it('connections 无空格写法 "a->b" 正常解析（怪癖：必须紧贴箭头）', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
        connections: ['a->b'],
      })
    )
    expect(r.workflow.edges[0]!.source).toBe('a')
    expect(r.workflow.edges[0]!.target).toBe('b')
  })

  it('connections "a --> b" 被拆坏导致源节点不存在（怪癖）', () => {
    const result = parseLoose(parser, {
      name: 'wf',
      nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
      connections: ['a --> b'],
    })
    expect(result.success).toBe(false)
    expect(result.errors[0]).toBe('边的源节点不存在: a -')
  })

  it('connections 只有一段时不产生边（怪癖：需要至少两段）', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }],
        connections: ['a'],
      })
    )
    expect(r.workflow.edges).toHaveLength(0)
  })

  it('edges 与 connections 同时存在时两类边合并', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          { id: 'a', type: 'start' },
          { id: 'b', type: 'agent' },
          { id: 'c', type: 'end' },
        ],
        edges: [{ id: 'x', from: 'a', to: 'b' }],
        connections: ['b -> c'],
      })
    )
    expect(r.workflow.edges).toHaveLength(2)
    expect(r.workflow.edges.map(e => e.id)).toEqual(['x', 'edge_0'])
  })

  it('边引用不存在的源节点时解析失败', () => {
    const result = parseLoose(parser, {
      name: 'wf',
      nodes: [{ id: 'a', type: 'start' }],
      edges: [{ from: 'ghost', to: 'a' }],
    })
    expect(result.success).toBe(false)
    expect(result.errors).toContain('边的源节点不存在: ghost')
    expect(result.workflow).toBeUndefined()
  })

  it('边引用不存在的目标节点时解析失败', () => {
    const result = parseLoose(parser, {
      name: 'wf',
      nodes: [{ id: 'a', type: 'start' }],
      edges: [{ from: 'a', to: 'ghost' }],
    })
    expect(result.success).toBe(false)
    expect(result.errors).toContain('边的目标节点不存在: ghost')
  })
})

describe('T925 DSLParser — 校验警告', () => {
  let parser: DSLParser

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    parser = new DSLParser()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('缺少开始节点时给出警告但仍成功', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'end' }] }))
    expect(r.warnings).toContain('工作流没有开始节点')
  })

  it('缺少结束节点时给出警告但仍成功', () => {
    const r = ok(parseLoose(parser, { name: 'wf', nodes: [{ id: 'a', type: 'start' }] }))
    expect(r.warnings).toContain('工作流没有结束节点')
  })

  it('多个开始节点时给出「将使用第一个」警告', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          { id: 'a', type: 'start' },
          { id: 'b', type: 'start' },
          { id: 'c', type: 'end' },
        ],
      })
    )
    expect(r.warnings).toContain('工作流有多个开始节点，将使用第一个')
  })

  it('孤立节点给出警告', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [
          { id: 'a', type: 'start' },
          { id: 'lonely', type: 'agent' },
          { id: 'b', type: 'end' },
        ],
      })
    )
    expect(r.warnings).toContain('节点 lonely 是孤立节点')
  })

  it('start/end 节点即使孤立也不算孤立节点', () => {
    const r = ok(
      parseLoose(parser, {
        name: 'wf',
        nodes: [{ id: 'a', type: 'start' }, { id: 'b', type: 'end' }],
      })
    )
    expect(r.warnings.filter(w => w.includes('孤立节点'))).toHaveLength(0)
  })
})

describe('T925 DSLParser — YAML 子集解析', () => {
  let parser: DSLParser

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_NOW)
    parser = new DSLParser()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('parseYAML 解析顶层字段 name/description/version/id', () => {
    const yaml = [
      'id: yaml_wf',
      'name: yaml workflow',
      'description: 描述',
      'version: 2',
      'nodes:',
      '  - id: n1',
      '    type: start',
      '  - id: n2',
      '    type: end',
    ].join('\n')
    const r = ok(parser.parseYAML(yaml))
    expect(r.workflow.id).toBe('yaml_wf')
    expect(r.workflow.name).toBe('yaml workflow')
    expect(r.workflow.description).toBe('描述')
    expect(r.workflow.version).toBe(2)
    expect(r.workflow.nodes).toHaveLength(2)
  })

  it('parseYAML 节点 type 缺省为 agent（怪癖：默认值写死且与节点 id 一样为空串起步）', () => {
    const yaml = ['name: wf', 'nodes:', '  - id: n1'].join('\n')
    const r = ok(parser.parseYAML(yaml))
    expect(r.workflow.nodes[0]!.type).toBe(NodeType.AGENT)
  })

  it('parseYAML 解析 variables 段落并做类型推断', () => {
    const yaml = [
      'name: wf',
      'variables:',
      '  count: 5',
      '  flag: true',
      '  label: "hi"',
      'nodes:',
      '  - id: n1',
      '    type: start',
    ].join('\n')
    const r = ok(parser.parseYAML(yaml))
    expect(r.workflow.config.variables).toEqual({ count: 5, flag: true, label: 'hi' })
  })

  it('parseYAML 跳过空行与 # 注释', () => {
    const yaml = ['# 注释', '', 'name: wf', 'nodes:', '  - id: n1', '    type: start'].join('\n')
    const r = ok(parser.parseYAML(yaml))
    expect(r.workflow.name).toBe('wf')
  })

  it('parseYAML 顶层 value 含冒号时保留冒号（split 后 join 还原）', () => {
    const yaml = ['name: a: b', 'nodes:', '  - id: n1', '    type: start'].join('\n')
    const r = ok(parser.parseYAML(yaml))
    expect(r.workflow.name).toBe('a: b')
  })

  it('parseYAML 顶层未知字段被忽略', () => {
    const yaml = ['name: wf', 'unknown: 1', 'nodes:', '  - id: n1', '    type: start'].join('\n')
    const r = ok(parser.parseYAML(yaml))
    expect(r.workflow.name).toBe('wf')
  })

  it('parseYAML 双引号未闭合时返回失败并提示格式错误', () => {
    const yaml = ['name: wf', 'variables:', '  label: "hi', 'nodes:', '  - id: n1'].join('\n')
    const result = parser.parseYAML(yaml)
    expect(result.success).toBe(false)
    expect(result.errors[0]).toMatch(/^YAML 解析失败: /)
    expect(result.errors[0]).toContain('格式错误')
  })

  it('parseYAML 单引号未闭合时返回失败', () => {
    const yaml = ['name: wf', 'variables:', "  label: 'hi"].join('\n')
    const result = parser.parseYAML(yaml)
    expect(result.success).toBe(false)
    expect(result.errors[0]).toContain('单引号未闭合')
  })

  it('parseYAML 数组缺少闭合符时返回失败', () => {
    const yaml = ['name: wf', 'variables:', '  list: [1, 2'].join('\n')
    const result = parser.parseYAML(yaml)
    expect(result.success).toBe(false)
    expect(result.errors[0]).toContain('数组缺少闭合符号')
  })

  it('parseYAML 对象缺少闭合符时返回失败', () => {
    const yaml = ['name: wf', 'variables:', '  obj: {"a": 1'].join('\n')
    const result = parser.parseYAML(yaml)
    expect(result.success).toBe(false)
    expect(result.errors[0]).toContain('对象缺少闭合符号')
  })

  it('parseYAML 合法数组/对象被 JSON.parse 成结构', () => {
    const yaml = [
      'name: wf',
      'variables:',
      '  list: [1, 2]',
      '  obj: {"a": 1}',
      'nodes:',
      '  - id: n1',
      '    type: start',
    ].join('\n')
    const r = ok(parser.parseYAML(yaml))
    expect(r.workflow.config.variables).toEqual({ list: [1, 2], obj: { a: 1 } })
  })

  it('parseYAML 名字为空时按校验失败处理', () => {
    const result = parser.parseYAML('name:\nnodes:\n  - id: n1')
    expect(result.success).toBe(false)
    expect(result.errors).toContain('工作流名称不能为空')
  })

  it('parseYAML 没有节点时按校验失败处理', () => {
    const result = parser.parseYAML('name: wf')
    expect(result.success).toBe(false)
    expect(result.errors).toContain('工作流必须包含至少一个节点')
  })
})
