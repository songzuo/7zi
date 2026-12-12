import { cleanup, render, screen } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import AgentDashboardPage from '../page'

const h = vi.hoisted(() => ({
  storeState: {
    agents: [{ id: 'agent-1', capabilities: { avgResponseTime: 100, successRate: 0.9 } }],
    tasks: [{ id: 'task-1', status: 'in_progress', createdAt: new Date().toISOString() }],
    stats: { totalTasks: 1, pendingTasks: 0, completedTasks: 0, failedTasks: 0, averageConfidence: 0.8 },
    isLoading: false,
    error: null as string | null,
    initialize: vi.fn(),
    refresh: vi.fn(),
    addTask: vi.fn(),
    completeTask: vi.fn(),
    failTask: vi.fn(),
    scheduleTask: vi.fn(),
    scheduleNextBatch: vi.fn(),
    manualAssign: vi.fn(),
    setAgentAvailability: vi.fn(),
    clearError: vi.fn(),
    updateConfig: vi.fn(),
  },
}))

vi.mock('@/stores/preferencesStore', () => ({
  useDarkMode: () => false,
  useTheme: () => ({ toggleTheme: vi.fn(), isDark: false, theme: 'light' }),
}))

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => {
    const labels: Record<string, string> = {
      pageTitle: 'AI 团队调度台',
      activeTasks: '活跃任务',
      avgResponse: '平均响应',
      completedToday: '今日完成',
      teamEfficiency: '团队效率',
    }
    return labels[key] ?? key
  },
}))

vi.mock('@/lib/agents/scheduler/stores/scheduler-store', () => ({
  useSchedulerStore: (selector: any) => selector(h.storeState),
  selectAgents: (state: any) => state.agents,
  selectTasks: (state: any) => state.tasks,
  selectStats: (state: any) => state.stats,
  selectIsLoading: (state: any) => state.isLoading,
  selectError: (state: any) => state.error,
}))

// 页面使用默认导入（StatsCard/TaskList/TeamStatus 都是 default + named 双导出）。
vi.mock('@/components/agent-dashboard/StatsCard', () => ({
  default: () => <div data-testid="stats-card-mock" />,
  StatsCard: () => <div data-testid="stats-card-mock" />,
}))
vi.mock('@/components/agent-dashboard/TaskList', () => ({
  default: () => <div data-testid="task-list-mock" />,
  TaskList: () => <div data-testid="task-list-mock" />,
}))
vi.mock('@/components/agent-dashboard/TeamStatus', () => ({
  default: () => <div data-testid="team-status-mock" />,
  TeamStatus: () => <div data-testid="team-status-mock" />,
}))

describe('T933 Agent Dashboard Page Tests', () => {
  afterEach(() => {
    cleanup()
    h.storeState.isLoading = false
    h.storeState.error = null
  })

  it('renders successfully', async () => {
    render(<AgentDashboardPage />)
    expect(screen.getByRole('heading', { name: 'AI 团队调度台' })).toBeInTheDocument()
  })

  it('renders statistics cards', async () => {
    render(<AgentDashboardPage />)
    expect(screen.getAllByTestId('stats-card-mock')).toHaveLength(4)
  })

  it('renders task list component', async () => {
    render(<AgentDashboardPage />)
    expect(screen.getByTestId('task-list-mock')).toBeInTheDocument()
  })

  it('renders team status component', async () => {
    render(<AgentDashboardPage />)
    expect(screen.getByTestId('team-status-mock')).toBeInTheDocument()
  })

  it('shows loading state when isLoading is true', async () => {
    h.storeState.isLoading = true
    render(<AgentDashboardPage />)
    expect(screen.getByText('正在初始化调度器...')).toBeInTheDocument()
    expect(screen.queryByTestId('task-list-mock')).not.toBeInTheDocument()
  })

  it('shows error state when error is present', async () => {
    h.storeState.error = '调度器初始化失败'
    render(<AgentDashboardPage />)
    expect(screen.getByText('调度器初始化失败')).toBeInTheDocument()
  })

  it('shows total tasks count', async () => {
    render(<AgentDashboardPage />)
    expect(screen.getByText(/总任务:/)).toBeInTheDocument()
  })

  it('shows real-time update indicator', async () => {
    render(<AgentDashboardPage />)
    expect(screen.getByText(/实时更新中 \(每 5 秒\)/)).toBeInTheDocument()
  })

  it('does not render a theme toggle on this page (current implementation)', async () => {
    render(<AgentDashboardPage />)
    // 页面本身没有主题切换按钮；useDarkMode 仅切换容器配色类名。
    expect(screen.queryByTestId('theme-toggle-mock')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /主题|theme|dark/i })).not.toBeInTheDocument()
  })

  it('renders page header with title', async () => {
    render(<AgentDashboardPage />)
    expect(screen.getByRole('heading', { name: 'AI 团队调度台' })).toBeInTheDocument()
    expect(screen.getByText('实时监控和管理 AI 团队任务调度')).toBeInTheDocument()
  })
})
