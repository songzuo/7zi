/**
 * T893 — ManualOverride 直测（生产面 src/lib/agents/scheduler/dashboard/ManualOverride.tsx）
 *
 * 覆盖：初始渲染/空态、列表渲染、统计、任务与 Agent 选择、表单校验、
 *       确认弹窗（确认/取消/遮罩）、提交成功与失败、5 秒后自动清除结果提示。
 *
 * 规则：真 import 被测组件，只 mock 数据源 store。
 */

import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import '@testing-library/jest-dom'

import type { Task } from '../../models/task-model'
import type { AgentCapability } from '../../models/agent-capability'

// ---------------------------------------------------------------------------
// store mock
// ---------------------------------------------------------------------------

const mockState = {
  pendingTasks: [] as Task[],
  agents: [] as AgentCapability[],
  isLoading: false,
  error: null as string | null,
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

const { ManualOverride } = await import('../ManualOverride')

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

const agentGeneral = makeAgent({ agentId: 'architect', name: '架构师' })
const agentOffline = makeAgent({
  agentId: 'offline-agent',
  name: '离线体',
  availability: false,
  currentLoad: 5,
})
const agentBusy = makeAgent({ agentId: 'busy-agent', name: '忙碌体', currentLoad: 90 })

beforeEach(() => {
  mockState.pendingTasks = []
  mockState.agents = []
  mockState.isLoading = false
  mockState.error = null
  mockState.manualAssign.mockReset()
  mockState.refresh.mockReset()
  mockState.manualAssign.mockReturnValue(null)
})

afterEach(() => {
  vi.useRealTimers()
})

/** 表单里的提交按钮（文案与表单标题 h3 同名，需按 button 元素定位） */
function submitButton(): HTMLButtonElement {
  const btn = screen.getAllByText('确认手动分配').find(e => e.tagName === 'BUTTON')
  if (!btn) throw new Error('submit button not found')
  return btn as HTMLButtonElement
}

/** 弹窗里的「确认分配」按钮 */
function dialogConfirmButton(): HTMLButtonElement {
  const btn = screen.getAllByText('确认分配').find(e => e.tagName === 'BUTTON')
  if (!btn) throw new Error('dialog confirm not found')
  return btn as HTMLButtonElement
}

// ---------------------------------------------------------------------------
// 渲染 / 空态 / 加载 / 错误
// ---------------------------------------------------------------------------

describe('ManualOverride — 渲染与状态分支', () => {
  it('渲染标题与说明文案', () => {
    render(<ManualOverride />)
    expect(screen.getByText('手动干预')).toBeInTheDocument()
    expect(
      screen.getByText('主人可在此覆盖系统调度决策，手动分配任务给指定的 Agent')
    ).toBeInTheDocument()
  })

  it('挂载时调用 refresh()', () => {
    render(<ManualOverride />)
    expect(mockState.refresh).toHaveBeenCalled()
  })

  it('isLoading 且无 Agent 时只渲染 loading 转圈', () => {
    mockState.isLoading = true
    const { container } = render(<ManualOverride />)
    expect(screen.queryByText('手动干预')).not.toBeInTheDocument()
    expect(container.querySelector('.animate-spin')).toBeTruthy()
  })

  it('isLoading 但已有 Agent 时仍渲染完整界面', () => {
    mockState.isLoading = true
    mockState.agents = [agentGeneral]
    render(<ManualOverride />)
    expect(screen.getByText('手动干预')).toBeInTheDocument()
  })

  it('无待分配任务时渲染任务空态', () => {
    render(<ManualOverride />)
    expect(screen.getByText('暂无待分配的任务')).toBeInTheDocument()
  })

  it('无 Agent 时渲染 Agent 空态', () => {
    render(<ManualOverride />)
    expect(screen.getByText('暂无 Agent')).toBeInTheDocument()
  })

  it('有 error 时渲染错误横幅', () => {
    mockState.error = '手动分配服务不可用'
    render(<ManualOverride />)
    expect(screen.getByText('手动分配服务不可用')).toBeInTheDocument()
  })

  it('未选择任务与 Agent 时表单区渲染引导文案', () => {
    render(<ManualOverride />)
    expect(
      screen.getByText('请从上方选择一个任务和一个 Agent 进行手动分配')
    ).toBeInTheDocument()
  })

  it('渲染底部审计提示', () => {
    render(<ManualOverride />)
    expect(screen.getByText(/手动干预的决策将被记录在调度历史中/)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 统计
// ---------------------------------------------------------------------------

describe('ManualOverride — 统计', () => {
  it('统计卡片反映 Agent 总数/可用数/待分配任务/平均负载', () => {
    mockState.agents = [agentGeneral, agentOffline, agentBusy]
    mockState.pendingTasks = [
      makeTask({ id: 't1', title: 'a' }),
      makeTask({ id: 't2', title: 'b' }),
    ]
    render(<ManualOverride />)
    const card = (label: string) => {
      const el = screen.getAllByText(label).find(e => e.tagName === 'DIV')
      if (!el) throw new Error('stat label not found: ' + label)
      return el.parentElement as HTMLElement
    }
    expect(within(card('总 Agent 数')).getByText('3')).toBeInTheDocument()
    expect(within(card('可用 Agent')).getByText('2')).toBeInTheDocument()
    expect(within(card('待分配任务')).getByText('2')).toBeInTheDocument()
    // 平均负载 = (10 + 5 + 90) / 3 = 35.0
    expect(within(card('平均负载')).getByText('35.0%')).toBeInTheDocument()
  })

  it('没有 Agent 时平均负载为 0.0%', () => {
    render(<ManualOverride />)
    const el = screen.getAllByText('平均负载').find(e => e.tagName === 'DIV')
    expect((el?.parentElement as HTMLElement).textContent).toContain('0.0%')
  })
})

// ---------------------------------------------------------------------------
// 任务列表 / Agent 列表渲染
// ---------------------------------------------------------------------------

describe('ManualOverride — 列表渲染', () => {
  it('渲染待分配任务标题、类型、优先级与描述', () => {
    mockState.pendingTasks = [
      makeTask({
        id: 't1',
        title: '写测试',
        type: 'testing',
        priority: 'urgent',
        description: '覆盖边界条件',
      }),
    ]
    render(<ManualOverride />)
    expect(screen.getByText('写测试')).toBeInTheDocument()
    expect(screen.getByText('testing')).toBeInTheDocument()
    expect(screen.getByText('URGENT')).toBeInTheDocument()
    expect(screen.getByText('覆盖边界条件')).toBeInTheDocument()
  })

  it('任务无描述时渲染 No description 占位', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    render(<ManualOverride />)
    expect(screen.getByText('No description')).toBeInTheDocument()
  })

  it('未分配 Agent 的任务显示 ⏳ 与 未分配', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    render(<ManualOverride />)
    expect(screen.getByText('⏳')).toBeInTheDocument()
    expect(screen.getByText('未分配')).toBeInTheDocument()
  })

  it('已分配任务显示当前 Agent 的 emoji 与截断名称', () => {
    mockState.agents = [agentGeneral]
    mockState.pendingTasks = [
      makeTask({ id: 't1', title: '写测试', assignedAgent: 'architect' }),
    ]
    render(<ManualOverride />)
    // 🏗️ / 架构师 同时出现在任务项（当前 Agent）与 Agent 列表项
    expect(screen.getAllByText('🏗️').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('架构师').length).toBeGreaterThanOrEqual(1)
  })

  it('渲染 Agent 名称、provider、负载、并发与成功率', () => {
    mockState.agents = [agentGeneral]
    render(<ManualOverride />)
    expect(screen.getByText('minimax')).toBeInTheDocument()
    expect(screen.getByText('负载: 10%')).toBeInTheDocument()
    expect(screen.getByText('并发: 3')).toBeInTheDocument()
    expect(screen.getByText('成功率: 90%')).toBeInTheDocument()
  })

  it('选中原任务类型匹配的 Agent 时展示推荐原因文案', () => {
    mockState.pendingTasks = [
      makeTask({ id: 't1', title: '写测试', type: 'general' }),
    ]
    mockState.agents = [agentGeneral]
    render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    expect(screen.getByText('支持 general 类型任务')).toBeInTheDocument()
  })

  it('不匹配任务类型的 Agent 不展示推荐原因', () => {
    mockState.pendingTasks = [
      makeTask({ id: 't1', title: '写测试', type: 'testing' }),
    ]
    mockState.agents = [agentGeneral]
    render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    expect(screen.queryByText('支持 testing 类型任务')).not.toBeInTheDocument()
  })

  it('选择任务后标题旁出现推荐提示', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试', type: 'general' })]
    render(<ManualOverride />)
    expect(screen.queryByText(/推荐: 支持/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('写测试'))
    expect(screen.getByText(/推荐: 支持 general 类型的 Agent/)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 选择交互
// ---------------------------------------------------------------------------

describe('ManualOverride — 选择交互', () => {
  it('只选任务（未选 Agent）时表单区仍显示引导文案', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    expect(
      screen.getByText('请从上方选择一个任务和一个 Agent 进行手动分配')
    ).toBeInTheDocument()
  })

  it('点击离线 Agent 不生效（按钮 disabled）', () => {
    mockState.agents = [agentOffline]
    render(<ManualOverride />)
    const btn = screen.getByText('离线体').closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(screen.queryByText('确认手动分配')).not.toBeInTheDocument()
  })

  it('选择任务与 Agent 后表单区出现任务/Agent 摘要', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    fireEvent.click(screen.getByText('架构师'))
    expect(screen.getAllByText('确认手动分配').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('ID: t1')).toBeInTheDocument()
    expect(screen.getByText('分配给')).toBeInTheDocument()
  })

  it('再次点击已选任务取消选择（toggle）', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    render(<ManualOverride />)
    fireEvent.click(screen.getAllByText('写测试')[0])
    fireEvent.click(screen.getAllByText('架构师')[0])
    expect(screen.getByText('ID: t1')).toBeInTheDocument()
    fireEvent.click(screen.getAllByText('写测试')[0])
    expect(
      screen.getByText('请从上方选择一个任务和一个 Agent 进行手动分配')
    ).toBeInTheDocument()
  })

  it('任务已分配 Agent 时表单显示覆盖当前决策的警告', () => {
    mockState.agents = [agentGeneral, agentBusy]
    mockState.pendingTasks = [
      makeTask({ id: 't1', title: '写测试', assignedAgent: 'architect' }),
    ]
    render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    fireEvent.click(screen.getByText('忙碌体'))
    expect(screen.getByText(/此操作将覆盖系统当前的分配决策/)).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 表单校验
// ---------------------------------------------------------------------------

describe('ManualOverride — 表单校验', () => {
  const selectBoth = () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    const utils = render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    fireEvent.click(screen.getByText('架构师'))
    return utils
  }

  it('未填原因时确认按钮 disabled', () => {
    selectBoth()
    expect(submitButton().disabled).toBe(true)
  })

  it('原因是空白字符时确认按钮仍 disabled', () => {
    const { container } = selectBoth()
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '   ' } })
    expect(submitButton().disabled).toBe(true)
  })

  it('填写原因后确认按钮可用', () => {
    const { container } = selectBoth()
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '客户投诉紧急' } })
    expect(submitButton().disabled).toBe(false)
  })

  it('原因输入框渲染受控值', () => {
    const { container } = selectBoth()
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '审计原因' } })
    expect(textarea.value).toBe('审计原因')
  })

  it('点击表单取消按钮清空所有选择与原因', () => {
    const { container } = selectBoth()
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '原因' } })
    fireEvent.click(screen.getByText('取消'))
    // 取消后表单整体卸载（selectedTask 变 null），textarea 节点被移除
    expect(
      screen.getByText('请从上方选择一个任务和一个 Agent 进行手动分配')
    ).toBeInTheDocument()
    expect(document.querySelector('textarea')).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// 确认弹窗
// ---------------------------------------------------------------------------

describe('ManualOverride — 确认弹窗', () => {
  const prepare = () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    const utils = render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    fireEvent.click(screen.getByText('架构师'))
    const textarea = utils.container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '客户投诉' } })
    return utils
  }

  it('提交前弹窗未打开', () => {
    prepare()
    expect(screen.queryByText('此操作需要您的确认')).not.toBeInTheDocument()
  })

  it('点击确认手动分配弹出确认弹窗并显示任务/Agent 信息', () => {
    prepare()
    fireEvent.click(submitButton())
    expect(screen.getByText('此操作需要您的确认')).toBeInTheDocument()
    expect(screen.getByText(/您确定要将任务 "写测试" 手动分配给 架构师 吗？/)).toBeInTheDocument()
  })

  it('弹窗内确认按钮文案为 确认分配，取消按钮文案为 取消', () => {
    prepare()
    fireEvent.click(submitButton())
    expect(screen.getByText('确认分配')).toBeInTheDocument()
    // 弹窗取消 + 表单取消，同名需 getAllByText
    expect(screen.getAllByText('取消')).toHaveLength(2)
  })

  it('点击弹窗取消按钮关闭弹窗且不执行分配', () => {
    prepare()
    fireEvent.click(submitButton())
    // 弹窗取消按钮与表单取消按钮同名，取最后一个（弹窗在 DOM 末尾）
    const cancelButtons = screen.getAllByText('取消').filter(e => e.tagName === 'BUTTON')
    fireEvent.click(cancelButtons[cancelButtons.length - 1])
    expect(screen.queryByText('此操作需要您的确认')).not.toBeInTheDocument()
    expect(mockState.manualAssign).not.toHaveBeenCalled()
  })

  it('点击弹窗确认按钮调用 manualAssign(taskId, agentId, "human-operator")', async () => {
    prepare()
    fireEvent.click(submitButton())
    await act(async () => {
      fireEvent.click(dialogConfirmButton())
    })
    expect(mockState.manualAssign).toHaveBeenCalledWith('t1', 'architect', 'human-operator')
  })

  it('确认后显示成功提示并刷新数据', async () => {
    prepare()
    fireEvent.click(submitButton())
    await act(async () => {
      fireEvent.click(dialogConfirmButton())
    })
    expect(screen.getByText('成功将任务 "写测试" 分配给 架构师')).toBeInTheDocument()
    expect(mockState.refresh).toHaveBeenCalled()
  })

  it('manualAssign 抛错时显示失败提示（错误消息）', async () => {
    mockState.manualAssign.mockImplementation(() => {
      throw new Error('分配接口超时')
    })
    prepare()
    fireEvent.click(submitButton())
    await act(async () => {
      fireEvent.click(dialogConfirmButton())
    })
    expect(screen.getByText('分配接口超时')).toBeInTheDocument()
  })

  it('manualAssign 抛非 Error 值时显示默认失败文案', async () => {
    mockState.manualAssign.mockImplementation(() => {
      throw '字符串错误'
    })
    prepare()
    fireEvent.click(submitButton())
    await act(async () => {
      fireEvent.click(dialogConfirmButton())
    })
    expect(screen.getByText('手动分配失败')).toBeInTheDocument()
  })

  it('成功提示在 5 秒后自动消失', async () => {
    vi.useFakeTimers()
    prepare()
    fireEvent.click(submitButton())
    await act(async () => {
      fireEvent.click(dialogConfirmButton())
    })
    expect(screen.getByText(/成功将任务/)).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(4999)
    })
    expect(screen.getByText(/成功将任务/)).toBeInTheDocument()
    await act(async () => {
      vi.advanceTimersByTime(2)
    })
    expect(screen.queryByText(/成功将任务/)).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// 可访问性
// ---------------------------------------------------------------------------

describe('ManualOverride — 可访问性', () => {
  it('标题层级：h2 主标题 + h3 分区标题', () => {
    render(<ManualOverride />)
    expect(screen.getByRole('heading', { level: 2, name: '手动干预' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: /选择任务/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: /选择 Agent/ })).toBeInTheDocument()
  })

  it('原因输入框带必填星号说明文案', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    const { container } = render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    fireEvent.click(screen.getByText('架构师'))
    expect(screen.getByText(/手动干预原因/)).toBeInTheDocument()
    expect((screen.getByText(/手动干预原因/) as HTMLElement).textContent).toContain('*')
    expect(container.querySelector('textarea')).toBeTruthy()
  })

  it('任务与 Agent 项都是 button 元素', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    const { container } = render(<ManualOverride />)
    const taskBtn = screen.getByText('写测试').closest('button')
    const agentBtn = screen.getByText('架构师').closest('button')
    expect(taskBtn).toBeTruthy()
    expect(agentBtn).toBeTruthy()
    expect(container.querySelectorAll('button').length).toBeGreaterThanOrEqual(2)
  })

  it('确认弹窗标题为 h3', () => {
    mockState.pendingTasks = [makeTask({ id: 't1', title: '写测试' })]
    mockState.agents = [agentGeneral]
    const { container } = render(<ManualOverride />)
    fireEvent.click(screen.getByText('写测试'))
    fireEvent.click(screen.getByText('架构师'))
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: '原因' } })
    fireEvent.click(submitButton())
    // 表单 h3 与弹窗 h3 同名 → 弹窗打开后共 2 个同名 h3
    expect(screen.getAllByRole('heading', { level: 3, name: '确认手动分配' })).toHaveLength(2)
  })
})
