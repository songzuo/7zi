/**
 * @fileoverview T432 回归测试：仪表盘组件域（ManualOverride / AgentStatusPanel）
 * @description 锁定第71轮 T432 修复中确认过的行为契约：
 *
 * 1. ManualOverride：agentId 可留空（「自动选择」），不因未选 Agent 报
 *    「请选择要执行的 Agent」——原实现 validateFormData 强制要求 agentId，
 *    与表单默认「自动选择」自相矛盾。
 * 2. ManualOverride：label 与控件通过 htmlFor/id 关联，可访问名称可被
 *    getByRole('combobox', { name }) 命中——原实现 FormField 的 label 没有 htmlFor。
 * 3. ManualOverride：Agent 列表按任务类型「推荐排序」而非硬过滤，
 *    通用任务类型下也能选到 Agent。
 * 4. AgentStatusPanel：无 Agent 时「整体可用率」仍渲染为 0%
 *    ——原实现整块 `agents.length > 0 &&` 条件渲染，无数据时整块消失。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react'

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

const mockStoreState = {
  agents: [] as unknown[],
  tasks: [] as unknown[],
  pendingTasks: [] as unknown[],
  stats: {
    totalTasks: 0,
    pendingTasks: 0,
    completedTasks: 0,
    failedTasks: 0,
    runningTasks: 0,
    successRate: 0,
    averageConfidence: 0,
  },
  isLoading: false,
  error: null as string | null,
  addTask: vi.fn(),
  manualAssign: vi.fn(),
  scheduleTask: vi.fn(),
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
import { AgentStatusPanel } from '../AgentStatusPanel'

const titleInput = () => screen.getByPlaceholderText('例如：优化首页加载性能')

beforeEach(() => {
  vi.clearAllMocks()
  mockStoreState.agents = []
  mockStoreState.tasks = []
  mockStoreState.pendingTasks = []
  mockStoreState.isLoading = false
  mockStoreState.error = null
  mockStoreState.manualAssign = vi.fn().mockResolvedValue(undefined)
  mockStoreState.scheduleTask = vi.fn().mockResolvedValue({ taskId: 'test-task' })
  mockStoreState.addTask = vi.fn()
  mockStoreState.completeTask = vi.fn()
  mockStoreState.refresh = vi.fn()
})

describe('T432 · ManualOverride 表单契约回归', () => {
  it('未选择 Agent 时不报「请选择要执行的 Agent」（允许自动选择）', async () => {
    render(<ManualOverride />)

    fireEvent.change(titleInput(), { target: { value: '不指定 Agent 的任务' } })

    await act(async () => {
      fireEvent.click(screen.getByText('创建任务'))
      await Promise.resolve()
    })

    expect(screen.queryByText('请选择要执行的 Agent')).not.toBeInTheDocument()
  })

  it('「指定 Agent」下拉框有可访问名称（label htmlFor 关联）', () => {
    render(<ManualOverride />)

    expect(screen.getByRole('combobox', { name: /指定 Agent/i })).toBeInTheDocument()
  })

  it('「优先级」下拉框有可访问名称', () => {
    render(<ManualOverride />)

    expect(screen.getByRole('combobox', { name: /优先级/i })).toBeInTheDocument()
  })

  it('Agent 列表为空时表单仍可渲染不崩溃', async () => {
    render(<ManualOverride />)

    expect(screen.getByText('手动创建任务')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByDisplayValue('自动选择')).toBeInTheDocument()
    })
  })

  it('跨任务类型的 Agent 仍会被列出（匹配类型排前面，不硬过滤）', async () => {
    mockStoreState.agents = [
      createMockAgent('agent-testing', { name: '测试型 Agent' }),
      createMockAgent('agent-other', {
        name: '其他型 Agent',
        capabilities: {
          techStack: ['other'],
          taskTypes: ['other'],
          concurrency: 1,
          avgResponseTime: 5,
          successRate: 0.8,
        },
      }),
    ]
    render(<ManualOverride />)

    await waitFor(() => {
      expect(screen.getByText(/测试型 Agent/)).toBeInTheDocument()
    })
    // 硬过滤会把「其他型 Agent」整个丢掉；推荐排序必须保留它
    expect(screen.getByText(/其他型 Agent/)).toBeInTheDocument()
  })
})

describe('T432 · AgentStatusPanel 可用率回归', () => {
  it('无 Agent 时整体可用率仍渲染为 0%', () => {
    mockStoreState.agents = []
    render(<AgentStatusPanel />)

    expect(screen.getByText('整体可用率')).toBeInTheDocument()
    expect(screen.getByText('0%')).toBeInTheDocument()
  })

  it('有 Agent 时可用率按比例显示', () => {
    mockStoreState.agents = [
      createMockAgent('a1', { availability: true }),
      createMockAgent('a2', { availability: false }),
    ]
    render(<AgentStatusPanel />)

    expect(screen.getByText('整体可用率')).toBeInTheDocument()
    // 单个 Agent 卡片上也有百分比文本 → 用「整体可用率」所在块做范围内定位
    const summary = screen.getByText('整体可用率').parentElement!
    expect(within(summary).getByText('50%')).toBeInTheDocument()
  })
})
