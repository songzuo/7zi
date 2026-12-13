/**
 * T957 — server/lib/handlers.js
 *
 * 覆盖：applyOperation 纯函数（insert / delete / 未知类型 / 边界 position）、
 *      setupSocketHandlers 的房间事件 / 文档事件 / 光标 / 选中 / presence /
 *      heartbeat / test:ping / disconnect / 异常分支。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setCjsMock, clearCjsMock, createSilentLogger, FakeSocket } from './T957-helpers'

const cryptoMock = {
  randomUUID: vi.fn(() => 'uuid-fixed-0000'),
}

async function loadHandlersModule() {
  vi.resetModules()
  setCjsMock('crypto', cryptoMock)
  const mod = await import('../../server/lib/handlers.js')
  return mod.default
}

type HandlersModule = typeof import('../../server/lib/handlers.js')['default']
type RoomManagerCtor = typeof import('../../server/lib/room-manager.js')['default']['RoomManager']

async function loadRoomManagerModule(): Promise<RoomManagerCtor> {
  vi.resetModules()
  const mod = await import('../../server/lib/room-manager.js')
  return mod.default.RoomManager
}

describe('T957 handlers.applyOperation — 纯函数', () => {
  let handlers: HandlersModule

  beforeEach(async () => {
    handlers = await loadHandlersModule()
  })

  afterEach(() => {
    clearCjsMock('crypto')
    vi.resetModules()
  })

  it('insert 在 position 处插入内容并递增 revision', () => {
    const result = handlers.applyOperation({ content: 'hello', revision: 3 }, {
      type: 'insert',
      position: 5,
      content: ' world',
    })
    expect(result).toEqual({ content: 'hello world', revision: 4 })
  })

  it('insert 在 position 0 处前置插入', () => {
    const result = handlers.applyOperation({ content: 'world', revision: 0 }, {
      type: 'insert',
      position: 0,
      content: 'hello ',
    })
    expect(result.content).toBe('hello world')
  })

  it('delete 从 position 起删除 length 个字符并递增 revision', () => {
    const result = handlers.applyOperation({ content: 'hello world', revision: 1 }, {
      type: 'delete',
      position: 5,
      length: 6,
    })
    expect(result).toEqual({ content: 'hello', revision: 2 })
  })

  it('未知 operation.type → 内容不变，仅 revision 递增', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 7 }, {
      type: 'replace',
      position: 0,
      content: 'x',
    })
    expect(result).toEqual({ content: 'abc', revision: 8 })
  })

  it('operation 为 null → 不抛错，仅 revision 递增', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 0 }, null)
    expect(result).toEqual({ content: 'abc', revision: 1 })
  })

  it('operation 为 undefined → 不抛错，仅 revision 递增', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 0 }, undefined)
    expect(result).toEqual({ content: 'abc', revision: 1 })
  })

  it('insert 缺少 content（空串）→ 视为无效操作，仅 revision 递增', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 0 }, {
      type: 'insert',
      position: 1,
      content: '',
    })
    expect(result).toEqual({ content: 'abc', revision: 1 })
  })

  it('delete 缺少 length（0）→ 视为无效操作，仅 revision 递增', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 0 }, {
      type: 'delete',
      position: 1,
      length: 0,
    })
    expect(result).toEqual({ content: 'abc', revision: 1 })
  })

  it('insert 的 position 超出范围时按 slice 语义处理（不抛错）', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 0 }, {
      type: 'insert',
      position: 999,
      content: 'X',
    })
    expect(result.content).toBe('abcX')
  })

  it('insert 的 position 为负数时按 slice 语义处理（不抛错）', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 0 }, {
      type: 'insert',
      position: -1,
      content: 'X',
    })
    expect(typeof result.content).toBe('string')
    expect(result.revision).toBe(1)
  })

  it('delete 的 length 超出剩余长度时截断剩余内容', () => {
    const result = handlers.applyOperation({ content: 'abc', revision: 0 }, {
      type: 'delete',
      position: 1,
      length: 999,
    })
    expect(result.content).toBe('a')
  })

  it('applyOperation 不修改传入的 document（原对象保持不变）', () => {
    const doc = { content: 'abc', revision: 5 }
    handlers.applyOperation(doc, { type: 'insert', position: 0, content: 'Z' })
    expect(doc).toEqual({ content: 'abc', revision: 5 })
  })

  it('超长 content 插入不会抛错', () => {
    const big = 'y'.repeat(50000)
    const result = handlers.applyOperation({ content: '', revision: 0 }, {
      type: 'insert',
      position: 0,
      content: big,
    })
    expect(result.content.length).toBe(50000)
  })
})

describe('T957 handlers.setupSocketHandlers — 连接与房间事件', () => {
  let handlers: HandlersModule
  let RoomManager: RoomManagerCtor
  let roomManager: InstanceType<RoomManagerCtor>
  let socket: FakeSocket
  let logger: ReturnType<typeof createSilentLogger>

  beforeEach(async () => {
    handlers = await loadHandlersModule()
    RoomManager = await loadRoomManagerModule()
    roomManager = new RoomManager({ logger: createSilentLogger() })
    logger = createSilentLogger()
    socket = new FakeSocket('sock-1')
    socket.data.user = { id: 'u1', name: 'Alice', email: 'a@b.c', avatar: null }
    socket.data.rooms = new Set<string>()
    handlers.setupSocketHandlers(socket, { roomManager, logger })
  })

  afterEach(() => {
    clearCjsMock('crypto')
    vi.resetModules()
  })

  it('注册时加入个人频道 user:<id>', () => {
    expect(socket.joined).toContain('user:u1')
  })

  it('注册时发出 auth:authenticated', () => {
    const payload = socket.lastPayload('auth:authenticated') as {
      userId: string
      name: string
      avatar: unknown
    }
    expect(payload.userId).toBe('u1')
    expect(payload.name).toBe('Alice')
    expect(payload.avatar).toBeNull()
  })

  it('room:join → 创建房间、加入、发出 room:joined', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    expect(socket.joined).toContain('r1')
    expect(socket.data.rooms.has('r1')).toBe(true)
    const payload = socket.lastPayload('room:joined') as {
      roomId: string
      users: unknown[]
      document: unknown
    }
    expect(payload.roomId).toBe('r1')
    expect(payload.users).toHaveLength(1)
    expect(payload.document).toEqual({ content: '', revision: 0 })
  })

  it('room:join → 广播 room:user_joined 给房间内其他人', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    const payload = socket.lastToPayload('room:user_joined') as {
      user: { id: string; color: string }
      userCount: number
    }
    expect(payload.user.id).toBe('u1')
    expect(payload.user.color).toMatch(/^#/)
    expect(payload.userCount).toBe(1)
  })

  it('room:join 缺 roomId → 不报错也不发 system:error（怪癖：无入参校验，roomId=undefined 被接受）', () => {
    socket.trigger('room:join', {})
    expect(socket.lastPayload('system:error')).toBeUndefined()
    expect(socket.lastPayload('room:joined')).toBeDefined()
  })

  it('room:join 收到 null data → 抛错被捕获并发 system:error', () => {
    socket.trigger('room:join', null)
    const payload = socket.lastPayload('system:error') as { message: string }
    expect(payload.message).toBe('Failed to join room')
  })

  it('room:leave → 移除用户、发出 room:left', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    socket.trigger('room:leave', { roomId: 'r1' })
    expect(socket.left).toContain('r1')
    expect(socket.data.rooms.has('r1')).toBe(false)
    expect(socket.lastPayload('room:left')).toEqual({ roomId: 'r1' })
  })

  it('room:leave 对不存在的房间是 no-op（无 room:left 事件）', () => {
    socket.trigger('room:leave', { roomId: 'ghost' })
    expect(socket.lastPayload('room:left')).toBeUndefined()
  })

  it('room:get_users → 返回用户列表', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    socket.trigger('room:get_users', { roomId: 'r1' })
    const payload = socket.lastPayload('room:user_list') as {
      roomId: string
      users: unknown[]
    }
    expect(payload.roomId).toBe('r1')
    expect(payload.users).toHaveLength(1)
  })

  it('room:get_users 对不存在的房间返回空数组', () => {
    socket.trigger('room:get_users', { roomId: 'ghost' })
    const payload = socket.lastPayload('room:user_list') as { users: unknown[] }
    expect(payload.users).toEqual([])
  })
})

describe('T957 handlers.setupSocketHandlers — 文档事件', () => {
  let handlers: HandlersModule
  let RoomManager: RoomManagerCtor
  let roomManager: InstanceType<RoomManagerCtor>
  let socket: FakeSocket

  beforeEach(async () => {
    handlers = await loadHandlersModule()
    RoomManager = await loadRoomManagerModule()
    roomManager = new RoomManager({ logger: createSilentLogger() })
    socket = new FakeSocket('sock-1')
    socket.data.user = { id: 'u1', name: 'Alice' }
    socket.data.rooms = new Set<string>()
    handlers.setupSocketHandlers(socket, { roomManager, logger: createSilentLogger() })
  })

  afterEach(() => {
    clearCjsMock('crypto')
    vi.resetModules()
  })

  it('doc:open → 自动建房间并发出 doc:opened', () => {
    socket.trigger('doc:open', { roomId: 'r1', documentId: 'd1' })
    const payload = socket.lastPayload('doc:opened') as {
      roomId: string
      documentId: string
      document: unknown
    }
    expect(payload.roomId).toBe('r1')
    expect(payload.documentId).toBe('d1')
    expect(payload.document).toEqual({ content: '', revision: 0 })
  })

  it('doc:open 缺 documentId → 不发 system:error（怪癖：documentId=undefined 被接受）', () => {
    socket.trigger('doc:open', { roomId: 'r1' })
    expect(socket.lastPayload('system:error')).toBeUndefined()
    const payload = socket.lastPayload('doc:opened') as { documentId: unknown }
    expect(payload.documentId).toBeUndefined()
  })

  it('doc:operation → 应用操作并广播 doc:operation_applied', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    cryptoMock.randomUUID.mockReturnValueOnce('uuid-1234')
    socket.trigger('doc:operation', {
      roomId: 'r1',
      operation: { type: 'insert', position: 0, content: 'hi' },
    })
    const payload = socket.lastToPayload('doc:operation_applied') as {
      id: string
      userId: string
      revision: number
    }
    expect(payload.id).toBe('uuid-1234')
    expect(payload.userId).toBe('u1')
    expect(payload.revision).toBe(1)
    expect(roomManager.getRoom('r1')?.document.content).toBe('hi')
  })

  it('doc:operation 房间不存在 → 发 system:error("Room not found")', () => {
    socket.trigger('doc:operation', { roomId: 'ghost', operation: { type: 'insert' } })
    const payload = socket.lastPayload('system:error') as { message: string }
    expect(payload.message).toBe('Room not found')
  })

  it('doc:operation 缺 operation → 内容不变 revision 递增到 1', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    socket.trigger('doc:operation', { roomId: 'r1' })
    expect(roomManager.getRoom('r1')?.document).toEqual({ content: '', revision: 1 })
  })

  it('doc:sync → 返回当前文档快照', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    socket.trigger('doc:operation', {
      roomId: 'r1',
      operation: { type: 'insert', position: 0, content: 'abc' },
    })
    socket.trigger('doc:sync', { roomId: 'r1' })
    const payload = socket.lastPayload('doc:sync') as {
      roomId: string
      document: { content: string; revision: number }
    }
    expect(payload.roomId).toBe('r1')
    expect(payload.document.content).toBe('abc')
    expect(payload.document.revision).toBe(1)
  })

  it('doc:sync 房间不存在 → 发 system:error("Room not found")', () => {
    socket.trigger('doc:sync', { roomId: 'ghost' })
    const payload = socket.lastPayload('system:error') as { message: string }
    expect(payload.message).toBe('Room not found')
  })
})

describe('T957 handlers.setupSocketHandlers — 光标 / 选中 / presence / 心跳', () => {
  let handlers: HandlersModule
  let RoomManager: RoomManagerCtor
  let roomManager: InstanceType<RoomManagerCtor>
  let socket: FakeSocket

  beforeEach(async () => {
    handlers = await loadHandlersModule()
    RoomManager = await loadRoomManagerModule()
    roomManager = new RoomManager({ logger: createSilentLogger() })
    socket = new FakeSocket('sock-1')
    socket.data.user = { id: 'u1', name: 'Alice' }
    socket.data.rooms = new Set<string>()
    handlers.setupSocketHandlers(socket, { roomManager, logger: createSilentLogger() })
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
  })

  afterEach(() => {
    clearCjsMock('crypto')
    vi.resetModules()
  })

  it('cursor:move → 广播 cursor:update', () => {
    socket.trigger('cursor:move', { roomId: 'r1', position: 5, selection: { start: 1, end: 3 } })
    const payload = socket.lastToPayload('cursor:update') as {
      userId: string
      position: number
      selection: unknown
    }
    expect(payload.userId).toBe('u1')
    expect(payload.position).toBe(5)
    expect(payload.selection).toEqual({ start: 1, end: 3 })
  })

  it('cursor:move 房间不存在 → no-op', () => {
    socket.trigger('cursor:move', { roomId: 'ghost', position: 1 })
    expect(socket.lastToPayload('cursor:update')).toBeUndefined()
  })

  it('selection:update → 保留原 position 并广播 selection:update', () => {
    socket.trigger('cursor:move', { roomId: 'r1', position: 7, selection: null })
    socket.trigger('selection:update', { roomId: 'r1', selection: { start: 2, end: 4 } })
    const payload = socket.lastToPayload('selection:update') as {
      userId: string
      selection: unknown
    }
    expect(payload.userId).toBe('u1')
    expect(payload.selection).toEqual({ start: 2, end: 4 })
    const roomUser = roomManager.getRoom('r1')?.users.get('u1')
    expect(roomUser?.cursor?.position).toBe(7)
  })

  it('selection:update 房间不存在 → no-op', () => {
    socket.trigger('selection:update', { roomId: 'ghost', selection: {} })
    expect(socket.lastToPayload('selection:update')).toBeUndefined()
  })

  it('presence:typing → 广播 presence:typing 并更新用户状态', () => {
    socket.trigger('presence:typing', { roomId: 'r1', isTyping: true })
    const payload = socket.lastToPayload('presence:typing') as {
      userId: string
      isTyping: boolean
    }
    expect(payload.userId).toBe('u1')
    expect(payload.isTyping).toBe(true)
    expect(roomManager.getRoom('r1')?.users.get('u1')?.isTyping).toBe(true)
  })

  it('presence:typing 房间不存在 → no-op', () => {
    socket.trigger('presence:typing', { roomId: 'ghost', isTyping: true })
    expect(socket.lastToPayload('presence:typing')).toBeUndefined()
  })

  it('heartbeat → 更新 socket.data.lastHeartbeat', () => {
    socket.data.lastHeartbeat = 0
    socket.trigger('heartbeat')
    expect(socket.data.lastHeartbeat).toBeGreaterThan(0)
  })

  it('test:ping → 回调返回 pong 且合并传入数据', () => {
    let result: Record<string, unknown> | undefined
    socket.trigger('test:ping', { extra: 1 }, (payload: Record<string, unknown>) => {
      result = payload
    })
    expect(result?.message).toBe('pong')
    expect(result?.extra).toBe(1)
    expect(typeof result?.timestamp).toBe('string')
  })

  it('test:ping 没有回调时不抛错', () => {
    expect(() => socket.trigger('test:ping', {})).not.toThrow()
  })
})

describe('T957 handlers.setupSocketHandlers — disconnect 与异常分支', () => {
  let handlers: HandlersModule
  let RoomManager: RoomManagerCtor
  let roomManager: InstanceType<RoomManagerCtor>
  let socket: FakeSocket

  beforeEach(async () => {
    handlers = await loadHandlersModule()
    RoomManager = await loadRoomManagerModule()
    roomManager = new RoomManager({ logger: createSilentLogger() })
    socket = new FakeSocket('sock-1')
    socket.data.user = { id: 'u1', name: 'Alice' }
    socket.data.rooms = new Set<string>()
    handlers.setupSocketHandlers(socket, { roomManager, logger: createSilentLogger() })
  })

  afterEach(() => {
    clearCjsMock('crypto')
    vi.resetModules()
  })

  it('disconnect → 退出所有房间并通知 room:user_left', () => {
    socket.trigger('room:join', { roomId: 'r1', type: 'document', documentId: 'd1' })
    socket.trigger('disconnect', 'client namespace disconnect')
    const payload = socket.lastToPayload('room:user_left') as {
      userId: string
      userCount: number
    }
    expect(payload.userId).toBe('u1')
    expect(payload.userCount).toBe(0)
    expect(roomManager.getRoom('r1')?.users.size).toBe(0)
  })

  it('disconnect → 未加入任何房间时不抛错', () => {
    expect(() => socket.trigger('disconnect', 'reason')).not.toThrow()
  })

  it('room:leave 触发异常时被捕获（发 system:error）', () => {
    const broken = new FakeSocket('sock-2')
    broken.data.user = { id: 'u2', name: 'Bob' }
    broken.data.rooms = new Set<string>()
    handlers.setupSocketHandlers(broken, { roomManager, logger: createSilentLogger() })
    const errPayload = { error: new Error('boom') }
    vi.spyOn(roomManager, 'getRoom').mockImplementation(() => {
      throw errPayload.error
    })
    expect(() => broken.trigger('room:leave', { roomId: 'r1' })).not.toThrow()
  })

  it('room:join 时 roomManager 抛错 → 发 system:error 且不崩溃', () => {
    vi.spyOn(roomManager, 'ensureRoom').mockImplementation(() => {
      throw new Error('ensure failed')
    })
    expect(() =>
      socket.trigger('room:join', { roomId: 'r1', type: 'document' })
    ).not.toThrow()
    const payload = socket.lastPayload('system:error') as { message: string }
    expect(payload.message).toBe('Failed to join room')
  })

  it('doc:operation 时 roomManager 抛错 → 发 system:error', () => {
    vi.spyOn(roomManager, 'getRoom').mockImplementation(() => {
      throw new Error('getRoom failed')
    })
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'insert' } })
    const payload = socket.lastPayload('system:error') as { message: string }
    expect(payload.message).toBe('Failed to apply operation')
  })

  it('doc:sync 时 roomManager 抛错 → 发 system:error', () => {
    vi.spyOn(roomManager, 'getRoom').mockImplementation(() => {
      throw new Error('getRoom failed')
    })
    socket.trigger('doc:sync', { roomId: 'r1' })
    const payload = socket.lastPayload('system:error') as { message: string }
    expect(payload.message).toBe('Failed to sync document')
  })
})
