/**
 * Tests for task ranking algorithm (TaskRanker)
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { TaskRanker } from '../ranking'
import type { Task } from '../../models/task-model'

const NOW = 1_700_000_000_000
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const WEEK = 7 * DAY

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 't1',
  type: 'implementation',
  priority: 'medium',
  requiredCapabilities: [],
  estimatedDuration: 30,
  dependencies: [],
  status: 'pending',
  createdAt: NOW,
  title: 'task',
  ...overrides,
})

describe('ranking / setCurrentTime', () => {
  it('uses the injected clock for all subsequent calculations', () => {
    const ranker = new TaskRanker()
    ranker.setCurrentTime(NOW)
    const overdue = makeTask({ deadline: NOW - HOUR })
    expect(ranker.getOverdueTasks([overdue])).toHaveLength(1)
  })
})

describe('ranking / rankTasks', () => {
  let ranker: TaskRanker

  beforeEach(() => {
    ranker = new TaskRanker()
    ranker.setCurrentTime(NOW)
  })

  it('returns an entry per task with component scores', () => {
    const ranked = ranker.rankTasks([makeTask({ id: 'a' }), makeTask({ id: 'b' })])
    expect(ranked).toHaveLength(2)
    expect(ranked[0]).toHaveProperty('priority')
    expect(ranked[0]).toHaveProperty('urgency')
    expect(ranked[0]).toHaveProperty('dependencyScore')
    expect(ranked[0]).toHaveProperty('ageScore')
  })

  it('sorts by descending total score', () => {
    const urgent = makeTask({ id: 'urgent', priority: 'urgent', deadline: NOW + 10 * 60 * 1000 })
    const low = makeTask({ id: 'low', priority: 'low' })
    const ranked = ranker.rankTasks([low, urgent])
    expect(ranked[0].task.id).toBe('urgent')
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score)
  })

  it('gives urgent tasks a higher priority component than low tasks', () => {
    const ranked = ranker.rankTasks([
      makeTask({ id: 'u', priority: 'urgent' }),
      makeTask({ id: 'l', priority: 'low' }),
    ])
    const urgent = ranked.find(r => r.task.id === 'u')!
    const low = ranked.find(r => r.task.id === 'l')!
    expect(urgent.priority).toBeGreaterThan(low.priority)
  })

  it('scores an overdue task with maximum urgency', () => {
    const ranked = ranker.rankTasks([makeTask({ deadline: NOW - 1 })])
    expect(ranked[0].urgency).toBe(100)
  })

  it('gives no urgency to a task without a deadline', () => {
    const ranked = ranker.rankTasks([makeTask()])
    expect(ranked[0].urgency).toBe(0)
  })

  it('scores a task due in under an hour with maximum urgency', () => {
    const ranked = ranker.rankTasks([makeTask({ deadline: NOW + 30 * 60 * 1000 })])
    expect(ranked[0].urgency).toBe(100)
  })

  it('gives a task due within a day a partial urgency between 50 and 100', () => {
    const ranked = ranker.rankTasks([makeTask({ deadline: NOW + 12 * HOUR })])
    expect(ranked[0].urgency).toBeGreaterThan(50)
    expect(ranked[0].urgency).toBeLessThan(100)
  })

  it('gives a task due within a week a partial urgency below 50', () => {
    const ranked = ranker.rankTasks([makeTask({ deadline: NOW + 3 * DAY })])
    expect(ranked[0].urgency).toBeGreaterThan(0)
    expect(ranked[0].urgency).toBeLessThan(50)
  })

  it('gives no urgency to a task due beyond a week', () => {
    const ranked = ranker.rankTasks([makeTask({ deadline: NOW + 30 * DAY })])
    expect(ranked[0].urgency).toBe(0)
  })

  it('scores dependency count inversely', () => {
    const none = makeTask({ id: 'n0' })
    const one = makeTask({ id: 'n1', dependencies: ['a'] })
    const three = makeTask({ id: 'n3', dependencies: ['a', 'b', 'c'] })
    const many = makeTask({ id: 'nm', dependencies: ['a', 'b', 'c', 'd'] })
    const ranked = ranker.rankTasks([none, one, three, many])
    const byId = Object.fromEntries(ranked.map(r => [r.task.id, r.dependencyScore]))
    expect(byId.n0).toBe(100)
    expect(byId.n1).toBe(70)
    expect(byId.n3).toBe(40)
    expect(byId.nm).toBe(20)
  })

  it('scores age from 0 for fresh tasks up to 100 for week-old tasks', () => {
    const fresh = makeTask({ id: 'fresh', createdAt: NOW })
    const dayOld = makeTask({ id: 'day', createdAt: NOW - DAY })
    const weekOld = makeTask({ id: 'week', createdAt: NOW - WEEK })
    const ranked = ranker.rankTasks([fresh, dayOld, weekOld])
    const byId = Object.fromEntries(ranked.map(r => [r.task.id, r.ageScore]))
    expect(byId.fresh).toBe(0)
    expect(byId.day).toBeCloseTo(50, 5)
    expect(byId.week).toBe(100)
  })
})

describe('ranking / getTopTasks', () => {
  it('returns the highest ranked N tasks', () => {
    const ranker = new TaskRanker()
    ranker.setCurrentTime(NOW)
    const tasks = [
      makeTask({ id: 'low', priority: 'low' }),
      makeTask({ id: 'urgent', priority: 'urgent' }),
    ]
    expect(ranker.getTopTasks(tasks, 1).map(t => t.id)).toEqual(['urgent'])
  })
})

describe('ranking / getReadyTasks', () => {
  it('returns only pending tasks without dependencies', () => {
    const ranker = new TaskRanker()
    const tasks = [
      makeTask({ id: 'ready' }),
      makeTask({ id: 'dep', dependencies: ['x'] }),
      makeTask({ id: 'done', status: 'completed' }),
    ]
    expect(ranker.getReadyTasks(tasks).map(t => t.id)).toEqual(['ready'])
  })
})

describe('ranking / getTasksByPriority', () => {
  it('filters by the requested priority', () => {
    const ranker = new TaskRanker()
    const tasks = [makeTask({ id: 'a', priority: 'high' }), makeTask({ id: 'b', priority: 'low' })]
    expect(ranker.getTasksByPriority(tasks, 'high').map(t => t.id)).toEqual(['a'])
  })
})

describe('ranking / getOverdueTasks', () => {
  it('excludes completed and cancelled tasks', () => {
    const ranker = new TaskRanker()
    ranker.setCurrentTime(NOW)
    const tasks = [
      makeTask({ id: 'od', deadline: NOW - 1 }),
      makeTask({ id: 'od-done', deadline: NOW - 1, status: 'completed' }),
      makeTask({ id: 'od-cancel', deadline: NOW - 1, status: 'cancelled' }),
    ]
    expect(ranker.getOverdueTasks(tasks).map(t => t.id)).toEqual(['od'])
  })
})

describe('ranking / getTasksDueWithin', () => {
  it('returns unfinished tasks due inside the window', () => {
    const ranker = new TaskRanker()
    ranker.setCurrentTime(NOW)
    const tasks = [
      makeTask({ id: 'soon', deadline: NOW + HOUR }),
      makeTask({ id: 'later', deadline: NOW + 10 * DAY }),
      makeTask({ id: 'done', deadline: NOW + HOUR, status: 'completed' }),
    ]
    expect(ranker.getTasksDueWithin(tasks, 2 * HOUR).map(t => t.id)).toEqual(['soon'])
  })
})

describe('ranking / sort helpers', () => {
  let ranker: TaskRanker

  beforeEach(() => {
    ranker = new TaskRanker()
    ranker.setCurrentTime(NOW)
  })

  it('sortByDeadline puts earliest deadlines first and no-deadline last', () => {
    const tasks = [
      makeTask({ id: 'none' }),
      makeTask({ id: 'late', deadline: NOW + 1000 }),
      makeTask({ id: 'early', deadline: NOW + 100 }),
    ]
    expect(ranker.sortByDeadline(tasks).map(t => t.id)).toEqual(['early', 'late', 'none'])
  })

  it('sortByDeadline returns 0 for two tasks without deadlines', () => {
    const tasks = [makeTask({ id: 'a' }), makeTask({ id: 'b' })]
    expect(ranker.sortByDeadline(tasks).map(t => t.id)).toEqual(['a', 'b'])
  })

  it('sortByPriority orders urgent, high, medium, low', () => {
    const tasks = [
      makeTask({ id: 'low', priority: 'low' }),
      makeTask({ id: 'medium', priority: 'medium' }),
      makeTask({ id: 'urgent', priority: 'urgent' }),
      makeTask({ id: 'high', priority: 'high' }),
    ]
    expect(ranker.sortByPriority(tasks).map(t => t.id)).toEqual([
      'urgent',
      'high',
      'medium',
      'low',
    ])
  })

  it('sortByCreationTime orders oldest first', () => {
    const tasks = [
      makeTask({ id: 'new', createdAt: NOW }),
      makeTask({ id: 'old', createdAt: NOW - DAY }),
    ]
    expect(ranker.sortByCreationTime(tasks).map(t => t.id)).toEqual(['old', 'new'])
  })

  it('groupByPriority buckets tasks by priority', () => {
    const tasks = [
      makeTask({ id: 'a', priority: 'high' }),
      makeTask({ id: 'b', priority: 'high' }),
      makeTask({ id: 'c', priority: 'low' }),
    ]
    const groups = ranker.groupByPriority(tasks)
    expect(groups.get('high')).toHaveLength(2)
    expect(groups.get('low')).toHaveLength(1)
  })
})

describe('ranking / getTaskStats', () => {
  it('aggregates counts, overdue count and average age', () => {
    const ranker = new TaskRanker()
    ranker.setCurrentTime(NOW)
    const tasks = [
      makeTask({ id: 'a', priority: 'high', createdAt: NOW - DAY }),
      makeTask({ id: 'b', priority: 'low', deadline: NOW - 1 }),
    ]
    const stats = ranker.getTaskStats(tasks)
    expect(stats.total).toBe(2)
    expect(stats.byPriority.high).toBe(1)
    expect(stats.byPriority.low).toBe(1)
    expect(stats.byStatus.pending).toBe(2)
    expect(stats.overdue).toBe(1)
    expect(stats.averageAge).toBeCloseTo(DAY / 2, 5)
  })

  it('returns zeroed stats for an empty list', () => {
    const ranker = new TaskRanker()
    const stats = ranker.getTaskStats([])
    expect(stats.total).toBe(0)
    expect(stats.averageAge).toBe(0)
  })
})
