/**
 * T827 — useRealtimeNotifications hook tests.
 * Stubs ONLY useEnhancedWebSocket (controllable handler registry + connection
 * state; on() returns a real deregistering cleanup) and notificationService
 * (hand-written fake recording calls, programmable returns/throws).
 * Hook filtering/dispatch/state logic runs real via renderHook+act.
 * QUIRKS locked (source not modified):
 *  - clearNotification checks notificationsRef AFTER requesting the filter
 *    update, but setState updaters run later, so ref still holds the removed
 *    item at find() time and unreadCount IS decremented (relies on deferral).
 *  - markAsRead decrements unreadCount unconditionally (already-read /
 *    nonexistent id still decrements, floored at 0).
 *  - userId=null: loadInitialNotifications returns early, loading stays true.
 *  - No dedup: duplicate 'notification' events produce duplicate entries.
 *  - task/member/system/project handlers destructure data.payload without
 *    guards: missing payload/author/content throws TypeError out of handler.
 *  - No timers/debounce in source (Date.now() used for generated ids).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'

// lib.dom has no `webkitAudioContext`; production useRealtimeNotifications.ts:81
// reads window.webkitAudioContext as fallback. Declare it test-side only.
declare global {
  interface Window {
    webkitAudioContext?: typeof AudioContext
  }
}

const h = vi.hoisted(() => ({
  isConnected: true as boolean,
  connectionState: 'connected' as string,
  reconnect: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  configs: [] as Array<Record<string, unknown>>,
  listeners: new Map<string, Set<(d: unknown) => void>>(),
  cleanups: [] as Array<ReturnType<typeof vi.fn>>,
  on: vi.fn((event: string, cb: (d: unknown) => void) => {
    if (!h.listeners.has(event)) h.listeners.set(event, new Set())
    h.listeners.get(event)!.add(cb)
    const cleanup = vi.fn(() => { h.listeners.get(event)?.delete(cb) })
    h.cleanups.push(cleanup)
    return cleanup
  }),
  emit(event: string, data: unknown) {
    for (const cb of [...(h.listeners.get(event) ?? [])]) cb(data)
  },
  listenerCount(event: string) { return h.listeners.get(event)?.size ?? 0 },
  reset() {
    h.isConnected = true; h.connectionState = 'connected'
    h.listeners.clear(); h.cleanups.length = 0; h.configs.length = 0
    h.reconnect.mockClear(); h.subscribe.mockClear(); h.unsubscribe.mockClear(); h.on.mockClear()
  },
}))

const svc = vi.hoisted(() => ({
  history: [] as unknown[],
  historyError: null as Error | null,
  markError: null as Error | null,
  getCalls: [] as Array<[string, number]>,
  markCalls: [] as Array<[string[], string]>,
  reset() {
    svc.history = []; svc.historyError = null; svc.markError = null
    svc.getCalls = []; svc.markCalls = []
  },
}))

vi.mock('../useEnhancedWebSocket', () => ({
  useEnhancedWebSocket: vi.fn((config: Record<string, unknown>) => {
    h.configs.push(config)
    return {
      isConnected: h.isConnected,
      connectionState: h.connectionState,
      reconnect: h.reconnect,
      on: h.on,
      subscribe: h.subscribe,
      unsubscribe: h.unsubscribe,
    }
  }),
}))

vi.mock('../notification-service', () => ({
  notificationService: {
    getNotificationHistory: vi.fn((userId: string, limit: number) => {
      svc.getCalls.push([userId, limit])
      if (svc.historyError) throw svc.historyError
      return svc.history
    }),
    markAsRead: vi.fn(async (ids: string[], userId: string) => {
      svc.markCalls.push([ids, userId])
      if (svc.markError) throw svc.markError
    }),
  },
}))

vi.mock('../../logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { useRealtimeNotifications } from '../useRealtimeNotifications'

const notif = (over: Record<string, unknown> = {}) => ({
  id: 'n1', type: 'task_assigned', title: 'T', message: 'M',
  timestamp: new Date().toISOString(), priority: 'normal', category: 'info',
  read: false, ...over,
})
const emitNotif = (over: Record<string, unknown> = {}) =>
  act(() => { h.emit('notification', notif(over)) })

beforeEach(() => { h.reset(); svc.reset(); window.AudioContext = undefined as never })

describe('initial state & connection passthrough', () => {
  it('1 initial state with userId: history loaded, unread counted, loading false', () => {
    svc.history = [notif({ id: 'a' }), notif({ id: 'b', read: true }), notif({ id: 'c' })]
    const { result } = renderHook(() => useRealtimeNotifications('u1'))
    expect(result.current.notifications.map(n => n.id)).toEqual(['a', 'b', 'c'])
    expect(result.current.unreadCount).toBe(2)
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeNull()
    expect(svc.getCalls).toEqual([['u1', 20]])
  })

  it('2 null userId: no history call and loading stays true (quirk lock)', () => {
    const { result } = renderHook(() => useRealtimeNotifications(null))
    expect(result.current.notifications).toEqual([])
    expect(result.current.unreadCount).toBe(0)
    expect(result.current.loading).toBe(true)
    expect(svc.getCalls).toEqual([])
  })

  it('3 isConnected / connectionState passthrough', () => {
    h.connectionState = 'reconnecting'
    const { result } = renderHook(() => useRealtimeNotifications('u1'))
    expect(result.current.isConnected).toBe(true)
    expect(result.current.connectionState).toBe('reconnecting')
  })

  it('4 disconnected passthrough', () => {
    h.isConnected = false; h.connectionState = 'disconnected'
    const { result } = renderHook(() => useRealtimeNotifications('u1'))
    expect(result.current.isConnected).toBe(false)
    expect(result.current.connectionState).toBe('disconnected')
  })

  it('5 reconnect passthrough calls stub reconnect', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1'))
    act(() => { result.current.reconnect() })
    expect(h.reconnect).toHaveBeenCalledTimes(1)
  })

  it('6 WS config: channels/autoConnect derived from userId', () => {
    renderHook(() => useRealtimeNotifications('u9'))
    const cfg = h.configs[h.configs.length - 1]
    expect(cfg.channels).toEqual(['user:u9'])
    expect(cfg.autoConnect).toBe(true)
    expect(cfg.reconnect).toBe(true)
  })

  it('7 WS config with null userId: no channels, no autoConnect', () => {
    renderHook(() => useRealtimeNotifications(null))
    const cfg = h.configs[h.configs.length - 1]
    expect(cfg.channels).toEqual([])
    expect(cfg.autoConnect).toBe(false)
  })

  it('8 subscribes to user+notifications channels only when connected with userId', () => {
    renderHook(() => useRealtimeNotifications('u1'))
    expect(h.subscribe).toHaveBeenCalledWith(['user:u1', 'notifications'])
  })

  it('9 no subscribe when disconnected', () => {
    h.isConnected = false
    renderHook(() => useRealtimeNotifications('u1'))
    expect(h.subscribe).not.toHaveBeenCalled()
  })

  it('10 getNotificationHistory throw: error set, loading false, notifications empty', () => {
    const err = new Error('hist boom')
    svc.historyError = err
    const { result } = renderHook(() => useRealtimeNotifications('u1'))
    expect(result.current.error).toBe(err)
    expect(result.current.loading).toBe(false)
    expect(result.current.notifications).toEqual([])
  })
})

describe('incoming notification events & unread count', () => {
  it('11 notification event prepends and increments unread', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'x1' }); emitNotif({ id: 'x2' })
    expect(result.current.notifications.map(n => n.id)).toEqual(['x2', 'x1'])
    expect(result.current.unreadCount).toBe(2)
  })

  it('12 read notification event does not increase unread', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'r1', read: true })
    expect(result.current.notifications).toHaveLength(1)
    expect(result.current.unreadCount).toBe(0)
  })

  it('13 duplicate notification events are NOT deduped (quirk lock)', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'dup' }); emitNotif({ id: 'dup' })
    expect(result.current.notifications.filter(n => n.id === 'dup')).toHaveLength(2)
    expect(result.current.unreadCount).toBe(2)
  })

  it('14 maxNotifications caps list (slice)', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false, maxNotifications: 2 }))
    emitNotif({ id: 'a' }); emitNotif({ id: 'b' }); emitNotif({ id: 'c' })
    expect(result.current.notifications.map(n => n.id)).toEqual(['c', 'b'])
    expect(result.current.unreadCount).toBe(2)
  })

  it('15 task:status_changed (completed -> normal priority, info)', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => { h.emit('task:status_changed', { payload: { taskId: 't1', taskTitle: 'Alpha', oldStatus: 'todo', newStatus: 'completed' } }) })
    const n = result.current.notifications[0]
    expect(n.type).toBe('task_status_changed')
    expect(n.message).toBe('Task "Alpha" changed from todo to completed')
    expect(n.priority).toBe('normal'); expect(n.category).toBe('info')
    expect(n.actionUrl).toBe('/tasks/t1')
    expect(result.current.unreadCount).toBe(1)
  })

  it('16 task:status_changed non-completed -> high priority', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => { h.emit('task:status_changed', { payload: { taskId: 't2', taskTitle: 'B', oldStatus: 'todo', newStatus: 'doing' } }) })
    expect(result.current.notifications[0].priority).toBe('high')
  })

  it('17 task:assigned urgent payload -> urgent priority', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => { h.emit('task:assigned', { payload: { taskId: 't3', taskTitle: 'Gamma', priority: 'urgent' } }) })
    const n = result.current.notifications[0]
    expect(n.type).toBe('task_assigned'); expect(n.priority).toBe('urgent')
    expect(n.message).toContain('Gamma')
  })

  it('18 task:comment builds message with author and truncated content', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => { h.emit('task:comment', { payload: { taskId: 't4', commentId: 'c9', author: { name: 'Ann' }, content: 'hello there' } }) })
    const n = result.current.notifications[0]
    expect(n.type).toBe('task_comment')
    expect(n.message).toBe('Ann commented on: hello there...')
    expect(n.actionUrl).toBe('/tasks/t4#comment-c9')
  })

  it('19 member:status_changed -> low priority notification', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => { h.emit('member:status_changed', { payload: { userId: 'u7', userName: 'Bob', newStatus: 'online' } }) })
    const n = result.current.notifications[0]
    expect(n.type).toBe('member_status_changed'); expect(n.priority).toBe('low')
    expect(n.message).toBe('Bob is now online')
  })

  it('20 system:announcement -> urgent/warning with content as message', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => { h.emit('system:announcement', { payload: { id: 's1', content: 'Maintenance tonight' } }) })
    const n = result.current.notifications[0]
    expect(n.type).toBe('system_announcement'); expect(n.priority).toBe('urgent')
    expect(n.category).toBe('warning'); expect(n.message).toBe('Maintenance tonight')
  })

  it('21 project:updated deleted -> urgent/error; created -> normal/info', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => { h.emit('project:updated', { payload: { projectId: 'p1', projectName: 'P', changeType: 'deleted' } }) })
    expect(result.current.notifications[0].priority).toBe('urgent')
    expect(result.current.notifications[0].category).toBe('error')
    act(() => { h.emit('project:updated', { payload: { projectId: 'p2', projectName: 'Q', changeType: 'created' } }) })
    expect(result.current.notifications[0].priority).toBe('normal')
    expect(result.current.notifications[0].category).toBe('info')
  })
})

describe('markAsRead / markAllAsRead / clear', () => {
  it('22 markAsRead: optimistic read, unread-1, service called with [id]', async () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'a' }); emitNotif({ id: 'b' })
    await act(async () => { await result.current.markAsRead('a') })
    expect(result.current.notifications.find(n => n.id === 'a')!.read).toBe(true)
    expect(result.current.unreadCount).toBe(1)
    expect(svc.markCalls).toEqual([[['a'], 'u1']])
  })

  it('23 markAsRead on already-read id still decrements (quirk lock, floored at 0)', async () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'a' }); emitNotif({ id: 'b' })
    await act(async () => { await result.current.markAsRead('a') })
    await act(async () => { await result.current.markAsRead('a') })
    // second call: unconditional -1 (2 unread -> 0 after two calls, even though b still unread)
    expect(result.current.unreadCount).toBe(0)
    expect(result.current.notifications.find(n => n.id === 'b')!.read).toBeFalsy()
  })

  it('24 markAsRead nonexistent id: service still called, unread floored at 0', async () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    await act(async () => { await result.current.markAsRead('nope') })
    expect(result.current.unreadCount).toBe(0)
    expect(svc.markCalls).toEqual([[['nope'], 'u1']])
  })

  it('25 markAsRead with null userId: local only, service not called', async () => {
    const { result } = renderHook(() => useRealtimeNotifications(null, { enableSound: false }))
    // load notifications via event (handlers registered regardless of userId)
    emitNotif({ id: 'a' })
    await act(async () => { await result.current.markAsRead('a') })
    expect(result.current.notifications[0].read).toBe(true)
    expect(svc.markCalls).toEqual([])
  })

  it('26 markAsRead service throw: caught, optimistic state kept, no rollback', async () => {
    svc.markError = new Error('svc down')
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'a' })
    await act(async () => { await result.current.markAsRead('a') })
    expect(result.current.notifications[0].read).toBe(true)
    expect(result.current.unreadCount).toBe(0)
    expect(result.current.error).toBeNull()
  })

  it('27 markAllAsRead: all read, unread 0, service gets all ids from ref', async () => {
    svc.history = [notif({ id: 'h1' }), notif({ id: 'h2', read: true })]
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'live' })
    await act(async () => { await result.current.markAllAsRead() })
    expect(result.current.notifications.every(n => n.read)).toBe(true)
    expect(result.current.unreadCount).toBe(0)
    expect(svc.markCalls).toEqual([[['live', 'h1', 'h2'], 'u1']])
  })

  it('28 markAllAsRead service throw: caught, state stays read/0', async () => {
    svc.markError = new Error('boom')
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'a' })
    await act(async () => { await result.current.markAllAsRead() })
    expect(result.current.notifications[0].read).toBe(true)
    expect(result.current.unreadCount).toBe(0)
  })

  it('29 clearNotification removes item; unread NOT decremented (quirk lock)', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'a' }); emitNotif({ id: 'b' })
    act(() => { result.current.clearNotification('a') })
    expect(result.current.notifications.map(n => n.id)).toEqual(['b'])
    expect(result.current.unreadCount).toBe(1) // decremented: ref stale at find() time (deferred updater)
  })

  it('30 clearAll empties list and zeroes unread', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    emitNotif({ id: 'a' }); emitNotif({ id: 'b' })
    act(() => { result.current.clearAll() })
    expect(result.current.notifications).toEqual([])
    expect(result.current.unreadCount).toBe(0)
  })
})

describe('filterNotifications', () => {
  const setup = () => {
    const r = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    act(() => {
      h.emit('notification', notif({ id: '1', type: 'task_assigned', category: 'info', priority: 'high', data: { projectId: 'p1', taskId: 't1' } }))
      h.emit('notification', notif({ id: '2', type: 'system_announcement', category: 'warning', priority: 'urgent', read: true, data: { projectId: 'p2' } }))
      h.emit('notification', notif({ id: '3', type: 'task_comment', priority: 'low', category: undefined, data: {} }))
    })
    return r
  }

  it('31 filter by types', () => {
    const { result } = setup()
    expect(result.current.filterNotifications({ types: ['task_assigned'] }).map(n => n.id)).toEqual(['1'])
  })

  it('32 filter by categories; missing category passes category filter (source semantics)', () => {
    const { result } = setup()
    // id3 has category undefined -> guard `notification.category && ...` lets it through
    expect(result.current.filterNotifications({ categories: ['info'] }).map(n => n.id).sort()).toEqual(['1', '3'])
  })

  it('33 filter by priority', () => {
    const { result } = setup()
    expect(result.current.filterNotifications({ priority: ['urgent', 'low'] }).map(n => n.id).sort()).toEqual(['2', '3'])
  })

  it('34 filter by projectId via data.projectId', () => {
    const { result } = setup()
    expect(result.current.filterNotifications({ projectId: 'p1' }).map(n => n.id)).toEqual(['1'])
    expect(result.current.filterNotifications({ projectId: 'nope' })).toEqual([])
  })

  it('35 filter by taskId via data.taskId', () => {
    const { result } = setup()
    expect(result.current.filterNotifications({ taskId: 't1' }).map(n => n.id)).toEqual(['1'])
  })

  it('36 filter unreadOnly excludes read', () => {
    const { result } = setup()
    expect(result.current.filterNotifications({ unreadOnly: true }).map(n => n.id).sort()).toEqual(['1', '3'])
  })

  it('37 empty filter returns all; combined filters intersect', () => {
    const { result } = setup()
    expect(result.current.filterNotifications({})).toHaveLength(3)
    expect(result.current.filterNotifications({ types: ['task_assigned'], unreadOnly: true, projectId: 'p1' }).map(n => n.id)).toEqual(['1'])
    expect(result.current.filterNotifications({ types: ['task_assigned'], projectId: 'p2' })).toEqual([])
  })
})

describe('unmount / unsubscribe & malformed messages', () => {
  it('38 unmount runs every cleanup and deregisters all handlers', () => {
    const { unmount } = renderHook(() => useRealtimeNotifications('u1'))
    const events = ['notification', 'task:status_changed', 'task:assigned', 'task:comment', 'member:status_changed', 'system:announcement', 'project:updated']
    for (const e of events) expect(h.listenerCount(e)).toBe(1)
    unmount()
    for (const e of events) expect(h.listenerCount(e)).toBe(0)
    for (const c of h.cleanups) expect(c).toHaveBeenCalledTimes(1)
  })

  it('39 after unmount, emit is a no-op (no listeners)', () => {
    const { result, unmount } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    unmount()
    expect(() => act(() => { h.emit('notification', notif({ id: 'z' })) })).not.toThrow()
    expect(result.current.notifications).toEqual([])
  })

  it('40 malformed task:status_changed without payload throws TypeError (quirk lock)', () => {
    renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    expect(() => h.emit('task:status_changed', {})).toThrow(TypeError)
  })

  it('41 malformed task:comment without author throws (quirk lock)', () => {
    renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    expect(() => h.emit('task:comment', { payload: { taskId: 't', commentId: 'c', content: 'x' } })).toThrow()
  })

  it('42 malformed task:comment without content throws on substring (quirk lock)', () => {
    renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    expect(() => h.emit('task:comment', { payload: { taskId: 't', commentId: 'c', author: { name: 'A' } } })).toThrow()
  })

  it('43 malformed notification event (empty object) added without crashing dispatch', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1', { enableSound: false }))
    expect(() => act(() => { h.emit('notification', {}) })).not.toThrow()
    expect(result.current.notifications).toHaveLength(1)
    expect(result.current.unreadCount).toBe(1) // !undefined.read => unread
  })

  it('44 high/urgent priority with sound enabled and no AudioContext does not crash', () => {
    const { result } = renderHook(() => useRealtimeNotifications('u1')) // enableSound default true
    expect(() => emitNotif({ id: 's', priority: 'urgent' })).not.toThrow()
    expect(result.current.notifications[0].id).toBe('s')
  })
})
