/**
 * T696 coverage: selectors, templates, edges, fetch/create hooks (fetch = external boundary mock only)
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  useNotificationStore,
  useFetchNotifications,
  useCreateNotification,
  selectUnreadCount,
  selectNotifications,
  selectPreferences,
  selectIsLoading,
} from '../store'
import { NotificationType, NotificationPriority, NotificationStatus, NOTIFICATION_TEMPLATES } from '@/types/notifications'
import * as libIndex from '../index'
import type { Notification } from '@/types/notifications'

const make = (over: Partial<Notification> = {}): Notification => ({
  id: 'x1', user_id: 'u1', type: NotificationType.TASK_ASSIGNED, title: 'T', content: 'C',
  priority: NotificationPriority.NORMAL, status: NotificationStatus.UNREAD,
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...over,
})
const S = () => useNotificationStore.getState()

beforeEach(() => {
  act(() => { S().clearAll(); S().resetPreferences(); S().setLoading(false); S().setError(null) })
  localStorage.clear()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('selectors & index exports', () => {
  it('selectors read live state', () => {
    act(() => S().addNotification(make()))
    const st = S()
    expect(selectUnreadCount(st)).toBe(1)
    expect(selectNotifications(st)).toHaveLength(1)
    expect(selectPreferences(st).enabled).toBe(true)
    expect(selectIsLoading(st)).toBe(false)
  })
  it('index re-exports store, enums and templates', () => {
    expect(libIndex.useNotificationStore).toBe(useNotificationStore)
    expect(libIndex.NotificationType.TASK_OVERDUE).toBe('task_overdue')
    expect(libIndex.NotificationPriority.URGENT).toBe('urgent')
    expect(libIndex.NOTIFICATION_TEMPLATES).toBe(NOTIFICATION_TEMPLATES)
  })
  it('templates cover every NotificationType with matching type', () => {
    for (const t of Object.values(NotificationType)) {
      expect(NOTIFICATION_TEMPLATES[t]?.type).toBe(t)
      expect(NOTIFICATION_TEMPLATES[t]?.default_title?.length).toBeGreaterThan(0)
    }
    expect(Object.keys(NOTIFICATION_TEMPLATES)).toHaveLength(Object.values(NotificationType).length)
  })
  it('template priorities: overdue/meeting/high, task_updated low', () => {
    expect(NOTIFICATION_TEMPLATES[NotificationType.TASK_OVERDUE].priority).toBe(NotificationPriority.HIGH)
    expect(NOTIFICATION_TEMPLATES[NotificationType.MEETING_REMINDER].priority).toBe(NotificationPriority.HIGH)
    expect(NOTIFICATION_TEMPLATES[NotificationType.TASK_UPDATED].priority).toBe(NotificationPriority.LOW)
    expect(NOTIFICATION_TEMPLATES[NotificationType.SYSTEM_ANNOUNCEMENT].priority).toBe(NotificationPriority.HIGH)
  })
})

describe('set/add ordering & counting edges', () => {
  it('setNotifications replaces (not appends) and recounts', () => {
    act(() => S().setNotifications([make({ id: 'a' }), make({ id: 'b', status: NotificationStatus.ARCHIVED }), make({ id: 'c', status: NotificationStatus.READ })]))
    expect(S().notifications.map(n => n.id)).toEqual(['a', 'b', 'c'])
    expect(S().unreadCount).toBe(1)
    act(() => S().setNotifications([make({ id: 'd' })]))
    expect(S().notifications).toHaveLength(1); expect(S().unreadCount).toBe(1)
  })
  it('setNotifications with empty resets unread to 0', () => {
    act(() => S().setNotifications([])); expect(S().unreadCount).toBe(0)
  })
  it('addNotification prepends newest-first', () => {
    act(() => { S().addNotification(make({ id: 'old' })); S().addNotification(make({ id: 'new' })) })
    expect(S().notifications.map(n => n.id)).toEqual(['new', 'old'])
  })
  it('adding READ/ARCHIVED does not inflate unreadCount', () => {
    act(() => { S().addNotification(make({ id: 'r', status: NotificationStatus.READ })); S().addNotification(make({ id: 'a', status: NotificationStatus.ARCHIVED })) })
    expect(S().unreadCount).toBe(0)
  })
  it('addNotification preserves optional fields', () => {
    act(() => S().addNotification(make({ group_id: 'g1', related_id: 'r1', related_type: 'task', metadata: { k: 7 } })))
    const n = S().notifications[0]
    expect(n.group_id).toBe('g1'); expect(n.related_id).toBe('r1'); expect(n.metadata).toEqual({ k: 7 })
  })
})

describe('update/remove/mark edges', () => {
  it('updateNotification on missing id is no-op (count unchanged)', () => {
    act(() => S().addNotification(make({ id: 'a' })))
    act(() => S().updateNotification('missing', { title: 'nope', status: NotificationStatus.READ }))
    expect(S().notifications[0].title).toBe('T'); expect(S().unreadCount).toBe(1)
  })
  it('updateNotification partial merge keeps other fields', () => {
    act(() => S().addNotification(make({ id: 'a', title: 'Old', content: 'Keep' })))
    act(() => S().updateNotification('a', { title: 'New' }))
    expect(S().notifications[0]).toMatchObject({ title: 'New', content: 'Keep', status: NotificationStatus.UNREAD })
  })
  it('update to ARCHIVED drops unreadCount', () => {
    act(() => S().addNotification(make({ id: 'a' })))
    act(() => S().updateNotification('a', { status: NotificationStatus.ARCHIVED }))
    expect(S().unreadCount).toBe(0)
  })
  it('removeNotification on missing id keeps list', () => {
    act(() => S().setNotifications([make({ id: 'a' }), make({ id: 'b' })]))
    act(() => S().removeNotification('missing'))
    expect(S().notifications).toHaveLength(2); expect(S().unreadCount).toBe(2)
  })
  it('removeNotification of unread decrements count only for that item', () => {
    act(() => S().setNotifications([make({ id: 'a' }), make({ id: 'b', status: NotificationStatus.READ })]))
    act(() => S().removeNotification('a'))
    expect(S().unreadCount).toBe(0); expect(S().notifications[0].id).toBe('b')
  })
  it('markAsRead on missing id does not corrupt state', () => {
    act(() => S().addNotification(make({ id: 'a' })))
    act(() => S().markAsRead('missing'))
    expect(S().unreadCount).toBe(1)
  })
  it('markAllAsRead on empty stays empty/0', () => {
    act(() => S().markAllAsRead()); expect(S().notifications).toEqual([]); expect(S().unreadCount).toBe(0)
  })
  it('markAllAsRead is idempotent on already-read items (count stays 0)', () => {
    act(() => S().setNotifications([make({ id: 'a', status: NotificationStatus.READ })]))
    act(() => S().markAllAsRead())
    expect(S().unreadCount).toBe(0); expect(S().notifications[0].status).toBe(NotificationStatus.READ)
  })
})

describe('filters on empty / no-match', () => {
  it('filters return [] when store empty', () => {
    expect(S().filterByType(NotificationType.TASK_ASSIGNED)).toEqual([])
    expect(S().filterByPriority(NotificationPriority.HIGH)).toEqual([])
    expect(S().getUnreadNotifications()).toEqual([])
  })
  it('filters return [] on no match, all on match', () => {
    act(() => S().setNotifications([make({ id: 'a', type: NotificationType.USER_MENTION, priority: NotificationPriority.LOW })]))
    expect(S().filterByType(NotificationType.TASK_OVERDUE)).toEqual([])
    expect(S().filterByPriority(NotificationPriority.LOW)).toHaveLength(1)
  })
})

describe('preferences edges', () => {
  it('partial update preserves untouched fields', () => {
    const before = { ...S().preferences }
    act(() => S().updatePreferences({ sound_enabled: false }))
    expect(S().preferences).toEqual({ ...before, sound_enabled: false })
  })
  it('updatePreferences can set user_id and empty enabled_types', () => {
    act(() => S().updatePreferences({ user_id: 'u-9', enabled_types: [] }))
    expect(S().preferences.user_id).toBe('u-9'); expect(S().preferences.enabled_types).toEqual([])
  })
  it('resetPreferences restores exact defaults incl enabled_types set', () => {
    act(() => S().updatePreferences({ enabled: false, enabled_types: [NotificationType.PROJECT_UPDATE] }))
    act(() => S().resetPreferences())
    expect(S().preferences.enabled_types).toEqual(expect.arrayContaining([
      NotificationType.TASK_ASSIGNED, NotificationType.TASK_OVERDUE, NotificationType.MEETING_REMINDER, NotificationType.USER_MENTION,
    ]))
    expect(S().preferences.enabled_types).toHaveLength(4)
  })
  it('default preferences object is not mutated by partial update-then-reset cycle', () => {
    act(() => S().updatePreferences({ email_enabled: false }))
    act(() => S().resetPreferences())
    expect(S().preferences.email_enabled).toBe(true)
  })
})

describe('persist partialize', () => {
  it('persist middleware writes only preferences+notifications (no isLoading/error/unreadCount)', () => {
    act(() => { S().addNotification(make({ id: 'p1' })); S().setLoading(true); S().setError('x') })
    const raw = localStorage.getItem('notification-store')
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw!)
    const state = parsed.state ?? parsed
    expect(state.notifications?.[0]?.id).toBe('p1')
    expect(state.preferences).toBeDefined()
    expect(state.isLoading).toBeUndefined()
    expect(state.error).toBeUndefined()
    expect(state.unreadCount).toBeUndefined()
  })
})

describe('useFetchNotifications hook (fetch boundary mocked)', () => {
  it('success: populates store, clears loading/error, calls correct URL', async () => {
    const stub = vi.fn(async () => ({ ok: true, json: async () => ({ notifications: [make({ id: 'f1' }), make({ id: 'f2', status: NotificationStatus.READ })] }) }))
    vi.stubGlobal('fetch', stub)
    const { result } = renderHook(() => useFetchNotifications())
    await act(async () => { await result.current.fetch() })
    expect(stub).toHaveBeenCalledWith('/api/notifications?per_page=50')
    expect(S().notifications.map(n => n.id)).toEqual(['f1', 'f2'])
    expect(S().unreadCount).toBe(1); expect(S().isLoading).toBe(false); expect(S().error).toBeNull()
  })
  it('missing notifications field defaults to []', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({}) })))
    const { result } = renderHook(() => useFetchNotifications())
    await act(async () => { await result.current.fetch() })
    expect(S().notifications).toEqual([])
  })
  it('non-ok response sets error message and clears loading', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
    const { result } = renderHook(() => useFetchNotifications())
    await act(async () => { await result.current.fetch() })
    expect(S().error).toBe('Failed to fetch notifications'); expect(S().isLoading).toBe(false)
  })
  it('network throw records Error.message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline-42') }))
    const { result } = renderHook(() => useFetchNotifications())
    await act(async () => { await result.current.fetch() })
    expect(S().error).toBe('offline-42'); expect(S().isLoading).toBe(false)
  })
})

describe('useCreateNotification hook (fetch boundary mocked)', () => {
  it('success: POSTs payload with user_id=current, adds returned notification, returns it', async () => {
    const created = make({ id: 'c1', title: 'Hello' })
    const stub = vi.fn(async () => ({ ok: true, json: async () => created }))
    vi.stubGlobal('fetch', stub)
    const { result } = renderHook(() => useCreateNotification())
    let ret: any
    await act(async () => { ret = await result.current.create({ type: NotificationType.TASK_ASSIGNED, title: 'Hello', content: 'C', priority: NotificationPriority.HIGH }) })
    expect(ret).toEqual(created)
    expect(S().notifications[0].id).toBe('c1'); expect(S().isLoading).toBe(false)
    const [, opts] = stub.mock.calls[0] as any
    expect(opts.method).toBe('POST')
    const body = JSON.parse(opts.body)
    expect(body.user_id).toBe('current'); expect(body.title).toBe('Hello'); expect(body.priority).toBe('high')
  })
  it('non-ok: sets error, rethrows, does not add', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
    const { result } = renderHook(() => useCreateNotification())
    await act(async () => { await expect(result.current.create({ type: NotificationType.PROJECT_UPDATE, title: 'x', content: 'y' })).rejects.toThrow('Failed to create notification') })
    expect(S().error).toBe('Failed to create notification'); expect(S().notifications).toEqual([]); expect(S().isLoading).toBe(false)
  })
  it('network throw: sets error and rethrows original', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('net-7') }))
    const { result } = renderHook(() => useCreateNotification())
    await act(async () => { await expect(result.current.create({ type: NotificationType.PROJECT_UPDATE, title: 'x', content: 'y' })).rejects.toThrow('net-7') })
    expect(S().error).toBe('net-7')
  })
})
