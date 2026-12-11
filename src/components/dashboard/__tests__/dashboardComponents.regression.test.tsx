/**
 * @fileoverview 仪表盘组件边界回归测试（第70轮 T432）
 * @description 覆盖 ManualOverride / ScheduleHistory / AgentStatusPanel 在
 *          边界条件下的行为，防止后续改动破坏以下契约：
 *          1. 表单校验：标题空白 / 超长 / 定时未选时间 / 过去时间
 *          2. 高优先级任务必须走确认弹窗才真正创建
 *          3. 取消待处理任务必须二次确认
 *          4. 空列表 / 空数据 / 畸形数据不崩溃
 *          5. 可用率 0% 仍然渲染（不整块消失）
 *          6. 分页边界（首页禁用上一页 / 末页禁用下一页）
 *
 * 只使用 mock store，不改生产代码路径。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// ============================================================================
// Mock store
// ============================================================================

const createMockAgent = (id: string, overrides: Record<string, unknown> = {}) => ({
  agentId: id,
  name: `Agent ${id}`,
  provider: 'minimax',
  role: 'Test Role',
  capabilities: {
    techStack: ['test'],
    taskTypes: ['testing'],
    concurrency: 3,
    avgResponseTime: 5,
    successRate: 0.95,
  },
  currentLoad: 20,
  availability: true,
  lastActiveTime: Date.now(),
  ...overrides,
})

const createMockTask = (id: string, overrides: Record<string, unknown> = {}) => ({
  id: `task-${id}`,
  type: 'testing',
  title: `Task ${id}`,
  description: 'Test task description',
  priority: 'medium',
  requiredCapabilities: [],
  estimatedDuration: 30,
  dependencies: [],
  status: 'pending',
  createdAt: Date.now(),
  ...overrides,
})

const mockStoreState = {
  agents: [createMockAgent('agent-1', { name: 'Idle Agent', currentLoad: 0 })],
  tasks: [] as unknown[],
  pendingTasks: [] as unknown[],
  stats: {
    totalTasks: 10,
    pendingTasks: 2,
    completedTasks: 7,
    failedTasks: 1,
    averageConfidence: 0.85,
  },
  isLoading: false,
  error: null as string | null,
  addTask: vi.fn(),
  manualAssign: vi.fn(),
  scheduleTask: vi.fn().mockResolvedValue({ taskId: 'test-task' }),
  completeTask: vi.fn(),
  refresh: vi.fn(),
}

vi.mock('@/lib/agents/scheduler/stores/scheduler-store', () => ({
  useSchedulerStore: vi.fn((selector: (state: typeof mockStoreState) => unknown) => {
    if (typeof selector === 'function') return selector(mockStoreState)
    return mockStoreState
  }),
  selectAgents: (state: typeof mockStoreState) => state.agents,
  selectTasks: (state: typeof mockStoreState) => state.tasks,
  selectPendingTasks: (state: typeof mockStoreState) => state.pendingTasks,
  selectStats: (state: typeof mockStoreState) => state.stats,
  selectAgentAvailability: (state: typeof mockStoreState) => ({
    available: state.agents.filter((a: any) => a.availability).length,
    total: state.agents.length,
    percentage:
      state.agents.length === 0
        ? 0
        : Math.round(
            (state.agents.filter((a: any) => a.availability).length / state.agents.length) * 100
          ),
  }),
}))

import { ManualOverride } from '../ManualOverride'
import { ScheduleHistory } from '../ScheduleHistory'
import { AgentStatusPanel } from '../AgentStatusPanel'

const titleInput = () => screen.getByPlaceholderText('例如：优化首页加载性能')

beforeEach(() => {
  vi.clearAllMocks()
  mockStoreState.agents = [createMockAgent('agent-1', { name: 'Idle Agent', currentLoad: 0 })]
  mockStoreState.tasks = []
  mockStoreState.pendingTasks = []
  mockStoreState.stats = {
    totalTasks: 10,
    pendingTasks: 2,
    completedTasks: 7,
    failedTasks: 1,
    averageConfidence: 0.85,
  }
  mockStoreState.isLoading = false
  mockStoreState.error = null
  mockStoreState.addTask = vi.fn()
  mockStoreState.manualAssign = vi.fn()
  mockStoreState.scheduleTask = vi.fn().mockResolvedValue({ taskId: 'test-task' })
  mockStoreState.completeTask = vi.fn()
  mockStoreState.refresh = vi.fn()
})

// ============================================================================
// ManualOverride 边界
// ============================================================================
describe('ManualOverride 边界回归', () => {
  it('空白标题应被判定为空（trim 后为空）', () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: '   ' } })
    fireEvent.click(screen.getByText('创建任务'))
    expect(screen.getByText('任务标题不能为空')).toBeInTheDocument()
    expect(mockStoreState.addTask).not.toHaveBeenCalled()
  })

  it('标题超过 200 字符应被拒绝', () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'A'.repeat(201) } })
    fireEvent.click(screen.getByText('创建任务'))
    expect(screen.getByText('任务标题不能超过 200 字符')).toBeInTheDocument()
    expect(mockStoreState.addTask).not.toHaveBeenCalled()
  })

  it('标题正好 200 字符应被接受', async () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'A'.repeat(200) } })
    fireEvent.click(screen.getByText('创建任务'))
    await waitFor(() => expect(mockStoreState.addTask).toHaveBeenCalled())
  })

  it('定时执行未选时间应报错', () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'Scheduled Task' } })
    fireEvent.change(screen.getByDisplayValue('立即执行'), { target: { value: 'scheduled' } })
    fireEvent.click(screen.getByText('创建任务'))
    expect(screen.getByText('请选择执行时间')).toBeInTheDocument()
    expect(mockStoreState.addTask).not.toHaveBeenCalled()
  })

  it('选择过去的时间应报「必须是未来时间」', () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'Past Task' } })
    fireEvent.change(screen.getByDisplayValue('立即执行'), { target: { value: 'scheduled' } })
    const dateInput = document.querySelector('input[type="datetime-local"]') as HTMLInputElement
    expect(dateInput).not.toBeNull()
    fireEvent.change(dateInput, { target: { value: '2020-01-01T10:00' } })
    fireEvent.click(screen.getByText('创建任务'))
    expect(screen.getByText('执行时间必须是未来时间')).toBeInTheDocument()
  })

  it('urgent 优先级必须先经确认弹窗，确认后才创建', async () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'Urgent Task' } })
    fireEvent.change(screen.getByDisplayValue('中优先级'), { target: { value: 'urgent' } })
    fireEvent.click(screen.getByText('创建任务'))

    expect(screen.getByText('确认创建高优先级任务')).toBeInTheDocument()
    expect(mockStoreState.addTask).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('取消'))
    expect(screen.queryByText('确认创建高优先级任务')).not.toBeInTheDocument()
    expect(mockStoreState.addTask).not.toHaveBeenCalled()
  })

  it('urgent 优先级确认后应真的创建任务', async () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'Urgent Task' } })
    fireEvent.change(screen.getByDisplayValue('中优先级'), { target: { value: 'urgent' } })
    fireEvent.click(screen.getByText('创建任务'))
    fireEvent.click(screen.getByText('确认创建'))

    await waitFor(() => expect(mockStoreState.addTask).toHaveBeenCalled())
    expect(mockStoreState.addTask.mock.calls[0][0]).toMatchObject({
      title: 'Urgent Task',
      priority: 'urgent',
    })
  })

  it('medium 优先级不应弹确认框，直接创建', async () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'Plain Task' } })
    fireEvent.click(screen.getByText('创建任务'))

    expect(screen.queryByText('确认创建高优先级任务')).not.toBeInTheDocument()
    await waitFor(() => expect(mockStoreState.addTask).toHaveBeenCalled())
  })

  it('指定 Agent 时应调用 manualAssign 并带上 admin', async () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'Assigned Task' } })
    fireEvent.change(screen.getByDisplayValue('自动选择'), { target: { value: 'agent-1' } })
    fireEvent.click(screen.getByText('创建任务'))

    await waitFor(() =>
      expect(mockStoreState.manualAssign).toHaveBeenCalledWith(
        expect.any(String),
        'agent-1',
        'admin'
      )
    )
  })

  it('未指定 Agent 时不应调用 manualAssign', async () => {
    render(<ManualOverride />)
    fireEvent.change(titleInput(), { target: { value: 'Auto Task' } })
    fireEvent.click(screen.getByText('创建任务'))

    await waitFor(() => expect(mockStoreState.addTask).toHaveBeenCalled())
    expect(mockStoreState.manualAssign).not.toHaveBeenCalled()
  })

  it('取消待处理任务需要二次确认', async () => {
    mockStoreState.pendingTasks = [createMockTask('1', { title: 'Pending Task 1' })]
    const onTaskCancelled = vi.fn()
    render(<ManualOverride onTaskCancelled={onTaskCancelled} />)

    fireEvent.click(screen.getByTitle('取消任务'))
    expect(mockStoreState.completeTask).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('确认取消'))
    await waitFor(() => expect(mockStoreState.completeTask).toHaveBeenCalled())
    expect(onTaskCancelled).toHaveBeenCalled()
  })

  it('空待处理列表应显示空状态且没有取消按钮', () => {
    mockStoreState.pendingTasks = []
    render(<ManualOverride />)
    expect(screen.getByText('暂无待处理任务')).toBeInTheDocument()
    expect(screen.queryByTitle('取消任务')).not.toBeInTheDocument()
  })

  it('Agent 列表为空时表单仍可渲染（不崩溃）', () => {
    mockStoreState.agents = []
    render(<ManualOverride />)
    expect(screen.getByText('手动创建任务')).toBeInTheDocument()
    expect(screen.getByText('自动选择')).toBeInTheDocument()
  })

  it('调度预览应反映所选 Agent 的负载', () => {
    mockStoreState.agents = [createMockAgent('agent-1', { name: 'Busy', currentLoad: 42 })]
    render(<ManualOverride />)
    fireEvent.change(screen.getByDisplayValue('自动选择'), { target: { value: 'agent-1' } })
    expect(screen.getByText('42%')).toBeInTheDocument()
  })
})

// ============================================================================
// ScheduleHistory 边界
// ============================================================================
describe('ScheduleHistory 边界回归', () => {
  const completed = (id: string, overrides: Record<string, unknown> = {}) =>
    createMockTask(id, {
      status: 'completed',
      completedAt: Date.now(),
      startedAt: Date.now() - 1000,
      assignedAgent: 'agent-1',
      ...overrides,
    })

  it('空列表应显示空状态', () => {
    mockStoreState.tasks = []
    render(<ScheduleHistory />)
    expect(screen.getByText('暂无历史记录')).toBeInTheDocument()
  })

  it('只含 pending 任务时不产生任何历史条目', () => {
    mockStoreState.tasks = [createMockTask('1', { status: 'pending' })]
    render(<ScheduleHistory />)
    expect(screen.getByText('暂无历史记录')).toBeInTheDocument()
  })

  it('畸形任务对象不应导致崩溃', () => {
    mockStoreState.tasks = [{ id: 'broken' } as any]
    render(<ScheduleHistory />)
    expect(screen.getByText('执行历史')).toBeInTheDocument()
  })

  it('首页应禁用上一页按钮', () => {
    mockStoreState.tasks = [completed('1'), completed('2')]
    render(<ScheduleHistory pageSize={1} />)
    expect(screen.getByTitle('上一页')).toBeDisabled()
  })

  it('末页应禁用下一页按钮', () => {
    mockStoreState.tasks = [completed('1'), completed('2')]
    render(<ScheduleHistory pageSize={1} />)
    const next = screen.getByTitle('下一页')
    fireEvent.click(next)
    expect(next).toBeDisabled()
  })

  it('搜索应过滤掉不匹配的条目', () => {
    mockStoreState.tasks = [completed('1', { title: 'Alpha' }), completed('2', { title: 'Beta' })]
    render(<ScheduleHistory />)
    fireEvent.change(screen.getByPlaceholderText('搜索...'), { target: { value: 'Alpha' } })
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.queryByText('Beta')).not.toBeInTheDocument()
  })

  it('失败条目应展示错误信息', () => {
    mockStoreState.tasks = [
      createMockTask('1', {
        status: 'failed',
        completedAt: Date.now(),
        error: '炸了',
      }),
    ]
    render(<ScheduleHistory />)
    expect(screen.getByText('炸了')).toBeInTheDocument()
  })

  it('maxDisplay 应限制展示条数并给出提示', () => {
    mockStoreState.tasks = [completed('1'), completed('2'), completed('3')]
    render(<ScheduleHistory maxDisplay={2} />)
    expect(screen.getAllByText(/^task-\d$/).length).toBeLessThanOrEqual(2)
    expect(screen.getByText(/显示前 2 条记录/)).toBeInTheDocument()
  })

  it('onEntryClick 应在点击条目时被调用', () => {
    mockStoreState.tasks = [completed('1', { title: 'Clickable' })]
    const onEntryClick = vi.fn()
    render(<ScheduleHistory onEntryClick={onEntryClick} />)
    fireEvent.click(screen.getByText('Clickable'))
    expect(onEntryClick).toHaveBeenCalled()
  })

  it('任务 ID 应在卡片底部展示', () => {
    mockStoreState.tasks = [completed('1')]
    render(<ScheduleHistory />)
    expect(screen.getAllByText('ID:').length).toBeGreaterThan(0)
  })
})

// ============================================================================
// AgentStatusPanel 边界
// ============================================================================
describe('AgentStatusPanel 边界回归', () => {
  it('无 Agent 时可用率应显示 0%', () => {
    mockStoreState.agents = []
    render(<AgentStatusPanel />)
    expect(screen.getByText('0%')).toBeInTheDocument()
    expect(screen.getByText('整体可用率')).toBeInTheDocument()
  })

  it('无 Agent 时应显示空状态提示', () => {
    mockStoreState.agents = []
    render(<AgentStatusPanel />)
    expect(screen.getByText('暂无智能体数据')).toBeInTheDocument()
  })

  it('筛选出空集合时应显示过滤空状态', () => {
    mockStoreState.agents = [createMockAgent('agent-1', { currentLoad: 0 })]
    render(<AgentStatusPanel />)
    fireEvent.click(screen.getByText(/忙碌 \(0\)/))
    expect(screen.getByText(/没有.*状态.*智能体/)).toBeInTheDocument()
  })

  it('autoRefresh=false 时不应触发 refresh', () => {
    vi.useFakeTimers()
    try {
      render(<AgentStatusPanel autoRefresh={false} />)
      vi.advanceTimersByTime(60000)
      expect(mockStoreState.refresh).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('卸载后不应继续自动刷新', () => {
    vi.useFakeTimers()
    try {
      const { unmount } = render(<AgentStatusPanel autoRefresh refreshInterval={1000} />)
      unmount()
      vi.advanceTimersByTime(5000)
      expect(mockStoreState.refresh).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('畸形 Agent 数据不应导致崩溃', () => {
    mockStoreState.agents = [{ agentId: 'bad' } as any]
    render(<AgentStatusPanel />)
    expect(screen.getByText('智能体状态')).toBeInTheDocument()
  })

  it('maxDisplay 应显示提示文案', () => {
    mockStoreState.agents = [
      createMockAgent('a1'),
      createMockAgent('a2'),
      createMockAgent('a3'),
    ]
    render(<AgentStatusPanel maxDisplay={2} />)
    expect(screen.getByText(/显示前 2 个智能体/)).toBeInTheDocument()
  })

  it('刷新按钮在 loading 时应禁用', () => {
    mockStoreState.isLoading = true
    render(<AgentStatusPanel showRefresh />)
    expect(screen.getByTitle('刷新状态')).toBeDisabled()
  })
})
