/**
 * Boundary / edge-case regression tests for the A2A lifecycle TaskStore.
 *
 * These complement `task-store-regression.test.ts` (happy paths + transitions)
 * by pinning down the *edges*: missing ids, illegal transitions, listener
 * bookkeeping, persistence round-trips, TTL cleanup and defensive copying.
 *
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  TaskStore,
  TaskStatus,
  TaskNotFoundError,
  IllegalTaskTransitionError,
  type LifecycleTask,
} from '../task-lifecycle-store'

describe('A2A lifecycle TaskStore — boundary cases (T380)', () => {
  let store: TaskStore

  beforeEach(() => {
    store = new TaskStore()
  })

  // -------------------------------------------------------------------
  // Creation edge cases
  // -------------------------------------------------------------------
  describe('create()', () => {
    it('creates a task in PENDING state', () => {
      const task = store.create({ type: 'implementation' })
      expect(task.status).toBe(TaskStatus.PENDING)
      expect(task.type).toBe('implementation')
    })

    it('defaults the payload to an empty object when omitted', () => {
      const task = store.create({ type: 'implementation' })
      expect(task.payload).toEqual({})
    })

    it('keeps an explicitly provided payload', () => {
      const task = store.create({ type: 'testing', payload: { files: 3 } })
      expect(task.payload).toEqual({ files: 3 })
    })

    it('generates a unique id per task', () => {
      const a = store.create({ type: 'implementation' })
      const b = store.create({ type: 'implementation' })
      expect(a.id).not.toBe(b.id)
    })

    it('sets createdAt to a plausible timestamp', () => {
      const before = Date.now()
      const task = store.create({ type: 'implementation' })
      expect(task.createdAt).toBeGreaterThanOrEqual(before)
      expect(task.createdAt).toBeLessThanOrEqual(Date.now())
    })

    it('does not set startedAt / completedAt / result / error initially', () => {
      const task = store.create({ type: 'implementation' })
      expect(task.startedAt).toBeUndefined()
      expect(task.completedAt).toBeUndefined()
      expect(task.result).toBeUndefined()
      expect(task.error).toBeUndefined()
    })

    it('increments size', () => {
      expect(store.size).toBe(0)
      store.create({ type: 'implementation' })
      store.create({ type: 'testing' })
      expect(store.size).toBe(2)
    })
  })

  // -------------------------------------------------------------------
  // Lookup edge cases
  // -------------------------------------------------------------------
  describe('get()', () => {
    it('returns undefined for an unknown id', () => {
      expect(store.get('nope')).toBeUndefined()
    })

    it('returns undefined after the task was deleted', () => {
      const task = store.create({ type: 'implementation' })
      store.delete(task.id)
      expect(store.get(task.id)).toBeUndefined()
    })

    it('returns a copy — mutating it must not affect the store', () => {
      const task = store.create({ type: 'implementation' })
      const fetched = store.get(task.id)!
      fetched.status = TaskStatus.COMPLETED
      fetched.type = 'mutated'

      const again = store.get(task.id)!
      expect(again.status).toBe(TaskStatus.PENDING)
      expect(again.type).toBe('implementation')
    })
  })

  describe('getAll()', () => {
    it('returns an empty array on a fresh store', () => {
      expect(store.getAll()).toEqual([])
    })

    it('returns one entry per task', () => {
      store.create({ type: 'a' })
      store.create({ type: 'b' })
      store.create({ type: 'c' })
      expect(store.getAll()).toHaveLength(3)
    })

    it('returns copies, so mutating the array does not affect the store', () => {
      store.create({ type: 'a' })
      const all = store.getAll()
      all[0].status = TaskStatus.FAILED
      all.pop()

      expect(store.getAll()).toHaveLength(1)
      expect(store.getAll()[0].status).toBe(TaskStatus.PENDING)
    })
  })

  describe('getByStatus()', () => {
    it('returns an empty array when nothing matches', () => {
      store.create({ type: 'a' })
      expect(store.getByStatus(TaskStatus.RUNNING)).toEqual([])
    })

    it('filters by status', () => {
      const running = store.create({ type: 'a' })
      store.create({ type: 'b' })
      store.start(running.id)

      const list = store.getByStatus(TaskStatus.RUNNING)
      expect(list).toHaveLength(1)
      expect(list[0].id).toBe(running.id)
    })

    it('separates PENDING from RUNNING', () => {
      const a = store.create({ type: 'a' })
      const b = store.create({ type: 'b' })
      store.start(b.id)

      expect(store.getByStatus(TaskStatus.PENDING).map(t => t.id)).toEqual([a.id])
      expect(store.getByStatus(TaskStatus.RUNNING).map(t => t.id)).toEqual([b.id])
    })
  })

  describe('delete()', () => {
    it('returns false for an unknown id', () => {
      expect(store.delete('missing')).toBe(false)
    })

    it('returns true and removes the task', () => {
      const task = store.create({ type: 'a' })
      expect(store.delete(task.id)).toBe(true)
      expect(store.size).toBe(0)
    })

    it('returns false when deleting the same id twice', () => {
      const task = store.create({ type: 'a' })
      store.delete(task.id)
      expect(store.delete(task.id)).toBe(false)
    })
  })

  // -------------------------------------------------------------------
  // Transition guards
  // -------------------------------------------------------------------
  describe('start()', () => {
    it('throws TaskNotFoundError for an unknown id', () => {
      expect(() => store.start('missing')).toThrow(TaskNotFoundError)
    })

    it('throws when the task is already running', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      expect(() => store.start(task.id)).toThrow(IllegalTaskTransitionError)
    })

    it('throws when the task is already completed', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.complete(task.id)
      expect(() => store.start(task.id)).toThrow(IllegalTaskTransitionError)
    })

    it('throws when the task already failed', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.fail(task.id, 'boom')
      expect(() => store.start(task.id)).toThrow(IllegalTaskTransitionError)
    })

    it('records startedAt', () => {
      const task = store.create({ type: 'a' })
      const started = store.start(task.id)
      expect(started.startedAt).toBeGreaterThanOrEqual(started.createdAt)
    })
  })

  describe('complete()', () => {
    it('throws TaskNotFoundError for an unknown id', () => {
      expect(() => store.complete('missing')).toThrow(TaskNotFoundError)
    })

    it('throws when the task is still pending', () => {
      const task = store.create({ type: 'a' })
      expect(() => store.complete(task.id)).toThrow(IllegalTaskTransitionError)
    })

    it('throws when the task already completed', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.complete(task.id)
      expect(() => store.complete(task.id)).toThrow(IllegalTaskTransitionError)
    })

    it('throws when the task failed', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.fail(task.id, 'boom')
      expect(() => store.complete(task.id)).toThrow(IllegalTaskTransitionError)
    })

    it('stores the result and sets completedAt', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      const done = store.complete(task.id, { output: 42 })

      expect(done.result).toEqual({ output: 42 })
      expect(done.completedAt).toBeGreaterThanOrEqual(done.startedAt!)
    })

    it('allows completing without a result', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      expect(store.complete(task.id).result).toBeUndefined()
    })
  })

  describe('fail()', () => {
    it('throws TaskNotFoundError for an unknown id', () => {
      expect(() => store.fail('missing', 'boom')).toThrow(TaskNotFoundError)
    })

    it('throws when the task is still pending', () => {
      const task = store.create({ type: 'a' })
      expect(() => store.fail(task.id, 'boom')).toThrow(IllegalTaskTransitionError)
    })

    it('throws when the task already failed', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.fail(task.id, 'boom')
      expect(() => store.fail(task.id, 'boom')).toThrow(IllegalTaskTransitionError)
    })

    it('stores a string error as-is', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      expect(store.fail(task.id, 'boom').error).toBe('boom')
    })

    it('stores an Error object as its message', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      expect(store.fail(task.id, new Error('kaboom')).error).toBe('kaboom')
    })

    it('sets completedAt on failure too', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      const failed = store.fail(task.id, 'boom')
      expect(failed.completedAt).toBeGreaterThanOrEqual(failed.startedAt!)
    })
  })

  describe('error messages', () => {
    it('names the missing task id', () => {
      expect(() => store.start('abc')).toThrow(/abc/)
    })

    it('reports both sides of an illegal transition', () => {
      const task = store.create({ type: 'a' })
      expect(() => store.complete(task.id)).toThrow(
        /pending.*completed|pending -> completed/i
      )
    })

    it('uses distinct error names', () => {
      expect(new TaskNotFoundError('x').name).toBe('TaskNotFoundError')
      expect(
        new IllegalTaskTransitionError(TaskStatus.PENDING, TaskStatus.COMPLETED).name
      ).toBe('IllegalTaskTransitionError')
    })
  })

  // -------------------------------------------------------------------
  // Listeners
  // -------------------------------------------------------------------
  describe('listeners', () => {
    it('reports a zero listener count initially', () => {
      expect(store.listenerCount).toBe(0)
    })

    it('notifies on start / complete', () => {
      const seen: TaskStatus[] = []
      store.onStatusChange(t => seen.push(t.status))

      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.complete(task.id)

      expect(seen).toEqual([TaskStatus.RUNNING, TaskStatus.COMPLETED])
    })

    it('notifies on failure', () => {
      const seen: TaskStatus[] = []
      store.onStatusChange(t => seen.push(t.status))

      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.fail(task.id, 'boom')

      expect(seen).toEqual([TaskStatus.RUNNING, TaskStatus.FAILED])
    })

    it('does not notify on create', () => {
      const spy = vi.fn()
      store.onStatusChange(spy)
      store.create({ type: 'a' })
      expect(spy).not.toHaveBeenCalled()
    })

    it('does not notify on delete', () => {
      const spy = vi.fn()
      store.onStatusChange(spy)
      const task = store.create({ type: 'a' })
      store.delete(task.id)
      expect(spy).not.toHaveBeenCalled()
    })

    it('stops notifying after removeListener', () => {
      const spy = vi.fn()
      const listener = store.onStatusChange(spy)
      store.removeListener(listener)

      const task = store.create({ type: 'a' })
      store.start(task.id)
      expect(spy).not.toHaveBeenCalled()
    })

    it('returns true when removing a registered listener', () => {
      const listener = store.onStatusChange(() => {})
      expect(store.removeListener(listener)).toBe(true)
    })

    it('returns false when removing an unknown listener', () => {
      expect(store.removeListener(() => {})).toBe(false)
    })

    it('registers the same function only once', () => {
      const spy = vi.fn()
      store.onStatusChange(spy)
      store.onStatusChange(spy)
      expect(store.listenerCount).toBe(1)
    })

    it('removeAllListeners clears every listener', () => {
      store.onStatusChange(() => {})
      store.onStatusChange(() => {})
      store.removeAllListeners()
      expect(store.listenerCount).toBe(0)
    })

    it('a throwing listener does not break the store', () => {
      const good = vi.fn()
      store.onStatusChange(() => {
        throw new Error('listener exploded')
      })
      store.onStatusChange(good)

      const task = store.create({ type: 'a' })
      expect(() => store.start(task.id)).not.toThrow()
      expect(good).toHaveBeenCalledTimes(1)
    })

    it('a listener may remove itself during the callback', () => {
      let calls = 0
      const listener = store.onStatusChange(() => {
        calls++
        store.removeListener(listener)
      })

      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.complete(task.id)

      expect(calls).toBe(1)
    })

    it('passes a copy of the task to the listener', () => {
      let received: LifecycleTask | undefined
      store.onStatusChange(t => {
        received = t
        t.status = TaskStatus.FAILED
      })

      const task = store.create({ type: 'a' })
      store.start(task.id)

      // The listener received a *copy*: mutating it did not corrupt the store.
      expect(store.get(task.id)!.status).toBe(TaskStatus.RUNNING)
      expect(received).not.toBe(store.get(task.id))
    })

    it('supports multiple listeners', () => {
      const a = vi.fn()
      const b = vi.fn()
      store.onStatusChange(a)
      store.onStatusChange(b)

      const task = store.create({ type: 'a' })
      store.start(task.id)

      expect(a).toHaveBeenCalledTimes(1)
      expect(b).toHaveBeenCalledTimes(1)
    })
  })

  // -------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------
  describe('exportTasks() / importTasks()', () => {
    it('exports an empty array for a fresh store', () => {
      expect(store.exportTasks()).toEqual([])
    })

    it('round-trips every task', () => {
      const a = store.create({ type: 'a', payload: { x: 1 } })
      const b = store.create({ type: 'b' })
      store.start(a.id)
      store.start(b.id)
      store.complete(a.id, 'done-a')
      store.complete(b.id, 'done-b')

      const exported = store.exportTasks()
      const target = new TaskStore()
      expect(target.importTasks(exported)).toBe(2)
      expect(target.size).toBe(2)
      expect(target.get(a.id)!.status).toBe(TaskStatus.COMPLETED)
      expect(target.get(a.id)!.result).toBe('done-a')
      expect(target.get(b.id)!.result).toBe('done-b')
    })

    it('does not create duplicates when the same export is imported twice', () => {
      const task = store.create({ type: 'a' })
      const exported = store.exportTasks()

      const target = new TaskStore()
      target.importTasks(exported)
      target.importTasks(exported)

      expect(target.size).toBe(1)
      expect(target.get(task.id)).toBeDefined()
    })

    it('imports into a store that already holds other tasks', () => {
      const existing = store.create({ type: 'existing' })
      const other = new TaskStore()
      const incoming = other.create({ type: 'incoming' })

      store.importTasks(other.exportTasks())

      expect(store.size).toBe(2)
      expect(store.get(existing.id)).toBeDefined()
      expect(store.get(incoming.id)).toBeDefined()
    })

    it('skips malformed entries without throwing', () => {
      const bad = [null, undefined, { noId: true }] as unknown as LifecycleTask[]
      expect(() => store.importTasks(bad)).not.toThrow()
      expect(store.size).toBe(0)
    })

    it('imports zero tasks from an empty array', () => {
      expect(store.importTasks([])).toBe(0)
    })

    it('exported tasks are JSON serialisable', () => {
      store.create({ type: 'a', payload: { nested: { deep: true } } })
      const json = JSON.stringify(store.exportTasks())
      expect(() => JSON.parse(json)).not.toThrow()
    })
  })

  // -------------------------------------------------------------------
  // TTL cleanup
  // -------------------------------------------------------------------
  describe('cleanupCompleted()', () => {
    const makeCompleted = (ageMs: number): string => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      const done = store.complete(task.id)
      done.completedAt = Date.now() - ageMs
      // Re-write the mutated copy back into the store.
      store.importTasks([done])
      return task.id
    }

    it('returns 0 for a negative ttl', () => {
      makeCompleted(10_000)
      expect(store.cleanupCompleted(-1)).toBe(0)
      expect(store.size).toBe(1)
    })

    it('returns 0 for a non-finite ttl', () => {
      makeCompleted(10_000)
      expect(store.cleanupCompleted(Number.NaN)).toBe(0)
      expect(store.cleanupCompleted(Number.POSITIVE_INFINITY)).toBe(0)
      expect(store.size).toBe(1)
    })

    it('does not remove pending tasks', () => {
      store.create({ type: 'a' })
      expect(store.cleanupCompleted(0)).toBe(0)
      expect(store.size).toBe(1)
    })

    it('does not remove running tasks', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      expect(store.cleanupCompleted(0)).toBe(0)
      expect(store.size).toBe(1)
    })

    it('does not remove failed tasks', () => {
      const task = store.create({ type: 'a' })
      store.start(task.id)
      store.fail(task.id, 'boom')
      expect(store.cleanupCompleted(0)).toBe(0)
      expect(store.size).toBe(1)
    })

    it('removes completed tasks older than the ttl', () => {
      const id = makeCompleted(60_000)
      expect(store.cleanupCompleted(1_000)).toBe(1)
      expect(store.get(id)).toBeUndefined()
    })

    it('keeps completed tasks younger than the ttl', () => {
      makeCompleted(100)
      expect(store.cleanupCompleted(60_000)).toBe(0)
      expect(store.size).toBe(1)
    })

    it('removes everything eligible with ttl 0', () => {
      makeCompleted(0)
      makeCompleted(5)
      expect(store.cleanupCompleted(0)).toBe(2)
      expect(store.size).toBe(0)
    })

    it('counts only the removed tasks', () => {
      makeCompleted(60_000)
      makeCompleted(10)
      expect(store.cleanupCompleted(1_000)).toBe(1)
      expect(store.size).toBe(1)
    })
  })

  describe('clear()', () => {
    it('removes every task', () => {
      store.create({ type: 'a' })
      store.create({ type: 'b' })
      store.clear()
      expect(store.size).toBe(0)
      expect(store.getAll()).toEqual([])
    })

    it('keeps the listeners registered', () => {
      store.onStatusChange(() => {})
      store.clear()
      expect(store.listenerCount).toBe(1)
    })
  })
})
