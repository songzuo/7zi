/**
 * T826 — src/lib/websocket/collaboration-handlers.ts
 * Stub ONLY: collaboration-manager (hand-written fake recording calls,
 * programmable results/throwing) + socket (hand-written fake: on-handler
 * registry triggerable by tests, emit/join/leave/to recorders) + logger.
 * Handler logic runs real. Source NOT modified.
 * Quirks locked with `// QUIRK:` notes where source behaviour is surprising.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ---------------------------------------------------------------------------
// Hand-written fake collaboration manager
// ---------------------------------------------------------------------------
type AnyObj = Record<string, any>

function makeFakeSession(over: AnyObj = {}): AnyObj {
  const participant: AnyObj = { id: 'u1', userId: 'u1', name: 'Alice', isTyping: false, lastActivity: null }
  return {
    id: 's1',
    roomId: 'r1',
    participants: new Map([['u1', participant]]),
    docManager: {
      getState: vi.fn(() => ({ content: '', nodes: [] })),
      getVersion: vi.fn(() => 7),
      getNode: vi.fn((nodeId: string) => ({ toJSON: () => ({ id: nodeId, title: 'N' }) })),
    },
    syncProtocol: { createSyncUpdate: vi.fn(() => new Uint8Array([1, 2, 3])) },
    ...over,
  }
}

function makeFakeManager() {
  const session = makeFakeSession()
  const mgr: AnyObj = {
    calls: [] as [string, ...unknown[]][], // [method, ...args] in order
    session,
    stats: { totalSessions: 2, totalParticipants: 3, totalLocks: 1, sessionsByRoom: { r1: 2 } },
    // programmable results
    joinResult: { success: true, participant: { id: 'u1' } },
    leaveResult: { success: true },
    getSessionResult: undefined as unknown as AnyObj, // undefined => "no session" branch; set to session to hit existing branch
    updateNodeResult: { success: true },
    deleteNodeResult: { success: true },
    moveNodeResult: { success: true },
    acquireLockResult: { success: true },
    cursorResult: true,
    selectionResult: true,
    syncApplyResult: true,
    releaseLockResult: true,
    renewLockResult: true,
    throwOn: new Set<string>(),
  }
  const rec = (name: string, impl: (...a: any[]) => any) => (...a: any[]) => {
    mgr.calls.push([name, ...a])
    if (mgr.throwOn.has(name)) throw new Error(`boom:${name}`)
    return impl(...a)
  }
  mgr.createSession = rec('createSession', () => mgr.session)
  mgr.getSession = rec('getSession', () => mgr.getSessionResult)
  mgr.getParticipants = rec('getParticipants', () => [{ id: 'u1' }])
  mgr.joinCollaboration = rec('joinCollaboration', async () => mgr.joinResult)
  mgr.leaveCollaboration = rec('leaveCollaboration', async () => mgr.leaveResult)
  mgr.leaveCollaborationForUser = rec('leaveCollaborationForUser', async (userId: string, rooms: any) => mgr.leaveForUserResult ?? ['s1'])
  mgr.getSessionsByRoom = rec('getSessionsByRoom', () => [mgr.session])
  mgr.updateNode = rec('updateNode', async () => mgr.updateNodeResult)
  mgr.deleteNode = rec('deleteNode', async () => mgr.deleteNodeResult)
  mgr.moveNode = rec('moveNode', async () => mgr.moveNodeResult)
  mgr.acquireLock = rec('acquireLock', async () => mgr.acquireLockResult)
  mgr.getLock = rec('getLock', (nodeId: string) => ({ nodeId, userId: 'u1' }))
  mgr.releaseLock = rec('releaseLock', () => mgr.releaseLockResult)
  mgr.renewLock = rec('renewLock', () => mgr.renewLockResult)
  mgr.updateCursor = rec('updateCursor', () => mgr.cursorResult)
  mgr.updateSelection = rec('updateSelection', () => mgr.selectionResult)
  mgr.applySyncUpdate = rec('applySyncUpdate', () => mgr.syncApplyResult)
  mgr.cleanupExpiredLocks = rec('cleanupExpiredLocks', () => undefined)
  mgr.getStats = rec('getStats', () => mgr.stats)
  return mgr
}

let fakeManager = makeFakeManager()
// vi.mock factories are hoisted above const declarations, so shared state
// goes through vi.hoisted; the factory returns the CURRENT fake manager.
const hoisted = vi.hoisted(() => {
  const state: { current: any } = { current: null }
  const spy = vi.fn(() => state.current)
  return { state, spy }
})
hoisted.state.current = fakeManager
const getCollaborationManager = hoisted.spy

vi.mock('../collaboration-manager', () => ({
  getCollaborationManager: hoisted.spy,
}))
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

// Imported AFTER mocks are registered (vi.mock is hoisted by vitest anyway).
import {
  setupCollaborationHandlers,
  handleCollaborationDisconnect,
  setupCollaborationCleanup,
  getCollaborationStats,
} from '../collaboration-handlers'
import { logger } from '@/lib/logger'
import type { AuthenticatedSocket } from '../types'

// ---------------------------------------------------------------------------
// Hand-written fake socket
// ---------------------------------------------------------------------------
function makeFakeSocket(over: AnyObj = {}) {
  const handlers = new Map<string, (...a: any[]) => any>()
  const socket: AnyObj = {
    id: 'sock1',
    data: {
      user: { id: 'u1', name: 'Alice', email: 'a@x.io', avatar: 'av.png' },
      lastHeartbeat: 0,
      rooms: new Set<string>(['r1']),
    },
    handlers,
    emitted: [] as [string, any][], // socket.emit recorder
    roomEmitted: [] as [string, string, any][], // socket.to(room).emit recorder
    joinedRooms: [] as string[],
    leftRooms: [] as string[],
    on: (ev: string, fn: (...a: any[]) => any) => { handlers.set(ev, fn); return socket },
    emit: (ev: string, payload?: any) => { socket.emitted.push([ev, payload]); return true },
    join: (room: string) => { socket.joinedRooms.push(room); socket.data.rooms.add(room); return socket },
    leave: (room: string) => { socket.leftRooms.push(room); return socket },
    to: (room: string) => ({
      emit: (ev: string, payload?: any) => { socket.roomEmitted.push([room, ev, payload]); return true },
    }),
    // test helper: synchronously invoke the registered handler for an event
    trigger: (ev: string, payload?: any) => handlers.get(ev)?.(payload),
    emitNames: () => socket.emitted.map((e: any) => e[0]),
    roomEmitNames: () => socket.roomEmitted.map((e: any) => e[1]),
    ...over,
  }
  return socket
}

// async handlers (update_node etc.) and .then() chains settle on microtasks;
// flush a bounded number of turns instead of any fixed sleep.
async function flush(turns = 10) {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

function setup(over: AnyObj = {}) {
  fakeManager = makeFakeManager(); hoisted.state.current = fakeManager
  getCollaborationManager.mockClear()
  const socket = makeFakeSocket(over)
  setupCollaborationHandlers(socket as unknown as AuthenticatedSocket)
  return { socket, mgr: fakeManager }
}

const CURSOR = { userId: 'u1', userName: 'Alice', color: '#f00', position: 3 }
const SELECTION = { userId: 'u1', userName: 'Alice', color: '#f00', selection: { start: 1, end: 5 } }

describe('T826 collaboration-handlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    fakeManager = makeFakeManager(); hoisted.state.current = fakeManager
    getCollaborationManager.mockImplementation(() => fakeManager)
  })
  afterEach(() => { vi.useRealTimers() })

  // -------------------------------------------------------------------------
  describe('registration', () => {
    it('registers all 14 collab handlers on the socket', () => {
      const { socket } = setup()
      expect([...socket.handlers.keys()].sort()).toEqual([
        'collab:acquire_lock', 'collab:create_session', 'collab:delete_node',
        'collab:join', 'collab:leave', 'collab:move_node', 'collab:release_lock',
        'collab:renew_lock', 'collab:sync_request', 'collab:sync_update',
        'collab:typing', 'collab:update_cursor', 'collab:update_node',
        'collab:update_selection',
      ])
    })

    it('triggering an unregistered event is a no-op (fake socket tolerance)', () => {
      const { socket } = setup()
      expect(() => socket.trigger('collab:nope', {})).not.toThrow()
    })
  })

  // -------------------------------------------------------------------------
  describe('collab:create_session', () => {
    it('creates session, joins collaboration and emits session_created with participants + doc state', async () => {
      const { socket, mgr } = setup()
      socket.trigger('collab:create_session', { sessionId: 's1', roomId: 'r1' })
      await flush()
      expect(mgr.calls).toContainEqual(['createSession', 's1', 'r1', 'u1'])
      expect(mgr.calls).toContainEqual(['joinCollaboration', 's1', 'u1', 'Alice', 'a@x.io', 'av.png'])
      const ev = socket.emitted.find((e: any) => e[0] === 'collab:session_created')
      expect(ev).toBeDefined()
      expect(ev[1]).toMatchObject({ sessionId: 's1', roomId: 'r1' })
      expect(ev[1].participants).toEqual([{ id: 'u1' }])
      expect(ev[1].documentState).toEqual({ content: '', nodes: [] })
    })

    it('QUIRK: create_session does NOT socket.join the collab room (only join does)', async () => {
      const { socket } = setup()
      socket.trigger('collab:create_session', { sessionId: 's1', roomId: 'r1' })
      await flush()
      expect(socket.joinedRooms).toEqual([])
    })

    it('join failure emits system:error SESSION_CREATE_FAILED', async () => {
      const { socket, mgr } = setup()
      mgr.joinResult = { success: false, error: 'nope' }
      socket.trigger('collab:create_session', { sessionId: 's1', roomId: 'r1' })
      await flush()
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ message: 'nope', code: 'SESSION_CREATE_FAILED' })])
      expect(socket.emitNames()).not.toContain('collab:session_created')
    })

    it('join failure without error message falls back to generic message', async () => {
      const { socket, mgr } = setup()
      mgr.joinResult = { success: false }
      socket.trigger('collab:create_session', { sessionId: 's1', roomId: 'r1' })
      await flush()
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ message: 'Failed to create session', code: 'SESSION_CREATE_FAILED' })])
    })

    it('manager throwing synchronously emits generic system:error and logs (no crash)', () => {
      const { socket, mgr } = setup()
      mgr.throwOn.add('createSession')
      expect(() => socket.trigger('collab:create_session', { sessionId: 's1', roomId: 'r1' })).not.toThrow()
      expect(socket.emitted).toContainEqual(['system:error', { message: 'Failed to create session' }])
      expect(logger.error).toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  describe('collab:join', () => {
    it('existing session: joins room, emits collab:joined, broadcasts user_joined to room', async () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = mgr.session
      socket.trigger('collab:join', { sessionId: 's1', roomId: 'r1' })
      await flush()
      expect(mgr.calls.some((c: any) => c[0] === 'createSession')).toBe(false)
      expect(socket.joinedRooms).toContain('collab:s1')
      const joined = socket.emitted.find((e: any) => e[0] === 'collab:joined')
      expect(joined[1]).toMatchObject({ sessionId: 's1', roomId: 'r1' })
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:user_joined', expect.objectContaining({ userId: 'u1', userName: 'Alice', avatar: 'av.png' })])
    })

    it('missing session: creates it first, then joins', async () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = undefined
      socket.trigger('collab:join', { sessionId: 's1', roomId: 'r1' })
      await flush()
      expect(mgr.calls).toContainEqual(['createSession', 's1', 'r1', 'u1'])
      expect(socket.emitNames()).toContain('collab:joined')
    })

    it('join failure emits JOIN_FAILED and does not join room / broadcast', async () => {
      const { socket, mgr } = setup()
      mgr.joinResult = { success: false, error: 'denied' }
      socket.trigger('collab:join', { sessionId: 's1', roomId: 'r1' })
      await flush()
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ message: 'denied', code: 'JOIN_FAILED' })])
      expect(socket.joinedRooms).toEqual([])
      expect(socket.roomEmitted).toEqual([])
    })

    it('manager throwing emits generic system:error (no crash)', () => {
      const { socket, mgr } = setup()
      mgr.throwOn.add('getSession')
      expect(() => socket.trigger('collab:join', { sessionId: 's1', roomId: 'r1' })).not.toThrow()
      expect(socket.emitted).toContainEqual(['system:error', { message: 'Failed to join collaboration' }])
    })
  })

  // -------------------------------------------------------------------------
  describe('collab:leave', () => {
    it('success: leaves room and broadcasts user_left', async () => {
      const { socket, mgr } = setup()
      socket.trigger('collab:leave', { sessionId: 's1' })
      await flush()
      expect(mgr.calls).toContainEqual(['leaveCollaboration', 's1', 'u1'])
      expect(socket.leftRooms).toContain('collab:s1')
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:user_left', { userId: 'u1', userName: 'Alice' }])
    })

    it('QUIRK: leave failure is silent (no emit, no system:error)', async () => {
      const { socket } = setup()
      fakeManager.leaveResult = { success: false }
      socket.trigger('collab:leave', { sessionId: 's1' })
      await flush()
      expect(socket.leftRooms).toEqual([])
      expect(socket.roomEmitted).toEqual([])
      expect(socket.emitted).toEqual([])
    })

    it('leaveCollaboration rejecting logs error, no emit, no crash', async () => {
      const { socket, mgr } = setup()
      mgr.leaveCollaboration = async () => { throw new Error('leave-boom') }
      socket.trigger('collab:leave', { sessionId: 's1' })
      await flush()
      expect(logger.error).toHaveBeenCalled()
      expect(socket.emitted).toEqual([])
    })

    it('manager throwing synchronously is caught and logged (no crash)', () => {
      const { socket, mgr } = setup()
      mgr.throwOn.add('leaveCollaboration')
      expect(() => socket.trigger('collab:leave', { sessionId: 's1' })).not.toThrow()
      expect(logger.error).toHaveBeenCalled()
    })
  })

  // -------------------------------------------------------------------------
  describe('node operations forwarding', () => {
    it('update_node success: forwards to manager and broadcasts node_updated with node JSON', async () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = mgr.session
      await socket.trigger('collab:update_node', { sessionId: 's1', nodeId: 'n1', changes: { title: 'X' } })
      await flush()
      expect(mgr.calls).toContainEqual(['updateNode', 's1', 'u1', 'n1', { title: 'X' }])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:node_updated', expect.objectContaining({ userId: 'u1', nodeId: 'n1', changes: { title: 'X' }, node: { id: 'n1', title: 'N' } })])
    })

    it('update_node failure (permission-denied style): emits UPDATE_FAILED, no broadcast', async () => {
      const { socket, mgr } = setup()
      mgr.updateNodeResult = { success: false, error: 'permission denied' }
      await socket.trigger('collab:update_node', { sessionId: 's1', nodeId: 'n1', changes: {} })
      await flush()
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ message: 'permission denied', code: 'UPDATE_FAILED' })])
      expect(socket.roomEmitted).toEqual([])
    })

    it('update_node manager throw: generic system:error, no crash', async () => {
      const { socket, mgr } = setup()
      mgr.updateNode = async () => { throw new Error('boom') }
      await expect(socket.trigger('collab:update_node', { sessionId: 's1', nodeId: 'n1', changes: {} })).resolves.not.toThrow()
      await flush()
      expect(socket.emitted).toContainEqual(['system:error', { message: 'Failed to update node' }])
    })

    it('delete_node success broadcasts node_deleted; failure emits DELETE_FAILED', async () => {
      const { socket, mgr } = setup()
      await socket.trigger('collab:delete_node', { sessionId: 's1', nodeId: 'n9' })
      await flush()
      expect(mgr.calls).toContainEqual(['deleteNode', 's1', 'u1', 'n9'])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:node_deleted', { userId: 'u1', nodeId: 'n9' }])

      const s2 = setup(); s2.mgr.deleteNodeResult = { success: false, error: 'locked' }
      await s2.socket.trigger('collab:delete_node', { sessionId: 's1', nodeId: 'n9' })
      await flush()
      expect(s2.socket.emitted).toContainEqual(['system:error', expect.objectContaining({ code: 'DELETE_FAILED' })])
      expect(s2.socket.roomEmitted).toEqual([])
    })

    it('move_node success broadcasts node_moved with position; failure emits MOVE_FAILED', async () => {
      const { socket, mgr } = setup()
      await socket.trigger('collab:move_node', { sessionId: 's1', nodeId: 'n2', position: { x: 10, y: 20 } })
      await flush()
      expect(mgr.calls).toContainEqual(['moveNode', 's1', 'u1', 'n2', { x: 10, y: 20 }])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:node_moved', { userId: 'u1', nodeId: 'n2', position: { x: 10, y: 20 } }])

      const s2 = setup(); s2.mgr.moveNodeResult = { success: false }
      await s2.socket.trigger('collab:move_node', { sessionId: 's1', nodeId: 'n2', position: { x: 0, y: 0 } })
      await flush()
      expect(s2.socket.emitted).toContainEqual(['system:error', expect.objectContaining({ message: 'Failed to move node', code: 'MOVE_FAILED' })])
      expect(s2.socket.roomEmitted).toEqual([])
    })
  })

  // -------------------------------------------------------------------------
  describe('locks', () => {
    it('acquire_lock success: broadcasts to room AND confirms to caller, both carry lock', async () => {
      const { socket, mgr } = setup()
      await socket.trigger('collab:acquire_lock', { sessionId: 's1', nodeId: 'n1' })
      await flush()
      expect(mgr.calls).toContainEqual(['acquireLock', 's1', 'u1', 'n1'])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:lock_acquired', expect.objectContaining({ userId: 'u1', userName: 'Alice', nodeId: 'n1' })])
      expect(socket.emitted).toContainEqual(['collab:lock_acquired', expect.objectContaining({ nodeId: 'n1' })])
    })

    it('acquire_lock failure emits LOCK_ACQUIRE_FAILED to caller only', async () => {
      const { socket, mgr } = setup()
      mgr.acquireLockResult = { success: false, error: 'held by other' }
      await socket.trigger('collab:acquire_lock', { sessionId: 's1', nodeId: 'n1' })
      await flush()
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ message: 'held by other', code: 'LOCK_ACQUIRE_FAILED' })])
      expect(socket.roomEmitted).toEqual([])
    })

    it('release_lock success: broadcasts + confirms; failure emits LOCK_RELEASE_FAILED', () => {
      const { socket, mgr } = setup()
      socket.trigger('collab:release_lock', { sessionId: 's1', nodeId: 'n1' })
      expect(mgr.calls).toContainEqual(['releaseLock', 'n1', 'u1'])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:lock_released', { userId: 'u1', nodeId: 'n1' }])
      expect(socket.emitted).toContainEqual(['collab:lock_released', { nodeId: 'n1' }])

      const s2 = setup(); s2.mgr.releaseLockResult = false
      s2.socket.trigger('collab:release_lock', { sessionId: 's1', nodeId: 'n1' })
      expect(s2.socket.emitted).toContainEqual(['system:error', expect.objectContaining({ code: 'LOCK_RELEASE_FAILED' })])
      expect(s2.socket.roomEmitted).toEqual([])
    })

    it('renew_lock success broadcasts + confirms; failure emits LOCK_RENEW_FAILED', () => {
      const { socket, mgr } = setup()
      socket.trigger('collab:renew_lock', { sessionId: 's1', nodeId: 'n1' })
      expect(mgr.calls).toContainEqual(['renewLock', 'n1', 'u1'])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:lock_renewed', { userId: 'u1', nodeId: 'n1' }])
      expect(socket.emitted).toContainEqual(['collab:lock_renewed', { nodeId: 'n1' }])

      const s2 = setup(); s2.mgr.renewLockResult = false
      s2.socket.trigger('collab:renew_lock', { sessionId: 's1', nodeId: 'n1' })
      expect(s2.socket.emitted).toContainEqual(['system:error', expect.objectContaining({ code: 'LOCK_RENEW_FAILED' })])
      expect(s2.socket.roomEmitted).toEqual([])
    })

    it('acquire_lock manager throw: caught, generic system:error, no crash', async () => {
      const { socket, mgr } = setup()
      mgr.acquireLock = async () => { throw new Error('boom') }
      await expect(socket.trigger('collab:acquire_lock', { sessionId: 's1', nodeId: 'n1' })).resolves.not.toThrow()
      await flush()
      expect(socket.emitted).toContainEqual(['system:error', { message: 'Failed to acquire lock' }])
    })
  })

  // -------------------------------------------------------------------------
  describe('cursor / selection sync', () => {
    it('update_cursor success forwards to manager and broadcasts cursor_updated', () => {
      const { socket, mgr } = setup()
      socket.trigger('collab:update_cursor', { sessionId: 's1', cursor: CURSOR })
      expect(mgr.calls).toContainEqual(['updateCursor', 's1', 'u1', CURSOR])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:cursor_updated', { userId: 'u1', cursor: CURSOR }])
    })

    it('QUIRK: update_cursor manager returns false => silently dropped, NO system:error', () => {
      const { socket, mgr } = setup()
      mgr.cursorResult = false
      socket.trigger('collab:update_cursor', { sessionId: 's1', cursor: CURSOR })
      expect(socket.roomEmitted).toEqual([])
      expect(socket.emitted).toEqual([])
    })

    it('update_selection success forwards and broadcasts selection_updated', () => {
      const { socket, mgr } = setup()
      socket.trigger('collab:update_selection', { sessionId: 's1', selection: SELECTION })
      expect(mgr.calls).toContainEqual(['updateSelection', 's1', 'u1', SELECTION])
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:selection_updated', { userId: 'u1', selection: SELECTION }])
    })

    it('QUIRK: update_selection manager returns false => silently dropped, NO system:error', () => {
      const { socket, mgr } = setup()
      mgr.selectionResult = false
      socket.trigger('collab:update_selection', { sessionId: 's1', selection: SELECTION })
      expect(socket.roomEmitted).toEqual([])
      expect(socket.emitted).toEqual([])
    })

    it('cursor/selection manager throw: caught+logged, no emit, no crash', () => {
      const { socket, mgr } = setup()
      mgr.throwOn.add('updateCursor'); mgr.throwOn.add('updateSelection')
      expect(() => socket.trigger('collab:update_cursor', { sessionId: 's1', cursor: CURSOR })).not.toThrow()
      expect(() => socket.trigger('collab:update_selection', { sessionId: 's1', selection: SELECTION })).not.toThrow()
      expect(socket.roomEmitted).toEqual([])
      expect(logger.error).toHaveBeenCalledTimes(2)
    })
  })

  // -------------------------------------------------------------------------
  describe('sync protocol', () => {
    it('sync_request with session: emits sync_response with version + array data', () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = mgr.session
      socket.trigger('collab:sync_request', { sessionId: 's1' })
      const ev = socket.emitted.find((e: any) => e[0] === 'collab:sync_response')
      expect(ev).toBeDefined()
      expect(ev[1]).toEqual({ sessionId: 's1', version: 7, data: [1, 2, 3] })
    })

    it('sync_request without session: emits SESSION_NOT_FOUND, no sync_response', () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = undefined
      socket.trigger('collab:sync_request', { sessionId: 'ghost' })
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ code: 'SESSION_NOT_FOUND' })])
      expect(socket.emitNames()).not.toContain('collab:sync_response')
    })

    it('sync_update success: converts number[] to Uint8Array for manager, no emit', () => {
      const { socket, mgr } = setup()
      socket.trigger('collab:sync_update', { sessionId: 's1', update: [9, 8] })
      const call = mgr.calls.find((c: any) => c[0] === 'applySyncUpdate')
      expect(call[1]).toBe('s1')
      expect(call[2]).toBeInstanceOf(Uint8Array)
      expect([...call[2]]).toEqual([9, 8])
      expect(socket.emitted).toEqual([])
    })

    it('sync_update failure emits SYNC_UPDATE_FAILED', () => {
      const { socket, mgr } = setup()
      mgr.syncApplyResult = false
      socket.trigger('collab:sync_update', { sessionId: 's1', update: [1] })
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ code: 'SYNC_UPDATE_FAILED' })])
    })

    it('QUIRK: sync_update with missing update forwards EMPTY Uint8Array to manager (new Uint8Array(undefined) === empty; no validation)', () => {
      const { socket, mgr } = setup()
      expect(() => socket.trigger('collab:sync_update', { sessionId: 's1' })).not.toThrow()
      const call = mgr.calls.find((c: any) => c[0] === 'applySyncUpdate')
      expect(call[2]).toBeInstanceOf(Uint8Array)
      expect(call[2].length).toBe(0)
      expect(socket.emitted).toEqual([]) // fake returns success => silent
    })
  })

  // -------------------------------------------------------------------------
  describe('typing / presence', () => {
    it('typing with session: mutates participant presence fields and broadcasts', () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = mgr.session
      socket.trigger('collab:typing', { sessionId: 's1', isTyping: true })
      const p = mgr.session.participants.get('u1')
      expect(p.isTyping).toBe(true)
      expect(p.lastActivity).toBeInstanceOf(Date)
      expect(socket.roomEmitted).toContainEqual(['collab:s1', 'collab:typing', { userId: 'u1', userName: 'Alice', isTyping: true }])
    })

    it('typing without session: early return, NO broadcast (QUIRK: silently dropped)', () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = undefined
      socket.trigger('collab:typing', { sessionId: 'ghost', isTyping: true })
      expect(socket.roomEmitted).toEqual([])
      expect(socket.emitted).toEqual([])
    })

    it('typing when participant absent: still broadcasts, no crash', () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = mgr.session
      mgr.session.participants = new Map()
      expect(() => socket.trigger('collab:typing', { sessionId: 's1', isTyping: false })).not.toThrow()
      expect(socket.roomEmitNames()).toContain('collab:typing')
    })
  })

  // -------------------------------------------------------------------------
  describe('malformed payloads (must not crash; forwarding locked to source behaviour)', () => {
    // QUIRK (locked): handlers destructure without any validation and forward
    // `undefined` fields straight to the manager, which in production would
    // misbehave. Tests pin the real behaviour: no crash of the handler, the
    // manager receives undefined, and only events whose manager path throws
    // produce system:error. (Destructuring a null payload throws TypeError
    // inside the try, which is exactly what the per-handler catch absorbs.)
    it('null payload: every handler catches TypeError, emits generic system:error where source does so, never throws', async () => {
      const { socket } = setup()
      const withError = ['collab:create_session', 'collab:join', 'collab:update_node',
        'collab:delete_node', 'collab:move_node', 'collab:acquire_lock',
        'collab:sync_request', 'collab:sync_update']
      for (const ev of withError) {
        await expect(Promise.resolve(socket.trigger(ev, null))).resolves.not.toThrow()
      }
      // sync-path handlers (cursor/selection/typing) and release/renew/leave
      // catch silently (release/renew DO emit on their own catch — see below);
      // assert at least: no exception escaped any handler.
      for (const ev of ['collab:update_cursor', 'collab:update_selection', 'collab:typing']) {
        expect(() => socket.trigger(ev, null)).not.toThrow()
      }
      const errors = socket.emitted.filter((e: any) => e[0] === 'system:error')
      expect(errors.length).toBeGreaterThanOrEqual(withError.length)
      expect(socket.roomEmitted).toEqual([])
    })

    it('missing fields: forwarded as undefined to manager (QUIRK locked), no crash', async () => {
      const { socket, mgr } = setup()
      await socket.trigger('collab:update_node', {})
      await flush()
      expect(mgr.calls).toContainEqual(['updateNode', undefined, 'u1', undefined, undefined])
    })

    it('wrong-type fields: sessionId as number passed through unchanged to manager getSession', () => {
      const { socket, mgr } = setup()
      mgr.getSessionResult = undefined
      socket.trigger('collab:sync_request', { sessionId: 42 })
      expect(mgr.calls).toContainEqual(['getSession', 42])
      expect(socket.emitted).toContainEqual(['system:error', expect.objectContaining({ code: 'SESSION_NOT_FOUND' })])
    })

    it('malformed cursor payload (missing cursor object): manager receives undefined, false-path drops silently', () => {
      const { socket, mgr } = setup()
      mgr.cursorResult = false
      expect(() => socket.trigger('collab:update_cursor', { sessionId: 's1' })).not.toThrow()
      expect(mgr.calls).toContainEqual(['updateCursor', 's1', 'u1', undefined])
      expect(socket.roomEmitted).toEqual([])
    })

    it('release/renew with missing nodeId: manager called with undefined, false-path emits coded error, no crash', () => {
      const { socket, mgr } = setup()
      mgr.releaseLockResult = false; mgr.renewLockResult = false
      expect(() => socket.trigger('collab:release_lock', {})).not.toThrow()
      expect(() => socket.trigger('collab:renew_lock', {})).not.toThrow()
      expect(mgr.calls).toContainEqual(['releaseLock', undefined, 'u1'])
      expect(mgr.calls).toContainEqual(['renewLock', undefined, 'u1'])
      expect(socket.emitNames()).toEqual(expect.arrayContaining(['system:error', 'system:error']))
    })
  })

  // -------------------------------------------------------------------------
  describe('handleCollaborationDisconnect', () => {
    it('with rooms present: cleans up user from room sessions via leaveCollaborationForUser and logs', async () => {
      const { socket, mgr } = setup()
      expect(() => handleCollaborationDisconnect(socket as unknown as AuthenticatedSocket)).not.toThrow()
      await flush()
      expect(logger.info).toHaveBeenCalledWith('Collaboration disconnect handled', expect.objectContaining({ userId: 'u1', userName: 'Alice' }))
      const call = mgr.calls.find((c: any) => c[0] === 'leaveCollaborationForUser')
      expect(call?.[1]).toBe('u1')
      expect(Array.from(call?.[2] ?? [])).toEqual(['r1'])
    })

    it('cleanup rejection is logged, handler does not throw', async () => {
      const { socket, mgr } = setup()
      mgr.leaveCollaborationForUser = async () => { throw new Error('leave-boom') }
      expect(() => handleCollaborationDisconnect(socket as unknown as AuthenticatedSocket)).not.toThrow()
      await flush()
      expect(logger.error).toHaveBeenCalledWith('Error cleaning up collaboration sessions on disconnect', expect.objectContaining({ userId: 'u1' }))
    })

    it('without rooms (undefined): early return, no log, no manager access', () => {
      const { socket } = setup({ data: { user: { id: 'u1', name: 'Alice' }, lastHeartbeat: 0, rooms: undefined } })
      handleCollaborationDisconnect(socket as unknown as AuthenticatedSocket)
      expect(logger.info).not.toHaveBeenCalledWith('Collaboration disconnect handled', expect.anything())
      expect(getCollaborationManager).not.toHaveBeenCalled()
    })

    it('with empty rooms set: still logs (QUIRK: guard is only `if (!userRooms)` truthiness)', () => {
      const { socket } = setup({ data: { user: { id: 'u1', name: 'Alice' }, lastHeartbeat: 0, rooms: new Set() } })
      handleCollaborationDisconnect(socket as unknown as AuthenticatedSocket)
      expect(logger.info).toHaveBeenCalledWith('Collaboration disconnect handled', expect.anything())
    })
  })

  // -------------------------------------------------------------------------
  describe('setupCollaborationCleanup (fake timers)', () => {
    it('schedules 60s interval: cleanupExpiredLocks once per tick, NOT before first tick', () => {
      vi.useFakeTimers()
      const { mgr } = setup()
      setupCollaborationCleanup()
      expect(mgr.calls.filter((c: any) => c[0] === 'cleanupExpiredLocks')).toEqual([])
      vi.advanceTimersByTime(60000)
      expect(mgr.calls.filter((c: any) => c[0] === 'cleanupExpiredLocks').length).toBe(1)
      vi.advanceTimersByTime(60000)
      expect(mgr.calls.filter((c: any) => c[0] === 'cleanupExpiredLocks').length).toBe(2)
    })

    it('QUIRK: getCollaborationManager() is called fresh on EVERY tick (counter grows)', () => {
      vi.useFakeTimers()
      setup()
      getCollaborationManager.mockClear()
      setupCollaborationCleanup()
      vi.advanceTimersByTime(180000) // 3 ticks
      expect(getCollaborationManager).toHaveBeenCalledTimes(3)
    })

    it('manager throwing inside tick: caught + logged, interval survives to next tick', () => {
      vi.useFakeTimers()
      const { mgr } = setup()
      mgr.throwOn.add('cleanupExpiredLocks')
      setupCollaborationCleanup()
      expect(() => vi.advanceTimersByTime(60000)).not.toThrow()
      expect(logger.error).toHaveBeenCalled()
      mgr.throwOn.delete('cleanupExpiredLocks')
      vi.advanceTimersByTime(60000)
      expect(mgr.calls.filter((c: any) => c[0] === 'cleanupExpiredLocks').length).toBeGreaterThanOrEqual(2)
    })

    it('logs scheduling message at setup', () => {
      vi.useFakeTimers()
      setup()
      setupCollaborationCleanup()
      expect(logger.info).toHaveBeenCalledWith('Collaboration cleanup scheduled')
    })
  })

  // -------------------------------------------------------------------------
  describe('getCollaborationStats', () => {
    it('returns manager stats with exact shape (fields + types)', () => {
      const stats = getCollaborationStats()
      expect(stats).toEqual({ totalSessions: 2, totalParticipants: 3, totalLocks: 1, sessionsByRoom: { r1: 2 } })
      expect(typeof stats.totalSessions).toBe('number')
      expect(typeof stats.totalParticipants).toBe('number')
      expect(typeof stats.totalLocks).toBe('number')
      expect(typeof stats.sessionsByRoom).toBe('object')
    })

    it('passes through whatever the manager returns (reference passthrough)', () => {
      const custom = { totalSessions: 0, totalParticipants: 0, totalLocks: 0, sessionsByRoom: {} }
      fakeManager.stats = custom
      expect(getCollaborationStats()).toBe(custom)
    })

    it('consults getCollaborationManager exactly once per call', () => {
      getCollaborationManager.mockClear()
      getCollaborationStats()
      expect(getCollaborationManager).toHaveBeenCalledTimes(1)
    })
  })
})
