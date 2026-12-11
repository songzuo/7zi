/**
 * T893 — TaskQueueView 直测（生产面 src/lib/agents/scheduler/dashboard/TaskQueueView.tsx）
 *
 * 规则：
 * - 真 import 被测组件，不 vi.mock 被测文件本身。
 * - 只 mock 数据源 ../stores/scheduler-store（允许）。
 * - 只锁现状，不断言理想行为；发现的源码缺陷写入报告，不改源码。
 */

import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'

import type { Task } from '../../models/task-model'
import type { AgentCapability } from '../../models/agent-capability'

// ---------------------------------------------------------------------------
// store mock
// ---------------------------------------------------------------------------

const mockState = {
  tasks: [] as Task[],
  agents: [] as AgentCapability[],
  selectedTaskId: null as string | null,
  isLoading: false,
  error: null as string | null,
  selectTask: vi.fn(),
  manualAssign: vi.fn(),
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

// 动态 import：保证 store mock 已生效
const { TaskQueueView } = await import('../TaskQueueView')

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const BASE = 1_700_000_000_000

function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    type: 'general',
    priority: 'medium',
    requiredCapabilities: [],
    estimatedDuration: 30,
    dependencies: [],
    status: 'pending',
    createdAt: BASE,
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

const agentA = makeAgent({
  agentId: 'agent-a',
  name: 'Alpha',
  capabilities: {
    techStack: ['ts'],
    taskTypes: ['general', 'research'],
    concurrency: 2,
    avgResponseTime: 5,
    successRate: 0.9,
  },
})

const agentB = makeAgent({
  agentId: 'agent-b',
  name: 'Beta',
  availability: false,
  capabilities: {
    techStack: ['go'],
    taskTypes: ['general'],
    concurrency: 1,
    avgResponseTime: 9,
    successRate: 0.5,
  },
})

beforeEach(() => {
  mockState.tasks = []
  mockState.agents = []
  mockState.selectedTaskId = null
  mockState.isLoading = false
  mockState.error = null
  mockState.selectTask.mockReset()
  mockState.manualAssign.mockReset()
  mockState.refresh.mockReset()
  mockState.manualAssign.mockReturnValue(null)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

/** 找到 Reassign 下拉框（唯一含 "Assign to..." 选项的 select） */
function findAssignSelect(container: HTMLElement): HTMLSelectElement {
  const list = Array.from(container.querySelectorAll('select')) as HTMLSelectElement[]
  const found = list.find(s =>
    Array.from(s.options).some(o => o.textContent === 'Assign to...')
  )
  if (!found) throw new Error('assign select not found')
  return found
}

// ---------------------------------------------------------------------------
// 渲染 / 空态 / 加载 / 错误
// ---------------------------------------------------------------------------

describe('TaskQueueView — 渲染与状态分支', () => {
  it('渲染标题与说明文案', () => {
    render(<TaskQueueView />)
    expect(screen.getByText('Task Queue')).toBeInTheDocument()
    expect(screen.getByText('View and manage all tasks in the scheduler')).toBeInTheDocument()
  })

  it('挂载时调用 refresh()', () => {
    render(<TaskQueueView />)
    expect(mockState.refresh).toHaveBeenCalled()
  })

  it('isLoading 且无任务时只渲染 loading 转圈，不渲染标题', () => {
    mockState.isLoading = true
    const { container } = render(<TaskQueueView />)
    expect(screen.queryByText('Task Queue')).not.toBeInTheDocument()
    expect(container.querySelector('.animate-spin')).toBeTruthy()
  })

  it('isLoading 但已有任务时仍渲染完整界面（loading 条件要求 tasks.length === 0）', () => {
    mockState.isLoading = true
    mockState.tasks = [makeTask({ id: 't1', title: '任务一' })]
    render(<TaskQueueView />)
    expect(screen.getByText('Task Queue')).toBeInTheDocument()
    expect(screen.getByText('任务一')).toBeInTheDocument()
  })

  it('无任务时渲染空态提示', () => {
    render(<TaskQueueView />)
    expect(screen.getByText('No tasks found')).toBeInTheDocument()
    expect(
      screen.getByText('Try adjusting your filters or add some tasks to the queue.')
    ).toBeInTheDocument()
  })

  it('有 error 时渲染错误横幅', () => {
    mockState.error = '调度器炸了'
    render(<TaskQueueView />)
    expect(screen.getByText('调度器炸了')).toBeInTheDocument()
  })

  it('无 error 时不渲染错误横幅', () => {
    render(<TaskQueueView />)
    expect(screen.queryByText('调度器炸了')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 列表渲染 / 统计 / 分组排序
// ---------------------------------------------------------------------------

describe('TaskQueueView — 列表与统计', () => {
  it('渲染任务标题与描述', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: '写文档', description: '详细的描述文本' }),
    ]
    render(<TaskQueueView />)
    expect(screen.getByText('写文档')).toBeInTheDocument()
    expect(screen.getByText('详细的描述文本')).toBeInTheDocument()
  })

  it('无描述时不渲染描述段落', () => {
    mockState.tasks = [makeTask({ id: 't1', title: '写文档' })]
    const { container } = render(<TaskQueueView />)
    expect(container.querySelectorAll('p.line-clamp-2')).toHaveLength(0)
  })

  it('统计卡片反映总数/待分配/已分配/进行中/紧急/逾期', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', status: 'pending' }),
      makeTask({ id: 't2', title: 'b', status: 'assigned' }),
      makeTask({ id: 't3', title: 'c', status: 'in_progress' }),
      makeTask({
        id: 't4',
        title: 'd',
        status: 'pending',
        priority: 'urgent',
        deadline: BASE - 100_000,
      }),
    ]
    render(<TaskQueueView />)
    const card = (label: string) => {
      // 统计卡片的 label 是一个 div（同名 option 文本不参与），取其父级卡片容器
      const el = screen.getAllByText(label).find(e => e.tagName === 'DIV')
      if (!el) throw new Error('stat label not found: ' + label)
      return el.parentElement as HTMLElement
    }
    expect(within(card('Total Tasks')).getByText('4')).toBeInTheDocument()
    expect(within(card('Pending')).getByText('2')).toBeInTheDocument()
    expect(within(card('Assigned')).getByText('1')).toBeInTheDocument()
    expect(within(card('In Progress')).getByText('1')).toBeInTheDocument()
    expect(within(card('Urgent')).getByText('1')).toBeInTheDocument()
    expect(within(card('Overdue')).getByText('1')).toBeInTheDocument()
  })

  it('按优先级分组渲染分组标题与计数（单复数）', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', priority: 'urgent' }),
      makeTask({ id: 't2', title: 'b', priority: 'urgent' }),
      makeTask({ id: 't3', title: 'c', priority: 'low' }),
    ]
    render(<TaskQueueView />)
    // 分组标题与卡片内徽标文本同名，因此用 getAllByText 断言出现次数
    expect(screen.getAllByText('URGENT')).toHaveLength(3) // 1 组标题 + 2 张卡片徽标
    expect(screen.getByText('2 tasks')).toBeInTheDocument()
    expect(screen.getByText('1 task')).toBeInTheDocument()
    expect(screen.getAllByText('LOW')).toHaveLength(2) // 1 组标题 + 1 张卡片徽标
  })

  it('排序：urgent 分组排在 low 之前', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: '低优先', priority: 'low' }),
      makeTask({ id: 't2', title: '高优先', priority: 'urgent' }),
    ]
    const { container } = render(<TaskQueueView />)
    const text = container.textContent || ''
    expect(text.indexOf('高优先')).toBeLessThan(text.indexOf('低优先'))
  })

  it('同优先级：有 deadline 的排前面且按 deadline 升序，无 deadline 的按 createdAt 升序', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'later', priority: 'high', deadline: BASE + 5000 }),
      makeTask({ id: 't2', title: 'earlier', priority: 'high', deadline: BASE + 1000 }),
      makeTask({ id: 't3', title: 'newer', priority: 'high', createdAt: BASE + 999 }),
      makeTask({ id: 't4', title: 'older', priority: 'high', createdAt: BASE - 999 }),
    ]
    const { container } = render(<TaskQueueView />)
    const text = container.textContent || ''
    expect(text.indexOf('earlier')).toBeLessThan(text.indexOf('later'))
    expect(text.indexOf('older')).toBeLessThan(text.indexOf('newer'))
  })

  it('渲染 priority / status 徽标文本', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', priority: 'high', status: 'in_progress' }),
    ]
    render(<TaskQueueView />)
    // 'HIGH' 同时出现在分组标题与卡片徽标
    expect(screen.getAllByText('HIGH')).toHaveLength(2)
    expect(screen.getByText('in progress')).toBeInTheDocument()
  })

  it('已分配任务渲染 Agent 名称，未分配渲染 Pending Assignment', () => {
    mockState.agents = [agentA]
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', assignedAgent: 'agent-a' }),
      makeTask({ id: 't2', title: 'b' }),
    ]
    render(<TaskQueueView />)
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.getByText('⏳ Pending Assignment')).toBeInTheDocument()
  })

  it('emoji 按 Agent 中文名映射，未知名回退 🤖', () => {
    mockState.agents = [
      makeAgent({ agentId: 'x1', name: '架构师' }),
      makeAgent({ agentId: 'x2', name: '不认识的人' }),
    ]
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', assignedAgent: 'x1' }),
      makeTask({ id: 't2', title: 'b', assignedAgent: 'x2' }),
    ]
    render(<TaskQueueView />)
    expect(screen.getByText('🏗️')).toBeInTheDocument()
    expect(screen.getByText('🤖')).toBeInTheDocument()
  })

  it('渲染依赖数量（单复数）与能力标签 +N more', () => {
    mockState.tasks = [
      makeTask({
        id: 't1',
        title: 'a',
        dependencies: ['d1'],
        requiredCapabilities: ['ts', 'go', 'rust', 'java', 'zig'],
      }),
    ]
    const { container } = render(<TaskQueueView />)
    expect(container.textContent).toContain('Dependencies: 1 task')
    expect(screen.getByText('+2 more')).toBeInTheDocument()
    expect(screen.getByText('ts')).toBeInTheDocument()
  })

  it('多依赖渲染复数 tasks', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', dependencies: ['d1', 'd2'] }),
    ]
    const { container } = render(<TaskQueueView />)
    expect(container.textContent).toContain('Dependencies: 2 tasks')
  })

  it('已逾期任务渲染 OVERDUE 标记', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', deadline: BASE - 100_000, status: 'pending' }),
    ]
    render(<TaskQueueView />)
    expect(screen.getByText('⚠️ OVERDUE')).toBeInTheDocument()
  })

  it('1 小时内到期且未逾期渲染 SOON 标记', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', deadline: Date.now() + 30 * 60 * 1000, status: 'pending' }),
    ]
    render(<TaskQueueView />)
    expect(screen.getByText('⏰ SOON')).toBeInTheDocument()
  })

  it('已逾期的 completed 任务不渲染 OVERDUE（卡片侧排除 completed）', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', deadline: BASE - 100_000, status: 'completed' }),
    ]
    render(<TaskQueueView />)
    expect(screen.queryByText('⚠️ OVERDUE')).not.toBeInTheDocument()
  })

  it('统计卡 Overdue 口径与卡片不一致：已逾期的 completed 任务仍计入 Overdue 计数', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', deadline: BASE - 100_000, status: 'completed' }),
    ]
    render(<TaskQueueView />)
    const el = screen.getAllByText('Overdue').find(e => e.tagName === 'DIV')
    const card = el?.parentElement as HTMLElement
    // 卡片不显示 OVERDUE，但统计卡计数包含它（源码 stats.overdue 未排除 completed）
    expect(screen.queryByText('⚠️ OVERDUE')).not.toBeInTheDocument()
    expect(within(card).getByText('1')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 筛选 / 排序交互
// ---------------------------------------------------------------------------

describe('TaskQueueView — 筛选与搜索', () => {
  const setup = () => {
    mockState.tasks = [
      makeTask({
        id: 't1',
        title: 'Alpha任务',
        status: 'pending',
        priority: 'urgent',
        type: 'research',
      }),
      makeTask({ id: 't2', title: 'Beta任务', status: 'completed', priority: 'low', type: 'testing' }),
      makeTask({
        id: 't3',
        title: 'Gamma任务',
        status: 'pending',
        priority: 'medium',
        type: 'design',
        description: '关于 rust 的说明',
        requiredCapabilities: ['Rust'],
      }),
    ]
    return render(<TaskQueueView />)
  }

  it('按状态筛选只保留匹配任务', () => {
    const { container } = setup()
    const selects = container.querySelectorAll('select')
    fireEvent.change(selects[0], { target: { value: 'pending' } })
    expect(screen.getByText('Alpha任务')).toBeInTheDocument()
    expect(screen.queryByText('Beta任务')).not.toBeInTheDocument()
    expect(screen.getByText('Gamma任务')).toBeInTheDocument()
  })

  it('按优先级筛选只保留匹配任务', () => {
    const { container } = setup()
    const selects = container.querySelectorAll('select')
    fireEvent.change(selects[1], { target: { value: 'urgent' } })
    expect(screen.getByText('Alpha任务')).toBeInTheDocument()
    expect(screen.queryByText('Gamma任务')).not.toBeInTheDocument()
  })

  it('按类型筛选只保留匹配任务', () => {
    const { container } = setup()
    const selects = container.querySelectorAll('select')
    fireEvent.change(selects[2], { target: { value: 'design' } })
    expect(screen.getByText('Gamma任务')).toBeInTheDocument()
    expect(screen.queryByText('Alpha任务')).not.toBeInTheDocument()
  })

  it('搜索命中标题（大小写不敏感）', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'gamma' } })
    expect(screen.getByText('Gamma任务')).toBeInTheDocument()
    expect(screen.queryByText('Alpha任务')).not.toBeInTheDocument()
  })

  it('搜索命中描述', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'rust' } })
    expect(screen.getByText('Gamma任务')).toBeInTheDocument()
    expect(screen.queryByText('Beta任务')).not.toBeInTheDocument()
  })

  it('搜索命中任务 ID', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 't2' } })
    expect(screen.getByText('Beta任务')).toBeInTheDocument()
    expect(screen.queryByText('Alpha任务')).not.toBeInTheDocument()
  })

  it('搜索命中 requiredCapabilities', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', requiredCapabilities: ['Rust'] }),
      makeTask({ id: 't2', title: 'b' }),
    ]
    const { container } = render(<TaskQueueView />)
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'rust' } })
    expect(screen.getByText('a')).toBeInTheDocument()
    expect(screen.queryByText('b')).not.toBeInTheDocument()
  })

  it('筛选到无匹配时渲染空态', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: '不存在的关键词' } })
    expect(screen.getByText('No tasks found')).toBeInTheDocument()
  })

  it('激活筛选后才出现 Clear Filters 按钮，点击后重置全部筛选', () => {
    const { container } = setup()
    expect(screen.queryByText('Clear Filters')).not.toBeInTheDocument()
    const selects = container.querySelectorAll('select')
    fireEvent.change(selects[0], { target: { value: 'pending' } })
    fireEvent.click(screen.getByText('Clear Filters'))
    expect((selects[0] as HTMLSelectElement).value).toBe('all')
    expect(screen.getByText('Beta任务')).toBeInTheDocument()
  })

  it('搜索关键词非空也会激活 Clear Filters 按钮', () => {
    const { container } = setup()
    const input = container.querySelector('input[type="text"]') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Alpha' } })
    expect(screen.getByText('Clear Filters')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 交互：按钮 / 重新分配 / 取消 / 选择
// ---------------------------------------------------------------------------

describe('TaskQueueView — 交互', () => {
  it('点击任务卡片调用 selectTask(taskId)', () => {
    mockState.tasks = [makeTask({ id: 't1', title: '任务一' })]
    render(<TaskQueueView />)
    fireEvent.click(screen.getByText('任务一'))
    expect(mockState.selectTask).toHaveBeenCalledWith('t1')
  })

  it('再次点击已选任务调用 selectTask(null)（toggle）', () => {
    mockState.selectedTaskId = 't1'
    mockState.tasks = [makeTask({ id: 't1', title: '任务一' })]
    render(<TaskQueueView />)
    fireEvent.click(screen.getByText('任务一'))
    expect(mockState.selectTask).toHaveBeenCalledWith(null)
  })

  it('Reassign 按钮切换出下拉框，只列出可用且支持该任务类型的 Agent', () => {
    mockState.agents = [agentA, agentB]
    mockState.tasks = [makeTask({ id: 't1', title: '任务一', type: 'general' })]
    const { container } = render(<TaskQueueView />)
    fireEvent.click(screen.getByText('Reassign'))
    const select = findAssignSelect(container)
    const options = Array.from(select.options).map(o => o.value)
    expect(options).toContain('agent-a')
    expect(options).not.toContain('agent-b')
  })

  it('下拉框选项文本包含 Agent 名与并发数', () => {
    mockState.agents = [agentA]
    mockState.tasks = [makeTask({ id: 't1', title: '任务一', type: 'general' })]
    const { container } = render(<TaskQueueView />)
    fireEvent.click(screen.getByText('Reassign'))
    const select = findAssignSelect(container)
    expect(Array.from(select.options).map(o => o.textContent)).toContain('Alpha (2 tasks)')
  })

  it('选择 Agent 后调用 manualAssign(taskId, agentId, "user") 并 refresh', async () => {
    mockState.agents = [agentA]
    mockState.tasks = [makeTask({ id: 't1', title: '任务一', type: 'general' })]
    const { container } = render(<TaskQueueView />)
    fireEvent.click(screen.getByText('Reassign'))
    const select = findAssignSelect(container)
    fireEvent.change(select, { target: { value: 'agent-a' } })
    await waitFor(() => {
      expect(mockState.manualAssign).toHaveBeenCalledWith('t1', 'agent-a', 'user')
    })
    expect(mockState.refresh).toHaveBeenCalled()
  })

  it('Cancel 按钮先弹 confirm，确认后 alert 未实现提示', () => {
    const confirmSpy = vi.fn(() => true)
    const alertSpy = vi.fn()
    vi.stubGlobal('confirm', confirmSpy)
    vi.stubGlobal('alert', alertSpy)
    mockState.tasks = [makeTask({ id: 't1', title: '任务一' })]
    render(<TaskQueueView />)
    fireEvent.click(screen.getByText('Cancel'))
    expect(confirmSpy).toHaveBeenCalledWith('Are you sure you want to cancel this task?')
    expect(alertSpy).toHaveBeenCalledWith('Task cancellation not yet implemented')
    vi.unstubAllGlobals()
  })

  it('Cancel 在 confirm 返回 false 时不触发 alert', () => {
    const confirmSpy = vi.fn(() => false)
    const alertSpy = vi.fn()
    vi.stubGlobal('confirm', confirmSpy)
    vi.stubGlobal('alert', alertSpy)
    mockState.tasks = [makeTask({ id: 't1', title: '任务一' })]
    render(<TaskQueueView />)
    fireEvent.click(screen.getByText('Cancel'))
    expect(alertSpy).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('manualAssign 抛错时捕获并 alert 错误提示', async () => {
    const alertSpy = vi.fn()
    vi.stubGlobal('alert', alertSpy)
    mockState.agents = [agentA]
    mockState.tasks = [makeTask({ id: 't1', title: '任务一', type: 'general' })]
    mockState.manualAssign.mockImplementation(() => {
      throw new Error('boom')
    })
    const { container } = render(<TaskQueueView />)
    fireEvent.click(screen.getByText('Reassign'))
    const select = findAssignSelect(container)
    fireEvent.change(select, { target: { value: 'agent-a' } })
    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith('Failed to reassign task. Please try again.')
    })
    vi.unstubAllGlobals()
  })

  it('点击 Reassign / Cancel 不触发卡片本身的 selectTask（stopPropagation）', () => {
    mockState.tasks = [makeTask({ id: 't1', title: '任务一' })]
    render(<TaskQueueView />)
    fireEvent.click(screen.getByText('Cancel'))
    expect(mockState.selectTask).not.toHaveBeenCalled()
  })

  it('非 pending/assigned 状态的任务不显示 Reassign / Cancel 按钮', () => {
    mockState.tasks = [makeTask({ id: 't1', title: '任务一', status: 'completed' })]
    render(<TaskQueueView />)
    expect(screen.queryByText('Reassign')).not.toBeInTheDocument()
    expect(screen.queryByText('Cancel')).not.toBeInTheDocument()
    expect(screen.getByText('Task is completed')).toBeInTheDocument()
  })

  it('assigned 状态仍显示 Reassign / Cancel 按钮', () => {
    mockState.tasks = [makeTask({ id: 't1', title: '任务一', status: 'assigned' })]
    render(<TaskQueueView />)
    expect(screen.getByText('Reassign')).toBeInTheDocument()
    expect(screen.getByText('Cancel')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 可访问性
// ---------------------------------------------------------------------------

describe('TaskQueueView — 可访问性', () => {
  it('渲染筛选控件的可读 label 文案', () => {
    render(<TaskQueueView />)
    expect(screen.getByText('Search')).toBeInTheDocument()
    expect(screen.getByText('Status')).toBeInTheDocument()
    expect(screen.getByText('Priority')).toBeInTheDocument()
    expect(screen.getByText('Type')).toBeInTheDocument()
  })

  it('三个筛选下拉均为 combobox 角色，搜索框为 textbox 角色', () => {
    const { container } = render(<TaskQueueView />)
    expect(screen.getAllByRole('combobox')).toHaveLength(3)
    expect(screen.getByRole('textbox')).toBe(
      container.querySelector('input[type="text"]') as HTMLElement
    )
  })

  it('任务标题使用 heading 语义', () => {
    mockState.tasks = [makeTask({ id: 't1', title: '标题任务' })]
    render(<TaskQueueView />)
    expect(screen.getByRole('heading', { level: 3, name: '标题任务' })).toBeInTheDocument()
  })

  it('页面主标题是 h2', () => {
    render(<TaskQueueView />)
    expect(screen.getByRole('heading', { level: 2, name: 'Task Queue' })).toBeInTheDocument()
  })

  it('任务类型图标带 title 属性', () => {
    mockState.tasks = [makeTask({ id: 't1', title: 'a', type: 'research' })]
    const { container } = render(<TaskQueueView />)
    expect(container.querySelector('[title="Type: research"]')).toBeTruthy()
  })

  it('OVERDUE 标记带 title="Overdue"', () => {
    mockState.tasks = [
      makeTask({ id: 't1', title: 'a', deadline: BASE - 100_000, status: 'pending' }),
    ]
    const { container } = render(<TaskQueueView />)
    expect(container.querySelector('[title="Overdue"]')).toBeTruthy()
  })
})
