import { describe, it, expect, beforeEach } from 'vitest'
import { useWebSocketStore, selectCurrentRoom, selectCurrentMessages, selectCurrentParticipants, selectFilteredRooms } from '../websocket-store'

const get = () => useWebSocketStore.getState()

function makeRoom(partial: Record<string, unknown> = {}) {
  return {
    id: 'r1',
    name: 'General Chat',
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
    content: 'hello',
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

describe('initial state', () => {
  it('starts empty with null current room/user and all filters open', () => {
    const s = get()
    expect(s.rooms).toEqual([])
    expect(s.currentRoomId).toBeNull()
    expect(s.currentUserId).toBeNull()
    expect(s.messages.size).toBe(0)
    expect(s.participants.size).toBe(0)
    expect(s.showRoomSettings).toBe(false)
    expect(s.showMemberPanel).toBe(false)
    expect(s.filterType).toBe('all')
    expect(s.filterVisibility).toBe('all')
    expect(s.searchQuery).toBe('')
  })
})

describe('room actions', () => {
  it('setRooms replaces the list and clears loading/error flags', () => {
    useWebSocketStore.setState({ roomsLoading: true, roomsError: 'boom' })
    get().setRooms([makeRoom()])
    expect(get().rooms).toHaveLength(1)
    expect(get().roomsLoading).toBe(false)
    expect(get().roomsError).toBeNull()
  })

  it('addRoom appends without disturbing existing rooms', () => {
    get().addRoom(makeRoom({ id: 'r1' }))
    get().addRoom(makeRoom({ id: 'r2', name: 'Second' }))
    expect(get().rooms.map(r => r.id)).toEqual(['r1', 'r2'])
  })

  it('updateRoom merges partial updates into the matching room only', () => {
    get().setRooms([makeRoom({ id: 'r1' }), makeRoom({ id: 'r2', name: 'Second' })])
    get().updateRoom('r2', { name: 'Renamed' })
    expect(get().rooms[0].name).toBe('General Chat')
    expect(get().rooms[1].name).toBe('Renamed')
  })

  it('removeRoom drops the room plus its messages and participants maps', () => {
    get().setRooms([makeRoom({ id: 'r1' }), makeRoom({ id: 'r2' })])
    get().setMessages('r1', [makeMessage()])
    get().setParticipants('r2', [makeParticipant()])
    get().removeRoom('r1')
    expect(get().rooms.map(r => r.id)).toEqual(['r2'])
    expect(get().messages.has('r1')).toBe(false)
    expect(get().participants.has('r2')).toBe(true)
  })

  it('setCurrentRoom sets (and can clear) the current room id', () => {
    get().setCurrentRoom('r1')
    expect(get().currentRoomId).toBe('r1')
    get().setCurrentRoom(null)
    expect(get().currentRoomId).toBeNull()
  })

  it('setRoomsError stores the error and stops loading; setRoomsLoading toggles flag', () => {
    get().setRoomsLoading(true)
    expect(get().roomsLoading).toBe(true)
    get().setRoomsError('network down')
    expect(get().roomsError).toBe('network down')
    expect(get().roomsLoading).toBe(false)
  })
})

describe('message actions', () => {
  it('setMessages stores per room and clears loading/error', () => {
    useWebSocketStore.setState({ messagesLoading: true, messagesError: 'x' })
    get().setMessages('r1', [makeMessage({ id: 'm1' }), makeMessage({ id: 'm2' })])
    expect(get().messages.get('r1')).toHaveLength(2)
    expect(get().messagesLoading).toBe(false)
    expect(get().messagesError).toBeNull()
  })

  it('addMessage appends to the room list, creating it when absent, without mutating the prior array', () => {
    get().setMessages('r1', [makeMessage({ id: 'm1' })])
    const before = get().messages.get('r1')
    get().addMessage('r1', makeMessage({ id: 'm2' }))
    get().addMessage('r-new-room', makeMessage({ id: 'm3', roomId: 'r-new-room' }))
    expect(get().messages.get('r1')?.map(m => m.id)).toEqual(['m1', 'm2'])
    expect(before).toHaveLength(1)
    expect(get().messages.get('r-new-room')).toHaveLength(1)
  })

  it('updateMessage merges updates into the matching message only', () => {
    get().setMessages('r1', [makeMessage({ id: 'm1' }), makeMessage({ id: 'm2', content: 'keep' })])
    get().updateMessage('r1', 'm1', { content: 'edited' })
    const msgs = get().messages.get('r1')!
    expect(msgs[0].content).toBe('edited')
    expect(msgs[1].content).toBe('keep')
  })

  it('removeMessage filters the message out of its room', () => {
    get().setMessages('r1', [makeMessage({ id: 'm1' }), makeMessage({ id: 'm2' })])
    get().removeMessage('r1', 'm1')
    expect(get().messages.get('r1')?.map(m => m.id)).toEqual(['m2'])
  })

  it('removeMessage on an unknown message leaves the list intact', () => {
    get().setMessages('r1', [makeMessage({ id: 'm1' })])
    get().removeMessage('r1', 'ghost')
    expect(get().messages.get('r1')).toHaveLength(1)
  })

  it('setMessagesError stores error and clears loading', () => {
    get().setMessagesLoading(true)
    get().setMessagesError('fetch failed')
    expect(get().messagesError).toBe('fetch failed')
    expect(get().messagesLoading).toBe(false)
  })

  it('setMessagesLoading toggles the flag', () => {
    get().setMessagesLoading(true)
    expect(get().messagesLoading).toBe(true)
    get().setMessagesLoading(false)
    expect(get().messagesLoading).toBe(false)
  })
})

describe('participant actions', () => {
  it('setParticipants stores the list for the room', () => {
    get().setParticipants('r1', [makeParticipant({ id: 'u1' }), makeParticipant({ id: 'u2', name: 'Bob' })])
    expect(get().participants.get('r1')).toHaveLength(2)
  })

  it('addParticipant appends and de-duplicates by participant id', () => {
    get().addParticipant('r1', makeParticipant({ id: 'u1' }))
    get().addParticipant('r1', makeParticipant({ id: 'u1', name: 'Alice Again' }))
    get().addParticipant('r1', makeParticipant({ id: 'u2', name: 'Bob' }))
    const list = get().participants.get('r1')!
    expect(list.map(p => p.id)).toEqual(['u1', 'u2'])
  })

  it('removeParticipant removes by user id', () => {
    get().setParticipants('r1', [makeParticipant({ id: 'u1' }), makeParticipant({ id: 'u2' })])
    get().removeParticipant('r1', 'u1')
    expect(get().participants.get('r1')?.map(p => p.id)).toEqual(['u2'])
  })

  it('updateParticipant merges updates into the matching participant only', () => {
    get().setParticipants('r1', [makeParticipant({ id: 'u1', role: 'member' }), makeParticipant({ id: 'u2', role: 'member' })])
    get().updateParticipant('r1', 'u2', { role: 'admin' })
    const list = get().participants.get('r1')!
    expect(list[0].role).toBe('member')
    expect(list[1].role).toBe('admin')
  })
})

describe('current user and UI state', () => {
  it('setCurrentUser stores id and name', () => {
    get().setCurrentUser('u9', 'Carol')
    expect(get().currentUserId).toBe('u9')
    expect(get().currentUserName).toBe('Carol')
  })

  it('toggleRoomSettings flips by default and honors an explicit value', () => {
    get().toggleRoomSettings()
    expect(get().showRoomSettings).toBe(true)
    get().toggleRoomSettings()
    expect(get().showRoomSettings).toBe(false)
    get().toggleRoomSettings(true)
    expect(get().showRoomSettings).toBe(true)
    get().toggleRoomSettings(true)
    expect(get().showRoomSettings).toBe(true)
  })

  it('toggleMemberPanel flips and honors explicit false', () => {
    get().toggleMemberPanel()
    expect(get().showMemberPanel).toBe(true)
    get().toggleMemberPanel(false)
    expect(get().showMemberPanel).toBe(false)
  })

  it('search query and filters can be set', () => {
    get().setSearchQuery('gen')
    get().setFilterType('chat')
    get().setFilterVisibility('private')
    expect(get().searchQuery).toBe('gen')
    expect(get().filterType).toBe('chat')
    expect(get().filterVisibility).toBe('private')
  })
})

describe('getters and selectors', () => {
  it('getCurrentRoom returns the room matching currentRoomId, undefined otherwise', () => {
    get().setRooms([makeRoom({ id: 'r1' }), makeRoom({ id: 'r2', name: 'Two' })])
    expect(get().getCurrentRoom()).toBeUndefined()
    get().setCurrentRoom('r2')
    expect(get().getCurrentRoom()?.name).toBe('Two')
  })

  it('getCurrentMessages / getCurrentParticipants return [] when nothing is selected', () => {
    get().setMessages('r1', [makeMessage()])
    get().setParticipants('r1', [makeParticipant()])
    expect(get().getCurrentMessages()).toEqual([])
    expect(get().getCurrentParticipants()).toEqual([])
  })

  it('getCurrentMessages / getCurrentParticipants return the current room data', () => {
    get().setCurrentRoom('r1')
    get().setMessages('r1', [makeMessage({ id: 'm1' })])
    get().setParticipants('r1', [makeParticipant({ id: 'u1' })])
    expect(get().getCurrentMessages().map(m => m.id)).toEqual(['m1'])
    expect(get().getCurrentParticipants().map(p => p.id)).toEqual(['u1'])
  })

  it('getFilteredRooms applies search by name (case-insensitive)', () => {
    get().setRooms([
      makeRoom({ id: 'r1', name: 'General Chat' }),
      makeRoom({ id: 'r2', name: 'Random Talk' }),
    ])
    get().setSearchQuery('GENERAL')
    expect(get().getFilteredRooms().map(r => r.id)).toEqual(['r1'])
  })

  it('getFilteredRooms matches search against room id when name misses', () => {
    get().setRooms([
      makeRoom({ id: 'room-alpha', name: 'One' }),
      makeRoom({ id: 'room-beta', name: 'Two' }),
    ])
    get().setSearchQuery('beta')
    expect(get().getFilteredRooms().map(r => r.id)).toEqual(['room-beta'])
  })

  it('getFilteredRooms applies type and visibility filters together', () => {
    get().setRooms([
      makeRoom({ id: 'r1', type: 'chat', visibility: 'public' }),
      makeRoom({ id: 'r2', type: 'doc', visibility: 'public' }),
      makeRoom({ id: 'r3', type: 'chat', visibility: 'private' }),
    ])
    get().setFilterType('chat')
    expect(get().getFilteredRooms().map(r => r.id)).toEqual(['r1', 'r3'])
    get().setFilterVisibility('private')
    expect(get().getFilteredRooms().map(r => r.id)).toEqual(['r3'])
  })

  it('getFilteredRooms returns everything when filters are all/empty', () => {
    get().setRooms([makeRoom({ id: 'r1' }), makeRoom({ id: 'r2', type: 'doc' })])
    expect(get().getFilteredRooms()).toHaveLength(2)
  })

  it('exported selectors delegate to the store getters', () => {
    get().setRooms([makeRoom({ id: 'r1', name: 'Alpha' })])
    get().setCurrentRoom('r1')
    get().setMessages('r1', [makeMessage({ id: 'm1' })])
    get().setParticipants('r1', [makeParticipant({ id: 'u1' })])
    const state = get()
    expect(selectCurrentRoom(state)?.id).toBe('r1')
    expect(selectCurrentMessages(state).map(m => m.id)).toEqual(['m1'])
    expect(selectCurrentParticipants(state).map(p => p.id)).toEqual(['u1'])
    expect(selectFilteredRooms(state).map(r => r.id)).toEqual(['r1'])
  })
})
