/**
 * Tests for scheduler task model (TaskQueue / createTask / PRIORITY_WEIGHTS)
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  TaskQueue,
  createTask,
  PRIORITY_WEIGHTS,
  type Task,
  type TaskPriority,
} from '../task-model'

const NOW = 1_700_000_000_000

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 't1',
  type: 'implementation',
  priority: 'medium',
  requiredCapabilities: [],
  estimatedDuration: 30,
  dependencies: [],
  status: 'pending',
  createdAt: NOW,
  title: 'Task one',
  ...overrides,
})

describe('task-model / PRIORITY_WEIGHTS', () => {
  it('exposes monotonically increasing weights for each priority', () => {
    expect(PRIORITY_WEIGHTS.low).toBe(1)
    expect(PRIORITY_WEIGHTS.medium).toBe(2)
    expect(PRIORITY_WEIGHTS.high).toBe(3)
    expect(PRIORITY_WEIGHTS.urgent).toBe(4)
    expect(PRIORITY_WEIGHTS.urgent).toBeGreaterThan(PRIORITY_WEIGHTS.low)
  })
})

describe('task-model / createTask', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('fills in default values for a minimal task', () => {
    const task = createTask({ id: 'x1', type: 'testing', title: 'Write tests' })
    expect(task.priority).toBe('medium')
    expect(task.requiredCapabilities).toEqual([])
    expect(task.estimatedDuration).toBe(30)
    expect(task.dependencies).toEqual([])
    expect(task.status).toBe('pending')
    expect(task.createdAt).toBe(NOW)
  })

  it('keeps explicitly provided fields', () => {
    const task = createTask({
      id: 'x2',
      type: 'devops',
      title: 'Deploy',
      priority: 'urgent',
      estimatedDuration: 120,
      requiredCapabilities: ['docker'],
      dependencies: ['x1'],
      deadline: NOW + 1000,
      description: 'desc',
      createdBy: 'user-1',
      metadata: { a: 1 },
    })
    expect(task.priority).toBe('urgent')
    expect(task.estimatedDuration).toBe(120)
    expect(task.requiredCapabilities).toEqual(['docker'])
    expect(task.dependencies).toEqual(['x1'])
    expect(task.deadline).toBe(NOW + 1000)
    expect(task.createdBy).toBe('user-1')
    expect(task.metadata).toEqual({ a: 1 })
  })
})

describe('task-model / TaskQueue', () => {
  let queue: TaskQueue

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    queue = new TaskQueue()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stores a task and exposes it by id', () => {
    const task = makeTask({ id: 'a' })
    queue.addTask(task)
    expect(queue.getTask('a')).toBe(task)
    expect(queue.getTask('missing')).toBeUndefined()
  })

  it('only enqueues pending tasks into the pending queue', () => {
    queue.addTask(makeTask({ id: 'p1' }))
    queue.addTask(makeTask({ id: 'p2', status: 'in_progress' }))
    expect(queue.getPendingTasks().map(t => t.id)).toEqual(['p1'])
  })

  it('sorts pending tasks by priority, then deadline, then creation time', () => {
    queue.addTask(makeTask({ id: 'low', priority: 'low', createdAt: NOW }))
    queue.addTask(
      makeTask({ id: 'urgent-late', priority: 'urgent', createdAt: NOW + 10 })
    )
    queue.addTask(
      makeTask({ id: 'urgent-early', priority: 'urgent', createdAt: NOW, deadline: NOW + 50 })
    )
    queue.addTask(
      makeTask({ id: 'high', priority: 'high', createdAt: NOW, deadline: NOW + 10 })
    )

    expect(queue.getPendingTasks().map(t => t.id)).toEqual([
      'urgent-early',
      'urgent-late',
      'high',
      'low',
    ])
  })

  it('sets startedAt only once when moving to in_progress', () => {
    queue.addTask(makeTask({ id: 'ip' }))
    queue.updateTaskStatus('ip', 'in_progress')
    const startedAt = queue.getTask('ip')!.startedAt
    expect(startedAt).toBe(NOW)

    vi.setSystemTime(NOW + 5000)
    queue.updateTaskStatus('ip', 'in_progress')
    expect(queue.getTask('ip')!.startedAt).toBe(startedAt)
  })

  it('records assignedAgent and removes the task from the pending queue', () => {
    queue.addTask(makeTask({ id: 'as' }))
    queue.updateTaskStatus('as', 'assigned', 'agent-1')
    expect(queue.getTask('as')!.assignedAgent).toBe('agent-1')
    expect(queue.getTask('as')!.status).toBe('assigned')
    expect(queue.getPendingTasks()).toHaveLength(0)
  })

  it('stamps completedAt for terminal statuses and clears pending', () => {
    queue.addTask(makeTask({ id: 'c' }))
    queue.updateTaskStatus('c', 'completed', 'agent-1')
    expect(queue.getTask('c')!.completedAt).toBe(NOW)
    expect(queue.getPendingTasks()).toHaveLength(0)
  })

  it('ignores status updates for unknown task ids', () => {
    expect(() => queue.updateTaskStatus('nope', 'completed')).not.toThrow()
  })

  it('getAgentTasks excludes completed and failed tasks but keeps cancelled', () => {
    queue.addTask(makeTask({ id: 'g1' }))
    queue.addTask(makeTask({ id: 'g2' }))
    queue.addTask(makeTask({ id: 'g3' }))
    queue.addTask(makeTask({ id: 'g4' }))
    queue.updateTaskStatus('g1', 'in_progress', 'agent-x')
    queue.updateTaskStatus('g2', 'completed', 'agent-x')
    queue.updateTaskStatus('g3', 'failed', 'agent-x')
    queue.updateTaskStatus('g4', 'cancelled', 'agent-x')

    const ids = queue.getAgentTasks('agent-x').map(t => t.id)
    expect(ids).toContain('g1')
    expect(ids).toContain('g4')
    expect(ids).not.toContain('g2')
    expect(ids).not.toContain('g3')
  })

  it('reports tasks by status', () => {
    queue.addTask(makeTask({ id: 's1' }))
    queue.addTask(makeTask({ id: 's2' }))
    queue.updateTaskStatus('s2', 'assigned', 'agent-1')
    expect(queue.getTasksByStatus('pending').map(t => t.id)).toEqual(['s1'])
    expect(queue.getTasksByStatus('assigned').map(t => t.id)).toEqual(['s2'])
  })

  it('checks dependency satisfaction against completed tasks only', () => {
    queue.addTask(makeTask({ id: 'dep' }))
    queue.addTask(makeTask({ id: 'dependent', dependencies: ['dep'] }))

    expect(queue.areDependenciesSatisfied(queue.getTask('dependent')!)).toBe(false)
    queue.updateTaskStatus('dep', 'completed')
    expect(queue.areDependenciesSatisfied(queue.getTask('dependent')!)).toBe(true)
  })

  it('getReadyTasks only returns pending tasks with satisfied dependencies', () => {
    queue.addTask(makeTask({ id: 'ready' }))
    queue.addTask(makeTask({ id: 'blocked', dependencies: ['missing'] }))
    const ready = queue.getReadyTasks().map(t => t.id)
    expect(ready).toEqual(['ready'])
  })

  it('getOverdueTasks ignores completed and cancelled tasks', () => {
    queue.addTask(makeTask({ id: 'od', deadline: NOW - 1000 }))
    queue.addTask(makeTask({ id: 'od-done', deadline: NOW - 1000 }))
    queue.addTask(makeTask({ id: 'od-cancel', deadline: NOW - 1000 }))
    queue.addTask(makeTask({ id: 'future', deadline: NOW + 100000 }))
    queue.updateTaskStatus('od-done', 'completed')
    queue.updateTaskStatus('od-cancel', 'cancelled')

    const overdue = queue.getOverdueTasks().map(t => t.id)
    expect(overdue).toEqual(['od'])
  })

  it('getUrgentTasks includes high/urgent priority and near deadlines', () => {
    queue.addTask(makeTask({ id: 'u', priority: 'urgent' }))
    queue.addTask(makeTask({ id: 'h', priority: 'high' }))
    queue.addTask(makeTask({ id: 'soon', deadline: NOW + 30 * 60 * 1000 }))
    queue.addTask(makeTask({ id: 'later', deadline: NOW + 5 * 60 * 60 * 1000 }))
    queue.addTask(makeTask({ id: 'calm', priority: 'low' }))

    const urgent = queue.getUrgentTasks().map(t => t.id)
    expect(urgent).toContain('u')
    expect(urgent).toContain('h')
    expect(urgent).toContain('soon')
    expect(urgent).not.toContain('later')
    expect(urgent).not.toContain('calm')
  })

  it('reports aggregate statistics', () => {
    queue.addTask(makeTask({ id: 'st1' }))
    queue.addTask(makeTask({ id: 'st2' }))
    queue.addTask(makeTask({ id: 'st3', deadline: NOW - 5000 }))
    queue.updateTaskStatus('st2', 'assigned', 'agent-1')

    const stats = queue.getStats()
    expect(stats.total).toBe(3)
    // st1 and st3 are still pending (st3 is past its deadline)
    expect(stats.pending).toBe(2)
    expect(stats.assigned).toBe(1)
    expect(stats.overdue).toBe(1)
  })

  it('clear() empties both the task map and the pending queue', () => {
    queue.addTask(makeTask({ id: 'c1' }))
    queue.clear()
    expect(queue.getAllTasks()).toHaveLength(0)
    expect(queue.getPendingTasks()).toHaveLength(0)
  })

  it('returns a defensive copy of the pending list', () => {
    queue.addTask(makeTask({ id: 'copy' }))
    const pending = queue.getPendingTasks()
    pending.pop()
    expect(queue.getPendingTasks()).toHaveLength(1)
  })
})

describe('task-model / TaskPriority type', () => {
  it('accepts all four documented priority levels', () => {
    const levels: TaskPriority[] = ['low', 'medium', 'high', 'urgent']
    for (const level of levels) {
      expect(PRIORITY_WEIGHTS[level]).toBeGreaterThan(0)
    }
  })
})
