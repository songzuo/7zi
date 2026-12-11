import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  setupDocumentHandlers,
  setRoomManager,
  setPermissionManager,
} from '../doc-handlers'
import { setIO } from '../../broadcast'
import { createFakeSocket, createFakeIO, asSocket, emitData, broadcastData } from './helpers'

const { hoistedLogger } = vi.hoisted(() => ({
  hoistedLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('@/lib/logger', () => ({ logger: hoistedLogger }))

function makeRoomManager(initialContent = 'hello world') {
  const room: any = {
    data: { content: initialContent, revision: 3 },
    participants: new Map(),
  }
  const participants = new Map<string, any>()
  participants.set('u1', {
    id: 'u1',
    cursor: { position: 7 },
    color: '#ff0000',
    isTyping: false,
  })
  return {
    _room: room,
    _participants: participants,
    get: vi.fn((roomId: string) => (roomId === 'r1' ? room : undefined)),
    getParticipant: vi.fn((roomId: string, userId: string) =>
      roomId === 'r1' ? participants.get(userId) : undefined
    ),
    updateData: vi.fn((_roomId: string, data: Record<string, unknown>) => {
      room.data = { ...room.data, ...data }
      return true
    }),
    updateCursor: vi.fn((roomId: string, userId: string, cursor: any) => {
      const p = participants.get(userId)
      if (p) p.cursor = cursor
      return !!p
    }),
    updateTyping: vi.fn((_roomId: string, userId: string, isTyping: boolean) => {
      const p = participants.get(userId)
      if (p) p.isTyping = isTyping
      return !!p
    }),
  }
}

function makePermManager(granted: string[]) {
  return {
    hasPermission: vi.fn((_u: string, _r: string, perm: string) => granted.includes(perm)),
  }
}

let rmg: ReturnType<typeof makeRoomManager>
let io: ReturnType<typeof createFakeIO>

beforeEach(() => {
  vi.clearAllMocks()
  rmg = makeRoomManager()
  io = createFakeIO()
  setIO(io as any)
  setRoomManager(rmg as any)
  setPermissionManager(makePermManager(['room:view', 'message:send']) as any)
})

describe('doc:open', () => {
  it('emits doc:opened with the current room document', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:open', { roomId: 'r1', documentId: 'doc1' })
    expect(socket.lastEmit('doc:opened')?.data).toMatchObject({
      roomId: 'r1',
      documentId: 'doc1',
      document: { content: 'hello world', revision: 3 },
    })
  })

  it('denies without room:view permission (NO_PERMISSION)', () => {
    setPermissionManager(makePermManager([]) as any)
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:open', { roomId: 'r1', documentId: 'doc1' })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'NO_PERMISSION' })
    expect(socket.lastEmit('doc:opened')).toBeUndefined()
  })

  it('errors Room not found for a missing room', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:open', { roomId: 'ghost', documentId: 'doc1' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Room not found')
  })

  it('errors when managers are not initialized', () => {
    setRoomManager(null as any)
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:open', { roomId: 'r1', documentId: 'doc1' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toMatch(/not initialized/)
  })
})

describe('doc:operation (document sync)', () => {
  it('insert splices content at position, bumps revision and broadcasts', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'insert', position: 5, content: ',' } })
    expect(rmg.updateData).toHaveBeenCalledWith('r1', { content: 'hello, world', revision: 4 })
    const b = io.broadcasts.find((x: { event: string }) => x.event === 'doc:operation_applied')
    expect(b).toBeTruthy()
    expect(b?.target).toBe('r1')
    expect(broadcastData(b)).toMatchObject({ userId: 'u1', userName: 'Alice', revision: 4 })
    expect(emitData(b, 'id')).toBeTypeOf('string')
    expect(emitData(b, 'timestamp')).toBeTypeOf('string')
  })

  it('delete removes length chars at position', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'delete', position: 5, length: 6 } })
    // "hello world" minus 6 chars starting at index 5 (" world") = "hello"
    expect(rmg.updateData).toHaveBeenCalledWith('r1', { content: 'hello', revision: 4 })
  })

  it('insert at position 0 prepends', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'insert', position: 0, content: '>> ' } })
    expect(rmg.updateData).toHaveBeenCalledWith('r1', { content: '>> hello world', revision: 4 })
  })

  it('retain operation leaves content unchanged but still bumps revision', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'retain', position: 2 } })
    expect(rmg.updateData).toHaveBeenCalledWith('r1', { content: 'hello world', revision: 4 })
    expect(io.broadcasts.find((x: { event: string }) => x.event === 'doc:operation_applied')).toBeTruthy()
  })

  it('insert without content leaves content unchanged (still broadcasts + bumps revision)', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'insert', position: 3 } })
    expect(rmg.updateData).toHaveBeenCalledWith('r1', { content: 'hello world', revision: 4 })
  })

  it('denies operations without message:send permission and never writes', () => {
    setPermissionManager(makePermManager(['room:view']) as any)
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'insert', position: 0, content: 'x' } })
    expect(socket.lastEmit('system:error')?.data).toMatchObject({ code: 'NO_PERMISSION' })
    expect(rmg.updateData).not.toHaveBeenCalled()
  })

  it('errors Room not found and does not broadcast for a missing room', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'ghost', operation: { type: 'insert', position: 0, content: 'x' } })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Room not found')
    expect(io.broadcasts.filter((b: { event: string }) => b.event === 'doc:operation_applied')).toHaveLength(0)
  })

  it('two sequential operations accumulate: content and revision both advance', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'insert', position: 11, content: '!' } })
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'delete', position: 0, length: 6 } }) // removes "hello "
    expect(rmg.updateData).toHaveBeenLastCalledWith('r1', { content: 'world!', revision: 5 })
  })
})

describe('doc:sync', () => {
  it('emits the latest document snapshot for the room', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:operation', { roomId: 'r1', operation: { type: 'insert', position: 11, content: '!' } })
    socket.trigger('doc:sync', { roomId: 'r1' })
    expect(socket.lastEmit('doc:sync')?.data).toEqual({
      roomId: 'r1',
      document: { content: 'hello world!', revision: 4 },
    })
  })

  it('errors Room not found for a missing room', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:sync', { roomId: 'ghost' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toBe('Room not found')
  })

  it('errors when room manager not initialized', () => {
    setRoomManager(null as any)
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('doc:sync', { roomId: 'r1' })
    expect(emitData(socket.lastEmit('system:error'), 'message')).toMatch(/not initialized/)
  })
})

describe('cursor / selection / typing presence', () => {
  it('cursor:move updates cursor store and broadcasts cursor:update with participant color', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('cursor:move', { roomId: 'r1', position: 4, selection: { start: 2, end: 4 } })
    expect(rmg.updateCursor).toHaveBeenCalledWith('r1', 'u1', { position: 4, selection: { start: 2, end: 4 } })
    const b = io.broadcasts.find((x: { event: string }) => x.event === 'cursor:update')
    expect(broadcastData(b)).toMatchObject({ userId: 'u1', userName: 'Alice', color: '#ff0000', position: 4 })
  })

  it('cursor:move for a missing room is a silent no-op (no update, no broadcast, no error)', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    expect(() => socket.trigger('cursor:move', { roomId: 'ghost', position: 1 })).not.toThrow()
    expect(rmg.updateCursor).not.toHaveBeenCalled()
    expect(io.broadcasts.filter((b: { event: string }) => b.event === 'cursor:update')).toHaveLength(0)
  })

  it('selection:update broadcasts selection keeping the current cursor position', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('selection:update', { roomId: 'r1', selection: { start: 1, end: 3 } })
    expect(rmg.updateCursor).toHaveBeenCalledWith('r1', 'u1', { position: 7, selection: { start: 1, end: 3 } })
    const b = io.broadcasts.find((x: { event: string }) => x.event === 'selection:update')
    expect(broadcastData(b)).toMatchObject({ userId: 'u1', color: '#ff0000', selection: { start: 1, end: 3 } })
  })

  it('selection:update from a non-participant does not broadcast', () => {
    const socket = createFakeSocket({ id: 'u-stranger', name: 'Eve' })
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('selection:update', { roomId: 'r1', selection: { start: 0, end: 1 } })
    expect(io.broadcasts.filter((b: { event: string }) => b.event === 'selection:update')).toHaveLength(0)
  })

  it('presence:typing updates typing state and emits to the room socket channel (excluding sender)', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    socket.trigger('presence:typing', { roomId: 'r1', isTyping: true })
    expect(rmg.updateTyping).toHaveBeenCalledWith('r1', 'u1', true)
    expect(socket.toEmitted).toContainEqual({
      room: 'r1',
      event: 'presence:typing',
      data: { userId: 'u1', userName: 'Alice', isTyping: true },
    })
  })

  it('presence:typing for a missing room is a silent no-op', () => {
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    expect(() => socket.trigger('presence:typing', { roomId: 'ghost', isTyping: true })).not.toThrow()
    expect(rmg.updateTyping).not.toHaveBeenCalled()
    expect(socket.toEmitted).toHaveLength(0)
  })

  it('a throwing manager inside cursor:move is swallowed (logger only, no crash/no error emit)', () => {
    rmg.get.mockImplementation(() => { throw new Error('boom') })
    const socket = createFakeSocket()
    setupDocumentHandlers(asSocket(socket))
    expect(() => socket.trigger('cursor:move', { roomId: 'r1', position: 1 })).not.toThrow()
    expect(socket.emitted).toHaveLength(0)
  })
})
