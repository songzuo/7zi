/**
 * @fileoverview Collaboration Rooms Tests
 * @description Direct unit coverage for the real implementation of
 * `collaboration/rooms` (room id generation/parsing, type validation,
 * user sanitization, typing/active membership, room statistics,
 * idle/cleanup rules, join/create validation gates, and display
 * formatting). Previously this module was only exercised through the
 * global stub in `src/test/vi-mocks.ts`, which diverges from the real
 * implementation (e.g. documentId length limit 100 in the stub vs 500
 * in the real code) — these tests pin the real semantics.
 *
 * Only external boundaries are stubbed: `crypto.randomUUID` (id entropy)
 * and the clock (fake timers + fixed system time). The logic under test
 * is always the real `rooms.ts` code.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// The global test setup (src/test/vi-mocks.ts) replaces the whole
// `collaboration/rooms` module with a stub. These are unit tests for the
// real implementation, so unmock it before importing (same pattern as
// manager.test.ts / manager.edge.test.ts).
vi.unmock('./rooms')

import {
  generateTaskRoomId,
  generateProjectRoomId,
  generateChatRoomId,
  generateDocumentRoomId,
  generateUniqueId,
  isValidRoomType,
  parseRoomId,
  isValidRoomId,
  getRoomType,
  getEntityId,
  isTaskRoom,
  isProjectRoom,
  isChatRoom,
  isDocumentRoom,
  sanitizeRoomUser,
  getTypingUsers,
  isUserTyping,
  getActiveUsers,
  getRoomStats,
  isRoomIdle,
  shouldCleanupRoom,
  getCleanupDelay,
  validateRoomOptions,
  validateRoomJoin,
  createDefaultRoomName,
  truncateRoomName,
  formatRoomAge,
  formatIdleTime,
  RoomHelpers,
  type RoomInfo,
  type RoomUserInfo,
} from './rooms'
import type { RoomUser } from './server'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const MINUTE = 60 * 1000

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const makeRoomUser = (overrides: Partial<RoomUser> = {}): RoomUser => ({
  id: 'u1',
  name: 'Alice',
  email: 'alice@example.com',
  lastActive: NOW.getTime(),
  ...overrides,
})

const makeRoomUserInfo = (overrides: Partial<RoomUserInfo> = {}): RoomUserInfo => ({
  id: 'u1',
  name: 'Alice',
  lastActive: new Date(NOW.getTime() - 1 * MINUTE),
  ...overrides,
})

const makeRoomInfo = (overrides: Partial<RoomInfo> = {}): RoomInfo => ({
  id: 'task:t1',
  name: 'Task t1',
  type: 'task',
  documentId: 'doc-1',
  userCount: 0,
  users: [],
  createdAt: new Date(NOW.getTime() - 60 * MINUTE),
  lastActivity: new Date(NOW),
  ...overrides,
})

// ============================================================================
// Room ID generation
// ============================================================================

describe('room id generation', () => {
  it('generates a task room id', () => {
    expect(generateTaskRoomId('t-123')).toBe('task:t-123')
  })

  it('generates a project room id', () => {
    expect(generateProjectRoomId('p-9')).toBe('project:p-9')
  })

  it('generates a chat room id', () => {
    expect(generateChatRoomId('c-42')).toBe('chat:c-42')
  })

  it('generates a document room id', () => {
    expect(generateDocumentRoomId('d-7')).toBe('document:d-7')
  })

  it('generates a unique room id from crypto.randomUUID', () => {
    const uuidSpy = vi
      .spyOn(crypto, 'randomUUID')
      .mockReturnValue('11111111-2222-3333-4444-555555555555')

    expect(generateUniqueId()).toBe('room:11111111-2222-3333-4444-555555555555')
    expect(uuidSpy).toHaveBeenCalledTimes(1)
  })

  it('round-trips every generated id through parseRoomId/getEntityId', () => {
    const cases: Array<[string, string, RoomInfo['type']]> = [
      [generateTaskRoomId('task-1'), 'task-1', 'task'],
      [generateProjectRoomId('proj-2'), 'proj-2', 'project'],
      [generateChatRoomId('chat-3'), 'chat-3', 'chat'],
      [generateDocumentRoomId('doc-4'), 'doc-4', 'document'],
    ]

    for (const [roomId, entityId, type] of cases) {
      expect(parseRoomId(roomId)).toEqual({ type, id: entityId })
      expect(getEntityId(roomId)).toBe(entityId)
      expect(getRoomType(roomId)).toBe(type)
    }
  })
})

// ============================================================================
// Room type validation & id parsing
// ============================================================================

describe('room type validation and parsing', () => {
  it('accepts exactly the four room types', () => {
    for (const type of ['task', 'project', 'chat', 'document']) {
      expect(isValidRoomType(type)).toBe(true)
    }
  })

  it('rejects unknown, empty, and differently-cased types', () => {
    expect(isValidRoomType('room')).toBe(false)
    expect(isValidRoomType('')).toBe(false)
    expect(isValidRoomType('Task')).toBe(false)
    expect(isValidRoomType('TASK')).toBe(false)
  })

  it('parses a well-formed room id into type and id', () => {
    expect(parseRoomId('document:doc-99')).toEqual({ type: 'document', id: 'doc-99' })
  })

  it('returns null when the id has no colon separator', () => {
    expect(parseRoomId('taskabc')).toBeNull()
    expect(isValidRoomId('taskabc')).toBe(false)
  })

  it('returns null when the id has more than one colon separator', () => {
    expect(parseRoomId('task:a:b')).toBeNull()
  })

  it('returns null for an unknown type prefix', () => {
    expect(parseRoomId('room:abc')).toBeNull()
    expect(parseRoomId(':abc')).toBeNull()
  })

  it('pin: an empty entity id after a valid type still parses', () => {
    // Current semantics: parseRoomId only checks part count + type.
    // Recorded here so a future tightening is a deliberate change.
    expect(parseRoomId('task:')).toEqual({ type: 'task', id: '' })
    expect(isValidRoomId('task:')).toBe(true)
  })

  it('returns null type/entity for an unparseable room id', () => {
    expect(getRoomType('nope')).toBeNull()
    expect(getEntityId('nope')).toBeNull()
  })

  it('recognises room kinds by prefix', () => {
    expect(isTaskRoom('task:1')).toBe(true)
    expect(isTaskRoom('project:1')).toBe(false)
    expect(isProjectRoom('project:1')).toBe(true)
    expect(isProjectRoom('task:1')).toBe(false)
    expect(isChatRoom('chat:1')).toBe(true)
    expect(isChatRoom('document:1')).toBe(false)
    expect(isDocumentRoom('document:1')).toBe(true)
    expect(isDocumentRoom('chat:1')).toBe(false)
  })
})

// ============================================================================
// Room user membership helpers (typing / active / sanitized)
// ============================================================================

describe('room user helpers', () => {
  it('sanitizes a room user: converts lastActive to Date and drops cursor state', () => {
    const user = makeRoomUser({
      isTyping: true,
      color: '#ef4444',
      cursor: { position: 12, color: '#ef4444' },
    })

    const info = sanitizeRoomUser(user)

    expect(info).toEqual({
      id: 'u1',
      name: 'Alice',
      email: 'alice@example.com',
      avatar: undefined,
      color: '#ef4444',
      isTyping: true,
      lastActive: new Date(NOW.getTime()),
    })
    expect(info).not.toHaveProperty('cursor')
  })

  it('does not mutate the source room user when sanitizing', () => {
    const user = makeRoomUser({ cursor: { position: 3, color: '#000000' } })

    sanitizeRoomUser(user)

    expect(typeof user.lastActive).toBe('number')
    expect(user.cursor).toEqual({ position: 3, color: '#000000' })
  })

  it('returns only the users currently typing', () => {
    const users = [
      makeRoomUser({ id: 'u1', isTyping: true }),
      makeRoomUser({ id: 'u2', isTyping: false }),
      makeRoomUser({ id: 'u3' }), // isTyping undefined
    ]

    expect(getTypingUsers(users).map(u => u.id)).toEqual(['u1'])
  })

  it('reports typing state per user id, defaulting to false', () => {
    const users = [
      makeRoomUser({ id: 'u1', isTyping: true }),
      makeRoomUser({ id: 'u2', isTyping: false }),
    ]

    expect(isUserTyping('u1', users)).toBe(true)
    expect(isUserTyping('u2', users)).toBe(false)
    expect(isUserTyping('missing', users)).toBe(false)
  })

  it('keeps users active within the last 5 minutes only', () => {
    const users = [
      makeRoomUserInfo({ id: 'fresh', lastActive: new Date(NOW.getTime() - 1 * MINUTE) }),
      makeRoomUserInfo({ id: 'edge', lastActive: new Date(NOW.getTime() - 5 * MINUTE) }),
      makeRoomUserInfo({ id: 'stale', lastActive: new Date(NOW.getTime() - 6 * MINUTE) }),
    ]

    // getActiveUsers uses a strict `>` against the 5-minute threshold,
    // so a user seen exactly 5 minutes ago is already inactive.
    expect(getActiveUsers(users).map(u => u.id)).toEqual(['fresh'])
  })
})

// ============================================================================
// Room statistics, idleness and cleanup (status sync helpers)
// ============================================================================

describe('room statistics and cleanup', () => {
  it('counts total, typing and active users and derives idle time', () => {
    const room = makeRoomInfo({
      userCount: 3,
      users: [
        makeRoomUserInfo({ id: 'u1', isTyping: true, lastActive: new Date(NOW.getTime() - 1 * MINUTE) }),
        makeRoomUserInfo({ id: 'u2', lastActive: new Date(NOW.getTime() - 2 * MINUTE) }),
        makeRoomUserInfo({ id: 'u3', lastActive: new Date(NOW.getTime() - 30 * MINUTE) }),
      ],
      lastActivity: new Date(NOW.getTime() - 10 * MINUTE),
    })

    const stats = getRoomStats(room)

    expect(stats.totalUsers).toBe(3)
    expect(stats.typingUsers).toBe(1)
    expect(stats.activeUsers).toBe(2)
    expect(stats.idleTime).toBe(10 * MINUTE)
    expect(stats.createdAt).toEqual(room.createdAt)
    expect(stats.lastActivity).toEqual(room.lastActivity)
  })

  it('pin: totalUsers comes from userCount, not from the users array length', () => {
    const room = makeRoomInfo({ userCount: 5, users: [makeRoomUserInfo()] })

    expect(getRoomStats(room).totalUsers).toBe(5)
  })

  it('is idle only after 30 minutes without activity', () => {
    expect(isRoomIdle(makeRoomInfo({ lastActivity: new Date(NOW.getTime() - 29 * MINUTE) }))).toBe(false)
    expect(isRoomIdle(makeRoomInfo({ lastActivity: new Date(NOW.getTime() - 30 * MINUTE) }))).toBe(false)
    expect(isRoomIdle(makeRoomInfo({ lastActivity: new Date(NOW.getTime() - 31 * MINUTE) }))).toBe(true)
  })

  it('should clean up only idle rooms with no users left', () => {
    const idleEmpty = makeRoomInfo({
      userCount: 0,
      lastActivity: new Date(NOW.getTime() - 45 * MINUTE),
    })
    const idleBusy = makeRoomInfo({
      userCount: 2,
      lastActivity: new Date(NOW.getTime() - 45 * MINUTE),
    })
    const activeEmpty = makeRoomInfo({ userCount: 0, lastActivity: new Date(NOW) })

    expect(shouldCleanupRoom(idleEmpty)).toBe(true)
    expect(shouldCleanupRoom(idleBusy)).toBe(false)
    expect(shouldCleanupRoom(activeEmpty)).toBe(false)
  })

  it('assigns a cleanup delay per room type', () => {
    expect(getCleanupDelay('task')).toBe(30 * MINUTE)
    expect(getCleanupDelay('document')).toBe(30 * MINUTE)
    expect(getCleanupDelay('chat')).toBe(60 * MINUTE)
    expect(getCleanupDelay('project')).toBe(24 * 60 * MINUTE)
  })

  it('falls back to the 30-minute delay for an unknown room type', () => {
    expect(getCleanupDelay('unknown' as RoomInfo['type'])).toBe(30 * MINUTE)
  })
})

// ============================================================================
// Room creation options validation
// ============================================================================

describe('validateRoomOptions', () => {
  it('accepts a minimal valid creation request', () => {
    expect(validateRoomOptions({ type: 'task', documentId: 'doc-1' })).toEqual({ valid: true })
  })

  it('accepts an optional room name within the limit', () => {
    expect(
      validateRoomOptions({ type: 'chat', documentId: 'doc-1', name: 'General' })
    ).toEqual({ valid: true })
  })

  it('rejects a missing type', () => {
    expect(
      validateRoomOptions({ type: '' as RoomInfo['type'], documentId: 'doc-1' })
    ).toEqual({ valid: false, error: 'Room type is required' })
  })

  it('rejects an invalid type with the offending value in the message', () => {
    expect(
      validateRoomOptions({ type: 'room' as RoomInfo['type'], documentId: 'doc-1' })
    ).toEqual({ valid: false, error: 'Invalid room type: room' })
  })

  it('rejects a missing document id', () => {
    expect(validateRoomOptions({ type: 'task', documentId: '' })).toEqual({
      valid: false,
      error: 'Document ID is required',
    })
  })

  it('pin: document id limit is 500 chars (real impl; the global stub uses 100)', () => {
    expect(validateRoomOptions({ type: 'task', documentId: 'x'.repeat(500) })).toEqual({
      valid: true,
    })
    expect(validateRoomOptions({ type: 'task', documentId: 'x'.repeat(501) })).toEqual({
      valid: false,
      error: 'Document ID too long',
    })
  })

  it('rejects a room name longer than 200 chars', () => {
    expect(
      validateRoomOptions({ type: 'task', documentId: 'doc-1', name: 'n'.repeat(200) })
    ).toEqual({ valid: true })
    expect(
      validateRoomOptions({ type: 'task', documentId: 'doc-1', name: 'n'.repeat(201) })
    ).toEqual({ valid: false, error: 'Room name too long' })
  })
})

// ============================================================================
// Room join validation (membership permission gate)
// ============================================================================

describe('validateRoomJoin', () => {
  const validToken = 'token-1234567890'

  it('accepts a well-formed join request', () => {
    expect(validateRoomJoin('u1', 'task:t1', validToken)).toEqual({ valid: true })
  })

  it('rejects a missing user id', () => {
    expect(validateRoomJoin('', 'task:t1', validToken)).toEqual({
      valid: false,
      error: 'User ID is required',
    })
  })

  it('rejects a missing room id', () => {
    expect(validateRoomJoin('u1', '', validToken)).toEqual({
      valid: false,
      error: 'Room ID is required',
    })
  })

  it('rejects a malformed room id', () => {
    expect(validateRoomJoin('u1', 'bogus-room', validToken)).toEqual({
      valid: false,
      error: 'Invalid room ID format',
    })
  })

  it('rejects a missing authentication token', () => {
    expect(validateRoomJoin('u1', 'task:t1', '')).toEqual({
      valid: false,
      error: 'Authentication token is required',
    })
  })

  it('pin: a token must be at least 10 chars long', () => {
    expect(validateRoomJoin('u1', 'task:t1', '123456789')).toEqual({
      valid: false,
      error: 'Invalid token format',
    })
    expect(validateRoomJoin('u1', 'task:t1', '1234567890')).toEqual({ valid: true })
  })
})

// ============================================================================
// Room naming and display formatting
// ============================================================================

describe('room naming and formatting', () => {
  it('builds a default name per room type', () => {
    expect(createDefaultRoomName('task', '42')).toBe('Task 42')
    expect(createDefaultRoomName('project', '42')).toBe('Project 42')
    expect(createDefaultRoomName('chat', '42')).toBe('Chat 42')
    expect(createDefaultRoomName('document', '42')).toBe('Document 42')
  })

  it('falls back to a generic name for an unknown type', () => {
    expect(createDefaultRoomName('unknown' as RoomInfo['type'], '42')).toBe('Room 42')
  })

  it('leaves names at or under the limit untouched', () => {
    expect(truncateRoomName('short')).toBe('short')
    expect(truncateRoomName('x'.repeat(50))).toBe('x'.repeat(50))
    expect(truncateRoomName('hello world', 11)).toBe('hello world')
  })

  it('truncates long names with an ellipsis keeping the total length', () => {
    const truncated = truncateRoomName('x'.repeat(51))

    expect(truncated).toBe(`${'x'.repeat(47)}...`)
    expect(truncated).toHaveLength(50)
    expect(truncateRoomName('hello world foo', 10)).toBe('hello w...')
  })

  it('formats room age across minute/hour/day buckets', () => {
    expect(formatRoomAge(new Date(NOW.getTime() - 30 * 1000))).toBe('Just now')
    expect(formatRoomAge(new Date(NOW.getTime() - 5 * MINUTE))).toBe('5m ago')
    expect(formatRoomAge(new Date(NOW.getTime() - 3 * 60 * MINUTE))).toBe('3h ago')
    expect(formatRoomAge(new Date(NOW.getTime() - 2 * 24 * 60 * MINUTE))).toBe('2d ago')
  })

  it('formats idle time across active/idle buckets', () => {
    expect(formatIdleTime(new Date(NOW.getTime() - 10 * 1000))).toBe('Active now')
    expect(formatIdleTime(new Date(NOW.getTime() - 2 * MINUTE))).toBe('Active recently')
    expect(formatIdleTime(new Date(NOW.getTime() - 15 * MINUTE))).toBe('Idle for 15m')
    expect(formatIdleTime(new Date(NOW.getTime() - 2 * 60 * MINUTE))).toBe('Idle for 2h')
    expect(formatIdleTime(new Date(NOW.getTime() - 30 * 60 * MINUTE))).toBe('Idle')
  })
})

// ============================================================================
// RoomHelpers aggregate export
// ============================================================================

describe('RoomHelpers aggregate', () => {
  it('exposes the same functions as the named exports', () => {
    expect(RoomHelpers.generateTaskRoomId).toBe(generateTaskRoomId)
    expect(RoomHelpers.parseRoomId).toBe(parseRoomId)
    expect(RoomHelpers.sanitizeRoomUser).toBe(sanitizeRoomUser)
    expect(RoomHelpers.getRoomStats).toBe(getRoomStats)
    expect(RoomHelpers.validateRoomJoin).toBe(validateRoomJoin)
    expect(RoomHelpers.formatIdleTime).toBe(formatIdleTime)
  })

  it('is also the default export surface', async () => {
    const mod = await import('./rooms')

    expect(mod.default).toBe(RoomHelpers)
    expect(Object.keys(RoomHelpers).length).toBeGreaterThanOrEqual(20)
  })
})
