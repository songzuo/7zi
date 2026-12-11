/**
 * T758 RoomJoinPanel tests
 * Real rendering/input: join-by-id form (trim, inviteCode payload, clearing,
 * disabled states), room list cards (joined/full/private/owner states),
 * search + type/visibility filters, empty states.
 * next-intl mocked globally in setup -> t(key) returns the key itself.
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const names = ['Search','Users','Clock','ArrowRight','CheckCircle','AlertCircle','Lock','Globe','Loader2']
  const out: any = { ...actual }
  for (const n of names) if (!out[n]) out[n] = Stub
  return out
})

import { RoomJoinPanel } from '../RoomJoinPanel'
import type { Room, RoomParticipant } from '@/lib/websocket/rooms'

const part = (id: string): RoomParticipant => ({
  id, name: `U${id}`, color: '#111', role: 'member', joinedAt: new Date(), isTyping: false, lastActivity: new Date(), isOnline: true,
})
function makeRoom(over: Partial<Room> = {}): Room {
  const n = over.participants ? over.participants.size : 2
  return {
    id: 'room-1', name: 'Alpha Room', type: 'chat', documentId: 'd1', visibility: 'public',
    ownerId: 'owner1', participants: new Map([['a', part('a')], ['b', part('b')]]),
    data: { content: '', revision: 1 },
    config: { maxParticipants: 10, allowGuests: true, messageHistoryEnabled: true, autoCleanupMinutes: 30 },
    createdAt: new Date(), updatedAt: new Date(), lastActivity: new Date(Date.now() - 5 * 60000),
    invites: new Set(), ...over,
  } as Room
}
const base = { currentUserId: 'u1', currentUserName: 'Me', onJoin: vi.fn() }
const renderPanel = (props: any = {}) => render(<RoomJoinPanel {...base} {...props} />)
const fillAndSubmit = (roomId: string, invite = '') => {
  const inputs = screen.getAllByRole('textbox')
  fireEvent.change(inputs[0], { target: { value: roomId } })
  if (invite) fireEvent.change(inputs[1], { target: { value: invite } })
  fireEvent.click(screen.getByRole('button', { name: /join$/ }))
}

describe('RoomJoinPanel join-by-id form', () => {
  it('submits trimmed roomId and clears inputs after success', async () => {
    const onJoin = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onJoin })
    fillAndSubmit('  room-99  ')
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ roomId: 'room-99', inviteCode: undefined }))
    await waitFor(() => expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe(''))
  })
  it('submits inviteCode when provided (trimmed)', async () => {
    const onJoin = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onJoin })
    fillAndSubmit('r1', '  CODE42 ')
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ roomId: 'r1', inviteCode: 'CODE42' }))
  })
  it('submit button disabled until roomId non-empty, and disabled while isLoading', () => {
    const { rerender } = renderPanel({})
    const btn = screen.getByRole('button', { name: /join$/ }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'x' } })
    expect((screen.getByRole('button', { name: /join$/ }) as HTMLButtonElement).disabled).toBe(false)
    rerender(<RoomJoinPanel {...base} isLoading />)
    expect((screen.getByRole('button', { name: /join$/ }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).disabled).toBe(true)
  })
  it('whitespace-only roomId keeps submit disabled', () => {
    renderPanel({})
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: '   ' } })
    expect((screen.getByRole('button', { name: /join$/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('RoomJoinPanel room list states', () => {
  const rooms = [
    makeRoom({ id: 'r-open', name: 'Open Room', visibility: 'public' }),
    makeRoom({ id: 'r-joined', name: 'Joined Room', visibility: 'public' }),
    makeRoom({ id: 'r-full', name: 'Full Room', visibility: 'public',
      participants: new Map(Array.from({ length: 10 }, (_, i) => [`u${i}`, part(`u${i}`)])) }),
    makeRoom({ id: 'r-priv', name: 'Private Room', visibility: 'private' }),
    makeRoom({ id: 'r-owned', name: 'Owned Room', visibility: 'public', ownerId: 'u1' }),
  ]
  it('renders cards with type label, id, participant count and relative time', () => {
    renderPanel({ availableRooms: rooms, joinedRoomIds: ['r-joined'] })
    expect(screen.getByText('Open Room')).toBeInTheDocument()
    expect(screen.getByText(/聊天室 · ID: r-open/)).toBeInTheDocument()
    expect(screen.getAllByText(/5 分钟前/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/2\/10/).length).toBeGreaterThan(0)
  })
  it('joined room shows 已加入 and no join button for it', () => {
    renderPanel({ availableRooms: rooms, joinedRoomIds: ['r-joined'] })
    expect(screen.getByText('已加入')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /joinRoom/ }).length).toBeLessThan(rooms.length)
  })
  it('full room shows 已满; private shows 需邀请; owner room has no join button', () => {
    renderPanel({ availableRooms: rooms, joinedRoomIds: ['r-joined'] })
    expect(screen.getByText('已满')).toBeInTheDocument()
    expect(screen.getByText('需邀请')).toBeInTheDocument()
    // join buttons: open + private only (joined/full/owned excluded)
    expect(screen.getAllByRole('button', { name: /joinRoom/ }).length).toBe(2)
  })
  it('clicking a card join button calls onJoin({roomId})', async () => {
    const onJoin = vi.fn().mockResolvedValue(undefined)
    renderPanel({ availableRooms: rooms, onJoin })
    fireEvent.click(screen.getAllByRole('button', { name: /joinRoom/ })[0])
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ roomId: 'r-open' }))
  })
  it('empty availableRooms shows noAvailableRooms empty state', () => {
    renderPanel({ availableRooms: [] })
    expect(screen.getByText(/noAvailableRooms/)).toBeInTheDocument()
    expect(screen.getByText(/createRoomOrInvite/)).toBeInTheDocument()
  })
})

describe('RoomJoinPanel search & filters', () => {
  const rooms = [
    makeRoom({ id: 'r1', name: 'Alpha Chat', type: 'chat', visibility: 'public' }),
    makeRoom({ id: 'r2', name: 'Beta Task', type: 'task', visibility: 'private' }),
  ]
  it('search filters by name (case-insensitive) and shows noRoomsFound when empty', () => {
    renderPanel({ availableRooms: rooms })
    const search = screen.getByPlaceholderText(/searchPlaceholder/)
    fireEvent.change(search, { target: { value: 'ALPHA' } })
    expect(screen.getByText('Alpha Chat')).toBeInTheDocument()
    expect(screen.queryByText('Beta Task')).not.toBeInTheDocument()
    fireEvent.change(search, { target: { value: 'zzz-no-match' } })
    expect(screen.getByText(/noRoomsFound/)).toBeInTheDocument()
    expect(screen.queryByText('Alpha Chat')).not.toBeInTheDocument()
  })
  it('search matches room id too', () => {
    renderPanel({ availableRooms: rooms })
    fireEvent.change(screen.getByPlaceholderText(/searchPlaceholder/), { target: { value: 'r2' } })
    expect(screen.getByText('Beta Task')).toBeInTheDocument()
    expect(screen.queryByText('Alpha Chat')).not.toBeInTheDocument()
  })
  it('type and visibility filters narrow the list', () => {
    renderPanel({ availableRooms: rooms })
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: 'task' } })
    expect(screen.getByText('Beta Task')).toBeInTheDocument()
    expect(screen.queryByText('Alpha Chat')).not.toBeInTheDocument()
    fireEvent.change(selects[0], { target: { value: 'all' } })
    fireEvent.change(selects[1], { target: { value: 'private' } })
    expect(screen.getByText('Beta Task')).toBeInTheDocument()
    expect(screen.queryByText('Alpha Chat')).not.toBeInTheDocument()
  })
  it('showSearch/showFilters=false hides controls but keeps list', () => {
    renderPanel({ availableRooms: rooms, showSearch: false, showFilters: false })
    expect(screen.queryByPlaceholderText(/searchPlaceholder/)).not.toBeInTheDocument()
    expect(screen.queryAllByRole('combobox')).toHaveLength(0)
    expect(screen.getByText('Alpha Chat')).toBeInTheDocument()
  })
})
