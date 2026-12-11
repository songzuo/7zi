import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  setupRoomHandlers,
  setRoomManager,
  setPermissionManager,
} from '../room-handlers'
import { setIO } from '../../broadcast'
import { createFakeSocket, createFakeIO, asSocket, emitData, broadcastData } from './helpers'

const { silentLogger: hoistedLogger } = vi.hoisted(() => ({
  silentLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('@/lib/logger', () => ({ logger: hoistedLogger }))

function makeRoom(partial: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    name: 'Room One',
    type: 'chat',
    visibility: 'public',
    ownerId: 'u1',
    documentId: 'doc1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    data: { content: 'hello', revision: 1 },
    participants: new Map(),
    ...partial,
  }
}

function makeRoomManager() {
  // Stateful in-memory stand-in mirroring the real RoomManager contract:
  // create() then get() must return the stored room (the handler re-gets).
  const rooms = new Map<string, any>()
  rooms.set('r1', makeRoom())
  rooms.set('r-existing', makeRoom({ id: 'r-existing' }))
  return {
    exists: vi.fn((id: string) => rooms.has(id)),
    get: vi.fn((id: string) => rooms.get(id)),
    create: vi.fn((opts: any) => {
      const room = makeRoom({ id: opts.id, type: opts.type, ownerId: opts.ownerId, documentId: opts.documentId, name: opts.name, visibility: opts.visibility ?? 'public' })
      rooms.set(opts.id, room)
      return room
    }),
    join: vi.fn((_id: string, options?: any): { success: boolean; participant?: { id: any; role: any }; error?: string; offlineMessages?: Array<{ id: string; content: string }> } => ({ success: true, participant: { id: options?.userId ?? 'u1', role: options?.role ?? 'member' } })),
    leave: vi.fn(),
    destroy: vi.fn(() => true),
    getParticipants: vi.fn(() => [{ id: 'u1', name: 'Alice' }]),
    changeRole: vi.fn(() => ({ success: true, oldRole: 'member' })),
    kick: vi.fn((): { success: boolean; error?: string } => ({ success: true })),
    ban: vi.fn(() => ({ success: true })),
    unban: vi.fn(() => ({ success: true })),
    invite: vi.fn(() => ({ success: true })),
  }
}

function makePermManager() {
  return {
    hasPermission: vi.fn((_u: string, _r: string, _perm: string): boolean => false),
    isUserBanned: vi.fn(() => false),
    getUserRole: vi.fn(() => 'member'),
  }
}

let rm: ReturnType<typeof makeRoomManager>
let pm: ReturnType<typeof makePermManager>
let io: ReturnType<typeof createFakeIO>

beforeEach(() => {
  vi.clearAllMocks()
  rm = makeRoomManager()
  pm = makePermManager()
  io = createFakeIO()
  setIO(io as any)
  setRoomManager(rm as any)
  setPermissionManager(pm as any)
})

describe('room:create', () => {
  it('creates a room and emits room:created with owner and defaults', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:create', { roomId: 'r-new', type: 'chat', documentId: 'doc1' })
    expect(rm.create).toHaveBeenCalledWith(expect.objectContaining({ id: 'r-new', ownerId: 'u1', visibility: 'public' }))
    const emitted = socket.lastEmit('room:created')
    expect(emitted?.data).toMatchObject({ id: 'r-new', ownerId: 'u1', visibility: 'public' })
  })

  it('rejects creating a room that already exists (ROOM_EXISTS)', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:create', { roomId: 'r-existing', type: 'chat', documentId: 'doc1' })
    expect(rm.create).not.toHaveBeenCalled()
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'ROOM_EXISTS' })
  })

  it('errors when room manager is not initialized', () => {
    setRoomManager(null as any)
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:create', { roomId: 'r-x', type: 'chat', documentId: 'd' })
    expect(socket.emitsOf('system:error').length).toBeGreaterThan(0)
    expect(emitData(socket.lastEmit('system:error'), 'message')).toMatch(/not initialized/)
  })
})

describe('room:join', () => {
  it('joins existing room, calls socket.join and tracks room in socket.data.rooms', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:join', { roomId: 'r1', type: 'chat', documentId: 'doc1' })
    expect(rm.join).toHaveBeenCalledWith('r1', expect.objectContaining({ userId: 'u1', role: 'owner' }))
    expect(socket.join).toHaveBeenCalledWith('r1')
    expect(socket.data.rooms.has('r1')).toBe(true)
    const joined = socket.lastEmit('room:joined')
    expect(emitData(joined, 'roomId')).toBe('r1')
    expect(emitData(joined, 'users')).toEqual([{ id: 'u1', name: 'Alice' }])
  })

  it('auto-creates the room when it does not exist yet', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:join', { roomId: 'r-brand-new', type: 'chat', documentId: 'doc1', name: 'Fresh' })
    expect(rm.create).toHaveBeenCalledWith(expect.objectContaining({ id: 'r-brand-new', ownerId: 'u1' }))
    expect(emitData(socket.lastEmit('room:joined'), 'roomId')).toBe('r-brand-new')
  })

  it('assigns member role to a non-owner joiner', () => {
    const socket = createFakeSocket({ id: 'u2', name: 'Bob' })
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:join', { roomId: 'r1', type: 'chat', documentId: 'doc1' })
    expect(rm.join).toHaveBeenCalledWith('r1', expect.objectContaining({ userId: 'u2', role: 'member' }))
  })

  it('rejects a banned user with code BANNED and never joins', () => {
    pm.isUserBanned.mockReturnValue(true)
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:join', { roomId: 'r1', type: 'chat', documentId: 'doc1' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'BANNED' })
    expect(rm.join).not.toHaveBeenCalled()
    expect(socket.join).not.toHaveBeenCalled()
  })

  it('surfaces JOIN_FAILED when the room manager refuses the join', () => {
    rm.join.mockReturnValue({ success: false, error: 'Room is full' })
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:join', { roomId: 'r1', type: 'chat', documentId: 'doc1' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'JOIN_FAILED', message: 'Room is full' })
  })

  it('replays offline messages returned on join', () => {
    rm.join.mockReturnValue({ success: true, participant: { id: 'u1', role: 'owner' }, offlineMessages: [{ id: 'm0', content: 'while away' }] })
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:join', { roomId: 'r1', type: 'chat', documentId: 'doc1' })
    expect(emitData(socket.lastEmit('messages:offline'), 'messages')).toEqual([{ id: 'm0', content: 'while away' }])
  })
})

describe('room:leave', () => {
  it('removes the user from the room and emits room:left', () => {
    const socket = createFakeSocket()
    socket.data.rooms.add('r1')
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:leave', { roomId: 'r1' })
    expect(rm.leave).toHaveBeenCalledWith('r1', 'u1')
    expect(socket.leave).toHaveBeenCalledWith('r1')
    expect(socket.data.rooms.has('r1')).toBe(false)
    expect(socket.lastEmit('room:left')?.data).toEqual({ roomId: 'r1' })
  })
})

describe('room:get_users / room:get_info', () => {
  it('room:get_users emits the current participant list', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:get_users', { roomId: 'r1' })
    expect(socket.lastEmit('room:user_list')?.data).toEqual({ roomId: 'r1', users: [{ id: 'u1', name: 'Alice' }] })
  })

  it('room:get_info emits room metadata including participantCount', () => {
    rm.get.mockReturnValue(makeRoom({ participants: new Map([['u1', {}], ['u2', {}]]) }))
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:get_info', { roomId: 'r1' })
    expect(socket.lastEmit('room:info')?.data).toMatchObject({ id: 'r1', ownerId: 'u1', participantCount: 2 })
  })

  it('room:get_info errors for a missing room', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:get_info', { roomId: 'nope' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Room not found')
    expect(socket.lastEmit('room:info')).toBeUndefined()
  })
})

describe('room:delete', () => {
  it('owner can delete: broadcasts room:deleted then emits delete_success', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:delete', { roomId: 'r1' })
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'r1', event: 'room:deleted', data: expect.objectContaining({ deletedBy: 'u1' }) }))
    expect(rm.destroy).toHaveBeenCalledWith('r1', 'u1')
    expect(socket.lastEmit('room:delete_success')?.data).toEqual({ roomId: 'r1' })
  })

  it('non-owner without admin permission is denied (NO_PERMISSION)', () => {
    rm.get.mockReturnValue(makeRoom({ ownerId: 'someone-else' }))
    pm.hasPermission.mockReturnValue(false)
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:delete', { roomId: 'r1' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'NO_PERMISSION' })
    expect(rm.destroy).not.toHaveBeenCalled()
  })

  it('non-owner with admin:manage_rooms permission can delete', () => {
    rm.get.mockReturnValue(makeRoom({ ownerId: 'someone-else' }))
    pm.hasPermission.mockImplementation((_u: string, _r: string, perm: string): boolean => perm === 'admin:manage_rooms')
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:delete', { roomId: 'r1' })
    expect(socket.lastEmit('room:delete_success')).toBeTruthy()
  })

  it('errors ROOM_NOT_FOUND for a missing room', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:delete', { roomId: 'ghost' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'ROOM_NOT_FOUND' })
  })
})

describe('room:kick / ban / unban / invite / change_role', () => {
  it('kick notifies the target user and confirms to the caller', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:kick', { roomId: 'r1', userId: 'u2', reason: 'spam' })
    expect(rm.kick).toHaveBeenCalledWith('r1', 'u2', 'u1', 'spam')
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'user:u2', event: 'room:kicked', data: expect.objectContaining({ kickedBy: 'u1', reason: 'spam' }) }))
    expect(socket.lastEmit('room:kick_success')?.data).toEqual({ roomId: 'r1', userId: 'u2' })
  })

  it('kick failure surfaces the manager error and does not notify', () => {
    rm.kick.mockReturnValue({ success: false, error: 'Not a member' })
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:kick', { roomId: 'r1', userId: 'u2' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Not a member')
    expect(io.broadcasts.filter((b: { event: string }) => b.event === 'room:kicked')).toHaveLength(0)
  })

  it('ban notifies the target and confirms', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:ban', { roomId: 'r1', userId: 'u2', reason: 'abuse' })
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'user:u2', event: 'room:banned', data: expect.objectContaining({ bannedBy: 'u1' }) }))
    expect(socket.lastEmit('room:ban_success')?.data).toEqual({ roomId: 'r1', userId: 'u2' })
  })

  it('unban notifies the target and confirms', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:unban', { roomId: 'r1', userId: 'u2' })
    expect(rm.unban).toHaveBeenCalledWith('r1', 'u2', 'u1')
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'user:u2', event: 'room:unbanned' }))
    expect(socket.lastEmit('room:unban_success')?.data).toEqual({ roomId: 'r1', userId: 'u2' })
  })

  it('invite carries inviter name to the target', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:invite', { roomId: 'r1', userId: 'u2' })
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'user:u2', event: 'room:invited', data: expect.objectContaining({ invitedBy: 'u1', invitedByName: 'Alice' }) }))
    expect(socket.lastEmit('room:invite_success')?.data).toEqual({ roomId: 'r1', userId: 'u2' })
  })

  it('change_role broadcasts old/new roles and confirms with newRole', () => {
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    socket.trigger('room:change_role', { roomId: 'r1', userId: 'u2', role: 'admin' })
    expect(rm.changeRole).toHaveBeenCalledWith('r1', 'u2', 'admin', 'u1')
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'user:u2', event: 'room:role_changed', data: expect.objectContaining({ oldRole: 'member', newRole: 'admin' }) }))
    expect(socket.lastEmit('room:role_change_success')?.data).toEqual({ roomId: 'r1', userId: 'u2', newRole: 'admin' })
  })

  it('a throwing manager is caught and reported as system:error (no crash)', () => {
    rm.kick.mockImplementation(() => { throw new Error('db down') })
    const socket = createFakeSocket()
    setupRoomHandlers(asSocket(socket))
    expect(() => socket.trigger('room:kick', { roomId: 'r1', userId: 'u2' })).not.toThrow()
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Failed to kick user')
  })
})
