/**
 * T802 — useCollaboration 直测
 *
 * 被测源码: src/lib/websocket/useCollaboration.ts
 * 只桩外部边界: socket.io-client 的 io()、@/lib/logger、计时器。
 * 被测逻辑全部真跑: 连接状态机派生、重连退避、房间/用户/光标/输入派生、
 * 文档乐观更新与远端操作应用、事件订阅与退订、各 action 回调。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'

// ---------------------------------------------------------------------------
// 外部边界桩：socket.io-client
// ---------------------------------------------------------------------------
const sockState = vi.hoisted(() => {
  const sockets: any[] = []

  class MockSocket {
    id = 'sock-1'
    connected = false
    disconnectCount = 0
    handlers = new Map<string, Function[]>()
    emitted: Array<{ event: string; args: any[] }> = []

    on(event: string, cb: Function) {
      const list = this.handlers.get(event) ?? []
      list.push(cb)
      this.handlers.set(event, list)
      return this
    }
    off(event: string) {
      this.handlers.delete(event)
      return this
    }
    removeAllListeners(event?: string) {
      if (event) this.handlers.delete(event)
      else this.handlers.clear()
      return this
    }
    emit(event: string, ...args: any[]) {
      this.emitted.push({ event, args })
      return true
    }
    disconnect() {
      this.disconnectCount++
      this.connected = false
      this.trigger('disconnect', 'io client disconnect')
      return this
    }
    /** 模拟服务端事件 */
    trigger(event: string, ...args: any[]) {
      if (event === 'connect') this.connected = true
      if (event === 'disconnect') this.connected = false
      ;(this.handlers.get(event) ?? []).forEach(cb => cb(...args))
    }
    emittedFor(event: string) {
      return this.emitted.filter(e => e.event === event)
    }
  }

  const ioMock = vi.fn((_url: string, _opts: any) => {
    const s = new MockSocket()
    s.id = `sock-${sockets.length + 1}`
    sockets.push(s)
    return s
  })

  return { sockets, ioMock, MockSocket }
})

vi.mock('socket.io-client', () => ({ io: sockState.ioMock }))

// 外部边界桩：统一日志（避免 Sentry 噪音，不参与被测逻辑）
vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  },
}))

import { useCollaboration } from '../useCollaboration'
import type { Operation } from '@/lib/collaboration/manager'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------
const lastSocket = () => sockState.sockets[sockState.sockets.length - 1]

const baseConfig = (over: Record<string, any> = {}) => ({
  url: 'http://localhost:3001',
  token: 'tok-1',
  userId: 'u1',
  userName: 'alice',
  ...over,
})

/** 退避序列（network_error 默认策略：1000ms 起，×1.5，上限 30000ms） */
const BACKOFF = [1000, 1500, 2250, 3375, 5062.5, 7593.75, 11390.625, 17085.9375, 25628.90625, 30000]

const makeUser = (id: string, name = id) => ({
  id,
  name,
  color: '#123456',
  joinedAt: new Date('2026-01-01T00:00:00Z'),
  isTyping: false,
  lastActivity: new Date('2026-01-01T00:00:00Z'),
})

beforeEach(() => {
  sockState.sockets.length = 0
  sockState.ioMock.mockClear()
  vi.spyOn(Math, 'random').mockReturnValue(0.5) // jitter = 0
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// ===========================================================================
describe('T802 useCollaboration — 初始状态与连接建立', () => {
  it('T802-01 初始状态全部为默认值（未连接）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    expect(result.current.connectionState).toBe('disconnected')
    expect(result.current.reconnectionState).toBe('idle')
    expect(result.current.error).toBeNull()
    expect(result.current.isConnected).toBe(false)
    expect(result.current.isInRoom).toBe(false)
    expect(result.current.users).toEqual([])
    expect(result.current.cursors.size).toBe(0)
    expect(result.current.document).toBeNull()
    expect(result.current.typingUsers).toEqual([])
    expect(result.current.reconnectAttempts).toBe(0)
    expect(result.current.connectionQuality).toEqual({
      reconnectAttempts: 0,
      avgReconnectDelay: 0,
      successfulConnections: 0,
      failedConnections: 0,
      totalDowntime: 0,
      isPageVisible: true,
    })
  })

  it('T802-02 autoConnect 默认 true → 挂载即调用 io()，参数完整', () => {
    renderHook(() => useCollaboration(baseConfig()))
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
    expect(sockState.ioMock.mock.calls[0][0]).toBe('http://localhost:3001')
    expect(sockState.ioMock.mock.calls[0][1]).toEqual({
      auth: { token: 'tok-1' },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 10000,
    })
  })

  it('T802-03 autoConnect=false → 不创建 socket，状态保持 disconnected', () => {
    renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    expect(sockState.ioMock).not.toHaveBeenCalled()
    expect(sockState.sockets.length).toBe(0)
  })

  it('T802-04 connect() 建立 socket，连接中状态为 connecting', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
    expect(result.current.connectionState).toBe('connecting')
    expect(result.current.isConnected).toBe(false)
  })

  it('T802-05 服务端 connect 事件 → connected 且 isConnected=true', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    expect(result.current.connectionState).toBe('connected')
    expect(result.current.isConnected).toBe(true)
  })

  it('T802-06 已连接时再次 connect() 不重复建连', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => result.current.connect())
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
  })

  it('T802-07 auth:authenticated 不改变连接状态', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('auth:authenticated', { userId: 'u1' }))
    expect(result.current.connectionState).toBe('connected')
    expect(result.current.error).toBeNull()
  })

  it('T802-08 auth:unauthorized → error 落地 + 断开 socket（断开事件随后覆盖状态为 disconnected）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    const s = lastSocket()
    act(() => s.trigger('auth:unauthorized', { reason: 'token expired' }))
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.error?.message).toBe('token expired')
    // 实际行为锁定：auth:unauthorized 先 setState('error') 再 socket.disconnect()，
    // disconnect 桩同步触发 'disconnect' 事件，其处理器把状态覆盖为 'disconnected'。
    expect(result.current.connectionState).toBe('disconnected')
    expect(s.disconnectCount).toBe(1)
  })

  it('T802-09 auth:unauthorized 无 reason → 默认消息 Unauthorized', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('auth:unauthorized', {}))
    expect(result.current.error?.message).toBe('Unauthorized')
  })
})

// ===========================================================================
describe('T802 useCollaboration — 房间与用户派生', () => {
  it('T802-10 room:joined → isInRoom/users/document 全部落地', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('room:joined', {
        roomId: 'r1',
        users: [makeUser('u2')],
        document: { content: 'hello', revision: 1 },
      })
    )
    expect(result.current.isInRoom).toBe(true)
    expect(result.current.users.map(u => u.id)).toEqual(['u2'])
    expect(result.current.document).toEqual({ content: 'hello', revision: 1 })
  })

  it('T802-11 room:left → 清空房间状态（users/document/isInRoom）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('room:joined', {
        roomId: 'r1',
        users: [makeUser('u2')],
        document: { content: 'hello', revision: 1 },
      })
    )
    act(() => lastSocket().trigger('room:left', { roomId: 'r1' }))
    expect(result.current.isInRoom).toBe(false)
    expect(result.current.users).toEqual([])
    expect(result.current.document).toBeNull()
  })

  it('T802-12 room:user_joined → 追加用户并触发 onUserJoined', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onUserJoined(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => lastSocket().trigger('room:user_joined', { user: makeUser('u2', 'bob') }))
    expect(result.current.users.map(u => u.id)).toEqual(['u2'])
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][0].id).toBe('u2')
  })

  it('T802-13 room:user_left → 同时移除用户、其光标与输入状态', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onUserLeft(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => lastSocket().trigger('room:user_joined', { user: makeUser('u2') }))
    act(() =>
      lastSocket().trigger('cursor:update', {
        userId: 'u2',
        userName: 'u2',
        color: '#fff',
        position: 3,
      })
    )
    act(() => lastSocket().trigger('presence:typing', { userId: 'u2', userName: 'u2', isTyping: true }))
    expect(result.current.cursors.has('u2')).toBe(true)
    expect(result.current.typingUsers).toEqual(['u2'])
    act(() => lastSocket().trigger('room:user_left', { userId: 'u2' }))
    expect(result.current.users).toEqual([])
    expect(result.current.cursors.has('u2')).toBe(false)
    expect(result.current.typingUsers).toEqual([])
    expect(cb).toHaveBeenCalledWith('u2')
  })

  it('T802-14 room:user_list → 整体替换用户列表', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:user_list', { users: [makeUser('a'), makeUser('b')] }))
    expect(result.current.users.map(u => u.id)).toEqual(['a', 'b'])
    act(() => lastSocket().trigger('room:user_list', { users: [makeUser('c')] }))
    expect(result.current.users.map(u => u.id)).toEqual(['c'])
  })

  it('T802-15 初始连接且配置了 roomId/roomType/documentId → 自动发 room:join', () => {
    const { result } = renderHook(() =>
      useCollaboration(
        baseConfig({
          autoConnect: false,
          roomId: 'r9',
          roomType: 'document',
          documentId: 'd9',
        })
      )
    )
    act(() => result.current.connect())
    const s = lastSocket()
    act(() => s.trigger('connect'))
    const joins = s.emittedFor('room:join')
    expect(joins.length).toBe(1)
    expect(joins[0].args[0]).toEqual({ roomId: 'r9', type: 'document', documentId: 'd9' })
  })

  it('T802-16 未配置房间时不自动发 room:join', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    expect(lastSocket().emittedFor('room:join').length).toBe(0)
  })

  it('T802-17 joinRoom → 发出 room:join（含 name），并记录当前房间', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => result.current.joinRoom('r1', 'chat', 'd1', '我的房间'))
    const joins = lastSocket().emittedFor('room:join')
    expect(joins.length).toBe(1)
    expect(joins[0].args[0]).toEqual({
      roomId: 'r1',
      type: 'chat',
      documentId: 'd1',
      name: '我的房间',
    })
  })

  it('T802-18 未连接时 joinRoom → 不发事件', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.joinRoom('r1', 'chat', 'd1'))
    expect(sockState.ioMock).not.toHaveBeenCalled()
  })

  it('T802-19 leaveRoom → 发 room:leave；离开后 openDocument 不再发事件', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => result.current.leaveRoom())
    expect(lastSocket().emittedFor('room:leave')[0].args[0]).toEqual({ roomId: 'r1' })
    act(() => result.current.openDocument('d2'))
    expect(lastSocket().emittedFor('doc:open').length).toBe(0)
  })

  it('T802-20 未在房间时 leaveRoom → 不发事件', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => result.current.leaveRoom())
    expect(lastSocket().emittedFor('room:leave').length).toBe(0)
  })
})

// ===========================================================================
describe('T802 useCollaboration — 文档 / 光标 / 输入', () => {
  it('T802-21 doc:opened → 更新 document', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('doc:opened', { document: { content: 'abc', revision: 7 } }))
    expect(result.current.document).toEqual({ content: 'abc', revision: 7 })
  })

  it('T802-22 doc:sync → 更新 document 并触发 onDocumentUpdate', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onDocumentUpdate(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('doc:sync', { document: { content: 'synced', revision: 3 } }))
    expect(result.current.document).toEqual({ content: 'synced', revision: 3 })
    expect(cb).toHaveBeenCalledWith({ content: 'synced', revision: 3 })
  })

  it('T802-23 doc:operation_applied 在无文档时被忽略（不更新、不回调）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onDocumentUpdate(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('doc:operation_applied', {
        revision: 5,
        operation: { type: 'insert', position: 0, content: 'x' },
      })
    )
    expect(result.current.document).toBeNull()
    expect(cb).not.toHaveBeenCalled()
  })

  it('T802-24 doc:operation_applied 在有文档时应用 insert 并推进 revision', () => {
    const cfg = baseConfig({ autoConnect: false, autoReconnect: false })
    const { result, rerender } = renderHook(props => useCollaboration(props), { initialProps: cfg })
    act(() => result.current.connect())
    const s1 = lastSocket()
    act(() => s1.trigger('connect'))
    act(() =>
      s1.trigger('room:joined', {
        roomId: 'r1',
        users: [],
        document: { content: 'hello', revision: 1 },
      })
    )
    expect(result.current.document?.content).toBe('hello')
    // 触发一次重渲染以刷新 connect 闭包（源码 connect 未依赖 document，属陈旧闭包行为）
    rerender({ ...cfg, token: 'tok-2' })
    act(() => s1.trigger('disconnect', 'transport close'))
    act(() => result.current.connect())
    const s2 = lastSocket()
    expect(s2).not.toBe(s1)
    const cb = vi.fn()
    act(() => result.current.onDocumentUpdate(cb))
    act(() =>
      s2.trigger('doc:operation_applied', {
        revision: 2,
        operation: { type: 'insert', position: 5, content: ' world' },
      })
    )
    expect(result.current.document).toEqual({ content: 'hello world', revision: 2 })
    expect(cb).toHaveBeenCalledTimes(1)
  })

  it('T802-25 sendOperation → 发 doc:operation 且乐观插入内容，revision+1', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('room:joined', {
        roomId: 'r1',
        users: [],
        document: { content: 'hello', revision: 1 },
      })
    )
    const op: Operation = { type: 'insert', position: 5, content: '!' }
    act(() => result.current.sendOperation(op))
    const emits = lastSocket().emittedFor('doc:operation')
    expect(emits.length).toBe(1)
    expect(emits[0].args[0]).toEqual({ roomId: 'r1', operation: op })
    expect(result.current.document).toEqual({ content: 'hello!', revision: 2 })
  })

  it('T802-26 sendOperation delete → 本地内容按 length 截断', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('room:joined', {
        roomId: 'r1',
        users: [],
        document: { content: 'hello world', revision: 1 },
      })
    )
    act(() => result.current.sendOperation({ type: 'delete', position: 5, length: 6 }))
    expect(result.current.document).toEqual({ content: 'hello', revision: 2 })
  })

  it('T802-27 sendOperation retain → 内容不变，revision 仍 +1', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('room:joined', {
        roomId: 'r1',
        users: [],
        document: { content: 'hello', revision: 1 },
      })
    )
    act(() => result.current.sendOperation({ type: 'retain', position: 0 }))
    expect(result.current.document).toEqual({ content: 'hello', revision: 2 })
  })

  it('T802-28 无文档时 sendOperation → 事件照发但 document 仍为 null', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => result.current.sendOperation({ type: 'insert', position: 0, content: 'x' }))
    expect(lastSocket().emittedFor('doc:operation').length).toBe(1)
    expect(result.current.document).toBeNull()
  })

  it('T802-29 未在房间时 sendOperation → 不发事件', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => result.current.sendOperation({ type: 'insert', position: 0, content: 'x' }))
    expect(lastSocket().emittedFor('doc:operation').length).toBe(0)
  })

  it('T802-30 openDocument → 发 doc:open（roomId + documentId）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => result.current.openDocument('doc-7'))
    expect(lastSocket().emittedFor('doc:open')[0].args[0]).toEqual({
      roomId: 'r1',
      documentId: 'doc-7',
    })
  })

  it('T802-31 syncDocument → 发 doc:sync（roomId）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => result.current.syncDocument())
    expect(lastSocket().emittedFor('doc:sync')[0].args[0]).toEqual({ roomId: 'r1' })
  })

  it('T802-32 cursor:update → 写入 cursors Map 并触发 onCursorUpdate', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onCursorUpdate(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('cursor:update', {
        userId: 'u2',
        userName: 'bob',
        color: '#f00',
        position: 12,
        selection: { start: 10, end: 14 },
      })
    )
    expect(result.current.cursors.get('u2')).toEqual({
      userId: 'u2',
      userName: 'bob',
      color: '#f00',
      position: 12,
      selection: { start: 10, end: 14 },
    })
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][0].position).toBe(12)
  })

  it('T802-33 selection:update → 保留原 position，仅更新 selection', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onCursorUpdate(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('cursor:update', {
        userId: 'u2',
        userName: 'bob',
        color: '#f00',
        position: 12,
      })
    )
    act(() =>
      lastSocket().trigger('selection:update', {
        userId: 'u2',
        userName: 'bob',
        color: '#f00',
        selection: { start: 3, end: 9 },
      })
    )
    expect(result.current.cursors.get('u2')).toEqual({
      userId: 'u2',
      userName: 'bob',
      color: '#f00',
      position: 12,
      selection: { start: 3, end: 9 },
    })
    expect(cb).toHaveBeenCalledTimes(2)
    expect(cb.mock.calls[1][0].selection).toEqual({ start: 3, end: 9 })
  })

  it('T802-34 moveCursor → 发 cursor:move（roomId/position/selection）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => result.current.moveCursor(9, { start: 8, end: 11 }))
    expect(lastSocket().emittedFor('cursor:move')[0].args[0]).toEqual({
      roomId: 'r1',
      position: 9,
      selection: { start: 8, end: 11 },
    })
  })

  it('T802-35 presence:typing=true → typingUsers 增加并触发 onTypingUpdate', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onTypingUpdate(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('presence:typing', { userId: 'u2', userName: 'bob', isTyping: true })
    )
    expect(result.current.typingUsers).toEqual(['u2'])
    expect(cb).toHaveBeenCalledWith('u2', 'bob', true)
  })

  it('T802-36 presence:typing=false → 从 typingUsers 移除', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('presence:typing', { userId: 'u2', userName: 'bob', isTyping: true })
    )
    act(() =>
      lastSocket().trigger('presence:typing', { userId: 'u2', userName: 'bob', isTyping: false })
    )
    expect(result.current.typingUsers).toEqual([])
  })

  it('T802-37 setTyping(true) → 立即上报，3 秒后自动上报停止', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => result.current.setTyping(true))
    const emitted = lastSocket().emittedFor('presence:typing')
    expect(emitted.length).toBe(1)
    expect(emitted[0].args[0]).toEqual({ roomId: 'r1', isTyping: true })
    act(() => {
      vi.advanceTimersByTime(3000)
    })
    const all = lastSocket().emittedFor('presence:typing')
    expect(all.length).toBe(2)
    expect(all[1].args[0]).toEqual({ roomId: 'r1', isTyping: false })
  })

  it('T802-38 setTyping(false) → 直接上报停止，不排定时器', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => result.current.setTyping(false))
    expect(lastSocket().emittedFor('presence:typing')[0].args[0]).toEqual({
      roomId: 'r1',
      isTyping: false,
    })
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    expect(lastSocket().emittedFor('presence:typing').length).toBe(1)
  })

  it('T802-39 system:error → 写入 error 并触发 onError', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onError(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('system:error', { message: 'room locked' }))
    expect(result.current.error?.message).toBe('room locked')
    expect(cb).toHaveBeenCalledTimes(1)
    expect(cb.mock.calls[0][0]).toBeInstanceOf(Error)
  })

  it('T802-40 system:error 无 message → 默认 Unknown error', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('system:error', {}))
    expect(result.current.error?.message).toBe('Unknown error')
  })
})

// ===========================================================================
describe('T802 useCollaboration — 断线、重连退避与错误处理', () => {
  it('T802-41 connect_error → error 落地 + 状态 reconnecting + 安排一次重连（scheduled）', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect_error', new Error('boom')))
    expect(result.current.error?.message).toBe('boom')
    // 源码 connect_error 分支在 attempting 时走重连排程，否则先 setState('error') 再
    // 调用 scheduleReconnect，其内 updateState('reconnecting') 覆盖之，故最终态为 reconnecting。
    expect(result.current.connectionState).toBe('reconnecting')
    expect(result.current.reconnectionState).toBe('scheduled')
    expect(result.current.reconnectAttempts).toBe(1)
  })

  it('T802-42 connect_error 无 message → Connection error', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect_error', { message: '' }))
    expect(result.current.error?.message).toBe('Connection error')
  })

  it('T802-43 用户主动断开（io client disconnect）→ 不触发重连', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'io client disconnect'))
    expect(result.current.connectionState).toBe('disconnected')
    expect(result.current.reconnectionState).toBe('idle')
    expect(result.current.reconnectAttempts).toBe(0)
    act(() => {
      vi.advanceTimersByTime(60000)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
  })

  it('T802-44 autoReconnect=false → 断线后不安排重连', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() =>
      useCollaboration(baseConfig({ autoConnect: false, autoReconnect: false }))
    )
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    expect(result.current.reconnectionState).toBe('idle')
    expect(result.current.reconnectAttempts).toBe(0)
    act(() => {
      vi.advanceTimersByTime(60000)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
  })

  it('T802-45 transport close → 状态 reconnecting，重连状态 scheduled，attempts=1', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    expect(result.current.connectionState).toBe('reconnecting')
    expect(result.current.reconnectionState).toBe('scheduled')
    expect(result.current.reconnectAttempts).toBe(1)
  })

  it('T802-46 退避首轮延迟 1000ms（到点才重连）', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    act(() => {
      vi.advanceTimersByTime(999)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
    expect(result.current.reconnectionState).toBe('scheduled')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
    expect(result.current.reconnectionState).toBe('attempting')
  })

  it('T802-47 重连成功后重连状态回到 idle 且 attempts 归零', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    act(() => lastSocket().trigger('connect'))
    expect(result.current.connectionState).toBe('connected')
    expect(result.current.reconnectionState).toBe('idle')
    expect(result.current.reconnectAttempts).toBe(0)
  })

  it('T802-48 第二轮退避 1500ms：attempting 期 connect_error 续排下一轮（attempts 2，1500ms 到点重连）', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect_error', new Error('boom'))) // 第 1 轮排程（delay 1000ms，无 jitter）
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
    expect(result.current.reconnectionState).toBe('attempting')
    // 回归（原守卫死锁已修）：attempting 分支先复位 ref 再续排 ⇒ attempts=2，delay=1000×1.5=1500ms。
    act(() => lastSocket().trigger('connect_error', new Error('boom2')))
    expect(result.current.reconnectAttempts).toBe(2)
    expect(result.current.reconnectionState).toBe('scheduled')
    act(() => {
      vi.advanceTimersByTime(1499)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(3)
    expect(result.current.reconnectionState).toBe('attempting')
  })

  it('T802-49 ping timeout 使用 2000ms 起始延迟', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'ping timeout'))
    act(() => {
      vi.advanceTimersByTime(1999)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
  })

  it('T802-50 io server disconnect 使用 3000ms 起始延迟', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'io server disconnect'))
    act(() => {
      vi.advanceTimersByTime(2999)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
  })

  it('T802-51 auth_error 不重连，直接进入 error 且不写 error 对象', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'auth_error'))
    expect(result.current.connectionState).toBe('error')
    expect(result.current.reconnectionState).toBe('idle')
    expect(result.current.reconnectAttempts).toBe(0)
    expect(result.current.error).toBeNull()
    act(() => {
      vi.advanceTimersByTime(60000)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
  })

  it('T802-52 重连进行中重复触发断线 → 跳过重复排程（attempts 保持 1，重连状态 idle）', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    const s = lastSocket()
    act(() => s.trigger('connect'))
    act(() => s.trigger('disconnect', 'transport close'))
    act(() => s.trigger('disconnect', 'transport close'))
    expect(result.current.reconnectAttempts).toBe(1)
    // 源码锁定：disconnect 处理器先 updateReconnectionState('idle') 再调用 scheduleReconnect；
    // scheduleReconnect 的守卫读 isReconnectingRef（已 true）直接返回，状态保持 idle 而非 scheduled。
    expect(result.current.reconnectionState).toBe('idle')
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
  })

  it('T802-53 超过最大重连次数 → 上限报错并停止重连（attempting 守卫死锁已修）', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect_error', new Error('boom'))) // 轮次 1（delay 1000）
    // 逐轮推进退避并触发失败：第 2..11 次失败中，第 11 次使 attempts(11) > maxAttempts(10) 触顶报错。
    for (let i = 1; i <= 10; i++) {
      act(() => {
        vi.advanceTimersByTime(BACKOFF[i - 1])
      })
      act(() => lastSocket().trigger('connect_error', new Error(`fail-${i}`)))
    }
    expect(result.current.error?.message).toBe(
      'Max reconnection attempts (10) reached for reason: network_error'
    )
    expect(result.current.connectionState).toBe('error')
    expect(result.current.reconnectionState).toBe('idle')
    expect(result.current.reconnectAttempts).toBe(11)
    const callsBefore = sockState.ioMock.mock.calls.length
    act(() => {
      vi.advanceTimersByTime(60000)
    })
    expect(sockState.ioMock.mock.calls.length).toBe(callsBefore)
  })

  it('T802-54 退避延迟封顶 30000ms：第 10 次排程 29999ms 不连、30000ms 到点重连', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect_error', new Error('boom'))) // attempts=1, delay 1000
    // 推进 9 轮：每轮到点重连后触发失败续排，attempts 依次 2..10。
    // 第 10 轮排程 delay = min(1000*1.5^9, 30000) = 30000（封顶）。
    for (let i = 1; i <= 9; i++) {
      act(() => {
        vi.advanceTimersByTime(BACKOFF[i - 1])
      })
      act(() => lastSocket().trigger('connect_error', new Error(`fail-${i}`)))
    }
    expect(result.current.reconnectAttempts).toBe(10)
    const before = sockState.ioMock.mock.calls.length
    act(() => {
      vi.advanceTimersByTime(29999)
    })
    expect(sockState.ioMock.mock.calls.length).toBe(before)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sockState.ioMock.mock.calls.length).toBe(before + 1)
    expect(result.current.reconnectionState).toBe('attempting')
  })

  it('T802-55 onReconnection 回调收到 (状态, 尝试次数)', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onReconnection(cb))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    expect(cb).toHaveBeenCalledWith('idle', 0)
    expect(cb).toHaveBeenCalledWith('scheduled', 1)
  })

  it('T802-56 onReconnection 退订后不再收到回调', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    let unsubscribe: () => void = () => {}
    act(() => {
      unsubscribe = result.current.onReconnection(cb)
    })
    unsubscribe()
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    expect(cb).not.toHaveBeenCalled()
  })

  it('T802-57 onDocumentUpdate 退订后不再收到回调', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    let unsubscribe: () => void = () => {}
    act(() => {
      unsubscribe = result.current.onDocumentUpdate(cb)
    })
    unsubscribe()
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('doc:sync', { document: { content: 'x', revision: 1 } }))
    expect(cb).not.toHaveBeenCalled()
  })
})

// ===========================================================================
describe('T802 useCollaboration — disconnect / reconnect 动作与卸载清理', () => {
  it('T802-58 disconnect() → 断开 socket 并重置全部状态', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    const s = lastSocket()
    act(() => s.trigger('connect'))
    act(() =>
      s.trigger('room:joined', {
        roomId: 'r1',
        users: [makeUser('u2')],
        document: { content: 'hi', revision: 1 },
      })
    )
    act(() =>
      s.trigger('cursor:update', { userId: 'u2', userName: 'u2', color: '#f00', position: 2 })
    )
    act(() =>
      s.trigger('presence:typing', { userId: 'u2', userName: 'u2', isTyping: true })
    )
    act(() => result.current.disconnect())
    expect(s.disconnectCount).toBe(1)
    expect(result.current.connectionState).toBe('disconnected')
    expect(result.current.isConnected).toBe(false)
    expect(result.current.isInRoom).toBe(false)
    expect(result.current.users).toEqual([])
    expect(result.current.cursors.size).toBe(0)
    expect(result.current.document).toBeNull()
    expect(result.current.typingUsers).toEqual([])
    expect(result.current.reconnectAttempts).toBe(0)
  })

  it('T802-59 disconnect() 清空已注册的事件回调（避免内存泄漏）', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    const cb = vi.fn()
    act(() => result.current.onUserJoined(cb))
    act(() => result.current.connect())
    const s = lastSocket()
    act(() => s.trigger('connect'))
    act(() => result.current.disconnect())
    act(() => s.trigger('room:user_joined', { user: makeUser('u2') }))
    expect(cb).not.toHaveBeenCalled()
  })

  it('T802-60 reconnect() → 断开旧连接并在 100ms 后重建连接', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    const s1 = lastSocket()
    act(() => s1.trigger('connect'))
    act(() => result.current.reconnect())
    expect(s1.disconnectCount).toBe(1)
    act(() => {
      vi.advanceTimersByTime(99)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
    expect(lastSocket()).not.toBe(s1)
  })

  it('T802-61 reconnect() 之后 attempts 归零，重连状态 idle', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    expect(result.current.reconnectAttempts).toBe(1)
    act(() => result.current.reconnect())
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(result.current.reconnectAttempts).toBe(0)
    expect(result.current.reconnectionState).toBe('idle')
  })

  it('T802-62 组件卸载 → 断开 socket（清理副作用）', () => {
    const { result, unmount } = renderHook(() =>
      useCollaboration(baseConfig({ autoConnect: false }))
    )
    act(() => result.current.connect())
    const s = lastSocket()
    act(() => s.trigger('connect'))
    unmount()
    expect(s.disconnectCount).toBe(1)
  })

  it('T802-63 挂载即自动连接并卸载时同样断开', () => {
    const { unmount } = renderHook(() => useCollaboration(baseConfig()))
    const s = lastSocket()
    expect(sockState.ioMock).toHaveBeenCalledTimes(1)
    unmount()
    expect(s.disconnectCount).toBe(1)
  })

  it('T802-64 卸载后不再响应服务端事件（无 setState 报错）', () => {
    const { result, unmount } = renderHook(() =>
      useCollaboration(baseConfig({ autoConnect: false }))
    )
    act(() => result.current.connect())
    const s = lastSocket()
    unmount()
    expect(() => s.trigger('room:user_joined', { user: makeUser('u2') })).not.toThrow()
  })

  it('T802-65 disconnect() 后仍可再次 connect() 重建连接', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    const s1 = lastSocket()
    act(() => result.current.disconnect())
    act(() => result.current.connect())
    expect(sockState.ioMock).toHaveBeenCalledTimes(2)
    expect(lastSocket()).not.toBe(s1)
    act(() => lastSocket().trigger('connect'))
    expect(result.current.connectionState).toBe('connected')
  })

  it('T802-66 多用户在线：用户列表与输入状态分别独立维护', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('room:joined', { roomId: 'r1', users: [], document: null }))
    act(() => lastSocket().trigger('room:user_joined', { user: makeUser('u2', 'bob') }))
    act(() => lastSocket().trigger('room:user_joined', { user: makeUser('u3', 'carl') }))
    act(() =>
      lastSocket().trigger('presence:typing', { userId: 'u3', userName: 'carl', isTyping: true })
    )
    expect(result.current.users.map(u => u.name)).toEqual(['bob', 'carl'])
    expect(result.current.typingUsers).toEqual(['u3'])
    act(() => lastSocket().trigger('room:user_left', { userId: 'u2' }))
    expect(result.current.users.map(u => u.name)).toEqual(['carl'])
    expect(result.current.typingUsers).toEqual(['u3'])
  })

  it('T802-67 同一用户重复 typing=true 不产生重复条目', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() =>
      lastSocket().trigger('presence:typing', { userId: 'u2', userName: 'bob', isTyping: true })
    )
    act(() =>
      lastSocket().trigger('presence:typing', { userId: 'u2', userName: 'bob', isTyping: true })
    )
    expect(result.current.typingUsers).toEqual(['u2'])
  })

  it('T802-68 connect() 在已连接状态下被调用时状态保持 connected', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => result.current.connect())
    expect(result.current.connectionState).toBe('connected')
    expect(result.current.isConnected).toBe(true)
  })

  it('T802-69 connect_error 发生在 attempting 期 → 续排下一轮重连（attempts 2，状态 reconnecting/scheduled）', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'transport close'))
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(result.current.reconnectionState).toBe('attempting')
    // 回归（原守卫死锁已修）：attempting 分支复位 reconnectionStateRef 后转发续排 ⇒ attempts=2，
    // 状态 scheduled，连接态 reconnecting，1500ms 后到点重连。
    act(() => lastSocket().trigger('connect_error', new Error('again')))
    expect(result.current.reconnectionState).toBe('scheduled')
    expect(result.current.reconnectAttempts).toBe(2)
    expect(result.current.connectionState).toBe('reconnecting')
    expect(result.current.error?.message).toBe('again')
    const calls = sockState.ioMock.mock.calls.length
    act(() => {
      vi.advanceTimersByTime(1499)
    })
    expect(sockState.ioMock.mock.calls.length).toBe(calls)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(sockState.ioMock.mock.calls.length).toBe(calls + 1)
  })

  it('T802-71 auth_error 落定后手动 reconnect() 可再次排程（isReconnecting 标志已复位回归）', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => lastSocket().trigger('disconnect', 'auth_error'))
    expect(result.current.connectionState).toBe('error')
    // shouldReconnect=false 分支已把 isReconnectingRef 复位；reconnect() 内部先 disconnect()
    // 亦清零该标志，此处验证其 100ms 后确实重建连接而非被守卫吞掉。
    const before = sockState.ioMock.mock.calls.length
    act(() => result.current.reconnect())
    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(sockState.ioMock.mock.calls.length).toBe(before + 1)
  })

  it('T802-70 多次 joinRoom 后 leaveRoom 退的是最后一个房间', () => {
    const { result } = renderHook(() => useCollaboration(baseConfig({ autoConnect: false })))
    act(() => result.current.connect())
    act(() => lastSocket().trigger('connect'))
    act(() => result.current.joinRoom('r1', 'chat', 'd1'))
    act(() => result.current.joinRoom('r2', 'task', 'd2'))
    act(() => result.current.leaveRoom())
    expect(lastSocket().emittedFor('room:leave')[0].args[0]).toEqual({ roomId: 'r2' })
  })
})
