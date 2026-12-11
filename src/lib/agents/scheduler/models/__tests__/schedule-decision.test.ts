/**
 * Tests for schedule decision model (ScheduleHistory / createScheduleDecision)
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ScheduleHistory,
  createScheduleDecision,
  type ScheduleDecision,
} from '../schedule-decision'

const NOW = 1_700_000_000_000

const makeDecision = (overrides: Partial<ScheduleDecision> = {}): ScheduleDecision => ({
  taskId: 't1',
  assignedAgent: 'architect',
  confidence: 0.8,
  reasoning: 'good match',
  alternativeAgents: ['executor'],
  estimatedCompletion: NOW + 60_000,
  decisionTime: NOW,
  scores: {
    capability: 0.9,
    load: 0.8,
    performance: 0.95,
    response: 0.5,
    total: 0.82,
  },
  ...overrides,
})

describe('schedule-decision / createScheduleDecision', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stamps the decision time with the current clock', () => {
    const decision = createScheduleDecision({
      taskId: 't1',
      assignedAgent: 'architect',
      confidence: 0.5,
      reasoning: 'r',
      alternativeAgents: [],
      estimatedCompletion: NOW + 1000,
      scores: { capability: 1, load: 1, performance: 1, response: 1, total: 1 },
    })
    expect(decision.decisionTime).toBe(NOW)
  })

  it('carries through manual override metadata', () => {
    const decision = createScheduleDecision({
      taskId: 't2',
      assignedAgent: 'executor',
      confidence: 1,
      reasoning: 'manual',
      alternativeAgents: [],
      estimatedCompletion: NOW,
      scores: { capability: 0, load: 0, performance: 0, response: 0, total: 0 },
      manualOverride: true,
      overrideBy: 'user-1',
    })
    expect(decision.manualOverride).toBe(true)
    expect(decision.overrideBy).toBe('user-1')
  })
})

describe('schedule-decision / ScheduleHistory', () => {
  let history: ScheduleHistory

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    history = new ScheduleHistory()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('starts with zeroed metrics', () => {
    const metrics = history.getMetrics()
    expect(metrics.totalDecisions).toBe(0)
    expect(metrics.automaticDecisions).toBe(0)
    expect(metrics.manualOverrides).toBe(0)
    expect(metrics.averageConfidence).toBe(0)
    expect(Object.keys(metrics.agentUtilization)).toHaveLength(0)
  })

  it('adds decisions and increments automatic counters', () => {
    history.addDecision(makeDecision())
    const metrics = history.getMetrics()
    expect(metrics.totalDecisions).toBe(1)
    expect(metrics.automaticDecisions).toBe(1)
    expect(metrics.manualOverrides).toBe(0)
  })

  it('counts manual overrides separately', () => {
    history.addDecision(makeDecision({ manualOverride: true, overrideBy: 'u' }))
    const metrics = history.getMetrics()
    expect(metrics.manualOverrides).toBe(1)
    expect(metrics.automaticDecisions).toBe(0)
  })

  it('maintains a running average confidence', () => {
    history.addDecision(makeDecision({ confidence: 0.5 }))
    history.addDecision(makeDecision({ taskId: 't2', confidence: 0.9 }))
    expect(history.getMetrics().averageConfidence).toBeCloseTo(0.7, 5)
  })

  it('tracks per-agent assigned counts', () => {
    history.addDecision(makeDecision({ assignedAgent: 'architect' }))
    history.addDecision(makeDecision({ taskId: 't2', assignedAgent: 'architect' }))
    history.addDecision(makeDecision({ taskId: 't3', assignedAgent: 'executor' }))
    const util = history.getMetrics().agentUtilization
    expect(util.architect.assigned).toBe(2)
    expect(util.executor.assigned).toBe(1)
  })

  it('finds a decision by task id', () => {
    history.addDecision(makeDecision())
    expect(history.getDecision('t1')!.assignedAgent).toBe('architect')
    expect(history.getDecision('nope')).toBeUndefined()
  })

  it('returns a copy of the decision list', () => {
    history.addDecision(makeDecision())
    const all = history.getAllDecisions()
    all.pop()
    expect(history.getAllDecisions()).toHaveLength(1)
  })

  it('filters decisions by agent', () => {
    history.addDecision(makeDecision({ assignedAgent: 'architect' }))
    history.addDecision(makeDecision({ taskId: 't2', assignedAgent: 'executor' }))
    expect(history.getAgentDecisions('architect')).toHaveLength(1)
    expect(history.getAgentDecisions('nobody')).toHaveLength(0)
  })

  it('filters decisions by an inclusive time range', () => {
    history.addDecision(makeDecision({ decisionTime: NOW }))
    history.addDecision(makeDecision({ taskId: 't2', decisionTime: NOW + 1000 }))
    history.addDecision(makeDecision({ taskId: 't3', decisionTime: NOW + 5000 }))

    const ranged = history.getDecisionsInRange(NOW, NOW + 1000)
    expect(ranged).toHaveLength(2)
  })

  it('returns the most recent N decisions', () => {
    for (let i = 0; i < 5; i++) {
      history.addDecision(makeDecision({ taskId: `t${i}` }))
    }
    const recent = history.getRecentDecisions(2)
    expect(recent.map(d => d.taskId)).toEqual(['t3', 't4'])
  })

  it('records successful completion against the assigned agent', () => {
    history.addDecision(makeDecision())
    history.recordCompletion('t1', true, 30)
    const util = history.getMetrics().agentUtilization.architect
    expect(util.completed).toBe(1)
    expect(util.failed).toBe(0)
    expect(util.averageCompletionTime).toBe(30)
  })

  it('records failures and averages completion time across outcomes', () => {
    history.addDecision(makeDecision())
    history.recordCompletion('t1', true, 20)
    history.recordCompletion('t1', false, 40)
    const util = history.getMetrics().agentUtilization.architect
    expect(util.completed).toBe(1)
    expect(util.failed).toBe(1)
    expect(util.averageCompletionTime).toBe(30)
  })

  it('ignores completion records for unknown tasks', () => {
    history.recordCompletion('ghost', true, 10)
    expect(Object.keys(history.getMetrics().agentUtilization)).toHaveLength(0)
  })

  it('getAccuracy returns 0 with no decisions and mirrors average confidence otherwise', () => {
    expect(history.getAccuracy()).toBe(0)
    history.addDecision(makeDecision({ confidence: 0.75 }))
    expect(history.getAccuracy()).toBeCloseTo(0.75, 5)
  })

  it('ranks top agents by completed-minus-failed score', () => {
    history.addDecision(makeDecision({ assignedAgent: 'good' }))
    history.addDecision(makeDecision({ taskId: 't2', assignedAgent: 'good' }))
    history.addDecision(makeDecision({ taskId: 't3', assignedAgent: 'bad' }))

    history.recordCompletion('t1', true, 10)
    history.recordCompletion('t2', true, 10)
    history.recordCompletion('t3', false, 10)

    const top = history.getTopAgents(2)
    expect(top[0].agentId).toBe('good')
    expect(top[0].score).toBe(20)
    expect(top[1].score).toBe(-20)
  })

  it('exports valid JSON containing decisions and metrics', () => {
    history.addDecision(makeDecision())
    const parsed = JSON.parse(history.export())
    expect(parsed.decisions).toHaveLength(1)
    expect(parsed.metrics.totalDecisions).toBe(1)
    expect(typeof parsed.exportTime).toBe('number')
  })

  it('imports a previously exported history', () => {
    history.addDecision(makeDecision())
    const json = history.export()

    const target = new ScheduleHistory()
    target.import(json)
    expect(target.getAllDecisions()).toHaveLength(1)
    expect(target.getMetrics().totalDecisions).toBe(1)
  })

  it('rejects malformed import payloads', () => {
    expect(() => history.import('{not json')).toThrow('Invalid history data format')
  })

  it('clear() resets decisions and metrics', () => {
    history.addDecision(makeDecision())
    history.clear()
    expect(history.getAllDecisions()).toHaveLength(0)
    expect(history.getMetrics().totalDecisions).toBe(0)
  })
})
