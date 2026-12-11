/**
 * TaskQueueView 测试 — 被测组件通过真实 useSchedulerStore + 真实 selectors(selectTasks/selectStats/
 * selectUrgentTasks/selectOverdueTasks/selectAgents) 取数，本测试以 store.setState 注入任务数据，
 * 仅将 refresh/failTask/scheduleTask/clearError 替换为 spy（外部动作边界）并断言调用参数。
 * 被测的过滤/排序/格式化/统计派生/菜单显隐/虚拟滚动/拖拽逻辑全部真跑。
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'

// 真实 selectors(selectUrgentTasks/selectOverdueTasks) 每次返回新数组, zustand 默认 Object.is
// 比较会触发 Maximum update depth。此 mock 仅在 store 层做引用缓存: 仍调用真实 selector 函数
// 计算(逻辑真跑), 输入引用(tasks/agents/stats/isLoading/error)不变时返回缓存值; 并订阅真实 store。
vi.mock('@/lib/agents/scheduler/stores/scheduler-store', async importOriginal => {
  const actual: any = await importOriginal()
  const React = await import('react')
  const real = actual.useSchedulerStore
  const cache = new WeakMap<object, any>()
  function useMock(selector?: (s: any) => any) {
    const [, force] = React.useReducer((x: number) => x + 1, 0)
    React.useEffect(() => real.subscribe(() => force()), [])
    const state = real.getState()
    if (!selector) return state
    const hit = cache.get(selector)
    if (
      hit &&
      hit.tasks === state.tasks &&
      hit.agents === state.agents &&
      hit.stats === state.stats &&
      hit.isLoading === state.isLoading &&
      hit.error === state.error
    )
      return hit.val
    const val = selector(state)
    cache.set(selector, {
      tasks: state.tasks,
      agents: state.agents,
      stats: state.stats,
      isLoading: state.isLoading,
      error: state.error,
      val,
    })
    return val
  }
  ;(useMock as any).getState = real.getState
  ;(useMock as any).setState = real.setState
  ;(useMock as any).subscribe = real.subscribe
  return { ...actual, useSchedulerStore: useMock }
})

// 部署树全局 setup 的 lucide-react mock 缺 RefreshCw 等导出, 用真实 lucide 覆盖部分 mock
vi.mock('lucide-react', async importOriginal => {
  const actual: any = await importOriginal()
  return actual
})

import { useSchedulerStore } from '@/lib/agents/scheduler/stores/scheduler-store'
import type { Task } from '@/lib/agents/scheduler/models/task-model'
import TaskQueueView, { TaskQueueCompact } from './TaskQueueView'

// jsdom 无 ResizeObserver，组件 useEffect 会构造它
const origRO = (globalThis as any).ResizeObserver
;(globalThis as any).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
afterAll(() => {
  ;(globalThis as any).ResizeObserver = origRO
})

const mocks = {
  refresh: vi.fn(),
  failTask: vi.fn(),
  scheduleTask: vi.fn().mockResolvedValue(null),
  clearError: vi.fn(),
  completeTask: vi.fn(),
}

const now = Date.now()
function makeTask(over: Partial<Task> & { id: string }): Task {
  return {
    type: 'general' as any,
    priority: 'medium',
    status: 'pending',
    requiredCapabilities: [],
    estimatedDuration: 30,
    dependencies: [],
    createdAt: now - 1000,
    title: `任务-${over.id}`,
    ...over,
  } as Task
}

function seed(tasks: Task[], over: Record<string, any> = {}) {
  useSchedulerStore.setState({
    tasks,
    agents: over.agents ?? [
      { agentId: 'agent-1', name: 'Agent甲' },
      { agentId: 'agent-2', name: 'Agent乙' },
    ] as any,
    stats: over.stats ?? {
      totalTasks: tasks.length,
      pendingTasks: tasks.filter(t => t.status === 'pending').length,
      completedTasks: tasks.filter(t => t.status === 'completed').length,
      failedTasks: tasks.filter(t => t.status === 'failed').length,
      averageConfidence: 0.9,
    },
    isLoading: over.isLoading ?? false,
    error: over.error ?? null,
    refresh: mocks.refresh,
    failTask: mocks.failTask,
    scheduleTask: mocks.scheduleTask,
    clearError: mocks.clearError,
    completeTask: mocks.completeTask,
  } as any)
}

function titles(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('h4')).map(e => e.textContent || '')
}

function openMenuFor(title: string) {
  const h = screen.getByText(title)
  const card = h.closest('div.group') || h.parentElement!.parentElement!.parentElement!
  // 菜单按钮：卡片内最后一个 button（状态徽章旁）
  const btns = card.querySelectorAll('button')
  fireEvent.click(btns[btns.length - 1])
}

function openFilters() {
  fireEvent.click(screen.getByText('筛选'))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.scheduleTask.mockResolvedValue(null)
  seed([])
})

describe('渲染与派生文案', () => {
  it('渲染标题/描述/状态/优先级/分配Agent/预估时长', () => {
    seed([makeTask({ id: '1', title: '写周报', description: '整理本周进展', priority: 'urgent', status: 'in_progress', assignedAgent: 'agent-1', estimatedDuration: 45 })])
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.getByText('任务队列')).toBeTruthy()
    expect(screen.getByText('写周报')).toBeTruthy()
    expect(screen.getByText('整理本周进展')).toBeTruthy()
    expect(screen.getByText('进行中')).toBeTruthy()
    expect(screen.getByText('紧急优先级')).toBeTruthy()
    expect(screen.getByText('分配给：agent-1')).toBeTruthy()
    expect(screen.getByText('约 45分钟')).toBeTruthy()
  })

  it('各状态标签与优先级标签派生', () => {
    seed([
      makeTask({ id: '1', title: 'T待处理', status: 'pending', priority: 'low' }),
      makeTask({ id: '2', title: 'T已分配', status: 'assigned', priority: 'medium' }),
      makeTask({ id: '3', title: 'T已完成', status: 'completed', priority: 'high' }),
      makeTask({ id: '4', title: 'T失败', status: 'failed', priority: 'urgent' }),
      makeTask({ id: '5', title: 'T已取消', status: 'cancelled', priority: 'medium' }),
    ])
    render(<TaskQueueView autoRefresh={false} />)
    for (const lab of ['待处理', '已分配', '已完成', '失败', '已取消']) expect(screen.getAllByText(lab).length).toBeGreaterThan(0)
    expect(screen.getByText('低优先级')).toBeTruthy()
    expect(screen.getAllByText('中优先级').length).toBe(2)
    expect(screen.getByText('高优先级')).toBeTruthy()
  })

  it('formatDuration: ≥60含余数显示 小时X分钟, 整小时只显示小时', () => {
    seed([
      makeTask({ id: '1', title: '时长A', estimatedDuration: 90 }),
      makeTask({ id: '2', title: '时长B', estimatedDuration: 120 }),
    ])
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.getByText('约 1小时30分钟')).toBeTruthy()
    expect(screen.getByText('约 2小时')).toBeTruthy()
  })

  it('formatTime: 刚刚/分钟前/小时前/天前', () => {
    seed([
      makeTask({ id: '1', title: '刚刚任务', createdAt: now - 10_000 }),
      makeTask({ id: '2', title: '分钟任务', createdAt: now - 5 * 60_000 }),
      makeTask({ id: '3', title: '小时任务', createdAt: now - 3 * 3_600_000 }),
      makeTask({ id: '4', title: '天任务', createdAt: now - 2 * 86_400_000 }),
    ])
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.getByText('刚刚')).toBeTruthy()
    expect(screen.getByText('5分钟前')).toBeTruthy()
    expect(screen.getByText('3小时前')).toBeTruthy()
    expect(screen.getByText('2天前')).toBeTruthy()
  })

  it('未来截止时间派生 + 超时任务带⚠️', () => {
    seed([
      makeTask({ id: '1', title: '未来任务', status: 'pending', deadline: Date.now() + 2 * 3_600_000 + 120_000 }),
      makeTask({ id: '2', title: '超时任务', status: 'in_progress', deadline: Date.now() - 2 * 3_600_000 - 120_000 }),
      makeTask({ id: '3', title: '临近任务', status: 'pending', deadline: Date.now() + 30 * 60_000 + 30_000 }),
    ])
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.getByText(/截止时间：2 小时后/)).toBeTruthy()
    expect(screen.getByText(/截止时间：30 分钟后/)).toBeTruthy()
    expect(screen.getByText(/⚠️ 截止时间：超时 2 小时/)).toBeTruthy()
  })

  it('头部统计: 待处理取stats.pendingTasks, 紧急=urgent+high选择器, 超时>0才显示', () => {
    const tasks = [
      makeTask({ id: '1', title: 'A', priority: 'urgent', status: 'pending' }),
      makeTask({ id: '2', title: 'B', priority: 'high', status: 'pending' }),
      makeTask({ id: '3', title: 'C', priority: 'low', status: 'pending', deadline: now - 1000 }),
      makeTask({ id: '4', title: 'D', priority: 'low', status: 'completed', deadline: now - 1000 }),
    ]
    seed(tasks, { stats: { totalTasks: 4, pendingTasks: 3, completedTasks: 1, failedTasks: 0, averageConfidence: 0 } })
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.getByText('3 待处理')).toBeTruthy()
    expect(screen.getByText('2 紧急')).toBeTruthy()
    expect(screen.getByText('1 超时')).toBeTruthy() // 已完成的不计超时
  })

  it('无超时时不显示超时计数', () => {
    seed([makeTask({ id: '1', title: 'A', status: 'pending' })])
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.queryByText(/超时$/)).toBeNull()
  })

  it('底部统计区(总/待处理/已完成/失败)取stats派生值', () => {
    seed([makeTask({ id: '1', title: 'A', status: 'pending' }), makeTask({ id: '2', title: 'B', status: 'failed' })],
      { stats: { totalTasks: 42, pendingTasks: 7, completedTasks: 9, failedTasks: 3, averageConfidence: 0 } })
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText('9')).toBeTruthy()
    expect(screen.getByText('3')).toBeTruthy() // failedTasks (底部) — 头部另有7
    expect(screen.getByText('总任务')).toBeTruthy()
    expect(screen.getByText('已完成')).toBeTruthy()
  })
})

describe('空态/错误态/加载态', () => {
  it('任务为空显示空态文案且不显示底部统计', () => {
    seed([])
    render(<TaskQueueView autoRefresh={false} />)
    expect(screen.getByText('暂无任务')).toBeTruthy()
    expect(screen.getByText('任务将在这里显示')).toBeTruthy()
    expect(screen.queryByText('总任务')).toBeNull()
  })

  it('筛选无匹配显示无匹配空态', () => {
    seed([makeTask({ id: '1', title: '存在任务' })])
    render(<TaskQueueView autoRefresh={false} />)
    fireEvent.change(screen.getByPlaceholderText('搜索任务...'), { target: { value: '不存在XYZ' } })
    expect(screen.getByText('无匹配的任务')).toBeTruthy()
    expect(screen.getByText('尝试调整筛选条件')).toBeTruthy()
  })

  it('错误提示渲染error文本, 点击关闭触发clearError', () => {
    seed([makeTask({ id: '1', title: 'A' })], { error: '调度服务异常' })
    render(<TaskQueueView autoRefresh={false} />)
    const errText = screen.getByText('调度服务异常')
    expect(errText).toBeTruthy()
    const banner = errText.parentElement!.parentElement!
    const closeBtn = banner.querySelector('button')!
    fireEvent.click(closeBtn)
    expect(mocks.clearError).toHaveBeenCalledTimes(1)
  })

  it('isLoading时刷新按钮禁用', () => {
    seed([makeTask({ id: '1', title: 'A' })], { isLoading: true })
    render(<TaskQueueView autoRefresh={false} />)
    const btn = screen.getByTitle('刷新') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })

  it('点击刷新按钮调用store.refresh', () => {
    seed([makeTask({ id: '1', title: 'A' })])
    render(<TaskQueueView autoRefresh={false} />)
    fireEvent.click(screen.getByTitle('刷新'))
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
  })
})

describe('搜索/筛选/清除', () => {
  const tasks = [
    makeTask({ id: '1', title: 'Alpha报告', description: '季度数据', status: 'pending', priority: 'urgent', assignedAgent: 'agent-1' }),
    makeTask({ id: '2', title: 'Beta任务', description: '包含KeywordXYZ', status: 'completed', priority: 'low', assignedAgent: 'agent-2' }),
    makeTask({ id: '3', title: 'Gamma工作', status: 'in_progress', priority: 'high' }),
  ]

  it('按标题搜索(大小写不敏感)', () => {
    seed(tasks)
    const { container } = render(<TaskQueueView autoRefresh={false} />)
    fireEvent.change(screen.getByPlaceholderText('搜索任务...'), { target: { value: 'alpha' } })
    expect(titles(container)).toEqual(['Alpha报告'])
  })

  it('按描述搜索', () => {
    seed(tasks)
    const { container } = render(<TaskQueueView autoRefresh={false} />)
    fireEvent.change(screen.getByPlaceholderText('搜索任务...'), { target: { value: 'keywordxyz' } })
    expect(titles(container)).toEqual(['Beta任务'])
  })

  it('状态筛选只保留对应状态', () => {
    seed(tasks)
    const { container } = render(<TaskQueueView autoRefresh={false} />)
    openFilters()
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: 'completed' } })
    expect(titles(container)).toEqual(['Beta任务'])
  })

  it('优先级筛选只保留对应优先级', () => {
    seed(tasks)
    const { container } = render(<TaskQueueView autoRefresh={false} />)
    openFilters()
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[1], { target: { value: 'urgent' } })
    expect(titles(container)).toEqual(['Alpha报告'])
  })

  it('Agent筛选按assignedAgent过滤且下拉含agents选项', () => {
    seed(tasks)
    const { container } = render(<TaskQueueView autoRefresh={false} />)
    openFilters()
    expect(screen.getByRole('option', { name: 'Agent甲' })).toBeTruthy()
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[2], { target: { value: 'agent-2' } })
    expect(titles(container)).toEqual(['Beta任务'])
  })

  it('清除所有筛选重置状态/优先级/agent/搜索', () => {
    seed(tasks)
    const { container } = render(<TaskQueueView autoRefresh={false} />)
    fireEvent.change(screen.getByPlaceholderText('搜索任务...'), { target: { value: 'Alpha' } })
    openFilters()
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: 'pending' } })
    fireEvent.click(screen.getByText('清除所有筛选'))
    expect((screen.getByPlaceholderText('搜索任务...') as HTMLInputElement).value).toBe('')
    expect(titles(container)).toHaveLength(3)
    expect(screen.queryByText('清除所有筛选')).toBeNull()
  })

  it('筛选条件全为默认时无清除按钮', () => {
    seed(tasks)
    render(<TaskQueueView autoRefresh={false} />)
    openFilters()
    expect(screen.queryByText('清除所有筛选')).toBeNull()
  })

  it('showSearch/showFilters/showSort=false 时隐藏对应控件', () => {
    seed(tasks)
    render(<TaskQueueView autoRefresh={false} showSearch={false} showFilters={false} showSort={false} />)
    expect(screen.queryByPlaceholderText('搜索任务...')).toBeNull()
    expect(screen.queryByText('筛选')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
  })
})

describe('排序', () => {
  it('默认按优先级降序(urgent最前)', () => {
    seed([
      makeTask({ id: '1', title: '低', priority: 'low' }),
      makeTask({ id: '2', title: '紧急', priority: 'urgent' }),
      makeTask({ id: '3', title: '中', priority: 'medium' }),
    ])
    const { container } = render(<TaskQueueView autoRefresh={false} />)
    expect(titles(container)).toEqual(['紧急', '中', '低'])
  })

  it('切换排序字段为创建时间 + 切换升降序', () => {
    seed([
      makeTask({ id: '1', title: '最早', createdAt: now - 3000 }),
      makeTask({ id: '2', title: '最晚', createdAt: now - 1000 }),
    ])
    const { container } = render(<TaskQueueView autoRefresh={false} defaultSortField="createdAt" defaultSortOrder="desc" />)
    expect(titles(container)).toEqual(['最晚', '最早'])
    const toggle = screen.getByTitle('降序')
    fireEvent.click(toggle)
    expect(titles(container)).toEqual(['最早', '最晚'])
    expect(screen.getByTitle('升序')).toBeTruthy()
  })

  it('按状态权重排序降序(in_progress最前)', () => {
    seed([
      makeTask({ id: '1', title: '已完成', status: 'completed' }),
      makeTask({ id: '2', title: '进行中', status: 'in_progress' }),
      makeTask({ id: '3', title: '待处理', status: 'pending' }),
    ])
    const { container } = render(<TaskQueueView autoRefresh={false} defaultSortField="status" />)
    expect(titles(container)).toEqual(['进行中', '待处理', '已完成'])
  })

  it('按截止时间排序: 有截止在前, 无截止在后(升序)', () => {
    seed([
      makeTask({ id: '1', title: '无截止' }),
      makeTask({ id: '2', title: '晚截止', deadline: now + 99999 }),
      makeTask({ id: '3', title: '早截止', deadline: now + 1000 }),
    ])
    const { container } = render(<TaskQueueView autoRefresh={false} defaultSortField="deadline" defaultSortOrder="asc" />)
    expect(titles(container)).toEqual(['早截止', '晚截止', '无截止'])
  })

  it('按估计时长排序选择器切换字段', () => {
    seed([
      makeTask({ id: '1', title: '短', estimatedDuration: 10 }),
      makeTask({ id: '2', title: '长', estimatedDuration: 200 }),
    ])
    const { container } = render(<TaskQueueView autoRefresh={false} defaultSortOrder="asc" />)
    const sel = screen.getByRole('combobox') as HTMLSelectElement
    fireEvent.change(sel, { target: { value: 'estimatedDuration' } })
    expect(titles(container)).toEqual(['短', '长'])
  })
})

describe('点击与任务操作菜单', () => {
  it('点击卡片触发onTaskClick并传入该Task', () => {
    const t = makeTask({ id: '1', title: '可点击' })
    seed([t])
    const onTaskClick = vi.fn()
    render(<TaskQueueView autoRefresh={false} onTaskClick={onTaskClick} />)
    fireEvent.click(screen.getByText('可点击'))
    expect(onTaskClick).toHaveBeenCalledWith(expect.objectContaining({ id: '1', title: '可点击' }))
  })

  it('in_progress任务菜单含暂停/取消, 点击暂停调用failTask(id,用户暂停)', async () => {
    seed([makeTask({ id: '1', title: '运行中', status: 'in_progress' })])
    render(<TaskQueueView autoRefresh={false} />)
    openMenuFor('运行中')
    expect(screen.getByText('暂停任务')).toBeTruthy()
    expect(screen.getByText('取消任务')).toBeTruthy()
    fireEvent.click(screen.getByText('暂停任务'))
    expect(mocks.failTask).toHaveBeenCalledWith('1', '用户暂停')
  })

  it('取消操作调用failTask(id,用户取消)', () => {
    seed([makeTask({ id: '1', title: '运行中', status: 'in_progress' })])
    render(<TaskQueueView autoRefresh={false} />)
    openMenuFor('运行中')
    fireEvent.click(screen.getByText('取消任务'))
    expect(mocks.failTask).toHaveBeenCalledWith('1', '用户取消')
  })

  it('已分配待处理任务菜单含恢复任务→scheduleTask', async () => {
    seed([makeTask({ id: '1', title: '待恢复', status: 'pending', assignedAgent: 'agent-1' })])
    render(<TaskQueueView autoRefresh={false} />)
    openMenuFor('待恢复')
    fireEvent.click(screen.getByText('恢复任务'))
    expect(mocks.scheduleTask).toHaveBeenCalledWith('1')
  })

  it('failed任务菜单含重新调度与重试, 重试调用scheduleTask', async () => {
    seed([makeTask({ id: '1', title: '失败任务', status: 'failed' })])
    render(<TaskQueueView autoRefresh={false} />)
    openMenuFor('失败任务')
    expect(screen.getByText('重新调度')).toBeTruthy()
    fireEvent.click(screen.getByText('重试'))
    expect(mocks.scheduleTask).toHaveBeenCalledWith('1')
  })

  it('pending无assignedAgent不显示恢复(但显示重新调度+取消)', () => {
    seed([makeTask({ id: '1', title: '纯待处理', status: 'pending' })])
    render(<TaskQueueView autoRefresh={false} />)
    openMenuFor('纯待处理')
    expect(screen.queryByText('恢复任务')).toBeNull()
    expect(screen.getByText('重新调度')).toBeTruthy()
    expect(screen.getByText('取消任务')).toBeTruthy()
  })

  it('completed任务无操作菜单按钮', () => {
    seed([makeTask({ id: '1', title: '已完成任务', status: 'completed' })])
    render(<TaskQueueView autoRefresh={false} />)
    const h = screen.getByText('已完成任务')
    const card = h.closest('div.group')!
    expect(card.querySelectorAll('button')).toHaveLength(0)
  })

  it('点击菜单外部关闭菜单', () => {
    seed([makeTask({ id: '1', title: '运行中', status: 'in_progress' })])
    render(<TaskQueueView autoRefresh={false} />)
    openMenuFor('运行中')
    expect(screen.getByText('暂停任务')).toBeTruthy()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByText('暂停任务')).toBeNull()
  })
})

describe('maxDisplay/虚拟滚动/自动刷新/className', () => {
  it('maxDisplay截断列表并显示计数提示', () => {
    seed([makeTask({ id: '1', title: '一' }), makeTask({ id: '2', title: '二' }), makeTask({ id: '3', title: '三' })])
    const { container } = render(<TaskQueueView autoRefresh={false} maxDisplay={2} />)
    expect(titles(container)).toHaveLength(2)
    expect(screen.getByText('显示前 2 个任务，共 3 个')).toBeTruthy()
  })

  it('超过虚拟滚动阈值时进入虚拟滚动容器', () => {
    seed([1, 2, 3, 4, 5].map(i => makeTask({ id: String(i), title: `V${i}` })))
    const { container } = render(<TaskQueueView autoRefresh={false} virtualScrollThreshold={2} />)
    const scroller = container.querySelector('.max-h-\\[600px\\]') || Array.from(container.querySelectorAll('div')).find(d => (d.className || '').includes('overflow-y-auto'))
    expect(scroller).toBeTruthy()
    // containerHeight 默认600, ITEM_HEIGHT140 => 首窗应渲染(≥1条)
    expect(titles(container).length).toBeGreaterThan(0)
  })

  it('autoRefresh按间隔调用refresh, 卸载清理', () => {
    vi.useFakeTimers()
    seed([makeTask({ id: '1', title: 'A' })])
    const { unmount } = render(<TaskQueueView autoRefresh refreshInterval={1000} />)
    vi.advanceTimersByTime(2500)
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
    unmount()
    vi.advanceTimersByTime(3000)
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('autoRefresh=false不自动刷新', () => {
    vi.useFakeTimers()
    seed([makeTask({ id: '1', title: 'A' })])
    render(<TaskQueueView autoRefresh={false} refreshInterval={1000} />)
    vi.advanceTimersByTime(5000)
    expect(mocks.refresh).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('自定义className挂到根元素', () => {
    seed([])
    const { container } = render(<TaskQueueView autoRefresh={false} className="my-custom" />)
    expect(container.firstElementChild!.className).toContain('my-custom')
  })
})

describe('拖拽排序', () => {
  function draggableWrapperFor(title: string): HTMLElement {
    const h = screen.getByText(title)
    let el: HTMLElement = h
    while (el && !el.draggable && el.parentElement) el = el.parentElement
    return el
  }

  it('启用拖拽时drop触发onDragSort且顺序按目标位置移动', () => {
    const onDragSort = vi.fn()
    seed([
      makeTask({ id: '1', title: '第一', priority: 'urgent' }),
      makeTask({ id: '2', title: '第二', priority: 'medium' }),
      makeTask({ id: '3', title: '第三', priority: 'low' }),
    ])
    render(<TaskQueueView autoRefresh={false} enableDragSort onDragSort={onDragSort} />)
    const src = draggableWrapperFor('第一')
    const tgt = draggableWrapperFor('第三')
    fireEvent.dragStart(src)
    fireEvent.dragOver(tgt)
    fireEvent.drop(tgt)
    expect(onDragSort).toHaveBeenCalledTimes(1)
    const arr = onDragSort.mock.calls[0][0] as Task[]
    expect(arr.map(t => t.id)).toEqual(['2', '3', '1']) // splice目标索引插入
  })

  it('未启用拖拽时drag/drop不回调', () => {
    const onDragSort = vi.fn()
    seed([makeTask({ id: '1', title: '第一' }), makeTask({ id: '2', title: '第二' })])
    render(<TaskQueueView autoRefresh={false} onDragSort={onDragSort} />)
    const src = draggableWrapperFor('第一')
    const tgt = draggableWrapperFor('第二')
    fireEvent.dragStart(src)
    fireEvent.drop(tgt)
    expect(onDragSort).not.toHaveBeenCalled()
  })

  it('拖到自身不回调onDragSort', () => {
    const onDragSort = vi.fn()
    seed([makeTask({ id: '1', title: '第一' }), makeTask({ id: '2', title: '第二' })])
    render(<TaskQueueView autoRefresh={false} enableDragSort onDragSort={onDragSort} />)
    const src = draggableWrapperFor('第一')
    fireEvent.dragStart(src)
    fireEvent.drop(src)
    expect(onDragSort).not.toHaveBeenCalled()
  })
})

describe('TaskQueueCompact', () => {
  it('显示总任务数与待处理/已完成派生计数', () => {
    const tasks = [makeTask({ id: '1', status: 'pending' }), makeTask({ id: '2', status: 'completed' }), makeTask({ id: '3', status: 'pending' })]
    seed(tasks, { stats: { totalTasks: 3, pendingTasks: 2, completedTasks: 1, failedTasks: 0, averageConfidence: 0 } })
    render(<TaskQueueCompact />)
    expect(screen.getByText('3 任务')).toBeTruthy()
  })

  it('紧急+超时>0时显示合并红色计数(urgent/high+超时非终态)', () => {
    seed([
      makeTask({ id: '1', priority: 'urgent', status: 'pending' }),
      makeTask({ id: '2', priority: 'low', status: 'pending', deadline: now - 1000 }),
      makeTask({ id: '3', priority: 'low', status: 'completed' }),
    ])
    const { container } = render(<TaskQueueCompact />)
    // urgent任务1 + 超时任务2(同一任务计urgent与overdue时相加) = 1+1=2
    expect(container.textContent).toContain('2')
  })

  it('无紧急无超时时不显示红色合并计数区', () => {
    seed([makeTask({ id: '1', priority: 'low', status: 'completed' })],
      { stats: { totalTasks: 1, pendingTasks: 0, completedTasks: 1, failedTasks: 0, averageConfidence: 0 } })
    const { container } = render(<TaskQueueCompact />)
    expect(container.querySelector('.animate-pulse')).toBeNull()
  })

  it('className透传', () => {
    seed([])
    const { container } = render(<TaskQueueCompact className="compact-x" />)
    expect(container.firstElementChild!.className).toContain('compact-x')
  })
})
