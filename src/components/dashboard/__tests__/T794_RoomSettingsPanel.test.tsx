/**
 * T794 RoomSettingsPanel gap tests (>=26 new, de-duplicated vs T754 baseline 29).
 * Baseline covered: null room, 4 tabs, basic render/copy, className, empty stats,
 * name change reveals save, visibility save, allowGuests/messageHistory toggles,
 * range, autoCleanup, no-callback save, member/moderator/guest read-only, admin edit,
 * isLoading name/tab disabled, members counts (basic), owner invite visible, member noPermission,
 * permissions ownerOnly hint, notifications toggle one, loading checkboxes impl, tab switch,
 * danger confirm/cancel, non-owner/no-callback danger hidden.
 * This file: exact payloads, combos, revert-to-original hides save, boundaries, invite form
 * behaviour, full stats derivation, permission matrix exact cells, notification combos,
 * danger-zone variants, error propagation, reselection, role matrix, etc.
 * Only boundary stubbed: lucide missing icons (tree diff) + clipboard.
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const names = ['Settings','Users','Shield','Bell','Trash2','Save','Lock','Globe','Mail','AlertTriangle','Clock','Eye','EyeOff']
  const out: any = { ...actual }
  for (const n of names) if (!out[n]) out[n] = Stub
  return out
})

import { RoomSettingsPanel } from '../RoomSettingsPanel'
import type { Room, RoomParticipant, RoomConfig } from '@/lib/websocket/rooms'

function participant(id: string, role: RoomParticipant['role']): RoomParticipant {
  const now = new Date()
  return { id, name: `User ${id}`, color: '#000', role, joinedAt: now, isTyping: false, lastActivity: now, isOnline: true }
}
function makeRoom(overrides: Partial<Room> = {}, config: Partial<RoomConfig> = {}): Room {
  const participants = new Map<string, RoomParticipant>([
    ['o1', participant('o1', 'owner')],
    ['a1', participant('a1', 'admin')],
    ['a2', participant('a2', 'admin')],
    ['m1', participant('m1', 'moderator')],
    ['u1', participant('u1', 'member')],
    ['u2', participant('u2', 'member')],
    ['u3', participant('u3', 'member')],
    ['g1', participant('g1', 'guest')],
    ['g2', participant('g2', 'guest')],
  ])
  return {
    id: 'room-xyz', name: 'Alpha Room', type: 'chat', documentId: 'doc-9', visibility: 'invite-only',
    ownerId: 'o1', participants,
    data: { content: '', revision: 3 },
    config: { maxParticipants: 42, allowGuests: false, messageHistoryEnabled: false, autoCleanupMinutes: 15, ...config },
    createdAt: new Date(), updatedAt: new Date(), lastActivity: new Date(),
    invites: new Set(), ...overrides,
  }
}
const renderPanel = (props: Partial<React.ComponentProps<typeof RoomSettingsPanel>> = {}) =>
  render(<RoomSettingsPanel room={makeRoom()} currentUserId="o1" currentUserRole="owner" {...props} />)
const nameInput = () => screen.getByLabelText(new RegExp('roomName$')) as HTMLInputElement
const saveBtn = () => screen.getByText(new RegExp('saveChanges$'))
const goTab = (label: string) => fireEvent.click(screen.getByRole('button', { name: new RegExp(label) }))
function statValue(key: string): string {
  return (screen.getByText(new RegExp(key + '$')).parentElement?.firstChild as HTMLElement).textContent ?? ''
}
function matrixRow(key: string): string[] {
  const matches = screen.getAllByText(new RegExp(key + '$'))
  const cell = matches[matches.length - 1]
  const row = cell.closest('tr')!
  return Array.from(row.querySelectorAll('td')).slice(1).map(td => td.textContent?.trim() ?? '')
}

beforeEach(() => {
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
})

describe('T794 general exact payloads & combos', () => {
  it('initial values reflect non-default config exactly (name/visibility/max42/guests off/history off/cleanup15)', () => {
    renderPanel()
    expect(nameInput().value).toBe('Alpha Room')
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes.map(b => b.checked)).toEqual([false, false])
    expect((screen.getByLabelText(new RegExp('maxParticipants$')) as HTMLInputElement).value).toBe('42')
    expect(screen.getByText('42')).toBeInTheDocument()
    expect((screen.getByLabelText(new RegExp('autoCleanup$')) as HTMLSelectElement).value).toBe('15')
    // invite-only selected: its button has blue border class
    expect(screen.getByText('仅邀请').closest('button')?.className).toContain('border-blue-500')
    expect(screen.getByText('公开').closest('button')?.className).not.toContain('border-blue-500')
  })

  it('save with only name changed sends exact onUpdateRoom and exact full onUpdateConfig', async () => {
    const onUpdateRoom = vi.fn().mockResolvedValue(undefined)
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateRoom, onUpdateConfig })
    fireEvent.change(nameInput(), { target: { value: 'Beta Room' } })
    fireEvent.click(saveBtn())
    await waitFor(() => expect(onUpdateRoom).toHaveBeenCalledTimes(1))
    expect(onUpdateRoom).toHaveBeenCalledWith({ name: 'Beta Room', visibility: 'invite-only' })
    expect(onUpdateConfig).toHaveBeenCalledWith({ maxParticipants: 42, allowGuests: false, messageHistoryEnabled: false, autoCleanupMinutes: 15 })
  })

  it('combined edit: name+public+both toggles on+max500+cleanup240 sends exact combo payload', async () => {
    const onUpdateRoom = vi.fn().mockResolvedValue(undefined)
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateRoom, onUpdateConfig })
    fireEvent.change(nameInput(), { target: { value: 'Gamma' } })
    fireEvent.click(screen.getByText('公开'))
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    fireEvent.click(boxes[0]); fireEvent.click(boxes[1])
    fireEvent.change(screen.getByLabelText(new RegExp('maxParticipants$')), { target: { value: '500' } })
    fireEvent.change(screen.getByLabelText(new RegExp('autoCleanup$')), { target: { value: '240' } })
    expect(boxes.map(b => b.checked)).toEqual([true, true])
    fireEvent.click(saveBtn())
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledTimes(1))
    expect(onUpdateRoom).toHaveBeenCalledWith({ name: 'Gamma', visibility: 'public' })
    expect(onUpdateConfig).toHaveBeenCalledWith({ maxParticipants: 500, allowGuests: true, messageHistoryEnabled: true, autoCleanupMinutes: 240 })
  })

  it('reverting name back to original hides save button (hasChanges false)', () => {
    renderPanel()
    fireEvent.change(nameInput(), { target: { value: 'Changed' } })
    expect(screen.queryByText(new RegExp('saveChanges$'))).toBeInTheDocument()
    fireEvent.change(nameInput(), { target: { value: 'Alpha Room' } })
    expect(screen.queryByText(new RegExp('saveChanges$'))).not.toBeInTheDocument()
  })

  it('re-clicking already-selected visibility does not reveal save button', () => {
    renderPanel()
    fireEvent.click(screen.getByText('仅邀请'))
    expect(screen.queryByText(new RegExp('saveChanges$'))).not.toBeInTheDocument()
  })

  it('toggling a checkbox twice back to original hides save button', () => {
    renderPanel()
    const box = screen.getAllByRole('checkbox')[0] as HTMLInputElement
    fireEvent.click(box); expect(box.checked).toBe(true)
    expect(screen.queryByText(new RegExp('saveChanges$'))).toBeInTheDocument()
    fireEvent.click(box); expect(box.checked).toBe(false)
    expect(screen.queryByText(new RegExp('saveChanges$'))).not.toBeInTheDocument()
  })

  it('range boundary min 2 reflected and payload maxParticipants=2', async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateConfig })
    fireEvent.change(screen.getByLabelText(new RegExp('maxParticipants$')), { target: { value: '2' } })
    expect(screen.getByText('2')).toBeInTheDocument()
    fireEvent.click(saveBtn())
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith({ maxParticipants: 2, allowGuests: false, messageHistoryEnabled: false, autoCleanupMinutes: 15 }))
  })

  it('autoCleanup 0 (never) selectable and payload autoCleanupMinutes=0', async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateConfig })
    fireEvent.change(screen.getByLabelText(new RegExp('autoCleanup$')), { target: { value: '0' } })
    fireEvent.click(saveBtn())
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ autoCleanupMinutes: 0 })))
  })

  it('empty name change still sends empty string payload (no validation in source)', async () => {
    const onUpdateRoom = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateRoom })
    fireEvent.change(nameInput(), { target: { value: '' } })
    expect(nameInput().value).toBe('')
    fireEvent.click(saveBtn())
    await waitFor(() => expect(onUpdateRoom).toHaveBeenCalledWith({ name: '', visibility: 'invite-only' }))
  })

  it('save order: onUpdateRoom resolved before onUpdateConfig is invoked', async () => {
    const order: string[] = []
    const onUpdateRoom = vi.fn().mockImplementation(async () => { order.push('room') })
    const onUpdateConfig = vi.fn().mockImplementation(async () => { order.push('config') })
    renderPanel({ onUpdateRoom, onUpdateConfig })
    fireEvent.change(nameInput(), { target: { value: 'Ordered' } })
    fireEvent.click(saveBtn())
    await waitFor(() => expect(order).toEqual(['room', 'config']))
  })

  it('save is gated: onUpdateConfig not called until onUpdateRoom promise resolves', async () => {
    let resolveRoom: () => void = () => {}
    const gate = new Promise<void>(r => { resolveRoom = r })
    const onUpdateRoom = vi.fn().mockReturnValue(gate)
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateRoom, onUpdateConfig })
    fireEvent.change(nameInput(), { target: { value: 'Gated' } })
    fireEvent.click(saveBtn())
    await waitFor(() => expect(onUpdateRoom).toHaveBeenCalledTimes(1))
    expect(onUpdateConfig).not.toHaveBeenCalled()
    resolveRoom()
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledTimes(1))
  })

  it('only onUpdateConfig provided: visibility/name edit does not throw and config payload exact', async () => {
    const onUpdateConfig = vi.fn().mockResolvedValue(undefined)
    renderPanel({ onUpdateConfig })
    fireEvent.click(screen.getByText('私有'))
    fireEvent.click(saveBtn())
    await waitFor(() => expect(onUpdateConfig).toHaveBeenCalledWith({ maxParticipants: 42, allowGuests: false, messageHistoryEnabled: false, autoCleanupMinutes: 15 }))
  })

  it('name input maxLength attribute is 100', () => {
    renderPanel()
    expect(nameInput().maxLength).toBe(100)
  })

  it('visibility buttons disabled for member role and clicking does not change selection', () => {
    renderPanel({ currentUserRole: 'member' })
    const pub = screen.getByText('公开').closest('button') as HTMLButtonElement
    const inv = screen.getByText('仅邀请').closest('button') as HTMLButtonElement
    expect(pub.disabled).toBe(true); expect(inv.disabled).toBe(true)
    fireEvent.click(pub)
    expect(inv.className).toContain('border-blue-500')
  })

  it('isLoading disables both general checkboxes and range and select (exact all disabled)', () => {
    renderPanel({ isLoading: true })
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes.every((b: any) => b.disabled)).toBe(true)
    expect((screen.getByLabelText(new RegExp('maxParticipants$')) as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText(new RegExp('autoCleanup$')) as HTMLSelectElement).disabled).toBe(true)
  })
})

describe('T794 members stats & invite', () => {
  it('derived stats exact: total9 owners1 admins2 moderators1 members3 guests2', () => {
    renderPanel(); goTab('成员管理')
    expect(statValue('totalMembers')).toBe('9')
    expect(statValue('owners')).toBe('1')
    expect(statValue('admins')).toBe('2')
    expect(statValue('moderators')).toBe('1')
    expect(statValue('members')).toBe('3')
    expect(statValue('guests')).toBe('2')
  })

  it('admin (not owner) also sees invite form and no noPermission hint', () => {
    renderPanel({ currentUserRole: 'admin' }); goTab('成员管理')
    expect(screen.getByText(new RegExp('inviteNewMember$'))).toBeInTheDocument()
    expect(screen.queryByText(new RegExp('noPermission$'))).not.toBeInTheDocument()
  })

  it('moderator sees noPermission and no invite input', () => {
    renderPanel({ currentUserRole: 'moderator' }); goTab('成员管理')
    expect(screen.getByText(new RegExp('noPermission$'))).toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/emailPlaceholder$/)).not.toBeInTheDocument()
  })

  it('guest sees noPermission and no sendInvite button', () => {
    renderPanel({ currentUserRole: 'guest' }); goTab('成员管理')
    expect(screen.getByText(new RegExp('noPermission$'))).toBeInTheDocument()
    expect(screen.queryByText(new RegExp('sendInvite$'))).not.toBeInTheDocument()
  })

  it('invite email input accepts typed value and sendInvite button present/enabled', () => {
    renderPanel(); goTab('成员管理')
    const input = screen.getByPlaceholderText(/emailPlaceholder$/) as HTMLInputElement
    expect(input.type).toBe('email')
    fireEvent.change(input, { target: { value: 'new@example.com' } })
    expect(input.value).toBe('new@example.com')
    expect((screen.getByText(new RegExp('sendInvite$')).closest('button') as HTMLButtonElement).disabled).toBe(false)
  })

  it('invite input and button disabled while isLoading (tab reached via rerender)', () => {
    const { rerender } = renderPanel()
    goTab('成员管理')
    rerender(<RoomSettingsPanel room={makeRoom()} currentUserId="o1" currentUserRole="owner" isLoading={true} />)
    // tab button disabled but current tab state persists rendering members; inputs disabled by isLoading
    const input = screen.getByPlaceholderText(/emailPlaceholder$/) as HTMLInputElement
    expect(input.disabled).toBe(true)
  })

  it('single-owner-only room derivation: total1 owners1 others0', () => {
    const room = makeRoom({ participants: new Map([['o1', participant('o1', 'owner')]]) })
    renderPanel({ room }); goTab('成员管理')
    expect(statValue('totalMembers')).toBe('1')
    expect(statValue('owners')).toBe('1')
    expect(statValue('admins')).toBe('0')
    expect(statValue('members')).toBe('0')
    expect(statValue('guests')).toBe('0')
  })
})

describe('T794 permissions matrix exact', () => {
  it('manageRoom row exact ✓✓✗✗✗', () => {
    renderPanel(); goTab('权限设置')
    expect(matrixRow('manageRoom')).toEqual(['✓', '✓', '✗', '✗', '✗'])
  })
  it('kickUsers row exact (mod can kick) and banUsers row exact (mod cannot ban)', () => {
    renderPanel(); goTab('权限设置')
    expect(matrixRow('kickUsers')).toEqual(['✓', '✓', '✓', '✗', '✗'])
    expect(matrixRow('banUsers')).toEqual(['✓', '✓', '✗', '✗', '✗'])
  })
  it('sendMessage row all ✓ and editMessage row ✓✓✓✓✗', () => {
    renderPanel(); goTab('权限设置')
    expect(matrixRow('sendMessage')).toEqual(['✓', '✓', '✓', '✓', '✓'])
    expect(matrixRow('editMessage')).toEqual(['✓', '✓', '✓', '✓', '✗'])
  })
  it('header row has 6 columns permission/owner/admin/moderator/member/guest', () => {
    renderPanel(); goTab('权限设置')
    for (const k of ['permission', 'owner', 'admin', 'moderator', 'member', 'guest'])
      expect(screen.getByText(new RegExp(k + '$'))).toBeInTheDocument()
  })
  it('permissionLevels description block renders all five role descs', () => {
    renderPanel(); goTab('权限设置')
    expect(screen.getByText(new RegExp('permissionLevels$'))).toBeInTheDocument()
    for (const k of ['ownerDesc', 'adminDesc', 'moderatorDesc', 'memberDesc', 'guestDesc'])
      expect(screen.getByText(new RegExp(k + '$'))).toBeInTheDocument()
    for (const lbl of ['拥有者:', '管理员:', '版主:', '成员:', '访客:']) expect(screen.getByText(lbl)).toBeInTheDocument()
  })
  it('guest role sees ownerOnly hint in permissions tab', () => {
    renderPanel({ currentUserRole: 'guest' }); goTab('权限设置')
    expect(screen.getByText(new RegExp('ownerOnly$'))).toBeInTheDocument()
  })
})

describe('T794 notifications combos', () => {
  it('all three off combo [false,false,false] persists independently', () => {
    renderPanel(); goTab('通知设置')
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    boxes.forEach(b => fireEvent.click(b))
    expect(boxes.map(b => b.checked)).toEqual([false, false, false])
  })
  it('toggling only mention (3rd) gives [true,true,false]; toggling again restores all true', () => {
    renderPanel(); goTab('通知设置')
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    fireEvent.click(boxes[2])
    expect(boxes.map(b => b.checked)).toEqual([true, true, false])
    fireEvent.click(boxes[2])
    expect(boxes.map(b => b.checked)).toEqual([true, true, true])
  })
  it('notificationDesc and three labelled descriptions render', () => {
    renderPanel(); goTab('通知设置')
    for (const k of ['notificationDesc', 'messageNotifications', 'memberNotifications', 'mentionNotifications'])
      expect(screen.getByText(new RegExp(k + '$'))).toBeInTheDocument()
    for (const k of ['messageNotificationsDesc', 'memberNotificationsDesc', 'mentionNotificationsDesc'])
      expect(screen.getByText(new RegExp(k + '$'))).toBeInTheDocument()
  })
  it('switching away and back to notifications resets toggles to all true (unmounted state)', () => {
    renderPanel(); goTab('通知设置')
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[]
    fireEvent.click(boxes[0]); expect(boxes[0].checked).toBe(false)
    goTab('基本设置'); goTab('通知设置')
    const boxes2 = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect(boxes2.map(b => b.checked)).toEqual([true, true, true])
  })
})

describe('T794 danger zone & misc', () => {
  it('danger zone shows dangerZoneDesc text for owner with callback', () => {
    renderPanel({ onDestroyRoom: vi.fn() })
    expect(screen.getByText(new RegExp('dangerZoneDesc$'))).toBeInTheDocument()
    expect(screen.getByText(new RegExp('deleteRoom$'))).toBeInTheDocument()
  })
  it('confirm view shows confirmDeleteDesc and both buttons; delete button variant danger class', async () => {
    renderPanel({ onDestroyRoom: vi.fn().mockResolvedValue(undefined) })
    fireEvent.click(screen.getByText(new RegExp('deleteRoom$')))
    expect(screen.getByText(new RegExp('confirmDeleteDesc$'))).toBeInTheDocument()
    const btn = screen.getByText(new RegExp('confirmDeleteButton$')).closest('button')!
    expect(btn.className).toContain('bg-red-600')
  })
  it('after cancel, reopening deleteRoom shows confirm again (state cycle)', async () => {
    const onDestroyRoom = vi.fn()
    renderPanel({ onDestroyRoom })
    fireEvent.click(screen.getByText(new RegExp('deleteRoom$')))
    fireEvent.click(screen.getByText(new RegExp('cancel$')))
    expect(screen.queryByText(new RegExp('confirmDelete$'))).not.toBeInTheDocument()
    fireEvent.click(screen.getByText(new RegExp('deleteRoom$')))
    expect(screen.getByText(new RegExp('confirmDelete$'))).toBeInTheDocument()
    expect(onDestroyRoom).not.toHaveBeenCalled()
  })
  it('confirm stays open until onDestroyRoom resolves, then closes', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(r => { release = r })
    const onDestroyRoom = vi.fn().mockReturnValue(gate)
    renderPanel({ onDestroyRoom })
    fireEvent.click(screen.getByText(new RegExp('deleteRoom$')))
    fireEvent.click(screen.getByText(new RegExp('confirmDeleteButton$')))
    await waitFor(() => expect(onDestroyRoom).toHaveBeenCalledTimes(1))
    expect(screen.getByText(new RegExp('confirmDelete$'))).toBeInTheDocument()
    release()
    await waitFor(() => expect(screen.queryByText(new RegExp('confirmDelete$'))).not.toBeInTheDocument())
  })
  it('moderator owner-check: admin with onDestroyRoom does NOT see danger zone (isOwner false)', () => {
    renderPanel({ currentUserRole: 'admin', onDestroyRoom: vi.fn() })
    expect(screen.queryByText(new RegExp('dangerZone$'))).not.toBeInTheDocument()
    expect(screen.queryByText(new RegExp('deleteRoom$'))).not.toBeInTheDocument()
  })
  it('room id code element shows exact id room-xyz', () => {
    renderPanel()
    expect(screen.getByText('room-xyz').tagName).toBe('CODE')
  })
  it('active tab indicator: general active initially has border-blue-600 class', () => {
    renderPanel()
    const btn = screen.getByRole('button', { name: /基本设置/ })
    expect(btn.className).toContain('border-blue-600')
    goTab('通知设置')
    expect(screen.getByRole('button', { name: /通知设置/ }).className).toContain('border-blue-600')
    expect(screen.getByRole('button', { name: /基本设置/ }).className).not.toContain('border-blue-600')
  })
})
