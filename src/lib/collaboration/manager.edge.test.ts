/**
 * @fileoverview Collaboration Manager Edge-Case Tests
 * @description Boundary / regression coverage for OT transforms, document state,
 * cursor & presence managers, and the collaboration singleton.
 *
 * These complement manager.test.ts by pinning down the *semantics* of the
 * transform rules (which operation wins, which one shifts) and the
 * boundary behaviour of the stateful managers.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// The global test setup (src/test/vi-mocks.ts) replaces the whole
// `collaboration/manager` module with a stub. These are unit tests for the
// real implementation, so unmock it before importing.
vi.unmock('./manager')

import {
  transform,
  applyOperation,
  applyOperationToContent,
  composeOperations,
  DocumentManager,
  CursorManager,
  PresenceManager,
  CollaborationManager,
  getCollaborationManager,
  resetCollaborationManager,
  type Operation,
  type DocumentState,
} from './manager'

const emptyDoc = (content = ''): DocumentState => ({
  content,
  revision: 0,
  operations: [],
})

// ============================================================================
// OT — transform: retain interactions
// ============================================================================

describe('transform — retain semantics', () => {
  it('leaves both sides untouched for retain vs retain', () => {
    const op1: Operation = { type: 'retain', position: 5 }
    const op2: Operation = { type: 'retain', position: 9 }

    const result = transform(op1, op2)

    expect(result.op1).toEqual(op1)
    expect(result.op2).toEqual(op2)
  })

  it('does not shift op2 when op1 is retain (retain does not change content)', () => {
    const op1: Operation = { type: 'retain', position: 5 }
    const op2: Operation = { type: 'insert', position: 7, content: 'test' }

    const result = transform(op1, op2)

    // op2 is transformed "as if op1 was applied first" -> retain is a no-op
    expect(result.op2).toEqual(op2)
  })

  it('shifts op1 (the retain) when op2 inserts before it', () => {
    const op1: Operation = { type: 'retain', position: 5 }
    const op2: Operation = { type: 'insert', position: 3, content: 'abcd' }

    const result = transform(op1, op2)

    // op1 is transformed "as if op2 was applied first" -> 5 + 4
    expect(result.op1.position).toBe(9)
    expect(result.op1.type).toBe('retain')
  })

  it('shifts op1 (the retain) when op2 deletes before it', () => {
    const op1: Operation = { type: 'retain', position: 5 }
    const op2: Operation = { type: 'delete', position: 3, length: 2 }

    const result = transform(op1, op2)

    // 5 - 2 (deleted before the retain marker)
    expect(result.op1.position).toBe(3)
  })

  it('clamps op1 (the retain) into the deleted range', () => {
    const op1: Operation = { type: 'retain', position: 4 }
    const op2: Operation = { type: 'delete', position: 3, length: 5 }

    const result = transform(op1, op2)

    // retain was inside the deleted span -> clamp to the delete start
    expect(result.op1.position).toBe(3)
  })

  it('does not shift op1 (the retain) when op2 happens after it', () => {
    const op1: Operation = { type: 'retain', position: 5 }
    const op2: Operation = { type: 'insert', position: 7, content: 'xy' }

    const result = transform(op1, op2)

    expect(result.op1.position).toBe(5)
  })

  it('shifts op2 (the retain) right when op1 inserts before it', () => {
    const op1: Operation = { type: 'insert', position: 5, content: 'abc' }
    const op2: Operation = { type: 'retain', position: 10 }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(13)
    expect(result.op1).toEqual(op1)
  })

  it('shifts op2 (the retain) left when op1 deletes before it', () => {
    const op1: Operation = { type: 'delete', position: 3, length: 2 }
    const op2: Operation = { type: 'retain', position: 10 }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(8)
  })
})

// ============================================================================
// OT — transform: insert/delete interactions
// ============================================================================

describe('transform — concurrent insert/delete boundaries', () => {
  it('shifts the later insert right when op1 inserts before it', () => {
    const op1: Operation = { type: 'insert', position: 2, content: 'ab' }
    const op2: Operation = { type: 'insert', position: 8, content: 'cd' }

    const result = transform(op1, op2)

    expect(result.op1.position).toBe(2)
    expect(result.op2.position).toBe(10)
  })

  it('shifts the later insert right when op2 inserts before it', () => {
    const op1: Operation = { type: 'insert', position: 8, content: 'cd' }
    const op2: Operation = { type: 'insert', position: 2, content: 'ab' }

    const result = transform(op1, op2)

    expect(result.op1.position).toBe(10)
    expect(result.op2.position).toBe(2)
  })

  it('shifts op2 left when op1 deletes strictly before it', () => {
    const op1: Operation = { type: 'delete', position: 2, length: 3 }
    const op2: Operation = { type: 'delete', position: 10, length: 2 }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(7)
  })

  it('shifts op1 left when op2 deletes strictly before it', () => {
    const op1: Operation = { type: 'delete', position: 10, length: 2 }
    const op2: Operation = { type: 'delete', position: 2, length: 3 }

    const result = transform(op1, op2)

    expect(result.op1.position).toBe(7)
  })

  it('clamps op2 to the delete start when op2 sits inside the deleted range', () => {
    const op1: Operation = { type: 'delete', position: 2, length: 5 }
    const op2: Operation = { type: 'insert', position: 4, content: 'x' }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(2)
  })

  it('shifts the delete right when op1 inserts right before it', () => {
    const op1: Operation = { type: 'insert', position: 4, content: 'ab' }
    const op2: Operation = { type: 'delete', position: 6, length: 2 }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(8)
  })

  it('shifts the insert left when op1 deletes right before it', () => {
    const op1: Operation = { type: 'delete', position: 2, length: 2 }
    const op2: Operation = { type: 'insert', position: 6, content: 'z' }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(4)
  })

  it('treats a zero-length insert as a no-op shift', () => {
    const op1: Operation = { type: 'insert', position: 0, content: '' }
    const op2: Operation = { type: 'insert', position: 4, content: 'ab' }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(4)
  })

  it('treats a zero-length delete as a no-op shift', () => {
    const op1: Operation = { type: 'delete', position: 0, length: 0 }
    const op2: Operation = { type: 'delete', position: 4, length: 2 }

    const result = transform(op1, op2)

    expect(result.op2.position).toBe(4)
  })
})

// ============================================================================
// applyOperationToContent — boundaries
// ============================================================================

describe('applyOperationToContent — boundaries', () => {
  it('inserts at the very beginning', () => {
    expect(applyOperationToContent('world', { type: 'insert', position: 0, content: 'Hello ' })).toBe(
      'Hello world'
    )
  })

  it('inserts at the very end', () => {
    expect(applyOperationToContent('Hello', { type: 'insert', position: 5, content: ' World' })).toBe(
      'Hello World'
    )
  })

  it('is a no-op for an insert without content', () => {
    expect(applyOperationToContent('Hello', { type: 'insert', position: 2 })).toBe('Hello')
  })

  it('is a no-op for a delete without length', () => {
    expect(applyOperationToContent('Hello', { type: 'delete', position: 2 })).toBe('Hello')
  })

  it('is a no-op for a zero-length delete', () => {
    expect(applyOperationToContent('Hello', { type: 'delete', position: 2, length: 0 })).toBe('Hello')
  })

  it('is a no-op for retain', () => {
    expect(applyOperationToContent('Hello', { type: 'retain', position: 3 })).toBe('Hello')
  })

  it('clamps a delete that runs past the end of the content', () => {
    expect(applyOperationToContent('Hello', { type: 'delete', position: 3, length: 99 })).toBe('Hel')
  })

  it('appends an insert that starts past the end of the content', () => {
    expect(applyOperationToContent('Hi', { type: 'insert', position: 99, content: '!' })).toBe('Hi!')
  })

  it('handles an empty document', () => {
    expect(applyOperationToContent('', { type: 'insert', position: 0, content: 'x' })).toBe('x')
  })
})

// ============================================================================
// applyOperation — history semantics
// ============================================================================

describe('applyOperation — history semantics', () => {
  it('stores the newest operation first in the history', () => {
    const doc = emptyDoc('Hello')
    const first = applyOperation(doc, { type: 'insert', position: 0, content: 'a' }, 'u1', 'A')
    const second = applyOperation(first, { type: 'insert', position: 0, content: 'b' }, 'u2', 'B')

    expect(second.operations).toHaveLength(2)
    expect(second.operations[0].userId).toBe('u2')
    expect(second.operations[1].userId).toBe('u1')
  })

  it('does not mutate the input document', () => {
    const doc = emptyDoc('Hello')
    const result = applyOperation(doc, { type: 'insert', position: 0, content: 'x' }, 'u1', 'A')

    expect(doc.content).toBe('Hello')
    expect(doc.revision).toBe(0)
    expect(doc.operations).toHaveLength(0)
    expect(result.content).toBe('xHello')
  })

  it('caps the history at the 1000 newest entries', () => {
    const doc: DocumentState = {
      content: 'Hello',
      revision: 0,
      operations: Array.from({ length: 1000 }, (_, i) => ({
        id: `op${i}`,
        userId: 'u1',
        userName: 'A',
        timestamp: new Date(),
        operation: { type: 'insert' as const, position: 0, content: 'x' },
        revision: i,
      })),
    }

    const result = applyOperation(doc, { type: 'insert', position: 0, content: 'y' }, 'u1', 'A')

    expect(result.operations).toHaveLength(1000)
    // the newest entry is kept, the oldest one is dropped
    expect(result.operations[0].operation.content).toBe('y')
    expect(result.operations[999].id).toBe('op998')
  })

  it('increments the revision exactly once per applied operation', () => {
    let doc = emptyDoc('Hello')
    doc = applyOperation(doc, { type: 'insert', position: 0, content: 'a' }, 'u1', 'A')
    doc = applyOperation(doc, { type: 'retain', position: 0 }, 'u1', 'A')

    expect(doc.revision).toBe(2)
  })
})

// ============================================================================
// composeOperations — boundaries
// ============================================================================

describe('composeOperations — boundaries', () => {
  it('returns op1 unchanged when op2 is retain', () => {
    const op1: Operation = { type: 'delete', position: 2, length: 3 }

    expect(composeOperations(op1, { type: 'retain', position: 4 })).toEqual(op1)
  })

  it('offsets op2 by the retain amount when op1 is retain', () => {
    const result = composeOperations({ type: 'retain', position: 5 }, {
      type: 'insert',
      position: 3,
      content: 'abc',
    })

    expect(result.position).toBe(8)
  })

  it('never produces a negative position when op1 deletes', () => {
    const result = composeOperations({ type: 'delete', position: 5, length: 10 }, {
      type: 'insert',
      position: 2,
      content: 'abc',
    })

    expect(result.position).toBe(0)
  })

  it('offsets op2 by the inserted length when op1 inserts', () => {
    const result = composeOperations({ type: 'insert', position: 0, content: 'abcde' }, {
      type: 'delete',
      position: 10,
      length: 2,
    })

    expect(result.position).toBe(15)
  })
})

// ============================================================================
// DocumentManager — boundaries
// ============================================================================

describe('DocumentManager — boundaries', () => {
  let documentManager: DocumentManager

  beforeEach(() => {
    documentManager = new DocumentManager()
  })

  it('does not overwrite the content of an existing document', () => {
    documentManager.getDocument('doc1', 'First')
    const document = documentManager.getDocument('doc1', 'Second')

    expect(document.content).toBe('First')
  })

  it('creates independent documents per id', () => {
    documentManager.getDocument('doc1', 'A')
    documentManager.getDocument('doc2', 'B')

    expect(documentManager.getDocument('doc1').content).toBe('A')
    expect(documentManager.getDocument('doc2').content).toBe('B')
  })

  it('returns an empty history for an unknown document', () => {
    expect(documentManager.getOperationHistory('nope')).toEqual([])
  })

  it('filters the history strictly after the given revision', () => {
    documentManager.getDocument('doc1', 'Hello')
    documentManager.updateDocument('doc1', { type: 'insert', position: 0, content: 'a' }, 'u1', 'A')
    documentManager.updateDocument('doc1', { type: 'insert', position: 0, content: 'b' }, 'u1', 'A')
    documentManager.updateDocument('doc1', { type: 'insert', position: 0, content: 'c' }, 'u1', 'A')

    expect(documentManager.getOperationHistory('doc1', 0)).toHaveLength(3)
    expect(documentManager.getOperationHistory('doc1', 2)).toHaveLength(1)
    expect(documentManager.getOperationHistory('doc1', 3)).toHaveLength(0)
  })

  it('recreates a document after it was deleted', () => {
    documentManager.getDocument('doc1', 'Hello')
    documentManager.deleteDocument('doc1')
    const document = documentManager.getDocument('doc1', 'Fresh')

    expect(document.content).toBe('Fresh')
    expect(document.revision).toBe(0)
  })

  it('resets the revision after a delete + recreate', () => {
    documentManager.getDocument('doc1', 'Hello')
    documentManager.updateDocument('doc1', { type: 'insert', position: 0, content: 'a' }, 'u1', 'A')
    documentManager.deleteDocument('doc1')
    const document = documentManager.getDocument('doc1')

    expect(document.revision).toBe(0)
    expect(document.operations).toEqual([])
  })
})

// ============================================================================
// CursorManager — boundaries
// ============================================================================

describe('CursorManager — boundaries', () => {
  let cursorManager: CursorManager

  beforeEach(() => {
    cursorManager = new CursorManager()
  })

  it('overwrites the cursor of the same user in the same room', () => {
    cursorManager.updateCursor('room1', 'user1', 'John', 10)
    cursorManager.updateCursor('room1', 'user1', 'John', 25)

    const cursors = cursorManager.getRoomCursors('room1')

    expect(cursors).toHaveLength(1)
    expect(cursors[0].position).toBe(25)
  })

  it('keeps users of different rooms isolated', () => {
    cursorManager.updateCursor('room1', 'user1', 'John', 10)
    cursorManager.updateCursor('room2', 'user1', 'John', 20)

    expect(cursorManager.getRoomCursors('room1')).toHaveLength(1)
    expect(cursorManager.getRoomCursors('room2')).toHaveLength(1)
  })

  it('honours an explicitly provided color', () => {
    const cursor = cursorManager.updateCursor('room1', 'user1', 'John', 10, undefined, '#123456')

    expect(cursor.color).toBe('#123456')
  })

  it('produces a hex color for every distinct user', () => {
    const users = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm']
    const colors = users.map((id) => cursorManager.updateCursor('room1', id, id, 0).color)

    colors.forEach((color) => expect(color).toMatch(/^#[0-9a-f]{6}$/i))
    // different users must not all collapse onto the same color
    expect(new Set(colors).size).toBeGreaterThan(1)
  })

  it('derives the color from the user id, not from insertion order', () => {
    const first = cursorManager.updateCursor('room1', 'user-alpha', 'A', 0).color
    const second = cursorManager.updateCursor('room1', 'user-beta', 'B', 0).color

    expect(first).not.toBe(second)
  })

  it('is a no-op when removing a cursor of an unknown user', () => {
    cursorManager.updateCursor('room1', 'user1', 'John', 10)
    cursorManager.removeCursor('room1', 'nobody')

    expect(cursorManager.getRoomCursors('room1')).toHaveLength(1)
  })

  it('is a no-op when removing a cursor from an unknown room', () => {
    expect(() => cursorManager.removeCursor('nope', 'user1')).not.toThrow()
  })

  it('removes only the requested user and keeps the room alive', () => {
    cursorManager.updateCursor('room1', 'user1', 'John', 10)
    cursorManager.updateCursor('room1', 'user2', 'Jane', 20)
    cursorManager.removeCursor('room1', 'user1')

    const cursors = cursorManager.getRoomCursors('room1')

    expect(cursors).toHaveLength(1)
    expect(cursors[0].userId).toBe('user2')
  })
})

// ============================================================================
// PresenceManager — boundaries
// ============================================================================

describe('PresenceManager — boundaries', () => {
  let presenceManager: PresenceManager

  beforeEach(() => {
    presenceManager = new PresenceManager()
  })

  it('ignores markOffline for an unknown user', () => {
    expect(() => presenceManager.markOffline('nobody')).not.toThrow()
    expect(presenceManager.getPresence('nobody')).toBeUndefined()
  })

  it('keeps a user online when updating presence again', () => {
    presenceManager.updatePresence('user1', 'John', 'online')
    presenceManager.updatePresence('user1', 'John', 'online')

    expect(presenceManager.getOnlineUsers()).toHaveLength(1)
  })

  it('resets the typing flag when presence is updated without the flag', () => {
    presenceManager.updatePresence('user1', 'John', 'online', true)
    const presence = presenceManager.updatePresence('user1', 'John', 'online')

    expect(presence.isTyping).toBe(false)
  })

  it('treats away and busy users as online', () => {
    presenceManager.updatePresence('user1', 'John', 'away')
    presenceManager.updatePresence('user2', 'Jane', 'busy')

    expect(presenceManager.getOnlineUsers()).toHaveLength(2)
  })

  it('excludes offline users from the online list', () => {
    presenceManager.updatePresence('user1', 'John', 'online')
    presenceManager.markOffline('user1')

    expect(presenceManager.getOnlineUsers()).toHaveLength(0)
  })

  it('only returns presence for users that are actually in the room', () => {
    presenceManager.updatePresence('user1', 'John', 'online')
    presenceManager.updatePresence('user2', 'Jane', 'online')

    const roomUsers = new Map([
      ['user1', { id: 'user1', name: 'John', lastActive: Date.now() }],
    ])

    const users = presenceManager.getRoomUsers('room1', roomUsers)

    expect(users).toHaveLength(1)
    expect(users[0].userId).toBe('user1')
  })

  it('returns an empty list for a room with no known users', () => {
    presenceManager.updatePresence('user1', 'John', 'online')

    expect(presenceManager.getRoomUsers('room1', new Map())).toEqual([])
  })

  it('does not clean up an online user even when stale', () => {
    presenceManager.updatePresence('user1', 'John', 'online')
    const presence = presenceManager.getPresence('user1')
    expect(presence).toBeDefined()
    presence!.lastSeen = new Date(Date.now() - 60 * 60 * 1000)

    expect(presenceManager.cleanupInactive()).toBe(0)
    expect(presenceManager.getPresence('user1')).toBeDefined()
  })

  it('cleans up an offline user that has been stale', () => {
    presenceManager.updatePresence('user1', 'John', 'offline')
    presenceManager.getPresence('user1')!.lastSeen = new Date(Date.now() - 31 * 60 * 1000)

    expect(presenceManager.cleanupInactive()).toBe(1)
    expect(presenceManager.getPresence('user1')).toBeUndefined()
  })

  it('returns 0 when there is nothing to clean up', () => {
    presenceManager.updatePresence('user1', 'John', 'online')

    expect(presenceManager.cleanupInactive()).toBe(0)
  })
})

// ============================================================================
// CollaborationManager — boundaries
// ============================================================================

describe('CollaborationManager — boundaries', () => {
  let collaborationManager: CollaborationManager

  beforeEach(() => {
    collaborationManager = new CollaborationManager()
  })

  it('returns an empty room state for an unknown room', () => {
    const state = collaborationManager.getRoomState('nope')

    expect(state.cursors).toEqual([])
    expect(state.presence).toEqual([])
  })

  it('keeps documents isolated per document id', () => {
    collaborationManager.handleOperation('doc1', { type: 'insert', position: 0, content: 'A' }, 'u1', 'A')
    collaborationManager.handleOperation('doc2', { type: 'insert', position: 0, content: 'B' }, 'u1', 'A')

    expect(collaborationManager.getDocuments().getDocument('doc1').content).toBe('A')
    expect(collaborationManager.getDocuments().getDocument('doc2').content).toBe('B')
  })

  it('returns the operation entry of the applied operation', () => {
    const { operationEntry } = collaborationManager.handleOperation(
      'doc1',
      { type: 'insert', position: 0, content: 'A' },
      'u1',
      'A'
    )

    expect(operationEntry.userId).toBe('u1')
    expect(operationEntry.revision).toBe(1)
  })

  it('only removes the disconnecting user from the cursor room', () => {
    collaborationManager.updateCursor('room1', 'user1', 'John', 10)
    collaborationManager.updateCursor('room1', 'user2', 'Jane', 20)
    collaborationManager.updatePresence('user1', 'John', 'online')
    collaborationManager.updatePresence('user2', 'Jane', 'online')

    collaborationManager.handleDisconnect('user1', ['room1'])

    const cursors = collaborationManager.getCursors().getRoomCursors('room1')
    expect(cursors).toHaveLength(1)
    expect(cursors[0].userId).toBe('user2')
  })

  it('marks the user offline on disconnect', () => {
    collaborationManager.updatePresence('user1', 'John', 'online')
    collaborationManager.handleDisconnect('user1', [])

    expect(collaborationManager.getPresence().getPresence('user1')!.status).toBe('offline')
  })

  it('is a no-op when disconnecting from a room the user is not in', () => {
    collaborationManager.updateCursor('room1', 'user1', 'John', 10)

    expect(() => collaborationManager.handleDisconnect('user1', ['room2'])).not.toThrow()
    expect(collaborationManager.getCursors().getRoomCursors('room1')).toHaveLength(1)
  })

  it('lists only online users in the room state presence', () => {
    collaborationManager.updatePresence('user1', 'John', 'online')
    collaborationManager.updatePresence('user2', 'Jane', 'online')
    collaborationManager.updatePresence('user3', 'Bob', 'offline')

    const state = collaborationManager.getRoomState('room1')

    expect(state.presence).toHaveLength(2)
  })
})

// ============================================================================
// Singleton
// ============================================================================

describe('collaboration manager singleton', () => {
  beforeEach(() => {
    resetCollaborationManager()
  })

  it('returns the same instance on repeated calls', () => {
    expect(getCollaborationManager()).toBe(getCollaborationManager())
  })

  it('creates a fresh instance after a reset', () => {
    const first = getCollaborationManager()
    resetCollaborationManager()
    const second = getCollaborationManager()

    expect(second).not.toBe(first)
  })

  it('does not leak documents across resets', () => {
    getCollaborationManager().handleOperation('doc1', { type: 'insert', position: 0, content: 'A' }, 'u1', 'A')
    resetCollaborationManager()

    expect(getCollaborationManager().getDocuments().getDocument('doc1').content).toBe('')
  })
})
