/**
 * T893 — AgentStatusPanel 直测（生产面 src/lib/agents/scheduler/dashboard/AgentStatusPanel.tsx）
 *
 * 覆盖：初始渲染/空态、统计总览、Agent 卡片渲染、状态判定与负载条、
 *       角色筛选、展开能力图、手动刷新、30 秒自动刷新定时器、加载态、可访问性。
 *
 * 规则：真 import 被测组件；只 mock store（数据源）与 recharts 绘图层（外部边界）。
 *       定时相关一律用 fake timers，无固定 sleep。
 */

import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import '@testing-library/jest-dom'

import type { AgentCapability } from '../../models/agent-capability'
import type { Task } from '../../models/task-model'

// ---------------------------------------------------------------------------
// store mock
// ---------------------------------------------------------------------------

const mockState = {
  agents: [] as AgentCapability[],
  tasks: [] as Task[],
  isLoading: false,
  error: null as string | null,
  initialize: vi.fn(),
  refresh: vi.fn(),
}

/** 与真实 store 同形的 selectAgentAvailability */
function selectAgentAvailability(state: { agents: AgentCapability[] }) {
  const total = state.agents.length
  const available = state.agents.filter(a => a.availability).length
  return { total, available, offline: total - available }
}

vi.mock('../../stores/scheduler-store', () => {
  const mockStore = vi.fn((selector?: (s: unknown) => unknown) =>
    selector ? selector(mockState) : mockState
  )
  Object.defineProperty(mockStore, 'getState', {
    value: () => mockState,
    writable: true,
  })
  return { useSchedulerStore: mockStore, selectAgentAvailability }
})


// recharts 为外部绘图库：只桩掉 ResponsiveContainer（jsdom 无布局，宽高为 0），
// 其余图表组件保持真实渲染。
vi.mock('recharts', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('recharts')
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => (
      <div style={{ width: 400, height: 256 }}>{children}</div>
    ),
  }
})

const { AgentStatusPanel } = await import('../AgentStatusPanel')

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const BASE = 1_700_000_000_000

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

const availableAgent = makeAgent({
  agentId: 'architect',
  name: '架构师',
  role: 'architecture',
  provider: 'minimax',
  currentLoad: 20,
})

const busyAgent = makeAgent({
  agentId: 'executor',
  name: '执行者',
  role: 'implementation',
  currentLoad: 90,
})

const offlineAgent = makeAgent({
  agentId: 'sysadmin',
  name: '系统管理员',
  role: 'devops',
  availability: false,
  currentLoad: 5,
})

beforeEach(() => {
  mockState.agents = []
  mockState.tasks = []
  mockState.isLoading = false
  mockState.error = null
  mockState.initialize.mockReset()
  mockState.refresh.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// 渲染 / 空态 / 加载
// ---------------------------------------------------------------------------

describe('AgentStatusPanel — 渲染与状态分支', () => {
  it('渲染主标题与说明', () => {
    render(<AgentStatusPanel />)
    expect(screen.getByText('Agent 状态面板')).toBeInTheDocument()
    expect(screen.getByText('实时监控所有 AI Agent 的运行状态')).toBeInTheDocument()
  })

  it('挂载时调用 initialize()', () => {
    render(<AgentStatusPanel />)
    expect(mockState.initialize).toHaveBeenCalled()
  })

  it('无 Agent 时渲染空态', () => {
    render(<AgentStatusPanel />)
    expect(screen.getByText('没有找到匹配的 Agent')).toBeInTheDocument()
    expect(screen.getByText('请尝试调整筛选条件')).toBeInTheDocument()
  })

  it('isLoading 时渲染 加载中... 且不渲染 Agent 网格', () => {
    mockState.isLoading = true
    mockState.agents = [availableAgent]
    const { container } = render(<AgentStatusPanel />)
    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(container.querySelector('.md\\:grid-cols-2')).toBeNull()
  })

  it('非加载态不渲染 加载中...', () => {
    render(<AgentStatusPanel />)
    expect(screen.queryByText('加载中...')).not.toBeInTheDocument()
  })

  it('渲染底部最后更新时间文案', () => {
    render(<AgentStatusPanel />)
    expect(screen.getByText(/最后更新:/)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 统计总览
// ---------------------------------------------------------------------------

describe('AgentStatusPanel — 统计总览', () => {
  it('统计反映总数/可用/忙碌/平均负载', () => {
    mockState.agents = [availableAgent, busyAgent, offlineAgent]
    render(<AgentStatusPanel />)
    const card = (label: string) => {
      const el = screen.getAllByText(label).find(e => e.tagName === 'P')
      if (!el) throw new Error('stat label not found: ' + label)
      return el.parentElement as HTMLElement
    }
    expect(within(card('总 Agent 数')).getByText('3')).toBeInTheDocument()
    expect(within(card('可用')).getByText('1')).toBeInTheDocument()
    expect(within(card('忙碌')).getByText('1')).toBeInTheDocument()
    // 平均负载 = (20 + 90 + 5) / 3 = 38.3%
    expect(within(card('平均负载')).getByText('38.3%')).toBeInTheDocument()
  })

  it('没有 Agent 时平均负载为 0.0%', () => {
    render(<AgentStatusPanel />)
    const el = screen.getAllByText('平均负载').find(e => e.tagName === 'P')
    expect((el?.parentElement as HTMLElement).textContent).toContain('0.0%')
  })
})

// ---------------------------------------------------------------------------
// Agent 卡片渲染
// ---------------------------------------------------------------------------

describe('AgentStatusPanel — Agent 卡片', () => {
  it('渲染 Agent 名称、角色与提供商', () => {
    mockState.agents = [availableAgent]
    render(<AgentStatusPanel />)
    // '架构师' 同时出现在卡片名与筛选下拉的选项文本中
    expect(screen.getByRole('heading', { level: 3, name: '架构师' })).toBeInTheDocument()
    expect(screen.getByText('architecture')).toBeInTheDocument()
    expect(screen.getByText('minimax')).toBeInTheDocument()
  })

  it('状态判定：可用 / 忙碌 / 离线', () => {
    mockState.agents = [availableAgent, busyAgent, offlineAgent]
    render(<AgentStatusPanel />)
    // '可用' 同时出现在统计卡与状态指示器中
    expect(screen.getAllByText('可用').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('忙碌').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('离线').length).toBeGreaterThanOrEqual(1)
  })

  it('currentLoad 恰好 80 判定为忙碌（> 80 才算 busy）', () => {
    mockState.agents = [
      makeAgent({ agentId: 'eighty', name: '临界体', currentLoad: 80 }),
    ]
    render(<AgentStatusPanel />)
    expect(screen.getByText('忙碌')).toBeInTheDocument()
  })

  it('渲染负载百分比与技术栈标签', () => {
    mockState.agents = [
      makeAgent({
        agentId: 'architect',
        name: '架构师',
        currentLoad: 42,
        capabilities: {
          techStack: ['ts', 'react', 'go'],
          taskTypes: ['general'],
          concurrency: 3,
          avgResponseTime: 5,
          successRate: 0.9,
        },
      }),
    ]
    render(<AgentStatusPanel />)
    expect(screen.getByText('当前负载')).toBeInTheDocument()
    expect(screen.getByText('42%')).toBeInTheDocument()
    expect(screen.getByText('ts')).toBeInTheDocument()
    expect(screen.getByText('react')).toBeInTheDocument()
  })

  it('技术栈超过 4 个时显示 +N', () => {
    mockState.agents = [
      makeAgent({
        agentId: 'x',
        name: '多技术栈',
        capabilities: {
          techStack: ['ts', 'go', 'rust', 'java', 'zig', 'elixir'],
          taskTypes: ['general'],
          concurrency: 3,
          avgResponseTime: 5,
          successRate: 0.9,
        },
      }),
    ]
    render(<AgentStatusPanel />)
    expect(screen.getByText('+2')).toBeInTheDocument()
  })

  it('负载条颜色按 <50 / <80 / >=80 分档', () => {
    mockState.agents = [
      makeAgent({ agentId: 'low', name: '低负载', currentLoad: 10 }),
      makeAgent({ agentId: 'mid', name: '中负载', currentLoad: 60 }),
      makeAgent({ agentId: 'high', name: '高负载', currentLoad: 95 }),
    ]
    const { container } = render(<AgentStatusPanel />)
    expect(container.querySelector('.bg-green-500')).toBeTruthy()
    expect(container.querySelector('.bg-yellow-500')).toBeTruthy()
    expect(container.querySelector('.bg-red-500')).toBeTruthy()
  })

  it('渲染活跃任务数与响应时间', () => {
    mockState.agents = [availableAgent]
    mockState.tasks = [
      {
        id: 't1',
        title: 'a',
        type: 'general',
        priority: 'medium',
        requiredCapabilities: [],
        estimatedDuration: 30,
        dependencies: [],
        status: 'in_progress',
        createdAt: BASE,
        assignedAgent: 'architect',
      },
    ]
    render(<AgentStatusPanel />)
    expect(screen.getByText('活跃任务')).toBeInTheDocument()
    expect(screen.getByText('响应时间')).toBeInTheDocument()
    expect(screen.getByText('5s')).toBeInTheDocument()
  })

  it('非 in_progress 的任务不计入活跃任务数', () => {
    mockState.agents = [availableAgent]
    mockState.tasks = [
      {
        id: 't1',
        title: 'a',
        type: 'general',
        priority: 'medium',
        requiredCapabilities: [],
        estimatedDuration: 30,
        dependencies: [],
        status: 'pending',
        createdAt: BASE,
        assignedAgent: 'architect',
      },
    ]
    const { container } = render(<AgentStatusPanel />)
    const active = screen.getByText('活跃任务').closest('div')?.parentElement as HTMLElement
    expect(within(active).queryByText('1')).toBeNull()
    expect(container.textContent).toContain('0')
  })

  it('排序：available 在 busy 之前、busy 在 offline 之前', () => {
    mockState.agents = [offlineAgent, busyAgent, availableAgent]
    const { container } = render(<AgentStatusPanel />)
    const text = container.textContent || ''
    expect(text.indexOf('架构师')).toBeLessThan(text.indexOf('执行者'))
    expect(text.indexOf('执行者')).toBeLessThan(text.indexOf('系统管理员'))
  })
})

// ---------------------------------------------------------------------------
// 交互：筛选 / 展开 / 刷新
// ---------------------------------------------------------------------------

describe('AgentStatusPanel — 交互', () => {
  it('默认渲染 查看能力图 按钮，点击后展开雷达图并变为 收起能力图', () => {
    mockState.agents = [availableAgent]
    render(<AgentStatusPanel />)
    expect(screen.queryByText('能力雷达图')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('查看能力图'))
    expect(screen.getByText('能力雷达图')).toBeInTheDocument()
    expect(screen.getByText('收起能力图')).toBeInTheDocument()
    // recharts 真实渲染出雷达图容器
    expect(document.querySelector('.recharts-wrapper')).toBeTruthy()
  })

  it('再次点击 收起能力图 折叠雷达图', () => {
    mockState.agents = [availableAgent]
    render(<AgentStatusPanel />)
    fireEvent.click(screen.getByText('查看能力图'))
    fireEvent.click(screen.getByText('收起能力图'))
    expect(screen.queryByText('能力雷达图')).not.toBeInTheDocument()
  })

  it('多张卡片可独立展开能力图', () => {
    mockState.agents = [availableAgent, busyAgent]
    render(<AgentStatusPanel />)
    fireEvent.click(screen.getAllByText('查看能力图')[0])
    expect(screen.getAllByText('能力雷达图')).toHaveLength(1)
  })

  it('筛选下拉可按任务类型过滤 Agent', () => {
    mockState.agents = [
      makeAgent({
        agentId: 'architect',
        name: '架构师',
        capabilities: {
          techStack: ['ts'],
          taskTypes: ['architecture'],
          concurrency: 3,
          avgResponseTime: 5,
          successRate: 0.9,
        },
      }),
      makeAgent({
        agentId: 'executor',
        name: '执行者',
        capabilities: {
          techStack: ['go'],
          taskTypes: ['implementation'],
          concurrency: 3,
          avgResponseTime: 5,
          successRate: 0.9,
        },
      }),
    ]
    const { container } = render(<AgentStatusPanel />)
    const select = container.querySelector('select') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'architecture' } })
    expect(screen.getByRole('heading', { level: 3, name: '架构师' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3, name: '执行者' })).not.toBeInTheDocument()
  })

  it('筛选到无匹配 Agent 时渲染空态', () => {
    mockState.agents = [availableAgent]
    const { container } = render(<AgentStatusPanel />)
    const select = container.querySelector('select') as HTMLSelectElement
    fireEvent.change(select, { target: { value: 'finance' } })
    expect(screen.getByText('没有找到匹配的 Agent')).toBeInTheDocument()
  })

  it('筛选下拉选项来自 ROLE_FILTERS（11 项）', () => {
    const { container } = render(<AgentStatusPanel />)
    const select = container.querySelector('select') as HTMLSelectElement
    expect(select.options).toHaveLength(11)
    expect(Array.from(select.options).map(o => o.value)).toContain('all')
    expect(Array.from(select.options).map(o => o.label)).toContain('架构师')
  })

  it('点击 刷新 按钮调用 refresh()', () => {
    render(<AgentStatusPanel />)
    mockState.refresh.mockClear()
    fireEvent.click(screen.getByText('刷新'))
    expect(mockState.refresh).toHaveBeenCalled()
  })

  it('刷新中按钮禁用，500ms 后恢复', () => {
    vi.useFakeTimers()
    render(<AgentStatusPanel />)
    const btn = screen.getByText('刷新').closest('button') as HTMLButtonElement
    fireEvent.click(btn)
    expect(btn.disabled).toBe(true)
    act(() => {
      vi.advanceTimersByTime(499)
    })
    expect(btn.disabled).toBe(true)
    act(() => {
      vi.advanceTimersByTime(2)
    })
    expect(btn.disabled).toBe(false)
  })

  it('isLoading 时刷新按钮禁用', () => {
    mockState.isLoading = true
    render(<AgentStatusPanel />)
    const btn = screen.getByText('刷新').closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 定时器
// ---------------------------------------------------------------------------

describe('AgentStatusPanel — 自动刷新定时器', () => {
  it('每 30 秒调用一次 refresh()', () => {
    vi.useFakeTimers()
    render(<AgentStatusPanel />)
    mockState.refresh.mockClear()
    act(() => {
      vi.advanceTimersByTime(30_000)
    })
    expect(mockState.refresh).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(mockState.refresh).toHaveBeenCalledTimes(3)
  })

  it('卸载时清除定时器，不再触发 refresh', () => {
    vi.useFakeTimers()
    const { unmount } = render(<AgentStatusPanel />)
    mockState.refresh.mockClear()
    unmount()
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(mockState.refresh).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// 可访问性
// ---------------------------------------------------------------------------

describe('AgentStatusPanel — 可访问性', () => {
  it('主标题为 h1，总览标题为 h2', () => {
    render(<AgentStatusPanel />)
    expect(screen.getByRole('heading', { level: 1, name: 'Agent 状态面板' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Agent 状态总览' })).toBeInTheDocument()
  })

  it('Agent 名称是 h3', () => {
    mockState.agents = [availableAgent]
    render(<AgentStatusPanel />)
    expect(screen.getByRole('heading', { level: 3, name: '架构师' })).toBeInTheDocument()
  })

  it('筛选下拉是 combobox 角色', () => {
    render(<AgentStatusPanel />)
    expect(screen.getByRole('combobox')).toBeInTheDocument()
  })

  it('刷新与展开按钮均为 button 元素', () => {
    mockState.agents = [availableAgent]
    render(<AgentStatusPanel />)
    expect(screen.getByText('刷新').closest('button')).toBeTruthy()
    expect(screen.getByText('查看能力图').closest('button')).toBeTruthy()
  })
})
