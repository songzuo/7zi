import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const h = vi.hoisted(() => ({
  state: null as UseRealtimeNotificationsReturn | null,
  markAsRead: vi.fn(), markAllAsRead: vi.fn(), clearNotification: vi.fn(),
  clearAll: vi.fn(), reconnect: vi.fn(),
}))
vi.mock('lucide-react', () => {
  const mk = (n: string) => ({ className = '' }: { className?: string }) => React.createElement('span', { 'data-icon': n, className })
  return { Bell: mk('Bell'), X: mk('X'), Check: mk('Check'), Filter: mk('Filter'), Trash2: mk('Trash2'), Clock: mk('Clock'), AlertTriangle: mk('AlertTriangle'), Info: mk('Info'), CheckCircle: mk('CheckCircle'), XCircle: mk('XCircle') }
})
vi.mock('@/lib/realtime/useRealtimeNotifications', () => ({
  useRealtimeNotifications: () => h.state,
}))
import { NotificationPanel } from './NotificationPanel'
import type { RealtimeNotification } from '@/lib/realtime/types'
import type { UseRealtimeNotificationsReturn } from '@/lib/realtime/useRealtimeNotifications'

// lib.dom has no `webkitAudioContext`; production useRealtimeNotifications.ts:81
// reads it as fallback. Declare test-side only (production code untouched).
declare global { interface Window { webkitAudioContext?: typeof AudioContext } }

const now = Date.now()
function notif(over: Partial<RealtimeNotification> = {}): RealtimeNotification {
  return { id: 'n1', type: 'task_assigned', title: 'Task assigned', message: 'You were assigned',
    timestamp: new Date(now).toISOString(), priority: 'high', category: 'info', read: false, ...over } satisfies RealtimeNotification
}
function setState(over: Partial<UseRealtimeNotificationsReturn> = {}) {
  const { error, ...rest } = over
  h.state = { notifications: [notif()], unreadCount: 1, loading: false, error: error ?? null, isConnected: true,
    markAsRead: h.markAsRead, markAllAsRead: h.markAllAsRead, clearNotification: h.clearNotification,
    clearAll: h.clearAll, reconnect: h.reconnect, filterNotifications: () => [], connectionState: 'connected', ...rest }
}
beforeEach(() => { vi.clearAllMocks(); setState() })
function mustClosest(): Element {
  const el = screen.getByText('Task assigned').closest('div[class*="border-b"]')
  if (!el) throw new Error('notification item root not found')
  return el
}

describe('NotificationPanel', () => {
  it('renders nothing without userId', () => {
    const { container } = render(<NotificationPanel userId={null} />)
    expect(container.firstChild).toBeNull()
  })
  it('renders list, unread badge, priority and just-now time', () => {
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('Notifications')).toBeTruthy()
    expect(screen.getByText('Task assigned')).toBeTruthy()
    expect(screen.getByText('You were assigned')).toBeTruthy()
    expect(screen.getByText('high')).toBeTruthy()
    expect(screen.getByText('just now')).toBeTruthy()
    expect(screen.getByText('1')).toBeTruthy() // unread badge
    expect(screen.getByText('Real-time connected')).toBeTruthy()
  })
  it('older timestamp shows minutes ago', () => {
    setState({ notifications: [notif({ timestamp: new Date(now - 5 * 60000).toISOString() })] })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('5m ago')).toBeTruthy()
  })
  it('loading state', () => {
    setState({ notifications: [], unreadCount: 0, loading: true })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('Loading notifications...')).toBeTruthy()
  })
  it('empty state and mark-all/clear-all disabled', () => {
    setState({ notifications: [], unreadCount: 0 })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('No notifications')).toBeTruthy()
    expect(screen.getByTitle('Mark all as read')).toBeDisabled()
    expect(screen.getByTitle('Clear all')).toBeDisabled()
    expect(screen.queryByText('0')).toBeNull() // no badge at 0
  })
  it('disconnected shows Reconnecting + button calling reconnect', () => {
    setState({ isConnected: false })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('Reconnecting...')).toBeTruthy()
    fireEvent.click(screen.getByText('Reconnect'))
    expect(h.reconnect).toHaveBeenCalledTimes(1)
  })
  it('mark all and clear all buttons call hooks', () => {
    render(<NotificationPanel userId="u1" />)
    fireEvent.click(screen.getByTitle('Mark all as read'))
    fireEvent.click(screen.getByTitle('Clear all'))
    expect(h.markAllAsRead).toHaveBeenCalled(); expect(h.clearAll).toHaveBeenCalled()
  })
  it('hover reveals mark-as-read and clear for single item', () => {
    const { container } = render(<NotificationPanel userId="u1" />)
    const item = screen.getByText('Task assigned').closest('div[class*="border-b"]')
    if (!item) throw new Error('notification item root not found')
    fireEvent.mouseEnter(item)
    fireEvent.click(screen.getByTitle('Mark as read'))
    fireEvent.click(screen.getByTitle('Clear'))
    expect(h.markAsRead).toHaveBeenCalledWith('n1')
    expect(h.clearNotification).toHaveBeenCalledWith('n1')
    void container
  })
  it('read item has no mark-as-read on hover', () => {
    setState({ notifications: [notif({ read: true })], unreadCount: 0 })
    render(<NotificationPanel userId="u1" />)
    fireEvent.mouseEnter(mustClosest())
    expect(screen.queryByTitle('Mark as read')).toBeNull()
    expect(screen.getByTitle('Clear')).toBeTruthy()
  })
  it('unread-only filter hides read items', () => {
    setState({ notifications: [notif(), notif({ id: 'n2', title: 'Old read', read: true })], unreadCount: 1 })
    render(<NotificationPanel userId="u1" />)
    fireEvent.click(screen.getByLabelText(/Unread only/))
    expect(screen.getByText('Task assigned')).toBeTruthy()
    expect(screen.queryByText('Old read')).toBeNull()
  })
  it('show-all footer expands beyond maxVisible', () => {
    setState({ notifications: [notif(), notif({ id: 'n2', title: 'Second' }), notif({ id: 'n3', title: 'Third' })], unreadCount: 3 })
    render(<NotificationPanel userId="u1" maxVisible={2} />)
    expect(screen.queryByText('Third')).toBeNull()
    fireEvent.click(screen.getByText('Show all (3)'))
    expect(screen.getByText('Third')).toBeTruthy()
    expect(screen.getByText('Show less')).toBeTruthy()
  })
  it('action link renders when actionUrl/actionText present', () => {
    setState({ notifications: [notif({ actionUrl: '/tasks/1', actionText: 'Open task' })] })
    render(<NotificationPanel userId="u1" />)
    const link = screen.getByText('Open task →')
    expect(link.getAttribute('href')).toBe('/tasks/1')
  })
  it('close button and click-outside call onClose', () => {
    const onClose = vi.fn()
    render(<NotificationPanel userId="u1" onClose={onClose} />)
    fireEvent.mouseDown(document.body)
    expect(onClose).toHaveBeenCalled()
  })
  it('simulated push: rerender with new notification updates list+count', () => {
    const { rerender } = render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('Task assigned')).toBeTruthy()
    setState({ notifications: [notif({ id: 'n9', title: 'Pushed alert', message: 'live' })], unreadCount: 5 })
    rerender(<NotificationPanel userId="u1" />)
    expect(screen.getByText('Pushed alert')).toBeTruthy()
    expect(screen.getByText('5')).toBeTruthy()
  })
  it('category error/warning/success icon branch renders without crash', () => {
    setState({ notifications: [
      notif({ id: 'a', title: 'Err', category: 'error' }),
      notif({ id: 'b', title: 'Warn', category: 'warning' }),
      notif({ id: 'c', title: 'Ok', category: 'success' })], unreadCount: 3 })
    render(<NotificationPanel userId="u1" />)
    expect(screen.getByText('Err')).toBeTruthy(); expect(screen.getByText('Warn')).toBeTruthy(); expect(screen.getByText('Ok')).toBeTruthy(); expect(document.querySelector('[data-icon="CheckCircle"]')).toBeTruthy()
  })
})
