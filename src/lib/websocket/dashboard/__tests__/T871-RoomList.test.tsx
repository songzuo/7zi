/**
 * T871 — src/lib/websocket/dashboard/RoomList.tsx
 *
 * 覆盖策略：
 *  - 组件本体（RoomList / RoomCard / CreateRoomModal）全部真跑，@testing-library/react。
 *  - 只桩「外部 websocket 通道」：组件唯一外部依赖是 './websocket-store'
 *    （zustand store，即房间状态/动作的外部通道），用手写记录型 stub 替换，
 *    记录每个动作调用（setSearchQuery / setFilterType / setFilterVisibility /
 *    setCurrentRoom）并可完全控制 rooms / loading / error / currentUserId 等状态。
 *  - 无 icon 库依赖（组件用的是内联 emoji 映射表），故无需 icon 桩。
 *  - 时间源用 fake timers 固定，避免真实 sleep 与相对时间抖动。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

// ============================================================================
// 手写记录型 websocket 通道桩（替换 ./websocket-store）
// ============================================================================

interface StubState {
  rooms: unknown[]
  currentRoomId: string | null
  currentUserId: string | null
  roomsLoading: boolean
  roomsError: string | null
  searchQuery: string
  filterType: string
  filterVisibility: string
}

interface RecordedCall {
  name: string
  args: unknown[]
}

// vi.mock 会被提升到文件顶部，因此桩状态必须用 vi.hoisted 一并提升，
// 否则 mock factory 里访问 recorded / stubState 会抛 TDZ 错误。
const { stubState, recorded, listeners, emit, patch, record, subscribe, resetStub, getVersion } =
  vi.hoisted(() => {
    const stubState = {
      rooms: [] as unknown[],
      currentRoomId: null as string | null,
      currentUserId: null as string | null,
      roomsLoading: false,
      roomsError: null as string | null,
      searchQuery: '',
      filterType: 'all',
      filterVisibility: 'all',
    }
    const recorded: RecordedCall[] = []
    let version = 0
    const getVersion = () => version
    const listeners = new Set<() => void>()
    const emit = () => listeners.forEach(l => l())
    const patch = (next: Partial<typeof stubState>) => {
      Object.assign(stubState, next)
      version++
      emit()
    }
    const record = (name: string, args: unknown[]) => {
      recorded.push({ name, args })
      version++
    }
    const subscribe = (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
    const resetStub = () => {
      stubState.rooms = []
      stubState.currentRoomId = null
      stubState.currentUserId = null
      stubState.roomsLoading = false
      stubState.roomsError = null
      stubState.searchQuery = ''
      stubState.filterType = 'all'
      stubState.filterVisibility = 'all'
      recorded.length = 0
      version++
      listeners.clear()
      emit()
    }
    return {
      stubState,
      recorded,
      listeners,
      emit,
      patch,
      record,
      subscribe,
      resetStub,
      getVersion,
    }
  })

vi.mock('../websocket-store', async () => {
  const react = await import('react')

  const actions = {
    setSearchQuery: (q: string) => {
      record('setSearchQuery', [q])
      patch({ searchQuery: q })
    },
    setFilterType: (t: string) => {
      record('setFilterType', [t])
      patch({ filterType: t })
    },
    setFilterVisibility: (v: string) => {
      record('setFilterVisibility', [v])
      patch({ filterVisibility: v })
    },
    setCurrentRoom: (id: string | null) => {
      record('setCurrentRoom', [id])
      patch({ currentRoomId: id })
    },
  }

  // useSyncExternalStore 要求 getSnapshot 返回稳定引用，否则会无限重渲染。
  // 这里按版本号缓存快照。
  let cache: { version: number; value: unknown } | null = null
  const snapshot = () => {
    const version = getVersion()
    if (!cache || cache.version !== version) {
      cache = { version, value: { ...stubState, ...actions } }
    }
    return cache.value
  }

  const useStore = () => react.useSyncExternalStore(subscribe, snapshot, snapshot)

  return {
    useWebSocketStore: useStore,
    __stub: {
      getState: () => stubState,
      setState: patch,
      recorded,
      reset: resetStub,
    },
  }
})

// 组件（真实源码，真跑）
import { RoomList, RoomList as NamedRoomList } from '../RoomList'
import DefaultRoomList from '../RoomList'
import * as storeModule from '../websocket-store'

const stub = (storeModule as unknown as { __stub: {
  getState: () => StubState
  setState: (n: Partial<StubState>) => void
  recorded: RecordedCall[]
  reset: () => void
} }).__stub

// ============================================================================
// 测试数据工厂
// ============================================================================

const NOW = new Date('2026-12-10T08:00:00.000Z')

function makeRoom(partial: Record<string, unknown> = {}) {
  return {
    id: 'room-1',
    name: 'General Chat',
    type: 'chat',
    documentId: 'doc-1',
    visibility: 'public',
    ownerId: 'owner-1',
    participants: new Map<string, unknown>(),
    data: { content: '', revision: 0 },
    config: {},
    createdAt: NOW,
    updatedAt: NOW,
    lastActivity: NOW,
    invites: new Set<string>(),
    ...partial,
  }
}

function participantsMap(count: number) {
  const m = new Map<string, unknown>()
  for (let i = 0; i < count; i++) m.set(`u${i}`, { id: `u${i}` })
  return m
}

function cardOf(nameText: string): HTMLElement {
  const el = screen.getByText(nameText).closest('div.relative')
  if (!el) throw new Error(`card not found for ${nameText}`)
  return el as HTMLElement
}

// ============================================================================
// 生命周期
// ============================================================================

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  stub.reset()
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { ...window.location, reload: vi.fn() },
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ============================================================================
// 1. 加载态 / 错误态
// ============================================================================

describe('T871 RoomList — 状态分支', () => {
  it('roomsLoading=true 时只渲染加载指示器，不渲染房间列表头部', () => {
    stub.setState({ roomsLoading: true })
    const { container } = render(<RoomList />)
    expect(container.querySelector('.animate-spin')).not.toBeNull()
    expect(screen.queryByText('房间列表')).toBeNull()
    expect(screen.queryByText('创建房间')).toBeNull()
  })

  it('roomsLoading=true 时不渲染错误态与空态文案', () => {
    stub.setState({ roomsLoading: true, roomsError: 'boom' })
    render(<RoomList />)
    expect(screen.queryByText('⚠️')).toBeNull()
    expect(screen.queryByText('boom')).toBeNull()
  })

  it('roomsError 存在时渲染错误文案', () => {
    stub.setState({ roomsError: '房间加载失败' })
    render(<RoomList />)
    expect(screen.getByText('⚠️')).toBeInTheDocument()
    expect(screen.getByText('房间加载失败')).toBeInTheDocument()
  })

  it('roomsError 存在时渲染「重试」按钮且不渲染列表主体', () => {
    stub.setState({ roomsError: '房间加载失败' })
    render(<RoomList />)
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument()
    expect(screen.queryByText('房间列表')).toBeNull()
  })

  it('点击「重试」触发 window.location.reload', () => {
    stub.setState({ roomsError: '房间加载失败' })
    render(<RoomList />)
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect((window.location.reload as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalledTimes(1)
  })

  it('roomsError 为 null 且 roomsLoading 为 false 时渲染主界面', () => {
    stub.setState({ roomsLoading: false, roomsError: null })
    render(<RoomList />)
    expect(screen.getByText('房间列表')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /创建房间/ })).toBeInTheDocument()
  })
})

// ============================================================================
// 2. 空态
// ============================================================================

describe('T871 RoomList — 空态', () => {
  it('无房间且无筛选时展示「暂无房间」', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    expect(screen.getByText('暂无房间')).toBeInTheDocument()
    expect(screen.getByText('🏠')).toBeInTheDocument()
  })

  it('无房间无筛选时展示「创建第一个房间」按钮', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    expect(screen.getByRole('button', { name: '创建第一个房间' })).toBeInTheDocument()
  })

  it('无房间无筛选时底部统计为 0 个房间 0 位成员', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    expect(screen.getByText('0 个房间')).toBeInTheDocument()
    expect(screen.getByText('0 位成员')).toBeInTheDocument()
  })

  it('空态「创建第一个房间」按钮能打开创建弹窗', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    fireEvent.click(screen.getByRole('button', { name: '创建第一个房间' }))
    expect(screen.getByText('创建新房间')).toBeInTheDocument()
  })

  it('有搜索词但无匹配时展示「没有找到匹配的房间」而非「暂无房间」', () => {
    stub.setState({ rooms: [], searchQuery: 'zzz' })
    render(<RoomList />)
    expect(screen.getByText('没有找到匹配的房间')).toBeInTheDocument()
    expect(screen.queryByText('暂无房间')).toBeNull()
  })

  it('有搜索词但无匹配时不展示「创建第一个房间」按钮', () => {
    stub.setState({ rooms: [], searchQuery: 'zzz' })
    render(<RoomList />)
    expect(screen.queryByRole('button', { name: '创建第一个房间' })).toBeNull()
  })

  it.each([
    { label: '类型筛选', state: { filterType: 'chat' } },
    { label: '可见性筛选', state: { filterVisibility: 'private' } },
  ])('$label 生效且无匹配时展示「没有找到匹配的房间」', ({ state }) => {
    stub.setState({ rooms: [], ...state })
    render(<RoomList />)
    expect(screen.getByText('没有找到匹配的房间')).toBeInTheDocument()
  })
})

// ============================================================================
// 3. 列表项渲染
// ============================================================================

describe('T871 RoomList — 房间卡片渲染', () => {
  it('渲染房间名称', () => {
    stub.setState({ rooms: [makeRoom({ name: '设计评审室' })] })
    render(<RoomList />)
    expect(screen.getByText('设计评审室')).toBeInTheDocument()
  })

  it.each([
    { count: 0, expectText: '空房间' },
    { count: 1, expectText: '1 人' },
    { count: 2, expectText: '2 人' },
    { count: 7, expectText: '7 人' },
  ])('成员数 $count 显示为「$expectText」', ({ count, expectText }) => {
    stub.setState({ rooms: [makeRoom({ participants: participantsMap(count) })] })
    render(<RoomList />)
    expect(screen.getByText(expectText)).toBeInTheDocument()
  })

  it.each([
    { type: 'task', icon: '📋' },
    { type: 'project', icon: '📁' },
    { type: 'chat', icon: '💬' },
    { type: 'document', icon: '📄' },
    { type: 'voice', icon: '🎤' },
    { type: 'video', icon: '📹' },
  ])('房间类型 $type 渲染对应图标 $icon', ({ type, icon }) => {
    stub.setState({ rooms: [makeRoom({ type })] })
    render(<RoomList />)
    expect(screen.getByText(icon)).toBeInTheDocument()
  })

  it.each([
    { visibility: 'public', icon: '🌐' },
    { visibility: 'private', icon: '🔒' },
    { visibility: 'invite-only', icon: '✉️' },
  ])('可见性 $visibility 渲染对应图标 $icon', ({ visibility, icon }) => {
    stub.setState({ rooms: [makeRoom({ visibility })] })
    render(<RoomList />)
    expect(screen.getByText(icon)).toBeInTheDocument()
  })

  it('底部统计房间数量与成员总数（基于全部房间，非筛选后）', () => {
    stub.setState({
      rooms: [
        makeRoom({ id: 'a', name: 'A', participants: participantsMap(2) }),
        makeRoom({ id: 'b', name: 'B', participants: participantsMap(3) }),
      ],
      filterType: 'task', // 过滤掉全部（类型都是 chat）
    })
    render(<RoomList />)
    expect(screen.getByText('0 个房间')).toBeInTheDocument()
    expect(screen.getByText('5 位成员')).toBeInTheDocument()
  })

  it('超长房间名与特殊字符渲染存活', () => {
    const longName = '超长房间名称'.repeat(30)
    stub.setState({ rooms: [makeRoom({ name: longName })] })
    render(<RoomList />)
    expect(screen.getByText(longName)).toBeInTheDocument()
  })

  it('特殊字符房间名渲染存活', () => {
    const weird = '<b>危险 & "引号" \'单引号\' 🎉</b>'
    stub.setState({ rooms: [makeRoom({ name: weird })] })
    const { container } = render(<RoomList />)
    expect(container.textContent).toContain('危险')
    expect(container.querySelector('b')).toBeNull() // 文本被转义，未注入真实标签
  })

  it('参与者缺失（participants 为 undefined）时按 0 成员处理且不抛错', () => {
    const room = makeRoom()
    delete (room as Record<string, unknown>).participants
    stub.setState({ rooms: [room] })
    expect(() => render(<RoomList />)).not.toThrow()
    expect(screen.getByText('空房间')).toBeInTheDocument()
  })
})

// ============================================================================
// 4. 相对时间格式化
// ============================================================================

describe('T871 RoomList — 时间格式化', () => {
  const cases: Array<{ label: string; ago: number; expectText: string }> = [
    { label: '30 秒前', ago: 30 * 1000, expectText: '刚刚' },
    { label: '59 秒前', ago: 59 * 1000, expectText: '刚刚' },
    { label: '5 分钟前', ago: 5 * 60 * 1000, expectText: '5 分钟前' },
    { label: '59 分钟前', ago: 59 * 60 * 1000, expectText: '59 分钟前' },
    { label: '2 小时前', ago: 2 * 3600 * 1000, expectText: '2 小时前' },
    { label: '23 小时前', ago: 23 * 3600 * 1000, expectText: '23 小时前' },
    { label: '3 天前', ago: 3 * 86400 * 1000, expectText: '3 天前' },
  ]

  it.each(cases)('lastActivity $label 显示为「$expectText」', ({ ago, expectText }) => {
    stub.setState({ rooms: [makeRoom({ lastActivity: new Date(NOW.getTime() - ago) })] })
    render(<RoomList />)
    expect(screen.getByText(expectText)).toBeInTheDocument()
  })

  it('lastActivity 超过 7 天时显示本地化日期而非相对时间', () => {
    const old = new Date(NOW.getTime() - 10 * 86400 * 1000)
    stub.setState({ rooms: [makeRoom({ lastActivity: old })] })
    render(<RoomList />)
    expect(screen.queryByText('10 天前')).toBeNull()
    expect(screen.getByText(old.toLocaleDateString('zh-CN'))).toBeInTheDocument()
  })
})

// ============================================================================
// 5. 选中态 / 所有者徽标
// ============================================================================

describe('T871 RoomList — 选中态与所有者', () => {
  it('当前房间的卡片带选中类名', () => {
    stub.setState({
      rooms: [makeRoom({ id: 'r-sel', name: '选中房' })],
      currentRoomId: 'r-sel',
    })
    render(<RoomList />)
    expect(cardOf('选中房').className).toContain('border-2 border-blue-500')
  })

  it('非当前房间的卡片不带选中类名', () => {
    stub.setState({
      rooms: [makeRoom({ id: 'r-sel', name: '未选中房' })],
      currentRoomId: 'other',
    })
    render(<RoomList />)
    expect(cardOf('未选中房').className).not.toContain('border-2 border-blue-500')
    expect(cardOf('未选中房').className).toContain('border-gray-200')
  })

  it('currentUserId 等于 ownerId 时展示「管理员」徽标', () => {
    stub.setState({
      rooms: [makeRoom({ ownerId: 'me', name: '我的房' })],
      currentUserId: 'me',
    })
    render(<RoomList />)
    expect(screen.getByText('管理员')).toBeInTheDocument()
  })

  it('currentUserId 不等于 ownerId 时不展示「管理员」徽标', () => {
    stub.setState({
      rooms: [makeRoom({ ownerId: 'someone', name: '别人的房' })],
      currentUserId: 'me',
    })
    render(<RoomList />)
    expect(screen.queryByText('管理员')).toBeNull()
  })

  it('currentUserId 为 null 时不展示「管理员」徽标', () => {
    stub.setState({ rooms: [makeRoom({ ownerId: 'me', name: '房' })], currentUserId: null })
    render(<RoomList />)
    expect(screen.queryByText('管理员')).toBeNull()
  })
})

// ============================================================================
// 6. 交互回调
// ============================================================================

describe('T871 RoomList — 交互回调', () => {
  it('点击房间卡片触发 onSelectRoom 且参数为 roomId', () => {
    const onSelectRoom = vi.fn()
    stub.setState({ rooms: [makeRoom({ id: 'room-x', name: '可点房' })] })
    render(<RoomList onSelectRoom={onSelectRoom} />)
    fireEvent.click(cardOf('可点房'))
    expect(onSelectRoom).toHaveBeenCalledTimes(1)
    expect(onSelectRoom).toHaveBeenCalledWith('room-x')
  })

  it('点击房间卡片同时调用 store 的 setCurrentRoom', () => {
    stub.setState({ rooms: [makeRoom({ id: 'room-y', name: '房Y' })] })
    render(<RoomList />)
    fireEvent.click(cardOf('房Y'))
    const call = stub.recorded.find(c => c.name === 'setCurrentRoom')
    expect(call).toBeDefined()
    expect(call!.args).toEqual(['room-y'])
  })

  it('hover 非本人房间时出现「离开」按钮', () => {
    stub.setState({
      rooms: [makeRoom({ id: 'room-z', name: '可离开房' })],
      currentUserId: 'me',
    })
    render(<RoomList />)
    expect(screen.queryByRole('button', { name: '离开' })).toBeNull()
    fireEvent.mouseEnter(cardOf('可离开房'))
    expect(screen.getByRole('button', { name: '离开' })).toBeInTheDocument()
  })

  it('hover 本人房间时不出现「离开」按钮（只显示管理员徽标）', () => {
    stub.setState({
      rooms: [makeRoom({ id: 'room-o', name: '本人房', ownerId: 'me' })],
      currentUserId: 'me',
    })
    render(<RoomList />)
    fireEvent.mouseEnter(cardOf('本人房'))
    expect(screen.queryByRole('button', { name: '离开' })).toBeNull()
    expect(screen.getByText('管理员')).toBeInTheDocument()
  })

  it('鼠标离开后「离开」按钮消失', () => {
    stub.setState({ rooms: [makeRoom({ name: '房' })], currentUserId: 'me' })
    render(<RoomList />)
    fireEvent.mouseEnter(cardOf('房'))
    expect(screen.getByRole('button', { name: '离开' })).toBeInTheDocument()
    fireEvent.mouseLeave(cardOf('房'))
    expect(screen.queryByRole('button', { name: '离开' })).toBeNull()
  })

  it('点击「离开」触发 onLeaveRoom 且参数为 roomId', () => {
    const onLeaveRoom = vi.fn()
    stub.setState({
      rooms: [makeRoom({ id: 'room-l', name: '离开房' })],
      currentUserId: 'me',
    })
    render(<RoomList onLeaveRoom={onLeaveRoom} />)
    fireEvent.mouseEnter(cardOf('离开房'))
    fireEvent.click(screen.getByRole('button', { name: '离开' }))
    expect(onLeaveRoom).toHaveBeenCalledTimes(1)
    expect(onLeaveRoom).toHaveBeenCalledWith('room-l')
  })

  it('点击「离开」不会同时触发 onSelectRoom（事件冒泡被 stopPropagation 阻断）', () => {
    const onSelectRoom = vi.fn()
    const onLeaveRoom = vi.fn()
    stub.setState({
      rooms: [makeRoom({ id: 'room-l2', name: '离开房2' })],
      currentUserId: 'me',
    })
    render(<RoomList onSelectRoom={onSelectRoom} onLeaveRoom={onLeaveRoom} />)
    fireEvent.mouseEnter(cardOf('离开房2'))
    fireEvent.click(screen.getByRole('button', { name: '离开' }))
    expect(onLeaveRoom).toHaveBeenCalledTimes(1)
    expect(onSelectRoom).not.toHaveBeenCalled()
  })

  it('未传 onSelectRoom/onLeaveRoom/onCreateRoom 时点击不抛错', () => {
    stub.setState({ rooms: [makeRoom({ id: 'room-n', name: '无回调房' })] })
    render(<RoomList />)
    expect(() => fireEvent.click(cardOf('无回调房'))).not.toThrow()
    expect(() => fireEvent.mouseEnter(cardOf('无回调房'))).not.toThrow()
    expect(() => fireEvent.click(screen.getByRole('button', { name: '离开' }))).not.toThrow()
  })

  it('未传 onCreateRoom 时提交创建表单不抛错', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    fireEvent.click(screen.getByRole('button', { name: /创建房间/ }))
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: '新房间' },
    })
    expect(() =>
      fireEvent.click(screen.getByRole('button', { name: '创建' }))
    ).not.toThrow()
  })
})

// ============================================================================
// 7. 搜索与筛选
// ============================================================================

describe('T871 RoomList — 搜索与筛选', () => {
  it('输入搜索词调用 setSearchQuery 并透传原始文本', () => {
    stub.setState({ rooms: [makeRoom()] })
    render(<RoomList />)
    fireEvent.change(screen.getByPlaceholderText('搜索房间...'), {
      target: { value: 'Chat' },
    })
    const call = stub.recorded.find(c => c.name === 'setSearchQuery')
    expect(call).toBeDefined()
    expect(call!.args).toEqual(['Chat'])
  })

  it('搜索按房间名大小写不敏感匹配', () => {
    stub.setState({
      rooms: [
        makeRoom({ id: 'a1', name: 'General Chat' }),
        makeRoom({ id: 'a2', name: 'Design Review' }),
      ],
      searchQuery: 'general',
    })
    render(<RoomList />)
    expect(screen.getByText('General Chat')).toBeInTheDocument()
    expect(screen.queryByText('Design Review')).toBeNull()
  })

  it('搜索按房间 id 匹配', () => {
    stub.setState({
      rooms: [
        makeRoom({ id: 'alpha-1', name: '房间甲' }),
        makeRoom({ id: 'beta-2', name: '房间乙' }),
      ],
      searchQuery: 'beta',
    })
    render(<RoomList />)
    expect(screen.getByText('房间乙')).toBeInTheDocument()
    expect(screen.queryByText('房间甲')).toBeNull()
  })

  it('切换类型筛选调用 setFilterType', () => {
    stub.setState({ rooms: [makeRoom()] })
    render(<RoomList />)
    fireEvent.change(screen.getByDisplayValue('全部类型'), { target: { value: 'task' } })
    const call = stub.recorded.find(c => c.name === 'setFilterType')
    expect(call).toBeDefined()
    expect(call!.args).toEqual(['task'])
  })

  it('切换可见性筛选调用 setFilterVisibility', () => {
    stub.setState({ rooms: [makeRoom()] })
    render(<RoomList />)
    fireEvent.change(screen.getByDisplayValue('全部可见性'), {
      target: { value: 'invite-only' },
    })
    const call = stub.recorded.find(c => c.name === 'setFilterVisibility')
    expect(call).toBeDefined()
    expect(call!.args).toEqual(['invite-only'])
  })

  it('类型筛选只保留匹配类型的房间', () => {
    stub.setState({
      rooms: [
        makeRoom({ id: 'c1', name: '聊天房', type: 'chat' }),
        makeRoom({ id: 'c2', name: '任务房', type: 'task' }),
      ],
      filterType: 'task',
    })
    render(<RoomList />)
    expect(screen.getByText('任务房')).toBeInTheDocument()
    expect(screen.queryByText('聊天房')).toBeNull()
  })

  it('可见性筛选只保留匹配可见性的房间', () => {
    stub.setState({
      rooms: [
        makeRoom({ id: 'v1', name: '公开房', visibility: 'public' }),
        makeRoom({ id: 'v2', name: '私有房', visibility: 'private' }),
      ],
      filterVisibility: 'private',
    })
    render(<RoomList />)
    expect(screen.getByText('私有房')).toBeInTheDocument()
    expect(screen.queryByText('公开房')).toBeNull()
  })

  it('搜索与类型筛选同时生效（AND 关系）', () => {
    stub.setState({
      rooms: [
        makeRoom({ id: 'x1', name: 'Chat A', type: 'chat' }),
        makeRoom({ id: 'x2', name: 'Chat B', type: 'task' }),
        makeRoom({ id: 'x3', name: 'Other', type: 'task' }),
      ],
      searchQuery: 'chat',
      filterType: 'task',
    })
    render(<RoomList />)
    expect(screen.getByText('Chat B')).toBeInTheDocument()
    expect(screen.queryByText('Chat A')).toBeNull()
    expect(screen.queryByText('Other')).toBeNull()
  })

  it('筛选结果数量在底部统计中体现', () => {
    stub.setState({
      rooms: [
        makeRoom({ id: 'n1', name: 'A', type: 'chat' }),
        makeRoom({ id: 'n2', name: 'B', type: 'task' }),
      ],
      filterType: 'task',
    })
    render(<RoomList />)
    expect(screen.getByText('1 个房间')).toBeInTheDocument()
  })

  it('房间数量参数化：N 个房间渲染 N 张卡片', () => {
    const counts = [1, 3, 5]
    counts.forEach(n => {
      cleanup()
      stub.reset()
      const rooms = Array.from({ length: n }, (_, i) =>
        makeRoom({ id: `p${i}`, name: `房${i}` })
      )
      stub.setState({ rooms })
      render(<RoomList />)
      expect(screen.getByText(`${n} 个房间`)).toBeInTheDocument()
      for (let i = 0; i < n; i++) {
        expect(screen.getByText(`房${i}`)).toBeInTheDocument()
      }
    })
  })
})

// ============================================================================
// 8. 创建房间弹窗
// ============================================================================

describe('T871 RoomList — 创建房间弹窗', () => {
  function openModal() {
    fireEvent.click(screen.getByRole('button', { name: /创建房间/ }))
  }

  it('默认不渲染创建弹窗', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    expect(screen.queryByText('创建新房间')).toBeNull()
  })

  it('点击「创建房间」打开弹窗', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    openModal()
    expect(screen.getByText('创建新房间')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('输入房间名称...')).toBeInTheDocument()
  })

  it('弹窗默认类型为 chat、可见性为 public', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    openModal()
    expect(screen.getByRole('button', { name: '💬 聊天' }).className).toContain('bg-blue-500')
    expect(screen.getByRole('button', { name: '🌐 公开' }).className).toContain('bg-blue-500')
  })

  it('名称为空时「创建」按钮禁用', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    openModal()
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled()
  })

  it('名称为纯空白时「创建」按钮仍禁用', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: '   ' },
    })
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled()
  })

  it('名称为纯空白时点击「创建」不触发 onCreateRoom', () => {
    const onCreateRoom = vi.fn()
    stub.setState({ rooms: [] })
    render(<RoomList onCreateRoom={onCreateRoom} />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: '   ' },
    })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreateRoom).not.toHaveBeenCalled()
  })

  it('提交后 onCreateRoom 收到 name/type/visibility', () => {
    const onCreateRoom = vi.fn()
    stub.setState({ rooms: [] })
    render(<RoomList onCreateRoom={onCreateRoom} />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: '新房间' },
    })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreateRoom).toHaveBeenCalledTimes(1)
    expect(onCreateRoom).toHaveBeenCalledWith({
      name: '新房间',
      type: 'chat',
      visibility: 'public',
    })
  })

  it('提交时对名称做 trim 处理', () => {
    const onCreateRoom = vi.fn()
    stub.setState({ rooms: [] })
    render(<RoomList onCreateRoom={onCreateRoom} />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: '  房间名  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreateRoom).toHaveBeenCalledWith({
      name: '房间名',
      type: 'chat',
      visibility: 'public',
    })
  })

  it.each([
    { label: '任务', button: '📋 任务', type: 'task' },
    { label: '项目', button: '📁 项目', type: 'project' },
    { label: '聊天', button: '💬 聊天', type: 'chat' },
  ])('选择类型 $label 后提交 type 为 $type', ({ button, type }) => {
    const onCreateRoom = vi.fn()
    stub.setState({ rooms: [] })
    render(<RoomList onCreateRoom={onCreateRoom} />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: 'X' },
    })
    fireEvent.click(screen.getByRole('button', { name: button }))
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreateRoom).toHaveBeenCalledWith({
      name: 'X',
      type,
      visibility: 'public',
    })
  })

  it.each([
    { label: '公开', button: '🌐 公开', visibility: 'public' },
    { label: '私有', button: '🔒 私有', visibility: 'private' },
    { label: '邀请', button: '✉️ 邀请', visibility: 'invite-only' },
  ])('选择可见性 $label 后提交 visibility 为 $visibility', ({ button, visibility }) => {
    const onCreateRoom = vi.fn()
    stub.setState({ rooms: [] })
    render(<RoomList onCreateRoom={onCreateRoom} />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: 'X' },
    })
    fireEvent.click(screen.getByRole('button', { name: button }))
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(onCreateRoom).toHaveBeenCalledWith({
      name: 'X',
      type: 'chat',
      visibility,
    })
  })

  it('提交成功后弹窗关闭', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: 'X' },
    })
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    expect(screen.queryByText('创建新房间')).toBeNull()
  })

  it('提交后表单被重置（重新打开时名称为空、类型回默认 chat）', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    openModal()
    fireEvent.change(screen.getByPlaceholderText('输入房间名称...'), {
      target: { value: 'X' },
    })
    fireEvent.click(screen.getByRole('button', { name: '📋 任务' }))
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    openModal()
    expect(screen.getByPlaceholderText('输入房间名称...')).toHaveValue('')
    expect(screen.getByRole('button', { name: '💬 聊天' }).className).toContain('bg-blue-500')
  })

  it('点击「取消」关闭弹窗且不触发 onCreateRoom', () => {
    const onCreateRoom = vi.fn()
    stub.setState({ rooms: [] })
    render(<RoomList onCreateRoom={onCreateRoom} />)
    openModal()
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('创建新房间')).toBeNull()
    expect(onCreateRoom).not.toHaveBeenCalled()
  })

  it('弹窗遮罩点击不直接关闭（组件未绑定遮罩关闭），仅取消按钮关闭', () => {
    stub.setState({ rooms: [] })
    render(<RoomList />)
    openModal()
    fireEvent.click(screen.getByText('创建新房间'))
    expect(screen.getByText('创建新房间')).toBeInTheDocument()
  })
})

// ============================================================================
// 9. 导出形态
// ============================================================================

describe('T871 RoomList — 导出形态', () => {
  it('具名导出与默认导出指向同一组件', () => {
    expect(DefaultRoomList).toBe(NamedRoomList)
  })

  it('默认导出可渲染', () => {
    stub.setState({ rooms: [makeRoom({ name: '默认导出房' })] })
    render(<DefaultRoomList />)
    expect(screen.getByText('默认导出房')).toBeInTheDocument()
  })
})
