/**
 * T707 coverage: notifications store — creation/push ingress, read-state
 * transitions, preference filtering surface, expiry-adjacent behaviour
 * (100-cap eviction + persist partialize), selectors, templates.
 * Only external boundaries are stubbed: global fetch and Date.
 * Production store code is imported and exercised for real.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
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
import {
  NotificationType,
  NotificationPriority,
  NotificationStatus,
  NOTIFICATION_TEMPLATES,
} from '@/types/notifications'
import type { Notification } from '@/types/notifications'

let seq = 0
const make = (over: Partial<Notification> = {}): Notification => ({
  id: `n${++seq}`,
  user_id: 'u-t707',
  type: NotificationType.TASK_ASSIGNED,
  title: 'Title',
  content: 'Body',
  priority: NotificationPriority.NORMAL,
  status: NotificationStatus.UNREAD,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...over,
})
const S = () => useNotificationStore.getState()
const seed = (list: Notification[]) => act(() => S().setNotifications(list))

beforeEach(() => {
  seq = 0
  act(() => { S().clearAll(); S().resetPreferences(); S().setLoading(false); S().setError(null) })
  localStorage.clear()
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('T707 initial state & defaults', () => {
  it('starts empty, not loading, no error, unread 0', () => {
    expect(S().notifications).toEqual([])
    expect(S().unreadCount).toBe(0)
    expect(S().isLoading).toBe(false)
    expect(S().error).toBeNull()
  })

  it('default preferences: enabled suite with exactly the 4 default types', () => {
    expect(S().preferences).toEqual({
      user_id: '',
      enabled: true,
      email_enabled: true,
      sound_enabled: true,
      enabled_types: [
        NotificationType.TASK_ASSIGNED,
        NotificationType.TASK_OVERDUE,
        NotificationType.MEETING_REMINDER,
        NotificationType.USER_MENTION,
      ],
    })
  })

  it('enum cardinalities are distinct: 11 types / 4 priorities / 3 statuses', () => {
    expect(new Set(Object.values(NotificationType)).size).toBe(11)
    expect(new Set(Object.values(NotificationPriority)).size).toBe(4)
    expect(new Set(Object.values(NotificationStatus)).size).toBe(3)
  })
})

describe('T707 creation / push ingress', () => {
  it('addNotification prepends and does not mutate the input object', () => {
    const input = make({ id: 'in-1' })
    const snapshot = { ...input }
    act(() => S().addNotification(input))
    act(() => S().addNotification(make({ id: 'in-2' })))
    expect(input).toEqual(snapshot)
    expect(S().notifications.map(n => n.id)).toEqual(['in-2', 'in-1'])
    expect(S().notifications[1]).toBe(input)
  })

  it('100-cap evicts oldest on add but keeps newest window intact', () => {
    act(() => { for (let i = 0; i < 103; i++) S().addNotification(make({ id: `c${i}` })) })
    const ids = S().notifications.map(n => n.id)
    expect(ids).toHaveLength(100)
    expect(ids[0]).toBe('c102'); expect(ids[99]).toBe('c3')
    expect(ids).not.toContain('c2')
  })

  it('setNotifications replaces wholesale, even above 100 (cap is an add/persist concern)', () => {
    seed(Array.from({ length: 120 }, (_, i) => make({ id: `s${i}` })))
    expect(S().notifications).toHaveLength(120)
    expect(S().unreadCount).toBe(120)
  })

  it('persisted payload slices to 100 while in-memory setNotifications keeps all', () => {
    seed(Array.from({ length: 120 }, (_, i) => make({ id: `p${i}` })))
    const parsed = JSON.parse(localStorage.getItem('notification-store')!)
    expect(parsed.state.notifications).toHaveLength(100)
    expect(parsed.state.notifications[0].id).toBe('p0')
    expect(S().notifications).toHaveLength(120)
  })
})

describe('T707 read-state transitions', () => {
  it('markAsRead stamps read_at close to now and does not touch siblings', () => {
    const sibling = make({ id: 'sib' })
    seed([make({ id: 'tgt' }), sibling])
    const before = Date.now()
    act(() => S().markAsRead('tgt'))
    const after = Date.now()
    const [tgt, sib] = S().notifications
    expect(tgt.status).toBe(NotificationStatus.READ)
    const ts = Date.parse(tgt.read_at!)
    expect(ts).toBeGreaterThanOrEqual(before - 1000)
    expect(ts).toBeLessThanOrEqual(after + 1000)
    expect(sib).toBe(sibling)
    expect(sib.status).toBe(NotificationStatus.UNREAD)
  })

  it('re-marking an already-read item refreshes read_at (idempotent count)', () => {
    seed([make({ id: 'r1', status: NotificationStatus.READ, read_at: '2026-01-01T00:00:00.000Z' })])
    act(() => S().markAsRead('r1'))
    expect(S().notifications[0].status).toBe(NotificationStatus.READ)
    expect(S().notifications[0].read_at).not.toBe('2026-01-01T00:00:00.000Z')
    expect(S().unreadCount).toBe(0)
  })

  it('markAllAsRead converts ARCHIVED items to READ as well (all rows stamped)', () => {
    seed([
      make({ id: 'a', status: NotificationStatus.ARCHIVED }),
      make({ id: 'b' }),
      make({ id: 'c', status: NotificationStatus.READ }),
    ])
    act(() => S().markAllAsRead())
    expect(S().notifications.every(n => n.status === NotificationStatus.READ)).toBe(true)
    expect(S().notifications.every(n => n.read_at)).toBe(true)
    expect(S().unreadCount).toBe(0)
  })

  it('READ -> UNREAD via update increments unreadCount; UNREAD -> UNREAD keeps it', () => {
    seed([make({ id: 'x', status: NotificationStatus.READ })])
    act(() => S().updateNotification('x', { status: NotificationStatus.UNREAD }))
    expect(S().unreadCount).toBe(1)
    act(() => S().updateNotification('x', { title: 'renamed' }))
    expect(S().unreadCount).toBe(1)
    expect(S().notifications[0].title).toBe('renamed')
  })

  it('unreadCount invariant holds across a mixed operation sequence', () => {
    const checkInvariant = () => {
      const expected = S().notifications.filter(n => n.status === NotificationStatus.UNREAD).length
      expect(S().unreadCount).toBe(expected)
    }
    seed([make({ id: '1' }), make({ id: '2', status: NotificationStatus.READ }), make({ id: '3' })]); checkInvariant()
    act(() => S().addNotification(make({ id: '4' }))); checkInvariant()
    act(() => S().markAsRead('3')); checkInvariant()
    act(() => S().removeNotification('4')); checkInvariant()
    act(() => S().updateNotification('2', { status: NotificationStatus.UNREAD })); checkInvariant()
    act(() => S().markAllAsRead()); checkInvariant()
    act(() => S().clearAll()); checkInvariant()
    expect(S().notifications).toEqual([])
  })

  it('clearAll empties notifications but preserves preferences/loading/error', () => {
    seed([make()])
    act(() => { S().updatePreferences({ sound_enabled: false }); S().setLoading(true); S().setError('keep-me') })
    act(() => S().clearAll())
    expect(S().notifications).toEqual([])
    expect(S().unreadCount).toBe(0)
    expect(S().preferences.sound_enabled).toBe(false)
    expect(S().isLoading).toBe(true)
    expect(S().error).toBe('keep-me')
  })
})

describe('T707 preference filtering surface', () => {
  it('filterByType returns all matches in current (newest-first) order', () => {
    seed([
      make({ id: '1', type: NotificationType.TASK_ASSIGNED }),
      make({ id: '2', type: NotificationType.USER_MENTION }),
      make({ id: '3', type: NotificationType.TASK_ASSIGNED }),
    ])
    expect(S().filterByType(NotificationType.TASK_ASSIGNED).map(n => n.id)).toEqual(['1', '3'])
  })

  it('filterByPriority across all four levels partitions the list', () => {
    seed([
      make({ id: 'lo', priority: NotificationPriority.LOW }),
      make({ id: 'no', priority: NotificationPriority.NORMAL }),
      make({ id: 'hi', priority: NotificationPriority.HIGH }),
      make({ id: 'ur', priority: NotificationPriority.URGENT }),
      make({ id: 'ur2', priority: NotificationPriority.URGENT }),
    ])
    expect(S().filterByPriority(NotificationPriority.LOW).map(n => n.id)).toEqual(['lo'])
    expect(S().filterByPriority(NotificationPriority.NORMAL)).toHaveLength(1)
    expect(S().filterByPriority(NotificationPriority.HIGH)).toHaveLength(1)
    expect(S().filterByPriority(NotificationPriority.URGENT).map(n => n.id)).toEqual(['ur', 'ur2'])
  })

  it('getUnreadNotifications excludes READ and ARCHIVED, keeps order', () => {
    seed([
      make({ id: 'u1' }),
      make({ id: 'r1', status: NotificationStatus.READ }),
      make({ id: 'a1', status: NotificationStatus.ARCHIVED }),
      make({ id: 'u2' }),
    ])
    expect(S().getUnreadNotifications().map(n => n.id)).toEqual(['u1', 'u2'])
  })

  it('disabling all channels via preferences keeps notifications but flips flags', () => {
    seed([make()])
    act(() => S().updatePreferences({ enabled: false, email_enabled: false, sound_enabled: false, enabled_types: [] }))
    expect(S().preferences).toMatchObject({ enabled: false, email_enabled: false, sound_enabled: false, enabled_types: [] })
    expect(S().notifications).toHaveLength(1)
    expect(S().unreadCount).toBe(1)
  })

  it('resetPreferences also restores user_id to empty default', () => {
    act(() => S().updatePreferences({ user_id: 'someone', enabled: false }))
    act(() => S().resetPreferences())
    expect(S().preferences.user_id).toBe('')
    expect(S().preferences.enabled).toBe(true)
  })
})

describe('T707 selectors', () => {
  it('selectors mirror live state by reference/value', () => {
    seed([make({ id: 'sel' })])
    act(() => S().setLoading(true))
    const st = S()
    expect(selectNotifications(st)).toBe(st.notifications)
    expect(selectPreferences(st)).toBe(st.preferences)
    expect(selectUnreadCount(st)).toBe(1)
    expect(selectIsLoading(st)).toBe(true)
  })
})

describe('T707 templates', () => {
  it('every type has a template whose type matches its key', () => {
    for (const t of Object.values(NotificationType)) {
      const tpl = NOTIFICATION_TEMPLATES[t]
      expect(tpl, `template for ${t}`).toBeDefined()
      expect(tpl.type).toBe(t)
      expect(tpl.default_title.length).toBeGreaterThan(0)
      expect(tpl.default_content.length).toBeGreaterThan(0)
    }
  })

  it('templated types embed {{placeholders}} in default_content', () => {
    const withPlaceholders = Object.values(NOTIFICATION_TEMPLATES).filter(t => /\{\{[^}]+\}\}/.test(t.default_content))
    expect(withPlaceholders.length).toBeGreaterThanOrEqual(8)
    expect(NOTIFICATION_TEMPLATES[NotificationType.TASK_ASSIGNED].default_content).toContain('{{task_name}}')
    expect(NOTIFICATION_TEMPLATES[NotificationType.MEETING_REMINDER].default_content).toContain('{{minutes}}')
  })

  it('template titles are unique across types', () => {
    const titles = Object.values(NOTIFICATION_TEMPLATES).map(t => t.default_title)
    expect(new Set(titles).size).toBe(titles.length)
  })
})

describe('T707 fetch hook (fetch stubbed at boundary)', () => {
  it('loading is true while request pending, false after settle; prior error cleared at start', async () => {
    let resolveFetch!: (v: unknown) => void
    const pending = new Promise(res => { resolveFetch = res })
    vi.stubGlobal('fetch', vi.fn(() => pending))
    act(() => S().setError('stale-error'))
    const { result } = renderHook(() => useFetchNotifications())
    let done!: Promise<void>
    act(() => { done = result.current.fetch() })
    expect(S().isLoading).toBe(true)
    expect(S().error).toBeNull()
    await act(async () => { resolveFetch({ ok: true, json: async () => ({ notifications: [make({ id: 'pend1' })] }) }); await done })
    expect(S().isLoading).toBe(false)
    expect(S().notifications.map(n => n.id)).toEqual(['pend1'])
  })

  it('ok response whose json() throws surfaces that error message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => { throw new Error('bad-json') } })))
    const { result } = renderHook(() => useFetchNotifications())
    await act(async () => { await result.current.fetch() })
    expect(S().error).toBe('bad-json')
    expect(S().isLoading).toBe(false)
    expect(S().notifications).toEqual([])
  })

  it('non-Error rejection maps to "Unknown error"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw 'string-failure' }))
    const { result } = renderHook(() => useFetchNotifications())
    await act(async () => { await result.current.fetch() })
    expect(S().error).toBe('Unknown error')
  })
})

describe('T707 create hook (fetch stubbed at boundary)', () => {
  it('POST body carries all optional fields plus user_id=current and JSON content-type', async () => {
    const created = make({ id: 'made-1', title: 'Full' })
    const stub = vi.fn(async () => ({ ok: true, json: async () => created }))
    vi.stubGlobal('fetch', stub)
    const { result } = renderHook(() => useCreateNotification())
    await act(async () => {
      await result.current.create({
        type: NotificationType.SYSTEM_ANNOUNCEMENT, title: 'Full', content: 'Body',
        priority: NotificationPriority.URGENT, group_id: 'g9', related_id: 'r9',
        related_type: 'project', metadata: { src: 't707' },
      })
    })
    expect(stub).toHaveBeenCalledTimes(1)
    const [url, opts] = stub.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/notifications')
    expect(opts.method).toBe('POST')
    expect((opts.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(opts.body as string)).toEqual({
      user_id: 'current', type: 'system_announcement', title: 'Full', content: 'Body',
      priority: 'urgent', group_id: 'g9', related_id: 'r9', related_type: 'project', metadata: { src: 't707' },
    })
    expect(S().notifications[0].id).toBe('made-1')
  })

  it('non-Error rejection sets "Unknown error" and rethrows the original value', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw 'plain-string' }))
    const { result } = renderHook(() => useCreateNotification())
    let caught: unknown
    await act(async () => {
      try { await result.current.create({ type: NotificationType.USER_MENTION, title: 't', content: 'c' }) }
      catch (e) { caught = e }
    })
    expect(caught).toBe('plain-string')
    expect(S().error).toBe('Unknown error')
    expect(S().isLoading).toBe(false)
    expect(S().notifications).toEqual([])
  })

  it('stale error is cleared when a new create starts (success path)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => make({ id: 'fresh' }) })))
    act(() => S().setError('stale'))
    const { result } = renderHook(() => useCreateNotification())
    await act(async () => { await result.current.create({ type: NotificationType.REPORT_READY, title: 't', content: 'c' }) })
    expect(S().error).toBeNull()
    expect(S().notifications[0].id).toBe('fresh')
  })
})
