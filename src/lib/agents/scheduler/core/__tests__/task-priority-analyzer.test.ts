/**
 * Tests for TaskPriorityAnalyzer
 * @vitest-environment node
 */

import { describe, it, expect } from 'vitest'
import {
  TaskPriorityAnalyzer,
  DEFAULT_PRIORITY_RULES,
  createPriorityAnalyzer,
  analyzeTaskPriority,
  analyzeTasksPriority,
  type TaskData,
} from '../task-priority-analyzer'

const NOW = new Date('2026-03-20T00:00:00.000Z')

const hoursFromNow = (h: number) => new Date(NOW.getTime() + h * 3600 * 1000).toISOString()

const makeTask = (overrides: Partial<TaskData> = {}): TaskData => ({
  id: 'task-1',
  title: 'Some task',
  type: 'OTHER',
  ...overrides,
})

describe('task-priority-analyzer / DEFAULT_PRIORITY_RULES', () => {
  it('exposes the documented default thresholds', () => {
    expect(DEFAULT_PRIORITY_RULES.urgentHoursThreshold).toBe(24)
    expect(DEFAULT_PRIORITY_RULES.highHoursThreshold).toBe(72)
    expect(DEFAULT_PRIORITY_RULES.mediumHoursThreshold).toBe(168)
    expect(DEFAULT_PRIORITY_RULES.highLoadThreshold).toBe(5)
    expect(DEFAULT_PRIORITY_RULES.highLoadBonus).toBe(1)
  })
})

describe('task-priority-analyzer / constructor', () => {
  it('uses defaults when no config is supplied', () => {
    const analyzer = new TaskPriorityAnalyzer()
    const suggestion = analyzer.analyzePriority(makeTask(), NOW)
    expect(suggestion.score).toBe(5)
  })

  it('merges a partial config over the defaults', () => {
    const analyzer = new TaskPriorityAnalyzer({ urgentHoursThreshold: 1 })
    // 10 hours out is now above the 1h urgent threshold => high band
    const suggestion = analyzer.analyzePriority(
      makeTask({ type: 'OTHER', deadline: hoursFromNow(10) }),
      NOW
    )
    expect(suggestion.priority).toBe('high')
  })
})

describe('task-priority-analyzer / deadline scoring', () => {
  const analyzer = new TaskPriorityAnalyzer()

  it('gives a neutral score when no deadline is specified', () => {
    const s = analyzer.analyzePriority(makeTask(), NOW)
    expect(s.score).toBe(5)
    expect(s.reasoning.join(' ')).toContain('No deadline specified')
  })

  it('gives a neutral score for an unparseable deadline', () => {
    const s = analyzer.analyzePriority(makeTask({ deadline: 'not-a-date' }), NOW)
    expect(s.score).toBe(5)
    expect(s.reasoning.join(' ')).toContain('Invalid deadline format')
  })

  it('gives maximum priority to an overdue task', () => {
    const s = analyzer.analyzePriority(makeTask({ deadline: hoursFromNow(-1) }), NOW)
    expect(s.score).toBe(10)
    expect(s.priority).toBe('urgent')
    expect(s.reasoning.join(' ')).toContain('overdue')
  })

  it('scores 9 for a deadline inside the urgent window', () => {
    const s = analyzer.analyzePriority(makeTask({ deadline: hoursFromNow(5) }), NOW)
    expect(s.score).toBe(9)
    expect(s.priority).toBe('urgent')
  })

  it('scores 7 for a deadline inside the high window', () => {
    const s = analyzer.analyzePriority(makeTask({ deadline: hoursFromNow(48) }), NOW)
    expect(s.score).toBe(7)
    expect(s.priority).toBe('high')
  })

  it('scores 5 for a deadline inside the medium window', () => {
    const s = analyzer.analyzePriority(makeTask({ deadline: hoursFromNow(120) }), NOW)
    expect(s.score).toBe(5)
    expect(s.priority).toBe('medium')
  })

  it('scores 2 for a distant deadline', () => {
    const s = analyzer.analyzePriority(makeTask({ deadline: hoursFromNow(24 * 30) }), NOW)
    expect(s.score).toBe(2)
    expect(s.priority).toBe('low')
  })
})

describe('task-priority-analyzer / type scoring', () => {
  const analyzer = new TaskPriorityAnalyzer()

  it('adds 2 for BUG tasks', () => {
    const s = analyzer.analyzePriority(makeTask({ type: 'BUG' }), NOW)
    expect(s.score).toBe(7)
  })

  it('adds 1 for FEATURE tasks', () => {
    const s = analyzer.analyzePriority(makeTask({ type: 'FEATURE' }), NOW)
    expect(s.score).toBe(6)
  })

  it('is neutral for REFACTOR and TEST tasks', () => {
    expect(analyzer.analyzePriority(makeTask({ type: 'REFACTOR' }), NOW).score).toBe(5)
    expect(analyzer.analyzePriority(makeTask({ type: 'TEST' }), NOW).score).toBe(5)
  })

  it('subtracts 1 for DOCS tasks', () => {
    const s = analyzer.analyzePriority(makeTask({ type: 'DOCS' }), NOW)
    expect(s.score).toBe(4)
    expect(s.priority).toBe('medium')
  })

  it('is neutral for OTHER tasks', () => {
    expect(analyzer.analyzePriority(makeTask({ type: 'OTHER' }), NOW).score).toBe(5)
  })
})

describe('task-priority-analyzer / load scoring', () => {
  const analyzer = new TaskPriorityAnalyzer()

  it('does not adjust when the assignee load is unknown', () => {
    const s = analyzer.analyzePriority(makeTask(), NOW)
    expect(s.score).toBe(5)
    expect(s.reasoning.join(' ')).toContain('workload unknown')
  })

  it('does not adjust at or below the high-load threshold', () => {
    const s = analyzer.analyzePriority(makeTask({ assigneeInProgressCount: 5 }), NOW)
    expect(s.score).toBe(5)
    expect(s.reasoning.join(' ')).toContain('normal load')
  })

  it('adds the load bonus above the high-load threshold', () => {
    const s = analyzer.analyzePriority(makeTask({ assigneeInProgressCount: 6 }), NOW)
    expect(s.score).toBe(6)
    expect(s.reasoning.join(' ')).toContain('priority increased')
  })

  it('honours a custom load bonus', () => {
    const custom = new TaskPriorityAnalyzer({ highLoadBonus: 3 })
    const s = custom.analyzePriority(makeTask({ assigneeInProgressCount: 9 }), NOW)
    expect(s.score).toBe(8)
  })
})

describe('task-priority-analyzer / clamping and levels', () => {
  const analyzer = new TaskPriorityAnalyzer()

  it('clamps the score to 10 at the top of the range', () => {
    const s = analyzer.analyzePriority(
      makeTask({ type: 'BUG', deadline: hoursFromNow(-2), assigneeInProgressCount: 10 }),
      NOW
    )
    expect(s.score).toBe(10)
  })

  it('keeps the far-deadline DOCS combination above zero (2 - 1)', () => {
    const s = analyzer.analyzePriority(
      makeTask({ type: 'DOCS', deadline: hoursFromNow(24 * 60) }),
      NOW
    )
    expect(s.score).toBe(1)
    expect(s.priority).toBe('low')
  })

  it('maps score bands to priority levels', () => {
    // far deadline => 2 points; type bonus shifts the total across the bands
    const cases: Array<[TaskData['type'], string]> = [
      ['BUG', 'medium'], // 2 + 2 = 4 => medium
      ['FEATURE', 'low'], // 2 + 1 = 3 => low
      ['DOCS', 'low'], // 2 - 1 = 1 => low
      ['REFACTOR', 'low'], // 2 + 0 = 2 => low
    ]
    for (const [type, level] of cases) {
      const s = analyzer.analyzePriority(
        makeTask({ type, deadline: hoursFromNow(24 * 60) }),
        NOW
      )
      expect(s.priority).toBe(level)
    }
  })
})

describe('task-priority-analyzer / batch analysis', () => {
  const analyzer = new TaskPriorityAnalyzer()

  it('analyzePriorities returns one suggestion per task with the task id attached', () => {
    const results = analyzer.analyzePriorities(
      [makeTask({ id: 'a' }), makeTask({ id: 'b', type: 'BUG' })],
      NOW
    )
    expect(results).toHaveLength(2)
    expect(results[0].taskId).toBe('a')
    expect(results[1].taskId).toBe('b')
    expect(results[1].score).toBe(7)
  })

  it('returns an empty array for an empty input', () => {
    expect(analyzer.analyzePriorities([], NOW)).toEqual([])
  })
})

describe('task-priority-analyzer / utility functions', () => {
  it('createPriorityAnalyzer returns a working analyzer', () => {
    const analyzer = createPriorityAnalyzer()
    expect(analyzer).toBeInstanceOf(TaskPriorityAnalyzer)
    expect(analyzer.analyzePriority(makeTask(), NOW).score).toBe(5)
  })

  it('analyzeTaskPriority analyses a single task with default rules', () => {
    const s = analyzeTaskPriority(makeTask({ type: 'FEATURE' }), NOW)
    expect(s.score).toBe(6)
    expect(s.priority).toBe('high')
  })

  it('analyzeTasksPriority analyses a batch with default rules', () => {
    const results = analyzeTasksPriority([makeTask({ id: 'x' })], NOW)
    expect(results[0].taskId).toBe('x')
  })

  it('uses the current time when no reference date is supplied', () => {
    const s = analyzeTaskPriority(makeTask({ type: 'OTHER' }))
    expect(s.score).toBe(5)
  })
})
