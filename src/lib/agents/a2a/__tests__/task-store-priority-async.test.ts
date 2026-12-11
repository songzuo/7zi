/**
 * Coverage tests for the priority-aware / async-status API of InMemoryTaskStore.
 *
 * These methods (updateTaskPriority, getTasksByPriority, getHighestPriorityTasks,
 * markTaskCompleted, getAsyncTaskStatus, updateAsyncTaskProgress) had no tests in
 * this domain, and deleteTask used to leave stale entries in the auxiliary
 * indexes (taskWithPriority / asyncTaskStatus).
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { InMemoryTaskStore } from '../task-store'

describe('InMemoryTaskStore - priority & async status API', () => {
  let store: InMemoryTaskStore

  beforeEach(() => {
    store = new InMemoryTaskStore()
  })

  describe('updateTaskPriority', () => {
    it('should update the priority of an existing task', () => {
      const task = store.createTaskWithPriority('ctx-1', undefined, 'normal')

      const updated = store.updateTaskPriority(task.id, 'critical')

      expect(updated?.priority).toBe('critical')
      expect(store.getTasksByPriority('critical')).toHaveLength(1)
    })

    it('should return undefined for an unknown task id', () => {
      expect(store.updateTaskPriority('missing-id', 'high')).toBeUndefined()
    })
  })

  describe('getTasksByPriority', () => {
    it('should only return tasks with the requested priority', () => {
      const a = store.createTaskWithPriority('ctx-1', undefined, 'critical')
      store.createTaskWithPriority('ctx-1', undefined, 'low')
      store.createTaskWithPriority('ctx-1', undefined, 'critical')

      const result = store.getTasksByPriority('critical')

      expect(result).toHaveLength(2)
      expect(result.map(t => t.id)).toContain(a.id)
    })

    it('should return an empty array when no task has the priority', () => {
      store.createTaskWithPriority('ctx-1', undefined, 'normal')

      expect(store.getTasksByPriority('high')).toEqual([])
    })
  })

  describe('getHighestPriorityTasks', () => {
    it('should sort critical first and then by creation time', () => {
      const low = store.createTaskWithPriority('ctx-1', undefined, 'low')
      const normal = store.createTaskWithPriority('ctx-1', undefined, 'normal')
      const critical = store.createTaskWithPriority('ctx-1', undefined, 'critical')

      const result = store.getHighestPriorityTasks(10)

      expect(result.map(t => t.id)).toEqual([critical.id, normal.id, low.id])
    })

    it('should exclude terminal-state tasks', () => {
      const completed = store.createTaskWithPriority('ctx-1', undefined, 'critical')
      store.markTaskCompleted(completed.id)
      const working = store.createTaskWithPriority('ctx-1', undefined, 'normal')

      const result = store.getHighestPriorityTasks(10)

      expect(result.map(t => t.id)).toEqual([working.id])
    })

    it('should respect the limit parameter', () => {
      store.createTaskWithPriority('ctx-1', undefined, 'critical')
      store.createTaskWithPriority('ctx-1', undefined, 'high')
      store.createTaskWithPriority('ctx-1', undefined, 'normal')

      expect(store.getHighestPriorityTasks(2)).toHaveLength(2)
    })

    it('should default the limit to 10', () => {
      for (let i = 0; i < 15; i++) {
        store.createTaskWithPriority('ctx-1', undefined, 'normal')
      }

      expect(store.getHighestPriorityTasks()).toHaveLength(10)
    })
  })

  describe('markTaskCompleted', () => {
    it('should set the completed state and the completedAt timestamp', () => {
      const task = store.createTask('ctx-1')

      const result = store.markTaskCompleted(task.id)

      expect(result?.status.state).toBe('completed')
      expect(result?.completedAt).toBeDefined()
      expect(store.getTask(task.id)?.status.state).toBe('completed')
    })

    it('should mark the async status as completed with 100% progress', () => {
      const task = store.createTask('ctx-1')

      store.markTaskCompleted(task.id)

      const status = store.getAsyncTaskStatus(task.id)
      expect(status?.state).toBe('completed')
      expect(status?.progress).toBe(100)
    })

    it('should return undefined for an unknown task id', () => {
      expect(store.markTaskCompleted('missing-id')).toBeUndefined()
    })

    it('should use the injected clock for the completion timestamp', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)
      const task = clockStore.createTask('ctx-1')

      const result = clockStore.markTaskCompleted(task.id)

      expect(result?.completedAt).toBe(new Date(baseTime).toISOString())
    })
  })

  describe('getAsyncTaskStatus / updateAsyncTaskProgress', () => {
    it('should return the initial async status of a new task', () => {
      const task = store.createTask('ctx-1')

      const status = store.getAsyncTaskStatus(task.id)

      expect(status?.state).toBe('submitted')
      expect(status?.progress).toBe(0)
    })

    it('should update the progress and the current step', () => {
      const task = store.createTask('ctx-1')

      const updated = store.updateAsyncTaskProgress(task.id, 42, 'step-3')

      expect(updated).toBe(true)
      const status = store.getAsyncTaskStatus(task.id)
      expect(status?.progress).toBe(42)
      expect(status?.currentStep).toBe('step-3')
    })

    it('should keep the previous currentStep when none is provided', () => {
      const task = store.createTask('ctx-1')
      store.updateAsyncTaskProgress(task.id, 10, 'step-1')

      store.updateAsyncTaskProgress(task.id, 20)

      expect(store.getAsyncTaskStatus(task.id)?.currentStep).toBe('step-1')
    })

    it('should return false for an unknown task id', () => {
      expect(store.updateAsyncTaskProgress('missing-id', 10)).toBe(false)
    })

    it('should return undefined for an unknown task id', () => {
      expect(store.getAsyncTaskStatus('missing-id')).toBeUndefined()
    })
  })

  describe('deleteTask cleanup of auxiliary indexes', () => {
    it('should remove the task from the priority index', () => {
      const task = store.createTaskWithPriority('ctx-1', undefined, 'critical')

      store.deleteTask(task.id)

      expect(store.getTasksByPriority('critical')).toEqual([])
      expect(store.getHighestPriorityTasks(10)).toEqual([])
    })

    it('should remove the async status of the deleted task', () => {
      const task = store.createTask('ctx-1')

      store.deleteTask(task.id)

      expect(store.getAsyncTaskStatus(task.id)).toBeUndefined()
    })

    it('should also clean the auxiliary indexes when a task is removed by cleanupOldTasks', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)
      const task = clockStore.createTaskWithPriority('ctx-1', undefined, 'critical')
      clockStore.updateTaskStatus(task.id, {
        state: 'completed',
        timestamp: new Date(baseTime - 10_000).toISOString(),
      })

      const cleaned = clockStore.cleanupOldTasks(1000)

      expect(cleaned).toBe(1)
      expect(clockStore.getTasksByPriority('critical')).toEqual([])
      expect(clockStore.getAsyncTaskStatus(task.id)).toBeUndefined()
    })
  })

  describe('injected clock', () => {
    it('should use the injected clock for the creation timestamp', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)

      const task = clockStore.createTask('ctx-1')

      // Task has no createdAt field; creation time is status.timestamp.
      expect(task.status.timestamp).toBe(new Date(baseTime).toISOString())
    })

    it('should keep a task exactly at the maxAge boundary (strictly older is required)', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)
      const task = clockStore.createTask('ctx-1')
      clockStore.updateTaskStatus(task.id, {
        state: 'completed',
        timestamp: new Date(baseTime - 1000).toISOString(),
      })

      // age === maxAge is not "strictly older than maxAge" -> kept
      expect(clockStore.cleanupOldTasks(1000)).toBe(0)
      expect(clockStore.listTasks({}).totalSize).toBe(1)
    })

    it('should clean a task that is strictly older than maxAge', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)
      const task = clockStore.createTask('ctx-1')
      clockStore.updateTaskStatus(task.id, {
        state: 'completed',
        timestamp: new Date(baseTime - 1001).toISOString(),
      })

      expect(clockStore.cleanupOldTasks(1000)).toBe(1)
    })

    it('should keep a task that is younger than maxAge', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)
      const task = clockStore.createTask('ctx-1')
      clockStore.updateTaskStatus(task.id, {
        state: 'completed',
        timestamp: new Date(baseTime - 999).toISOString(),
      })

      expect(clockStore.cleanupOldTasks(1000)).toBe(0)
    })

    it('should clean all terminal tasks when maxAge is 0', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)
      const task = clockStore.createTask('ctx-1')
      clockStore.updateTaskStatus(task.id, {
        state: 'completed',
        timestamp: new Date(baseTime).toISOString(),
      })

      expect(clockStore.cleanupOldTasks(0)).toBe(1)
    })

    it('should not clean anything when maxAge is negative', () => {
      const baseTime = 1_700_000_000_000
      const clockStore = new InMemoryTaskStore(() => baseTime)
      const task = clockStore.createTask('ctx-1')
      clockStore.updateTaskStatus(task.id, {
        state: 'completed',
        timestamp: new Date(baseTime - 100_000).toISOString(),
      })

      expect(clockStore.cleanupOldTasks(-1)).toBe(0)
      expect(clockStore.listTasks({}).totalSize).toBe(1)
    })
  })
})
