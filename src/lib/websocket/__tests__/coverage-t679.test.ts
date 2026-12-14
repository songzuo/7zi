/**
 * T679 — websocket coverage additions (new file; existing tests untouched).
 * Covers collab-lock lifecycle, collab-session participants, broadcast/task-status
 * edges, message handlers routing, CompressionManager and IncrementalUpdateManager
 * boundaries. Only external boundaries (socket.io server, timers) are stubbed;
 * all logic under test is the real production implementation.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  acquireLock, releaseLock, renewLock, getLockInfo, getAllLocksInfo,
  isNodeLocked, isNodeLockedByUser, getUserLocks, cleanupExpiredLocks,
  cleanupSessionLocks, releaseAllUserLocks,
} from '../collab-lock'
import {
  createCollaborationSession, addParticipantToSession, removeParticipantFromSession,
  isUserInSession, getSessionParticipants, getSessionParticipant,
  updateParticipantActivity, updateParticipantCursor, updateParticipantSelection,
  getRoomParticipantInfo, createCollaborationEvent,
} from '../collab-session'
import { RoomManager } from '../rooms'
import type { CollaborationSession, CollaborationParticipant, EditLock } from '../collab-types'

function makeSessionWith(ids: string[]): CollaborationSession {
  const s = createCollaborationSession('sess-t679', 'room-t679', ids[0])
  for (const id of ids) addParticipantToSession(s, id, `Name-${id}`, `${id}@x.io`)
  return s
}
function wrap(s: CollaborationSession) {
  return {
    locks: new Map<string, EditLock>(),
    sessions: new Map<string, CollaborationSession>([[s.id, s]]),
    s,
  }
}

/** 取锁；锁必然存在（用例已先 acquireLock），但 TS 不知道。 */
function lockOf(locks: Map<string, EditLock>, nodeId: string): EditLock {
  const l = locks.get(nodeId)
  if (!l) throw new Error(`lock ${nodeId} not found`)
  return l
}

/** 取参与者；参与者必然存在（用例已先 addParticipantToSession），但 TS 不知道。 */
function participantOf(s: CollaborationSession, id: string): CollaborationParticipant {
  const p = s.participants.get(id)
  if (!p) throw new Error(`participant ${id} not found`)
  return p
}

// ---------- collab-lock ----------
describe('collab-lock (T679)', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('acquire succeeds, marks participant lockedNodes and stores name/expiry', () => {
    vi.setSystemTime(1000)
    const s = makeSessionWith(['u1', 'u2']); const { locks } = wrap(s)
    expect(acquireLock(locks, s, 'u1', 'n1', 5000)).toEqual({ success: true })
    expect(participantOf(s, 'u1').lockedNodes.has('n1')).toBe(true)
    expect(lockOf(locks, 'n1')).toMatchObject({ userId: 'u1', userName: 'Name-u1', expiresAt: 6000 })
  })
  it('acquire denied while held by another user with explicit error', () => {
    const s = makeSessionWith(['u1', 'u2']); const { locks } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 5000)
    expect(acquireLock(locks, s, 'u2', 'n1', 5000)).toEqual({ success: false, error: 'Node is locked by another user' })
  })
  it('same-user re-acquire renews expiry instead of duplicating', () => {
    vi.setSystemTime(1000)
    const s = makeSessionWith(['u1']); const { locks } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 1000)
    vi.setSystemTime(1500)
    expect(acquireLock(locks, s, 'u1', 'n1', 1000).success).toBe(true)
    expect(lockOf(locks, 'n1').expiresAt).toBe(2500)
    expect(locks.size).toBe(1)
  })
  it('expired lock can be taken over by another user', () => {
    vi.setSystemTime(1000)
    const s = makeSessionWith(['u1', 'u2']); const { locks } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 1000)
    vi.setSystemTime(2001)
    expect(acquireLock(locks, s, 'u2', 'n1', 1000).success).toBe(true)
    expect(lockOf(locks, 'n1').userId).toBe('u2')
  })
  it('acquire by non-participant fails with User not in session', () => {
    const s = makeSessionWith(['u1']); const { locks } = wrap(s)
    expect(acquireLock(locks, s, 'ghost', 'n1', 1000)).toEqual({ success: false, error: 'User not in session' })
    expect(locks.size).toBe(0)
  })
  it('releaseLock: only owner, missing node false, clears participant state', () => {
    const s = makeSessionWith(['u1', 'u2']); const { locks, sessions } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 5000)
    expect(releaseLock(locks, sessions, 'n1', 'u2')).toBe(false)
    expect(locks.has('n1')).toBe(true)
    expect(releaseLock(locks, sessions, 'missing', 'u1')).toBe(false)
    expect(releaseLock(locks, sessions, 'n1', 'u1')).toBe(true)
    expect(participantOf(s, 'u1').lockedNodes.has('n1')).toBe(false)
  })
  it('renewLock strictly extends expiry even within same millisecond', () => {
    vi.setSystemTime(1000)
    const s = makeSessionWith(['u1', 'u2']); const { locks } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 1000)
    expect(renewLock(locks, 'n1', 'u1', 1000)).toBe(true)
    expect(lockOf(locks, 'n1').expiresAt).toBeGreaterThan(2000)
    expect(renewLock(locks, 'n1', 'u2', 1000)).toBe(false)
    expect(renewLock(locks, 'nope', 'u1', 1000)).toBe(false)
  })
  it('isNodeLocked / isNodeLockedByUser respect expiry and owner', () => {
    vi.setSystemTime(1000)
    const s = makeSessionWith(['u1']); const { locks } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 1000)
    expect(isNodeLocked(locks, 'n1')).toBe(true)
    expect(isNodeLockedByUser(locks, 'n1', 'u1')).toBe(true)
    expect(isNodeLockedByUser(locks, 'n1', 'u2')).toBe(false)
    vi.setSystemTime(5000)
    expect(isNodeLocked(locks, 'n1')).toBe(false)
    expect(isNodeLocked(locks, 'missing')).toBe(false)
  })
  it('getAllLocksInfo and getUserLocks filter correctly', () => {
    const s = makeSessionWith(['u1', 'u2']); const { locks, sessions } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 5000); acquireLock(locks, s, 'u1', 'n2', 5000); acquireLock(locks, s, 'u2', 'n3', 5000)
    expect(getAllLocksInfo(locks)).toHaveLength(3)
    expect(getUserLocks(locks, sessions, 'u1').map(l => l.nodeId).sort()).toEqual(['n1', 'n2'])
    expect(getUserLocks(locks, sessions, 'ghost')).toEqual([])
  })
  it('cleanupExpiredLocks removes only expired, emits lock_expired, clears participant nodes', () => {
    vi.setSystemTime(1000)
    const s = makeSessionWith(['u1', 'u2']); const { locks, sessions } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 1000); acquireLock(locks, s, 'u2', 'n2', 10000)
    vi.setSystemTime(3000)
    const { cleaned, events } = cleanupExpiredLocks(locks, sessions)
    expect(cleaned.map(l => l.nodeId)).toEqual(['n1'])
    expect(events).toHaveLength(1); expect(events[0]).toMatchObject({ type: 'lock_expired', userId: 'u1' })
    expect(participantOf(s, 'u1').lockedNodes.has('n1')).toBe(false)
    expect(locks.has('n2')).toBe(true)
  })
  it('cleanupSessionLocks runs only for existing session participants; unknown session no-op', () => {
    const s = makeSessionWith(['u1']); const { locks, sessions } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 5000)
    locks.set('nX', { nodeId: 'nX', userId: 'outsider', userName: 'X', lockedAt: 0, expiresAt: Date.now() + 9999 })
    cleanupSessionLocks(locks, sessions, 'no-such-session')
    expect(locks.size).toBe(2)
    cleanupSessionLocks(locks, sessions, s.id)
    expect(locks.has('n1')).toBe(false); expect(locks.has('nX')).toBe(true)
  })
  it('releaseAllUserLocks returns released ids and clears participant state', () => {
    const s = makeSessionWith(['u1', 'u2']); const { locks, sessions } = wrap(s)
    acquireLock(locks, s, 'u1', 'n1', 5000); acquireLock(locks, s, 'u1', 'n2', 5000); acquireLock(locks, s, 'u2', 'n3', 5000)
    expect(releaseAllUserLocks(locks, sessions, 'u1').sort()).toEqual(['n1', 'n2'])
    expect(participantOf(s, 'u1').lockedNodes.size).toBe(0)
    expect(getUserLocks(locks, sessions, 'u2')).toHaveLength(1)
    expect(releaseAllUserLocks(locks, sessions, 'ghost')).toEqual([])
  })
})

// ---------- collab-session ----------
describe('collab-session (T679)', () => {
  it('create session wires docManager/syncProtocol and empty participants', () => {
    const s = createCollaborationSession('s1', 'r1', 'owner')
    expect(s).toMatchObject({ id: 's1', roomId: 'r1' })
    expect(s.participants.size).toBe(0)
    expect(s.docManager).toBeDefined(); expect(s.syncProtocol).toBeDefined()
    expect(s.createdAt).toBeInstanceOf(Date)
  })
  it('addParticipant defaults color #888888, honors room participant color, updates lastActivity', () => {
    const s = createCollaborationSession('s1', 'r1', 'o')
    const p = addParticipantToSession(s, 'u1', 'Alice', 'a@x.io', 'av')
    expect(p).toMatchObject({ id: 'u1', name: 'Alice', color: '#888888', isTyping: false })
    expect(p.lockedNodes).toBeInstanceOf(Set)
    const p2 = addParticipantToSession(s, 'u2', 'Bob', undefined, undefined, { color: '#123456' } as any)
    expect(p2.color).toBe('#123456')
    expect(isUserInSession(s, 'u1')).toBe(true); expect(isUserInSession(s, 'zz')).toBe(false)
  })
  it('removeParticipant returns removed or undefined and shrinks map', () => {
    const s = makeSessionWith(['u1', 'u2'])
    expect(removeParticipantFromSession(s, 'ghost')).toBeUndefined()
    const removed = removeParticipantFromSession(s, 'u1')
    expect(removed?.id).toBe('u1'); expect(s.participants.size).toBe(1)
  })
  it('getSessionParticipants/Participant reflect membership', () => {
    const s = makeSessionWith(['u1', 'u2'])
    expect(getSessionParticipants(s).map(p => p.id).sort()).toEqual(['u1', 'u2'])
    expect(getSessionParticipant(s, 'u2')?.name).toBe('Name-u2')
    expect(getSessionParticipant(s, 'no')).toBeUndefined()
  })
  it('updateParticipantActivity refreshes known participant, ignores unknown', () => {
    const s = makeSessionWith(['u1'])
    const p = participantOf(s, 'u1'); const old = p.lastActivity
    p.lastActivity = new Date(0)
    updateParticipantActivity(s, 'u1')
    expect(p.lastActivity.getTime()).toBeGreaterThan(old.getTime() - 1000)
    expect(() => updateParticipantActivity(s, 'ghost')).not.toThrow()
  })
  it('updateParticipantCursor/Selection set values for known, false for unknown', () => {
    const s = makeSessionWith(['u1'])
    expect(updateParticipantCursor(s, 'u1', { line: 1, column: 2 })).toBe(true)
    expect(participantOf(s, 'u1').cursor).toEqual({ line: 1, column: 2 })
    expect(updateParticipantCursor(s, 'ghost', { line: 0, column: 0 })).toBe(false)
    const sel = { start: { line: 0, column: 0 }, end: { line: 2, column: 4 } }
    expect(updateParticipantSelection(s, 'u1', sel)).toBe(true)
    expect(participantOf(s, 'u1').selection).toEqual(sel)
    expect(updateParticipantSelection(s, 'ghost', sel)).toBe(false)
  })
  it('getRoomParticipantInfo uses supplied RoomManager instance (no singleton leak)', () => {
    const rm = new RoomManager()
    const room: any = rm.create({ id: 'room-x', name: 'X', type: 'doc', ownerId: 'owner-1' } as any)
    rm.join('room-x', { userId: 'u9', userName: 'Nine' })
    const { room: found, participant } = getRoomParticipantInfo('room-x', 'u9', rm as any)
    expect(found?.id).toBe('room-x'); expect(participant?.id).toBe('u9')
    const missing = getRoomParticipantInfo('no-room', 'u9', rm as any)
    expect(missing.room).toBeUndefined(); expect(missing.participant).toBeUndefined()
  })
  it('createCollaborationEvent stamps type/session/room/user/data/timestamp', () => {
    vi.useFakeTimers(); vi.setSystemTime(4242)
    const ev = createCollaborationEvent('user_joined', 's1', 'r1', 'u1', { k: 1 })
    expect(ev).toEqual({ type: 'user_joined', sessionId: 's1', roomId: 'r1', userId: 'u1', data: { k: 1 }, timestamp: 4242 })
    expect(createCollaborationEvent('lock_expired', 's', 'r')).toMatchObject({ userId: undefined, data: undefined })
    vi.useRealTimers()
  })
})

// ---------- broadcast + task-status ----------
describe('broadcast edges (T679)', () => {
  afterEach(async () => { const b = await import('../broadcast'); b.setIO(null as any) })
  it('null IO: emit helpers no-throw, room sockets empty, online ids empty', async () => {
    const b = await import('../broadcast'); b.setIO(null as any)
    expect(b.getIO()).toBeNull()
    expect(() => b.broadcastToRoom('r', 'e', {})).not.toThrow()
    expect(() => b.broadcastToAll('e', {})).not.toThrow()
    expect(b.getRoomSockets('r')).toEqual(new Set())
    expect(b.getOnlineUserIdsInRoom('r', new Map())).toEqual(new Set())
  })
  it('with io: to(room)/to(user:x)/emit called with exact channels', async () => {
    const b = await import('../broadcast')
    const toEmit = vi.fn(); const emit = vi.fn()
    b.setIO({ to: vi.fn(() => ({ emit: toEmit })), emit, sockets: { sockets: new Map() } } as any)
    b.broadcastToRoom('room-9', 'ev', { a: 1 })
    expect(toEmit).toHaveBeenCalledWith('ev', { a: 1 })
    const to = (b.getIO() as any).to
    expect(to).toHaveBeenCalledWith('room-9')
    b.broadcastToUser('u-3', 'dm', null)
    expect(to).toHaveBeenLastCalledWith('user:u-3')
    b.broadcastToAll('all-ev', 42)
    expect(emit).toHaveBeenCalledWith('all-ev', 42)
  })
  it('getRoomSockets collects only sockets in room; getOnlineUserIds dedupes & requires rooms.has + user', async () => {
    const b = await import('../broadcast')
    const mk = (id: string, rooms: string[], userId?: string): [string, { rooms: Set<string>; data: { rooms: Set<string>; user: { id: string } | undefined } }] =>
      [id, { rooms: new Set(rooms), data: { rooms: new Set(rooms), user: userId ? { id: userId } : undefined } }]
    const map = new Map<string, { rooms: Set<string>; data: { rooms: Set<string>; user: { id: string } | undefined } }>(
      [mk('s1', ['r1'], 'u1'), mk('s2', ['r1'], 'u1'), mk('s3', ['r2'], 'u2'), mk('s4', ['r1'])]
    )
    b.setIO({ sockets: { sockets: map } } as any)
    expect([...b.getRoomSockets('r1')].sort()).toEqual(['s1', 's2', 's4'])
    expect([...b.getOnlineUserIdsInRoom('r1', new Map())]).toEqual(['u1'])
    expect([...b.getOnlineUserIdsInRoom('r2', new Map())]).toEqual(['u2'])
  })
  it('task-status: without projectId only broadcastToAll; with projectId also room project:x, message shape + generated id', async () => {
    const b = await import('../broadcast')
    const toEmit = vi.fn(); const emit = vi.fn()
    b.setIO({ to: vi.fn(() => ({ emit: toEmit })), emit, sockets: { sockets: new Map() } } as any)
    const { broadcastTaskStatusUpdate } = await import('../task-status')
    const uuidSpy = vi.spyOn(crypto, 'randomUUID').mockReturnValue('fixed-uuid-1' as any)
    await broadcastTaskStatusUpdate({ taskId: 't1', status: 'done', state: 'completed', timestamp: '2026-01-01T00:00:00.000Z', userId: 'u1' })
    expect(emit).toHaveBeenCalledWith('task:status_update', expect.objectContaining({ id: 'fixed-uuid-1', type: 'task_status', taskId: 't1', state: 'completed', userId: 'u1' }))
    expect(toEmit).not.toHaveBeenCalled()
    emit.mockClear()
    await broadcastTaskStatusUpdate({ taskId: 't2', status: 'run', state: 'running', timestamp: '', projectId: 'p7' })
    expect(emit).toHaveBeenCalledTimes(1)
    expect((b.getIO() as any).to).toHaveBeenCalledWith('project:p7')
    expect(toEmit).toHaveBeenCalledWith('task:status_update', expect.objectContaining({ taskId: 't2', projectId: 'p7' }))
    // empty timestamp falls back to now ISO
    const sentMsg = emit.mock.calls[0][1]
    expect(sentMsg.timestamp).not.toBe('')
    expect(() => new Date(sentMsg.timestamp).toISOString()).not.toThrow()
    uuidSpy.mockRestore()
  })
  it('task-status to specific user routes to user:<id> channel only', async () => {
    const b = await import('../broadcast')
    const toEmit = vi.fn(); const emit = vi.fn()
    b.setIO({ to: vi.fn(() => ({ emit: toEmit })), emit, sockets: { sockets: new Map() } } as any)
    const { broadcastTaskStatusToUser } = await import('../task-status')
    await broadcastTaskStatusToUser('u-target', { taskId: 't9', status: 's', state: 'submitted', timestamp: '2026-01-01T00:00:00.000Z' })
    expect((b.getIO() as any).to).toHaveBeenCalledWith('user:u-target')
    expect(toEmit).toHaveBeenCalledWith('task:status_update', expect.objectContaining({ taskId: 't9' }))
    expect(emit).not.toHaveBeenCalled()
  })
})

// ---------- CompressionManager ----------
describe('CompressionManager (T679)', () => {
  it('small payload returns raw Buffer, stats count total but not compressed', async () => {
    const { CompressionManager } = await import('../compression/compression-manager')
    const m = new CompressionManager({ enableStats: true })
    const r: any = m.compress('tiny')
    expect(Buffer.isBuffer(r)).toBe(true); expect(r.toString()).toBe('tiny')
    expect(m.getStats().totalMessages).toBe(1); expect(m.getStats().compressedMessages).toBe(0)
  })
  it('large repetitive payload compresses (object result) and round-trips via decompress', async () => {
    const { CompressionManager } = await import('../compression/compression-manager')
    const m = new CompressionManager({ enableStats: true })
    const payload = 'a'.repeat(5000)
    const r: any = m.compress(payload, 'gzip')
    expect(r.method).toBe('gzip'); expect(r.compressedSize).toBeLessThan(r.originalSize)
    expect(m.decompress(r.compressed, 'gzip').toString()).toBe(payload)
    expect(m.isCompressed(r.compressed)).toBe(true)
    expect(m.isCompressed(Buffer.from(payload))).toBe(false)
    expect(m.getStats().compressedMessages).toBe(1)
  })
  it('client who does not want compression gets raw buffer even for large payload', async () => {
    const { CompressionManager } = await import('../compression/compression-manager')
    const m = new CompressionManager({ adaptive: false })
    const r: any = m.compress('x'.repeat(5000), 'gzip', { supportsGzip: true, supportsBrotli: true, wantsCompression: false })
    expect(Buffer.isBuffer(r)).toBe(true)
  })
  it('method fallback: brotli requested but unsupported + gzip supported -> gzip bytes', async () => {
    const { CompressionManager } = await import('../compression/compression-manager')
    const m = new CompressionManager({ adaptive: false })
    const r: any = m.compress('y'.repeat(5000), 'brotli', { supportsGzip: true, supportsBrotli: false, wantsCompression: true })
    expect(r.method).toBe('gzip')
  })
  it('identical payload second compress hits cache (cacheHits increments) and clearCache empties', async () => {
    const { CompressionManager } = await import('../compression/compression-manager')
    const m = new CompressionManager({ adaptive: false, enableStats: true })
    const p = 'z'.repeat(4000)
    m.compress(p, 'gzip'); const after1 = m.getStats().cacheMisses
    m.compress(p, 'gzip')
    expect(m.getStats().cacheHits).toBeGreaterThanOrEqual(1)
    expect(m.getStats().cacheMisses).toBe(after1)
    expect(m.getCacheSize()).toBeGreaterThan(0)
    m.clearCache(); expect(m.getCacheSize()).toBe(0)
  })
  it('decompress of garbage throws; parseClientCapabilities parses Accept-Encoding variants', async () => {
    const { CompressionManager } = await import('../compression/compression-manager')
    const m = new CompressionManager()
    expect(() => m.decompress(Buffer.from('not-gzip-data'), 'gzip')).toThrow()
    expect(m.parseClientCapabilities({ 'accept-encoding': 'gzip, br' })).toEqual({ supportsGzip: true, supportsBrotli: true, wantsCompression: true })
    expect(m.parseClientCapabilities({})).toEqual({ supportsGzip: false, supportsBrotli: false, wantsCompression: false })
    expect(m.parseClientCapabilities({ 'Accept-Encoding': 'gzip' }).supportsGzip).toBe(true)
  })
  it('resetStats zeroes counters', async () => {
    const { CompressionManager } = await import('../compression/compression-manager')
    const m = new CompressionManager()
    m.compress('small-one'); m.resetStats()
    expect(m.getStats()).toMatchObject({ totalMessages: 0, compressedMessages: 0, cacheHits: 0, cacheMisses: 0 })
  })
})

// ---------- IncrementalUpdateManager ----------
describe('IncrementalUpdateManager (T679)', () => {
  it('first generateUpdate is full with empty originalHash; identical data changeRatio 0 full', async () => {
    const { IncrementalUpdateManager } = await import('../compression/incremental-update')
    const m = new IncrementalUpdateManager()
    const r1: any = m.generateUpdate('k', { a: 1, b: 2 })
    expect(r1.type).toBe('full'); expect(r1.originalHash).toBe(''); expect(r1.changeRatio).toBe(1)
    const r2: any = m.generateUpdate('k', { a: 1, b: 2 })
    expect(r2.changeRatio).toBe(0); expect(r2.originalHash).toBe(r1.newHash)
    expect(m.getStats().cacheHits).toBeGreaterThanOrEqual(1)
  })
  it('small change on larger state yields incremental diff; applyDiff+validateAndApply round-trip', async () => {
    const { IncrementalUpdateManager } = await import('../compression/incremental-update')
    const m = new IncrementalUpdateManager({ minChangeThreshold: 0 })
    const base: any = { f1: 'v1', f2: 'v2', f3: 'v3', f4: 'v4', f5: 'v5', f6: 'v6', f7: 'v7', f8: 'v8', f9: 'v9', f10: 'v10' }
    const first: any = m.generateUpdate('doc', base)
    const next = { ...base, f3: 'CHANGED' }
    const upd: any = m.generateUpdate('doc', next)
    expect(upd.type).toBe('incremental')
    expect(upd.changedFields).toContain('f3')
    const applied = m.applyDiff(base, upd.diff)
    expect(applied).toEqual(next)
    const ok = m.validateAndApply(base, upd)
    expect(ok.success).toBe(true); expect(ok.data).toEqual(next)
    expect(first.originalHash).toBe('')
  })
  it('validateAndApply rejects incremental with mismatched baseline hash', async () => {
    const { IncrementalUpdateManager } = await import('../compression/incremental-update')
    const m = new IncrementalUpdateManager({ minChangeThreshold: 0 })
    const base: any = { a: '1', b: '2', c: '3', d: '4', e: '5', f: '6' }
    m.generateUpdate('k', base)
    const upd: any = m.generateUpdate('k', { ...base, c: 'X' })
    const bad = m.validateAndApply({ ...base, a: 'OTHER' }, upd)
    expect(bad.success).toBe(false); expect(bad.error).toMatch(/Hash mismatch/)
  })
  it('forceFull always full; clearState makes next update full again; getState tracks snapshot; resetStats zeroes', async () => {
    const { IncrementalUpdateManager } = await import('../compression/incremental-update')
    const m = new IncrementalUpdateManager({ minChangeThreshold: 0 })
    m.generateUpdate('k', { a: 1 })
    expect(m.getState('k')?.data).toEqual({ a: 1 })
    expect(m.generateUpdate('k', { a: 2 }, true).type).toBe('full')
    m.clearState('k'); expect(m.getState('k')).toBeUndefined()
    expect(m.generateUpdate('k', { a: 3 }).type).toBe('full')
    m.resetStats(); expect(m.getStats().totalUpdates).toBe(0)
    m.clearAllStates(); expect(m.getState('k')).toBeUndefined()
  })
  it('singleton get/reset returns fresh instance after reset', async () => {
    const { getIncrementalUpdateManager, resetIncrementalUpdateManager } = await import('../compression/incremental-update')
    resetIncrementalUpdateManager()
    const a = getIncrementalUpdateManager(); expect(getIncrementalUpdateManager()).toBe(a)
    resetIncrementalUpdateManager(); expect(getIncrementalUpdateManager()).not.toBe(a)
    resetIncrementalUpdateManager()
  })
})

// ---------- MessageCache extended ----------
describe('MessageCache extended (T679)', () => {
  it('getOrSet computes once then reuses; forceRefresh recomputes', async () => {
    const { MessageCache } = await import('../compression/message-cache')
    const c = new MessageCache()
    let calls = 0; const compute = () => { calls++; return { n: calls } }
    const r1 = c.getOrSet('k', compute); expect(r1.computed).toBe(true); expect(r1.entry.data).toEqual({ n: 1 })
    const r2 = c.getOrSet('k', compute); expect(r2.computed).toBe(false); expect(calls).toBe(1)
    const r3 = c.getOrSet('k', compute, { forceRefresh: true }); expect(r3.computed).toBe(true); expect(r3.entry.data).toEqual({ n: 2 })
  })
  it('has/delete/keys/getByPattern(prune) boundaries', async () => {
    const { MessageCache } = await import('../compression/message-cache')
    vi.useFakeTimers(); vi.setSystemTime(10000)
    const c = new MessageCache()
    c.set('user:1', { v: 1 }); c.set('user:2', { v: 2 }); c.set('room:1', { v: 3 }, { ttl: 100 })
    expect(c.has('user:1')).toBe(true); expect(c.has('nope')).toBe(false)
    expect(c.keys()).toEqual(expect.arrayContaining(['user:1', 'user:2', 'room:1']))
    expect(c.getByPattern('^user:')).toHaveLength(2)
    expect(c.getByPattern(/room/)).toHaveLength(1)
    expect(c.delete('user:1')).toBe(true); expect(c.delete('user:1')).toBe(false)
    vi.setSystemTime(20000)
    expect(c.prune()).toBeGreaterThanOrEqual(1)
    expect(c.has('room:1')).toBe(false)
    vi.useRealTimers()
  })
  it('createCacheKey/parseCacheKey round-trip; generateMessageCacheKey includes namespace+event+hash', async () => {
    const { createCacheKey, parseCacheKey, generateMessageCacheKey } = await import('../compression/message-cache')
    expect(createCacheKey('a', 1, 'b')).toBe('a:1:b')
    expect(parseCacheKey('a:1:b')).toEqual(['a', '1', 'b'])
    const k = generateMessageCacheKey('chat', { hi: 1 }, 'ns1')
    expect(k.startsWith('ns1:chat:')).toBe(true)
    expect(generateMessageCacheKey('chat', { hi: 1 }, 'ns1')).toBe(k)
    expect(generateMessageCacheKey('chat', { hi: 2 }, 'ns1')).not.toBe(k)
  })
  it('updateConfig lowering maxSize evicts; clear empties; size/memoryUsage consistent', async () => {
    const { MessageCache } = await import('../compression/message-cache')
    const c = new MessageCache({ maxSize: 5 })
    c.set('a', { n: 1 }); c.set('b', { n: 2 }); c.set('cc', { n: 3 })
    expect(c.size()).toBe(3); expect(c.memoryUsage()).toBeGreaterThan(0)
    c.updateConfig({ maxSize: 1 })
    expect(c.size()).toBeLessThanOrEqual(1)
    c.clear(); expect(c.size()).toBe(0); expect(c.getStats().totalEntries).toBe(0)
  })
})

// ---------- message handlers routing (real MessageStore, stubbed managers/io) ----------
describe('message handlers (T679)', () => {
  function setupHandlers(opts: { permitted: (perm: string) => boolean } = { permitted: () => true }) {
    return (async () => {
      const mh = await import('../handlers/message-handlers')
      const { MessageStore } = await import('../message-store')
      const store = new MessageStore()
      const roomManager: any = { getParticipants: () => ([{ id: 'u1' }, { id: 'offline-u' }]), get: () => undefined, updateData: () => true }
      const permissionManager: any = { hasPermission: vi.fn((u: string, r: string, perm: string) => opts.permitted(perm)) }
      const toEmit = vi.fn(); const ioEmit = vi.fn()
      const onlineSock: any = { id: 'sock1', data: { user: { id: 'u1' }, rooms: new Set(['room1']) } }
      const io: any = { to: vi.fn(() => ({ emit: toEmit })), emit: ioEmit, sockets: { sockets: new Map([['sock1', onlineSock]]) } }
      const b = await import('../broadcast'); b.setIO(io)
      mh.setMessageStore(store as any); mh.setRoomManager(roomManager); mh.setPermissionManager(permissionManager); mh.setIO(io)
      const handlers: Record<string, any> = {}
      const socket: any = { id: 'sock1', data: { user: { id: 'u1', name: 'Alice' }, rooms: new Set(['room1']) }, on: vi.fn((e: string, h: any) => { handlers[e] = h }), emit: vi.fn() }
      mh.setupMessageHandlers(socket)
      return { store, handlers, socket, toEmit, permissionManager, io }
    })()
  }
  afterEach(async () => { const b = await import('../broadcast'); b.setIO(null as any) })
  it('message:send stores message, broadcasts message:new to room, queues offline participant', async () => {
    const { store, handlers, toEmit } = await setupHandlers()
    handlers['message:send']({ roomId: 'room1', content: 'hello there' })
    const hist = store.getHistory({ roomId: 'room1' })
    expect(hist).toHaveLength(1); expect(hist[0].content).toBe('hello there'); expect(hist[0].type).toBe('text')
    expect(toEmit).toHaveBeenCalledWith('message:new', expect.objectContaining({ content: 'hello there', userId: 'u1' }))
    expect(store.getOfflineMessages('offline-u')).toHaveLength(1)
    expect(store.getOfflineMessages('u1')).toHaveLength(0)
  })
  it('message:send without permission emits system:error NO_PERMISSION and stores nothing', async () => {
    const { store, handlers, socket } = await setupHandlers({ permitted: () => false })
    handlers['message:send']({ roomId: 'room1', content: 'x' })
    expect(socket.emit).toHaveBeenCalledWith('system:error', expect.objectContaining({ code: 'NO_PERMISSION' }))
    expect(store.getHistory({ roomId: 'room1' })).toHaveLength(0)
  })
  it('message:edit own message broadcasts edited; editing others message denied without admin perm', async () => {
    const { store, handlers, toEmit, socket } = await setupHandlers({ permitted: (perm) => perm !== 'admin:manage_users' })
    const msg = store.store({ id: 'm1', roomId: 'room1', userId: 'u1', userName: 'Alice', type: 'text', content: 'orig' })
    handlers['message:edit']({ roomId: 'room1', messageId: 'm1', content: 'edited!' })
    expect(store.getInRoom('room1', 'm1')?.content).toBe('edited!')
    expect(toEmit).toHaveBeenCalledWith('message:edited', expect.objectContaining({ content: 'edited!' }))
    store.store({ id: 'm2', roomId: 'room1', userId: 'someone-else', userName: 'Eve', type: 'text', content: 'theirs' })
    socket.emit.mockClear()
    handlers['message:edit']({ roomId: 'room1', messageId: 'm2', content: 'hacked' })
    expect(store.getInRoom('room1', 'm2')?.content).toBe('theirs')
    expect(socket.emit).toHaveBeenCalledWith('system:error', expect.objectContaining({ message: expect.stringContaining('Cannot edit') }))
  })
  it('message:delete soft-deletes own message and broadcasts; others denied', async () => {
    const { store, handlers, toEmit, socket } = await setupHandlers({ permitted: (perm) => perm !== 'admin:manage_users' })
    store.store({ id: 'm1', roomId: 'room1', userId: 'u1', userName: 'A', type: 'text', content: 'x' })
    handlers['message:delete']({ roomId: 'room1', messageId: 'm1' })
    expect(store.getHistory({ roomId: 'room1' })).toHaveLength(0)
    expect(store.getHistory({ roomId: 'room1', includeDeleted: true })).toHaveLength(1)
    expect(toEmit).toHaveBeenCalledWith('message:deleted', { messageId: 'm1', roomId: 'room1' })
    store.store({ id: 'm2', roomId: 'room1', userId: 'other', userName: 'O', type: 'text', content: 'y' })
    socket.emit.mockClear()
    handlers['message:delete']({ roomId: 'room1', messageId: 'm2' })
    expect(store.getInRoom('room1', 'm2')?.metadata?.deleted).toBeFalsy()
    expect(socket.emit).toHaveBeenCalledWith('system:error', expect.objectContaining({ message: expect.stringContaining('Cannot delete') }))
  })
  it('message:react and message:pin broadcast with fresh state', async () => {
    const { store, handlers, toEmit } = await setupHandlers({ permitted: (perm) => perm !== 'admin:manage_users' })
    store.store({ id: 'm1', roomId: 'room1', userId: 'u1', userName: 'A', type: 'text', content: 'x' })
    handlers['message:react']({ roomId: 'room1', messageId: 'm1', emoji: '👍' })
    expect(store.getInRoom('room1', 'm1')?.reactions).toHaveLength(1)
    expect(toEmit).toHaveBeenCalledWith('message:reaction', expect.objectContaining({ emoji: '👍', userId: 'u1' }))
    handlers['message:pin']({ roomId: 'room1', messageId: 'm1' })
    expect(store.getInRoom('room1', 'm1')?.pinned).toBe(true)
    expect(toEmit).toHaveBeenCalledWith('message:pinned', expect.objectContaining({ messageId: 'm1', pinnedBy: 'u1' }))
  })
  it('message:get_history emits history to socket; get_pinned emits pinned list', async () => {
    const { store, handlers, socket } = await setupHandlers({ permitted: (perm) => perm !== 'admin:manage_users' })
    store.store({ id: 'm1', roomId: 'room1', userId: 'u1', userName: 'A', type: 'text', content: 'x' })
    store.pin('m1', 'u1')
    handlers['message:get_history']({ roomId: 'room1' })
    expect(socket.emit).toHaveBeenCalledWith('message:history', expect.objectContaining({ roomId: 'room1' }))
    const histCall = socket.emit.mock.calls.find((c: any[]) => c[0] === 'message:history')
    expect(histCall[1].messages).toHaveLength(1)
    handlers['message:get_pinned']({ roomId: 'room1' })
    const pinCall = socket.emit.mock.calls.find((c: any[]) => c[0] === 'message:pinned_list')
    expect(pinCall[1].messages.map((m: any) => m.id)).toEqual(['m1'])
  })
  it('handlers emit system:error when permission denied for react', async () => {
    const { handlers, socket } = await setupHandlers({ permitted: () => false })
    handlers['message:react']({ roomId: 'room1', messageId: 'whatever', emoji: '🔥' })
    expect(socket.emit).toHaveBeenCalledWith('system:error', expect.objectContaining({ code: 'NO_PERMISSION' }))
  })
})
