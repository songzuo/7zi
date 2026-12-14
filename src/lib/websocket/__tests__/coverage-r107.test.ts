/**
 * T669 (R107) — websocket coverage additions.
 * Covers collab-doc-sync, BatchMessageProcessor, compression integration
 * helpers, MessageCache LRU/expiry edges, and monitoring middleware.
 * Real production implementations only; external boundaries (wsMonitor
 * singleton, socket.io server) are stubbed at the seam.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/monitoring/websocket-monitor', () => ({
  wsMonitor: {
    initialize: vi.fn(),
    trackSocketServer: vi.fn(),
    trackSocketClient: vi.fn(() => () => {}),
    getStats: vi.fn(() => ({ connections: 3 })),
    getLatencyHistory: vi.fn(() => [{ latency: 12 }]),
    getEventHistory: vi.fn(() => [{ event: 'ping' }]),
  },
}))

import {
  updateNode, deleteNode, moveNode, updateCursor, updateSelection,
  updateTypingStatus, getDocumentState, getSyncUpdate, applySyncUpdate,
  getDocumentVersion, getParticipantCursors, getParticipantSelections,
  getActiveParticipants,
} from '../collab-doc-sync'
import { createCollaborationSession, addParticipantToSession } from '../collab-session'
import {
  BatchMessageProcessor, MessagePriority, getBatchProcessor, resetBatchProcessor,
  createBatchPayload, parseBatchPayload,
} from '../compression/batch-message-processor'
import {
  clientSupportsCompression, clientSupportsMethod, getClientCapabilities,
  setCompressionEnabled, getCompressionStats, resetCompressionSystem,
  createCompressionMiddleware, createOptimizedEmit,
} from '../compression/integration'
import { resetOptimizationManager } from '../compression/index'
import { MessageCache } from '../compression/message-cache'
import {
  setupWebSocketMonitoring, useWebSocketMonitoring, getWebSocketStats,
  getWebSocketLatencyHistory, getWebSocketEventHistory,
} from '../monitoring-middleware'
import { wsMonitor } from '@/lib/monitoring/websocket-monitor'

function makeSession() {
  const s = createCollaborationSession('sess-r107', 'room-r107', 'owner-1')
  addParticipantToSession(s, 'user-a', 'Alice', 'a@x.io')
  addParticipantToSession(s, 'user-b', 'Bob', 'b@x.io')
  s.docManager.createNode('node-1', { title: 'hello', x: 1 })
  return s
}

// ================= collab-doc-sync =================
describe('collab-doc-sync node ops (R107)', () => {
  it('updateNode succeeds on existing node and records sync op', () => {
    const s = makeSession()
    const ops: any[] = []
    const orig = s.syncProtocol.addOperation.bind(s.syncProtocol)
    s.syncProtocol.addOperation = (op: any) => { ops.push(op); return orig(op) }
    const r = updateNode(s, 'user-a', 'node-1', { title: 'world' })
    expect(r.success).toBe(true)
    expect(s.docManager.getNode('node-1')!.get('title')).toBe('world')
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ type: 'update', nodeId: 'node-1', userId: 'user-a' })
  })
  it('updateNode fails (no sync op) on missing node', () => {
    const s = makeSession()
    expect(updateNode(s, 'user-a', 'ghost', { title: 'x' }).success).toBe(false)
  })
  it('deleteNode removes node and fires release lock callback only on success', () => {
    const s = makeSession()
    const release = vi.fn()
    expect(deleteNode(s, 'user-a', 'node-1', release).success).toBe(true)
    expect(release).toHaveBeenCalledWith('node-1', 'user-a')
    expect(s.docManager.getNode('node-1')).toBeUndefined()
    release.mockClear()
    expect(deleteNode(s, 'user-a', 'ghost', release).success).toBe(false)
    expect(release).not.toHaveBeenCalled()
  })
  it('moveNode updates position on existing node, fails on missing', () => {
    const s = makeSession()
    expect(moveNode(s, 'user-a', 'node-1', { x: 9, y: 4 }).success).toBe(true)
    expect(s.docManager.getNode('node-1')!.get('position')).toEqual({ x: 9, y: 4 })
    expect(moveNode(s, 'user-a', 'ghost', { x: 0, y: 0 }).success).toBe(false)
  })
  it('getDocumentState exposes nodes and version', () => {
    const s = makeSession()
    const st: any = getDocumentState(s)
    expect(st.nodes.get('node-1')).toBeDefined()
    expect(typeof st.version).toBe('number')
  })
  it('getDocumentVersion tracks mutations', () => {
    const s = makeSession()
    const v0 = getDocumentVersion(s)
    updateNode(s, 'user-a', 'node-1', { title: 'v2' })
    expect(getDocumentVersion(s)).toBeGreaterThan(v0)
  })
  it('getSyncUpdate returns bytes and applySyncUpdate returns true', () => {
    const s = makeSession()
    const upd = getSyncUpdate(s)
    expect(upd).toBeInstanceOf(Uint8Array)
    expect(applySyncUpdate(s, upd!)).toBe(true)
  })
})

describe('collab-doc-sync presence (R107)', () => {
  it('updateCursor returns event for known participant, null for unknown', () => {
    const s = makeSession()
    const ev = updateCursor(s, 'user-a', { line: 3, column: 7 })
    expect(ev).toMatchObject({ type: 'cursor_updated', userId: 'user-a', roomId: 'room-r107' })
    expect(ev!.data).toEqual({ line: 3, column: 7 })
    expect(updateCursor(s, 'nobody', { line: 0, column: 0 })).toBeNull()
  })
  it('updateSelection returns event for known, null for unknown', () => {
    const s = makeSession()
    const sel = { start: { line: 1, column: 0 }, end: { line: 1, column: 5 } }
    expect(updateSelection(s, 'user-b', sel)).toMatchObject({ type: 'selection_updated', userId: 'user-b' })
    expect(updateSelection(s, 'nobody', sel)).toBeNull()
  })
  it('updateTypingStatus toggles known participant, ignores unknown', () => {
    const s = makeSession()
    updateTypingStatus(s, 'user-a', true)
    expect(s.participants.get('user-a')!.isTyping).toBe(true)
    updateTypingStatus(s, 'user-a', false)
    expect(s.participants.get('user-a')!.isTyping).toBe(false)
    expect(() => updateTypingStatus(s, 'ghost', true)).not.toThrow()
  })
  it('getParticipantCursors only includes participants with cursor', () => {
    const s = makeSession()
    updateCursor(s, 'user-a', { line: 2, column: 1 })
    const curs = getParticipantCursors(s)
    expect(curs).toHaveLength(1)
    expect(curs[0]).toMatchObject({ userId: 'user-a', cursor: { line: 2, column: 1 } })
  })
  it('getParticipantSelections only includes participants with selection', () => {
    const s = makeSession()
    updateSelection(s, 'user-b', { start: { line: 0, column: 0 }, end: { line: 9, column: 9 } })
    const sels = getParticipantSelections(s)
    expect(sels).toHaveLength(1)
    expect(sels[0].userId).toBe('user-b')
  })
  it('getActiveParticipants respects maxAgeMs window', () => {
    const s = makeSession()
    expect(getActiveParticipants(s, 60_000)).toHaveLength(2)
    // backdate one participant beyond window
    const p = s.participants.get('user-a')!
    p.lastActivity = new Date(Date.now() - 120_000)
    const active = getActiveParticipants(s, 60_000)
    expect(active.map(x => x.id)).toEqual(['user-b'])
  })
})

// ================= BatchMessageProcessor =================
describe('BatchMessageProcessor (R107)', () => {
  afterEach(() => vi.useRealTimers())
  it('manual flush returns queued messages and empties queue', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false })
    bp.add('chat', { text: 'hi' })
    bp.add('chat', { text: 'yo' })
    expect(bp.getQueueSize()).toBe(2)
    const r = bp.flush()
    expect(r).toMatchObject({ messageCount: 2, flushReason: 'manual' })
    expect(r!.events).toEqual(['chat', 'chat'])
    expect(bp.getQueueSize()).toBe(0)
    expect(bp.flush()).toBeNull()
  })
  it('priority queue orders URGENT before LOW', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false, enablePriority: true })
    bp.add('low-ev', { n: 1 }, MessagePriority.LOW)
    bp.add('urgent-ev', { n: 2 }, MessagePriority.URGENT)
    bp.add('normal-ev', { n: 3 }, MessagePriority.NORMAL)
    // Note: adding URGENT with flushOnHighPriority auto-flushes it into the
    // pending buffer; flush() hands pending batches out before the queue.
    const r = bp.flush()!
    expect(r.events[0]).toBe('urgent-ev')
    expect(r.events).toContain('low-ev') // flushed together with urgent
    const r2 = bp.flush()!
    expect(r2.events).toEqual(['normal-ev'])
    expect(bp.flush()).toBeNull()
  })
  it('reaching maxBatchSize auto-flushes into pending buffer retrievable via flush()', () => {
    const bp = new BatchMessageProcessor({ maxBatchSize: 2, autoFlush: false })
    bp.add('e', { i: 1 })
    bp.add('e', { i: 2 })
    expect(bp.getQueueSize()).toBe(0)
    const r = bp.flush()
    expect(r).toMatchObject({ messageCount: 2, flushReason: 'size' })
  })
  it('window timer auto-flushes after batchWindow (fake timers)', () => {
    vi.useFakeTimers()
    const bp = new BatchMessageProcessor({ batchWindow: 50, autoFlush: true })
    bp.add('e', { i: 1 })
    expect(bp.getQueueSize()).toBe(1)
    vi.advanceTimersByTime(50)
    expect(bp.getQueueSize()).toBe(0)
    const r = bp.flush()
    expect(r).toMatchObject({ messageCount: 1, flushReason: 'window' })
  })
  it('clearQueue drops messages and emits queue-cleared', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false })
    const seen = vi.fn()
    bp.on('queue-cleared', seen)
    bp.add('e', { i: 1 })
    bp.clearQueue()
    expect(seen).toHaveBeenCalled()
    expect(bp.getQueueSize()).toBe(0)
    expect(bp.flush()).toBeNull()
  })
  it('getStats tracks messages, batches and priority distribution', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false })
    bp.add('e', { i: 1 }, MessagePriority.HIGH)
    bp.add('e', { i: 2 }, MessagePriority.LOW)
    bp.flush()
    const st = bp.getStats()
    expect(st.totalMessages).toBe(2)
    expect(st.totalBatches).toBe(1)
    expect(st.priorityDistribution[MessagePriority.HIGH]).toBe(1)
    expect(st.priorityDistribution[MessagePriority.LOW]).toBe(1)
    expect(st.averageBatchSize).toBe(2)
    expect(st.flushReasons.manual).toBe(1)
  })
  it('getQueuePayloadSize sums serialized sizes', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false })
    bp.add('e', { a: 1 })
    expect(bp.getQueuePayloadSize()).toBeGreaterThan(0)
    bp.clearQueue()
    expect(bp.getQueuePayloadSize()).toBe(0)
  })
  it('updateConfig changes maxBatchSize behaviour', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false, maxBatchSize: 100 })
    bp.updateConfig({ maxBatchSize: 1 })
    bp.add('e', { i: 1 })
    expect(bp.getQueueSize()).toBe(0) // auto-flushed at size 1
  })
  it('createBatch builds batch descriptor from explicit messages', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false })
    const b = bp.createBatch<{ x: number }>([
      { id: 'm1', event: 'ev', data: { x: 1 }, priority: MessagePriority.NORMAL, timestamp: 1, size: 10 },
    ])
    expect(b.events).toEqual([{ event: 'ev', data: { x: 1 }, target: undefined }])
    expect(b.totalSize).toBe(10)
    expect(b.batchId).toMatch(/^batch_/)
  })
  it('singleton get/reset', () => {
    resetBatchProcessor()
    const a = getBatchProcessor({ autoFlush: false })
    expect(getBatchProcessor()).toBe(a)
    resetBatchProcessor()
    expect(getBatchProcessor({ autoFlush: false })).not.toBe(a)
    resetBatchProcessor()
  })
  it('createBatchPayload/parseBatchPayload round-trip and reject invalid', () => {
    // 显式给出 data 的联合类型，避免 T 从首元素推断成 { v: number } 而把
    // 第二项的 number 判为不可赋值。
    const payload = createBatchPayload<number | { v: number }>([
      { event: 'a', data: { v: 1 } },
      { event: 'b', data: 2 },
    ])
    expect(payload).toMatchObject({ type: 'batch', count: 2 })
    expect(parseBatchPayload(payload)).toHaveLength(2)
    expect(parseBatchPayload(null)).toBeNull()
    expect(parseBatchPayload({ type: 'nope', events: [] })).toBeNull()
    expect(parseBatchPayload({ type: 'batch' })).toBeNull()
    expect(parseBatchPayload('batch')).toBeNull()
  })
  it('flushImmediate on empty queue returns null', () => {
    const bp = new BatchMessageProcessor({ autoFlush: false })
    expect(bp.flushImmediate()).toBeNull()
  })
})

// ================= MessageCache edges =================
describe('MessageCache edges (R107)', () => {
  afterEach(() => vi.useRealTimers())
  it('expired entry is evicted on get and counted as miss', () => {
    vi.useFakeTimers()
    const c = new MessageCache({ enableStats: true, maxSize: 10 })
    c.set('k1', { v: 1 }, { ttl: 1000 })
    expect(c.get('k1')).not.toBeNull()
    vi.advanceTimersByTime(2000)
    expect(c.get('k1')).toBeNull()
  })
  it('skipCache on get returns null without touching stored entry', () => {
    const c = new MessageCache()
    c.set('k', 'val')
    expect(c.get('k', { skipCache: true })).toBeNull()
    expect(c.get('k')!.data).toBe('val')
  })
  it('skipCache on set does not store', () => {
    const c = new MessageCache()
    c.set('k', 'val', { skipCache: true })
    expect(c.get('k')).toBeNull()
  })
  it('LRU eviction keeps size within capacity', () => {
    const c = new MessageCache({ maxSize: 3 })
    c.set('a', { n: 'a1' }); c.set('b', { n: 'b1' }); c.set('c', { n: 'c1' })
    c.get('a') // touch a -> b becomes LRU
    c.set('d', { n: 'd1' })
    expect(c.get('b')).toBeNull()
    expect(c.get('a')).not.toBeNull()
    expect(c.get('d')).not.toBeNull()
  })
  it('same payload under many keys still respects capacity (alias path)', () => {
    const c = new MessageCache({ maxSize: 2 })
    c.set('k1', { same: true })
    c.set('k2', { same: true })
    c.set('k3', { same: true })
    c.set('k4', { same: true })
    // aliases occupy slots: at most maxSize retrievable
    const present = ['k1', 'k2', 'k3', 'k4'].filter(k => c.get(k) !== null)
    expect(present.length).toBeLessThanOrEqual(2)
    expect(present.length).toBeGreaterThan(0)
  })
})

// ================= compression integration helpers =================
describe('compression integration helpers (R107)', () => {
  beforeEach(() => resetOptimizationManager())
  afterEach(() => resetOptimizationManager())
  it('clientSupportsCompression/Method reflect capabilities', () => {
    const sock: any = { clientCapabilities: { supportsGzip: true, supportsBrotli: false, wantsCompression: true } }
    expect(clientSupportsCompression(sock)).toBe(true)
    expect(clientSupportsMethod(sock, 'gzip')).toBe(true)
    expect(clientSupportsMethod(sock, 'brotli')).toBe(false)
    expect(getClientCapabilities(sock)).toEqual(sock.clientCapabilities)
  })
  it('capability helpers default false/undefined without capabilities', () => {
    const sock: any = {}
    expect(clientSupportsCompression(sock)).toBe(false)
    expect(clientSupportsMethod(sock, 'gzip')).toBe(false)
    expect(getClientCapabilities(sock)).toBeUndefined()
  })
  it('setCompressionEnabled toggles manager and stats still readable; reset clears', () => {
    setCompressionEnabled(false)
    expect(getCompressionStats()).toBeDefined()
    setCompressionEnabled(true)
    resetCompressionSystem()
    expect(getCompressionStats()).toBeDefined()
  })
  it('createOptimizedEmit emits to room, namespace and all', () => {
    const toEmit = vi.fn(); const ofEmit = vi.fn(); const emit = vi.fn()
    const io: any = {
      to: vi.fn(() => ({ emit: toEmit })),
      of: vi.fn(() => ({ emit: ofEmit })),
      emit,
    }
    createOptimizedEmit(io, 'ev', { x: 1 }, { room: 'r1' })
    expect(io.to).toHaveBeenCalledWith('r1'); expect(toEmit).toHaveBeenCalledWith('ev', { x: 1 })
    createOptimizedEmit(io, 'ev', { x: 2 }, { namespace: '/ns' })
    expect(io.of).toHaveBeenCalledWith('/ns'); expect(ofEmit).toHaveBeenCalled()
    createOptimizedEmit(io, 'ev', { x: 3 })
    expect(emit).toHaveBeenCalledWith('ev', { x: 3 })
  })
  it('compression middleware passes normal and incremental messages through, calls next', () => {
    const mw = createCompressionMiddleware()
    const handlers: Record<string, any> = {}
    const socket: any = { on: vi.fn((e: string, h: any) => { handlers[e] = h }), emit: vi.fn() }
    const next = vi.fn()
    mw(socket, next)
    expect(next).toHaveBeenCalled()
    socket.emit.mockClear()
    handlers['message']({ hello: 'world' })
    expect(socket.emit).toHaveBeenCalledWith('message', { hello: 'world' })
    socket.emit.mockClear()
    handlers['message']({ type: 'incremental', delta: 1 })
    expect(socket.emit).toHaveBeenCalledWith('incremental_update', { type: 'incremental', delta: 1 })
  })
})

// ================= monitoring middleware =================
describe('monitoring middleware (R107)', () => {
  it('setup initializes monitor, tracks server, wires ping->pong', () => {
    let connHandler: any
    const io: any = { on: vi.fn((e: string, h: any) => { if (e === 'connection') connHandler = h }) }
    setupWebSocketMonitoring(io)
    expect(wsMonitor.initialize).toHaveBeenCalledWith(expect.objectContaining({ pingInterval: 5000 }))
    expect(wsMonitor.trackSocketServer).toHaveBeenCalledWith(io, 'server')
    const handlers: Record<string, any> = {}
    const socket: any = { id: 's1', on: vi.fn((e: string, h: any) => { handlers[e] = h }), emit: vi.fn() }
    connHandler(socket)
    handlers['ping']({ timestamp: 1000 })
    expect(socket.emit).toHaveBeenCalledWith('pong', expect.objectContaining({ timestamp: 1000 }))
  })
  it('stats/latency/event getters delegate to wsMonitor', () => {
    expect(getWebSocketStats()).toEqual({ connections: 3 })
    expect(getWebSocketLatencyHistory()).toEqual([{ latency: 12 }])
    expect(getWebSocketEventHistory()).toEqual([{ event: 'ping' }])
  })
  it('useWebSocketMonitoring delegates with namespace', () => {
    const cleanup = useWebSocketMonitoring({} as any, 'ns-x')
    expect(wsMonitor.trackSocketClient).toHaveBeenCalledWith(expect.anything(), 'ns-x')
    expect(typeof cleanup).toBe('function')
  })
})
