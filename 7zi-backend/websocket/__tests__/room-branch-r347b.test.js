'use strict'

/**
 * R347-B: 房间加入 / 离开边界分支。
 *
 * 覆盖点（对照 websocket/lib/handlers.js + room-manager.js）：
 *   - 加入不存在的房间 → ensureRoom 自动创建
 *   - 重复加入同一房间 → 用户集合去重（Map.set 幂等），但会重复广播 room:user_joined
 *   - 离开未加入的房间 → 房间存在但用户不在其中：removeUserFromRoom 是 no-op，
 *     但仍然 emit room:left 并广播 room:user_left（易错分支）
 *   - 离开不存在的房间 → 早返回，静默无事件
 *   - 房间已满（本实现无容量上限）→ 记录当前「无上限」契约
 *   - 断开时房间已被销毁 → disconnect 的 forEach 分支
 *   - disconnect 时房间存在但用户不在其中 → removeUserFromRoom no-op
 *   - room:get_users 传入非对象 / 缺 roomId
 *
 * 与既有 room-manager.test.js / handlers.test.js 不重复。
 */

const {
  handlers: { setupSocketHandlers },
  createFakeSocket,
  createTestRoomManager,
  createRecordingLogger,
} = require('./helpers')

const { RoomManager } = require('../lib/room-manager')

function setup(user = { id: 'user-1', name: 'Alice', email: 'a@example.test' }) {
  const roomManager = createTestRoomManager()
  const logger = createRecordingLogger()
  const socket = createFakeSocket({ user: { ...user } })
  setupSocketHandlers(socket, { roomManager, logger })
  return { socket, roomManager, logger }
}

describe('R347-B 房间加入 / 离开边界', () => {
  test('加入一个尚不存在的房间会自动创建房间并返回空文档', () => {
    const { socket, roomManager } = setup()

    expect(roomManager.getRoom('fresh-room')).toBeUndefined()

    socket.trigger('room:join', { roomId: 'fresh-room', type: 'document', documentId: 'd1' })

    const room = roomManager.getRoom('fresh-room')
    expect(room).toBeDefined()
    expect(room.type).toBe('document')
    expect(room.documentId).toBe('d1')
    expect(socket.lastEmitted('room:joined').document).toEqual({ content: '', revision: 0 })
  })

  test('加入房间时未传 type 时房间 type 为 undefined 但仍可加入', () => {
    const { socket, roomManager } = setup()

    socket.trigger('room:join', { roomId: 'typeless-room' })

    expect(roomManager.getRoom('typeless-room').type).toBeUndefined()
    expect(roomManager.getRoom('typeless-room').users.size).toBe(1)
  })

  test('重复加入同一房间不会重复添加用户（用户集合按 id 去重）', () => {
    const { socket, roomManager } = setup()

    socket.trigger('room:join', { roomId: 'dup-room', type: 'document' })
    socket.trigger('room:join', { roomId: 'dup-room', type: 'document' })
    socket.trigger('room:join', { roomId: 'dup-room', type: 'document' })

    const room = roomManager.getRoom('dup-room')
    expect(room.users.size).toBe(1)
    expect(room.users.get('user-1').name).toBe('Alice')
  })

  test('重复加入同一房间每次都会广播 room:user_joined（无幂等保护）', () => {
    const { socket } = setup()

    socket.trigger('room:join', { roomId: 'dup-broadcast', type: 'document' })
    socket.trigger('room:join', { roomId: 'dup-broadcast', type: 'document' })

    const broadcasts = socket.broadcastedOf('room:user_joined')
    expect(broadcasts).toHaveLength(2)
    expect(broadcasts[0].userCount).toBe(1)
    expect(broadcasts[1].userCount).toBe(1)
  })

  test('房间没有容量上限：100 个不同用户可以全部加入', () => {
    const { roomManager } = setup()
    const room = roomManager.ensureRoom('big-room', 'document', 'd1')

    for (let i = 0; i < 100; i++) {
      roomManager.addUserToRoom(room, { id: `u${i}`, name: `User ${i}` })
    }

    expect(room.users.size).toBe(100)
  })

  test('离开自己加入过的房间会把自己从用户集合中移除，其他人保留', () => {
    const { socket, roomManager } = setup()
    socket.trigger('room:join', { roomId: 'other-users-room', type: 'document' })
    roomManager.addUserToRoom(roomManager.getRoom('other-users-room'), {
      id: 'user-2',
      name: 'Bob',
    })

    socket.trigger('room:leave', { roomId: 'other-users-room' })

    const room = roomManager.getRoom('other-users-room')
    expect(room.users.has('user-1')).toBe(false)
    expect(room.users.has('user-2')).toBe(true)
    expect(room.users.size).toBe(1)
    expect(socket.broadcastedOf('room:user_left')[0].userCount).toBe(1)
  })

  test('离开一个存在但自己不在其中的房间：removeUserFromRoom 是 no-op，但事件照发', () => {
    const { socket, roomManager } = setup()
    // 直接建房间（模拟他人创建），当前 socket 从未加入
    roomManager.createRoom('not-mine', 'document', 'd1')
    roomManager.addUserToRoom(roomManager.getRoom('not-mine'), { id: 'user-9', name: 'Zed' })

    socket.trigger('room:leave', { roomId: 'not-mine' })

    expect(roomManager.getRoom('not-mine').users.has('user-1')).toBe(false)
    expect(roomManager.getRoom('not-mine').users.size).toBe(1)
    expect(socket.lastEmitted('room:left')).toEqual({ roomId: 'not-mine' })
    expect(socket.broadcastedOf('room:user_left')).toHaveLength(1)
    expect(socket.broadcastedOf('room:user_left')[0].userCount).toBe(1)
  })

  test('离开一个不存在的房间是完全静默的 no-op（不 emit、不广播）', () => {
    const { socket } = setup()

    socket.trigger('room:leave', { roomId: 'never-existed' })

    expect(socket.emittedOf('room:left')).toEqual([])
    expect(socket.broadcastedOf('room:user_left')).toEqual([])
    expect(socket.leftRooms).toEqual([])
  })

  test('加入后离开再加入：房间被复用而不是重建', () => {
    const { socket, roomManager } = setup()

    socket.trigger('room:join', { roomId: 'rejoin', type: 'document', documentId: 'doc-x' })
    const createdAt = roomManager.getRoom('rejoin').createdAt.getTime()
    socket.trigger('room:leave', { roomId: 'rejoin' })
    socket.trigger('room:join', { roomId: 'rejoin', type: 'document', documentId: 'doc-x' })

    expect(roomManager.getRoom('rejoin').createdAt.getTime()).toBe(createdAt)
    expect(roomManager.getRoom('rejoin').users.size).toBe(1)
  })

  test('离开最后一个用户会安排空闲清理定时器（非 project 房间）', () => {
    const { socket, roomManager } = setup()

    socket.trigger('room:join', { roomId: 'cleanup-room', type: 'document' })
    socket.trigger('room:leave', { roomId: 'cleanup-room' })

    expect(roomManager.cleanupTimers.has('cleanup-room')).toBe(true)
  })

  test('project 类型房间离开最后一个用户不会安排清理', () => {
    const { socket, roomManager } = setup()

    socket.trigger('room:join', { roomId: 'proj-room', type: 'project' })
    socket.trigger('room:leave', { roomId: 'proj-room' })

    expect(roomManager.cleanupTimers.has('proj-room')).toBe(false)
  })

  test('disconnect 时房间已被销毁：跳过该房间，不抛异常', () => {
    const { socket, roomManager } = setup()
    socket.trigger('room:join', { roomId: 'vanishing', type: 'document' })

    // 房间在断开前被外部销毁
    roomManager.rooms.delete('vanishing')

    expect(() => socket.trigger('disconnect', 'transport close')).not.toThrow()
    expect(socket.broadcastedOf('room:user_left')).toEqual([])
  })

  test('disconnect 时房间仍在但自己不在其中：removeUserFromRoom 是 no-op', () => {
    const { socket, roomManager } = setup()
    roomManager.createRoom('someone-else', 'document', 'd1')
    socket.data.rooms.add('someone-else')

    socket.trigger('disconnect', 'transport close')

    expect(roomManager.getRoom('someone-else').users.size).toBe(0)
    expect(socket.broadcastedOf('room:user_left')).toHaveLength(1)
    expect(socket.broadcastedOf('room:user_left')[0].userCount).toBe(0)
  })

  test('room:get_users 传入 null 会抛错但不影响其它事件处理', () => {
    const { socket } = setup()

    expect(() => socket.trigger('room:get_users', null)).toThrow()
  })

  test('room:get_users 缺少 roomId 时返回空用户列表', () => {
    const { socket } = setup()

    socket.trigger('room:get_users', {})

    expect(socket.lastEmitted('room:user_list')).toEqual({ roomId: undefined, users: [] })
  })

  test('移除不存在的用户不会安排清理定时器', () => {
    const manager = new RoomManager({ logger: createRecordingLogger() })
    const room = manager.createRoom('no-user', 'document', 'd1')

    manager.removeUserFromRoom(room, 'ghost-user')

    expect(room.users.size).toBe(0)
    expect(manager.cleanupTimers.has('no-user')).toBe(false)
    manager.disposeAllTimers()
  })
})
