/**
 * T893 — ScheduleHistory 直测（生产面 src/lib/agents/scheduler/dashboard/ScheduleHistory.tsx）
 *
 * 覆盖：初始渲染/空态、统计、列表渲染、置信度条、筛选（结果类型/Agent/搜索）、
 *       展开详情、分页、加载与错误分支、可访问性属性。
 *
 * 规则：真 import 被测组件，只 mock 数据源 store。
 */

import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import '@testing-library/jest-dom'

import type { ScheduleDecision } from '../../models/schedule-decision'
import type { AgentCapability } from '../../models/agent-capability'

// ---------------------------------------------------------------------------
// store mock
// ---------------------------------------------------------------------------

const mockState = {
  recentDecisions: [] as ScheduleDecision[],
  agents: [] as AgentCapability[],
  isLoading: false,
  error: null as string | null,
  refresh: vi.fn(),
}

vi.mock('../../stores/scheduler-store', () => {
  const mockStore = vi.fn(() => mockState)
  Object.defineProperty(mockStore, 'getState', {
    value: () => mockState,
    writable: true,
  })
  return { useSchedulerStore: mockStore }
})

const { ScheduleHistory } = await import('../ScheduleHistory')

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const BASE = 1_700_000_000_000

function makeDecision(
  overrides: Partial<ScheduleDecision> & { taskId: string }
): ScheduleDecision {
  return {
    assignedAgent: 'architect',
    confidence: 0.85,
    reasoning: '因为负载最低所以分配',
    alternativeAgents: [],
    estimatedCompletion: BASE + 60_000,
    decisionTime: BASE,
    scores: {
      capability: 0.9,
      load: 0.8,
      performance: 0.7,
      response: 0.6,
      total: 0.75,
    },
    ...overrides,
  }
}

function makeAgent(overrides: Partial<AgentCapability> & { agentId: string }): AgentCapability {
  return {
    name: overrides.agentId,
    provider: 'minimax',
    role: 'role',
    capabilities: {
      techStack: ['ts'],
      taskTypes: ['general'],
      concurrency: 3,
      avgResponseTime: 5,
      successRate: 0.9,
    },
    currentLoad: 10,
    availability: true,
    lastActiveTime: BASE,
    ...overrides,
  } as AgentCapability
}

const architect = makeAgent({ agentId: 'architect', name: '架构师' })
const executor = makeAgent({ agentId: 'executor', name: '执行者' })

beforeEach(() => {
  mockState.recentDecisions = []
  mockState.agents = []
  mockState.isLoading = false
  mockState.error = null
  mockState.refresh.mockReset()
})

// ---------------------------------------------------------------------------
// 渲染 / 空态 / 加载 / 错误
// ---------------------------------------------------------------------------

describe('ScheduleHistory — 渲染与状态分支', () => {
  it('渲染标题与说明文案', () => {
    render(<ScheduleHistory />)
    expect(screen.getByText('调度历史')).toBeInTheDocument()
    expect(screen.getByText('查看所有调度决策的详细记录')).toBeInTheDocument()
  })

  it('挂载时调用 refresh()', () => {
    render(<ScheduleHistory />)
    expect(mockState.refresh).toHaveBeenCalled()
  })

  it('isLoading 且无决策时只渲染 loading 转圈', () => {
    mockState.isLoading = true
    const { container } = render(<ScheduleHistory />)
    expect(screen.queryByText('调度历史')).not.toBeInTheDocument()
    expect(container.querySelector('.animate-spin')).toBeTruthy()
  })

  it('isLoading 但已有决策时仍渲染完整界面', () => {
    mockState.isLoading = true
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    expect(screen.getByText('调度历史')).toBeInTheDocument()
  })

  it('无决策时渲染空态', () => {
    render(<ScheduleHistory />)
    expect(screen.getByText('没有找到调度决策')).toBeInTheDocument()
    expect(
      screen.getByText('尚未有任何调度决策记录，或筛选条件无匹配结果')
    ).toBeInTheDocument()
  })

  it('有 error 时渲染错误横幅', () => {
    mockState.error = '历史加载失败'
    render(<ScheduleHistory />)
    expect(screen.getByText('历史加载失败')).toBeInTheDocument()
  })

  it('底部渲染记录计数', () => {
    render(<ScheduleHistory />)
    expect(screen.getByText('显示 0 / 0 条记录')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 统计
// ---------------------------------------------------------------------------

describe('ScheduleHistory — 统计', () => {
  it('统计卡片反映总数/自动调度/手动干预/平均置信度', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', confidence: 0.8 }),
      makeDecision({ taskId: 't2', confidence: 0.6, manualOverride: true, overrideBy: 'me' }),
    ]
    render(<ScheduleHistory />)
    const card = (label: string) => {
      const el = screen.getAllByText(label).find(e => e.tagName === 'DIV')
      if (!el) throw new Error('stat label not found: ' + label)
      return el.parentElement as HTMLElement
    }
    expect(within(card('总决策数')).getByText('2')).toBeInTheDocument()
    expect(within(card('自动调度')).getByText('1')).toBeInTheDocument()
    expect(within(card('手动干预')).getByText('1')).toBeInTheDocument()
    expect(within(card('平均置信度')).getByText('70.0%')).toBeInTheDocument()
  })

  it('无决策时平均置信度为 0.0%', () => {
    render(<ScheduleHistory />)
    const el = screen.getAllByText('平均置信度').find(e => e.tagName === 'DIV')
    expect((el?.parentElement as HTMLElement).textContent).toContain('0.0%')
  })
})

// ---------------------------------------------------------------------------
// 列表渲染
// ---------------------------------------------------------------------------

describe('ScheduleHistory — 决策列表渲染', () => {
  it('渲染 Agent 名称与任务 ID', () => {
    mockState.agents = [architect]
    mockState.recentDecisions = [makeDecision({ taskId: 'task-42' })]
    render(<ScheduleHistory />)
    expect(screen.getByText('架构师')).toBeInTheDocument()
    expect(screen.getByText('Task: task-42')).toBeInTheDocument()
  })

  it('Agent 不在列表中时回退为 Unknown Agent', () => {
    mockState.agents = []
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    expect(screen.getByText('Unknown Agent')).toBeInTheDocument()
  })

  it('渲染置信度百分比', () => {
    mockState.recentDecisions = [makeDecision({ taskId: 't1', confidence: 0.4231 })]
    render(<ScheduleHistory />)
    // 42.3% 同时出现在置信度条与「平均置信度」统计卡
    expect(screen.getAllByText('42.3%').length).toBeGreaterThanOrEqual(1)
  })

  it('高/中/低置信度对应不同进度条颜色类', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', confidence: 0.9 }),
      makeDecision({ taskId: 't2', confidence: 0.65, decisionTime: BASE + 1 }),
      makeDecision({ taskId: 't3', confidence: 0.2, decisionTime: BASE + 2 }),
    ]
    const { container } = render(<ScheduleHistory />)
    expect(container.querySelector('.bg-green-500')).toBeTruthy()
    expect(container.querySelector('.bg-yellow-500')).toBeTruthy()
    expect(container.querySelector('.bg-red-500')).toBeTruthy()
  })

  it('渲染分配原因摘要', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', reasoning: '因为负载最低所以分配' }),
    ]
    render(<ScheduleHistory />)
    expect(screen.getByText('分配原因:')).toBeInTheDocument()
    expect(screen.getAllByText('因为负载最低所以分配').length).toBeGreaterThanOrEqual(1)
  })

  it('无 reasoning 时不渲染 分配原因 标签', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', reasoning: '' }),
    ]
    render(<ScheduleHistory />)
    expect(screen.queryByText('分配原因:')).not.toBeInTheDocument()
  })

  it('自动决策渲染 SUCCESSFUL 徽标', () => {
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    expect(screen.getByText('✅ SUCCESSFUL')).toBeInTheDocument()
  })

  it('手动干预决策渲染 MANUAL 徽标与操作者信息', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', manualOverride: true, overrideBy: '张三' }),
    ]
    render(<ScheduleHistory />)
    expect(screen.getByText('👤 MANUAL')).toBeInTheDocument()
    expect(screen.getByText('👤 手动干预')).toBeInTheDocument()
    expect(screen.getByText('操作者: 张三')).toBeInTheDocument()
  })

  it('手动干预缺 overrideBy 时回退为 Unknown / user', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', manualOverride: true }),
    ]
    render(<ScheduleHistory />)
    expect(screen.getByText('操作者: Unknown')).toBeInTheDocument()
    expect(screen.getByText('原因: Manual override by user')).toBeInTheDocument()
  })

  it('渲染备选 Agent，超过 3 个时显示 +N', () => {
    mockState.agents = [
      architect,
      executor,
      makeAgent({ agentId: 'tester', name: '测试员' }),
      makeAgent({ agentId: 'designer', name: '设计师' }),
    ]
    mockState.recentDecisions = [
      makeDecision({
        taskId: 't1',
        alternativeAgents: ['executor', 'tester', 'designer', 'architect'],
      }),
    ]
    render(<ScheduleHistory />)
    expect(screen.getByText('备选 Agent:')).toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
  })

  it('备选 Agent 不在 agents 列表中时只渲染标题、不渲染该备选项', () => {
    mockState.agents = [architect]
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', alternativeAgents: ['ghost-agent'] }),
    ]
    const { container } = render(<ScheduleHistory />)
    // 源码只对列表长度做判断，未知备选仅在 map 内被跳过
    expect(screen.getByText('备选 Agent:')).toBeInTheDocument()
    expect(container.textContent).not.toContain('ghost-agent')
  })

  it('渲染预计完成时间', () => {
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    expect(screen.getByText('预计完成:')).toBeInTheDocument()
  })

  it('estimatedCompletion 为 0 时不渲染预计完成', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', estimatedCompletion: 0 }),
    ]
    render(<ScheduleHistory />)
    expect(screen.queryByText('预计完成:')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 展开详情
// ---------------------------------------------------------------------------

describe('ScheduleHistory — 展开详情', () => {
  it('默认折叠，点击 查看详情 后展开评分详情与元信息', () => {
    mockState.recentDecisions = [makeDecision({ taskId: 'task-42' })]
    render(<ScheduleHistory />)
    expect(screen.queryByText('完整分配原因:')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('查看详情'))
    expect(screen.getByText('完整分配原因:')).toBeInTheDocument()
    expect(screen.getByText('评分详情:')).toBeInTheDocument()
    expect(screen.getByText('决策时间:')).toBeInTheDocument()
    expect(screen.getByText('任务 ID:')).toBeInTheDocument()
    expect(screen.getByText('Agent ID:')).toBeInTheDocument()
  })

  it('展开后按钮文案变为 收起详情，再点一次折叠', () => {
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    fireEvent.click(screen.getByText('查看详情'))
    fireEvent.click(screen.getByText('收起详情'))
    expect(screen.queryByText('完整分配原因:')).not.toBeInTheDocument()
    expect(screen.getByText('查看详情')).toBeInTheDocument()
  })

  it('展开后渲染各评分项（两位小数）', () => {
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    fireEvent.click(screen.getByText('查看详情'))
    expect(screen.getByText('capability:')).toBeInTheDocument()
    expect(screen.getByText('0.90')).toBeInTheDocument()
    expect(screen.getByText('total:')).toBeInTheDocument()
    expect(screen.getByText('0.75')).toBeInTheDocument()
  })

  it('多张卡片可独立展开', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', decisionTime: BASE }),
      makeDecision({ taskId: 't2', decisionTime: BASE + 1 }),
    ]
    render(<ScheduleHistory />)
    const toggles = screen.getAllByText('查看详情')
    fireEvent.click(toggles[0])
    expect(screen.getAllByText('收起详情')).toHaveLength(1)
    expect(screen.getAllByText('查看详情')).toHaveLength(1)
  })

  it('无 scores 字段时不渲染 评分详情', () => {
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', scores: undefined as never }),
    ]
    render(<ScheduleHistory />)
    fireEvent.click(screen.getByText('查看详情'))
    expect(screen.queryByText('评分详情:')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 筛选
// ---------------------------------------------------------------------------

describe('ScheduleHistory — 筛选', () => {
  const setup = () => {
    mockState.agents = [architect, executor]
    mockState.recentDecisions = [
      makeDecision({ taskId: 't1', assignedAgent: 'architect', reasoning: '自动分配原因' }),
      makeDecision({
        taskId: 't2',
        assignedAgent: 'executor',
        reasoning: '人工覆盖原因',
        manualOverride: true,
        overrideBy: 'me',
        decisionTime: BASE + 1,
      }),
    ]
    return render(<ScheduleHistory />)
  }

  it('结果类型下拉可选项为 全部/自动调度/手动干预', () => {
    const { container } = setup()
    const select = container.querySelector('select') as HTMLSelectElement
    expect(Array.from(select.options).map(o => o.value)).toEqual(['all', 'successful', 'manual'])
  })

  it('筛选 自动调度 只保留非手动决策', () => {
    const { container } = setup()
    const select = container.querySelector('select') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'successful' } })
    expect(screen.getByText('Task: t1')).toBeInTheDocument()
    expect(screen.queryByText('Task: t2')).not.toBeInTheDocument()
  })

  it('筛选 手动干预 只保留手动决策', () => {
    const { container } = setup()
    const select = container.querySelector('select') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'manual' } })
    expect(screen.getByText('Task: t2')).toBeInTheDocument()
    expect(screen.queryByText('Task: t1')).not.toBeInTheDocument()
  })

  it('按 Agent 筛选只保留该 Agent 的决策', () => {
    const { container } = setup()
    const selects = container.querySelectorAll('select')
    fireEvent.change(selects[1], { target: { value: 'executor' } })
    expect(screen.getByText('Task: t2')).toBeInTheDocument()
    expect(screen.queryByText('Task: t1')).not.toBeInTheDocument()
  })

  it('Agent 下拉选项包含 emoji 与名称', () => {
    const { container } = setup()
    const selects = container.querySelectorAll('select')
    const agentSelect = selects[1] as HTMLSelectElement
    expect(Array.from(agentSelect.options).map(o => o.textContent)).toContain('🏗️ 架构师')
  })

  it('搜索命中 Agent 名称', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: '架构师' } })
    expect(screen.getByText('Task: t1')).toBeInTheDocument()
    expect(screen.queryByText('Task: t2')).not.toBeInTheDocument()
  })

  it('搜索命中任务 ID', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 't2' } })
    expect(screen.getByText('Task: t2')).toBeInTheDocument()
    expect(screen.queryByText('Task: t1')).not.toBeInTheDocument()
  })

  it('搜索命中分配原因', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: '人工覆盖' } })
    expect(screen.getByText('Task: t2')).toBeInTheDocument()
    expect(screen.queryByText('Task: t1')).not.toBeInTheDocument()
  })

  it('筛选无匹配时渲染空态', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'zzz-不存在' } })
    expect(screen.getByText('没有找到调度决策')).toBeInTheDocument()
  })

  it('底部计数随筛选变化', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 't1' } })
    expect(screen.getByText('显示 1 / 1 条记录')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 分页
// ---------------------------------------------------------------------------

describe('ScheduleHistory — 分页', () => {
  const makeMany = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      makeDecision({ taskId: `t${i + 1}`, decisionTime: BASE + i })
    )

  it('不超过一页时不渲染分页控件', () => {
    mockState.recentDecisions = makeMany(5)
    render(<ScheduleHistory />)
    expect(screen.queryByText('上一页')).not.toBeInTheDocument()
    expect(screen.queryByText('下一页')).not.toBeInTheDocument()
  })

  it('超过 10 条时渲染分页控件且首页只显示 10 条', () => {
    mockState.recentDecisions = makeMany(25)
    render(<ScheduleHistory />)
    expect(screen.getByText('上一页')).toBeInTheDocument()
    expect(screen.getByText('下一页')).toBeInTheDocument()
    expect(screen.getByText('显示 10 / 25 条记录')).toBeInTheDocument()
  })

  it('点击下一页切换到第二页', () => {
    mockState.recentDecisions = makeMany(25)
    render(<ScheduleHistory />)
    fireEvent.click(screen.getByText('下一页'))
    expect(screen.getByText('显示 10 / 25 条记录')).toBeInTheDocument()
    expect(screen.getByText('Task: t11')).toBeInTheDocument()
    expect(screen.queryByText('Task: t1')).not.toBeInTheDocument()
  })

  it('首页时 上一页 按钮 disabled', () => {
    mockState.recentDecisions = makeMany(25)
    render(<ScheduleHistory />)
    expect((screen.getByText('上一页').closest('button') as HTMLButtonElement).disabled).toBe(true)
  })

  it('最后一页时 下一页 按钮 disabled', () => {
    mockState.recentDecisions = makeMany(25)
    render(<ScheduleHistory />)
    fireEvent.click(screen.getByText('下一页'))
    fireEvent.click(screen.getByText('下一页'))
    fireEvent.click(screen.getByText('下一页'))
    expect((screen.getByText('下一页').closest('button') as HTMLButtonElement).disabled).toBe(true)
  })

  it('点击页码按钮直接跳转', () => {
    mockState.recentDecisions = makeMany(25)
    render(<ScheduleHistory />)
    fireEvent.click(screen.getByText('2'))
    expect(screen.getByText('Task: t11')).toBeInTheDocument()
  })

  it('改变筛选条件后页码重置为 1', () => {
    mockState.recentDecisions = makeMany(25)
    const { container } = render(<ScheduleHistory />)
    fireEvent.click(screen.getByText('下一页'))
    expect(screen.getByText('Task: t11')).toBeInTheDocument()
    const select = container.querySelector('select') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'successful' } })
    expect(screen.getByText('Task: t1')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 可访问性
// ---------------------------------------------------------------------------

describe('ScheduleHistory — 可访问性', () => {
  it('主标题为 h2', () => {
    render(<ScheduleHistory />)
    expect(screen.getByRole('heading', { level: 2, name: '调度历史' })).toBeInTheDocument()
  })

  it('渲染筛选控件的可读 label 文案', () => {
    render(<ScheduleHistory />)
    expect(screen.getByText('结果类型')).toBeInTheDocument()
    expect(screen.getByText('Agent')).toBeInTheDocument()
    expect(screen.getByText('搜索')).toBeInTheDocument()
  })

  it('两个下拉为 combobox 角色，搜索框为 textbox 角色', () => {
    render(<ScheduleHistory />)
    expect(screen.getAllByRole('combobox')).toHaveLength(2)
    expect(screen.getByRole('textbox')).toBeInTheDocument()
  })

  it('决策卡片标题是 h3', () => {
    mockState.agents = [architect]
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    expect(screen.getByRole('heading', { level: 3, name: '架构师' })).toBeInTheDocument()
  })

  it('置信度标签文案为 置信度', () => {
    mockState.recentDecisions = [makeDecision({ taskId: 't1' })]
    render(<ScheduleHistory />)
    expect(screen.getByText('置信度')).toBeInTheDocument()
  })
})
