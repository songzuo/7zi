import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  setupMessageHandlers,
  setMessageStore,
  setRoomManager,
  setPermissionManager,
  setIO,
} from '../message-handlers'
import { setIO as setBroadcastIO } from '../../broadcast'
import { createFakeSocket, createFakeIO, asSocket, emitData, broadcastData } from './helpers'

const { hoistedLogger } = vi.hoisted(() => ({
  hoistedLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('@/lib/logger', () => ({ logger: hoistedLogger }))

function makeStoredMessage(partial: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    roomId: 'r1',
    userId: 'u1',
    userName: 'Alice',
    type: 'text',
    content: 'original',
    reactions: [],
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    ...partial,
  }
}

function makeMessageStore() {
  const messages = new Map<string, any>()
  messages.set('m1', makeStoredMessage())
  return {
    _messages: messages,
    store: vi.fn((msg: any) => {
      const stored = { ...makeStoredMessage(), ...msg, timestamp: new Date('2026-01-01T00:00:01.000Z') }
      messages.set(stored.id, stored)
      return stored
    }),
    edit: vi.fn((id: string, content: string) => {
      const m = messages.get(id)
      if (!m) return undefined
      m.content = content
      return m
    }),
    delete: vi.fn((id: string) => messages.delete(id)),
    addReaction: vi.fn((id: string, emoji: string, userId: string, userName: string) => {
      const m = messages.get(id)
      if (!m) return false
      m.reactions = [...(m.reactions || []), { emoji, userId, userName }]
      return true
    }),
    pin: vi.fn((id: string) => messages.has(id)),
    getInRoom: vi.fn((roomId: string, id: string) => {
      const m = messages.get(id)
      return m && m.roomId === roomId ? m : undefined
    }),
    getHistory: vi.fn(() => [makeStoredMessage()]),
    getPinnedMessages: vi.fn(() => [makeStoredMessage({ pinned: true })]),
    queueOfflineMessage: vi.fn(),
    getOfflineMessages: vi.fn(() => []),
    clearOfflineMessages: vi.fn(),
  }
}

function makeRoomManager(participants: Array<Record<string, unknown>> = [{ id: 'u1' }, { id: 'u2' }, { id: 'u3' }]) {
  return {
    get: vi.fn(() => ({ data: {}, participants: new Map() })),
    getParticipants: vi.fn(() => participants),
    updateData: vi.fn(() => true),
  }
}

function makePermManager(granted: string[] = ['message:send', 'message:edit', 'message:delete', 'message:react', 'message:pin', 'message:view_history', 'room:view']) {
  return {
    hasPermission: vi.fn((_u: string, _r: string, perm: string) => granted.includes(perm)),
  }
}

let ms: ReturnType<typeof makeMessageStore>
let rmg: ReturnType<typeof makeRoomManager>
let pm: ReturnType<typeof makePermManager>
let io: ReturnType<typeof createFakeIO>

beforeEach(() => {
  vi.clearAllMocks()
  ms = makeMessageStore()
  rmg = makeRoomManager()
  pm = makePermManager()
  io = createFakeIO()
  setBroadcastIO(io as any)
  setIO(io as any)
  setMessageStore(ms as any)
  setRoomManager(rmg as any)
  setPermissionManager(pm as any)
})

describe('message:send', () => {
  it('stores the message, broadcasts message:new, and queues offline copies for absent participants', () => {
    // u1 (sender) and u2 are online in r1; u3 is offline
    io.sockets.sockets.set('s1', { data: { rooms: new Set(['r1']), user: { id: 'u1' } } })
    io.sockets.sockets.set('s2', { data: { rooms: new Set(['r1']), user: { id: 'u2' } } })
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:send', { roomId: 'r1', content: 'hello room' })

    expect(ms.store).toHaveBeenCalledWith(expect.objectContaining({ roomId: 'r1', userId: 'u1', content: 'hello room', type: 'text' }))
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'r1', event: 'message:new', data: expect.objectContaining({ content: 'hello room' }) }))
    const queuedFor = ms.queueOfflineMessage.mock.calls.map((c: any[]) => c[0])
    expect(queuedFor).toEqual(['u3'])
  })

  it('denies sending without message:send permission (NO_PERMISSION) and stores nothing', () => {
    pm = makePermManager([])
    setPermissionManager(pm as any)
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:send', { roomId: 'r1', content: 'blocked' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'NO_PERMISSION' })
    expect(ms.store).not.toHaveBeenCalled()
    expect(io.broadcasts.filter((b: { event: string }) => b.event === 'message:new')).toHaveLength(0)
  })

  it('errors when managers are not initialized', () => {
    setMessageStore(null as any)
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:send', { roomId: 'r1', content: 'x' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toMatch(/not initialized/)
  })

  it('preserves replyTo/metadata/type on the stored message', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:send', { roomId: 'r1', content: 'reply', type: 'image', replyTo: 'm0', metadata: { url: 'x.png' } })
    expect(ms.store).toHaveBeenCalledWith(expect.objectContaining({ type: 'image', replyTo: 'm0', metadata: { url: 'x.png' } }))
  })
})

describe('message:edit', () => {
  it('author edits own message → broadcast message:edited with new content', () => {
    const socket = createFakeSocket() // u1 = author of m1
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:edit', { roomId: 'r1', messageId: 'm1', content: 'edited text' })
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'r1', event: 'message:edited', data: expect.objectContaining({ content: 'edited text' }) }))
  })

  it('non-author without admin:manage_users cannot edit others messages', () => {
    const socket = createFakeSocket({ id: 'u2', name: 'Bob' })
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:edit', { roomId: 'r1', messageId: 'm1', content: 'hijack' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toMatch(/Cannot edit other/)
    expect(ms.edit).not.toHaveBeenCalled()
  })

  it('admin (admin:manage_users) can edit another user message', () => {
    pm.hasPermission.mockImplementation((_u: string, _r: string, perm: string) =>
      ['message:edit', 'admin:manage_users'].includes(perm))
    const socket = createFakeSocket({ id: 'u-admin', name: 'Admin' })
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:edit', { roomId: 'r1', messageId: 'm1', content: 'moderated' })
    expect(ms.edit).toHaveBeenCalledWith('m1', 'moderated', 'u-admin')
  })

  it('editing a missing message emits Message not found', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:edit', { roomId: 'r1', messageId: 'ghost', content: 'x' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Message not found')
  })

  it('denies edit without message:edit permission', () => {
    pm = makePermManager([])
    setPermissionManager(pm as any)
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:edit', { roomId: 'r1', messageId: 'm1', content: 'x' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'NO_PERMISSION' })
    expect(ms.edit).not.toHaveBeenCalled()
  })
})

describe('message:delete', () => {
  it('author deletes own message → broadcast message:deleted', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:delete', { roomId: 'r1', messageId: 'm1' })
    expect(io.broadcasts).toContainEqual(expect.objectContaining({ target: 'r1', event: 'message:deleted', data: { messageId: 'm1', roomId: 'r1' } }))
  })

  it('non-author without admin permission cannot delete others messages', () => {
    const socket = createFakeSocket({ id: 'u2', name: 'Bob' })
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:delete', { roomId: 'r1', messageId: 'm1' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toMatch(/Cannot delete other/)
    expect(ms.delete).not.toHaveBeenCalled()
  })

  it('deleting a missing message emits Message not found and never calls delete', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:delete', { roomId: 'r1', messageId: 'ghost' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Message not found')
    expect(ms.delete).not.toHaveBeenCalled()
  })
})

describe('message:react / message:pin', () => {
  it('reaction broadcasts message:reaction with the updated reactions list', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:react', { roomId: 'r1', messageId: 'm1', emoji: '👍' })
    const b = io.broadcasts.find((x: { event: string }) => x.event === 'message:reaction')
    expect(b).toBeTruthy()
    expect(broadcastData(b)).toMatchObject({ messageId: 'm1', emoji: '👍', userId: 'u1', userName: 'Alice' })
    expect(emitData(b, 'reactions')).toEqual([{ emoji: '👍', userId: 'u1', userName: 'Alice' }])
  })

  it('reaction on missing message does not broadcast (store returns false)', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:react', { roomId: 'r1', messageId: 'ghost', emoji: '👍' })
    expect(io.broadcasts.filter((b: { event: string }) => b.event === 'message:reaction')).toHaveLength(0)
    expect(socket.lastEmit('system:error')).toBeUndefined()
  })

  it('pin broadcasts message:pinned with pinnedBy and the message', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:pin', { roomId: 'r1', messageId: 'm1' })
    const b = io.broadcasts.find((x: { event: string }) => x.event === 'message:pinned')
    expect(broadcastData(b)).toMatchObject({ messageId: 'm1', pinnedBy: 'u1' })
    expect(emitData(b, 'message')).toMatchObject({ id: 'm1' })
  })

  it('pinning a missing message does not broadcast', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:pin', { roomId: 'r1', messageId: 'ghost' })
    expect(io.broadcasts.filter((b: { event: string }) => b.event === 'message:pinned')).toHaveLength(0)
  })
})

describe('message:get_history / message:get_pinned', () => {
  it('history emits message:history with store results and includeDeleted=false options', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:get_history', { roomId: 'r1', limit: 10, offset: 5 })
    expect(ms.getHistory).toHaveBeenCalledWith(expect.objectContaining({ roomId: 'r1', limit: 10, offset: 5, includeDeleted: false }))
    expect(socket.lastEmit('message:history')?.data).toMatchObject({ roomId: 'r1' })
    expect(emitData(socket.lastEmit('message:history'), 'messages')).toHaveLength(1)
  })

  it('history denied without message:view_history', () => {
    pm = makePermManager(['room:view'])
    setPermissionManager(pm as any)
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:get_history', { roomId: 'r1' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'NO_PERMISSION' })
    expect(ms.getHistory).not.toHaveBeenCalled()
  })

  it('get_pinned emits message:pinned_list', () => {
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:get_pinned', { roomId: 'r1' })
    const emitted = socket.lastEmit('message:pinned_list')
    expect(emitData(emitted, 'roomId')).toBe('r1')
    expect(emitData(emitted, 'messages')).toHaveLength(1)
  })

  it('get_pinned denied without room:view', () => {
    pm = makePermManager([])
    setPermissionManager(pm as any)
    const socket = createFakeSocket()
    setupMessageHandlers(asSocket(socket))
    socket.trigger('message:get_pinned', { roomId: 'r1' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'NO_PERMISSION' })
    expect(ms.getPinnedMessages).not.toHaveBeenCalled()
  })
})

it('a throwing store is caught: send emits Failed to send message and does not crash', () => {
  ms.store.mockImplementation(() => { throw new Error('store down') })
  const socket = createFakeSocket()
  setupMessageHandlers(asSocket(socket))
  expect(() => socket.trigger('message:send', { roomId: 'r1', content: 'boom' })).not.toThrow()
  expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Failed to send message')
})
