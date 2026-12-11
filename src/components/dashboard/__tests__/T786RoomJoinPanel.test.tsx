/**
 * T786 RoomJoinPanel tests — gap-fill beyond T758 (13 cases).
 * T758 already covered: trimmed roomId submit + clear, inviteCode payload,
 * submit disabled until non-empty / while loading, whitespace-only roomId,
 * card type/id/count/time render, joined/full/private badges + join-button
 * count==2, first card join payload, empty availableRooms message,
 * search by name/id, type+visibility filters, showSearch/showFilters hide.
 * This file covers uncovered branches: rejection keeps inputs, whitespace
 * invite -> undefined, non-public variants (invite-only), all six type
 * labels + visibility filter values, combined search+type+visibility
 * derivation with exact filtered-count stat, search clear restores list,
 * capacity derivation (size-1 not full, over-capacity still 已满), card join
 * disabled while loading, owner+private/joined precedence, time buckets,
 * isLoading hides empty state and disables filters/search, invite input
 * disabled while loading, custom className. No error prop exists (source).
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const out: any = { ...actual }
  for (const n of ['Search','Users','Clock','ArrowRight','CheckCircle','AlertCircle','Lock','Globe','Loader2']) if (!out[n]) out[n] = Stub
  return out
})

import { RoomJoinPanel } from '../RoomJoinPanel'
import type { Room, RoomParticipant } from '@/lib/websocket/rooms'

const part = (id: string): RoomParticipant => ({
  id, name: `U${id}`, color: '#111', role: 'member', joinedAt: new Date(), isTyping: false, lastActivity: new Date(), isOnline: true,
})
const participantsOf = (n: number) => new Map(Array.from({ length: n }, (_, i) => [`u${i}`, part(`u${i}`)]))
function makeRoom(over: Partial<Room> = {}): Room {
  return {
    id: 'room-1', name: 'Alpha Room', type: 'chat', documentId: 'd1', visibility: 'public',
    ownerId: 'owner1', participants: participantsOf(2),
    data: { content: '', revision: 1 },
    config: { maxParticipants: 10, allowGuests: true, messageHistoryEnabled: true, autoCleanupMinutes: 30 },
    createdAt: new Date(), updatedAt: new Date(), lastActivity: new Date(Date.now() - 5 * 60000),
    invites: new Set(), ...over,
  } as Room
}
const base = { currentUserId: 'u1', currentUserName: 'Me' }
const renderPanel = (props: any = {}) => render(<RoomJoinPanel {...base} onJoin={vi.fn()} {...props} />)
const textboxes = () => screen.getAllByRole('textbox') as HTMLInputElement[]
const typeLabels = ['聊天室', '任务协作', '项目协作', '文档协作', '语音会议', '视频会议'] as const
const typeKeys = ['chat', 'task', 'project', 'document', 'voice', 'video'] as const

describe('T786 join-by-id form branches', () => {
  it('whitespace-only invite code submits inviteCode undefined', async () => {
    const onJoin = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onJoin })
    fireEvent.change(textboxes()[0], { target: { value: 'r9' } })
    fireEvent.change(textboxes()[1], { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: /join$/ }))
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ roomId: 'r9', inviteCode: undefined }))
  })
  it('inputs are not cleared while onJoin is still pending', async () => {
    // Clearing sits after `await onJoin(...)` in handleJoinById, so a pending
    // promise must leave both inputs intact; clearing only happens on resolve
    // (already covered by T758). A rejected onJoin surfaces as an unhandled
    // rejection in vitest (component has no catch), so pending is the clean
    // observable for the same not-cleared branch.
    let resolveJoin: (v: void) => void = () => {}
    const onJoin = vi.fn().mockReturnValue(new Promise<void>(r => { resolveJoin = r }))
    renderPanel({ onJoin })
    fireEvent.change(textboxes()[0], { target: { value: 'keepme' } })
    fireEvent.change(textboxes()[1], { target: { value: 'CODE' } })
    fireEvent.click(screen.getByRole('button', { name: /join$/ }))
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ roomId: 'keepme', inviteCode: 'CODE' }))
    expect(textboxes()[0].value).toBe('keepme')
    expect(textboxes()[1].value).toBe('CODE')
    resolveJoin()
    await waitFor(() => expect(textboxes()[0].value).toBe(''))
  })
  it('invite input is disabled while isLoading (like roomId input)', () => {
    renderPanel({ isLoading: true })
    expect(textboxes()[1].disabled).toBe(true)
  })
  it('form is still rendered and submittable when no rooms are available', async () => {
    const onJoin = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onJoin, availableRooms: [] })
    fireEvent.change(textboxes()[0], { target: { value: 'direct-1' } })
    fireEvent.click(screen.getByRole('button', { name: /join$/ }))
    await waitFor(() => expect(onJoin).toHaveBeenCalledWith({ roomId: 'direct-1', inviteCode: undefined }))
  })
})

describe('T786 room type labels & time buckets', () => {
  it('every room type renders its Chinese label', () => {
    const rooms = typeKeys.map((ty, i) => makeRoom({ id: `t-${ty}`, name: `Room ${ty}`, type: ty }))
    renderPanel({ availableRooms: rooms })
    for (const label of typeLabels) expect(screen.getByText(new RegExp(`${label} · ID:`))).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /joinRoom/ })).toHaveLength(6)
  })
  it('time buckets: <60s 刚刚, hours, days on room cards', () => {
    const now = Date.now()
    renderPanel({ availableRooms: [
      makeRoom({ id: 'now', name: 'Fresh', lastActivity: new Date(now - 10000) }),
      makeRoom({ id: 'hrs', name: 'Aged Hours', lastActivity: new Date(now - 4 * 3600000) }),
      makeRoom({ id: 'dys', name: 'Aged Days', lastActivity: new Date(now - 3 * 86400000) }),
    ] })
    expect(screen.getByText('刚刚')).toBeInTheDocument()
    expect(screen.getByText('4 小时前')).toBeInTheDocument()
    expect(screen.getByText('3 天前')).toBeInTheDocument()
  })
})

describe('T786 capacity & visibility derivation', () => {
  it('size == max-1 is not full: join button present, no 已满 label', () => {
    const room = makeRoom({ id: 'almost', name: 'Almost Full', participants: participantsOf(9) })
    renderPanel({ availableRooms: [room] })
    expect(screen.queryByText('已满')).not.toBeInTheDocument()
    expect(screen.getAllByText(/9\/10/).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /joinRoom/ })).toBeInTheDocument()
  })
  it('over-capacity (size > max) still shows 已满 and hides join button', () => {
    const room = makeRoom({ id: 'over', name: 'Over Full', participants: participantsOf(12) })
    renderPanel({ availableRooms: [room] })
    expect(screen.getByText('已满')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /joinRoom/ })).not.toBeInTheDocument()
  })
  it('invite-only room shows 需邀请 but still offers a join button', () => {
    const room = makeRoom({ id: 'inv', name: 'Invite Only', visibility: 'invite-only' })
    renderPanel({ availableRooms: [room] })
    expect(screen.getByText('需邀请')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /joinRoom/ })).toBeInTheDocument()
  })
  it('private room owned by current user: no join button (owner hides it)', () => {
    const room = makeRoom({ id: 'ownpriv', name: 'My Private', visibility: 'private', ownerId: 'u1' })
    renderPanel({ availableRooms: [room] })
    expect(screen.queryByRole('button', { name: /joinRoom/ })).not.toBeInTheDocument()
  })
  it('card join button is disabled while isLoading', () => {
    renderPanel({ availableRooms: [makeRoom({ id: 'load', name: 'Loading Room' })], isLoading: true })
    const btn = screen.getByRole('button', { name: /joinRoom/ }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })
})

describe('T786 combined filtering derivation', () => {
  const rooms = () => [
    makeRoom({ id: 'a1', name: 'Alpha Chat Public', type: 'chat', visibility: 'public' }),
    makeRoom({ id: 'a2', name: 'Alpha Task Private', type: 'task', visibility: 'private' }),
    makeRoom({ id: 'b1', name: 'Beta Chat Public', type: 'chat', visibility: 'public' }),
    makeRoom({ id: 'a3', name: 'Alpha Chat Private', type: 'chat', visibility: 'private' }),
  ]
  it('search+type+visibility together narrow to the exact single room, stat=1', () => {
    renderPanel({ availableRooms: rooms() })
    fireEvent.change(screen.getByPlaceholderText(/searchPlaceholder/), { target: { value: 'alpha' } })
    const selects = screen.getAllByRole('combobox')
    fireEvent.change(selects[0], { target: { value: 'chat' } })
    fireEvent.change(selects[1], { target: { value: 'private' } })
    expect(screen.getByText('Alpha Chat Private')).toBeInTheDocument()
    expect(screen.queryByText('Alpha Chat Public')).not.toBeInTheDocument()
    expect(screen.queryByText('Alpha Task Private')).not.toBeInTheDocument()
    expect(screen.queryByText('Beta Chat Public')).not.toBeInTheDocument()
    expect(screen.getByText('1')).toBeInTheDocument()
    expect(screen.getByText(/rooms/)).toBeInTheDocument()
  })
  it('filtered-count stat equals visible rooms, clearing search restores all', () => {
    renderPanel({ availableRooms: rooms() })
    const search = screen.getByPlaceholderText(/searchPlaceholder/)
    fireEvent.change(search, { target: { value: 'alpha' } })
    expect(screen.getByText('3')).toBeInTheDocument()
    fireEvent.change(search, { target: { value: '' } })
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByText('Alpha Chat Public')).toBeInTheDocument()
    expect(screen.getByText('Beta Chat Public')).toBeInTheDocument()
  })
  it('visibility filter invite-only hides public+private rooms', () => {
    renderPanel({ availableRooms: [
      makeRoom({ id: 'p1', name: 'Pub One', visibility: 'public' }),
      makeRoom({ id: 'i1', name: 'Inv One', visibility: 'invite-only' }),
    ] })
    fireEvent.change(screen.getAllByRole('combobox')[1], { target: { value: 'invite-only' } })
    expect(screen.getByText('Inv One')).toBeInTheDocument()
    expect(screen.queryByText('Pub One')).not.toBeInTheDocument()
  })
})

describe('T786 loading & container branches', () => {
  it('isLoading hides the no-available-rooms empty state (list area empty)', () => {
    renderPanel({ availableRooms: [], isLoading: true })
    expect(screen.queryByText(/noAvailableRooms/)).not.toBeInTheDocument()
    expect(screen.queryByText(/createRoomOrInvite/)).not.toBeInTheDocument()
  })
  it('isLoading disables search input and both filter selects', () => {
    renderPanel({ availableRooms: [makeRoom({})], isLoading: true })
    expect((screen.getByPlaceholderText(/searchPlaceholder/) as HTMLInputElement).disabled).toBe(true)
    for (const s of screen.getAllByRole('combobox') as HTMLSelectElement[]) expect(s.disabled).toBe(true)
  })
  it('custom className is applied to the root container', () => {
    const { container } = renderPanel({ className: 'join-custom' })
    expect(container.firstElementChild?.className).toContain('join-custom')
  })
  it('second card (private) join payload is exactly {roomId} with no inviteCode key', async () => {
    const onJoin = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onJoin, availableRooms: [
      makeRoom({ id: 'first', name: 'First Pub' }),
      makeRoom({ id: 'second', name: 'Second Priv', visibility: 'private' }),
    ] })
    fireEvent.click(screen.getAllByRole('button', { name: /joinRoom/ })[1])
    await waitFor(() => expect(onJoin).toHaveBeenCalledTimes(1))
    const arg = onJoin.mock.calls[0][0]
    expect(arg).toEqual({ roomId: 'second' })
    expect('inviteCode' in arg).toBe(false)
  })
})
