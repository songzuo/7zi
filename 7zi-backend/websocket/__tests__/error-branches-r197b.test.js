'use strict'

// R197-B: characterization tests for error paths and one-at-a-time
// fallbacks in websocket/lib. These pin the exact current contracts
// (system:error payloads, log lines, and whether an event emits).

const { setupSocketHandlers, applyOperation } = require('../lib/handlers')
const { createAuthenticator } = require('../lib/auth')
const { RoomManager } = require('../lib/room-manager')
const {
  createFakeSocket,
  createRecordingLogger,
  createSilentLogger,
  createTestRoomManager,
} = require('./helpers')

function setup(logger = createRecordingLogger()) {
  const roomManager = createTestRoomManager()
  const socket = createFakeSocket({
    user: { id: 'user-1', name: 'Alice', email: 'a@example.test' },
  })
  setupSocketHandlers(socket, { roomManager, logger })
  return { socket, roomManager, logger }
}

describe('R197-B handler error paths', () => {
  test('room:join with undefined data emits Failed to join room', () => {
    const { socket } = setup()
    socket.trigger('room:join')
    expect(socket.lastEmitted('system:error')).toEqual({ message: 'Failed to join room' })
    expect(socket.lastEmitted('room:joined')).toBeUndefined()
  })

  test('room:leave with undefined data logs Error leaving room and emits no room:left', () => {
    const { socket, logger } = setup()
    socket.trigger('room:leave')
    expect(socket.emittedOf('room:left')).toEqual([])
    expect(logger.records.error).toHaveLength(1)
    expect(logger.records.error[0].msg).toBe('Error leaving room')
  })

  test('doc:open with undefined data emits Failed to open document', () => {
    const { socket } = setup()
    socket.trigger('doc:open')
    expect(socket.lastEmitted('system:error')).toEqual({ message: 'Failed to open document' })
    expect(socket.lastEmitted('doc:opened')).toBeUndefined()
  })

  test('doc:operation with undefined data emits Failed to apply operation', () => {
    const { socket } = setup()
    socket.trigger('doc:operation')
    expect(socket.lastEmitted('system:error')).toEqual({ message: 'Failed to apply operation' })
  })

  test('doc:sync with undefined data emits Failed to sync document', () => {
    const { socket } = setup()
    socket.trigger('doc:sync')
    expect(socket.lastEmitted('system:error')).toEqual({ message: 'Failed to sync document' })
  })

  test('cursor:move with undefined data logs Error updating cursor and broadcasts nothing', () => {
    const { socket, logger } = setup()
    socket.trigger('cursor:move')
    expect(socket.broadcastedOf('cursor:update')).toEqual([])
    expect(logger.records.error).toHaveLength(1)
    expect(logger.records.error[0].msg).toBe('Error updating cursor')
  })

  test('selection:update with undefined data logs Error updating selection and broadcasts nothing', () => {
    const { socket, logger } = setup()
    socket.trigger('selection:update')
    expect(socket.broadcastedOf('selection:update')).toEqual([])
    expect(logger.records.error).toHaveLength(1)
    expect(logger.records.error[0].msg).toBe('Error updating selection')
  })

  test('presence:typing with undefined data logs Error updating typing status and broadcasts nothing', () => {
    const { socket, logger } = setup()
    socket.trigger('presence:typing')
    expect(socket.broadcastedOf('presence:typing')).toEqual([])
    expect(logger.records.error).toHaveLength(1)
    expect(logger.records.error[0].msg).toBe('Error updating typing status')
  })

  test('selection:update for an unknown room is a silent no-op', () => {
    const { socket } = setup()
    socket.trigger('selection:update', { roomId: 'missing-room', selection: { start: 0, end: 2 } })
    expect(socket.broadcastedOf('selection:update')).toEqual([])
  })

  test('user without email is stored with an empty-string email fallback', () => {
    const roomManager = createTestRoomManager()
    const socket = createFakeSocket({ user: { id: 'no-mail-user', name: 'No Mail' } })
    setupSocketHandlers(socket, { roomManager, logger: createRecordingLogger() })

    socket.trigger('room:join', { roomId: 'mail-room', name: 'Mail Room' })

    const room = roomManager.getRoom('mail-room')
    expect(room.users.get('no-mail-user')).toMatchObject({ email: '' })
  })

  test('applyOperation insert beyond the current content end appends in the returned document and leaves the input unchanged', () => {
    const document = { id: 'd', content: 'abc', revision: 3 }
    const result = applyOperation(document, { type: 'insert', position: 99, content: 'XYZ' })
    expect(result).toEqual({ content: 'abcXYZ', revision: 4 })
    expect(document).toEqual({ id: 'd', content: 'abc', revision: 3 })
  })

  test('applyOperation delete beyond the current content end truncates the tail in the returned document', () => {
    const document = { id: 'd', content: 'abcdef', revision: 1 }
    const result = applyOperation(document, { type: 'delete', position: 4, length: 99 })
    expect(result).toEqual({ content: 'abcd', revision: 2 })
    expect(document).toEqual({ id: 'd', content: 'abcdef', revision: 1 })
  })
})

describe('R197-B room-manager cleanup rescheduling', () => {
  test('scheduling cleanup twice clears the previous timer before setting a new one', () => {
    const timers = new Map()
    const cleared = []
    let sequence = 0
    const manager = new RoomManager({
      logger: createRecordingLogger(),
      setTimeoutFn: (fn, delay) => {
        const id = `timer-${++sequence}`
        timers.set(id, { fn, delay })
        return id
      },
      clearTimeoutFn: id => {
        cleared.push(id)
        timers.delete(id)
      },
    })
    const room = manager.createRoom('clean-room', 'document', 'doc-1', 'Clean')
    expect(room.users.size).toBe(0)

    expect(manager.scheduleRoomCleanup('clean-room', 1000)).toBeUndefined()
    expect(timers.size).toBe(1)

    expect(manager.scheduleRoomCleanup('clean-room', 2000)).toBeUndefined()
    expect(cleared).toEqual(['timer-1'])
    expect(timers.size).toBe(1)
    expect(manager.cleanupTimers.get('clean-room')).toBe('timer-2')
    expect(timers.get('timer-2').delay).toBe(2000)
  })

  test('default timers come from the global setTimeout and clearTimeout', () => {
    const setSpy = jest.spyOn(global, 'setTimeout')
    const manager = new RoomManager({ logger: createSilentLogger() })
    const room = manager.createRoom('global-timer-room', 'document', 'doc-2', 'Global')
    manager.addUserToRoom(room, { id: 'u1', name: 'User One' })
    try {
      manager.removeUserFromRoom(room, 'u1')
      expect(setSpy).toHaveBeenCalled()
      expect(manager.cleanupTimers.has('global-timer-room')).toBe(true)
    } finally {
      manager.disposeAllTimers()
      setSpy.mockRestore()
    }
  })
})

describe('R197-B auth fallback branches', () => {
  test('handshake without an auth object uses the empty-auth fallback in strict mode', async () => {
    const logger = createRecordingLogger()
    const authenticateSocket = createAuthenticator({ jwtSecret: 'r197b-secret', logger })
    const socket = { id: 's1', handshake: {}, data: {} }
    const next = jest.fn()
    await authenticateSocket(socket, next)
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Authentication token required' })
    )
    expect(logger.messages('warn')).toBe('Connection rejected: No token provided')
  })

  test('handshake without an auth object builds a demo user when demo mode is enabled', async () => {
    const logger = createRecordingLogger()
    const authenticateSocket = createAuthenticator({
      jwtSecret: 'r197b-secret',
      allowDemoMode: true,
      logger,
      randomId: () => 'demo-generated-user',
    })
    const socket = { id: 's2', handshake: {}, data: {} }
    const next = jest.fn()
    await authenticateSocket(socket, next)
    expect(next).toHaveBeenCalledWith()
    expect(socket.data.user).toEqual({
      id: 'demo-generated-user',
      name: expect.stringMatching(/^User \d+$/),
      email: 'demo-generated-user@demo.local',
      avatar: null,
    })
  })

  test('logger missing the current level is skipped without breaking strict rejection', async () => {
    const authenticateSocket = createAuthenticator({
      jwtSecret: 'r197b-secret',
      logger: {},
      randomId: () => 'loggerless-demo-user',
    })
    const socket = { id: 's3', handshake: { auth: {} }, data: {} }
    const next = jest.fn()
    await authenticateSocket(socket, next)
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Authentication token required' })
    )
  })

  test('demo-mode success path still works when only the needed logger level exists', async () => {
    const logger = createRecordingLogger()
    const authenticateSocket = createAuthenticator({
      jwtSecret: 'r197b-secret',
      allowDemoMode: true,
      logger,
      randomId: () => 'subset-user',
    })
    const socket = { id: 's4', handshake: { auth: {} }, data: {} }
    const next = jest.fn()
    await authenticateSocket(socket, next)
    expect(next).toHaveBeenCalledWith()
    expect(socket.data.user.id).toBe('subset-user')
    expect(logger.records.warn).toHaveLength(1)
    expect(logger.records.warn[0].msg).toBe('Connection accepted: No token provided (demo mode)')
  })

  test('without a logger option, authentication falls back to the global console', async () => {
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {})
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const authenticateSocket = createAuthenticator({ jwtSecret: 'r197b-secret' })
      const socket = { id: 's5', handshake: { auth: {} }, data: {} }
      const next = jest.fn()
      await authenticateSocket(socket, next)
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Authentication token required' })
      )
      expect(warnSpy).toHaveBeenCalledWith(
        'Connection rejected: No token provided',
        expect.objectContaining({ socketId: 's5' })
      )
      expect(infoSpy).not.toHaveBeenCalled()
    } finally {
      infoSpy.mockRestore()
      warnSpy.mockRestore()
    }
  })

  test('demo-mode outer catch accepts a demo user after a transient data-write failure', async () => {
    const logger = createRecordingLogger()
    const authenticateSocket = createAuthenticator({
      jwtSecret: 'r197b-secret',
      allowDemoMode: true,
      logger,
      randomId: () => 'demo-transient-user',
    })
    const data = {}
    let failedOnce = false
    Object.defineProperty(data, 'user', {
      configurable: true,
      enumerable: true,
      set(value) {
        if (!failedOnce) {
          failedOnce = true
          throw new Error('transient data failure')
        }
        this._user = value
      },
      get() {
        return this._user
      },
    })
    const socket = {
      id: 's6',
      handshake: { auth: { userName: 'Transient User' } },
      data,
    }
    const next = jest.fn()
    await authenticateSocket(socket, next)
    expect(next).toHaveBeenCalledWith()
    expect(logger.records.warn.map(record => record.msg)).toEqual([
      'Connection accepted: No token provided (demo mode)',
      'Connection accepted with invalid token (demo mode)',
    ])
    expect(logger.records.warn[1].data).toEqual(
      expect.objectContaining({ socketId: 's6', error: 'transient data failure' })
    )
    expect(socket.data.user).toEqual({
      id: 'demo-transient-user',
      name: 'Transient User',
      email: 'demo-transient-user@demo.local',
      avatar: null,
    })
  })
})
