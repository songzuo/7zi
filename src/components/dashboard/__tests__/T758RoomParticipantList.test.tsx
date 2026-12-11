/**
 * T758 RoomParticipantList tests
 * Real rendering: sorting (self > online > role > recent), role badges,
 * avatar-initial fallback, online/typing indicators, stats badges,
 * actions menu callbacks (role/mute/kick payloads), readOnly/self limits,
 * maxDisplay+showMore, compact variant.
 * Note: menu label/mute semantics follow the source as-is (onMute(id, !isTyping)).
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const names = ['Users','MoreVertical','Crown','Shield','User','Clock','MessageSquare','X']
  const out: any = { ...actual }
  for (const n of names) if (!out[n]) out[n] = Stub
  return out
})

import { RoomParticipantList, RoomParticipantListCompact } from '../RoomParticipantList'
import type { RoomParticipant } from '@/lib/websocket/rooms'

const ago = (m: number) => new Date(Date.now() - m * 60000)
const part = (over: Partial<RoomParticipant> & { id: string }): RoomParticipant => ({
  name: `Name-${over.id}`, color: '#222', role: 'member', joinedAt: ago(1000),
  isTyping: false, lastActivity: ago(5), isOnline: true, ...over,
})
const cast = [part({ id: 'me', role: 'owner', name: 'Me Myself' }),
  part({ id: 'adm', role: 'admin', name: 'Admin Ann' }),
  part({ id: 'mod', role: 'moderator', name: 'Mod Molly', isTyping: true }),
  part({ id: 'mem', role: 'member', name: 'Member Max' }),
  part({ id: 'gst', role: 'guest', name: 'Guest Gus', isOnline: false, lastActivity: ago(60 * 26) })]
const openMenuFor = (name: string) => fireEvent.click(screen.getByLabelText('更多操作') ? withinRow(name) : withinRow(name))
const withinRow = (name: string) => {
  const row = screen.getByText(name).closest('div.relative')!
  return row.querySelector('button[aria-label="更多操作"]') as HTMLElement
}

describe('RoomParticipantList rendering & stats', () => {
  it('renders all participants with role names and （你） for self', () => {
    render(<RoomParticipantList participants={cast} currentUserId="me" currentUserRole="owner" />)
    for (const n of ['Admin Ann', 'Mod Molly', 'Member Max', 'Guest Gus']) expect(screen.getByText(n)).toBeInTheDocument()
    expect(screen.getByText(/Me Myself/)).toBeInTheDocument()
    expect(screen.getByText('（你）')).toBeInTheDocument()
    for (const r of ['拥有者', '管理员', '版主', '成员', '访客']) expect(screen.getByText(r)).toBeInTheDocument()
  })
  it('stats badges show online/typing/total counts', () => {
    render(<RoomParticipantList participants={cast} currentUserId="me" currentUserRole="owner" />)
    expect(screen.getByText(/4.*online/)).toBeInTheDocument()
    expect(screen.getByText(/1.*typing/)).toBeInTheDocument()
    expect(screen.getByText(/5.*total/)).toBeInTheDocument()
  })
  it('typing participant shows 输入中...; avatar-less shows initial letter', () => {
    render(<RoomParticipantList participants={cast} currentUserId="me" currentUserRole="owner" />)
    expect(screen.getByText('输入中...')).toBeInTheDocument()
    expect(screen.getByText('A')).toBeInTheDocument() // Admin Ann initial
  })
  it('empty participants shows noParticipants state and zero stats', () => {
    render(<RoomParticipantList participants={[]} currentUserId="me" currentUserRole="owner" />)
    expect(screen.getByText(/noParticipants/)).toBeInTheDocument()
    expect(screen.getByText(/0.*online/)).toBeInTheDocument()
    expect(screen.getByText(/0.*total/)).toBeInTheDocument()
  })
  it('self is sorted first despite input order', () => {
    const shuffled = [cast[4], cast[3], cast[0], cast[1]]
    render(<RoomParticipantList participants={shuffled} currentUserId="me" currentUserRole="owner" />)
    const first = screen.getByText(/Me Myself/).compareDocumentPosition(screen.getByText('Guest Gus'))
    expect(first & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
  it('maxDisplay slices list and showMore button fires onLoadMore', () => {
    const onLoadMore = vi.fn()
    render(<RoomParticipantList participants={cast} currentUserId="me" currentUserRole="owner" maxDisplay={2} onLoadMore={onLoadMore} />)
    expect(screen.queryByText('Guest Gus')).not.toBeInTheDocument()
    fireEvent.click(screen.getByText(/showMore/))
    expect(onLoadMore).toHaveBeenCalledTimes(1)
  })
  it('showAll=true ignores maxDisplay', () => {
    render(<RoomParticipantList participants={cast} currentUserId="me" currentUserRole="owner" maxDisplay={1} showAll />)
    expect(screen.getByText('Guest Gus')).toBeInTheDocument()
  })
})

describe('RoomParticipantList actions menu', () => {
  const setup = (extra: any = {}) => {
    const fns = { onKick: vi.fn(), onMute: vi.fn(), onChangeRole: vi.fn() }
    render(<RoomParticipantList participants={cast} currentUserId="me" currentUserRole="owner" {...fns} {...extra} />)
    return fns
  }
  it('owner can open menu for member and change role -> payload (id, newRole)', () => {
    const { onChangeRole } = setup()
    fireEvent.click(withinRow('Member Max'))
    // owner can assign member/moderator/admin; member button disabled (current role)
    const modBtn = screen.getByRole('button', { name: /版主/ })
    fireEvent.click(modBtn)
    expect(onChangeRole).toHaveBeenCalledWith('mem', 'moderator')
  })
  it('kick button calls onKick(id) (owner target excluded)', () => {
    const { onKick } = setup()
    fireEvent.click(withinRow('Admin Ann'))
    fireEvent.click(screen.getByRole('button', { name: /kick/ }))
    expect(onKick).toHaveBeenCalledWith('adm')
  })
  it('mute toggle passes !isTyping (source semantics)', () => {
    const { onMute } = setup()
    fireEvent.click(withinRow('Mod Molly')) // typing=true -> unmute label, payload false
    fireEvent.click(screen.getByRole('button', { name: /unmute/ }))
    expect(onMute).toHaveBeenCalledWith('mod', false)
  })
  it('readOnly hides action buttons entirely', () => {
    setup({ readOnly: true })
    expect(screen.queryByLabelText('更多操作')).not.toBeInTheDocument()
  })
  it('self row has no action button; lower-role actor cannot manage higher-role target', () => {
    render(<RoomParticipantList participants={cast} currentUserId="mem" currentUserRole="member" onKick={vi.fn()} />)
    // only rows below member (guest) are manageable -> exactly one menu button
    expect(screen.getAllByLabelText('更多操作')).toHaveLength(1)
    fireEvent.click(screen.getAllByLabelText('更多操作')[0])
    expect(screen.getByRole('button', { name: /kick/ })).toBeInTheDocument()
  })
  it('menu absent when no callbacks provided', () => {
    render(<RoomParticipantList participants={cast} currentUserId="me" currentUserRole="owner" />)
    fireEvent.click(withinRow('Member Max'))
    expect(screen.queryByRole('button', { name: /kick/ })).not.toBeInTheDocument()
  })
})

describe('RoomParticipantListCompact', () => {
  it('shows online/total fraction and overflow +N badge', () => {
    const many = Array.from({ length: 8 }, (_, i) => part({ id: `c${i}`, name: `C${i}`, isOnline: i < 7 }))
    render(<RoomParticipantListCompact participants={many} currentUserId="c0" maxDisplay={3} />)
    expect(screen.getByText('7/8')).toBeInTheDocument()
    expect(screen.getByText('+4')).toBeInTheDocument()
  })
  it('offline participants excluded from avatar stack', () => {
    render(<RoomParticipantListCompact participants={cast} currentUserId="me" />)
    expect(screen.getByText('4/5')).toBeInTheDocument()
    expect(screen.queryByText('G')).not.toBeInTheDocument()
  })
})
