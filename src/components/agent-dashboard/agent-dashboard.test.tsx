// @ts-nocheck - Test fixtures intentionally use partial factories cast via helpers
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import React from 'react'

// Only external boundary mock: the preferences store hook (dark-mode source).
// All component logic (filtering, progress, status derivation) runs for real.
const darkMode = vi.hoisted(() => ({ value: false }))
vi.mock('@/stores/preferencesStore', () => ({
  useDarkMode: () => darkMode.value,
}))

import { StatsCard } from './StatsCard'
import { TaskList } from './TaskList'
import { TeamStatus } from './TeamStatus'
import * as barrel from './index'
import * as directStats from './StatsCard'
import * as directTask from './TaskList'
import * as directTeam from './TeamStatus'

function makeTask(overrides: Record<string, unknown> = {}) {
  return {
    id: 't1',
    type: 'general',
    title: 'Task One',
    description: 'desc1',
    status: 'pending',
    priority: 'medium',
    requiredCapabilities: [],
    dependencies: [],
    estimatedDuration: 0,
    createdAt: 0,
    assignedAgent: 'agent-a',
    metadata: {},
    ...overrides,
  } as any
}

function makeAgent(overrides: Record<string, unknown> = {}) {
  return {
    agentId: 'executor',
    name: 'Executor',
    provider: 'self-claude',
    role: 'execution',
    currentLoad: 0,
    availability: true,
    lastActiveTime: 0,
    capabilities: {
      techStack: [],
      taskTypes: ['general'],
      concurrency: 3,
      avgResponseTime: 1,
      successRate: 0.9,
    },
    ...overrides,
  } as any
}

beforeEach(() => {
  darkMode.value = false
})

// ================= StatsCard =================
describe('StatsCard', () => {
  it('renders title, value, icon and unit', () => {
    render(<StatsCard title="Tasks" value={42} unit="tasks" icon="📋" />)
    expect(screen.getByText('Tasks')).toBeTruthy()
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText('tasks')).toBeTruthy()
    expect(screen.getByText('📋')).toBeTruthy()
    // icon carries aria-label = title
    expect(screen.getByRole('img', { name: 'Tasks' }).textContent).toBe('📋')
  })

  it('renders numeric zero value (boundary)', () => {
    render(<StatsCard title="Zero" value={0} icon="0️⃣" />)
    expect(screen.getByText('0')).toBeTruthy()
  })

  it('omits unit when not provided', () => {
    const { container } = render(<StatsCard title="NoUnit" value="v" icon="i" />)
    expect(container.textContent).not.toContain('tasks')
    // only title/value/icon spans of that kind; value span present
    expect(screen.getByText('v')).toBeTruthy()
  })

  it.each([
    ['up', '↑', 'text-emerald-600'],
    ['down', '↓', 'text-red-600'],
    ['stable', '→', 'text-zinc-600'],
  ] as const)('trend %s shows %s with class %s', (trend, icon, cls) => {
    render(<StatsCard title="T" value={10} icon="i" trend={trend} trendValue="+5%" />)
    expect(screen.getByText(icon)).toBeTruthy()
    expect(screen.getByText('+5%')).toBeTruthy()
    expect(screen.getByText('+5%').parentElement!.className).toContain(cls)
  })

  it('hides trend badge when trendValue missing', () => {
    render(<StatsCard title="T" value={10} icon="i" trend="up" />)
    expect(screen.queryByText('↑')).toBeNull()
  })

  it('hides trend badge when trend missing even with trendValue', () => {
    render(<StatsCard title="T" value={10} icon="i" trendValue="+1%" />)
    expect(screen.queryByText('+1%')).toBeNull()
  })

  it.each([
    ['success', 'emerald'],
    ['warning', 'amber'],
    ['info', 'blue'],
    ['default', 'zinc'],
  ] as const)('variant %s applies %s styling', (variant, token) => {
    const { container } = render(<StatsCard title="T" value={1} icon="i" variant={variant} className="extra-cls" />)
    const root = container.firstChild as HTMLElement
    expect(root.className).toContain(token)
    expect(root.className).toContain('extra-cls')
  })

  it('dark mode switches value text color', () => {
    darkMode.value = true
    render(<StatsCard title="T" value={7} icon="i" />)
    expect(screen.getByText('7').className).toContain('text-white')
  })

  it('light mode default value text color', () => {
    render(<StatsCard title="T" value={7} icon="i" />)
    expect(screen.getByText('7').className).toContain('text-zinc-900')
  })
})

// ================= TaskList =================
describe('TaskList', () => {
  const tasks = () => [
    makeTask({ id: 't1', title: 'Alpha', status: 'pending', priority: 'high', assignedAgent: 'agent-a' }),
    makeTask({ id: 't2', title: 'Beta', status: 'in_progress', priority: 'urgent' }),
    makeTask({ id: 't3', title: 'Gamma', status: 'completed', priority: 'low' }),
    makeTask({ id: 't4', title: 'Delta', status: 'failed', priority: 'medium', assignedAgent: undefined }),
  ]

  function filterButtons(container: HTMLElement) {
    return Array.from(container.querySelectorAll('button'))
  }

  it('renders title, assignee, priority, status label and completed progress 100%', () => {
    render(<TaskList tasks={tasks()} />)
    expect(screen.getByText('任务列表')).toBeTruthy()
    expect(screen.getByText('(4)')).toBeTruthy()
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(document.body.textContent).toContain('负责人: agent-a')
    expect(document.body.textContent).toContain('优先级: high')
    expect(screen.getAllByText('完成').length).toBeGreaterThanOrEqual(1)
    expect(document.body.textContent).toContain('100%')
  })

  it('shows 未分配 when no assignee and failed status label', () => {
    render(<TaskList tasks={tasks()} />)
    expect(screen.getByText('负责人: 未分配')).toBeTruthy()
    expect(screen.getByText('失败')).toBeTruthy()
    expect(screen.getByText('✗')).toBeTruthy()
  })

  it('pending progress is 0% and in_progress without time data defaults to 50%', () => {
    render(<TaskList tasks={tasks()} />)
    expect(document.body.textContent).toContain('0%')
    expect(document.body.textContent).toContain('50%')
  })

  it('empty state', () => {
    render(<TaskList tasks={[]} />)
    expect(screen.getByText('暂无任务')).toBeTruthy()
    expect(screen.getByText('(0)')).toBeTruthy()
  })

  it('filter pending (3rd tab) narrows list and updates count', () => {
    const { container } = render(<TaskList tasks={tasks()} />)
    fireEvent.click(filterButtons(container)[2]) // 等待中
    expect(screen.queryByText('Beta')).toBeNull()
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.getByText('(1)')).toBeTruthy()
  })

  it('filter completed (4th tab) narrows list', () => {
    const { container } = render(<TaskList tasks={tasks()} />)
    fireEvent.click(filterButtons(container)[3]) // 完成
    expect(screen.getByText('Gamma')).toBeTruthy()
    expect(screen.queryByText('Alpha')).toBeNull()
    expect(screen.getByText('(1)')).toBeTruthy()
  })

  it('filter all (1st tab) restores full list after pending filter', () => {
    const { container } = render(<TaskList tasks={tasks()} />)
    fireEvent.click(filterButtons(container)[2])
    fireEvent.click(filterButtons(container)[0])
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.getByText('Beta')).toBeTruthy()
    expect(screen.getByText('(4)')).toBeTruthy()
  })

  it('second tab is empty-labelled and clicking it keeps all tasks (hyphen vs underscore mismatch in source)', () => {
    const { container } = render(<TaskList tasks={tasks()} />)
    const btns = filterButtons(container)
    // Source maps ['all','in-progress','pending','completed'] but label checks 'in_progress' => empty label.
    expect(btns[1].textContent).toBe('')
    fireEvent.click(btns[1])
    // Source filter switch has no 'in-progress' case => default returns all tasks.
    expect(screen.getByText('Alpha')).toBeTruthy()
    expect(screen.getByText('Beta')).toBeTruthy()
    expect(screen.getByText('(4)')).toBeTruthy()
  })

  it('clicking a task expands details (description + tags) and fires onTaskClick', () => {
    const onTaskClick = vi.fn()
    const t = makeTask({ id: 'tx', title: 'Clickable', description: 'hello desc', metadata: { tags: ['alpha', 'beta'] } })
    render(<TaskList tasks={[t]} onTaskClick={onTaskClick} />)
    expect(screen.queryByText('hello desc')).toBeNull()
    fireEvent.click(screen.getByText('Clickable'))
    expect(onTaskClick).toHaveBeenCalledTimes(1)
    expect(onTaskClick).toHaveBeenCalledWith(expect.objectContaining({ id: 'tx' }))
    expect(screen.getByText('hello desc')).toBeTruthy()
    expect(screen.getByText('#alpha')).toBeTruthy()
    expect(screen.getByText('#beta')).toBeTruthy()
    // expand icon flips
    expect(screen.getByText('▼')).toBeTruthy()
  })

  it('clicking expanded task collapses it', () => {
    const t = makeTask({ id: 'tx', title: 'ToggleMe', description: 'd' })
    render(<TaskList tasks={[t]} />)
    fireEvent.click(screen.getByText('ToggleMe'))
    expect(screen.getByText('d')).toBeTruthy()
    fireEvent.click(screen.getByText('ToggleMe'))
    expect(screen.queryByText('d')).toBeNull()
    expect(screen.getByText('▶')).toBeTruthy()
  })

  it('click without onTaskClick does not throw', () => {
    render(<TaskList tasks={[makeTask({ title: 'NoCb' })]} />)
    expect(() => fireEvent.click(screen.getByText('NoCb'))).not.toThrow()
  })

  it('estimated remaining: 0 renders --', () => {
    render(<TaskList tasks={[makeTask({ estimatedDuration: 0 })]} />)
    expect(screen.getByText('剩余: --')).toBeTruthy()
  })

  it('estimated remaining: 120000 (treated as ms) renders 2m', () => {
    render(<TaskList tasks={[makeTask({ estimatedDuration: 120000 })]} />)
    expect(screen.getByText('剩余: 2m')).toBeTruthy()
  })

  it('estimated remaining: 3660000 renders 1h 1m', () => {
    render(<TaskList tasks={[makeTask({ estimatedDuration: 3660000 })]} />)
    expect(screen.getByText('剩余: 1h 1m')).toBeTruthy()
  })

  it('custom className is applied to root', () => {
    const { container } = render(<TaskList tasks={[]} className="my-list" />)
    expect((container.firstChild as HTMLElement).className).toContain('my-list')
  })

  it('cancelled status label renders', () => {
    render(<TaskList tasks={[makeTask({ title: 'Cx', status: 'cancelled' })]} />)
    expect(screen.getByText('取消')).toBeTruthy()
  })
})

// ================= TeamStatus =================
describe('TeamStatus', () => {
  it('summarizes online/busy/offline counts and efficiency', () => {
    const agents = [
      makeAgent({ agentId: 'executor', name: 'Onliner', availability: true, currentLoad: 0 }),
      makeAgent({ agentId: 'tester', name: 'BusyOne', availability: true, currentLoad: 1 }),
      makeAgent({ agentId: 'designer', name: 'OffOne', availability: false, currentLoad: 0 }),
      makeAgent({ agentId: 'architect', name: 'OffTwo', availability: false, currentLoad: 0 }),
    ]
    render(<TeamStatus agents={agents} />)
    expect(screen.getByText('在线 1')).toBeTruthy()
    expect(screen.getByText('忙碌 1')).toBeTruthy()
    expect(screen.getByText('离线 2')).toBeTruthy()
    // efficiency = (1+1)/4 = 50%
    expect(screen.getByText('50%')).toBeTruthy()
    expect(screen.getByText('团队效率')).toBeTruthy()
  })

  it('renders member name, icon avatar, load and success rate', () => {
    render(<TeamStatus agents={[makeAgent({ name: 'Exec Nine', currentLoad: 1 })]} />)
    expect(screen.getByText('Exec Nine')).toBeTruthy()
    expect(screen.getByText('⚡')).toBeTruthy() // executor icon
    expect(screen.getByText('负载: 1/3')).toBeTruthy()
    expect(screen.getByText('90%')).toBeTruthy()
    // role 'execution' maps to 执行
    expect(screen.getByText('执行')).toBeTruthy()
  })

  it('busy at boundary currentLoad == concurrency', () => {
    render(<TeamStatus agents={[makeAgent({ name: 'Full', currentLoad: 3, availability: true })]} />)
    expect(screen.getByText('忙碌 1')).toBeTruthy()
    // per-member busy label also present
    expect(screen.getAllByText('忙碌').length).toBeGreaterThanOrEqual(1)
  })

  it('online when available and load 0; offline when unavailable', () => {
    render(
      <TeamStatus
        agents={[
          makeAgent({ agentId: 'a1', name: 'OnlineA', availability: true, currentLoad: 0 }),
          makeAgent({ agentId: 'a2', name: 'OfflineA', availability: false, currentLoad: 0 }),
        ]}
      />,
    )
    expect(screen.getAllByText('在线').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('离线').length).toBeGreaterThanOrEqual(1)
  })

  it('unknown agentId falls back to 🤖 and unknown role passes through raw', () => {
    render(<TeamStatus agents={[makeAgent({ agentId: 'mystery-9', name: 'Mystery', role: 'wizardry' })]} />)
    expect(screen.getByText('🤖')).toBeTruthy()
    expect(screen.getByText('wizardry')).toBeTruthy()
  })

  it('known icon mapping for tester', () => {
    render(<TeamStatus agents={[makeAgent({ agentId: 'tester', name: 'TesterOne' })]} />)
    expect(screen.getByText('🧪')).toBeTruthy()
  })

  it('empty agents: all counts 0, efficiency 0%, no member cards', () => {
    render(<TeamStatus agents={[]} />)
    expect(screen.getByText('在线 0')).toBeTruthy()
    expect(screen.getByText('忙碌 0')).toBeTruthy()
    expect(screen.getByText('离线 0')).toBeTruthy()
    expect(screen.getByText('0%')).toBeTruthy()
    expect(screen.getByText('🤖 AI 团队状态')).toBeTruthy()
  })

  it('custom className applied', () => {
    const { container } = render(<TeamStatus agents={[]} className="team-x" />)
    expect((container.firstChild as HTMLElement).className).toContain('team-x')
  })

  it('efficiency 100% when all online/busy', () => {
    render(
      <TeamStatus
        agents={[
          makeAgent({ agentId: 'e1', name: 'E1', availability: true, currentLoad: 0 }),
          makeAgent({ agentId: 'e2', name: 'E2', availability: true, currentLoad: 2 }),
        ]}
      />,
    )
    expect(screen.getByText('100%')).toBeTruthy()
  })
})

// ================= barrel =================
describe('index barrel', () => {
  it('re-exports identical component references', () => {
    expect(barrel.StatsCard).toBe(directStats.StatsCard)
    expect(barrel.TaskList).toBe(directTask.TaskList)
    expect(barrel.TeamStatus).toBe(directTeam.TeamStatus)
  })
})
