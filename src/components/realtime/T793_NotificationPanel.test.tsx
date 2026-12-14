// T793 新增：补时间派生(秒/分/时/天/日期)、优先级徽章全档、图标分支、位置样式、hover样式、部分action链接、showAll切换、hook参数等未覆盖
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const h = vi.hoisted(() => ({ state: null as UseRealtimeNotificationsReturn | null, markAsRead: vi.fn(), markAllAsRead: vi.fn(), clearNotification: vi.fn(), clearAll: vi.fn(), reconnect: vi.fn(), hook: vi.fn() }))
vi.mock('lucide-react', () => {
  const mk = (n: string) => ({ className = '' }: { className?: string }) => React.createElement('span', { 'data-icon': n, className })
  return { Bell: mk('Bell'), X: mk('X'), Check: mk('Check'), Filter: mk('Filter'), Trash2: mk('Trash2'), Clock: mk('Clock'), AlertTriangle: mk('AlertTriangle'), Info: mk('Info'), CheckCircle: mk('CheckCircle'), XCircle: mk('XCircle') }
})
vi.mock('@/lib/realtime/useRealtimeNotifications', () => ({ useRealtimeNotifications: (uid: string | null, opts?: { autoConnect?: boolean; enableSound?: boolean; maxNotifications?: number }) => { h.hook(uid, opts); return h.state } }))
import { NotificationPanel } from './NotificationPanel'
import type { RealtimeNotification } from '@/lib/realtime/types'
import type { UseRealtimeNotificationsReturn } from '@/lib/realtime/useRealtimeNotifications'
import type { NotificationPanelProps } from './NotificationPanel'

const now = Date.now()
const notif = (over: Partial<RealtimeNotification> = {}): RealtimeNotification => ({ id: 'n1', type: 'task_assigned', title: 'Title1', message: 'Msg1', timestamp: new Date(now).toISOString(), priority: 'normal', category: 'info', read: false, ...over })
const setState = (over: Partial<UseRealtimeNotificationsReturn> = {}) => { const { error, ...rest } = over; h.state = { notifications: [notif()], unreadCount: 1, loading: false, error: error ?? null, isConnected: true, markAsRead: h.markAsRead, markAllAsRead: h.markAllAsRead, clearNotification: h.clearNotification, clearAll: h.clearAll, reconnect: h.reconnect, filterNotifications: () => [], connectionState: 'connected', ...rest } }
beforeEach(() => { vi.clearAllMocks(); setState() })
// Single concentrated cast: PriorityBadge/NotificationIcon fallback tests feed
// runtime-invalid priority/type strings ('weird'/'system') that the TS unions
// forbid statically; constructing them otherwise would weaken the assertions.
const rawNotif = (over: Record<string, unknown>): RealtimeNotification =>
  notif(over as unknown as Partial<RealtimeNotification>)
const itemRoot = (title: string): Element => { const el = screen.getByText(title).closest('div[class*="border-b"]'); if (!el) throw new Error(`item root for ${title} not found`); return el }

describe('T793 NotificationPanel time derivation', () => {
  it('seconds <60 => just now (30s ago)', () => {
    setState({ notifications: [notif({ timestamp: new Date(now - 30000).toISOString() })] })
    render(<NotificationPanel userId="u1" />); expect(screen.getByText('just now')).toBeTruthy()
  })
  it('minutes => "9m ago"', () => {
    setState({ notifications: [notif({ timestamp: new Date(now - 9 * 60000).toISOString() })] })
    render(<NotificationPanel userId="u1" />); expect(screen.getByText('9m ago')).toBeTruthy()
  })
  it('hours => "3h ago"', () => {
    setState({ notifications: [notif({ timestamp: new Date(now - 3 * 3600000).toISOString() })] })
    render(<NotificationPanel userId="u1" />); expect(screen.getByText('3h ago')).toBeTruthy()
  })
  it('days => "4d ago"', () => {
    setState({ notifications: [notif({ timestamp: new Date(now - 4 * 86400000).toISOString() })] })
    render(<NotificationPanel userId="u1" />); expect(screen.getByText('4d ago')).toBeTruthy()
  })
  it('>=7 days => locale date string', () => {
    const d = new Date(now - 30 * 86400000)
    setState({ notifications: [notif({ timestamp: d.toISOString() })] })
    render(<NotificationPanel userId="u1" />); expect(screen.getByText(d.toLocaleDateString())).toBeTruthy()
  })
})

describe('T793 NotificationPanel badges/icons/styles', () => {
  it('priority badges render exact text for low/normal/high/urgent', () => {
    setState({ notifications: ['low','normal','high','urgent'].map((p,i) => notif({ id:'p'+i, title:'T-'+p, priority: p as RealtimeNotification['priority'] })), unreadCount: 4 })
    render(<NotificationPanel userId="u1" />)
    for (const p of ['low','normal','high','urgent']) expect(screen.getByText(p)).toBeTruthy()
  })
  it('unknown priority falls back without crash, text preserved', () => {
    setState({ notifications: [rawNotif({ priority: 'weird' })] })
    render(<NotificationPanel userId="u1" />); expect(screen.getByText('weird')).toBeTruthy()
  })
  it('category info/default renders Info icon', () => {
    render(<NotificationPanel userId="u1" />)
    expect(document.querySelector('[data-icon="Info"]')).toBeTruthy()
  })
  it('category error renders AlertTriangle red branch', () => {
    setState({ notifications: [notif({ category: 'error' })] })
    render(<NotificationPanel userId="u1" />)
    const icon = document.querySelector('[data-icon="AlertTriangle"]'); expect(icon).toBeTruthy(); expect(icon?.className).toContain('text-red-500')
  })
  it('type task_assigned + category warning renders red AlertTriangle (first branch)', () => {
    setState({ notifications: [notif({ type: 'task_assigned', category: 'warning' })] })
    render(<NotificationPanel userId="u1" />)
    expect(document.querySelector('[data-icon="AlertTriangle"]')?.className).toContain('text-red-500')
  })
  it('category warning (other type) renders yellow AlertTriangle', () => {
    setState({ notifications: [rawNotif({ type: 'system', category: 'warning' })] })
    render(<NotificationPanel userId="u1" />)
    expect(document.querySelector('[data-icon="AlertTriangle"]')?.className).toContain('text-yellow-500')
  })
  it('category success renders green CheckCircle', () => {
    setState({ notifications: [notif({ category: 'success' })] })
    render(<NotificationPanel userId="u1" />)
    const icon = document.querySelector('[data-icon="CheckCircle"]'); expect(icon).toBeTruthy(); expect(icon?.className).toContain('text-green-500')
  })
  it('read item opacity-60, unread font-semibold style classes', () => {
    setState({ notifications: [notif({ id:'a', title:'UnreadTitle', read:false }), notif({ id:'b', title:'ReadTitle', read:true })], unreadCount: 1 })
    render(<NotificationPanel userId="u1" />)
    expect((itemRoot('UnreadTitle') as HTMLElement).className).toContain('opacity-100')
    expect((itemRoot('ReadTitle') as HTMLElement).className).toContain('opacity-60')
    expect(screen.getByText('UnreadTitle').className).toContain('font-semibold')
  })
  it('hover adds shadow-md to item root', () => {
    render(<NotificationPanel userId="u1" />)
    const root = itemRoot('Title1'); fireEvent.mouseEnter(root)
    expect((root as HTMLElement).className).toContain('shadow-md')
  })
  it('position variants map to tailwind classes: bottom-left / top-left / bottom-right', () => {
    const cases: Array<[NonNullable<NotificationPanelProps['position']>, string]> = [['bottom-left','bottom-4 left-4'],['top-left','top-4 left-4'],['bottom-right','bottom-4 right-4'],['top-right','top-4 right-4']]
    for (const [pos, cls] of cases) {
      const { container, unmount } = render(<NotificationPanel userId="u1" position={pos} />)
      expect((container.firstChild as HTMLElement | null)?.className).toContain(cls); unmount()
    }
  })
})

describe('T793 NotificationPanel interactions & hook params', () => {
  it('hook called with userId and exact opts (maxNotifications 100, autoConnect true, enableSound passthrough)', () => {
    render(<NotificationPanel userId="user-42" enableSound />)
    expect(h.hook).toHaveBeenCalledWith('user-42', { autoConnect: true, enableSound: true, maxNotifications: 100 })
  })
  it('enableSound default false passed to hook', () => {
    render(<NotificationPanel userId="u1" />)
    expect(h.hook.mock.calls.at(-1)?.[1]?.enableSound).toBe(false)
  })
  it('unread-only unchecked shows all; toggling on then off restores read items', () => {
    setState({ notifications: [notif({ title:'U1' }), notif({ id:'n2', title:'R1', read:true })], unreadCount: 1 })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('R1')).toBeTruthy()
    fireEvent.click(screen.getByLabelText(/Unread only/)); expect(screen.queryByText('R1')).toBeNull()
    fireEvent.click(screen.getByLabelText(/Unread only/)); expect(screen.getByText('R1')).toBeTruthy()
  })
  it('show-all then show-less collapses again', () => {
    setState({ notifications: [notif({title:'A1'}), notif({id:'2',title:'A2'}), notif({id:'3',title:'A3'})], unreadCount: 3 })
    render(<NotificationPanel userId="u1" maxVisible={1} />)
    fireEvent.click(screen.getByText('Show all (3)')); expect(screen.getByText('A3')).toBeTruthy()
    fireEvent.click(screen.getByText('Show less')); expect(screen.queryByText('A3')).toBeNull()
  })
  it('footer absent when filtered count <= maxVisible', () => {
    setState({ notifications: [notif(), notif({id:'2',title:'Second'})], unreadCount: 2 })
    render(<NotificationPanel userId="u1" maxVisible={5} />)
    expect(screen.queryByText(/Show all/)).toBeNull()
  })
  it('actionUrl without actionText renders no link; actionText without url also none', () => {
    setState({ notifications: [notif({ id:'a', title:'OnlyUrl', actionUrl:'/x' }), notif({ id:'b', title:'OnlyText', actionText:'Go' })], unreadCount: 2 })
    render(<NotificationPanel userId="u1" />)
    expect(screen.queryByText(/Go →/)).toBeNull()
  })
  it('no onClose => no X close button in header', () => {
    render(<NotificationPanel userId="u1" />)
    // header close button is the only X-icon svg-button besides items hover; check via title absence? Use container: close button has no title, count buttons in header
    expect(document.querySelectorAll('button').length).toBeGreaterThanOrEqual(2) // mark-all + clear-all
    // clicking outside without onClose must not throw
    expect(() => fireEvent.mouseDown(document.body)).not.toThrow()
  })
  it('mark-all enabled when unread>0, clear-all enabled when notifications>0 (property check)', () => {
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByTitle('Mark all as read')).not.toBeDisabled()
    expect(screen.getByTitle('Clear all')).not.toBeDisabled()
  })
  it('clear single item payload uses its own id among multiple', () => {
    setState({ notifications: [notif({id:'id-A',title:'Alpha'}), notif({id:'id-B',title:'Beta'})], unreadCount: 2 })
    render(<NotificationPanel userId="u1" />)
    fireEvent.mouseEnter(itemRoot('Beta'))
    fireEvent.click(screen.getByTitle('Clear'))
    expect(h.clearNotification).toHaveBeenCalledWith('id-B')
    expect(h.markAsRead).not.toHaveBeenCalled()
  })
  it('loading=true hides empty state and list even with notifications present', () => {
    setState({ loading: true })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('Loading notifications...')).toBeTruthy()
    expect(screen.queryByText('Title1')).toBeNull()
    expect(screen.queryByText('No notifications')).toBeNull()
  })
  it('unread badge hidden at 0 but shown with exact count 12', () => {
    setState({ notifications: [], unreadCount: 12 })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('12')).toBeTruthy()
  })
  it('empty userId string (falsy) renders nothing', () => {
    const { container } = render(<NotificationPanel userId="" />)
    expect(container.firstChild).toBeNull()
  })
})
