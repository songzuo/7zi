// T793 新增：补 RoomCard 未覆盖分支（时间/成员派生、徽章、头像裁剪、菜单、列表/紧凑布局回调）
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import RoomCard from './RoomCard'
import type { Mock } from 'vitest'
import type { Room, RoomParticipant, RoomType, RoomVisibility } from '@/lib/websocket/rooms'

const participant = (id: string, name: string, color = '#111'): RoomParticipant => ({
  id, name, avatar: '', color, role: 'member', joinedAt: new Date(),
  isTyping: false, lastActivity: new Date(), isOnline: true,
})
const room = (over: Partial<Room> = {}): Room => ({
  id: 'r1', name: '目标房间', type: 'chat', visibility: 'public', ownerId: 'owner1',
  documentId: 'doc-r1',
  participants: new Map([['owner1', participant('owner1', 'alice', '#f00')], ['u2', participant('u2', 'bob', '#0f0')]]),
  data: { content: '', revision: 0 },
  config: { maxParticipants: 100, messageHistoryEnabled: true, persistenceEnabled: true, autoCleanupMinutes: 30, allowGuests: false, enforcePermissions: true },
  createdAt: new Date(), updatedAt: new Date(), lastActivity: new Date(), invites: new Set(), ...over,
})
const minsAgo = (n: number) => new Date(Date.now() - n * 60000)
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000)

let onClick: Mock<() => void>
let onJoin: Mock<(roomId: string) => void>
let onLeave: Mock<(roomId: string) => void>
let onDelete: Mock<(roomId: string) => void>
beforeEach(() => {
  onClick = vi.fn<() => void>()
  onJoin = vi.fn<(roomId: string) => void>()
  onLeave = vi.fn<(roomId: string) => void>()
  onDelete = vi.fn<(roomId: string) => void>()
})

describe('T793 RoomCard derived values', () => {
  it('1 participant => "1 人在线"', () => {
    render(<RoomCard room={room({ participants: new Map([['u2', participant('u2','bob')]]) })} currentUserId="x" />)
    expect(screen.getByText('1 人在线')).toBeTruthy()
  })
  it('5 participants => "5 人在线"', () => {
    const p = new Map(['a','b','c','d','e'].map(id => [id, participant(id, 'n'+id)]))
    render(<RoomCard room={room({ participants: p })} currentUserId="x" />)
    expect(screen.getByText('5 人在线')).toBeTruthy()
  })
  it('lastActivity <1min => 刚刚', () => {
    render(<RoomCard room={room({ lastActivity: new Date() })} currentUserId="x" />)
    expect(screen.getByText('刚刚')).toBeTruthy()
  })
  it('lastActivity 12 minutes => "12 分钟前"', () => {
    render(<RoomCard room={room({ lastActivity: minsAgo(12) })} currentUserId="x" />)
    expect(screen.getByText('12 分钟前')).toBeTruthy()
  })
  it('lastActivity 3 hours => "3 小时前"', () => {
    render(<RoomCard room={room({ lastActivity: minsAgo(180) })} currentUserId="x" />)
    expect(screen.getByText('3 小时前')).toBeTruthy()
  })
  it('lastActivity 2 days => "2 天前"', () => {
    render(<RoomCard room={room({ lastActivity: daysAgo(2) })} currentUserId="x" />)
    expect(screen.getByText('2 天前')).toBeTruthy()
  })
  it('lastActivity 10 days => zh-CN locale date string', () => {
    const d = daysAgo(10)
    render(<RoomCard room={room({ lastActivity: d })} currentUserId="x" />)
    expect(screen.getByText(d.toLocaleDateString('zh-CN'))).toBeTruthy()
  })
  it('avatars sliced to first 3, initial uppercase, title=name, bg=color; 4th absent', () => {
    const p = new Map([['1',participant('1','alice','#aa0000')],['2',participant('2','bob','#00aa00')],['3',participant('3','carol','#0000aa')],['4',participant('4','dave','#aaaa00')]])
    render(<RoomCard room={room({ participants: p })} currentUserId="x" />)
    const a = screen.getByTitle('alice')
    expect(a.textContent).toBe('A'); expect(a.getAttribute('style')).toContain('rgb(170, 0, 0)')
    expect(screen.getByTitle('bob').textContent).toBe('B')
    expect(screen.getByTitle('carol').textContent).toBe('C')
    expect(screen.queryByTitle('dave')).toBeNull()
  })
  it('type labels/icons specific: task/document/voice/video', () => {
    const cases: Array<[RoomType, string, string]> = [
      ['task','📋','任务'],['document','📄','文档'],['voice','🎤','语音'],['video','📹','视频'],
    ]
    for (const [type, icon, label] of cases) {
      const { unmount } = render(<RoomCard room={room({ type })} currentUserId="x" />)
      expect(screen.getByText(icon)).toBeTruthy(); expect(screen.getByText(label)).toBeTruthy(); unmount()
    }
  })
  it('visibility invite-only/public icon+title specific', () => {
    const { unmount } = render(<RoomCard room={room({ visibility: 'invite-only' as RoomVisibility })} currentUserId="x" />)
    const el = screen.getByText('✉️'); expect(el.getAttribute('title')).toBe('仅邀请'); unmount()
    render(<RoomCard room={room({ visibility: 'public' })} currentUserId="x" />)
    expect(screen.getByText('🌐').getAttribute('title')).toBe('公开')
  })
  it('owner badge 所有者 present for owner, absent for non-owner (card)', () => {
    const { unmount } = render(<RoomCard room={room()} currentUserId="owner1" />)
    expect(screen.getByText('所有者')).toBeTruthy(); unmount()
    render(<RoomCard room={room()} currentUserId="u2" />)
    expect(screen.queryByText('所有者')).toBeNull()
  })
  it('allowGuests=true shows 允许访客, false hides it', () => {
    const r = room(); r.config = { ...r.config, allowGuests: true }
    const { unmount } = render(<RoomCard room={r} currentUserId="x" />)
    expect(screen.getByText('允许访客')).toBeTruthy(); unmount()
    render(<RoomCard room={room()} currentUserId="x" />)
    expect(screen.queryByText('允许访客')).toBeNull()
  })
})

describe('T793 RoomCard menu / callbacks', () => {
  it('owner hover menu: delete payload room id and stopPropagation (card onClick not called)', () => {
    render(<RoomCard room={room()} currentUserId="owner1" onClick={onClick} onDelete={onDelete} onLeave={onLeave} />)
    fireEvent.mouseEnter(screen.getByTestId('room-card'))
    fireEvent.click(screen.getByRole('button', { name: '删除房间' }))
    expect(onDelete).toHaveBeenCalledWith('r1'); expect(onClick).not.toHaveBeenCalled()
  })
  it('member non-owner hover menu: leave payload, no delete item', () => {
    render(<RoomCard room={room()} currentUserId="u2" onClick={onClick} onDelete={onDelete} onLeave={onLeave} />)
    fireEvent.mouseEnter(screen.getByTestId('room-card'))
    expect(screen.queryByRole('button', { name: '删除房间' })).toBeNull()
    // workspace 树卡片底部另有同名离开按钮(aria-label 离开房间)，菜单项以 orange 类区分，两树通用
    const menuLeave = screen.getAllByRole('button', { name: '离开房间' }).find(b => b.className.includes('text-orange-600'))
    expect(menuLeave).toBeTruthy()
    if (!menuLeave) throw new Error('未找到菜单中的「离开房间」按钮')
    fireEvent.click(menuLeave)
    expect(onLeave).toHaveBeenCalledWith('r1'); expect(onClick).not.toHaveBeenCalled()
  })
  it('mouseLeave hides menu items', () => {
    render(<RoomCard room={room()} currentUserId="owner1" onDelete={onDelete} />)
    const card = screen.getByTestId('room-card')
    fireEvent.mouseEnter(card); expect(screen.getByRole('button', { name: '删除房间' })).toBeTruthy()
    fireEvent.mouseLeave(card); expect(screen.queryByRole('button', { name: '删除房间' })).toBeNull()
  })
  it('showActions=false hides menu button on card', () => {
    render(<RoomCard room={room()} currentUserId="owner1" onDelete={onDelete} showActions={false} />)
    expect(screen.queryByRole('button', { name: '菜单' })).toBeNull()
  })
  it('null currentUserId: not owner, not member (no owner badge)', () => {
    render(<RoomCard room={room()} currentUserId={null} onDelete={onDelete} onLeave={onLeave} />)
    expect(screen.queryByText('所有者')).toBeNull()
    fireEvent.mouseEnter(screen.getByTestId('room-card'))
    expect(screen.queryByRole('button', { name: '删除房间' })).toBeNull()
    expect(screen.queryByRole('button', { name: '离开房间' })).toBeNull()
  })
})

describe('T793 RoomCard list & compact', () => {
  it('list: non-member join button payload + stopPropagation', () => {
    render(<RoomCard room={room()} currentUserId="outsider" layout="list" onClick={onClick} onJoin={onJoin} />)
    fireEvent.click(screen.getByRole('button', { name: '加入房间' }))
    expect(onJoin).toHaveBeenCalledWith('r1'); expect(onClick).not.toHaveBeenCalled()
  })
  it('list: member non-owner leave button payload + stopPropagation', () => {
    render(<RoomCard room={room()} currentUserId="u2" layout="list" onClick={onClick} onLeave={onLeave} />)
    fireEvent.click(screen.getByRole('button', { name: '离开房间' }))
    expect(onLeave).toHaveBeenCalledWith('r1'); expect(onClick).not.toHaveBeenCalled()
  })
  it('list: owner-member sees neither join nor leave', () => {
    render(<RoomCard room={room()} currentUserId="owner1" layout="list" onJoin={onJoin} onLeave={onLeave} />)
    expect(screen.queryByRole('button', { name: '加入房间' })).toBeNull()
    expect(screen.queryByRole('button', { name: '离开房间' })).toBeNull()
    expect(screen.getByText('所有者')).toBeTruthy()
  })
  it('list: showActions=false hides join for non-member', () => {
    render(<RoomCard room={room()} currentUserId="outsider" layout="list" onJoin={onJoin} showActions={false} />)
    expect(screen.queryByRole('button', { name: '加入房间' })).toBeNull()
  })
  it('list: derived "2 人" and time and selected border-l-4 class', () => {
    render(<RoomCard room={room({ lastActivity: minsAgo(5) })} currentUserId="x" layout="list" isSelected />)
    expect(screen.getByText('2 人')).toBeTruthy(); expect(screen.getByText('5 分钟前')).toBeTruthy()
    expect(screen.getByTestId('room-card-list').className).toContain('border-l-4')
  })
  it('compact: numeric count only (no 人在线), owner crown, onClick', () => {
    render(<RoomCard room={room()} currentUserId="owner1" layout="compact" onClick={onClick} onJoin={onJoin} />)
    expect(screen.getByText('2')).toBeTruthy(); expect(screen.queryByText(/人在线/)).toBeNull()
    expect(screen.getByText('👑')).toBeTruthy()
    fireEvent.click(screen.getByTestId('room-card-compact')); expect(onClick).toHaveBeenCalledTimes(1)
    expect(onJoin).not.toHaveBeenCalled()
  })
  it('compact: non-owner has no crown; selected adds bg-blue-50', () => {
    render(<RoomCard room={room()} currentUserId="u2" layout="compact" isSelected />)
    expect(screen.queryByText('👑')).toBeNull()
    expect(screen.getByTestId('room-card-compact').className).toContain('bg-blue-50')
  })
  it('default layout renders card testid', () => {
    render(<RoomCard room={room()} currentUserId="x" />)
    expect(screen.getByTestId('room-card')).toBeTruthy()
  })
})
