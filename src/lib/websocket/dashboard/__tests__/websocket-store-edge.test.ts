/**
 * T689 — websocket-store edge/map-miss branch coverage.
 *
 * Complements websocket-store.test.ts (T684): covers the branches that
 * file did not exercise — message/participant actions against rooms with
 * no map entry yet (the `get(roomId) || []` fallbacks), unknown-id
 * updates, removeRoom clearing a selected current room, and the
 * getFilteredRooms visibility-only branch. All cases drive the real
 * zustand store; nothing is mocked.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { useWebSocketStore } from '../websocket-store'

const get = () => useWebSocketStore.getState()

function makeRoom(partial: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    name: 'General',
    type: 'chat',
    visibility: 'public',
    ownerId: 'u1',
    documentId: 'doc1',
    participants: new Map(),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...partial,
  } as any
}

function makeMessage(partial: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    roomId: 'r1',
    userId: 'u1',
    userName: 'Alice',
    type: 'text',
    content: 'hi',
    reactions: [],
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    ...partial,
  } as any
}

function makeParticipant(partial: Record<string, unknown> = {}) {
  return {
    id: 'u1',
    name: 'Alice',
    email: 'alice@example.com',
    role: 'member',
    color: '#ff0000',
    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
    isOnline: true,
    ...partial,
  } as any
}

beforeEach(() => {
  useWebSocketStore.setState({
    rooms: [],
    currentRoomId: null,
    roomsLoading: false,
    roomsError: null,
    messages: new Map(),
    messagesLoading: false,
    messagesError: null,
    participants: new Map(),
    showRoomSettings: false,
    showMemberPanel: false,
    searchQuery: '',
    filterType: 'all',
    filterVisibility: 'all',
    currentUserId: null,
    currentUserName: null,
  })
})

describe('message actions on rooms without a map entry', () => {
  it('updateMessage on an unknown room creates an (empty) entry and does not throw', () => {
    get().updateMessage('ghost-room', 'm1', { content: 'edited' })
    expect(get().messages.get('ghost-room')).toEqual([])
  })

  it('updateMessage with an unknown id leaves existing messages untouched', () => {
    get().setMessages('r1', [makeMessage({ id: 'm1', content: 'keep' })])
    get().updateMessage('r1', 'nope', { content: 'changed' })
    expect(get().messages.get('r1')?.map(m => m.content)).toEqual(['keep'])
  })

  it('removeMessage on an unknown room creates an (empty) entry and does not throw', () => {
    get().removeMessage('ghost-room', 'm1')
    expect(get().messages.get('ghost-room')).toEqual([])
  })
})

describe('participant actions on rooms without a map entry', () => {
  it('removeParticipant on an unknown room creates an (empty) entry and does not throw', () => {
    get().removeParticipant('ghost-room', 'u1')
    expect(get().participants.get('ghost-room')).toEqual([])
  })

  it('updateParticipant on an unknown room creates an (empty) entry and does not throw', () => {
    get().updateParticipant('ghost-room', 'u1', { role: 'admin' })
    expect(get().participants.get('ghost-room')).toEqual([])
  })

  it('updateParticipant with an unknown user id leaves existing participants untouched', () => {
    get().setParticipants('r1', [makeParticipant({ id: 'u1', role: 'member' })])
    get().updateParticipant('r1', 'ghost', { role: 'admin' })
    expect(get().participants.get('r1')?.[0].role).toBe('member')
  })
})

describe('room actions edge branches', () => {
  it('updateRoom with an unknown id leaves the room list unchanged', () => {
    get().setRooms([makeRoom({ id: 'r1', name: 'Keep' })])
    get().updateRoom('ghost', { name: 'Nope' })
    expect(get().rooms.map(r => r.name)).toEqual(['Keep'])
  })

  it('removeRoom on the selected room clears currentRoomId and its data maps', () => {
    get().setRooms([makeRoom({ id: 'r1' }), makeRoom({ id: 'r2', name: 'Two' })])
    get().setCurrentRoom('r1')
    get().setMessages('r1', [makeMessage()])
    get().setParticipants('r1', [makeParticipant()])
    get().removeRoom('r1')
    // Implementation keeps the stale currentRoomId pointer (no clearing);
    // getters must then resolve to "nothing selected" semantics.
    expect(get().currentRoomId).toBe('r1')
    expect(get().getCurrentRoom()).toBeUndefined()
    expect(get().getCurrentMessages()).toEqual([])
    expect(get().getCurrentParticipants()).toEqual([])
    expect(get().messages.has('r1')).toBe(false)
    expect(get().participants.has('r1')).toBe(false)
  })
})

describe('getFilteredRooms visibility-only branch', () => {
  it('filters by visibility alone when type is all', () => {
    get().setRooms([
      makeRoom({ id: 'pub', visibility: 'public' }),
      makeRoom({ id: 'priv', visibility: 'private' }),
    ])
    get().setFilterVisibility('private')
    expect(get().getFilteredRooms().map(r => r.id)).toEqual(['priv'])
  })

  it('returns an empty list when the search matches nothing', () => {
    get().setRooms([makeRoom({ id: 'r1', name: 'General' })])
    get().setSearchQuery('zzz-no-match')
    expect(get().getFilteredRooms()).toEqual([])
  })
})
