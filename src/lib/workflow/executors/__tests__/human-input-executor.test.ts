/**
 * HumanInputNodeExecutor 单测（T946 补测：三只外部执行器之二——HumanInput）。
 *
 * 契约要点（源码逐行确认）：
 * - validate: 缺 id/name/humanInputConfig；formSchema.fields 非数组或为空；
 *   字段缺 name/type/label、type 不在白名单、select 无 options（空数组亦报错）；
 *   requiredApprovals<1、timeout<0。
 * - execute 正常路径（无 timeout 配置时默认 waitForInput 300 → min(300,5000)ms 轮询）：
 *   轮询期内无外部提交则在 ~300ms 后自行生成 mockInput 并 SUCCESS；
 *   mockInput 规则：text/textarea→defaultValue||`模拟输入: ${label}`；number→defaultValue||42；
 *   select→defaultValue||options[0]||''；checkbox→defaultValue||true；date→defaultValue||今日日期。
 * - execute 超时路径：config.timeout(秒) → timeoutAt=now+timeout*1000；
 *   waitForInput 用 timeout 值（秒数当 ms 用，见缺陷 D2）轮询 min(timeout,5000)ms 后无提交 →
 *   若此时 Date.now()>timeoutAt 则 FAILED/HUMAN_INPUT_TIMEOUT、retryable=false 并删除 pending。
 * - execute 幂等路径：completedInputs 已有 → 立即 SUCCESS 返回已提交数据 + 新 submittedAt。
 * - submitInput: 无 pending 抛错；验证失败（必填/类型/min-max/pattern/select 选项/date）抛错
 *   且不消耗 pending；成功则存入 completedInputs 并删 pending，execute 轮询随即退出取真实提交。
 * - getPendingTasks/getPendingTask/cancelTask/clearCompletedInputs（instanceId 前缀过滤）。
 *
 * 已知缺陷（仅在本文件钉住现状、报告中单列，不改源码）：
 * D-HI1 execute 里 `waitForInput(taskKey, config.timeout || 300)` 把秒级 timeout 当毫秒传，
 *      且轮询上限 min(timeout, 5000) —— timeout=1(秒) 时只等 1ms 就走超时判定，
 *      实际等待时长与 timeoutAt 的秒级差值脱节（本文件用例钉住「timeout=0.05 秒配置下
 *      轮询 50ms 后超时 FAILED」）。
 * D-HI2（已修，T946 fix commit）：轮询期 submitInput 成功后，execute 曾无条件
 *      generateMockInput 并覆盖 completedInputs，真实提交被静默丢弃（确定性覆写）。
 *      修复后优先取 completedInputs 中已存真实输入；本文件三处 submit 用例为回归钉。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { NodeType, NodeStatus, WorkflowNode } from '@/types/workflow'
import { createExecutionContext, type ExecutionContext } from '../../types'
import { HumanInputNodeExecutor } from '../human-input-executor'

const FIELDS = [
  { name: 'title', type: 'text' as const, label: '标题', required: true },
  { name: 'count', type: 'number' as const, label: '数量', validation: { min: 1, max: 10 } },
  { name: 'level', type: 'select' as const, label: '等级', options: ['low', 'high'] },
  { name: 'agree', type: 'checkbox' as const, label: '同意' },
  { name: 'when', type: 'date' as const, label: '日期' },
]

const node = (over: Partial<WorkflowNode> = {}): WorkflowNode => ({
  id: 'n1',
  type: NodeType.HUMAN_INPUT,
  name: '人工输入节点',
  position: { x: 0, y: 0 },
  humanInputConfig: { formSchema: { fields: FIELDS } } as any,
  ...over,
})

const ctx = (over: Partial<WorkflowNode> = {}, instanceId = 'inst-1'): ExecutionContext =>
  createExecutionContext(instanceId, 'wf-1', node(over), {}, {})

async function startAndSettle(ex: HumanInputNodeExecutor, c: ExecutionContext) {
  const p = ex.execute(c)
  await vi.waitFor(() => expect(ex.getPendingTask(c.instanceId, c.node.id)).toBeDefined())
  return p
}

afterEach(() => {
  vi.useRealTimers()
})

describe('HumanInputNodeExecutor · canHandle', () => {
  const ex = new HumanInputNodeExecutor()
  it('仅处理 HUMAN_INPUT', () => {
    expect(ex.canHandle(NodeType.HUMAN_INPUT)).toBe(true)
    expect(ex.canHandle(NodeType.AGENT)).toBe(false)
    expect(ex.canHandle(NodeType.START)).toBe(false)
  })
})

describe('HumanInputNodeExecutor · validate', () => {
  const ex = new HumanInputNodeExecutor()
  it('合法配置通过', () => {
    expect(ex.validate(node())).toEqual({ valid: true, errors: [] })
  })
  it('缺 id/name/humanInputConfig 分别报错', () => {
    expect(ex.validate(node({ id: '' })).errors).toContain('人工输入节点必须包含 ID')
    expect(ex.validate(node({ name: '' })).errors).toContain('人工输入节点必须包含名称')
    const r = ex.validate(node({ humanInputConfig: undefined }))
    expect(r.errors).toContain('人工输入节点必须配置 humanInputConfig')
  })
  it('formSchema.fields 缺失/非数组 → 报错；空数组 → 另一条错误', () => {
    expect(ex.validate(node({ humanInputConfig: { formSchema: {} } as any })).errors)
      .toContain('人工输入节点必须配置 formSchema.fields')
    expect(ex.validate(node({ humanInputConfig: { formSchema: { fields: 'x' } } as any })).errors)
      .toContain('人工输入节点必须配置 formSchema.fields')
    expect(ex.validate(node({ humanInputConfig: { formSchema: { fields: [] } } as any })).errors)
      .toContain('人工输入节点必须包含至少一个表单字段')
  })
  it('字段缺 name/type/label 与非法 type、select 无 options 逐项报错', () => {
    const fields = [
      { name: '', type: 'text', label: 'A' },
      { name: 'b', type: '', label: 'B' },
      { name: 'c', type: 'text', label: '' },
      { name: 'd', type: 'richtext', label: 'D' },
      { name: 'e', type: 'select', label: 'E' },
      { name: 'f', type: 'select', label: 'F', options: [] },
    ]
    const errs = ex.validate(node({ humanInputConfig: { formSchema: { fields } } as any })).errors
    expect(errs).toContain('表单字段 0 缺少 name')
    expect(errs).toContain('表单字段 b 缺少 type')
    expect(errs).toContain('表单字段 c 缺少 label')
    expect(errs).toContain('表单字段 d 的 type 无效: richtext')
    expect(errs).toContain('表单字段 e (select 类型) 必须包含 options')
    expect(errs).toContain('表单字段 f (select 类型) 必须包含 options')
  })
  it('requiredApprovals<1、timeout<0 报错；合法值不报错', () => {
    const base = { formSchema: { fields: FIELDS } }
    expect(ex.validate(node({ humanInputConfig: { ...base, requiredApprovals: 0 } as any })).errors)
      .toContain('requiredApprovals 必须大于 0')
    expect(ex.validate(node({ humanInputConfig: { ...base, timeout: -1 } as any })).errors)
      .toContain('timeout 不能为负数')
    expect(ex.validate(node({ humanInputConfig: { ...base, requiredApprovals: 2, timeout: 30 } as any })))
      .toEqual({ valid: true, errors: [] })
  })
})

describe('HumanInputNodeExecutor · execute 成功路径（无外部提交 → mockInput）', () => {
  it('SUCCESS 且按字段类型生成 mock 值（含 defaultValue 优先）', async () => {
    const ex = new HumanInputNodeExecutor()
    const fields = [
      { name: 't', type: 'text', label: '文本', defaultValue: 'DV' },
      { name: 'ta', type: 'textarea', label: '长文本' },
      { name: 'n', type: 'number', label: '数' },
      { name: 's', type: 'select', label: '选', options: ['a', 'b'] },
      { name: 'c', type: 'checkbox', label: '勾' },
      { name: 'd', type: 'date', label: '日' },
    ]
    const c = ctx({ humanInputConfig: { formSchema: { fields } } as any })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).t).toBe('DV')
    expect((r.output as any).ta).toBe('模拟输入: 长文本')
    expect((r.output as any).n).toBe(42)
    expect((r.output as any).s).toBe('a')
    expect((r.output as any).c).toBe(true)
    expect((r.output as any).d).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect((r.output as any).submittedAt).toBeTruthy()
    // 完成后 pending 已清理
    expect(ex.getPendingTask('inst-1', 'n1')).toBeUndefined()
  })
  it('外部 submitInput 在轮询期内到达 → 返回真实提交值而非 mock', async () => {
    const ex = new HumanInputNodeExecutor()
    const c = ctx()
    const p = startAndSettle(ex, c)
    ex.submitInput('inst-1', 'n1', { title: '真实标题', count: 5, level: 'high', agree: true, when: '2026-01-02' })
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).title).toBe('真实标题')
    expect((r.output as any).level).toBe('high')
  })
  it('第二次 execute 同实例同节点 → 命中 completedInputs 立即 SUCCESS（幂等）', async () => {
    const ex = new HumanInputNodeExecutor()
    await ex.execute(ctx())
    const t0 = Date.now()
    const r2 = await ex.execute(ctx())
    expect(Date.now() - t0).toBeLessThan(300) // 未再进入 300ms 轮询等待 mock
    expect(r2.status).toBe(NodeStatus.SUCCESS)
    expect((r2.output as any).title).toBe('模拟输入: 标题')
    expect(r2.logs.map((l) => l.message)).toContain('使用已提交的人工输入')
  })
})

describe('HumanInputNodeExecutor · execute 超时路径', () => {
  it('timeout(秒)=0.05 且无人提交 → FAILED/HUMAN_INPUT_TIMEOUT、retryable=false、pending 清理', async () => {
    const ex = new HumanInputNodeExecutor()
    const c = ctx({ humanInputConfig: { formSchema: { fields: FIELDS }, timeout: 0.05 } as any })
    const r = await ex.execute(c)
    expect(r.status).toBe(NodeStatus.FAILED)
    expect(r.error?.code).toBe('HUMAN_INPUT_TIMEOUT')
    expect(r.error?.retryable).toBe(false)
    expect(r.error?.message).toBe('人工输入超时')
    expect(ex.getPendingTask('inst-1', 'n1')).toBeUndefined()
    expect(c.logs.map((l) => l.message)).toContain('人工输入超时')
  })
  it('timeout 内提交到达（fake timers 推进轮询）→ 不超时、返回提交值', async () => {
    vi.useFakeTimers()
    const ex = new HumanInputNodeExecutor()
    const c = ctx({ humanInputConfig: { formSchema: { fields: FIELDS }, timeout: 5 } as any })
    const p = ex.execute(c)
    await vi.advanceTimersByTimeAsync(0)
    // 此时 timeoutAt = now+5000ms，轮询上限 min(5,5000)=5ms；先提交再推进
    ex.submitInput('inst-1', 'n1', { title: 't', count: 3, level: 'low', agree: false, when: '2026-01-01' })
    await vi.advanceTimersByTimeAsync(6000)
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).title).toBe('t')
  })
})

describe('HumanInputNodeExecutor · submitInput 校验', () => {
  async function withPending(ex: HumanInputNodeExecutor) {
    const c = ctx()
    const p = startAndSettle(ex, c)
    return p
  }
  it('无 pending 任务时抛错', () => {
    const ex = new HumanInputNodeExecutor()
    expect(() => ex.submitInput('nope', 'nope', {})).toThrow(/未找到待处理的人工输入任务/)
  })
  it('必填缺失/类型错误/min-max/pattern/select 非法/date 非法 均抛错且 pending 不被消耗', async () => {
    const fields = [
      ...FIELDS,
      { name: 'code', type: 'text', label: '编码', validation: { pattern: '^\\d+$' } },
    ]
    const ex = new HumanInputNodeExecutor()
    const c = ctx({ humanInputConfig: { formSchema: { fields } } as any })
    const p = startAndSettle(ex, c)

    const ok = { title: 't', count: 5, level: 'low', agree: true, when: '2026-01-01', code: '123' }
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, title: '' })).toThrow(/标题 是必填项/)
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, count: 'x' })).toThrow(/数量 必须是数字/)
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, count: 0 })).toThrow(/数量 不能小于 1/)
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, count: 99 })).toThrow(/数量 不能大于 10/)
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, level: 'mid' })).toThrow(/等级 的值无效/)
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, agree: 'yes' })).toThrow(/同意 必须是布尔值/)
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, when: '不是日期' })).toThrow(/日期 不是有效的日期/)
    expect(() => ex.submitInput('inst-1', 'n1', { ...ok, code: 'abc' })).toThrow(/编码 格式不正确/)

    // 校验失败不消耗 pending；随后合法提交成功
    expect(ex.getPendingTask('inst-1', 'n1')).toBeDefined()
    ex.submitInput('inst-1', 'n1', ok)
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
    expect((r.output as any).code).toBe('123')
  })
})

describe('HumanInputNodeExecutor · 任务管理 API', () => {
  it('getPendingTasks/getPendingTask 在轮询期可见、cancelTask 后不可见', async () => {
    const ex = new HumanInputNodeExecutor()
    const c = ctx()
    const p = ex.execute(c)
    await vi.waitFor(() => expect(ex.getPendingTasks()).toHaveLength(1))
    const task = ex.getPendingTask('inst-1', 'n1')
    expect(task?.instanceId).toBe('inst-1')
    expect(task?.nodeId).toBe('n1')
    expect(task?.timeoutAt).toBeUndefined() // 未配置 timeout
    ex.cancelTask('inst-1', 'n1')
    expect(ex.getPendingTask('inst-1', 'n1')).toBeUndefined()
    // cancel 后轮询仍走完 → mockInput 路径 SUCCESS（cancelTask 只删 pending 映射）
    const r = await p
    expect(r.status).toBe(NodeStatus.SUCCESS)
  })
  it('clearCompletedInputs 按实例前缀清理/全清', async () => {
    const ex = new HumanInputNodeExecutor()
    await ex.execute(ctx({}, 'inst-A'))
    await ex.execute(ctx({}, 'inst-B'))
    ex.clearCompletedInputs('inst-A')
    // A 已清 → 再次 execute 重新等待 mock（约 300ms）；B 仍命中幂等（即时）
    const t0 = Date.now()
    const rb = await ex.execute(ctx({}, 'inst-B'))
    expect(Date.now() - t0).toBeLessThan(300)
    expect(rb.logs.map((l) => l.message)).toContain('使用已提交的人工输入')
    const ra = await ex.execute(ctx({}, 'inst-A'))
    expect(ra.logs.map((l) => l.message)).not.toContain('使用已提交的人工输入')
    ex.clearCompletedInputs()
    const rb2 = await ex.execute(ctx({}, 'inst-B'))
    expect(rb2.logs.map((l) => l.message)).not.toContain('使用已提交的人工输入')
  })
  it('timeout 配置后 pending 任务含 timeoutAt', async () => {
    const ex = new HumanInputNodeExecutor()
    const c = ctx({ humanInputConfig: { formSchema: { fields: FIELDS }, timeout: 60 } as any })
    const p = ex.execute(c)
    await vi.waitFor(() => expect(ex.getPendingTask('inst-1', 'n1')).toBeDefined())
    const task = ex.getPendingTask('inst-1', 'n1')!
    expect(task.timeoutAt).toBeInstanceOf(Date)
    expect(task.timeoutAt!.getTime()).toBeGreaterThan(Date.now())
    ex.cancelTask('inst-1', 'n1')
    await p
  })
})
