/**
 * T1125 — 回归测试：/scheduler 总览页初始恒空（Dashboard 挂载从不 initialize）
 *
 * 缺陷：Dashboard 挂载时只调 refresh()，从不调 initialize()；
 *       而 store 的 refresh() 在 scheduler === null 时直接 return
 *       → 总览页恒为空（总任务数 0、Agent 0/0、置信度 0.0%），
 *         必须先手动切到「Agent 状态」tab（AgentStatusPanel 挂载）触发 initialize() 才能看到数据。
 *
 * 本文件只锁「Dashboard 层」的调用序：
 * - 挂载时 initialize() 被调用，且先于 refresh()
 * - initialize() 只在挂载时调一次（切 tab / 点刷新不重复调）
 * - store 报错时页面仍渲染错误态、不白屏
 *
 * 规则：真 import 被测组件（../Dashboard）；只 mock 外部边界（store、4 个子面板组件）。
 *       时间相关一律 fake timers，无固定 sleep。
 */

import React, { useSyncExternalStore } from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import '@testing-library/jest-dom'

import type { AgentCapability } from '../../models/agent-capability'
import type { Task } from '../../models/task-model'
import type { ScheduleDecision } from '../../models/schedule-decision'

// ---------------------------------------------------------------------------
// store mock（外部边界：状态来源）
//
// 用 useSyncExternalStore 实现「可通知的订阅」语义：patchState() 改状态 → 通知 → 组件重渲染，
// 从而能真实触发依赖 error 的 effect 重新计时。
// ---------------------------------------------------------------------------

interface MockState {
  isLoading: boolean
  error: string | null
  initialize: () => void
  refresh: () => void
  scheduleNextBatch: () => Promise<void>
  clearError: () => void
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

const refreshMock = vi.fn()
const initializeMock = vi.fn()
const scheduleNextBatchMock = vi.fn(async () => undefined)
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
const { Dashboard } = await import('../Dashboard')

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** 取得 tab 栏容器（唯一带 overflow-x-auto 的容器） */
function getTabStrip(container: HTMLElement): HTMLElement {
  const strip = container.querySelector('.overflow-x-auto')
  if (!strip) throw new Error('未找到 tab 栏容器')
  return strip as HTMLElement
}

/** 按 tab 顺序取第 n 个 tab 按钮（0=总览 1=agents 2=tasks 3=history 4=manual） */
function getTabButton(container: HTMLElement, index: number): HTMLElement {
  const button = within(getTabStrip(container)).getAllByRole('button')[index]
  if (!button) throw new Error(`未找到第 ${index} 个 tab 按钮`)
  return button
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

describe('T1125 Dashboard 挂载初始化（initialize 幂等 + 调用序）', () => {
  let container: HTMLElement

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
    initializeMock.mockClear()
    refreshMock.mockClear()
    scheduleNextBatchMock.mockClear()
    clearErrorMock.mockClear()
    const rendered = render(<Dashboard />)
    container = rendered.container
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // --- 核心回归点：initialize 被调用且先于 refresh ---

  it('挂载时调用 initialize() 一次（回归：修复前从不调用）', () => {
    // 修复前 Dashboard 只调 refresh()，initialize 从未被调用 → 总览页恒为空
    expect(initializeMock).toHaveBeenCalledTimes(1)
  })

  it('initialize() 先于 refresh() 被调用（顺序回归）', () => {
    // 修复后：先建 scheduler 实例，再拉数据；顺序反了 refresh 仍会因 scheduler===null 而空转
    const initOrder = initializeMock.mock.invocationCallOrder[0]
    const refreshOrder = refreshMock.mock.invocationCallOrder[0]
    expect(initOrder).toBeLessThan(refreshOrder)
  })

  it('挂载后 refresh() 仍被调用一次（既有行为保持）', () => {
    expect(refreshMock).toHaveBeenCalledTimes(1)
  })

  it('initialize 与 refresh 的调用次数都是 1（不多不少）', () => {
    expect(initializeMock).toHaveBeenCalledTimes(1)
    expect(refreshMock).toHaveBeenCalledTimes(1)
  })

  it('切到「Agent 状态」tab 不额外触发 Dashboard 层的 initialize()', () => {
    // 幂等语义：子面板自己也会调 initialize()，但 Dashboard 层的挂载副作用只跑一次
    fireEvent.click(getTabButton(container, 1))
    expect(initializeMock).toHaveBeenCalledTimes(1)
  })

  it('连续切换所有 tab 不触发额外的 initialize()', () => {
    fireEvent.click(getTabButton(container, 1))
    fireEvent.click(getTabButton(container, 2))
    fireEvent.click(getTabButton(container, 3))
    fireEvent.click(getTabButton(container, 4))
    fireEvent.click(getTabButton(container, 0))
    expect(initializeMock).toHaveBeenCalledTimes(1)
  })

  it('点击「刷新」按钮不重复调用 initialize()（只调 refresh）', () => {
    const before = initializeMock.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    expect(initializeMock.mock.calls.length).toBe(before)
    expect(refreshMock).toHaveBeenCalledTimes(2)
  })

  it('批量调度不重复调用 initialize()', async () => {
    const before = initializeMock.mock.calls.length
    await act(async () => {
      fireEvent.click(screen.getByText('批量调度'))
    })
    expect(initializeMock.mock.calls.length).toBe(before)
  })

  it('重新挂载 Dashboard 会再次调用 initialize()（幂等性由 store 层保证，不在组件层屏蔽）', () => {
    // 组件层不做幂等短路：卸载后重挂是新实例，store 层已有 scheduler 时才跳过重建
    const { unmount } = render(<Dashboard />)
    expect(initializeMock).toHaveBeenCalledTimes(2)
    unmount()
  })

  // --- 初始化失败 / 报错态不白屏 ---

  it('store 置 error 时渲染错误框与错误文案（页面不白屏）', () => {
    patchState({ error: '调度器初始化失败' })
    expect(screen.getByText('错误')).toBeInTheDocument()
    expect(screen.getByText('调度器初始化失败')).toBeInTheDocument()
  })

  it('store 置 error 时总览主体仍然渲染（不白屏）', () => {
    patchState({ error: '调度器初始化失败' })
    expect(screen.getByText('系统总览')).toBeInTheDocument()
    expect(screen.getByText('总任务数')).toBeInTheDocument()
  })

  it('store 置 error 时 initialize() 的失败结果由 store 承载，组件不额外调用 initialize', () => {
    patchState({ error: '调度器初始化失败' })
    expect(initializeMock).toHaveBeenCalledTimes(1)
  })

  it('store 置 error 后仍可正常点击刷新按钮（refresh 继续可用）', () => {
    patchState({ error: '调度器初始化失败' })
    const button = screen.getByRole('button', { name: '刷新' })
    expect(button).toBeEnabled()
    fireEvent.click(button)
    expect(refreshMock).toHaveBeenCalledTimes(2)
  })

  it('store 置 error 后 5s 自动 clearError（错误态可自愈）', async () => {
    patchState({ error: '调度器初始化失败' })
    expect(clearErrorMock).not.toHaveBeenCalled()
    await advance(5000)
    expect(clearErrorMock).toHaveBeenCalledTimes(1)
  })

  it('组件卸载不抛错（初始化副作用不泄漏）', () => {
    const { unmount } = render(<Dashboard />)
    expect(() => unmount()).not.toThrow()
  })
})
