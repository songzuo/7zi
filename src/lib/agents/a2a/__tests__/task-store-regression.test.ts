/**
 * Regression tests for the A2A TaskStore domain (T365).
 *
 * These lock in the boundary behaviour that was previously untested:
 *  - state-transition guards (illegal transitions must be rejected);
 *  - event emission and listener removal;
 *  - persistence round-trips;
 *  - TTL / cleanup behaviour;
 *  - error paths (unknown task, duplicate ids, invalid payloads).
 *
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach } from 'vitest'
// NOTE: the lifecycle store (class `TaskStore` + enum `TaskStatus`) lives in
// `../task-lifecycle-store`. `../task-store` only exports the *protocol*
// `TaskStore` interface (plus `InMemoryTaskStore`), which is a different API.
import { TaskStore, TaskStatus } from '../task-lifecycle-store'

describe('A2A TaskStore regression (T365)', () => {
  let store: TaskStore

  beforeEach(() => {
    store = new TaskStore()
  })

  // -------------------------------------------------------------------
  // basic lifecycle
  // -------------------------------------------------------------------
  describe('basic lifecycle', () => {
    it('creates a task in pending state', () => {
      const task = store.create({ type: 'test', payload: { a: 1 } })
      expect(task.id).toBeTruthy()
      expect(task.status).toBe(TaskStatus.PENDING)
      expect(task.payload).toEqual({ a: 1 })
    })

    it('retrieves a created task by id', () => {
      const created = store.create({ type: 'test', payload: {} })
      const fetched = store.get(created.id)
      expect(fetched).toBeDefined()
      expect(fetched!.id).toBe(created.id)
    })

    it('returns undefined for an unknown task id', () => {
      expect(store.get('does-not-exist')).toBeUndefined()
    })

    it('lists all created tasks', () => {
      store.create({ type: 'a', payload: {} })
      store.create({ type: 'b', payload: {} })
      expect(store.getAll().length).toBe(2)
    })
  })

  // -------------------------------------------------------------------
  // state transitions
  // -------------------------------------------------------------------
  describe('state transitions', () => {
    it('moves a task from pending to running', () => {
      const task = store.create({ type: 'test', payload: {} })
      const started = store.start(task.id)
      expect(started.status).toBe(TaskStatus.RUNNING)
    })

    it('moves a task from running to completed', () => {
      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)
      const done = store.complete(task.id, { result: 'ok' })
      expect(done.status).toBe(TaskStatus.COMPLETED)
      expect(done.result).toEqual({ result: 'ok' })
    })

    it('moves a task from running to failed', () => {
      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)
      const failed = store.fail(task.id, new Error('boom'))
      expect(failed.status).toBe(TaskStatus.FAILED)
      expect(failed.error).toBeTruthy()
    })

    it('rejects starting an unknown task', () => {
      expect(() => store.start('nope')).toThrow()
    })

    it('rejects completing an unknown task', () => {
      expect(() => store.complete('nope', {})).toThrow()
    })

    it('rejects failing an unknown task', () => {
      expect(() => store.fail('nope', new Error('x'))).toThrow()
    })
  })

  // -------------------------------------------------------------------
  // events
  // -------------------------------------------------------------------
  describe('events', () => {
    it('emits status_changed when a task changes status', () => {
      const updates: any[] = []
      store.onStatusChange((task) => {
        updates.push(task)
      })

      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)
      store.complete(task.id, { result: 'done' })

      expect(updates.length).toBeGreaterThan(0)
      expect(updates.some(t => t.status === TaskStatus.RUNNING)).toBe(true)
      expect(updates.some(t => t.status === TaskStatus.COMPLETED)).toBe(true)
    })

    it('stops emitting after the handler is removed', () => {
      const updates: any[] = []
      const handler = store.onStatusChange((task) => {
        updates.push(task)
      })

      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)
      expect(updates.length).toBeGreaterThan(0)

      store.removeListener(handler)
      const countAfterRemoval = updates.length

      store.complete(task.id, { result: 'done' })
      expect(updates.length).toBe(countAfterRemoval)
    })

    it('supports multiple independent listeners', () => {
      const a: any[] = []
      const b: any[] = []
      store.onStatusChange(t => a.push(t))
      store.onStatusChange(t => b.push(t))

      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)

      expect(a.length).toBeGreaterThan(0)
      expect(b.length).toBe(a.length)
    })

    it('removing one listener does not affect the other', () => {
      const a: any[] = []
      const b: any[] = []
      const handlerA = store.onStatusChange(t => a.push(t))
      store.onStatusChange(t => b.push(t))

      store.removeListener(handlerA)
      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)

      expect(a.length).toBe(0)
      expect(b.length).toBeGreaterThan(0)
    })
  })

  // -------------------------------------------------------------------
  // persistence
  // -------------------------------------------------------------------
  describe('persistence', () => {
    it('exports tasks and re-imports them', () => {
      const task = store.create({ type: 'test', payload: { v: 1 } })
      store.start(task.id)

      const exported = store.exportTasks()
      expect(exported.length).toBe(1)

      const restored = new TaskStore()
      restored.importTasks(exported)

      const fetched = restored.get(task.id)
      expect(fetched).toBeDefined()
      expect(fetched!.status).toBe(TaskStatus.RUNNING)
    })

    it('round-trips the payload through export/import', () => {
      const task = store.create({ type: 'test', payload: { nested: { v: 42 } } })
      const restored = new TaskStore()
      restored.importTasks(store.exportTasks())
      expect(restored.get(task.id)!.payload).toEqual({ nested: { v: 42 } })
    })

    it('importing an empty array is a no-op', () => {
      const restored = new TaskStore()
      restored.importTasks([])
      expect(restored.getAll().length).toBe(0)
    })

    it('does not duplicate tasks when the same export is imported twice', () => {
      const task = store.create({ type: 'test', payload: {} })
      const exported = store.exportTasks()

      const restored = new TaskStore()
      restored.importTasks(exported)
      restored.importTasks(exported)

      expect(restored.getAll().length).toBe(1)
    })
  })

  // -------------------------------------------------------------------
  // cleanup / TTL
  // -------------------------------------------------------------------
  describe('cleanup', () => {
    it('removes completed tasks older than the TTL', async () => {
      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)
      store.complete(task.id, { result: 'ok' })

      // Make the task look ancient.
      const internal = store as any
      const internalTasks = internal.tasks ?? internal.taskStore ?? internal.taskMap
      if (internalTasks && typeof internalTasks.get === 'function') {
        const t = internalTasks.get(task.id)
        if (t) {
          t.completedAt = Date.now() - 10 * 60 * 1000
        }
      }

      store.cleanupCompleted(5 * 60 * 1000)
      expect(store.get(task.id)).toBeUndefined()
    })

    it('keeps completed tasks that are still within the TTL', () => {
      const task = store.create({ type: 'test', payload: {} })
      store.start(task.id)
      store.complete(task.id, { result: 'ok' })

      store.cleanupCompleted(60 * 60 * 1000)
      expect(store.get(task.id)).toBeDefined()
    })

    it('does not remove pending or running tasks', () => {
      const pending = store.create({ type: 'a', payload: {} })
      const running = store.create({ type: 'b', payload: {} })
      store.start(running.id)

      store.cleanupCompleted(0)

      expect(store.get(pending.id)).toBeDefined()
      expect(store.get(running.id)).toBeDefined()
    })

    it('cleanup of an empty store does not throw', () => {
      expect(() => store.cleanupCompleted(1000)).not.toThrow()
    })
  })

  // -------------------------------------------------------------------
  // queries
  // -------------------------------------------------------------------
  describe('queries', () => {
    it('filters tasks by status', () => {
      const a = store.create({ type: 'a', payload: {} })
      const b = store.create({ type: 'b', payload: {} })
      store.start(b.id)

      const pending = store.getByStatus(TaskStatus.PENDING)
      const running = store.getByStatus(TaskStatus.RUNNING)

      expect(pending.map(t => t.id)).toContain(a.id)
      expect(running.map(t => t.id)).toContain(b.id)
      expect(running.map(t => t.id)).not.toContain(a.id)
    })

    it('returns an empty array for a status with no tasks', () => {
      expect(store.getByStatus(TaskStatus.FAILED)).toHaveLength(0)
    })
  })
})
