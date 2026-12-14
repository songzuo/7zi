/**
 * T811 — notification-hooks tests.
 * Hooks under test: useNotificationPreferences, useNotificationHistory,
 * useNotificationBatching (src/lib/realtime/notification-hooks.ts).
 * No stubs: real hook logic + jsdom localStorage. Fake timers only for
 * the batching describe block.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  useNotificationPreferences,
  useNotificationHistory,
  useNotificationBatching,
} from '../notification-hooks'

const PREF_KEY = 'notification-preferences'
const HIST_KEY = 'notification-history'

/** Parse stored JSON; throws if absent — tests only call after a write, so a
 *  missing key is a real failure, not a nullable. */
function readStored<T>(key: string): T {
  const raw = localStorage.getItem(key)
  if (raw === null) throw new Error(`expected localStorage key ${key} to be set`)
  return JSON.parse(raw) as T
}

function note(overrides = {}) {
  const n = {
    id: `n-${Math.random().toString(36).slice(2, 9)}`,
    type: 'task_status_changed' as const,
    title: 'Title',
    message: 'Message',
    timestamp: new Date().toISOString(),
    priority: 'normal' as const,
    category: 'info' as const,
    ...overrides,
  }
  return n
}

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// useNotificationPreferences
// ---------------------------------------------------------------------------
describe('useNotificationPreferences', () => {
  it('starts with source defaults', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    const p = result.current.preferences
    expect(p.browserEnabled).toBe(false)
    expect(p.soundEnabled).toBe(false)
    expect(p.soundVolume).toBe(0.5)
    expect(p.batchEnabled).toBe(true)
    expect(p.batchDelay).toBe(2000)
    expect(p.maxBatchSize).toBe(5)
    expect(result.current.loaded).toBe(true) // effect ran inside act/renderHook
  })

  it('default categoryPreferences match source', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    expect(result.current.preferences.categoryPreferences).toEqual({
      info: { enabled: true, sound: false, browser: false },
      warning: { enabled: true, sound: true, browser: true },
      error: { enabled: true, sound: true, browser: true },
      success: { enabled: true, sound: false, browser: false },
    })
  })

  it('default prioritySettings match source', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    expect(result.current.preferences.prioritySettings).toEqual({
      low: { enabled: true, sound: false },
      normal: { enabled: true, sound: false },
      high: { enabled: true, sound: true },
      urgent: { enabled: true, sound: true },
    })
  })

  it('updatePreference changes only the targeted field (scalars)', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePreference('soundVolume', 0.9))
    const p = result.current.preferences
    expect(p.soundVolume).toBe(0.9)
    expect(p.browserEnabled).toBe(false)
    expect(p.soundEnabled).toBe(false)
    expect(p.batchDelay).toBe(2000)
    expect(p.maxBatchSize).toBe(5)
  })

  it('updatePreference toggles boolean fields independently', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePreference('browserEnabled', true))
    expect(result.current.preferences.browserEnabled).toBe(true)
    expect(result.current.preferences.soundEnabled).toBe(false)
    act(() => result.current.updatePreference('soundEnabled', true))
    expect(result.current.preferences.soundEnabled).toBe(true)
    expect(result.current.preferences.browserEnabled).toBe(true)
  })

  it('updatePreference persists to localStorage synchronously (incl. updated object)', () => {
    const setSpy = vi.spyOn(localStorage, 'setItem')
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePreference('maxBatchSize', 9))
    expect(setSpy).toHaveBeenCalledWith(PREF_KEY, expect.any(String))
    const saved = readStored<ReturnType<typeof useNotificationPreferences>['preferences']>(PREF_KEY)
    expect(saved.maxBatchSize).toBe(9)
    expect(saved.soundVolume).toBe(0.5) // untouched fields persisted too
  })

  it('updateCategoryPreference merges partial settings, other categories untouched', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updateCategoryPreference('warning', { sound: false }))
    const cp = result.current.preferences.categoryPreferences
    expect(cp.warning).toEqual({ enabled: true, sound: false, browser: true })
    expect(cp.error).toEqual({ enabled: true, sound: true, browser: true })
    expect(cp.info).toEqual({ enabled: true, sound: false, browser: false })
  })

  it('updateCategoryPreference persists to localStorage', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updateCategoryPreference('info', { browser: true, enabled: false }))
    const saved = readStored<ReturnType<typeof useNotificationPreferences>['preferences']>(PREF_KEY)
    expect(saved.categoryPreferences.info).toEqual({ enabled: false, sound: false, browser: true })
  })

  it('updatePrioritySetting merges partial settings, other priorities untouched', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePrioritySetting('low', { sound: true }))
    const ps = result.current.preferences.prioritySettings
    expect(ps.low).toEqual({ enabled: true, sound: true })
    expect(ps.normal).toEqual({ enabled: true, sound: false })
    expect(ps.high).toEqual({ enabled: true, sound: true })
  })

  it('updatePrioritySetting persists to localStorage', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePrioritySetting('urgent', { enabled: false }))
    const saved = readStored<ReturnType<typeof useNotificationPreferences>['preferences']>(PREF_KEY)
    expect(saved.prioritySettings.urgent.enabled).toBe(false)
    expect(saved.prioritySettings.urgent.sound).toBe(true)
  })

  it('loads saved preferences from localStorage on mount (shallow merge over defaults)', () => {
    localStorage.setItem(PREF_KEY, JSON.stringify({ soundEnabled: true, soundVolume: 0.1 }))
    const { result } = renderHook(() => useNotificationPreferences())
    expect(result.current.preferences.soundEnabled).toBe(true)
    expect(result.current.preferences.soundVolume).toBe(0.1)
    // fields absent from storage keep defaults (top-level spread)
    expect(result.current.preferences.browserEnabled).toBe(false)
    expect(result.current.preferences.batchDelay).toBe(2000)
    expect(result.current.loaded).toBe(true)
  })

  it('corrupt stored JSON falls back to defaults and still marks loaded', () => {
    localStorage.setItem(PREF_KEY, '{not json')
    const { result } = renderHook(() => useNotificationPreferences())
    expect(result.current.preferences.soundVolume).toBe(0.5)
    expect(result.current.preferences.soundEnabled).toBe(false)
    expect(result.current.loaded).toBe(true)
  })

  it('resetPreferences restores defaults and removes the storage key', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePreference('soundEnabled', true))
    expect(localStorage.getItem(PREF_KEY)).not.toBeNull()
    act(() => result.current.resetPreferences())
    expect(result.current.preferences.soundEnabled).toBe(false)
    expect(result.current.preferences.soundVolume).toBe(0.5)
    expect(localStorage.getItem(PREF_KEY)).toBeNull()
  })

  it('shouldShowNotification: true for enabled priority+category (incl. empty partial)', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    expect(result.current.shouldShowNotification({ priority: 'high', category: 'error' })).toBe(true)
    // defaults: priority='normal', category='info'
    expect(result.current.shouldShowNotification({})).toBe(true)
  })

  it('shouldShowNotification: false when priority disabled', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePrioritySetting('normal', { enabled: false }))
    expect(result.current.shouldShowNotification({ priority: 'normal', category: 'info' })).toBe(false)
    expect(result.current.shouldShowNotification({ priority: 'high', category: 'info' })).toBe(true)
  })

  it('shouldShowNotification: false when category disabled', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updateCategoryPreference('success', { enabled: false }))
    expect(result.current.shouldShowNotification({ priority: 'low', category: 'success' })).toBe(false)
  })

  it('shouldPlaySound: false globally when soundEnabled=false even if priority+category allow', () => {
    const { result } = renderHook(() => useNotificationPreferences()) // soundEnabled default false
    expect(result.current.shouldPlaySound({ priority: 'urgent', category: 'error' })).toBe(false)
  })

  it('shouldPlaySound: true only when global + priority + category all allow', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePreference('soundEnabled', true))
    // urgent+error: both sound=true in defaults
    expect(result.current.shouldPlaySound({ priority: 'urgent', category: 'error' })).toBe(true)
    // normal priority sound=false by default
    expect(result.current.shouldPlaySound({ priority: 'normal', category: 'error' })).toBe(false)
    // info category sound=false
    expect(result.current.shouldPlaySound({ priority: 'urgent', category: 'info' })).toBe(false)
  })

  it('shouldShowBrowserNotification honours global flag and per-category flag', () => {
    const { result } = renderHook(() => useNotificationPreferences())
    // browserEnabled default false
    expect(result.current.shouldShowBrowserNotification({ category: 'error' })).toBe(false)
    act(() => result.current.updatePreference('browserEnabled', true))
    expect(result.current.shouldShowBrowserNotification({ category: 'error' })).toBe(true)
    expect(result.current.shouldShowBrowserNotification({ category: 'info' })).toBe(false) // info.browser=false
    expect(result.current.shouldShowBrowserNotification({})).toBe(false) // default category info
  })

  it('playNotificationSound is a no-op (no Audio constructed) when sound disabled', () => {
    const Ctor = vi.fn()
    ;(globalThis as any).Audio = Ctor
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.playNotificationSound())
    expect(Ctor).not.toHaveBeenCalled()
  })

  it('playNotificationSound constructs Audio with configured volume when enabled', () => {
    const play = vi.fn().mockResolvedValue(undefined)
    const instances: any[] = []
    ;(globalThis as any).Audio = vi.fn(function (this: any, _src: string) {
      this.play = play
      instances.push(this)
    })
    const { result } = renderHook(() => useNotificationPreferences())
    act(() => result.current.updatePreference('soundEnabled', true))
    act(() => result.current.updatePreference('soundVolume', 0.25))
    act(() => result.current.playNotificationSound())
    expect((globalThis as any).Audio).toHaveBeenCalledWith('/sounds/notification.mp3')
    expect(instances[0].volume).toBe(0.25)
    expect(play).toHaveBeenCalled()
  })

  it('survives localStorage throwing on load and save', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const { result } = renderHook(() => useNotificationPreferences())
    expect(result.current.preferences.soundVolume).toBe(0.5)
    expect(result.current.loaded).toBe(true)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    act(() => result.current.updatePreference('soundVolume', 0.7))
    expect(result.current.preferences.soundVolume).toBe(0.7) // state still updates
  })
})

// ---------------------------------------------------------------------------
// useNotificationHistory
// ---------------------------------------------------------------------------
describe('useNotificationHistory', () => {
  it('starts empty, loaded, with zeroed stats', () => {
    const { result } = renderHook(() => useNotificationHistory())
    expect(result.current.history).toEqual([])
    expect(result.current.loaded).toBe(true)
    expect(result.current.stats).toEqual({
      total: 0, unread: 0,
      byCategory: { info: 0, warning: 0, error: 0, success: 0 },
      byType: {},
      byPriority: { low: 0, normal: 0, high: 0, urgent: 0 },
    })
  })

  it('addToHistory prepends (newest first) with read=false, dismissed=false, numeric timestamp', () => {
    const { result } = renderHook(() => useNotificationHistory())
    const a = note({ id: 'a' }); const b = note({ id: 'b' })
    act(() => result.current.addToHistory(a))
    act(() => result.current.addToHistory(b))
    const h = result.current.history
    expect(h.map(x => x.notification.id)).toEqual(['b', 'a'])
    expect(h[0].read).toBe(false)
    expect(h[0].dismissed).toBe(false)
    expect(typeof h[0].timestamp).toBe('number')
    expect(h[0].timestamp).toBeGreaterThan(0)
  })

  it('addToHistory honours notification.read=true for the item read flag', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => result.current.addToHistory(note({ id: 'r', read: true })))
    expect(result.current.history[0].read).toBe(true)
    expect(result.current.stats.unread).toBe(0)
  })

  it('addToHistory persists to localStorage (HISTORY key)', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => result.current.addToHistory(note({ id: 'p1' })))
    const saved = readStored<Array<{ notification: { id: string }; read: boolean }>>(HIST_KEY)
    expect(saved).toHaveLength(1)
    expect(saved[0].notification.id).toBe('p1')
  })

  it('truncates to default maxSize=100', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      for (let i = 0; i < 105; i++) result.current.addToHistory(note({ id: `n${i}` }))
    })
    expect(result.current.history).toHaveLength(100)
    expect(result.current.history[0].notification.id).toBe('n104') // newest kept
    expect(result.current.history[99].notification.id).toBe('n5') // oldest dropped
    expect(readStored<unknown[]>(HIST_KEY)).toHaveLength(100)
  })

  it('truncates to custom maxSize', () => {
    const { result } = renderHook(() => useNotificationHistory(3))
    act(() => {
      for (let i = 0; i < 5; i++) result.current.addToHistory(note({ id: `c${i}` }))
    })
    expect(result.current.history.map(x => x.notification.id)).toEqual(['c4', 'c3', 'c2'])
  })

  it('duplicate ids are NOT deduplicated (locked quirk)', () => {
    const { result } = renderHook(() => useNotificationHistory())
    const dup = note({ id: 'dup' })
    act(() => result.current.addToHistory(dup))
    act(() => result.current.addToHistory(dup))
    expect(result.current.history).toHaveLength(2)
    expect(result.current.history.every(x => x.notification.id === 'dup')).toBe(true)
  })

  it('markAsRead marks only the matching item; unknown id is a no-op', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      result.current.addToHistory(note({ id: 'x' }))
      result.current.addToHistory(note({ id: 'y' }))
    })
    act(() => result.current.markAsRead('x'))
    const byId = Object.fromEntries(result.current.history.map(i => [i.notification.id, i.read]))
    expect(byId).toEqual({ x: true, y: false })
    act(() => result.current.markAsRead('missing'))
    expect(result.current.history).toHaveLength(2)
    expect(result.current.stats.unread).toBe(1)
  })

  it('markAllAsRead marks everything read and persists', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      result.current.addToHistory(note({ id: '1' }))
      result.current.addToHistory(note({ id: '2' }))
    })
    act(() => result.current.markAllAsRead())
    expect(result.current.history.every(i => i.read)).toBe(true)
    expect(result.current.stats.unread).toBe(0)
    const saved = readStored<Array<{ notification: { id: string }; read: boolean }>>(HIST_KEY)
    expect(saved.every((i: any) => i.read)).toBe(true)
  })

  it('removeNotification removes by id', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      result.current.addToHistory(note({ id: 'keep' }))
      result.current.addToHistory(note({ id: 'drop' }))
    })
    act(() => result.current.removeNotification('drop'))
    expect(result.current.history.map(i => i.notification.id)).toEqual(['keep'])
    expect(result.current.stats.total).toBe(1)
  })

  it('clearHistory empties history and removes the storage key', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => result.current.addToHistory(note({ id: 'z' })))
    expect(localStorage.getItem(HIST_KEY)).not.toBeNull()
    act(() => result.current.clearHistory())
    expect(result.current.history).toEqual([])
    expect(result.current.stats.total).toBe(0)
    expect(localStorage.getItem(HIST_KEY)).toBeNull()
  })

  it('stats aggregates total/unread/byCategory/byType/byPriority', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      result.current.addToHistory(note({ id: '1', category: 'info', type: 'task_assigned', priority: 'low' }))
      result.current.addToHistory(note({ id: '2', category: 'warning', type: 'task_assigned', priority: 'high' }))
      result.current.addToHistory(note({ id: '3', category: 'warning', type: 'member_online', priority: 'high' }))
      result.current.addToHistory(note({ id: '4', category: 'error', type: 'system_announcement', priority: 'urgent', read: true }))
    })
    const s = result.current.stats
    expect(s.total).toBe(4)
    expect(s.unread).toBe(3)
    expect(s.byCategory).toEqual({ info: 1, warning: 2, error: 1, success: 0 })
    expect(s.byType).toEqual({ task_assigned: 2, member_online: 1, system_announcement: 1 })
    expect(s.byPriority).toEqual({ low: 1, normal: 0, high: 2, urgent: 1 })
  })

  it('stats buckets missing category under info (locked quirk replicated)', () => {
    const { result } = renderHook(() => useNotificationHistory())
    const n = note({ id: 'nocat' }); delete (n as any).category
    act(() => result.current.addToHistory(n))
    expect(result.current.stats.byCategory.info).toBe(1)
    expect(result.current.stats.byType.task_status_changed).toBe(1)
  })

  it('getUnreadNotifications returns only unread items', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      result.current.addToHistory(note({ id: 'u1' }))
      result.current.addToHistory(note({ id: 'r1', read: true }))
    })
    expect(result.current.getUnreadNotifications().map(i => i.notification.id)).toEqual(['u1'])
  })

  it('getNotificationsByCategory filters by category; no-arg returns all', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      result.current.addToHistory(note({ id: 'i1', category: 'info' }))
      result.current.addToHistory(note({ id: 'e1', category: 'error' }))
    })
    expect(result.current.getNotificationsByCategory('error').map(i => i.notification.id)).toEqual(['e1'])
    expect(result.current.getNotificationsByCategory()).toHaveLength(2)
    expect(result.current.getNotificationsByCategory('success')).toEqual([])
  })

  it('searchNotifications matches title or message case-insensitively', () => {
    const { result } = renderHook(() => useNotificationHistory())
    act(() => {
      result.current.addToHistory(note({ id: 's1', title: 'Deploy DONE', message: 'ok' }))
      result.current.addToHistory(note({ id: 's2', title: 'Other', message: 'failed CI' }))
      result.current.addToHistory(note({ id: 's3', title: 'Other', message: 'nothing' }))
    })
    expect(result.current.searchNotifications('deploy').map(i => i.notification.id)).toEqual(['s1'])
    expect(result.current.searchNotifications('FAILED').map(i => i.notification.id)).toEqual(['s2'])
    expect(result.current.searchNotifications('zzz')).toEqual([])
  })

  it('getNotificationsByDateRange includes items within [start,end] by item timestamp', () => {
    const { result } = renderHook(() => useNotificationHistory())
    const before = Date.now()
    act(() => result.current.addToHistory(note({ id: 'd1' })))
    const after = Date.now()
    expect(result.current.getNotificationsByDateRange(new Date(before), new Date(after)).map(i => i.notification.id)).toEqual(['d1'])
    expect(result.current.getNotificationsByDateRange(new Date(after + 1000), new Date(after + 2000))).toEqual([])
  })

  it('loads persisted history on mount, truncated to maxSize', () => {
    const stored = [1, 2, 3, 4].map(i => ({
      notification: note({ id: `stored${i}` }), read: i % 2 === 0, dismissed: false, timestamp: Date.now() - i,
    }))
    localStorage.setItem(HIST_KEY, JSON.stringify(stored))
    const { result } = renderHook(() => useNotificationHistory(2))
    expect(result.current.history.map(i => i.notification.id)).toEqual(['stored1', 'stored2'])
    expect(result.current.loaded).toBe(true)
  })

  it('corrupt stored history falls back to empty and loaded=true', () => {
    localStorage.setItem(HIST_KEY, '###broken')
    const { result } = renderHook(() => useNotificationHistory())
    expect(result.current.history).toEqual([])
    expect(result.current.loaded).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// useNotificationBatching (fake timers)
// ---------------------------------------------------------------------------
describe('useNotificationBatching', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('starts with batchSize 0', () => {
    const { result } = renderHook(() => useNotificationBatching())
    expect(result.current.batchSize).toBe(0)
  })

  it('accumulates within the delay window and flushes on timer expiry (default delay 2000)', () => {
    const onReady = vi.fn()
    const { result } = renderHook(() => useNotificationBatching())
    const a = note({ id: 'b1' }); const b = note({ id: 'b2' })
    act(() => result.current.addToBatch(a, onReady))
    act(() => result.current.addToBatch(b, onReady))
    expect(result.current.batchSize).toBe(2)
    expect(onReady).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1999) })
    expect(onReady).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(1) })
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onReady.mock.calls[0][0].map((n: any) => n.id)).toEqual(['b1', 'b2'])
    expect(result.current.batchSize).toBe(0)
  })

  it('each addToBatch resets the timer (debounce-like) and custom delay is honoured', () => {
    const onReady = vi.fn()
    const { result } = renderHook(() => useNotificationBatching())
    act(() => result.current.addToBatch(note({ id: 't1' }), onReady, 1000))
    act(() => { vi.advanceTimersByTime(900) })
    act(() => result.current.addToBatch(note({ id: 't2' }), onReady, 1000))
    act(() => { vi.advanceTimersByTime(900) }) // 1800ms since first, 900 since second
    expect(onReady).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(100) })
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onReady.mock.calls[0][0]).toHaveLength(2)
  })

  it('flushBatch delivers immediately and cancels the pending timer (no double delivery)', () => {
    const onReady = vi.fn()
    const { result } = renderHook(() => useNotificationBatching())
    act(() => result.current.addToBatch(note({ id: 'm1' }), onReady, 5000))
    act(() => result.current.addToBatch(note({ id: 'm2' }), onReady, 5000))
    act(() => result.current.flushBatch(onReady))
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onReady.mock.calls[0][0].map((n: any) => n.id)).toEqual(['m1', 'm2'])
    expect(result.current.batchSize).toBe(0)
    act(() => { vi.advanceTimersByTime(10000) })
    expect(onReady).toHaveBeenCalledTimes(1) // timer was cleared / queue empty
  })

  it('flushBatch on an empty queue does not invoke the callback', () => {
    const onReady = vi.fn()
    const { result } = renderHook(() => useNotificationBatching())
    act(() => result.current.flushBatch(onReady))
    expect(onReady).not.toHaveBeenCalled()
    expect(result.current.batchSize).toBe(0)
  })

  it('timer expiry on an empty queue does not invoke the callback', () => {
    const onReady = vi.fn()
    const { result } = renderHook(() => useNotificationBatching())
    act(() => result.current.addToBatch(note({ id: 'e1' }), onReady, 100))
    act(() => { vi.advanceTimersByTime(100) })
    expect(onReady).toHaveBeenCalledTimes(1)
    act(() => { vi.advanceTimersByTime(1000) })
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it('LOCKED QUIRK: no maxBatchSize early-flush in source — queue grows past 5 without flushing', () => {
    const onReady = vi.fn()
    const { result } = renderHook(() => useNotificationBatching())
    // Preference default maxBatchSize=5 exists in useNotificationPreferences,
    // but useNotificationBatching never enforces a size cap (source-verified).
    act(() => {
      for (let i = 0; i < 8; i++) result.current.addToBatch(note({ id: `q${i}` }), onReady, 2000)
    })
    expect(result.current.batchSize).toBe(8)
    expect(onReady).not.toHaveBeenCalled() // no early flush at 5 (or any size)
    act(() => { vi.advanceTimersByTime(2000) })
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(onReady.mock.calls[0][0]).toHaveLength(8)
  })

  it('unmount clears the pending timer', () => {
    const onReady = vi.fn()
    const { result, unmount } = renderHook(() => useNotificationBatching())
    act(() => result.current.addToBatch(note({ id: 'u1' }), onReady, 1000))
    unmount()
    act(() => { vi.advanceTimersByTime(5000) })
    expect(onReady).not.toHaveBeenCalled()
  })
})
