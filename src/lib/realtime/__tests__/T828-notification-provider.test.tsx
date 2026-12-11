/**
 * T828 — NotificationProvider + useNotificationContext
 *
 * Stub points (only):
 *  - ./useEnhancedWebSocket  → controllable on-registry + connection state
 *  - ./store                  → hand-written fake: programmable state, recorded
 *                               actions, deterministic createNotificationFromMessage
 *                               (records its inputs; mirrors real defaults for
 *                               null/missing fields so provider guards are observable)
 * Real: notification-provider logic, useNotificationPreferences,
 *       useNotificationBatching (pure: localStorage + setTimeout + guarded Audio).
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

// ---------------------------------------------------------------- hoisted state
const h = vi.hoisted(() => {
  const handlers = new Map<string, Set<(m: any) => void>>()
  const stateHandlers = new Set<(s: string) => void>()
  const errorHandlers = new Set<(e: Error) => void>()
  const unsubscribes: Array<{ kind: string; type?: string; fn: ReturnType<typeof vi.fn> }> = []

  const ws = {
    handlers, stateHandlers, errorHandlers, unsubscribes,
    config: null as any,
    isConnected: false,
    connectionState: 'disconnected' as string,
    setStateFn: null as ((s: { isConnected: boolean; connectionState: string }) => void) | null,
    subscribe: vi.fn(), unsubscribe: vi.fn(), reconnect: vi.fn(), disconnect: vi.fn(),
    send: vi.fn(), connect: vi.fn(), clearMessages: vi.fn(),
    emit(type: string, msg: any) { handlers.get(type)?.forEach(fn => fn(msg)) },
    emitState(s: string) {
      ws.setStateFn?.({ isConnected: s === 'connected', connectionState: s })
      stateHandlers.forEach(fn => fn(s as any))
    },
    emitError(e: Error) { errorHandlers.forEach(fn => fn(e)) },
    reset() {
      handlers.clear(); stateHandlers.clear(); errorHandlers.clear(); unsubscribes.length = 0
      ws.config = null; ws.isConnected = false; ws.connectionState = 'disconnected'; ws.setStateFn = null
      ws.subscribe.mockClear(); ws.unsubscribe.mockClear(); ws.reconnect.mockClear(); ws.disconnect.mockClear()
    },
  }

  const store = {
    notifications: [] as any[], unreadCount: 0,
    addNotification: vi.fn(), markAsRead: vi.fn(), markAllAsRead: vi.fn(),
    removeNotification: vi.fn(), clearAll: vi.fn(), setConnected: vi.fn(),
    reset() {
      store.notifications = []; store.unreadCount = 0
      store.addNotification.mockClear(); store.markAsRead.mockClear(); store.markAllAsRead.mockClear()
      store.removeNotification.mockClear(); store.clearAll.mockClear(); store.setConnected.mockClear()
    },
  }

  const createFromMessage = vi.fn((message: any) => {
    const msg = (message ?? {}) as any
    const payload = (msg.payload ?? {}) as any
    return {
      id: msg.id || 'stub-notif-id',
      type: 'task_assigned',
      title: payload.title || 'Stub Title',
      message: payload.message || payload.description || 'Stub Message',
      read: false,
      timestamp: msg.timestamp || '2026-12-10T00:00:00.000Z',
      priority: payload.priority || 'normal',
      category: payload.category || 'info',
      icon: payload.icon, actionUrl: payload.actionUrl, actionText: payload.actionText,
      soundEnabled: payload.soundEnabled ?? true,
      data: payload,
    }
  })

  const providerProps: any = {}
  return { ws, store, createFromMessage, providerProps }
})

// ---------------------------------------------------------------- mocks
vi.mock('../useEnhancedWebSocket', () => {
  const ReactMod = require('react')
  return {
    useEnhancedWebSocket: (config: any) => {
      h.ws.config = config
      const [st, setSt] = ReactMod.useState({ isConnected: h.ws.isConnected, connectionState: h.ws.connectionState })
      h.ws.setStateFn = setSt
      const apiRef = ReactMod.useRef<any>(null)
      if (!apiRef.current) {
        const mkUnsub = (kind: string, type: string | undefined, remover: () => void) => {
          const fn = vi.fn()
          const unsub = () => { remover(); fn() }
          ;(unsub as any).__spy = fn
          h.ws.unsubscribes.push({ kind, type, fn })
          return unsub
        }
        apiRef.current = {
          on: (type: string, handler: (m: any) => void) => {
            if (!h.ws.handlers.has(type)) h.ws.handlers.set(type, new Set())
            h.ws.handlers.get(type)!.add(handler)
            return mkUnsub('message', type, () => h.ws.handlers.get(type)?.delete(handler))
          },
          onStateChange: (cb: (s: string) => void) => { h.ws.stateHandlers.add(cb); return mkUnsub('state', undefined, () => h.ws.stateHandlers.delete(cb)) },
          onError: (cb: (e: Error) => void) => { h.ws.errorHandlers.add(cb); return mkUnsub('error', undefined, () => h.ws.errorHandlers.delete(cb)) },
          subscribe: h.ws.subscribe, unsubscribe: h.ws.unsubscribe,
          reconnect: h.ws.reconnect, disconnect: h.ws.disconnect,
          send: h.ws.send, connect: h.ws.connect, clearMessages: h.ws.clearMessages,
          error: null, lastMessage: null, messages: [], stats: {},
        }
      }
      return { ...apiRef.current, isConnected: st.isConnected, connectionState: st.connectionState }
    },
  }
})

vi.mock('../store', () => ({
  useRealtimeNotificationStore: () => ({
    notifications: h.store.notifications,
    unreadCount: h.store.unreadCount,
    addNotification: h.store.addNotification,
    markAsRead: h.store.markAsRead,
    markAllAsRead: h.store.markAllAsRead,
    removeNotification: h.store.removeNotification,
    clearAll: h.store.clearAll,
    setConnected: h.store.setConnected,
  }),
  createNotificationFromMessage: h.createFromMessage,
}))

// ---------------------------------------------------------------- imports after mocks
import { NotificationProvider, useNotificationContext } from '../notification-provider'

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <NotificationProvider {...h.providerProps}>{children}</NotificationProvider>
)
const renderCtx = () => renderHook(() => useNotificationContext(), { wrapper })
const msg = (over: any = {}) => ({
  type: 'task:assigned', id: 'm1', timestamp: '2026-12-10T00:00:00.000Z',
  payload: { title: 'Hello', message: 'Body' }, ...over,
})
const emit = (type: string, m: any) => act(() => { h.ws.emit(type, m) })

beforeEach(() => {
  h.ws.reset(); h.store.reset(); h.createFromMessage.mockClear()
  h.providerProps = {}
  localStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

// ---------------------------------------------------------------- outside provider
describe('useNotificationContext outside Provider', () => {
  it('throws exact error outside provider', () => {
    expect(() => renderHook(() => useNotificationContext())).toThrow(
      'useNotificationContext must be used within a NotificationProvider')
  })
  it('throws even nested in unrelated tree', () => {
    const W = ({ children }: any) => <div>{children}</div>
    expect(() => renderHook(() => useNotificationContext(), { wrapper: W })).toThrow(/must be used within/)
  })
})

// ---------------------------------------------------------------- context fields
describe('context value fields', () => {
  it('exposes notifications from store', () => {
    h.store.notifications = [{ id: 'n1' } as any]
    const { result } = renderCtx()
    expect(result.current.notifications).toEqual([{ id: 'n1' }])
  })
  it('exposes unreadCount from store', () => {
    h.store.unreadCount = 7
    expect(renderCtx().result.current.unreadCount).toBe(7)
  })
  it('exposes empty defaults from fake store', () => {
    const { result } = renderCtx()
    expect(result.current.notifications).toEqual([])
    expect(result.current.unreadCount).toBe(0)
    expect(result.current.onlineUsers).toEqual([])
    expect(result.current.browserPermission).toBe('unsupported')
  })
  it('passes through connection fields from WS hook', () => {
    h.providerProps = { enableBatching: false }
    const { result } = renderCtx()
    expect(result.current.isConnected).toBe(false)
    expect(result.current.connectionState).toBe('disconnected')
    act(() => h.ws.emitState('connected'))
    expect(result.current.isConnected).toBe(true)
    expect(result.current.connectionState).toBe('connected')
  })
  it('markAsRead is store action (identity)', () => {
    const { result } = renderCtx()
    expect(result.current.markAsRead).toBe(h.store.markAsRead)
    act(() => result.current.markAsRead('x1'))
    expect(h.store.markAsRead).toHaveBeenCalledWith('x1')
  })
  it('markAllAsRead passthrough', () => {
    const { result } = renderCtx()
    act(() => result.current.markAllAsRead())
    expect(h.store.markAllAsRead).toHaveBeenCalledTimes(1)
  })
  it('removeNotification passthrough', () => {
    const { result } = renderCtx()
    act(() => result.current.removeNotification('n9'))
    expect(h.store.removeNotification).toHaveBeenCalledWith('n9')
  })
  it('clearAll passthrough', () => {
    const { result } = renderCtx()
    act(() => result.current.clearAll())
    expect(h.store.clearAll).toHaveBeenCalledTimes(1)
  })
  it('subscribe forwards channels to WS', () => {
    const { result } = renderCtx()
    act(() => result.current.subscribe(['a', 'b']))
    expect(h.ws.subscribe).toHaveBeenCalledWith(['a', 'b'])
  })
  it('unsubscribe forwards channels to WS', () => {
    const { result } = renderCtx()
    act(() => result.current.unsubscribe(['a']))
    expect(h.ws.unsubscribe).toHaveBeenCalledWith(['a'])
  })
  it('reconnect forwards to WS', () => {
    const { result } = renderCtx()
    act(() => result.current.reconnect())
    expect(h.ws.reconnect).toHaveBeenCalledTimes(1)
  })
  it('disconnect forwards to WS and setConnected(false)', () => {
    const { result } = renderCtx()
    act(() => result.current.disconnect())
    expect(h.ws.disconnect).toHaveBeenCalledTimes(1)
    expect(h.store.setConnected).toHaveBeenCalledWith(false)
  })
  it('playNotificationSound is preferences function', () => {
    const { result } = renderCtx()
    expect(typeof result.current.playNotificationSound).toBe('function')
    expect(() => act(() => result.current.playNotificationSound())).not.toThrow()
  })
  it('defaults soundEnabled=false, batchEnabled=true (source defaults)', () => {
    const { result } = renderCtx()
    expect(result.current.soundEnabled).toBe(false)
    expect(result.current.batchEnabled).toBe(true)
  })
  it('respects enableSound/enableBatching=false props as initial state', () => {
    h.providerProps = { enableSound: true, enableBatching: false }
    const { result } = renderCtx()
    expect(result.current.soundEnabled).toBe(true)
    expect(result.current.batchEnabled).toBe(false)
  })
  it('passes wsUrl/token/channels/autoConnect config to WS hook', () => {
    h.providerProps = { wsUrl: 'ws://x:9', token: 'tok', channels: ['c1'], autoConnect: false }
    renderCtx()
    expect(h.ws.config).toEqual({ url: 'ws://x:9', token: 'tok', channels: ['c1'], autoConnect: false })
  })
  it('registers handlers for all 8 source message types', () => {
    renderCtx()
    const types = ['task:status_changed','task:assigned','task:comment','member:online',
      'member:offline','member:status_changed','system:announcement','project:updated']
    for (const t of types) expect(h.ws.handlers.get(t)?.size).toBeGreaterThan(0)
    expect([...h.ws.handlers.keys()].sort()).toEqual([...types].sort())
  })
})

// ---------------------------------------------------------------- WS -> store mapping
describe('WS message mapping (batch off)', () => {
  beforeEach(() => { h.providerProps = { enableBatching: false } })
  it('calls createNotificationFromMessage with exact message object', () => {
    renderCtx()
    const m = msg()
    emit('task:assigned', m)
    expect(h.createFromMessage).toHaveBeenCalledTimes(1)
    expect(h.createFromMessage).toHaveBeenCalledWith(m)
  })
  it('adds created notification to store', () => {
    renderCtx(); emit('task:assigned', msg())
    expect(h.store.addNotification).toHaveBeenCalledTimes(1)
    expect(h.store.addNotification.mock.calls[0][0]).toMatchObject({ id: 'm1', title: 'Hello', message: 'Body' })
  })
  it('invokes onNotification with created notification', () => {
    const onN = vi.fn(); h.providerProps = { enableBatching: false, onNotification: onN }
    renderCtx(); emit('task:assigned', msg())
    expect(onN).toHaveBeenCalledTimes(1)
    expect(onN.mock.calls[0][0]).toMatchObject({ id: 'm1' })
  })
  it('without onNotification prop does not crash', () => {
    renderCtx()
    expect(() => emit('task:assigned', msg())).not.toThrow()
    expect(h.store.addNotification).toHaveBeenCalledTimes(1)
  })
  it('second message creates second notification', () => {
    renderCtx(); emit('task:assigned', msg()); emit('task:assigned', msg({ id: 'm2' }))
    expect(h.createFromMessage).toHaveBeenCalledTimes(2)
    expect(h.store.addNotification).toHaveBeenCalledTimes(2)
  })
})

describe('preferences filtering (real hook)', () => {
  it('drops notification when its priority is disabled in stored prefs', () => {
    h.providerProps = { enableBatching: false }
    localStorage.setItem('notification-preferences', JSON.stringify({
      prioritySettings: { low: { enabled: true, sound: false }, normal: { enabled: false, sound: false },
        high: { enabled: true, sound: true }, urgent: { enabled: true, sound: true } },
    }))
    renderCtx(); emit('task:comment', msg({ payload: { title: 'X' } }))
    // wait for prefs load effect (already flushed) — normal priority dropped
    expect(h.store.addNotification).not.toHaveBeenCalled()
  })
  it('still adds high-priority notification when normal disabled', () => {
    h.providerProps = { enableBatching: false }
    localStorage.setItem('notification-preferences', JSON.stringify({
      prioritySettings: { low: { enabled: true, sound: false }, normal: { enabled: false, sound: false },
        high: { enabled: true, sound: true }, urgent: { enabled: true, sound: true } },
    }))
    renderCtx()
    emit('task:assigned', msg({ payload: { title: 'Hi', priority: 'high' } }))
    expect(h.store.addNotification).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------- connection callbacks
describe('connection state passthrough', () => {
  it('connected -> setConnected(true) + onConnect', () => {
    const onC = vi.fn(); h.providerProps = { onConnect: onC }
    renderCtx(); act(() => h.ws.emitState('connected'))
    expect(h.store.setConnected).toHaveBeenCalledWith(true)
    expect(onC).toHaveBeenCalledTimes(1)
  })
  it('disconnected -> setConnected(false) + onDisconnect', () => {
    const onD = vi.fn(); h.providerProps = { onDisconnect: onD }
    renderCtx(); act(() => h.ws.emitState('disconnected'))
    expect(h.store.setConnected).toHaveBeenCalledWith(false)
    expect(onD).toHaveBeenCalledTimes(1)
  })
  it('connecting/reconnecting/error -> setConnected(false), no connect/disconnect cb', () => {
    const onC = vi.fn(), onD = vi.fn(); h.providerProps = { onConnect: onC, onDisconnect: onD }
    renderCtx()
    for (const s of ['connecting', 'reconnecting', 'error']) act(() => h.ws.emitState(s))
    expect(h.store.setConnected.mock.calls).toEqual([[false], [false], [false]])
    expect(onC).not.toHaveBeenCalled(); expect(onD).not.toHaveBeenCalled()
  })
  it('WS error forwards to onError prop', () => {
    const onE = vi.fn(); h.providerProps = { onError: onE }
    renderCtx(); const err = new Error('boom')
    act(() => h.ws.emitError(err))
    expect(onE).toHaveBeenCalledWith(err)
  })
  it('WS error without onError prop does not crash', () => {
    renderCtx()
    expect(() => act(() => h.ws.emitError(new Error('x')))).not.toThrow()
  })
})

// ---------------------------------------------------------------- online users
describe('online users tracking', () => {
  beforeEach(() => { h.providerProps = { enableBatching: false } })
  it('member:online adds user, isUserOnline true', () => {
    const { result } = renderCtx()
    emit('member:online', msg({ type: 'member:online', payload: { userId: 'u1', userName: 'A' } }))
    expect(result.current.onlineUsers).toContain('u1')
    expect(result.current.isUserOnline('u1')).toBe(true)
    expect(result.current.isUserOnline('nope')).toBe(false)
  })
  it('duplicate member:online does not duplicate', () => {
    const { result } = renderCtx()
    const m = msg({ type: 'member:online', payload: { userId: 'u1' } })
    emit('member:online', m); emit('member:online', m)
    expect(result.current.onlineUsers).toEqual(['u1'])
  })
  it('member:offline removes user', () => {
    const { result } = renderCtx()
    emit('member:online', msg({ type: 'member:online', payload: { userId: 'u1' } }))
    emit('member:offline', msg({ type: 'member:offline', payload: { userId: 'u1' } }))
    expect(result.current.onlineUsers).toEqual([])
    expect(result.current.isUserOnline('u1')).toBe(false)
  })
  it('offline for unknown user is no-op', () => {
    const { result } = renderCtx()
    expect(() => emit('member:offline', msg({ type: 'member:offline', payload: { userId: 'ghost' } }))).not.toThrow()
    expect(result.current.onlineUsers).toEqual([])
  })
})

// ---------------------------------------------------------------- toggle sound / batching
describe('toggles & preferences passthrough', () => {
  it('toggleSound flips soundEnabled and persists preference', () => {
    const { result } = renderCtx()
    act(() => result.current.toggleSound())
    expect(result.current.soundEnabled).toBe(true)
    const saved = JSON.parse(localStorage.getItem('notification-preferences') || '{}')
    expect(saved.soundEnabled).toBe(true)
    act(() => result.current.toggleSound())
    expect(result.current.soundEnabled).toBe(false)
    expect(JSON.parse(localStorage.getItem('notification-preferences') || '{}').soundEnabled).toBe(false)
  })
  it('toggleBatching off then on flips batchEnabled', () => {
    const { result } = renderCtx()
    act(() => result.current.toggleBatching()); expect(result.current.batchEnabled).toBe(false)
    act(() => result.current.toggleBatching()); expect(result.current.batchEnabled).toBe(true)
  })
  it('batch off: message handled immediately (no delay)', () => {
    h.providerProps = { enableBatching: false }
    renderCtx(); emit('task:assigned', msg())
    expect(h.store.addNotification).toHaveBeenCalledTimes(1)
  })
  it('batch on (default): message delayed, then batch callback fires', async () => {
    const onB = vi.fn()
    localStorage.setItem('notification-preferences', JSON.stringify({ batchDelay: 30, batchEnabled: true }))
    h.providerProps = { onBatchNotifications: onB }
    renderCtx()
    emit('task:assigned', msg())
    expect(h.store.addNotification).not.toHaveBeenCalled()
    await waitFor(() => expect(h.store.addNotification).toHaveBeenCalledTimes(1), { timeout: 2000 })
    expect(onB).toHaveBeenCalledTimes(1)
    expect(onB.mock.calls[0][0]).toHaveLength(1)
  })
  it('batch on: two messages coalesce into one batch call', async () => {
    const onB = vi.fn()
    localStorage.setItem('notification-preferences', JSON.stringify({ batchDelay: 40, batchEnabled: true }))
    h.providerProps = { onBatchNotifications: onB }
    renderCtx()
    emit('task:assigned', msg({ id: 'a' })); emit('task:comment', msg({ id: 'b' }))
    await waitFor(() => expect(onB).toHaveBeenCalledTimes(1), { timeout: 2000 })
    expect(onB.mock.calls[0][0]).toHaveLength(2)
    expect(h.store.addNotification).toHaveBeenCalledTimes(2)
  })
  it('toggleBatching from on to off makes next message immediate after prior batch flushed behavior', async () => {
    localStorage.setItem('notification-preferences', JSON.stringify({ batchDelay: 30, batchEnabled: true }))
    const { result } = renderCtx()
    act(() => result.current.toggleBatching())
    emit('task:assigned', msg())
    expect(h.store.addNotification).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------- unmount cleanup
describe('unmount cleanup', () => {
  it('unsubscribes all 8 message handlers on unmount', () => {
    const { unmount } = renderCtx()
    unmount()
    const msgUnsubs = h.ws.unsubscribes.filter(u => u.kind === 'message')
    expect(msgUnsubs).toHaveLength(8)
    for (const u of msgUnsubs) expect(u.fn).toHaveBeenCalledTimes(1)
  })
  it('unsubscribes state-change and error handlers on unmount', () => {
    const { unmount } = renderCtx()
    unmount()
    expect(h.ws.unsubscribes.filter(u => u.kind === 'state')[0].fn).toHaveBeenCalledTimes(1)
    expect(h.ws.unsubscribes.filter(u => u.kind === 'error')[0].fn).toHaveBeenCalledTimes(1)
  })
  it('after unmount, emitting does not add notifications', () => {
    h.providerProps = { enableBatching: false }
    const { unmount } = renderCtx(); unmount()
    emit('task:assigned', msg())
    expect(h.store.addNotification).not.toHaveBeenCalled()
    expect(h.ws.unsubscribes.filter(u => u.kind === 'message').every(u => u.fn.mock.calls.length === 1)).toBe(true)
  })
})

// ---------------------------------------------------------------- malformed messages
describe('malformed messages (source guards / locked quirks)', () => {
  beforeEach(() => { h.providerProps = { enableBatching: false } })
  it('null message throws TypeError (no guard on message.type in provider)', () => {
    renderCtx()
    expect(() => emit('task:assigned', null)).toThrow(TypeError)
  })
  it('member:online without payload throws TypeError after creating notification (locked quirk)', () => {
    renderCtx()
    expect(() => emit('member:online', { type: 'member:online', id: 'x', timestamp: 't' })).toThrow(TypeError)
    expect(h.createFromMessage).toHaveBeenCalled()
  })
  it('member:offline without payload throws TypeError (locked quirk)', () => {
    renderCtx()
    expect(() => emit('member:offline', { type: 'member:offline', id: 'x' })).toThrow(TypeError)
  })
  it('message missing id/payload for task type does not crash (stub defaults)', () => {
    renderCtx()
    expect(() => emit('task:comment', { type: 'task:comment' })).not.toThrow()
    expect(h.store.addNotification).toHaveBeenCalledTimes(1)
  })
  it('empty-string type message still routed via task:assigned handler without crash', () => {
    renderCtx()
    expect(() => emit('task:assigned', { type: '', id: '', payload: {} })).not.toThrow()
    expect(h.createFromMessage).toHaveBeenCalledWith({ type: '', id: '', payload: {} })
  })
  it('payload with unknown fields passes through to createNotificationFromMessage untouched', () => {
    renderCtx()
    const m = msg({ payload: { title: 'T', weird: 123 } })
    emit('task:assigned', m)
    expect(h.createFromMessage).toHaveBeenCalledWith(m)
    expect(h.store.addNotification.mock.calls[0][0].data).toMatchObject({ weird: 123 })
  })
})

// ---------------------------------------------------------------- browser permission
describe('browser permission', () => {
  it('unsupported environment: requestBrowserPermission resolves false', async () => {
    const { result } = renderCtx()
    await expect(act(async () => { await result.current.requestBrowserPermission() })).resolves.toBeUndefined()
    // direct call return value:
    let v: any
    await act(async () => { v = await result.current.requestBrowserPermission() })
    expect(v).toBe(false)
  })
  it('supported+granted: resolves true and updates browserPermission', async () => {
    const Ctor: any = vi.fn().mockImplementation(() => ({ close: vi.fn() }))
    Ctor.permission = 'default'
    Ctor.requestPermission = vi.fn().mockResolvedValue('granted')
    vi.stubGlobal('Notification', Ctor)
    try {
      const { result } = renderCtx()
      await waitFor(() => expect(result.current.browserPermission).toBe('default'))
      let v: any
      await act(async () => { v = await result.current.requestBrowserPermission() })
      expect(v).toBe(true)
      expect(result.current.browserPermission).toBe('granted')
    } finally { vi.unstubAllGlobals() }
  })
  it('supported+denied: resolves false', async () => {
    const Ctor: any = vi.fn().mockImplementation(() => ({ close: vi.fn() }))
    Ctor.permission = 'default'
    Ctor.requestPermission = vi.fn().mockResolvedValue('denied')
    vi.stubGlobal('Notification', Ctor)
    try {
      const { result } = renderCtx()
      let v: any
      await act(async () => { v = await result.current.requestBrowserPermission() })
      expect(v).toBe(false)
      expect(Ctor.requestPermission).toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })
  it('requestPermission rejection resolves false (locked catch path)', async () => {
    const Ctor: any = vi.fn().mockImplementation(() => ({ close: vi.fn() }))
    Ctor.permission = 'default'
    Ctor.requestPermission = vi.fn().mockRejectedValue(new Error('nope'))
    vi.stubGlobal('Notification', Ctor)
    try {
      const { result } = renderCtx()
      let v: any
      await act(async () => { v = await result.current.requestBrowserPermission() })
      expect(v).toBe(false)
    } finally { vi.unstubAllGlobals() }
  })
})
