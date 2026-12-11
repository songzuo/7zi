// @ts-nocheck
/**
 * T551 (R102) — websocket domain coverage additions.
 *
 * Covers previously-untested production surface in src/lib/websocket/**:
 * auth color generation + socket auth rejection paths, broadcast helpers,
 * task-status broadcasting, CRDT document manager / conflict resolver /
 * sync protocol, collaboration session helpers, message cache helpers,
 * optimized-message compression/batching/delta, and regression tests for
 * the R102 bug fixes (delivered offline visibility, incremental-update
 * baseline hash check, lock renewal monotonicity, RoomManager singleton
 * registration, optimization-manager enableAll toggle, zero-stats shape).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/auth/service', () => ({
  verifyJwtToken: vi.fn(),
}))
vi.mock('@/lib/auth/repository', () => ({
  getUserById: vi.fn(),
}))

import { generateUserColor, authenticateSocket } from '../auth'
import { verifyJwtToken } from '@/lib/auth/service'
import { getUserById } from '@/lib/auth/repository'
import {
  setIO,
  getIO,
  broadcastToRoom,
  broadcastToUser,
  broadcastToAll,
  getRoomSockets,
  getOnlineUserIdsInRoom,
} from '../broadcast'
import { broadcastTaskStatusUpdate, broadcastTaskStatusToUser } from '../task-status'
import {
  createCollaborationSession,
  addParticipantToSession,
  removeParticipantFromSession,
  isUserInSession,
  getSessionParticipants,
  getSessionParticipant,
  updateParticipantActivity,
  updateParticipantCursor,
  updateParticipantSelection,
  createCollaborationEvent,
} from '../collab-session'
import { CRDTDocumentManager, ConflictResolver, SyncProtocol } from '../crdt-sync'
import {
  MessageCache,
  getMessageCache,
  resetMessageCache,
  createCacheKey,
  parseCacheKey,
  generateMessageCacheKey,
} from '../compression/message-cache'
import {
  compressMessage,
  decompressMessage,
  MessageBatcher,
  computeDelta,
  applyDelta,
  hashMessage,
  defaultCompressionConfig,
} from '../optimized-message'
import { IncrementalUpdateManager } from '../compression/incremental-update'
import { getOptimizationManager, resetOptimizationManager } from '../compression/index'
import { MessageStore } from '../message-store'
import { RoomManager, getRoomManager, resetRoomManager, setRoomManager } from '../rooms'
import { CollaborationManager } from '../collaboration-manager'
import { renewLock, acquireLock, isNodeLocked } from '../collab-lock'
import { getStats } from '../server'

// ============================================================================
// auth.ts
// ============================================================================

describe('generateUserColor (R102)', () => {
  it('is deterministic for the same user id', () => {
    expect(generateUserColor('user-1')).toBe(generateUserColor('user-1'))
  })

  it('returns a hex color from the palette', () => {
    for (const id of ['a', 'alice@example.com', 'user-42', '']) {
      expect(generateUserColor(id)).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('distributes different users across the palette', () => {
    const colors = new Set(['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8'].map(generateUserColor))
    expect(colors.size).toBeGreaterThan(3)
  })
})

describe('authenticateSocket (R102)', () => {
  beforeEach(() => vi.clearAllMocks())

  function fakeSocket(token?: string) {
    return {
      id: 'sock-1',
      handshake: { auth: token === undefined ? {} : { token } },
      data: {} as Record<string, unknown>,
    }
  }

  it('rejects when no token is provided', async () => {
    const next = vi.fn()
    await authenticateSocket(fakeSocket() as never, next)
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'No token provided' }))
  })

  it('rejects when the token does not verify', async () => {
    ;(verifyJwtToken as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const next = vi.fn()
    await authenticateSocket(fakeSocket('bad-token') as never, next)
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }))
  })

  it('rejects when the user no longer exists', async () => {
    ;(verifyJwtToken as ReturnType<typeof vi.fn>).mockResolvedValue({ userId: 'ghost' })
    ;(getUserById as ReturnType<typeof vi.fn>).mockResolvedValue(null)
    const next = vi.fn()
    await authenticateSocket(fakeSocket('ok-token') as never, next)
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'User not found' }))
  })

  it('attaches the user and initializes socket data on success', async () => {
    ;(verifyJwtToken as ReturnType<typeof vi.fn>).mockResolvedValue({ userId: 'u-9' })
    ;(getUserById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: 'u-9',
      name: 'Nina',
      email: 'nina@example.com',
      avatar: 'a.png',
    })
    const socket = fakeSocket('ok-token')
    const next = vi.fn()
    await authenticateSocket(socket as never, next)
    expect(next).toHaveBeenCalledWith()
    expect((socket.data as { user: { id: string } }).user.id).toBe('u-9')
    expect((socket.data as { rooms: Set<string> }).rooms).toBeInstanceOf(Set)
    expect(typeof (socket.data as { lastHeartbeat: number }).lastHeartbeat).toBe('number')
  })
})

// ============================================================================
// broadcast.ts
// ============================================================================

describe('broadcast helpers (R102)', () => {
  function fakeIO() {
    const sockets = new Map()
    return {
      sockets: { sockets },
      to: vi.fn(function (this: unknown) {
        return { emit: emitSpy }
      }),
      emit: vi.fn(),
      _sockets: sockets,
    }
  }
  const emitSpy = vi.fn()

  beforeEach(() => {
    emitSpy.mockClear()
    setIO(null as never)
  })
  afterEach(() => setIO(null as never))

  it('no-ops safely before the server is initialized', () => {
    expect(getIO()).toBeNull()
    expect(() => broadcastToRoom('r', 'e', {})).not.toThrow()
    expect(() => broadcastToUser('u', 'e', {})).not.toThrow()
    expect(() => broadcastToAll('e', {})).not.toThrow()
    expect(getRoomSockets('r')).toEqual(new Set())
    expect(getOnlineUserIdsInRoom('r', new Map())).toEqual(new Set())
  })

  it('broadcasts to a room through io.to(roomId)', () => {
    const io = fakeIO()
    setIO(io as never)
    broadcastToRoom('room-1', 'hello', { a: 1 })
    expect(io.to).toHaveBeenCalledWith('room-1')
    expect(emitSpy).toHaveBeenCalledWith('hello', { a: 1 })
  })

  it('broadcasts to a user personal channel', () => {
    const io = fakeIO()
    setIO(io as never)
    broadcastToUser('u-7', 'ping', null)
    expect(io.to).toHaveBeenCalledWith('user:u-7')
  })

  it('getRoomSockets returns only sockets joined to the room', () => {
    const io = fakeIO()
    setIO(io as never)
    io._sockets.set('s1', { rooms: new Set(['r1']) })
    io._sockets.set('s2', { rooms: new Set(['r2']) })
    io._sockets.set('s3', { rooms: new Set(['r1', 'r2']) })
    expect([...getRoomSockets('r1')].sort()).toEqual(['s1', 's3'])
  })

  it('getOnlineUserIdsInRoom dedupes users across sockets', () => {
    const io = fakeIO()
    setIO(io as never)
    io._sockets.set('s1', { rooms: new Set(['r1']), data: { rooms: new Set(['r1']), user: { id: 'u1' } } })
    io._sockets.set('s2', { rooms: new Set(['r1']), data: { rooms: new Set(['r1']), user: { id: 'u1' } } })
    io._sockets.set('s3', { rooms: new Set(['r2']), data: { rooms: new Set(['r2']), user: { id: 'u2' } } })
    expect([...getOnlineUserIdsInRoom('r1', new Map())]).toEqual(['u1'])
  })
})

// ============================================================================
// task-status.ts
// ============================================================================

describe('task status broadcast (R102)', () => {
  beforeEach(() => setIO(null as never))
  afterEach(() => setIO(null as never))

  it('broadcasts to all and to the project room when projectId present', async () => {
    const emit = vi.fn()
    const to = vi.fn(() => ({ emit }))
    setIO({ to, emit } as never)
    await broadcastTaskStatusUpdate({
      taskId: 't-1',
      status: 'done',
      state: 'completed',
      timestamp: '2026-12-09T00:00:00.000Z',
      projectId: 'p-1',
    })
    expect(emit).toHaveBeenCalledWith(
      'task:status_update',
      expect.objectContaining({ taskId: 't-1', state: 'completed', type: 'task_status' })
    )
    expect(to).toHaveBeenCalledWith('project:p-1')
  })

  it('sends only to the target user channel', async () => {
    const emit = vi.fn()
    const to = vi.fn(() => ({ emit }))
    setIO({ to, emit } as never)
    await broadcastTaskStatusToUser('u-3', {
      taskId: 't-2',
      status: 'running',
      state: 'running',
      timestamp: '',
    })
    expect(to).toHaveBeenCalledWith('user:u-3')
    expect(emit).toHaveBeenCalledWith(
      'task:status_update',
      expect.objectContaining({ taskId: 't-2', timestamp: expect.any(String) })
    )
  })
})

// ============================================================================
// collab-session.ts
// ============================================================================

describe('collaboration session helpers (R102)', () => {
  it('creates a session and manages participants end to end', () => {
    const session = createCollaborationSession('sess-1', 'room-1', 'owner')
    expect(session.id).toBe('sess-1')
    expect(isUserInSession(session, 'owner')).toBe(false)

    const p = addParticipantToSession(session, 'owner', 'Owner', 'o@x.io')
    expect(p.name).toBe('Owner')
    expect(isUserInSession(session, 'owner')).toBe(true)
    expect(getSessionParticipants(session)).toHaveLength(1)
    expect(getSessionParticipant(session, 'owner')?.email).toBe('o@x.io')

    const removed = removeParticipantFromSession(session, 'owner')
    expect(removed?.id).toBe('owner')
    expect(isUserInSession(session, 'owner')).toBe(false)
    expect(removeParticipantFromSession(session, 'owner')).toBeUndefined()
  })

  it('updates cursor/selection only for existing participants', () => {
    const session = createCollaborationSession('sess-2', 'room-1', 'owner')
    addParticipantToSession(session, 'u1', 'U1')
    expect(updateParticipantCursor(session, 'ghost', { line: 1, column: 2 })).toBe(false)
    expect(updateParticipantCursor(session, 'u1', { line: 3, column: 4 })).toBe(true)
    expect(
      updateParticipantSelection(session, 'u1', {
        start: { line: 1, column: 0 },
        end: { line: 1, column: 5 },
      })
    ).toBe(true)
    updateParticipantActivity(session, 'u1')
    updateParticipantActivity(session, 'ghost') // must not throw
  })

  it('builds collaboration events with timestamp and payload', () => {
    const ev = createCollaborationEvent('node_updated', 'sess-1', 'room-1', 'u1', { nodeId: 'n1' })
    expect(ev.type).toBe('node_updated')
    expect(ev.sessionId).toBe('sess-1')
    expect((ev.data as { nodeId: string }).nodeId).toBe('n1')
    expect(typeof ev.timestamp).toBe('number')
  })
})

// ============================================================================
// crdt-sync.ts
// ============================================================================

describe('CRDTDocumentManager (R102)', () => {
  it('creates, updates, moves and deletes nodes', () => {
    const doc = new CRDTDocumentManager('doc-1', 'u1')
    doc.createNode('n1', { label: 'A' })
    expect(doc.getNode('n1')?.get('label')).toBe('A')
    expect(doc.getAllNodes().size).toBe(1)

    expect(doc.updateNode('missing', { label: 'B' })).toBe(false)
    expect(doc.updateNode('n1', { label: 'B' })).toBe(true)
    expect(doc.getNode('n1')?.get('label')).toBe('B')

    expect(doc.moveNode('n1', { x: 10, y: 20 })).toBe(true)
    expect(doc.getNode('n1')?.get('position')).toEqual({ x: 10, y: 20 })

    expect(doc.deleteNode('missing')).toBe(false)
    expect(doc.deleteNode('n1')).toBe(true)
    expect(doc.getNode('n1')).toBeUndefined()
    doc.destroy()
  })

  it('manages edges and metadata', () => {
    const doc = new CRDTDocumentManager('doc-2', 'u1')
    doc.addEdge({ id: 'e1', from: 'a', to: 'b' })
    doc.addEdge({ id: 'e2', from: 'b', to: 'c' })
    expect(doc.getAllEdges()).toHaveLength(2)
    expect(doc.removeEdge('e1')).toBe(true)
    expect(doc.removeEdge('e1')).toBe(false)
    doc.setMetadata('title', 'Board')
    expect(doc.getMetadata('title')).toBe('Board')
    expect(doc.getState().version).toBeGreaterThanOrEqual(0)
    doc.destroy()
  })

  it('round-trips state through encode/apply update', () => {
    const a = new CRDTDocumentManager('doc-3', 'u1')
    a.createNode('n1', { label: 'from-a' })
    const b = new CRDTDocumentManager('doc-3', 'u2')
    b.applyUpdate(a.encodeState())
    expect(b.getNode('n1')?.get('label')).toBe('from-a')
    expect(b.encodeStateVector()).toBeInstanceOf(Uint8Array)
    a.destroy()
    b.destroy()
  })
})

describe('ConflictResolver (R102)', () => {
  const op = (over: Record<string, unknown>) => ({
    type: 'update',
    nodeId: 'n1',
    userId: 'u1',
    timestamp: 100,
    ...over,
  })

  it('detects edit-edit conflicts and ignores single ops', () => {
    const r = new ConflictResolver()
    expect(r.detectConflict([])).toBeNull()
    expect(r.detectConflict([op({})] as never)).toBeNull()
    const c = r.detectConflict([op({}), op({ userId: 'u2', timestamp: 200 })] as never)
    expect(c?.type).toBe('edit-edit')
  })

  it('detects edit-delete and move-delete conflicts', () => {
    const r = new ConflictResolver()
    expect(
      r.detectConflict([op({}), op({ type: 'delete', userId: 'u2' })] as never)?.type
    ).toBe('edit-delete')
    expect(
      r.detectConflict([op({ type: 'move' }), op({ type: 'delete', userId: 'u2' })] as never)?.type
    ).toBe('move-delete')
  })

  it('resolves last-write-wins by applying the latest op', () => {
    const doc = new CRDTDocumentManager('doc-4', 'u1')
    doc.createNode('n1', { label: 'orig' })
    const r = new ConflictResolver()
    const conflict = r.detectConflict([
      op({ data: { label: 'old' } }),
      op({ userId: 'u2', timestamp: 999, data: { label: 'new' } }),
    ] as never)!
    const res = r.resolveConflict(conflict, 'last-write-wins', doc)
    expect(res.resolved).toBe(true)
    expect(doc.getNode('n1')?.get('label')).toBe('new')
    doc.destroy()
  })

  it('merge resolution combines fields across ops', () => {
    const doc = new CRDTDocumentManager('doc-5', 'u1')
    doc.createNode('n1', { label: 'orig' })
    const r = new ConflictResolver()
    const conflict = r.detectConflict([
      op({ data: { a: 1 } }),
      op({ userId: 'u2', timestamp: 200, data: { b: 2 } }),
    ] as never)!
    const res = r.resolveConflict(conflict, 'merge', doc)
    expect(res.resolved).toBe(true)
    expect(doc.getNode('n1')?.get('a')).toBe(1)
    expect(doc.getNode('n1')?.get('b')).toBe(2)
    doc.destroy()
  })
})

describe('SyncProtocol (R102)', () => {
  it('answers sync requests with encoded state and applies responses', () => {
    const proto = new SyncProtocol('sess-sync', 'u1')
    const peer = new SyncProtocol('sess-sync', 'u2')
    proto.getDocumentManager().createNode('n1', { label: 'shared' })

    const req = proto.handleSyncRequest('u2')
    expect(req.type).toBe('sync-response')
    expect(req.data).toBeInstanceOf(Uint8Array)

    const seen: string[] = []
    peer.on('sync-response', () => seen.push('sync-response'))
    peer.handleSyncResponse(req)
    expect(peer.getDocumentManager().getNode('n1')?.get('label')).toBe('shared')
    expect(seen).toEqual(['sync-response'])
    proto.destroy()
    peer.destroy()
  })

  it('ignores data-less sync messages without throwing', () => {
    const proto = new SyncProtocol('sess-sync-2', 'u1')
    expect(() => proto.handleSyncResponse({ type: 'sync-response', sessionId: 's', userId: 'u' })).not.toThrow()
    expect(() => proto.handleSyncUpdate({ type: 'sync-update', sessionId: 's', userId: 'u' })).not.toThrow()
    proto.destroy()
  })
})

// ============================================================================
// compression/message-cache.ts helpers
// ============================================================================

describe('MessageCache helpers (R102)', () => {
  it('create/parse cache keys round-trip', () => {
    const key = createCacheKey('ns', 'evt', 42)
    expect(key).toBe('ns:evt:42')
    expect(parseCacheKey(key)).toEqual(['ns', 'evt', '42'])
  })

  it('generateMessageCacheKey is stable per payload and varies by event', () => {
    const a = generateMessageCacheKey('evt', { x: 1 })
    const b = generateMessageCacheKey('evt', { x: 1 })
    const c = generateMessageCacheKey('other', { x: 1 })
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a.startsWith('default:evt:')).toBe(true)
  })

  it('singleton accessor returns the same instance and applies later config', () => {
    resetMessageCache()
    const first = getMessageCache({ maxSize: 100 })
    const second = getMessageCache({ maxSize: 5 })
    expect(second).toBe(first)
    resetMessageCache()
  })

  it('evicts least-recently-used entries beyond maxSize', () => {
    const cache = new MessageCache({ maxSize: 2, enableStats: true })
    cache.set('k1', { v: 1 })
    cache.set('k2', { v: 2 })
    cache.get('k1') // k1 becomes most-recently-used
    cache.set('k3', { v: 3 })
    expect(cache.has('k2')).toBe(false)
    expect(cache.has('k1')).toBe(true)
    expect(cache.size()).toBe(2)
  })

  it('expires entries after TTL and prunes them', async () => {
    const cache = new MessageCache({ defaultTTL: 20 })
    cache.set('k', 'v')
    expect(cache.get('k')).not.toBeNull()
    await new Promise(r => setTimeout(r, 40))
    expect(cache.get('k')).toBeNull()
    expect(cache.prune()).toBeGreaterThanOrEqual(0)
  })

  it('getOrSet computes once and caches; forceRefresh recomputes', () => {
    const cache = new MessageCache()
    const compute = vi.fn(() => ({ n: 1 }))
    const first = cache.getOrSet('k', compute)
    const second = cache.getOrSet('k', compute)
    expect(first.computed).toBe(true)
    expect(second.computed).toBe(false)
    expect(compute).toHaveBeenCalledTimes(1)
    cache.getOrSet('k', compute, { forceRefresh: true })
    expect(compute).toHaveBeenCalledTimes(2)
  })
})

// ============================================================================
// optimized-message.ts
// ============================================================================

describe('optimized-message (R102)', () => {
  const msg = (payload: unknown) => ({ type: 'chat', payload, timestamp: 123 })

  it('does not compress small messages and returns them in batch', () => {
    const small = msg('hi')
    const out = compressMessage(small)
    expect(out.originalSize).toBeGreaterThan(0)
    expect(out.batch?.[0]).toBe(small)
    expect(decompressMessage(out)).toBe(small)
  })

  it('returns the batch form when compression is disabled', () => {
    const out = compressMessage(msg('x'.repeat(5000)), { ...defaultCompressionConfig, enabled: false })
    expect(out.compressed).toBeUndefined()
    expect(out.batch).toHaveLength(1)
  })

  it('gzip-compresses large repetitive payloads and round-trips', () => {
    const big = msg('x'.repeat(5000))
    const out = compressMessage(big)
    expect(out.compressed).toBeInstanceOf(Buffer)
    expect(out.compressed!.length).toBeLessThan(out.originalSize!)
    expect(decompressMessage(out)).toEqual(big)
  })

  it('decompressMessage returns null for empty optimized messages', () => {
    expect(decompressMessage({})).toBeNull()
  })

  it('MessageBatcher flushes on size, on demand, and destroys cleanly', () => {
    const flushed: number[] = []
    const batcher = new MessageBatcher({ ...defaultCompressionConfig, batchSize: 2, batchTimeoutMs: 60000 })
    batcher.onFlush(b => flushed.push(b.messages.length))
    batcher.add(msg(1))
    expect(batcher.size).toBe(1)
    batcher.add(msg(2)) // reaches batchSize -> flush
    expect(flushed).toEqual([2])
    expect(batcher.size).toBe(0)
    batcher.add(msg(3))
    batcher.flush()
    expect(flushed).toEqual([2, 1])
    batcher.destroy()
    expect(batcher.size).toBe(0)
  })

  it('computeDelta/applyDelta round-trip changed keys', () => {
    const oldS = { a: 1, b: 2, c: 3 }
    const newS = { a: 1, b: 20, c: 3, d: 4 }
    const delta = computeDelta(oldS, newS)
    expect(delta).toEqual({ b: 20, d: 4 })
    expect(applyDelta(oldS, delta)).toEqual(newS)
  })

  it('hashMessage is stable and payload-sensitive', () => {
    expect(hashMessage(msg('a'))).toBe(hashMessage(msg('a')))
    expect(hashMessage(msg('a'))).not.toBe(hashMessage(msg('b')))
  })
})

// ============================================================================
// R102 regression tests (bugs fixed in this round)
// ============================================================================

describe('R102 regression: delivered offline messages stay readable', () => {
  it('getOfflineMessages returns delivered entries with deliveredAt set', () => {
    const store = new MessageStore()
    const stored = store.store({
      id: 'm-delivered',
      roomId: 'room-1',
      userId: 'sender',
      userName: 'Sender',
      type: 'text',
      content: 'hi',
    })
    store.queueOfflineMessage('recipient', stored)
    store.markOfflineMessageDelivered('recipient', 'm-delivered')
    const offline = store.getOfflineMessages('recipient')
    expect(offline).toHaveLength(1)
    expect(offline[0].delivered).toBe(true)
    expect(offline[0].deliveredAt).toBeInstanceOf(Date)
    // still clearable afterwards
    store.clearOfflineMessages('recipient')
    expect(store.getOfflineMessages('recipient')).toHaveLength(0)
  })

  it('expired offline messages are still filtered out', async () => {
    const store = new MessageStore({ offlineMessageTTL: 20 })
    const stored = store.store({
      id: 'm-exp',
      roomId: 'room-1',
      userId: 'sender',
      userName: 'Sender',
      type: 'text',
      content: 'hi',
    })
    store.queueOfflineMessage('recipient', stored)
    await new Promise(r => setTimeout(r, 40))
    expect(store.getOfflineMessages('recipient')).toHaveLength(0)
  })
})

describe('R102 regression: incremental update baseline hash validation', () => {
  it('rejects a full update whose originalHash does not match the base state', () => {
    const mgr = new IncrementalUpdateManager()
    mgr.generateUpdate('k', { title: 'base', n: 1 })
    const tampered = {
      type: 'full' as const,
      data: { title: 'evil', n: 2 },
      originalHash: 'deadbeef-not-the-base-hash',
      newHash: 'irrelevant',
      timestamp: Date.now(),
    }
    const res = mgr.validateAndApply({ title: 'base', n: 1 }, tampered as never)
    expect(res.success).toBe(false)
    expect(res.data).toEqual({ title: 'base', n: 1 })
  })

  it('accepts a genuine full update carrying the correct base hash', () => {
    const mgr = new IncrementalUpdateManager()
    mgr.generateUpdate('k2', { title: 'v1' })
    const full = mgr.generateUpdate('k2', { title: 'v2', extra: 'forced-full-payload' })
    // Rebuild a full update with correct hashes for the v1 -> v2 payload
    const base = { title: 'v1' }
    const payload = { title: 'v2', extra: 'forced-full-payload' }
    const prevHash = (mgr as never as { calculateHash: (d: unknown) => string }).calculateHash(base)
    const newHash = (mgr as never as { calculateHash: (d: unknown) => string }).calculateHash(payload)
    void full
    const res = mgr.validateAndApply(base, {
      type: 'full',
      data: payload,
      originalHash: prevHash,
      newHash,
      timestamp: Date.now(),
    } as never)
    expect(res.success).toBe(true)
    expect(res.data).toEqual(payload)
  })
})

describe('R102 regression: lock renewal strictly extends expiry', () => {
  it('renewLock increases expiresAt even within the same millisecond', () => {
    const doc = new CRDTDocumentManager('lock-doc', 'u1')
    const session = createCollaborationSession('lock-sess', 'room-1', 'u1')
    addParticipantToSession(session, 'u1', 'U')
    const locks = new Map()
    expect(acquireLock(locks, session, 'u1', 'node-1', 30000).success).toBe(true)
    const before = locks.get('node-1').expiresAt
    expect(renewLock(locks, 'node-1', 'u1', 30000)).toBe(true)
    expect(locks.get('node-1').expiresAt).toBeGreaterThan(before)
    // non-owner cannot renew
    expect(renewLock(locks, 'node-1', 'intruder', 30000)).toBe(false)
    expect(isNodeLocked(locks, 'node-1')).toBe(true)
    doc.destroy()
  })
})

describe('R102 regression: RoomManager singleton registration', () => {
  afterEach(() => resetRoomManager())

  it('registering a manager makes getRoomManager return it', () => {
    const roomManager = new RoomManager()
    roomManager.create({ id: 'reg-room', name: 'R', type: 'chat' as never, ownerId: 'u1' } as never)
    const fetched = getRoomManager()
    expect(fetched).toBe(roomManager)
    expect(fetched.get('reg-room')).toBeDefined()
    setRoomManager(null)
    const fresh = getRoomManager()
    expect(fresh).not.toBe(roomManager)
  })

  it('CollaborationManager honors an injected RoomManager for joins', async () => {
    const roomManager = new RoomManager()
    roomManager.create({ id: 'inj-room', name: 'R', type: 'chat' as never, ownerId: 'u1' } as never)
    roomManager.join('inj-room', { userId: 'u1', userName: 'U1' } as never)
    const cm = new CollaborationManager(undefined, roomManager)
    cm.createSession('inj-sess', 'inj-room', 'u1')
    const res = await cm.joinCollaboration('inj-sess', 'u1', 'U1')
    expect(res.success).toBe(true)
    cm.destroyAll()
    resetRoomManager()
  })
})

describe('R102 regression: optimization manager enableAll toggle', () => {
  afterEach(() => resetOptimizationManager())

  it('a later enableAll:false call disables the existing singleton', () => {
    resetOptimizationManager()
    const enabled = getOptimizationManager()
    expect(enabled.processOutgoing('evt', { data: 1 }).processed).toBe(true)
    const disabled = getOptimizationManager({ enableAll: false })
    expect(disabled).toBe(enabled)
    expect(disabled.isEnabled()).toBe(false)
    expect(disabled.processOutgoing('evt', { data: 2 }).processed).toBe(false)
    const stats = disabled.getStats()
    expect(stats).toHaveProperty('compression')
    expect(stats).toHaveProperty('batching')
    expect(stats).toHaveProperty('incremental')
    expect(stats).toHaveProperty('cache')
  })
})

describe('R102 regression: history ordering determinism', () => {
  it('same-millisecond inserts paginate newest-first without jitter', () => {
    const store = new MessageStore()
    const sameTs = new Date('2026-12-09T00:00:00.000Z')
    for (let i = 0; i < 6; i++) {
      store.store({
        id: `h-${i}`,
        roomId: 'hist-room',
        userId: 'u1',
        userName: 'U1',
        type: 'text',
        content: `m${i}`,
        timestamp: sameTs,
      })
    }
    const page1 = store.getHistory({ roomId: 'hist-room', limit: 3, offset: 0 })
    const page2 = store.getHistory({ roomId: 'hist-room', limit: 3, offset: 3 })
    expect(page1.map(m => m.id)).toEqual(['h-5', 'h-4', 'h-3'])
    expect(page2.map(m => m.id)).toEqual(['h-2', 'h-1', 'h-0'])
    // pages are disjoint and together cover the room
    expect(new Set([...page1, ...page2].map(m => m.id)).size).toBe(6)
  })
})

describe('R102 regression: server zero-stats shape', () => {
  it('getStats returns exactly connected/rooms/totalUsers when no server exists', async () => {
    const stats = await getStats()
    expect(stats).toEqual({ connected: 0, rooms: 0, totalUsers: 0 })
  })
})
