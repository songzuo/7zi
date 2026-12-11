// @ts-nocheck - payload shapes are exercised loosely against the stubbed socket
/**
 * T806 — useTaskRealtime hook tests.
 * Stubs ONLY @/lib/realtime/useEnhancedWebSocket and @/lib/logger.
 * The socket stub keeps a real listener registry: on() returns a cleanup
 * that actually deregisters the callback, so post-cleanup behaviour is real.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'

const h = vi.hoisted(() => ({
  isConnected: true as boolean,
  connectionState: 'connected' as string,
  listeners: new Map<string, Set<(data: unknown) => void>>(),
  cleanups: [] as Array<ReturnType<typeof vi.fn>>,
  configs: [] as Array<Record<string, unknown>>,
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  on: vi.fn((event: string, cb: (data: unknown) => void) => {
    if (!h.listeners.has(event)) h.listeners.set(event, new Set())
    h.listeners.get(event)!.add(cb)
    const cleanup = vi.fn(() => {
      h.listeners.get(event)?.delete(cb)
    })
    h.cleanups.push(cleanup)
    return cleanup
  }),
  emit(event: string, data: unknown) {
    const cbs = [...(h.listeners.get(event) ?? [])]
    for (const cb of cbs) cb(data)
  },
  listenerCount(event: string) {
    return h.listeners.get(event)?.size ?? 0
  },
  reset() {
    h.isConnected = true
    h.connectionState = 'connected'
    h.listeners.clear()
    h.cleanups.length = 0
    h.configs.length = 0
    h.subscribe.mockClear()
    h.unsubscribe.mockClear()
    h.on.mockClear()
  },
}))

vi.mock('@/lib/realtime/useEnhancedWebSocket', () => ({
  useEnhancedWebSocket: vi.fn((config: Record<string, unknown>) => {
    h.configs.push(config)
    return {
      isConnected: h.isConnected,
      connectionState: h.connectionState,
      on: h.on,
      subscribe: h.subscribe,
      unsubscribe: h.unsubscribe,
    }
  }),
}))

vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { useTaskRealtime } from '../useTaskRealtime'
import { logger } from '@/lib/logger'

const statusPayload = (taskId: string) => ({
  taskId, taskTitle: 'T', oldStatus: 'todo', newStatus: 'done',
})
const assignedPayload = (taskId: string, toId = 'u1') => ({
  taskId, taskTitle: 'T',
  assignedBy: { id: 'u9', name: 'Boss' },
  assignedTo: { id: toId, name: 'Worker' },
})
const commentPayload = (taskId: string) => ({
  taskId, commentId: 'c1', author: { id: 'u2', name: 'Ann' }, content: 'hi',
})
const projectPayload = (taskId: string, projectId: string) => ({
  taskId, projectId, taskTitle: 'T',
})

function render(config?: { autoConnect?: boolean; maxUpdates?: number }) {
  return renderHook(() => useTaskRealtime(config))
}

beforeEach(() => {
  h.reset()
  vi.mocked(logger.info).mockClear()
})

describe('initial state & passthrough', () => {
  it('starts with empty recentUpdates and updatesCount 0', () => {
    const { result } = render()
    expect(result.current.recentUpdates).toEqual([])
    expect(result.current.updatesCount).toBe(0)
  })

  it('passes through isConnected=true / connectionState=connected', () => {
    const { result } = render()
    expect(result.current.isConnected).toBe(true)
    expect(result.current.connectionState).toBe('connected')
  })

  it('passes through disconnected state from the socket stub', () => {
    h.isConnected = false
    h.connectionState = 'disconnected'
    const { result } = render()
    expect(result.current.isConnected).toBe(false)
    expect(result.current.connectionState).toBe('disconnected')
  })

  it('passes through connecting state', () => {
    h.isConnected = false
    h.connectionState = 'connecting'
    const { result } = render()
    expect(result.current.connectionState).toBe('connecting')
  })

  it('exposes all four action functions', () => {
    const { result } = render()
    for (const k of ['clearUpdates', 'subscribeToTask', 'subscribeToProject', 'subscribeToUser']) {
      expect(typeof result.current[k]).toBe('function')
    }
  })

  it('calls useEnhancedWebSocket with reconnect:true and default autoConnect true', () => {
    render()
    expect(h.configs[0]).toMatchObject({ reconnect: true, autoConnect: true })
    expect(typeof h.configs[0].url).toBe('string')
    expect((h.configs[0].url as string).length).toBeGreaterThan(0)
  })

  it('maps autoConnect:false through, and true stays true', () => {
    render({ autoConnect: false })
    expect(h.configs[0].autoConnect).toBe(false)
    h.reset()
    render({ autoConnect: true })
    expect(h.configs[0].autoConnect).toBe(true)
  })
})

describe('subscribeToTask: channel & filtering', () => {
  it('subscribes to task:<id> channel and registers 3 listeners', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    expect(h.subscribe).toHaveBeenCalledTimes(1)
    expect(h.subscribe).toHaveBeenCalledWith(['task:t1'])
    expect(h.listenerCount('task:status_changed')).toBe(1)
    expect(h.listenerCount('task:assigned')).toBe(1)
    expect(h.listenerCount('task:comment')).toBe(1)
  })

  it('status_changed with matching taskId is added with full update shape', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    const payload = statusPayload('t1')
    const before = Date.now()
    act(() => { h.emit('task:status_changed', payload) })
    const u = result.current.recentUpdates[0]
    expect(result.current.updatesCount).toBe(1)
    expect(u.type).toBe('status_changed')
    expect(u.taskId).toBe('t1')
    expect(u.data).toBe(payload)
    const ts = Date.parse(u.timestamp)
    expect(Number.isNaN(ts)).toBe(false)
    expect(ts).toBeGreaterThanOrEqual(before - 1000)
    expect(u.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)
  })

  it('status_changed for another taskId is dropped', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:status_changed', statusPayload('other')) })
    expect(result.current.recentUpdates).toEqual([])
  })

  it('assigned matching is added, non-matching dropped', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:assigned', assignedPayload('nope')) })
    expect(result.current.updatesCount).toBe(0)
    act(() => { h.emit('task:assigned', assignedPayload('t1')) })
    expect(result.current.updatesCount).toBe(1)
    expect(result.current.recentUpdates[0].type).toBe('assigned')
    expect(result.current.recentUpdates[0].taskId).toBe('t1')
  })

  it('comment matching is added, non-matching dropped', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:comment', commentPayload('nope')) })
    expect(result.current.updatesCount).toBe(0)
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    expect(result.current.recentUpdates[0].type).toBe('comment')
  })

  it('two task subscriptions: event lands once, only for its task listener', () => {
    const { result } = render()
    act(() => {
      result.current.subscribeToTask('t1')
      result.current.subscribeToTask('t2')
    })
    expect(h.subscribe).toHaveBeenCalledWith(['task:t2'])
    act(() => { h.emit('task:status_changed', statusPayload('t2')) })
    expect(result.current.updatesCount).toBe(1)
    expect(result.current.recentUpdates[0].taskId).toBe('t2')
  })

  it('subscribing the same task twice duplicates the update (no dedup guard)', () => {
    const { result } = render()
    act(() => {
      result.current.subscribeToTask('t1')
      result.current.subscribeToTask('t1')
    })
    act(() => { h.emit('task:status_changed', statusPayload('t1')) })
    expect(result.current.updatesCount).toBe(2)
  })

  it('logs each accepted update via logger.info with type and taskId', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    expect(logger.info).toHaveBeenCalledWith('Task real-time update received', {
      type: 'comment', taskId: 't1',
    })
  })

  it('dropped (non-matching) events do not log', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:comment', commentPayload('zzz')) })
    expect(logger.info).not.toHaveBeenCalled()
  })
})

describe('update ordering & maxUpdates truncation', () => {
  it('prepends: newest update is first', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:status_changed', statusPayload('t1')) })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    expect(result.current.recentUpdates.map(u => u.type)).toEqual(['comment', 'status_changed'])
  })

  it('default cap is 50: emitting 55 keeps newest 50', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    for (let i = 0; i < 55; i++) {
      act(() => {
        h.emit('task:status_changed', { ...statusPayload('t1'), seq: i })
      })
    }
    expect(result.current.updatesCount).toBe(50)
    expect((result.current.recentUpdates[0].data as any).seq).toBe(54)
    expect((result.current.recentUpdates[49].data as any).seq).toBe(5)
  })

  it('custom maxUpdates=3 truncates to 3 keeping newest', () => {
    const { result } = render({ maxUpdates: 3 })
    act(() => { result.current.subscribeToTask('t1') })
    for (let i = 0; i < 5; i++) {
      act(() => { h.emit('task:comment', { ...commentPayload('t1'), seq: i }) })
    }
    expect(result.current.updatesCount).toBe(3)
    expect(result.current.recentUpdates.map(u => (u.data as any).seq)).toEqual([4, 3, 2])
  })

  it('LOCKED BUG: maxUpdates=0 falls back to 50 (config?.maxUpdates || 50)', () => {
    const { result } = render({ maxUpdates: 0 })
    act(() => { result.current.subscribeToTask('t1') })
    for (let i = 0; i < 4; i++) {
      act(() => { h.emit('task:comment', commentPayload('t1')) })
    }
    // 0 is falsy -> treated as default 50, so nothing is truncated at 0
    expect(result.current.updatesCount).toBe(4)
  })

  it('updatesCount always mirrors recentUpdates length', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    expect(result.current.updatesCount).toBe(result.current.recentUpdates.length)
  })
})

describe('subscribeToTask cleanup', () => {
  it('cleanup calls all 3 listener cleanups and unsubscribes the channel', () => {
    const { result } = render()
    let cleanup!: () => void
    act(() => { cleanup = result.current.subscribeToTask('t1') })
    const registered = [...h.cleanups]
    expect(registered).toHaveLength(3)
    act(() => { cleanup() })
    registered.forEach(fn => expect(fn).toHaveBeenCalledTimes(1))
    expect(h.unsubscribe).toHaveBeenCalledTimes(1)
    expect(h.unsubscribe).toHaveBeenCalledWith(['task:t1'])
  })

  it('post-cleanup events are ignored (listeners deregistered)', () => {
    const { result } = render()
    let cleanup!: () => void
    act(() => { cleanup = result.current.subscribeToTask('t1') })
    act(() => { cleanup() })
    expect(h.listenerCount('task:status_changed')).toBe(0)
    act(() => { h.emit('task:status_changed', statusPayload('t1')) })
    expect(result.current.updatesCount).toBe(0)
  })

  it('cleanup does not clear already-collected updates', () => {
    const { result } = render()
    let cleanup!: () => void
    act(() => { cleanup = result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    act(() => { cleanup() })
    expect(result.current.updatesCount).toBe(1)
  })

  it('double cleanup re-invokes cleanups and unsubscribe (no once-guard)', () => {
    const { result } = render()
    let cleanup!: () => void
    act(() => { cleanup = result.current.subscribeToTask('t1') })
    act(() => { cleanup(); cleanup() })
    expect(h.unsubscribe).toHaveBeenCalledTimes(2)
    expect(h.cleanups[0]).toHaveBeenCalledTimes(2)
  })

  it('cleaning one of two task subscriptions leaves the other live', () => {
    const { result } = render()
    let c1!: () => void
    act(() => {
      c1 = result.current.subscribeToTask('t1')
      result.current.subscribeToTask('t2')
    })
    act(() => { c1() })
    act(() => { h.emit('task:status_changed', statusPayload('t2')) })
    expect(result.current.updatesCount).toBe(1)
    act(() => { h.emit('task:status_changed', statusPayload('t1')) })
    expect(result.current.updatesCount).toBe(1)
  })
})

describe('subscribeToProject', () => {
  it('subscribes to project:<id> and registers created/updated/deleted listeners', () => {
    const { result } = render()
    act(() => { result.current.subscribeToProject('p1') })
    expect(h.subscribe).toHaveBeenCalledWith(['project:p1'])
    expect(h.listenerCount('task:created')).toBe(1)
    expect(h.listenerCount('task:updated')).toBe(1)
    expect(h.listenerCount('task:deleted')).toBe(1)
  })

  it('matching projectId on task:created adds an update', () => {
    const { result } = render()
    act(() => { result.current.subscribeToProject('p1') })
    act(() => { h.emit('task:created', projectPayload('t9', 'p1')) })
    expect(result.current.updatesCount).toBe(1)
    expect(result.current.recentUpdates[0].taskId).toBe('t9')
  })

  it('LOCKED BUG/asymmetry: task:created is typed as "updated", not "created"', () => {
    const { result } = render()
    act(() => { result.current.subscribeToProject('p1') })
    act(() => { h.emit('task:created', projectPayload('t9', 'p1')) })
    act(() => { h.emit('task:updated', projectPayload('t9', 'p1')) })
    // source maps both created and updated to type 'updated'
    expect(result.current.recentUpdates.map(u => u.type)).toEqual(['updated', 'updated'])
  })

  it('task:deleted matching project adds type "deleted"', () => {
    const { result } = render()
    act(() => { result.current.subscribeToProject('p1') })
    act(() => { h.emit('task:deleted', projectPayload('t9', 'p1')) })
    expect(result.current.recentUpdates[0].type).toBe('deleted')
    expect(result.current.recentUpdates[0].taskId).toBe('t9')
  })

  it('non-matching projectId is dropped for all three project events', () => {
    const { result } = render()
    act(() => { result.current.subscribeToProject('p1') })
    act(() => {
      h.emit('task:created', projectPayload('t9', 'other'))
      h.emit('task:updated', projectPayload('t9', 'other'))
      h.emit('task:deleted', projectPayload('t9', 'other'))
    })
    expect(result.current.updatesCount).toBe(0)
  })

  it('project cleanup runs 3 cleanups + unsubscribe([project:<id>]) and stops events', () => {
    const { result } = render()
    let cleanup!: () => void
    act(() => { cleanup = result.current.subscribeToProject('p1') })
    const registered = [...h.cleanups]
    act(() => { cleanup() })
    registered.forEach(fn => expect(fn).toHaveBeenCalledTimes(1))
    expect(h.unsubscribe).toHaveBeenCalledWith(['project:p1'])
    act(() => { h.emit('task:deleted', projectPayload('t9', 'p1')) })
    expect(result.current.updatesCount).toBe(0)
  })
})

describe('subscribeToUser', () => {
  it('subscribes to user:<id> and registers assigned + status_changed listeners', () => {
    const { result } = render()
    act(() => { result.current.subscribeToUser('u1') })
    expect(h.subscribe).toHaveBeenCalledWith(['user:u1'])
    expect(h.listenerCount('task:assigned')).toBe(1)
    expect(h.listenerCount('task:status_changed')).toBe(1)
  })

  it('assigned to this user is added; assigned to someone else is dropped', () => {
    const { result } = render()
    act(() => { result.current.subscribeToUser('u1') })
    act(() => { h.emit('task:assigned', assignedPayload('t1', 'someoneElse')) })
    expect(result.current.updatesCount).toBe(0)
    act(() => { h.emit('task:assigned', assignedPayload('t1', 'u1')) })
    expect(result.current.updatesCount).toBe(1)
    expect(result.current.recentUpdates[0].type).toBe('assigned')
  })

  it('LOCKED BUG: user status_changed handler has NO filtering — any task status change is added', () => {
    const { result } = render()
    act(() => { result.current.subscribeToUser('u1') })
    // payload belongs to an unrelated task/user context; source adds unconditionally
    act(() => { h.emit('task:status_changed', statusPayload('totally-unrelated')) })
    expect(result.current.updatesCount).toBe(1)
    expect(result.current.recentUpdates[0].type).toBe('status_changed')
    expect(result.current.recentUpdates[0].taskId).toBe('totally-unrelated')
  })

  it('user cleanup runs 2 cleanups + unsubscribe([user:<id>]) and stops events', () => {
    const { result } = render()
    let cleanup!: () => void
    act(() => { cleanup = result.current.subscribeToUser('u1') })
    const registered = [...h.cleanups]
    expect(registered).toHaveLength(2)
    act(() => { cleanup() })
    registered.forEach(fn => expect(fn).toHaveBeenCalledTimes(1))
    expect(h.unsubscribe).toHaveBeenCalledWith(['user:u1'])
    act(() => { h.emit('task:assigned', assignedPayload('t1', 'u1')) })
    expect(result.current.updatesCount).toBe(0)
  })

  it('LOCKED BUG: assigned payload without assignedTo throws inside handler', () => {
    const { result } = render()
    act(() => { result.current.subscribeToUser('u1') })
    expect(() => {
      act(() => { h.emit('task:assigned', { taskId: 't1' }) })
    }).toThrow()
    expect(result.current.updatesCount).toBe(0)
  })
})

describe('clearUpdates', () => {
  it('empties recentUpdates and resets updatesCount to 0', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    expect(result.current.updatesCount).toBe(2)
    act(() => { result.current.clearUpdates() })
    expect(result.current.recentUpdates).toEqual([])
    expect(result.current.updatesCount).toBe(0)
  })

  it('clearUpdates on an already-empty list is a no-op', () => {
    const { result } = render()
    act(() => { result.current.clearUpdates() })
    expect(result.current.updatesCount).toBe(0)
  })

  it('new events still arrive after clearUpdates', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    act(() => { result.current.clearUpdates() })
    act(() => { h.emit('task:status_changed', statusPayload('t1')) })
    expect(result.current.updatesCount).toBe(1)
    expect(result.current.recentUpdates[0].type).toBe('status_changed')
  })

  it('clearUpdates does not unsubscribe anything', () => {
    const { result } = render()
    act(() => { result.current.subscribeToTask('t1') })
    act(() => { result.current.clearUpdates() })
    expect(h.unsubscribe).not.toHaveBeenCalled()
    expect(h.listenerCount('task:comment')).toBe(1)
  })
})

describe('cross-subscription interaction', () => {
  it('task + project subscriptions both receive their own events into one list', () => {
    const { result } = render()
    act(() => {
      result.current.subscribeToTask('t1')
      result.current.subscribeToProject('p1')
    })
    act(() => { h.emit('task:comment', commentPayload('t1')) })
    act(() => { h.emit('task:created', projectPayload('t5', 'p1')) })
    expect(result.current.updatesCount).toBe(2)
    expect(result.current.recentUpdates.map(u => u.taskId)).toEqual(['t5', 't1'])
  })

  it('unmounting without cleanup merely drops listeners via stub registry reset (no crash on emit after unmount is not applicable)', () => {
    const { result, unmount } = render()
    act(() => { result.current.subscribeToTask('t1') })
    unmount()
    // listeners remain in stub registry (hook has no unmount cleanup of its own);
    // emitting must not throw and cannot touch the unmounted hook's state visibly
    expect(() => h.emit('task:comment', commentPayload('t1'))).not.toThrow()
  })
})
