/**
 * T1120 — Dashboard 直测（生产面 src/lib/agents/scheduler/dashboard/Dashboard.tsx）
 *
 * 规则：
 * - 真 import 被测组件（../Dashboard），不 vi.mock 被测文件本身。
 * - 只 mock 外部边界：数据源 ../stores/scheduler-store、4 个子面板组件
 *   （AgentStatusPanel / TaskQueueView / ScheduleHistory / ManualOverride）。
 * - 被测逻辑全真跑：tab 切换、语言切换、刷新、批量调度、error 自动清除。
 * - 时间相关一律用 fake timers（500ms 刷新复位 / 5000ms clearError），无固定 sleep。
 * - 只锁现状，不断言理想行为；发现的源码缺陷写入报告，不改源码。
 */

import React, { useSyncExternalStore } from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Mock } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import '@testing-library/jest-dom'

import type { AgentCapability } from '../../models/agent-capability'
import type { Task } from '../../models/task-model'
import type { ScheduleDecision } from '../../models/schedule-decision'

// ---------------------------------------------------------------------------
// store mock（外部边界：状态来源）
//
// 用 useSyncExternalStore 实现「可通知的订阅」语义：测试通过 patchState()
// 改状态 → 通知 → 组件重渲染，从而能真实触发依赖 error 的 effect 重新计时。
// ---------------------------------------------------------------------------

interface MockState {
  isLoading: boolean
  error: string | null
  /**
   * T1125 修复后：Dashboard 挂载时先 initialize() 再 refresh()。
   * store 的 initialize() 是幂等的（已有 scheduler 时直接返回），组件层不做短路。
   */
  initialize: Mock<() => void>
  refresh: Mock<() => void>
  scheduleNextBatch: Mock<() => Promise<void>>
  clearError: Mock<() => void>
  pendingTasks: Task[]
  stats: {
    totalTasks: number
    pendingTasks: number
    completedTasks: number
    failedTasks: number
    averageConfidence: number
  }
  agents: AgentCapability[]
  recentDecisions: ScheduleDecision[]
}

/**
 * 行为开关：让 mock 的函数身份在整个文件内保持稳定，
 * 避免因替换 mock 触发 Dashboard 内 useCallback/useEffect 依赖变化而重跑副作用。
 */
const flags = {
  refreshThrows: false,
  batchThrows: false,
}

// 注意：真实 store 的 initialize() 内部自带 try/catch，不会向外抛。
// 这里 mock 的 initialize 也不抛，语义与生产一致。
const initializeMock = vi.fn()
const refreshMock = vi.fn(() => {
  if (flags.refreshThrows) throw new Error('boom')
})
const scheduleNextBatchMock = vi.fn(async () => {
  if (flags.batchThrows) throw new Error('batch boom')
})
const clearErrorMock = vi.fn()

const mockState: MockState = {
  isLoading: false,
  error: null,
  initialize: initializeMock,
  refresh: refreshMock,
  scheduleNextBatch: scheduleNextBatchMock,
  clearError: clearErrorMock,
  pendingTasks: [],
  stats: {
    totalTasks: 0,
    pendingTasks: 0,
    completedTasks: 0,
    failedTasks: 0,
    averageConfidence: 0,
  },
  agents: [],
  recentDecisions: [],
}

const listeners = new Set<() => void>()
let storeVersion = 0

function notify(): void {
  storeVersion += 1
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

vi.mock('../../stores/scheduler-store', () => {
  // 与真实 zustand hook 同形：带 selector 时求值 selector，不带时返回整个 state
  const mockStore = vi.fn((selector?: (s: MockState) => unknown) => {
    useSyncExternalStore(
      subscribe,
      () => storeVersion,
      () => storeVersion
    )
    return selector ? selector(mockState) : mockState
  })
  Object.defineProperty(mockStore, 'getState', {
    value: () => mockState,
    writable: true,
  })
  return { useSchedulerStore: mockStore }
})

/** 改状态并通知订阅者（触发组件重渲染） */
function patchState(partial: Partial<MockState>): void {
  Object.assign(mockState, partial)
  act(() => {
    notify()
  })
}

// ---------------------------------------------------------------------------
// 4 个子面板 mock（外部边界：子组件）
// ---------------------------------------------------------------------------

vi.mock('../AgentStatusPanel', () => ({
  AgentStatusPanel: () => <div data-testid="agent-status-panel">AgentStatusPanel 桩</div>,
}))

vi.mock('../TaskQueueView', () => ({
  TaskQueueView: () => <div data-testid="task-queue-view">TaskQueueView 桩</div>,
}))

vi.mock('../ScheduleHistory', () => ({
  ScheduleHistory: () => <div data-testid="schedule-history">ScheduleHistory 桩</div>,
}))

vi.mock('../ManualOverride', () => ({
  ManualOverride: () => <div data-testid="manual-override">ManualOverride 桩</div>,
}))

// 动态 import：保证上述 mock 已生效
const { Dashboard, default: DashboardDefault } = await import('../Dashboard')

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const BASE = 1_700_000_000_000

function makeAgent(overrides: Partial<AgentCapability> & { agentId: string }): AgentCapability {
  const { role, metrics, agentId: _agentId, ...rest } = overrides
  return {
    name: overrides.agentId,
    provider: 'minimax',
    capabilities: {
      techStack: ['ts'],
      taskTypes: ['general'],
      concurrency: 3,
      avgResponseTime: 5,
      successRate: 0.9,
    },
    currentLoad: 0,
    availability: true,
    lastActiveTime: BASE,
    ...rest,
    agentId: overrides.agentId,
    role: role ?? 'worker',
    ...(metrics !== undefined ? { metrics } : {}),
  }
}

function makeTask(id: string): Task {
  return {
    id,
    type: 'general',
    priority: 'medium',
    requiredCapabilities: [],
    estimatedDuration: 30,
    dependencies: [],
    status: 'pending',
    createdAt: BASE,
    title: `任务 ${id}`,
  }
}

/** 取得 tab 栏容器（唯一带 overflow-x-auto 的容器） */
function getTabStrip(container: HTMLElement): HTMLElement {
  const strip = container.querySelector('.overflow-x-auto')
  if (!strip) throw new Error('未找到 tab 栏容器')
  return strip as HTMLElement
}

/** 按 tab 顺序取第 n 个 tab 按钮（0=总览 1=agents 2=tasks 3=history 4=manual） */
function getTabButton(container: HTMLElement, index: number): HTMLElement {
  const buttons = within(getTabStrip(container)).getAllByRole('button')
  const button = buttons[index]
  if (!button) throw new Error(`未找到第 ${index} 个 tab 按钮`)
  return button
}

/** 头部「手动调度」按钮（与 tab 栏里的同名 tab 区分：class 不含 bg-blue-600 text-white） */
function getHeaderManualButton(container: HTMLElement): HTMLElement {
  const candidates = within(container)
    .getAllByRole('button', { name: '手动调度' })
    .filter(b => !b.className.includes('bg-blue-600 text-white'))
  const button = candidates[0]
  if (!button) throw new Error('未找到头部「手动调度」按钮')
  return button
}

/** 推进时间并 flush React 更新 */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('T1120 Dashboard 直测', () => {
  let container: HTMLElement
  let unmountMain: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    mockState.isLoading = false
    mockState.error = null
    mockState.pendingTasks = []
    mockState.agents = []
    mockState.recentDecisions = []
    mockState.stats = {
      totalTasks: 0,
      pendingTasks: 0,
      completedTasks: 0,
      failedTasks: 0,
      averageConfidence: 0,
    }
    flags.refreshThrows = false
    flags.batchThrows = false
    initializeMock.mockClear()
    refreshMock.mockClear()
    scheduleNextBatchMock.mockClear()
    clearErrorMock.mockClear()
    const { container: c, unmount } = render(<Dashboard />)
    container = c
    unmountMain = unmount
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // --- 基础渲染 ---

  it('渲染标题与副标题（AI Agent 调度器 / Agent Scheduler Dashboard）', () => {
    // 头部标题固定中文，不随语言切换变化
    expect(screen.getByText('AI Agent 调度器')).toBeInTheDocument()
    expect(screen.getByText('Agent Scheduler Dashboard')).toBeInTheDocument()
  })

  it('初次挂载即调用一次 refresh()（useEffect 依赖 [refresh]）', () => {
    // 挂载副作用触发 store 初始化刷新
    expect(mockState.refresh).toHaveBeenCalledTimes(1)
  })

  it('初次挂载先调用 initialize() 再调用 refresh()（T1125 修复后的语义）', () => {
    // 修复前：Dashboard 只调 refresh()，从不 initialize() → 总览页恒为空。
    // 修复后：挂载时先 initialize() 建 scheduler，再 refresh() 拉数据。
    expect(mockState.initialize).toHaveBeenCalledTimes(1)
    const initOrder = mockState.initialize.mock.invocationCallOrder[0]
    const refreshOrder = mockState.refresh.mock.invocationCallOrder[0]
    expect(initOrder).toBeLessThan(refreshOrder)
  })

  it('默认选中 overview tab 并渲染「系统总览」标题', () => {
    // 初始 activeTab = 'overview'
    expect(screen.getByText('系统总览')).toBeInTheDocument()
    expect(screen.queryByTestId('agent-status-panel')).not.toBeInTheDocument()
  })

  it('渲染 5 个 tab 按钮且顺序为 总览/Agent 状态/任务队列/调度历史/手动调度', () => {
    const buttons = within(getTabStrip(container)).getAllByRole('button')
    expect(buttons).toHaveLength(5)
    expect(buttons[0]).toHaveTextContent('总览')
    expect(buttons[1]).toHaveTextContent('Agent 状态')
    expect(buttons[2]).toHaveTextContent('任务队列')
    expect(buttons[3]).toHaveTextContent('调度历史')
    expect(buttons[4]).toHaveTextContent('手动调度')
  })

  it('overview tab 按钮带激活样式（bg-blue-600），其余不带', () => {
    // 激活态由 isActive 控制 class
    expect(getTabButton(container, 0).className).toContain('bg-blue-600')
    expect(getTabButton(container, 1).className).not.toContain('bg-blue-600')
  })

  it('页脚展示「Last updated」时间戳文案', () => {
    // 渲染期取 new Date().toLocaleString()，只断言前缀存在
    expect(screen.getByText(/AI Agent Scheduler Dashboard • Last updated:/)).toBeInTheDocument()
  })

  it('default 导出与具名导出是同一个组件', () => {
    // 导出面：Dashboard() 与 default Dashboard
    expect(DashboardDefault).toBe(Dashboard)
  })

  // --- tab 切换 ---

  it('点击「Agent 状态」tab 渲染 AgentStatusPanel 桩且总览内容消失', () => {
    fireEvent.click(getTabButton(container, 1))
    expect(screen.getByTestId('agent-status-panel')).toBeInTheDocument()
    expect(screen.queryByText('系统总览')).not.toBeInTheDocument()
  })

  it('点击「任务队列」tab 渲染 TaskQueueView 桩', () => {
    fireEvent.click(getTabButton(container, 2))
    expect(screen.getByTestId('task-queue-view')).toBeInTheDocument()
    expect(screen.queryByTestId('agent-status-panel')).not.toBeInTheDocument()
  })

  it('点击「调度历史」tab 渲染 ScheduleHistory 桩', () => {
    fireEvent.click(getTabButton(container, 3))
    expect(screen.getByTestId('schedule-history')).toBeInTheDocument()
  })

  it('点击「手动调度」tab 渲染 ManualOverride 桩', () => {
    fireEvent.click(getTabButton(container, 4))
    expect(screen.getByTestId('manual-override')).toBeInTheDocument()
  })

  it('切回「总览」tab 重新渲染系统总览且子面板卸载', () => {
    fireEvent.click(getTabButton(container, 1))
    fireEvent.click(getTabButton(container, 0))
    expect(screen.getByText('系统总览')).toBeInTheDocument()
    expect(screen.queryByTestId('agent-status-panel')).not.toBeInTheDocument()
  })

  it('切换 tab 不触发额外的 refresh() 调用', () => {
    // tab 切换纯本地 state，无副作用
    fireEvent.click(getTabButton(container, 2))
    fireEvent.click(getTabButton(container, 3))
    expect(mockState.refresh).toHaveBeenCalledTimes(1)
  })

  it('概览页「Agent 管理」快捷卡切到 agents tab', () => {
    fireEvent.click(screen.getByText('Agent 管理'))
    expect(screen.getByTestId('agent-status-panel')).toBeInTheDocument()
  })

  it('概览页「任务管理」快捷卡切到 tasks tab', () => {
    fireEvent.click(screen.getByText('任务管理'))
    expect(screen.getByTestId('task-queue-view')).toBeInTheDocument()
  })

  it('同一 tab 重复点击不重复挂载子面板（保持单一实例）', () => {
    fireEvent.click(getTabButton(container, 1))
    fireEvent.click(getTabButton(container, 1))
    expect(screen.getAllByTestId('agent-status-panel')).toHaveLength(1)
  })

  // --- 语言切换 ---

  it('语言切换按钮初始显示 EN', () => {
    // language 初始为 'zh'，按钮显示另一种语言
    expect(screen.getByRole('button', { name: 'EN' })).toBeInTheDocument()
  })

  it('点击语言按钮后 tab 标签切换为英文', () => {
    fireEvent.click(screen.getByRole('button', { name: 'EN' }))
    const buttons = within(getTabStrip(container)).getAllByRole('button')
    expect(buttons[0]).toHaveTextContent('Overview')
    expect(buttons[1]).toHaveTextContent('Agent Status')
    expect(buttons[2]).toHaveTextContent('Task Queue')
    expect(buttons[3]).toHaveTextContent('Schedule History')
    expect(buttons[4]).toHaveTextContent('Manual Override')
  })

  it('语言按钮在英文态显示「中文」，再点一次切回中文', () => {
    fireEvent.click(screen.getByRole('button', { name: 'EN' }))
    const toggle = screen.getByRole('button', { name: '中文' })
    expect(toggle).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(getTabButton(container, 0)).toHaveTextContent('总览')
  })

  it('英文态下总览标题为 System Overview', () => {
    fireEvent.click(screen.getByRole('button', { name: 'EN' }))
    expect(screen.getByText('System Overview')).toBeInTheDocument()
    expect(screen.queryByText('系统总览')).not.toBeInTheDocument()
  })

  it('英文态下「最近活动」标题为 Recent Activity', () => {
    fireEvent.click(screen.getByRole('button', { name: 'EN' }))
    expect(screen.getByText('Recent Activity')).toBeInTheDocument()
  })

  it('语言切换不影响统计卡片标签（始终中文）', () => {
    // 怪癖：StatsSummary 与快捷卡文案未做 i18n
    fireEvent.click(screen.getByRole('button', { name: 'EN' }))
    expect(screen.getByText('总任务数')).toBeInTheDocument()
    expect(screen.getByText('平均置信度')).toBeInTheDocument()
    expect(screen.getByText('批量调度')).toBeInTheDocument()
  })

  it('语言切换不影响头部标题（始终中文）', () => {
    // 怪癖：语言开关只覆盖 tab 标签与部分概览标题
    fireEvent.click(screen.getByRole('button', { name: 'EN' }))
    expect(screen.getByText('AI Agent 调度器')).toBeInTheDocument()
  })

  // --- 刷新按钮 ---

  it('点击「刷新」按钮调用 refresh()', () => {
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(mockState.refresh).toHaveBeenCalledTimes(2) // 挂载 1 次 + 点击 1 次
  })

  it('刷新过程中「刷新」按钮被 disabled（isRefreshing 置位）', () => {
    const button = screen.getByRole('button', { name: '刷新' })
    fireEvent.click(button)
    expect(button).toBeDisabled()
  })

  it('刷新 500ms 后按钮恢复可用（isRefreshing 复位）', async () => {
    const button = screen.getByRole('button', { name: '刷新' })
    fireEvent.click(button)
    expect(button).toBeDisabled()
    await advance(500)
    expect(button).toBeEnabled()
  })

  it('刷新后 499ms 仍处于 disabled 状态（定时器精确到 500ms）', async () => {
    const button = screen.getByRole('button', { name: '刷新' })
    fireEvent.click(button)
    await advance(499)
    expect(button).toBeDisabled()
    await advance(1)
    expect(button).toBeEnabled()
  })

  it('isLoading=true 时「刷新」按钮 disabled（isRefreshing || isLoading）', () => {
    patchState({ isLoading: true })
    expect(screen.getByRole('button', { name: '刷新' })).toBeDisabled()
  })

  it('isLoading=true 时 500ms 后按钮仍 disabled（复位只改 isRefreshing）', async () => {
    patchState({ isLoading: true })
    const button = screen.getByRole('button', { name: '刷新' })
    await advance(500)
    expect(button).toBeDisabled()
  })

  it('refresh() 抛错时被 catch 并 console.error，不向外冒泡', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    flags.refreshThrows = true
    const button = screen.getByRole('button', { name: '刷新' })
    expect(() => fireEvent.click(button)).not.toThrow()
    expect(spy).toHaveBeenCalledWith('Refresh failed:', expect.any(Error))
  })

  it('refresh() 抛错后 500ms 按钮仍恢复可用（finally 复位）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    flags.refreshThrows = true
    const button = screen.getByRole('button', { name: '刷新' })
    fireEvent.click(button)
    await advance(500)
    expect(button).toBeEnabled()
  })

  // --- 批量调度 ---

  it('点击「批量调度」调用 scheduleNextBatch()', async () => {
    await act(async () => {
      fireEvent.click(screen.getByText('批量调度'))
    })
    expect(mockState.scheduleNextBatch).toHaveBeenCalledTimes(1)
  })

  it('批量调度成功后调用 refresh()', async () => {
    const before = mockState.refresh.mock.calls.length
    await act(async () => {
      fireEvent.click(screen.getByText('批量调度'))
    })
    // 挂载刷新 1 次 + 批量调度后刷新 1 次
    expect(mockState.refresh.mock.calls.length).toBe(before + 1)
  })

  it('批量调度抛错时被 catch 并 console.error，不向外冒泡', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    flags.batchThrows = true
    await act(async () => {
      fireEvent.click(screen.getByText('批量调度'))
    })
    expect(spy).toHaveBeenCalledWith('Schedule batch failed:', expect.any(Error))
  })

  it('批量调度抛错时不调用 refresh()（异常短路）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    flags.batchThrows = true
    const before = mockState.refresh.mock.calls.length
    await act(async () => {
      fireEvent.click(screen.getByText('批量调度'))
    })
    expect(mockState.refresh.mock.calls.length).toBe(before)
  })

  it('pendingTasks 非空时概览显示待处理任务数量与「立即调度」按钮', () => {
    patchState({ pendingTasks: [makeTask('t1'), makeTask('t2')] })
    expect(screen.getByText('2 个待处理任务')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '立即调度' })).toBeInTheDocument()
  })

  it('pendingTasks 为空时不渲染「立即调度」区块', () => {
    // 初始 mockState.pendingTasks = []
    expect(screen.queryByRole('button', { name: '立即调度' })).not.toBeInTheDocument()
  })

  it('点击「立即调度」同样走 scheduleNextBatch + refresh', async () => {
    patchState({ pendingTasks: [makeTask('t1')] })
    const before = mockState.refresh.mock.calls.length
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '立即调度' }))
    })
    expect(mockState.scheduleNextBatch).toHaveBeenCalledTimes(1)
    expect(mockState.refresh.mock.calls.length).toBe(before + 1)
  })

  // --- 手动调度 ---

  it('头部「手动调度」按钮切到 manual tab 并渲染 ManualOverride 桩', () => {
    fireEvent.click(getHeaderManualButton(container))
    expect(screen.getByTestId('manual-override')).toBeInTheDocument()
  })

  it('「手动调度」按钮切换 tab 时不调用 refresh()', () => {
    const before = mockState.refresh.mock.calls.length
    fireEvent.click(getHeaderManualButton(container))
    expect(mockState.refresh.mock.calls.length).toBe(before)
  })

  // --- error 渲染与自动清除 ---

  it('error 存在时渲染错误框与错误文案', () => {
    patchState({ error: '调度器初始化失败' })
    expect(screen.getByText('错误')).toBeInTheDocument()
    expect(screen.getByText('调度器初始化失败')).toBeInTheDocument()
  })

  it('error 为 null 时不渲染错误框', () => {
    expect(screen.queryByText('错误')).not.toBeInTheDocument()
  })

  it('error 存在 5s 后自动调用 clearError()', async () => {
    patchState({ error: '调度器初始化失败' })
    expect(mockState.clearError).not.toHaveBeenCalled()
    await advance(5000)
    expect(mockState.clearError).toHaveBeenCalledTimes(1)
  })

  it('error 存在但未满 5000ms 时不调用 clearError()', async () => {
    patchState({ error: '调度器初始化失败' })
    await advance(4999)
    expect(mockState.clearError).not.toHaveBeenCalled()
    await advance(1)
    expect(mockState.clearError).toHaveBeenCalledTimes(1)
  })

  it('无 error 时不设置 clearError 定时器（10000ms 后仍不调用）', async () => {
    await advance(10000)
    expect(mockState.clearError).not.toHaveBeenCalled()
  })

  it('error 变化时重置 clearError 定时器（旧的 timer 被清理）', async () => {
    patchState({ error: '第一个错误' })
    await advance(3000)
    // 切换 error → effect cleanup 清掉旧 timer 并重新计时
    patchState({ error: '第二个错误' })
    await advance(3000)
    // 距第一个 error 已 6000ms，但定时器已重置 → 尚未清除
    expect(mockState.clearError).not.toHaveBeenCalled()
    await advance(2000)
    expect(mockState.clearError).toHaveBeenCalledTimes(1)
  })

  it('error 清空后不再触发 clearError（effect cleanup 已清 timer）', async () => {
    patchState({ error: '第一个错误' })
    await advance(1000)
    patchState({ error: null })
    await advance(10000)
    expect(mockState.clearError).not.toHaveBeenCalled()
  })

  it('组件卸载后不再触发 clearError（cleanup 清理定时器）', async () => {
    patchState({ error: '调度器初始化失败' })
    unmountMain()
    await advance(6000)
    expect(mockState.clearError).not.toHaveBeenCalled()
  })

  // --- StatsSummary ---

  it('统计卡片渲染 totalTasks / pendingTasks / completedTasks / failedTasks', () => {
    patchState({
      stats: {
        totalTasks: 12,
        pendingTasks: 3,
        completedTasks: 8,
        failedTasks: 1,
        averageConfidence: 0,
      },
    })
    expect(screen.getByText('12')).toBeInTheDocument()
    expect(screen.getByText('3 待处理')).toBeInTheDocument()
    expect(screen.getByText('8 已完成')).toBeInTheDocument()
    expect(screen.getByText('1')).toBeInTheDocument()
  })

  it('Agent 可用数按 availability 统计（可用/总数）', () => {
    patchState({
      agents: [
        makeAgent({ agentId: 'a1', availability: true }),
        makeAgent({ agentId: 'a2', availability: false }),
        makeAgent({ agentId: 'a3', availability: true }),
      ],
    })
    expect(screen.getByText('2/3')).toBeInTheDocument()
    expect(screen.getByText('2 可用')).toBeInTheDocument()
  })

  it('忙碌 Agent 只统计「可用且负载>70」的（怪癖：不可用但高负载不计）', () => {
    patchState({
      agents: [
        makeAgent({ agentId: 'a1', availability: true, currentLoad: 80 }),
        makeAgent({ agentId: 'a2', availability: true, currentLoad: 70 }),
        makeAgent({ agentId: 'a3', availability: false, currentLoad: 95 }),
      ],
    })
    // 仅 a1 计入忙碌（>70 严格大于，且必须 availability）
    expect(screen.getByText('1 忙碌')).toBeInTheDocument()
  })

  it('平均置信度按百分比保留一位小数渲染', () => {
    patchState({
      stats: {
        totalTasks: 0,
        pendingTasks: 0,
        completedTasks: 0,
        failedTasks: 0,
        averageConfidence: 0.8756,
      },
    })
    expect(screen.getByText('87.6%')).toBeInTheDocument()
  })

  it('「最近 N 次调度」使用 recentDecisions.length', () => {
    patchState({
      recentDecisions: [{ taskId: 't1' } as ScheduleDecision, { taskId: 't2' } as ScheduleDecision],
    })
    expect(screen.getByText('最近 2 次调度')).toBeInTheDocument()
  })

  it('无 Agent 时 Agent 状态卡片显示 0/0', () => {
    expect(screen.getByText('0/0')).toBeInTheDocument()
  })
})
