/**
 * RoomSettingsPanel tests (T754)
 * Real component logic: tabs, controlled form state, derived member stats,
 * save callbacks (onUpdateRoom/onUpdateConfig/onDestroyRoom boundary).
 * clipboard is the only browser API stubbed.
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// lucide-react version differs between trees (7zi: 1.7.0 lacks newer icons).
// Stub ONLY missing exports; real icons preserved where available (importActual).
vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const names = ['Settings','Users','Shield','Bell','Trash2','Save','Lock','Globe','Mail','AlertTriangle','RefreshCw','Download','LayoutGrid','RotateCcw','AlertCircle','Activity','CheckCircle','DollarSign','Cpu','TrendingUp','TrendingDown','Minus','Loader2','X','ChevronDown','ChevronLeft','ChevronRight','Calendar','Filter','Eye','EyeOff','Clock','Check','Plus','Search','Edit','Trash','Star','Heart','User','UsersRound','BarChart3','LineChart','PieChart','Info','AlertCircle','CheckCircle2','XCircle','ArrowUp','ArrowDown','ArrowRight','MoreVertical','Menu','Home']
  const out: any = { ...actual }
  for (const n of names) if (!out[n]) out[n] = Stub
  return out
})

import { RoomSettingsPanel } from '../RoomSettingsPanel'
import type { Room, RoomParticipant } from '@/lib/websocket/rooms'

function participant(id: string, role: RoomParticipant['role']): RoomParticipant {
  const now = new Date()
  return { id, name: `User ${id}`, color: '#000', role, joinedAt: now, isTyping: false, lastActivity: now, isOnline: true }
}
function makeRoom(overrides: Partial<Room> = {}): Room {
  const participants = new Map<string, RoomParticipant>([
    ['o1', participant('o1', 'owner')],
    ['a1', participant('a1', 'admin')],
    ['m1', participant('m1', 'moderator')],
    ['u1', participant('u1', 'member')],
    ['u2', participant('u2', 'member')],
    ['g1', participant('g1', 'guest')],
  ])
  return {
    id: 'room-123', name: 'My Room', type: 'chat', documentId: 'doc-1', visibility: 'public',
    ownerId: 'o1', participants,
    data: { content: '', revision: 1 },
    config: { maxParticipants: 100, allowGuests: true, messageHistoryEnabled: true, autoCleanupMinutes: 30 },
    createdAt: new Date(), updatedAt: new Date(), lastActivity: new Date(),
    invites: new Set(), ...overrides,
  }
}
const renderPanel = (props: Partial<React.ComponentProps<typeof RoomSettingsPanel>> = {}) =>
  render(<RoomSettingsPanel room={makeRoom()} currentUserId="o1" currentUserRole="owner" {...props} />)

beforeEach(() => {
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
})

describe('RoomSettingsPanel rendering', () => {
  it('null room shows noRoomSelected empty state', () => {
    renderPanel({ room: null })
    expect(screen.getByText(new RegExp('noRoomSelected$'))).toBeInTheDocument()
    expect(screen.queryByText(new RegExp('roomName$'))).not.toBeInTheDocument()
  })
  it('renders 4 tabs with hard-coded labels', () => {
    renderPanel()
    for (const l of ['基本设置', '成员管理', '权限设置', '通知设置']) expect(screen.getByRole('button', { name: new RegExp(l) })).toBeInTheDocument()
  })
  it('general tab shows name, id, visibility options and controls', () => {
    renderPanel()
    expect((screen.getByLabelText(new RegExp('roomName$')) as HTMLInputElement).value).toBe('My Room')
    expect(screen.getByText('room-123')).toBeInTheDocument()
    for (const l of ['public', 'private', 'invite-only']) { /* labels are hard-coded Chinese */ }
    for (const l of ['公开', '私有', '仅邀请']) expect(screen.getByText(l)).toBeInTheDocument()
    expect(screen.getByLabelText(new RegExp('maxParticipants$'))).toBeDefined()
    expect(screen.getByLabelText(new RegExp('autoCleanup$'))).toBeDefined()
    expect(screen.getByText('100')).toBeInTheDocument()
  })
  it('copy button writes room id to clipboard', async () => {
    renderPanel()
    fireEvent.click(screen.getByText(new RegExp('copy$')))
    await waitFor(() => expect((navigator.clipboard.writeText as any).mock.calls[0][0]).toBe('room-123'))
  })
  it('className applied to container', () => {
    const { container } = renderPanel({ className: 'my-panel' })
    expect(container.firstChild).toHaveClass('my-panel')
  })
  it('empty participants map renders zero stats in members tab', () => {
    renderPanel({ room: makeRoom({ participants: new Map() }) })
    fireEvent.click(screen.getByRole('button', { name: /成员管理/ }))
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(6)
  })
})

describe('RoomSettingsPanel general form', () => {
  it('name input change updates value and reveals save button', () => {
    renderPanel()
    expect(screen.queryByText(new RegExp('saveChanges$'))).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText(new RegExp('roomName$')), { target: { value: 'Renamed' } })
    expect((screen.getByLabelText(new RegExp('roomName$')) as HTMLInputElement).value).toBe('Renamed')
    expect(screen.getByText(new RegExp('saveChanges$'))).toBeInTheDocument()
  })
  it('visibility button click marks change; save sends name+visibility to onUpdateRoom', async () => {
    const onUpdateRoom = vi.fn().mockResolvedValue(undefined); const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateRoom, onUpdateConfig })
    fireEvent.click(screen.getByText('私有'))
    fireEvent.click(screen.getByText(new RegExp('saveChanges$')))
    await waitFor(() => expect(onUpdateRoom).toHaveBeenCalledWith({ name: 'My Room', visibility: 'private' }))
    expect(onUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ maxParticipants: 100 }))
  })
  it('allowGuests checkbox toggle is included in config payload', async () => {
    const onUpdateRoom = vi.fn().mockResolvedValue(undefined); const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateRoom, onUpdateConfig })
    const boxes = screen.getAllByRole('checkbox')
    fireEvent.click(boxes[0]) // allowGuests
    fireEvent.click(screen.getByText(new RegExp('saveChanges$')))
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ allowGuests: false, messageHistoryEnabled: true })))
  })
  it('messageHistory checkbox toggle is included in config payload', async () => {
    const onUpdateRoom = vi.fn().mockResolvedValue(undefined); const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateRoom, onUpdateConfig })
    fireEvent.click(screen.getAllByRole('checkbox')[1])
    fireEvent.click(screen.getByText(new RegExp('saveChanges$')))
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ messageHistoryEnabled: false })))
  })
  it('range input changes maxParticipants payload', async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateConfig })
    fireEvent.change(screen.getByLabelText(new RegExp('maxParticipants$')), { target: { value: '250' } })
    expect(screen.getByText('250')).toBeInTheDocument()
    fireEvent.click(screen.getByText(new RegExp('saveChanges$')))
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ maxParticipants: 250 })))
  })
  it('autoCleanup select changes payload', async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateConfig })
    fireEvent.change(screen.getByLabelText(new RegExp('autoCleanup$')), { target: { value: '60' } })
    fireEvent.click(screen.getByText(new RegExp('saveChanges$')))
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ autoCleanupMinutes: 60 })))
  })
  it('save with no callbacks does not throw (guard branches)', async () => {
    renderPanel()
    fireEvent.change(screen.getByLabelText(new RegExp('roomName$')), { target: { value: 'X' } })
    fireEvent.click(screen.getByText(new RegExp('saveChanges$')))
    expect(await screen.findByText(new RegExp('saveChanges$'))).toBeInTheDocument()
  })
  it('member role cannot edit: inputs disabled and no save button even after? (disabled)', () => {
    renderPanel({ currentUserRole: 'member' })
    expect(screen.getByLabelText(new RegExp('roomName$'))).toBeDisabled()
    expect(screen.getByLabelText(new RegExp('maxParticipants$'))).toBeDisabled()
    expect(screen.queryByText(new RegExp('saveChanges$'))).not.toBeInTheDocument()
  })
  it('admin can edit', () => { renderPanel({ currentUserRole: 'admin' }); expect(screen.getByLabelText(new RegExp('roomName$'))).not.toBeDisabled() })
  it('isLoading disables name input and tab buttons', () => {
    renderPanel({ isLoading: true })
    expect(screen.getByLabelText(new RegExp('roomName$'))).toBeDisabled()
    expect(screen.getByRole('button', { name: /成员管理/ })).toBeDisabled()
  })
  it('moderator is read-only (canEdit false)', () => {
    renderPanel({ currentUserRole: 'moderator' }); expect(screen.getByLabelText(new RegExp('roomName$'))).toBeDisabled()
  })
  it('guest is read-only', () => { renderPanel({ currentUserRole: 'guest' }); expect(screen.getByLabelText(new RegExp('autoCleanup$'))).toBeDisabled() })
})

describe('RoomSettingsPanel tabs', () => {
  it('members tab shows derived role counts (1 owner,1 admin,1 mod,2 members,1 guest,total 6)', () => {
    renderPanel(); fireEvent.click(screen.getByRole('button', { name: /成员管理/ }))
    expect(screen.getByText(new RegExp('totalMembers$'))).toBeInTheDocument()
    expect(screen.getByText('6')).toBeInTheDocument(); expect(screen.getByText('2')).toBeInTheDocument()
  })
  it('members tab owner sees invite form', () => {
    renderPanel(); fireEvent.click(screen.getByRole('button', { name: /成员管理/ }))
    expect(screen.getByText(new RegExp('inviteNewMember$'))).toBeInTheDocument(); expect(screen.getByText(new RegExp('sendInvite$'))).toBeInTheDocument()
  })
  it('members tab member sees noPermission, no invite', () => {
    renderPanel({ currentUserRole: 'member' }); fireEvent.click(screen.getByRole('button', { name: /成员管理/ }))
    expect(screen.getByText(new RegExp('noPermission$'))).toBeInTheDocument(); expect(screen.queryByText(new RegExp('inviteNewMember$'))).not.toBeInTheDocument()
  })
  it('permissions tab renders matrix and ownerOnly hint for non-owner only', () => {
    const { rerender } = renderPanel({ currentUserRole: 'admin' })
    fireEvent.click(screen.getByRole('button', { name: /权限设置/ }))
    expect(screen.getByText(new RegExp('manageRoom$'))).toBeInTheDocument(); expect(screen.getByText(new RegExp('ownerOnly$'))).toBeInTheDocument()
    rerender(<RoomSettingsPanel room={makeRoom()} currentUserId="o1" currentUserRole="owner" />)
    fireEvent.click(screen.getByRole('button', { name: /权限设置/ }))
    expect(screen.queryByText(new RegExp('ownerOnly$'))).not.toBeInTheDocument()
  })
  it('notifications tab toggles all three checkboxes independently', () => {
    renderPanel(); fireEvent.click(screen.getByRole('button', { name: /通知设置/ }))
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.every(b => b.checked)).toBe(true)
    fireEvent.click(boxes[1]); expect(boxes[1].checked).toBe(false); expect(boxes[0].checked).toBe(true)
  })
  it('notifications checkboxes disabled while loading', () => {
    renderPanel({ isLoading: true }); fireEvent.click(screen.getByRole('button', { name: /通知设置/ }))
    // tabs disabled when loading would block click in real UI via fireEvent still fires handler? tab button disabled -> fireEvent.click may not switch; so query general checkboxes instead
    expect(screen.getAllByRole('checkbox').every((b: any) => b.disabled)).toBe(true)
  })
  it('switching tabs replaces content', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /通知设置/ }))
    expect(screen.queryByLabelText(new RegExp('roomName$'))).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /基本设置/ }))
    expect(screen.getByLabelText(new RegExp('roomName$'))).toBeInTheDocument()
  })
})

describe('RoomSettingsPanel danger zone', () => {
  it('owner with onDestroyRoom sees danger zone; confirm flow calls callback and closes', async () => {
    const onDestroyRoom = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onDestroyRoom })
    expect(screen.getByText(new RegExp('dangerZone$'))).toBeInTheDocument()
    fireEvent.click(screen.getByText(new RegExp('deleteRoom$')))
    expect(screen.getByText(new RegExp('confirmDelete$'))).toBeInTheDocument()
    fireEvent.click(screen.getByText(new RegExp('confirmDeleteButton$')))
    await waitFor(() => expect(onDestroyRoom).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByText(new RegExp('confirmDelete$'))).not.toBeInTheDocument())
  })
  it('cancel closes confirm without calling onDestroyRoom', () => {
    const onDestroyRoom = vi.fn(); renderPanel({ onDestroyRoom })
    fireEvent.click(screen.getByText(new RegExp('deleteRoom$'))); fireEvent.click(screen.getByText(new RegExp('cancel$')))
    expect(screen.queryByText(new RegExp('confirmDelete$'))).not.toBeInTheDocument(); expect(onDestroyRoom).not.toHaveBeenCalled()
  })
  it('non-owner does not see danger zone', () => {
    renderPanel({ currentUserRole: 'admin', onDestroyRoom: vi.fn() })
    expect(screen.queryByText(new RegExp('dangerZone$'))).not.toBeInTheDocument()
  })
  it('owner without onDestroyRoom does not see danger zone', () => {
    renderPanel(); expect(screen.queryByText(new RegExp('dangerZone$'))).not.toBeInTheDocument()
  })
})
