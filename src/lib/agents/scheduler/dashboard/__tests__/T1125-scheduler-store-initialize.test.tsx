/**
 * T1125 — 回归测试：scheduler-store.initialize() 幂等保护 + Dashboard/AgentStatusPanel 只建一次 scheduler
 *
 * 缺陷背景：/scheduler 总览页初始恒空。修复需要两处同时改：
 *   1) store.initialize() 加幂等保护（已有 scheduler 时直接 return，不重建）
 *      —— 否则 Dashboard 与 AgentStatusPanel 先后挂载会各自 new 一次 AgentScheduler，
 *         丢失已有状态、重复注册事件监听/自动调度定时器。
 *   2) Dashboard 挂载时先 initialize() 再 refresh()
 *
 * 本文件覆盖 store 层：
 * - initialize() 首次调用真的创建 scheduler 并把 agents/tasks/stats 灌进 store
 * - initialize() 幂等：第二次调用不重建（构造次数不增加、实例引用不变、状态不被清空）
 * - Dashboard 与 AgentStatusPanel 先后挂载 → scheduler 只被创建一次
 * - initialize() 失败 → store 置 error、scheduler 保持 null、refresh() 不抛
 *
 * 桩点边界：只桩 core/scheduler 的 AgentScheduler 构造（用真类做壳，仅在构造点计数/注入失败），
 *           store 内部逻辑全真跑。
 */

import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import '@testing-library/jest-dom'

import type { SchedulerConfig } from '../../core/scheduler'

// ---------------------------------------------------------------------------
// core/scheduler 桩：真类做壳，只在构造点计数 + 支持注入构造失败
// ---------------------------------------------------------------------------

const schedulerControl = {
  constructCount: 0,
  throwOnConstruct: false,
}

vi.mock('../../core/scheduler', async () => {
  const actual = await vi.importActual<typeof import('../../core/scheduler')>(
    '../../core/scheduler'
  )

  class TrackedAgentScheduler extends actual.AgentScheduler {
    constructor(config?: Partial<SchedulerConfig>) {
      schedulerControl.constructCount += 1
      if (schedulerControl.throwOnConstruct) {
        throw new Error('scheduler construct failed')
      }
      super(config)
    }
  }

  return { ...actual, AgentScheduler: TrackedAgentScheduler }
})

// recharts 为外部绘图库：jsdom 无布局，只桩掉 ResponsiveContainer
vi.mock('recharts', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('recharts')
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => (
      <div style={{ width: 400, height: 256 }}>{children}</div>
    ),
  }
})

const { useSchedulerStore } = await import('../../stores/scheduler-store')
const { Dashboard } = await import('../Dashboard')

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** 把 store 重置回「未初始化」状态 */
function resetStore(): void {
  useSchedulerStore.setState({
    scheduler: null,
    agents: [],
    tasks: [],
    pendingTasks: [],
    recentDecisions: [],
    selectedTaskId: null,
    selectedAgentId: null,
    isLoading: false,
    error: null,
    stats: {
      totalTasks: 0,
      pendingTasks: 0,
      completedTasks: 0,
      failedTasks: 0,
      averageConfidence: 0,
    },
  })
}

/** 取得 tab 栏里的第 n 个 tab 按钮（0=总览 1=agents） */
function getTabButton(container: HTMLElement, index: number): HTMLElement {
  const strip = container.querySelector('.overflow-x-auto')
  if (!strip) throw new Error('未找到 tab 栏容器')
  const buttons = Array.from(strip.querySelectorAll('button'))
  const button = buttons[index]
  if (!button) throw new Error(`未找到第 ${index} 个 tab 按钮`)
  return button
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('T1125 scheduler-store.initialize() 幂等保护', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    schedulerControl.constructCount = 0
    schedulerControl.throwOnConstruct = false
    resetStore()
  })

  afterEach(() => {
    // 关掉真实 scheduler 的自动调度定时器，避免污染后续用例
    const scheduler = useSchedulerStore.getState().scheduler
    if (scheduler) scheduler.shutdown()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('首次 initialize() 创建 scheduler 并写入 store（回归：修复前 Dashboard 从不调）', () => {
    useSchedulerStore.getState().initialize()
    expect(schedulerControl.constructCount).toBe(1)
    expect(useSchedulerStore.getState().scheduler).not.toBeNull()
  })

  it('首次 initialize() 后 store 的 agents 来自真实 scheduler（不再是 0/0）', () => {
    useSchedulerStore.getState().initialize()
    const agents = useSchedulerStore.getState().agents
    expect(agents.length).toBeGreaterThan(0)
    expect(agents.every(agent => typeof agent.agentId === 'string')).toBe(true)
  })

  it('首次 initialize() 后 isLoading 复位为 false、error 为 null', () => {
    useSchedulerStore.getState().initialize()
    const state = useSchedulerStore.getState()
    expect(state.isLoading).toBe(false)
    expect(state.error).toBeNull()
  })

  it('二次 initialize() 不重建 scheduler（构造次数仍为 1）', () => {
    useSchedulerStore.getState().initialize()
    useSchedulerStore.getState().initialize()
    expect(schedulerControl.constructCount).toBe(1)
  })

  it('二次 initialize() 后 scheduler 实例引用不变', () => {
    useSchedulerStore.getState().initialize()
    const first = useSchedulerStore.getState().scheduler
    useSchedulerStore.getState().initialize()
    expect(useSchedulerStore.getState().scheduler).toBe(first)
  })

  it('二次 initialize() 不清空已有状态（agents 数量不变）', () => {
    useSchedulerStore.getState().initialize()
    const before = useSchedulerStore.getState().agents.length
    useSchedulerStore.getState().initialize()
    expect(useSchedulerStore.getState().agents.length).toBe(before)
  })

  it('多次 initialize() 仍只构造一次', () => {
    const store = useSchedulerStore.getState()
    store.initialize()
    store.initialize()
    store.initialize()
    expect(schedulerControl.constructCount).toBe(1)
  })

  it('幂等短路不会把 error/isLoading 重新置脏（已有 scheduler 时 error 保持原值）', () => {
    useSchedulerStore.getState().initialize()
    useSchedulerStore.setState({ error: '已有的错误' })
    useSchedulerStore.getState().initialize()
    expect(useSchedulerStore.getState().error).toBe('已有的错误')
  })

  it('scheduler 为 null 时 refresh() 不抛错也不改写 stats（既有语义保持）', () => {
    useSchedulerStore.getState().refresh()
    expect(useSchedulerStore.getState().scheduler).toBeNull()
    expect(useSchedulerStore.getState().stats.totalTasks).toBe(0)
  })

  it('initialize() 抛错时 store 置 error、scheduler 保持 null、不向外抛', () => {
    schedulerControl.throwOnConstruct = true
    expect(() => useSchedulerStore.getState().initialize()).not.toThrow()
    const state = useSchedulerStore.getState()
    expect(state.error).toBe('scheduler construct failed')
    expect(state.scheduler).toBeNull()
    expect(state.isLoading).toBe(false)
  })

  it('initialize() 抛错后 refresh() 仍安全（不抛、状态不变）', () => {
    schedulerControl.throwOnConstruct = true
    useSchedulerStore.getState().initialize()
    expect(() => useSchedulerStore.getState().refresh()).not.toThrow()
    expect(useSchedulerStore.getState().scheduler).toBeNull()
  })

  it('initialize() 失败后重试成功可正常建出 scheduler（error 被清空）', () => {
    schedulerControl.throwOnConstruct = true
    useSchedulerStore.getState().initialize()
    schedulerControl.throwOnConstruct = false
    useSchedulerStore.getState().initialize()
    const state = useSchedulerStore.getState()
    expect(state.scheduler).not.toBeNull()
    expect(state.error).toBeNull()
  })
})

describe('T1125 Dashboard 与 AgentStatusPanel 先后挂载 → scheduler 只建一次', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    schedulerControl.constructCount = 0
    schedulerControl.throwOnConstruct = false
    resetStore()
  })

  afterEach(() => {
    const scheduler = useSchedulerStore.getState().scheduler
    if (scheduler) scheduler.shutdown()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('挂载 Dashboard 即创建 scheduler（总览页不再恒空）', () => {
    render(<Dashboard />)
    expect(schedulerControl.constructCount).toBe(1)
    expect(useSchedulerStore.getState().scheduler).not.toBeNull()
  })

  it('挂载 Dashboard 后 store 的 agents 已就绪（总览 Agent 卡片不再是 0/0）', () => {
    render(<Dashboard />)
    expect(useSchedulerStore.getState().agents.length).toBeGreaterThan(0)
  })

  it('切到「Agent 状态」tab（AgentStatusPanel 挂载并自己调 initialize）不重建 scheduler', () => {
    const { container } = render(<Dashboard />)
    expect(schedulerControl.constructCount).toBe(1)
    fireEvent.click(getTabButton(container, 1))
    expect(screen.getByText('Agent 状态面板')).toBeInTheDocument()
    expect(schedulerControl.constructCount).toBe(1)
  })

  it('反复来回切 tab 仍只有 1 个 scheduler 实例', () => {
    const { container } = render(<Dashboard />)
    fireEvent.click(getTabButton(container, 1))
    fireEvent.click(getTabButton(container, 0))
    fireEvent.click(getTabButton(container, 1))
    expect(schedulerControl.constructCount).toBe(1)
  })

  it('切到「Agent 状态」tab 后 scheduler 实例引用不变（状态未丢失）', () => {
    const { container } = render(<Dashboard />)
    const before = useSchedulerStore.getState().scheduler
    fireEvent.click(getTabButton(container, 1))
    expect(useSchedulerStore.getState().scheduler).toBe(before)
  })

  it('Dashboard 挂载后总览统计卡不再恒为 0（渲染真实 agent 数）', () => {
    const { container } = render(<Dashboard />)
    const agents = useSchedulerStore.getState().agents
    const available = agents.filter(a => a.availability).length
    expect(agents.length).toBeGreaterThan(0)
    expect(screen.getByText(`${available}/${agents.length}`)).toBeInTheDocument()
    expect(container).toBeTruthy()
  })

  it('Dashboard 挂载后 refresh() 能刷出真实 stats（总任务数来自真实 scheduler）', () => {
    render(<Dashboard />)
    const store = useSchedulerStore.getState()
    store.refresh()
    const stats = useSchedulerStore.getState().stats
    expect(stats.totalTasks).toBe(store.scheduler ? store.scheduler.getTaskStats().total : 0)
  })

  it('Dashboard 挂载后 initialize 抛错不白屏（渲染错误态 + 页面主体仍在）', () => {
    schedulerControl.throwOnConstruct = true
    render(<Dashboard />)
    expect(screen.getByText('错误')).toBeInTheDocument()
    expect(screen.getByText('scheduler construct failed')).toBeInTheDocument()
    expect(screen.getByText('系统总览')).toBeInTheDocument()
  })

  it('Dashboard 挂载后 initialize 抛错时 refresh() 仍被调用且不冒泡异常', () => {
    schedulerControl.throwOnConstruct = true
    expect(() => {
      act(() => {
        render(<Dashboard />)
      })
    }).not.toThrow()
    expect(useSchedulerStore.getState().error).toBe('scheduler construct failed')
  })
})
