/**
 * T1113 — src/lib/websocket/dashboard/RoomView.tsx
 *
 * 覆盖策略：
 *  - 组件本体（RoomView / RoomHeader / MessageItem / MessageInput / MemberPanel）
 *    全部真跑，用 @testing-library/react 真渲染。
 *  - 唯一外部依赖是 './websocket-store'（zustand store），用手写记录型 stub 替换，
 *    完整复刻真实 store 的 getter 语义（rooms + currentRoomId → getCurrentRoom()），
 *    并记录每个 action 调用（toggleRoomSettings / toggleMemberPanel）。
 *  - mock 路径用任务书指定的 '@/lib/websocket/dashboard/websocket-store'；
 *    文件内额外用相对路径 '../websocket-store' 再 import 一次，断言两者是**同一个模块**
 *    （useWebSocketStore 函数引用相等）→ 实测证明 RoomView 源码里的 './websocket-store'
 *    与 alias 指向同一模块，mock 必然命中。
 *  - 时间源用 fake timers 固定（formatTime 用真实当前时间做差值）。
 *  - jsdom 未实现 Element.prototype.scrollIntoView（RoomView 自动滚动会调用），需打桩。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import type { Room } from '@/lib/websocket/rooms'
import type { StoredMessage, MessageReaction } from '@/lib/websocket/message-store'

// ============================================================================
// 手写记录型 websocket 通道桩（替换 @/lib/websocket/dashboard/websocket-store）
// ============================================================================

interface StubState {
  rooms: Room[]
  currentRoomId: string | null
  currentUserId: string | null
  currentUserName: string | null
  messages: Map<string, StoredMessage[]>
  participants: Map<string, unknown[]>
  showMemberPanel: boolean
  showRoomSettings: unknown
}

interface RecordedCall {
  name: string
  args: unknown[]
}

const { storeState, recorded, listeners, emit, patch, record, subscribe, resetStub, getVersion } =
  vi.hoisted(() => {
    const storeState = {
      rooms: [] as unknown[],
      currentRoomId: null as string | null,
      currentUserId: null as string | null,
      currentUserName: null as string | null,
      messages: new Map<string, unknown[]>(),
      participants: new Map<string, unknown[]>(),
      showMemberPanel: false,
      showRoomSettings: false as unknown,
    }
    const recorded: RecordedCall[] = []
    let version = 0
    const getVersion = () => version
    const listeners = new Set<() => void>()
    const emit = () => listeners.forEach(l => l())
    const patch = (next: Record<string, unknown>) => {
      Object.assign(storeState, next)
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
      storeState.rooms = []
      storeState.currentRoomId = null
      storeState.currentUserId = null
      storeState.currentUserName = null
      storeState.messages = new Map()
      storeState.participants = new Map()
      storeState.showMemberPanel = false
      storeState.showRoomSettings = false
      recorded.length = 0
      version++
      listeners.clear()
      emit()
    }
    return { storeState, recorded, listeners, emit, patch, record, subscribe, resetStub, getVersion }
  })

vi.mock('@/lib/websocket/dashboard/websocket-store', async () => {
  const react = await import('react')

  const actions = {
    toggleRoomSettings: (show?: boolean) => {
      record('toggleRoomSettings', [show])
      patch({
        showRoomSettings:
          show !== undefined ? show : !(storeState.showRoomSettings as boolean),
      })
    },
    toggleMemberPanel: (show?: boolean) => {
      record('toggleMemberPanel', [show])
      patch({
        showMemberPanel:
          show !== undefined ? show : !(storeState.showMemberPanel as boolean),
      })
    },
  }

  const getters = {
    // 与真实 zustand store 一致：按 currentRoomId 在 rooms 里找
    getCurrentRoom: () =>
      (storeState.rooms as unknown[]).find(
        r => (r as { id: string }).id === storeState.currentRoomId
      ) as unknown,
    getCurrentMessages: () =>
      storeState.currentRoomId ? (storeState.messages.get(storeState.currentRoomId) ?? []) : [],
    getCurrentParticipants: () =>
      storeState.currentRoomId
        ? (storeState.participants.get(storeState.currentRoomId) ?? [])
        : [],
  }

  // useSyncExternalStore 要求 getSnapshot 返回稳定引用，否则无限重渲染 → 按版本号缓存。
  let cache: { version: number; value: unknown } | null = null
  const snapshot = () => {
    const version = getVersion()
    if (!cache || cache.version !== version) {
      cache = { version, value: { ...storeState, ...actions, ...getters } }
    }
    return cache.value
  }

  const useStore = () => react.useSyncExternalStore(subscribe, snapshot, snapshot)

  return {
    useWebSocketStore: useStore,
    __stub: {
      getState: () => storeState,
      setState: patch,
      recorded,
      reset: resetStub,
    },
  }
})

// 组件（真实源码，真跑）
import { RoomView, RoomView as NamedRoomView } from '../RoomView'
import DefaultRoomView from '../RoomView'
// 同一个文件的第二种写法（相对路径）——用于实测 alias 与相对路径是否同一模块
import * as storeByAlias from '@/lib/websocket/dashboard/websocket-store'
import * as storeByRelative from '../websocket-store'

interface StubApi {
  getState: () => StubState
  setState: (n: Record<string, unknown>) => void
  recorded: RecordedCall[]
  reset: () => void
}

const stub = (
  storeByAlias as unknown as { __stub: StubApi }
).__stub

// ============================================================================
// 测试数据工厂
// ============================================================================

const NOW = new Date('2026-12-10T08:00:00.000Z')

function makeRoom(partial: Record<string, unknown> = {}): Room {
  return {
    id: 'room-1',
    name: '通用聊天',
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
  } as unknown as Room
}

function makeMessage(partial: Record<string, unknown> = {}): StoredMessage {
  return {
    id: 'm-1',
    roomId: 'room-1',
    userId: 'user-1',
    userName: '小明',
    type: 'text',
    content: '你好',
    timestamp: NOW,
    ...partial,
  } as unknown as StoredMessage
}

function makeParticipant(partial: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    name: '小明',
    color: '#ff0000',
    role: 'member',
    joinedAt: NOW,
    isTyping: false,
    lastActivity: NOW,
    isOnline: true,
    ...partial,
  }
}

function makeReaction(partial: Partial<MessageReaction> = {}): MessageReaction {
  return {
    emoji: '👍',
    userId: 'user-2',
    userName: '小红',
    timestamp: NOW,
    ...partial,
  }
}

/** 把房间 / 消息 / 参与者灌进 stub，并可选设置当前用户 */
function setup(opts: {
  room?: Room | null
  messages?: StoredMessage[]
  participants?: unknown[]
  currentUserId?: string | null
  currentUserName?: string | null
  showMemberPanel?: boolean
  showRoomSettings?: boolean
}) {
  const room = opts.room === undefined ? makeRoom() : opts.room
  stub.setState({
    rooms: room ? [room] : [],
    currentRoomId: room ? room.id : null,
    currentUserId: opts.currentUserId === undefined ? 'user-1' : opts.currentUserId,
    currentUserName: opts.currentUserName === undefined ? '小明' : opts.currentUserName,
    messages: new Map([['room-1', opts.messages ?? []]]),
    participants: new Map([['room-1', opts.participants ?? []]]),
    showMemberPanel: opts.showMemberPanel ?? false,
    showRoomSettings: opts.showRoomSettings ?? false,
  })
}

/** 取某条消息的根容器（className 含 'mb-4 flex gap-3'） */
function messageEl(content: string): HTMLElement {
  const el = screen.getByText(content).closest('div.mb-4')
  if (!el) throw new Error(`message element not found for ${content}`)
  return el as HTMLElement
}

function callsOf(name: string): RecordedCall[] {
  return stub.recorded.filter(c => c.name === name)
}

// ============================================================================
// 生命周期
// ============================================================================

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  stub.reset()
  // jsdom 未实现 scrollIntoView，RoomView 的自动滚动 effect 会调用它
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ============================================================================
// 1. mock 路径命中验证
// ============================================================================

describe('T1113 RoomView — mock 路径命中验证', () => {
  it("alias 路径与相对路径解析到同一个 store 模块（useWebSocketStore 引用相等）", () => {
    expect((storeByAlias as { useWebSocketStore: unknown }).useWebSocketStore).toBe(
      (storeByRelative as { useWebSocketStore: unknown }).useWebSocketStore
    )
  })

  it('组件渲染时确实使用了被 mock 的 store（未落回真实 zustand store）', () => {
    setup({ room: makeRoom({ name: '命中测试房' }) })
    render(<RoomView />)
    expect(screen.getByText('命中测试房')).toBeInTheDocument()
    // 真实 store 里没有房间 → 若 mock 未命中，这里应该是空态
    expect(screen.queryByText('欢迎来到 WebSocket 房间')).toBeNull()
  })

  it('具名导出与默认导出指向同一组件', () => {
    expect(DefaultRoomView).toBe(NamedRoomView)
  })
})

// ============================================================================
// 2. 空态（无当前房间）
// ============================================================================

describe('T1113 RoomView — 无当前房间空态', () => {
  it('无房间时渲染欢迎文案', () => {
    setup({ room: null })
    render(<RoomView />)
    expect(screen.getByText('欢迎来到 WebSocket 房间')).toBeInTheDocument()
  })

  it('无房间时渲染引导说明与 👋 图标', () => {
    setup({ room: null })
    render(<RoomView />)
    expect(screen.getByText('从左侧选择一个房间，或创建新房间开始聊天')).toBeInTheDocument()
    expect(screen.getByText('👋')).toBeInTheDocument()
  })

  it('无房间时不渲染消息输入框', () => {
    setup({ room: null })
    render(<RoomView />)
    expect(screen.queryByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)')).toBeNull()
  })

  it('无房间时不渲染房间头部与设置浮层', () => {
    setup({ room: null })
    render(<RoomView />)
    expect(screen.queryByText('通用聊天')).toBeNull()
    expect(screen.queryByText('房间设置')).toBeNull()
  })

  it('无房间时不渲染「暂无消息」空态（空态只属于有房间但无消息）', () => {
    setup({ room: null })
    render(<RoomView />)
    expect(screen.queryByText('暂无消息，开始第一条对话吧！')).toBeNull()
  })
})

// ============================================================================
// 3. 房间头部
// ============================================================================

describe('T1113 RoomView — 房间头部', () => {
  it('渲染房间名称', () => {
    setup({ room: makeRoom({ name: '设计评审室' }) })
    render(<RoomView />)
    expect(screen.getByText('设计评审室')).toBeInTheDocument()
  })

  it.each([
    { type: 'chat', label: '聊天' },
    { type: 'task', label: '任务' },
    { type: 'project', label: '项目' },
    { type: 'document', label: '项目' },
    { type: 'voice', label: '项目' },
    { type: 'video', label: '项目' },
  ])('房间类型 $type 渲染标签「$label」', ({ type, label }) => {
    setup({ room: makeRoom({ type }) })
    render(<RoomView />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it.each([
    { type: 'task', icon: '📋' },
    { type: 'project', icon: '📁' },
    { type: 'chat', icon: '💬' },
    { type: 'document', icon: '📄' },
    { type: 'voice', icon: '🎤' },
    { type: 'video', icon: '📹' },
  ])('房间类型 $type 渲染图标 $icon', ({ type, icon }) => {
    setup({ room: makeRoom({ type }) })
    render(<RoomView />)
    // 怪癖：chat 类型的图标 💬 与「暂无消息」空态图标同字面，故用 getAllByText 断言至少命中一次
    expect(screen.getAllByText(icon).length).toBeGreaterThan(0)
  })

  it('渲染参与者数量', () => {
    setup({
      room: makeRoom(),
      participants: [makeParticipant({ id: 'u1' }), makeParticipant({ id: 'u2' })],
    })
    render(<RoomView />)
    expect(screen.getByText('2 位成员')).toBeInTheDocument()
  })

  it('无参与者时成员数为 0', () => {
    setup({ room: makeRoom(), participants: [] })
    render(<RoomView />)
    expect(screen.getByText('0 位成员')).toBeInTheDocument()
  })

  it('渲染房间活跃时间的相对时间', () => {
    setup({ room: makeRoom({ lastActivity: new Date(NOW.getTime() - 5 * 60 * 1000) }) })
    render(<RoomView />)
    expect(screen.getByText('5 分钟前活跃')).toBeInTheDocument()
  })
})

// ============================================================================
// 4. formatTime 时间档位
// ============================================================================

describe('T1113 RoomView — formatTime 时间档位', () => {
  const cases: Array<{ label: string; ago: number; expectText: string }> = [
    { label: '0 秒前', ago: 0, expectText: '刚刚' },
    { label: '30 秒前', ago: 30 * 1000, expectText: '刚刚' },
    { label: '59 秒前', ago: 59 * 1000, expectText: '刚刚' },
    { label: '1 分钟前', ago: 60 * 1000, expectText: '1 分钟前' },
    { label: '5 分钟前', ago: 5 * 60 * 1000, expectText: '5 分钟前' },
    { label: '59 分钟前', ago: 59 * 60 * 1000, expectText: '59 分钟前' },
    { label: '1 小时前', ago: 60 * 60 * 1000, expectText: '1 小时前' },
    { label: '2 小时前', ago: 2 * 3600 * 1000, expectText: '2 小时前' },
    { label: '23 小时前', ago: 23 * 3600 * 1000, expectText: '23 小时前' },
    { label: '1 天前', ago: 24 * 3600 * 1000, expectText: '1 天前' },
    { label: '3 天前', ago: 3 * 86400 * 1000, expectText: '3 天前' },
    { label: '6 天前', ago: 6 * 86400 * 1000, expectText: '6 天前' },
  ]

  it.each(cases)('活跃时间 $label 显示为「$expectText」', ({ ago, expectText }) => {
    setup({ room: makeRoom({ lastActivity: new Date(NOW.getTime() - ago) }) })
    render(<RoomView />)
    expect(screen.getByText(`${expectText}活跃`)).toBeInTheDocument()
  })

  it('活跃时间超过 7 天走 toLocaleDateString（不再显示 N 天前）', () => {
    const old = new Date(NOW.getTime() - 10 * 86400 * 1000)
    setup({ room: makeRoom({ lastActivity: old }) })
    render(<RoomView />)
    expect(screen.queryByText('10 天前活跃')).toBeNull()
    expect(
      screen.getByText(`${old.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })}活跃`)
    ).toBeInTheDocument()
  })

  it('恰好 7 天前走日期分支（days < 7 不成立）', () => {
    const old = new Date(NOW.getTime() - 7 * 86400 * 1000)
    setup({ room: makeRoom({ lastActivity: old }) })
    render(<RoomView />)
    expect(screen.queryByText('7 天前活跃')).toBeNull()
    expect(
      screen.getByText(`${old.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' })}活跃`)
    ).toBeInTheDocument()
  })

  it('未来时间（负差值）显示为「刚刚」（怪癖：不显示未来）', () => {
    setup({ room: makeRoom({ lastActivity: new Date(NOW.getTime() + 60 * 60 * 1000) }) })
    render(<RoomView />)
    expect(screen.getByText('刚刚活跃')).toBeInTheDocument()
  })
})

// ============================================================================
// 5. 消息列表渲染
// ============================================================================

describe('T1113 RoomView — 消息列表', () => {
  it('无消息时渲染消息空态', () => {
    setup({ room: makeRoom(), messages: [] })
    render(<RoomView />)
    expect(screen.getByText('暂无消息，开始第一条对话吧！')).toBeInTheDocument()
  })

  it('渲染消息内容与作者名', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ content: '大家早上好' })] })
    render(<RoomView />)
    expect(screen.getByText('大家早上好')).toBeInTheDocument()
    expect(screen.getByText('小明')).toBeInTheDocument()
  })

  it('渲染消息时间戳（formatMessageTime）', () => {
    const ts = new Date('2026-12-10T08:00:00.000Z')
    setup({ room: makeRoom(), messages: [makeMessage({ timestamp: ts })] })
    render(<RoomView />)
    expect(screen.getByText(ts.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }))).toBeInTheDocument()
  })

  it('自己的消息容器带 flex-row-reverse', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-1', content: '我的消息' })],
    })
    render(<RoomView />)
    expect(messageEl('我的消息').className).toContain('flex-row-reverse')
  })

  it('他人的消息容器不带 flex-row-reverse', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-2', content: '他人消息' })],
    })
    render(<RoomView />)
    expect(messageEl('他人消息').className).not.toContain('flex-row-reverse')
  })

  it('自己的消息头像用蓝色底，他人消息头像用灰色底', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [
        makeMessage({ id: 'a', userId: 'user-1', content: '我的消息' }),
        makeMessage({ id: 'b', userId: 'user-2', content: '他人消息' }),
      ],
    })
    render(<RoomView />)
    const ownAvatar = messageEl('我的消息').querySelector('.rounded-full')
    const otherAvatar = messageEl('他人消息').querySelector('.rounded-full')
    expect(ownAvatar?.className).toContain('bg-blue-500')
    expect(otherAvatar?.className).toContain('bg-gray-400')
  })

  it('自己的消息气泡右对齐蓝色，他人消息气泡灰色', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [
        makeMessage({ id: 'a', userId: 'user-1', content: '我的消息' }),
        makeMessage({ id: 'b', userId: 'user-2', content: '他人消息' }),
      ],
    })
    render(<RoomView />)
    const ownBubble = messageEl('我的消息').querySelector('.max-w-\\[70\\%\\]')
    const otherBubble = messageEl('他人消息').querySelector('.max-w-\\[70\\%\\]')
    expect(ownBubble?.className).toContain('ml-auto')
    expect(ownBubble?.className).toContain('bg-blue-500')
    expect(otherBubble?.className).not.toContain('ml-auto')
    expect(otherBubble?.className).toContain('bg-gray-100')
  })

  it('自己的消息显示「表情」「回复」操作按钮', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-1', content: '我的消息' })],
    })
    render(<RoomView />)
    const scope = within(messageEl('我的消息'))
    expect(scope.getByRole('button', { name: '😊 表情' })).toBeInTheDocument()
    expect(scope.getByRole('button', { name: '↩️ 回复' })).toBeInTheDocument()
  })

  it('他人的消息不显示「表情」「回复」操作按钮', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-2', content: '他人消息' })],
    })
    render(<RoomView />)
    const scope = within(messageEl('他人消息'))
    expect(scope.queryByRole('button', { name: '😊 表情' })).toBeNull()
    expect(scope.queryByRole('button', { name: '↩️ 回复' })).toBeNull()
  })

  it('edited=true 时渲染「(已编辑)」标记', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ edited: true, content: '改过的消息' })] })
    render(<RoomView />)
    expect(screen.getByText('(已编辑)')).toBeInTheDocument()
  })

  it('pinned=true 时渲染 📌 标记与置顶边框类', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ pinned: true, content: '置顶消息' })] })
    render(<RoomView />)
    expect(screen.getByText('📌')).toBeInTheDocument()
    expect(messageEl('置顶消息').className).toContain('border-yellow-200')
  })

  it('带 replyTo 的消息渲染「回复消息」引用标记', () => {
    setup({
      room: makeRoom(),
      messages: [makeMessage({ replyTo: 'm-0', content: '回复体' })],
    })
    render(<RoomView />)
    expect(screen.getByText('回复消息')).toBeInTheDocument()
  })

  it('无 replyTo 的消息不渲染「回复消息」标记', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ content: '普通消息' })] })
    render(<RoomView />)
    expect(screen.queryByText('回复消息')).toBeNull()
  })

  it('头像首字母大写取自 message.userName（不是 currentUserName）', () => {
    setup({
      room: makeRoom(),
      currentUserName: '忽略我',
      messages: [makeMessage({ userName: 'zhangsan', content: '首字母消息' })],
    })
    render(<RoomView />)
    expect(messageEl('首字母消息').querySelector('.rounded-full')?.textContent).toBe('Z')
  })
})

// ============================================================================
// 6. 表情回应
// ============================================================================

describe('T1113 RoomView — 表情回应', () => {
  it('点击「😊 表情」展开快捷表情面板', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-1', content: '可回应消息' })],
    })
    render(<RoomView />)
    const scope = within(messageEl('可回应消息'))
    expect(scope.queryByRole('button', { name: '👍' })).toBeNull()
    fireEvent.click(scope.getByRole('button', { name: '😊 表情' }))
    expect(scope.getByRole('button', { name: '👍' })).toBeInTheDocument()
    expect(scope.getByRole('button', { name: '❤️' })).toBeInTheDocument()
    expect(scope.getByRole('button', { name: '😂' })).toBeInTheDocument()
    expect(scope.getByRole('button', { name: '🎉' })).toBeInTheDocument()
    expect(scope.getByRole('button', { name: '👏' })).toBeInTheDocument()
    expect(scope.getByRole('button', { name: '🤔' })).toBeInTheDocument()
  })

  it('点击快捷表情调用 onReactMessage(messageId, emoji)', () => {
    const onReactMessage = vi.fn()
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ id: 'msg-42', userId: 'user-1', content: '被回应消息' })],
    })
    render(<RoomView onReactMessage={onReactMessage} />)
    const scope = within(messageEl('被回应消息'))
    fireEvent.click(scope.getByRole('button', { name: '😊 表情' }))
    fireEvent.click(scope.getByRole('button', { name: '🎉' }))
    expect(onReactMessage).toHaveBeenCalledTimes(1)
    expect(onReactMessage).toHaveBeenCalledWith('msg-42', '🎉')
  })

  it('选择快捷表情后面板收起', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-1', content: '收起消息' })],
    })
    render(<RoomView />)
    const scope = within(messageEl('收起消息'))
    fireEvent.click(scope.getByRole('button', { name: '😊 表情' }))
    expect(scope.getByRole('button', { name: '👍' })).toBeInTheDocument()
    fireEvent.click(scope.getByRole('button', { name: '👍' }))
    expect(scope.queryByRole('button', { name: '👍' })).toBeNull()
  })

  it('再次点击「😊 表情」可切换收起快捷表情面板', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-1', content: '切换消息' })],
    })
    render(<RoomView />)
    const scope = within(messageEl('切换消息'))
    fireEvent.click(scope.getByRole('button', { name: '😊 表情' }))
    fireEvent.click(scope.getByRole('button', { name: '😊 表情' }))
    expect(scope.queryByRole('button', { name: '👍' })).toBeNull()
  })

  it('已有 reactions 渲染为徽章并显示计数', () => {
    setup({
      room: makeRoom(),
      messages: [
        makeMessage({
          content: '带回应消息',
          reactions: [makeReaction({ emoji: '👍' }), makeReaction({ emoji: '👍', userId: 'u3' })],
        }),
      ],
    })
    render(<RoomView />)
    const scope = within(messageEl('带回应消息'))
    // 怪癖：reactions 按「每个 reaction 一个按钮」渲染，同一 emoji 会出现多个按钮
    expect(scope.getAllByRole('button', { name: /👍/ }).length).toBeGreaterThan(0)
    // 怪癖：每个 reaction 按钮都渲染一次聚合计数 → 同字面 "2" 出现多次
    expect(scope.getAllByText('2').length).toBeGreaterThan(0)
  })

  it('点击已有 reaction 徽章调用 onReactMessage(messageId, emoji)', () => {
    const onReactMessage = vi.fn()
    setup({
      room: makeRoom(),
      messages: [
        makeMessage({ id: 'msg-7', content: '已有回应', reactions: [makeReaction({ emoji: '❤️' })] }),
      ],
    })
    render(<RoomView onReactMessage={onReactMessage} />)
    const scope = within(messageEl('已有回应'))
    fireEvent.click(scope.getByRole('button', { name: /❤️/ }))
    expect(onReactMessage).toHaveBeenCalledWith('msg-7', '❤️')
  })

  it('reactions 为空数组时不渲染回应区', () => {
    setup({
      room: makeRoom(),
      messages: [makeMessage({ content: '无回应消息', reactions: [] })],
    })
    render(<RoomView />)
    const scope = within(messageEl('无回应消息'))
    expect(scope.queryByRole('button', { name: /👍/ })).toBeNull()
  })

  it('未传 onReactMessage 时点击表情不抛错', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ userId: 'user-1', content: '无回调消息' })],
    })
    render(<RoomView />)
    const scope = within(messageEl('无回调消息'))
    expect(() => fireEvent.click(scope.getByRole('button', { name: '😊 表情' }))).not.toThrow()
    expect(() => fireEvent.click(scope.getByRole('button', { name: '👍' }))).not.toThrow()
  })
})

// ============================================================================
// 7. 消息输入与发送
// ============================================================================

describe('T1113 RoomView — 消息输入', () => {
  it('渲染输入框与发送按钮', () => {
    setup({ room: makeRoom() })
    render(<RoomView />)
    expect(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /发送/ })).toBeInTheDocument()
  })

  it('空内容时发送按钮禁用', () => {
    setup({ room: makeRoom() })
    render(<RoomView />)
    expect(screen.getByRole('button', { name: /发送/ })).toBeDisabled()
  })

  it('纯空白内容时发送按钮仍禁用', () => {
    setup({ room: makeRoom() })
    render(<RoomView />)
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '   ' },
    })
    expect(screen.getByRole('button', { name: /发送/ })).toBeDisabled()
  })

  it('输入内容后发送按钮启用', () => {
    setup({ room: makeRoom() })
    render(<RoomView />)
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '你好' },
    })
    expect(screen.getByRole('button', { name: /发送/ })).not.toBeDisabled()
  })

  it('点击发送调用 onSendMessage(content)', () => {
    const onSendMessage = vi.fn()
    setup({ room: makeRoom() })
    render(<RoomView onSendMessage={onSendMessage} />)
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '发送内容' },
    })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSendMessage).toHaveBeenCalledTimes(1)
    expect(onSendMessage).toHaveBeenCalledWith('发送内容', undefined)
  })

  it('发送内容做 trim 处理', () => {
    const onSendMessage = vi.fn()
    setup({ room: makeRoom() })
    render(<RoomView onSendMessage={onSendMessage} />)
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '  带空格  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSendMessage).toHaveBeenCalledWith('带空格', undefined)
  })

  it('发送后输入框被清空', () => {
    setup({ room: makeRoom() })
    render(<RoomView />)
    const textarea = screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)')
    fireEvent.change(textarea, { target: { value: '一次性内容' } })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(textarea).toHaveValue('')
  })

  it('空内容点击发送不触发 onSendMessage', () => {
    const onSendMessage = vi.fn()
    setup({ room: makeRoom() })
    render(<RoomView onSendMessage={onSendMessage} />)
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSendMessage).not.toHaveBeenCalled()
  })

  it('纯空白内容点击发送不触发 onSendMessage', () => {
    const onSendMessage = vi.fn()
    setup({ room: makeRoom() })
    render(<RoomView onSendMessage={onSendMessage} />)
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '    ' },
    })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSendMessage).not.toHaveBeenCalled()
  })

  it('Enter 键发送消息', () => {
    const onSendMessage = vi.fn()
    setup({ room: makeRoom() })
    render(<RoomView onSendMessage={onSendMessage} />)
    const textarea = screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)')
    fireEvent.change(textarea, { target: { value: '回车内容' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    expect(onSendMessage).toHaveBeenCalledWith('回车内容', undefined)
  })

  it('Shift+Enter 不发送消息（换行）', () => {
    const onSendMessage = vi.fn()
    setup({ room: makeRoom() })
    render(<RoomView onSendMessage={onSendMessage} />)
    const textarea = screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)')
    fireEvent.change(textarea, { target: { value: '多行内容' } })
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true })
    expect(onSendMessage).not.toHaveBeenCalled()
  })

  it('未传 onSendMessage 时发送不抛错', () => {
    setup({ room: makeRoom() })
    render(<RoomView />)
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '无回调' },
    })
    expect(() => fireEvent.click(screen.getByRole('button', { name: /发送/ }))).not.toThrow()
  })

  it('渲染附件/表情/提及三个快捷操作按钮', () => {
    setup({ room: makeRoom() })
    render(<RoomView />)
    expect(screen.getByRole('button', { name: '📎 附件' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '😊 表情' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: '@ 提及' })).toBeInTheDocument()
  })
})

// ============================================================================
// 8. 回复流程
// ============================================================================

describe('T1113 RoomView — 回复流程', () => {
  it('点击「↩️ 回复」进入回复态并显示被回复者与内容', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [
        makeMessage({ id: 'm-target', userId: 'user-1', userName: '原作者', content: '被回复内容' }),
      ],
    })
    render(<RoomView />)
    expect(screen.queryByText('回复:')).toBeNull()
    fireEvent.click(within(messageEl('被回复内容')).getByRole('button', { name: '↩️ 回复' }))
    expect(screen.getByText('回复:')).toBeInTheDocument()
    // 怪癖：回复上下文里同时展示作者名与内容，与消息列表里的同名文本重复 → 用 getAllByText
    expect(screen.getAllByText('原作者').length).toBeGreaterThan(0)
    expect(screen.getAllByText('被回复内容').length).toBeGreaterThan(0)
  })

  it('回复态下发送时带上 replyTo（被回复消息 id）', () => {
    const onSendMessage = vi.fn()
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ id: 'm-target', userId: 'user-1', content: '被回复内容' })],
    })
    render(<RoomView onSendMessage={onSendMessage} />)
    fireEvent.click(within(messageEl('被回复内容')).getByRole('button', { name: '↩️ 回复' }))
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '回复内容' },
    })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSendMessage).toHaveBeenCalledWith('回复内容', 'm-target')
  })

  it('发送后自动退出回复态', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ id: 'm-target', userId: 'user-1', content: '被回复内容' })],
    })
    render(<RoomView />)
    fireEvent.click(within(messageEl('被回复内容')).getByRole('button', { name: '↩️ 回复' }))
    expect(screen.getByText('回复:')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '回复内容' },
    })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(screen.queryByText('回复:')).toBeNull()
  })

  it('点击「取消回复」退出回复态', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ id: 'm-target', userId: 'user-1', content: '被回复内容' })],
    })
    render(<RoomView />)
    fireEvent.click(within(messageEl('被回复内容')).getByRole('button', { name: '↩️ 回复' }))
    fireEvent.click(screen.getByRole('button', { name: '取消回复 / Cancel reply' }))
    expect(screen.queryByText('回复:')).toBeNull()
  })

  it('取消回复后再发送不带 replyTo', () => {
    const onSendMessage = vi.fn()
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      messages: [makeMessage({ id: 'm-target', userId: 'user-1', content: '被回复内容' })],
    })
    render(<RoomView onSendMessage={onSendMessage} />)
    fireEvent.click(within(messageEl('被回复内容')).getByRole('button', { name: '↩️ 回复' }))
    fireEvent.click(screen.getByRole('button', { name: '取消回复 / Cancel reply' }))
    fireEvent.change(screen.getByPlaceholderText('输入消息... (Enter 发送, Shift+Enter 换行)'), {
      target: { value: '普通消息' },
    })
    fireEvent.click(screen.getByRole('button', { name: /发送/ }))
    expect(onSendMessage).toHaveBeenCalledWith('普通消息', undefined)
  })
})

// ============================================================================
// 9. 成员面板
// ============================================================================

describe('T1113 RoomView — 成员面板', () => {
  it('showMemberPanel=false 时不渲染成员面板', () => {
    setup({ room: makeRoom(), participants: [makeParticipant()], showMemberPanel: false })
    render(<RoomView />)
    expect(screen.queryByText(/成员列表/)).toBeNull()
  })

  it('showMemberPanel=true 时渲染成员列表与人数', () => {
    setup({
      room: makeRoom(),
      participants: [makeParticipant({ id: 'u1' }), makeParticipant({ id: 'u2' })],
      showMemberPanel: true,
    })
    render(<RoomView />)
    expect(screen.getByText('成员列表 (2)')).toBeInTheDocument()
  })

  it('成员面板渲染成员名与在线状态', () => {
    setup({
      room: makeRoom(),
      participants: [makeParticipant({ id: 'u1', name: '在线用户', isOnline: true })],
      showMemberPanel: true,
    })
    render(<RoomView />)
    expect(screen.getByText('在线用户')).toBeInTheDocument()
    expect(screen.getByText('在线')).toBeInTheDocument()
  })

  it('离线成员显示「离线」', () => {
    setup({
      room: makeRoom(),
      participants: [makeParticipant({ id: 'u1', name: '离线用户', isOnline: false })],
      showMemberPanel: true,
    })
    render(<RoomView />)
    expect(screen.getByText('离线')).toBeInTheDocument()
  })

  it('当前用户显示「(你)」标记', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-1',
      participants: [makeParticipant({ id: 'user-1', name: '我本人' })],
      showMemberPanel: true,
    })
    render(<RoomView />)
    expect(screen.getByText('(你)')).toBeInTheDocument()
  })

  it('非当前用户不显示「(你)」标记', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-9',
      participants: [makeParticipant({ id: 'user-1', name: '别人' })],
      showMemberPanel: true,
    })
    render(<RoomView />)
    expect(screen.queryByText('(你)')).toBeNull()
  })

  it('参与者为空时成员面板显示「暂无成员」', () => {
    setup({ room: makeRoom(), participants: [], showMemberPanel: true })
    render(<RoomView />)
    expect(screen.getByText('暂无成员')).toBeInTheDocument()
  })

  it('点击面板关闭按钮调用 toggleMemberPanel(false)', () => {
    setup({ room: makeRoom(), participants: [makeParticipant()], showMemberPanel: true })
    render(<RoomView />)
    fireEvent.click(screen.getByText('✕'))
    expect(callsOf('toggleMemberPanel')).toHaveLength(1)
    expect(callsOf('toggleMemberPanel')[0].args[0]).toBe(false)
  })

  it('点击头部成员按钮调用 toggleMemberPanel（怪癖：收到的是点击事件对象而非布尔）', () => {
    setup({ room: makeRoom(), participants: [makeParticipant()], showMemberPanel: false })
    render(<RoomView />)
    fireEvent.click(screen.getByTitle('成员列表'))
    expect(callsOf('toggleMemberPanel')).toHaveLength(1)
    const arg = callsOf('toggleMemberPanel')[0].args[0]
    expect(arg).not.toBeUndefined()
    expect(typeof arg).toBe('object')
  })

  it('怪癖：事件对象被当作 show 参数写入 store → showMemberPanel 变成真值 → 面板被打开', () => {
    setup({ room: makeRoom(), participants: [makeParticipant()], showMemberPanel: false })
    render(<RoomView />)
    fireEvent.click(screen.getByTitle('成员列表'))
    // 真实 zustand store 的 toggleMemberPanel(show) 语义：show !== undefined → 直接写入
    // 本用例的 stub 复刻该语义，故面板应真的打开
    expect(screen.getByText(/成员列表/)).toBeInTheDocument()
  })
})

// ============================================================================
// 10. 房间设置
// ============================================================================

describe('T1113 RoomView — 房间设置', () => {
  it('showRoomSettings=false 时不渲染设置浮层', () => {
    setup({ room: makeRoom(), showRoomSettings: false })
    render(<RoomView />)
    expect(screen.queryByText('房间设置功能正在开发中...')).toBeNull()
  })

  it('showRoomSettings=true 时渲染设置浮层', () => {
    setup({ room: makeRoom(), showRoomSettings: true })
    render(<RoomView />)
    expect(screen.getByText('房间设置')).toBeInTheDocument()
    expect(screen.getByText('房间设置功能正在开发中...')).toBeInTheDocument()
  })

  it('点击「关闭」调用 toggleRoomSettings(false)', () => {
    setup({ room: makeRoom(), showRoomSettings: true })
    render(<RoomView />)
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    expect(callsOf('toggleRoomSettings')).toHaveLength(1)
    expect(callsOf('toggleRoomSettings')[0].args[0]).toBe(false)
  })

  it('点击头部设置按钮调用 toggleRoomSettings（怪癖：收到的是点击事件对象）', () => {
    setup({ room: makeRoom(), showRoomSettings: false })
    render(<RoomView />)
    fireEvent.click(screen.getByTitle('房间设置'))
    expect(callsOf('toggleRoomSettings')).toHaveLength(1)
    const arg = callsOf('toggleRoomSettings')[0].args[0]
    expect(arg).not.toBeUndefined()
    expect(typeof arg).toBe('object')
  })
})

// ============================================================================
// 11. 退出房间 onLeaveRoom
// ============================================================================

describe('T1113 RoomView — onLeaveRoom 可达性', () => {
  it('渲染出的 UI 中不存在任何退出房间入口', () => {
    setup({ room: makeRoom() })
    const { container } = render(<RoomView />)
    expect(container.textContent).not.toContain('离开')
    expect(container.textContent).not.toContain('退出')
  })

  it('onLeaveRoom 传入后不会被调用（源码中仅解构为 _onLeaveRoom，无调用点 → 不可达分支）', () => {
    const onLeaveRoom = vi.fn()
    setup({ room: makeRoom() })
    render(<RoomView onLeaveRoom={onLeaveRoom} />)
    // 点击所有可见交互元素，确认没有任何路径会触发 onLeaveRoom
    const buttons = screen.getAllByRole('button')
    buttons.forEach(b => fireEvent.click(b))
    expect(onLeaveRoom).not.toHaveBeenCalled()
  })
})

// ============================================================================
// 12. 边界
// ============================================================================

describe('T1113 RoomView — 边界', () => {
  it('超长消息内容完整渲染', () => {
    const long = '超长内容'.repeat(500)
    setup({ room: makeRoom(), messages: [makeMessage({ content: long })] })
    render(<RoomView />)
    expect(screen.getByText(long)).toBeInTheDocument()
  })

  it('60 条消息全部渲染（≥50 条边界）', () => {
    const messages = Array.from({ length: 60 }, (_, i) =>
      makeMessage({ id: `m-${i}`, content: `消息体 ${i}` })
    )
    setup({ room: makeRoom(), messages })
    render(<RoomView />)
    expect(screen.getAllByText(/^消息体 /)).toHaveLength(60)
  })

  it('60 条消息时头部成员数仍正确', () => {
    const messages = Array.from({ length: 60 }, (_, i) =>
      makeMessage({ id: `m-${i}`, content: `消息体 ${i}` })
    )
    setup({ room: makeRoom(), messages, participants: [makeParticipant()] })
    render(<RoomView />)
    expect(screen.getByText('1 位成员')).toBeInTheDocument()
  })

  it('消息 id 重复时两条都渲染（key 唯一性由调用方保证，React 只告警）', () => {
    setup({
      room: makeRoom(),
      messages: [
        makeMessage({ id: 'dup', content: '重复一' }),
        makeMessage({ id: 'dup', content: '重复二' }),
      ],
    })
    render(<RoomView />)
    expect(screen.getByText('重复一')).toBeInTheDocument()
    expect(screen.getByText('重复二')).toBeInTheDocument()
  })

  it('房间对象缺少 name 时不抛错（标题为空）', () => {
    setup({ room: makeRoom({ name: undefined }) })
    expect(() => render(<RoomView />)).not.toThrow()
  })

  it('房间对象缺少 type 时不抛错（图标为空）', () => {
    setup({ room: makeRoom({ type: undefined }) })
    expect(() => render(<RoomView />)).not.toThrow()
    expect(screen.getByText('通用聊天')).toBeInTheDocument()
  })

  it('房间对象缺少 type 时类型标签回落为「项目」', () => {
    setup({ room: makeRoom({ type: undefined }) })
    render(<RoomView />)
    expect(screen.getByText('项目')).toBeInTheDocument()
  })

  it('消息 content 为空字符串时渲染为空内容节点且不抛错', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ content: '' })] })
    expect(() => render(<RoomView />)).not.toThrow()
  })

  it('参与者缺少 color 时头像背景色为 undefined 且不抛错', () => {
    setup({
      room: makeRoom(),
      participants: [makeParticipant({ color: undefined })],
      showMemberPanel: true,
    })
    expect(() => render(<RoomView />)).not.toThrow()
  })

  it('超长房间名渲染存活', () => {
    const name = '超长房间名'.repeat(50)
    setup({ room: makeRoom({ name }) })
    render(<RoomView />)
    expect(screen.getByText(name)).toBeInTheDocument()
  })

  it('消息内容含 HTML 标签时按纯文本渲染（不注入真实标签）', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ content: '<b>危险</b>' })] })
    const { container } = render(<RoomView />)
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText('<b>危险</b>')).toBeInTheDocument()
  })

  it('怪癖：房间缺 lastActivity 时 formatTime 抛 TypeError（无防御性判空）', () => {
    setup({ room: makeRoom({ lastActivity: undefined }) })
    expect(() => render(<RoomView />)).toThrow(TypeError)
  })

  it('怪癖：消息缺 timestamp 时 formatMessageTime 抛 TypeError（无防御性判空）', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ timestamp: undefined, content: '无时间戳' })] })
    expect(() => render(<RoomView />)).toThrow(TypeError)
  })

  it('消息 content 为 undefined 时渲染为空且不抛错（content 用 {message.content} 直出）', () => {
    setup({ room: makeRoom(), messages: [makeMessage({ content: undefined, id: 'no-content' })] })
    expect(() => render(<RoomView />)).not.toThrow()
  })

  it('currentUserId 为 null 时所有消息都按他人消息渲染（无 flex-row-reverse）', () => {
    setup({
      room: makeRoom(),
      currentUserId: null,
      messages: [makeMessage({ userId: 'user-1', content: '匿名视角消息' })],
    })
    render(<RoomView />)
    expect(messageEl('匿名视角消息').className).not.toContain('flex-row-reverse')
  })

  it('currentUserId 与消息 userId 不匹配时按他人消息渲染', () => {
    setup({
      room: makeRoom(),
      currentUserId: 'user-9',
      messages: [makeMessage({ userId: 'user-1', content: '别人的消息' })],
    })
    render(<RoomView />)
    expect(messageEl('别人的消息').className).not.toContain('flex-row-reverse')
  })
})
