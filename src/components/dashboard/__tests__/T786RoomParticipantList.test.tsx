/**
 * T786 RoomParticipantList tests — gap-fill beyond T758 (15 cases).
 * T758 already covered: basic render/role names/self badge, stats badges,
 * typing text + avatar initial, empty state, self-first sort, maxDisplay+
 * onLoadMore, showAll, owner changeRole/kick/mute payloads, readOnly,
 * member-actor button count, no-callback menu, Compact fraction/overflow.
 * This file covers the uncovered branches: online/role/activity sort keys,
 * formatLastActive buckets, role colour classes, avatar image branch,
 * typing-badge absence, menu toggle/close-on-action, current-role disabled
 * option, per-actor filteredRoles, single-callback menus, maxDisplay edges,
 * Compact defaults/ring/empty, className, stats derivation on rerender.
 * No loading/error props exist on this component (source has none).
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const out: any = { ...actual }
  for (const n of ['Users','MoreVertical','Crown','Shield','User','Clock','MessageSquare','X']) if (!out[n]) out[n] = Stub
  return out
})

import { RoomParticipantList, RoomParticipantListCompact } from '../RoomParticipantList'
import type { RoomParticipant } from '@/lib/websocket/rooms'

const ago = (m: number) => new Date(Date.now() - m * 60000)
let seq = 0
const part = (over: Partial<RoomParticipant> & { id?: string } = {}): RoomParticipant => {
  const id = over.id ?? `p${++seq}`
  return { name: `Name-${id}`, color: '#222', role: 'member', joinedAt: ago(1000), isTyping: false, lastActivity: ago(5), isOnline: true, ...over, id }
}
const menuBtnFor = (name: string) =>
  screen.getByText(name).closest('div.relative')!.querySelector('button[aria-label="更多操作"]') as HTMLElement
const namesInOrder = () => {
  const texts: string[] = []
  document.querySelectorAll('h4').forEach(h => texts.push(h.textContent ?? ''))
  return texts
}

describe('T786 sorting derivation', () => {
  const me = part({ id: 'me', name: 'Me', role: 'owner' })
  it('online guest sorts before offline admin (online key beats role)', () => {
    render(<RoomParticipantList participants={[
      part({ id: 'offAdm', name: 'OffAdmin', role: 'admin', isOnline: false }),
      part({ id: 'onGuest', name: 'OnGuest', role: 'guest', isOnline: true }),
      me,
    ]} currentUserId="me" currentUserRole="owner" />)
    expect(namesInOrder().join('|')).toContain('OnGuest')
    const order = namesInOrder()
    expect(order.indexOf('OnGuest')).toBeLessThan(order.indexOf('OffAdmin'))
  })
  it('same online+role sorts by most-recent activity first', () => {
    render(<RoomParticipantList participants={[
      part({ id: 'old', name: 'OldMember', lastActivity: ago(120) }),
      part({ id: 'new', name: 'NewMember', lastActivity: ago(1) }),
      me,
    ]} currentUserId="me" currentUserRole="owner" />)
    const order = namesInOrder()
    expect(order.indexOf('NewMember')).toBeLessThan(order.indexOf('OldMember'))
  })
  it('role key orders owner<admin<moderator<member<guest among online non-self', () => {
    render(<RoomParticipantList participants={[
      part({ id: 'g', name: 'Gst', role: 'guest' }),
      part({ id: 'm', name: 'Mem', role: 'member' }),
      part({ id: 'md', name: 'Mod', role: 'moderator' }),
      part({ id: 'ad', name: 'Adm', role: 'admin' }),
      me,
    ]} currentUserId="me" currentUserRole="owner" />)
    const order = namesInOrder()
    expect(order.indexOf('Adm')).toBeLessThan(order.indexOf('Mod'))
    expect(order.indexOf('Mod')).toBeLessThan(order.indexOf('Mem'))
    expect(order.indexOf('Mem')).toBeLessThan(order.indexOf('Gst'))
  })
})

describe('T786 formatLastActive buckets', () => {
  const renderOne = (mins: number) =>
    render(<RoomParticipantList participants={[part({ id: 'x', name: 'Xray', lastActivity: ago(mins) })]} currentUserId="someone-else" currentUserRole="member" />)
  it('<60s shows 刚刚', () => { renderOne(0); expect(screen.getByText('刚刚')).toBeInTheDocument() })
  it('minutes bucket shows N 分钟前', () => { renderOne(7); expect(screen.getByText('7 分钟前')).toBeInTheDocument() })
  it('hours bucket shows N 小时前', () => { renderOne(3 * 60); expect(screen.getByText('3 小时前')).toBeInTheDocument() })
  it('days bucket shows N 天前', () => { renderOne(2 * 24 * 60); expect(screen.getByText('2 天前')).toBeInTheDocument() })
})

describe('T786 badges & avatar branches', () => {
  it('role colour classes are applied per role', () => {
    render(<RoomParticipantList participants={[
      part({ id: 'o', name: 'Own', role: 'owner' }), part({ id: 'a', name: 'Adm', role: 'admin' }),
      part({ id: 'md', name: 'Mod', role: 'moderator' }), part({ id: 'me2', name: 'Mem', role: 'member' }),
      part({ id: 'g', name: 'Gst', role: 'guest' }),
    ]} currentUserId="nobody" currentUserRole="member" />)
    expect(document.querySelector('.text-yellow-600')).not.toBeNull()
    expect(document.querySelector('.text-red-600')).not.toBeNull()
    expect(document.querySelector('.text-purple-600')).not.toBeNull()
    expect(document.querySelector('.text-blue-600')).not.toBeNull()
    expect(document.querySelector('.text-zinc-600')).not.toBeNull()
  })
  it('avatar URL renders an image with the participant name as alt, no initial letter', () => {
    render(<RoomParticipantList participants={[part({ id: 'av', name: 'Pic Person', avatar: 'https://example.com/a.png' })]} currentUserId="x" currentUserRole="member" />)
    expect(screen.getByAltText('Pic Person')).toBeInTheDocument()
    expect(screen.queryByText('P')).not.toBeInTheDocument()
  })
  it('typing badge is absent from header when nobody is typing', () => {
    render(<RoomParticipantList participants={[part({ id: 'a', name: 'Quiet' })]} currentUserId="x" currentUserRole="member" />)
    expect(screen.queryByText(/typing/)).not.toBeInTheDocument()
    expect(screen.queryByText('输入中...')).not.toBeInTheDocument()
  })
  it('stats derive from the new array on rerender (online/total recount)', () => {
    const { rerender } = render(<RoomParticipantList participants={[part({ id: 'a', name: 'One' })]} currentUserId="x" currentUserRole="member" />)
    expect(screen.getByText(/1.*total/)).toBeInTheDocument()
    rerender(<RoomParticipantList participants={[
      part({ id: 'a', name: 'One' }), part({ id: 'b', name: 'Two', isOnline: false }),
      part({ id: 'c', name: 'Three', isTyping: true }),
    ]} currentUserId="x" currentUserRole="member" />)
    expect(screen.getByText(/2.*online/)).toBeInTheDocument()
    expect(screen.getByText(/3.*total/)).toBeInTheDocument()
    expect(screen.getByText(/1.*typing/)).toBeInTheDocument()
  })
  it('custom className is applied to the wrapper', () => {
    const { container } = render(<RoomParticipantList participants={[]} currentUserId="x" currentUserRole="member" className="my-custom-list" />)
    expect(container.firstElementChild?.className).toContain('my-custom-list')
  })
})

describe('T786 actions menu branches', () => {
  const cast = () => [part({ id: 'me', name: 'Me', role: 'owner' }),
    part({ id: 'adm', name: 'Admin Ann', role: 'admin' }),
    part({ id: 'mem', name: 'Member Max', role: 'member' }),
    part({ id: 'gst', name: 'Guest Gus', role: 'guest', isOnline: false })]
  it('clicking the menu button again closes the menu', () => {
    render(<RoomParticipantList participants={cast()} currentUserId="me" currentUserRole="owner" onKick={vi.fn()} onMute={vi.fn()} onChangeRole={vi.fn()} />)
    fireEvent.click(menuBtnFor('Member Max'))
    expect(screen.getByRole('button', { name: /kick/ })).toBeInTheDocument()
    fireEvent.click(menuBtnFor('Member Max'))
    expect(screen.queryByRole('button', { name: /kick/ })).not.toBeInTheDocument()
  })
  it('menu closes after a kick click (onClose fired)', () => {
    const onKick = vi.fn()
    render(<RoomParticipantList participants={cast()} currentUserId="me" currentUserRole="owner" onKick={onKick} />)
    fireEvent.click(menuBtnFor('Guest Gus'))
    fireEvent.click(screen.getByRole('button', { name: /kick/ }))
    expect(onKick).toHaveBeenCalledWith('gst')
    expect(screen.queryByRole('button', { name: /kick/ })).not.toBeInTheDocument()
  })
  it('mute for a non-typing target passes true and menu label is mute', () => {
    const onMute = vi.fn()
    render(<RoomParticipantList participants={cast()} currentUserId="me" currentUserRole="owner" onMute={onMute} />)
    fireEvent.click(menuBtnFor('Member Max'))
    fireEvent.click(screen.getByRole('button', { name: /mute/ }))
    expect(onMute).toHaveBeenCalledWith('mem', true)
  })
  it('current-role option in changeRole menu is disabled, others enabled', () => {
    render(<RoomParticipantList participants={cast()} currentUserId="me" currentUserRole="owner" onChangeRole={vi.fn()} />)
    fireEvent.click(menuBtnFor('Member Max'))
    const memberBtn = screen.getByRole('button', { name: /成员/ }) as HTMLButtonElement
    expect(memberBtn.disabled).toBe(true)
    expect((screen.getByRole('button', { name: /管理员/ }) as HTMLButtonElement).disabled).toBe(false)
  })
  it('admin actor gets moderator/member options but NOT admin (filteredRoles)', () => {
    render(<RoomParticipantList participants={cast()} currentUserId="adm" currentUserRole="admin" onChangeRole={vi.fn()} />)
    fireEvent.click(menuBtnFor('Member Max'))
    expect(screen.queryByRole('button', { name: /管理员/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /版主/ })).toBeInTheDocument()
  })
  it('guest actor manages nobody: zero menu buttons', () => {
    render(<RoomParticipantList participants={cast()} currentUserId="gst" currentUserRole="guest" onKick={vi.fn()} onMute={vi.fn()} onChangeRole={vi.fn()} />)
    expect(screen.queryAllByLabelText('更多操作')).toHaveLength(0)
  })
  it('only onKick provided -> menu shows kick only, no role/mute buttons', () => {
    render(<RoomParticipantList participants={cast()} currentUserId="me" currentUserRole="owner" onKick={vi.fn()} />)
    fireEvent.click(menuBtnFor('Member Max'))
    expect(screen.getByRole('button', { name: /kick/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /mute|unmute/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /版主/ })).not.toBeInTheDocument()
  })
  it('only onMute provided -> menu shows mute only, no kick/role buttons', () => {
    render(<RoomParticipantList participants={cast()} currentUserId="me" currentUserRole="owner" onMute={vi.fn()} />)
    fireEvent.click(menuBtnFor('Member Max'))
    expect(screen.getByRole('button', { name: /mute/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /kick/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /管理员/ })).not.toBeInTheDocument()
  })
})

describe('T786 maxDisplay edges', () => {
  const five = () => Array.from({ length: 5 }, (_, i) => part({ id: `f${i}`, name: `F${i}` }))
  it('maxDisplay equal to total shows everyone and no showMore', () => {
    const onLoadMore = vi.fn()
    render(<RoomParticipantList participants={five()} currentUserId="x" currentUserRole="member" maxDisplay={5} onLoadMore={onLoadMore} />)
    expect(screen.getByText('F4')).toBeInTheDocument()
    expect(screen.queryByText(/showMore/)).not.toBeInTheDocument()
  })
  it('maxDisplay=0: slice hides rows and hasMore=!maxDisplay is falsy so no showMore', () => {
    // Source: hasMore = !showAll && maxDisplay && len > maxDisplay -> 0 is
    // falsy, so no show-more button even though rows are hidden. Total stat
    // still counts all participants.
    render(<RoomParticipantList participants={five()} currentUserId="x" currentUserRole="member" maxDisplay={0} onLoadMore={vi.fn()} />)
    expect(screen.queryByText('F0')).not.toBeInTheDocument()
    expect(screen.getByText(/5.*total/)).toBeInTheDocument()
    expect(screen.queryByText(/showMore/)).not.toBeInTheDocument()
  })
  it('no maxDisplay -> all rows, no showMore', () => {
    render(<RoomParticipantList participants={five()} currentUserId="x" currentUserRole="member" />)
    expect(screen.getByText('F4')).toBeInTheDocument()
    expect(screen.queryByText(/showMore/)).not.toBeInTheDocument()
  })
})

describe('T786 Compact edges', () => {
  it('empty participants shows 0/0 and no overflow badge', () => {
    render(<RoomParticipantListCompact participants={[]} />)
    expect(screen.getByText('0/0')).toBeInTheDocument()
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument()
  })
  it('default maxDisplay=5 caps stack with +N for the 6th online member', () => {
    const many = Array.from({ length: 6 }, (_, i) => part({ id: `c${i}`, name: `C${i}` }))
    render(<RoomParticipantListCompact participants={many} />)
    expect(screen.getByText('6/6')).toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
  })
  it('current-user avatar gets the blue ring class; others do not', () => {
    const { container } = render(<RoomParticipantListCompact participants={[
      part({ id: 'me', name: 'Me' }), part({ id: 'o', name: 'Other' }),
    ]} currentUserId="me" />)
    const rings = container.querySelectorAll('.ring-blue-500')
    expect(rings).toHaveLength(1)
    expect(rings[0].getAttribute('title')).toContain('Me')
  })
  it('avatar tile title carries name and localized role name', () => {
    const { container } = render(<RoomParticipantListCompact participants={[part({ id: 'a', name: 'Boss', role: 'admin' })]} />)
    const tile = container.querySelector('[title]')
    expect(tile?.getAttribute('title')).toContain('Boss')
    expect(tile?.getAttribute('title')).toContain('管理员')
  })
})
