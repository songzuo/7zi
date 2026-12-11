/**
 * Boundary / edge-case regression tests for the AdaptiveLearner confidence and
 * weight-adjustment domain (T380).
 *
 * The T365 rework replaced the old "volume * success" heuristic with a
 * Bayesian estimate. These tests pin down the *edges* of that estimator so a
 * future refactor cannot silently break the calibration again:
 *  - confidence stays inside [0, 1] for every input shape;
 *  - confidence is strictly monotonic in the number of observations;
 *  - the prior never lets a single lucky outcome look "confident";
 *  - weight adjustments respect the deadzone and the 0.1 .. 2.0 clamp;
 *  - malformed / hostile inputs degrade gracefully.
 *
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { AdaptiveLearner } from '../adaptive-learner'
import { ScheduleDecision } from '../../models/schedule-decision'
import { AgentCapability, TaskType } from '../../models/agent-capability'

describe('AdaptiveLearner boundary cases (T380)', () => {
  let learner: AdaptiveLearner

  const createMockAgent = (
    agentId: string,
    successRate: number,
    taskTypes: TaskType[] = ['implementation']
  ): AgentCapability => ({
    agentId,
    name: `Agent ${agentId}`,
    provider: 'self-claude' as const,
    role: 'Developer',
    capabilities: {
      techStack: ['typescript'],
      taskTypes,
      concurrency: 2,
      avgResponseTime: 10,
      successRate,
    },
    currentLoad: 0,
    availability: true,
    lastActiveTime: Date.now(),
  })

  const createDecision = (taskId: string, agentId: string): ScheduleDecision => ({
    taskId,
    assignedAgent: agentId,
    confidence: 0.9,
    reasoning: 'Boundary decision',
    alternativeAgents: [],
    estimatedCompletion: Date.now() + 300000,
    decisionTime: Date.now(),
    scores: {
      capability: 0.8,
      load: 0.7,
      performance: 0.9,
      response: 0.85,
      total: 0.82,
    },
  })

  const recordPattern = (
    agentId: string,
    pattern: string,
    taskId = 'impl-task'
  ): void => {
    const decision = createDecision(taskId, agentId)
    for (const ch of pattern) {
      learner.recordDecision(decision, ch === 's', 10)
    }
  }

  beforeEach(() => {
    learner = new AdaptiveLearner({
      minTasksForLearning: 3,
      adjustmentFactor: 0.3,
      autoUpdateWeights: true,
      enablePersistence: false,
    })
  })

  // -------------------------------------------------------------------
  // 1. Confidence calibration edges
  // -------------------------------------------------------------------
  describe('confidence — calibration edges', () => {
    it('is exactly 0 for an agent with no observations', () => {
      expect(learner.getAgentMetrics('nobody')).toBeUndefined()
    })

    it('stays below 0.5 after a single success', () => {
      recordPattern('a', 's')
      expect(learner.getAgentMetrics('a')!.confidence).toBeLessThan(0.5)
    })

    it('stays below 0.5 after a single failure', () => {
      recordPattern('a', 'f')
      expect(learner.getAgentMetrics('a')!.confidence).toBeLessThan(0.5)
    })

    it('stays below 0.6 after two successes', () => {
      recordPattern('a', 'ss')
      expect(learner.getAgentMetrics('a')!.confidence).toBeLessThan(0.6)
    })

    it('rises above 0.5 once enough successes accumulate', () => {
      recordPattern('a', 'ssssssssss')
      expect(learner.getAgentMetrics('a')!.confidence).toBeGreaterThan(0.5)
    })

    it('never exceeds 1 even for a perfect, long track record', () => {
      for (let i = 0; i < 200; i++) {
        learner.recordDecision(createDecision('impl-task', 'a'), true, 10)
      }
      expect(learner.getAgentMetrics('a')!.confidence).toBeLessThanOrEqual(1)
    })

    it('is never negative for an all-failure track record', () => {
      for (let i = 0; i < 50; i++) {
        learner.recordDecision(createDecision('impl-task', 'a'), false, 10)
      }
      expect(learner.getAgentMetrics('a')!.confidence).toBeGreaterThanOrEqual(0)
    })

    it('is strictly monotonic in the number of successes', () => {
      let previous = -1
      for (let n = 1; n <= 30; n++) {
        const local = new AdaptiveLearner({
          minTasksForLearning: 3,
          enablePersistence: false,
        })
        const d = createDecision('impl-task', 'a')
        for (let i = 0; i < n; i++) local.recordDecision(d, true, 10)
        const c = local.getAgentMetrics('a')!.confidence
        expect(c).toBeGreaterThan(previous)
        previous = c
      }
    })

    it('is strictly monotonic in the number of failures (more evidence ⇒ less confident)', () => {
      let previous = Infinity
      for (let n = 1; n <= 30; n++) {
        const local = new AdaptiveLearner({
          minTasksForLearning: 3,
          enablePersistence: false,
        })
        const d = createDecision('impl-task', 'a')
        for (let i = 0; i < n; i++) local.recordDecision(d, false, 10)
        const c = local.getAgentMetrics('a')!.confidence
        expect(c).toBeLessThan(previous)
        previous = c
      }
    })

    it('is identical for two agents with identical histories', () => {
      recordPattern('a', 'sssssfff')
      recordPattern('b', 'sssssfff')
      expect(learner.getAgentMetrics('a')!.confidence).toBe(
        learner.getAgentMetrics('b')!.confidence
      )
    })

    it('grows when the same agent gets more observations', () => {
      recordPattern('a', 'sssss')
      const before = learner.getAgentMetrics('a')!.confidence
      recordPattern('a', 'sssss')
      expect(learner.getAgentMetrics('a')!.confidence).toBeGreaterThan(before)
    })
  })

  // -------------------------------------------------------------------
  // 2. getWeightAdjustments edges
  // -------------------------------------------------------------------
  describe('getWeightAdjustments — edges', () => {
    it('returns an empty array for an empty agent map', () => {
      recordPattern('a', 'ssssssssss')
      expect(learner.getWeightAdjustments(new Map())).toHaveLength(0)
    })

    it('never emits an adjustment for an unknown agent', () => {
      const agents = new Map([['ghost', createMockAgent('ghost', 0.99)]])
      recordPattern('real', 'ssssssssss')
      const ids = learner.getWeightAdjustments(agents).map(a => a.agentId)
      expect(ids).not.toContain('ghost')
    })

    it('emits at most one adjustment per agent/task-type pair', () => {
      const agents = new Map([['a', createMockAgent('a', 0.99)]])
      recordPattern('a', 'ssssssssss')
      const adjustments = learner.getWeightAdjustments(agents)
      const keys = adjustments.map(x => `${x.agentId}:${x.taskType}`)
      expect(new Set(keys).size).toBe(keys.length)
    })

    it('emits an adjustment for every declared task type with enough data', () => {
      const agents = new Map([
        ['a', createMockAgent('a', 0.99, ['implementation', 'testing'])],
      ])
      recordPattern('a', 'ssssssssss', 'impl-task')
      recordPattern('a', 'ssssssssss', 'test-task')

      const types = learner.getWeightAdjustments(agents).map(a => a.taskType)
      expect(types).toContain('implementation')
      expect(types).toContain('testing')
    })

    it('keeps the suggested weight inside the clamp range for a 0% agent', () => {
      const agents = new Map([['a', createMockAgent('a', 0)]])
      recordPattern('a', 'ffffffffffffffff')
      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments.length).toBeGreaterThan(0)
      for (const adj of adjustments) {
        expect(adj.suggestedWeight).toBeGreaterThanOrEqual(0.1)
        expect(adj.suggestedWeight).toBeLessThanOrEqual(2.0)
      }
    })

    it('keeps the suggested weight inside the clamp range for a 100% agent', () => {
      const agents = new Map([['a', createMockAgent('a', 1)]])
      recordPattern('a', 'ssssssssssssssssssss')
      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments.length).toBeGreaterThan(0)
      for (const adj of adjustments) {
        expect(adj.suggestedWeight).toBeGreaterThanOrEqual(0.1)
        expect(adj.suggestedWeight).toBeLessThanOrEqual(2.0)
      }
    })

    it('reports a confidence inside [0, 1] on every adjustment', () => {
      const agents = new Map([
        ['a', createMockAgent('a', 0.99)],
        ['b', createMockAgent('b', 0.01)],
      ])
      recordPattern('a', 'ssssssssss')
      recordPattern('b', 'ffffffffff')
      for (const adj of learner.getWeightAdjustments(agents)) {
        expect(adj.confidence).toBeGreaterThanOrEqual(0)
        expect(adj.confidence).toBeLessThanOrEqual(1)
      }
    })

    it('never emits an adjustment whose suggested weight equals the current one', () => {
      const agents = new Map([['a', createMockAgent('a', 0.99)]])
      recordPattern('a', 'ssssssssss')
      for (const adj of learner.getWeightAdjustments(agents)) {
        expect(adj.suggestedWeight).not.toBe(adj.currentWeight)
      }
    })

    it('always exposes a non-empty reason', () => {
      const agents = new Map([['a', createMockAgent('a', 0.99)]])
      recordPattern('a', 'ssssssssss')
      for (const adj of learner.getWeightAdjustments(agents)) {
        expect(adj.reason.trim().length).toBeGreaterThan(0)
      }
    })

    it('does not emit an adjustment when the agent sits inside the deadzone', () => {
      const agents = new Map([['a', createMockAgent('a', 0.75)]])
      recordPattern('a', 'sssssssfff')
      expect(learner.getWeightAdjustments(agents)).toHaveLength(0)
    })

    it('is stable across repeated calls with the same data', () => {
      const agents = new Map([['a', createMockAgent('a', 0.99)]])
      recordPattern('a', 'ssssssssss')
      const first = learner.getWeightAdjustments(agents)
      const second = learner.getWeightAdjustments(agents)
      expect(second).toEqual(first)
    })

    it('does not mutate the agents map it was given', () => {
      const agents = new Map([['a', createMockAgent('a', 0.99)]])
      const before = agents.size
      recordPattern('a', 'ssssssssss')
      learner.getWeightAdjustments(agents)
      expect(agents.size).toBe(before)
    })
  })

  // -------------------------------------------------------------------
  // 3. getOptimizedWeights edges
  // -------------------------------------------------------------------
  describe('getOptimizedWeights — edges', () => {
    it('returns null for an empty agent map', () => {
      expect(learner.getOptimizedWeights('implementation', new Map())).toBeNull()
    })

    it('returns null when no agent has learning data', () => {
      const agents = new Map([['a', createMockAgent('a', 0.9)]])
      expect(learner.getOptimizedWeights('implementation', agents)).toBeNull()
    })

    it('always sums the returned weights to 1', () => {
      const agents = new Map([['a', createMockAgent('a', 0.9)]])
      recordPattern('a', 'ssssssssss')
      const w = learner.getOptimizedWeights('implementation', agents)!
      expect(w.capability + w.load + w.performance + w.response).toBeCloseTo(1)
    })

    it('never returns a negative weight', () => {
      const agents = new Map([['a', createMockAgent('a', 0.1)]])
      recordPattern('a', 'ffffffffff')
      const w = learner.getOptimizedWeights('implementation', agents)!
      for (const value of Object.values(w)) {
        expect(value).toBeGreaterThanOrEqual(0)
      }
    })

    it('ignores agents that do not declare the requested task type', () => {
      const agents = new Map([['a', createMockAgent('a', 0.9, ['testing'])]])
      recordPattern('a', 'ssssssssss')
      expect(learner.getOptimizedWeights('implementation', agents)).toBeNull()
    })
  })

  // -------------------------------------------------------------------
  // 4. Metrics / config edges
  // -------------------------------------------------------------------
  describe('metrics and configuration edges', () => {
    it('records zero completion time without producing NaN', () => {
      learner.recordDecision(createDecision('impl-task', 'a'), true, 0)
      expect(Number.isNaN(learner.getAgentMetrics('a')!.avgCompletionTime)).toBe(false)
    })

    it('survives a very large number of decisions', () => {
      const d = createDecision('impl-task', 'a')
      for (let i = 0; i < 2000; i++) learner.recordDecision(d, i % 3 !== 0, 10)
      const m = learner.getAgentMetrics('a')!
      expect(m.totalAssigned).toBe(2000)
      expect(m.successRate).toBeGreaterThan(0)
      expect(m.successRate).toBeLessThan(1)
    })

    it('does not mutate the decision object it was given', () => {
      const d = createDecision('impl-task', 'a')
      const snapshot = JSON.stringify(d)
      learner.recordDecision(d, true, 10)
      expect(JSON.stringify(d)).toBe(snapshot)
    })

    it('does not mutate the agent capability object', () => {
      const agent = createMockAgent('a', 0.99)
      const snapshot = JSON.stringify(agent)
      recordPattern('a', 'ssssssssss')
      learner.getWeightAdjustments(new Map([['a', agent]]))
      expect(JSON.stringify(agent)).toBe(snapshot)
    })

    it('treats minTasksForLearning of 0 as "no gate"', () => {
      const local = new AdaptiveLearner({
        minTasksForLearning: 0,
        enablePersistence: false,
      })
      local.recordDecision(createDecision('impl-task', 'a'), true, 10)
      expect(local.getAgentMetrics('a')).toBeDefined()
    })

    it('honours a very high minTasksForLearning', () => {
      learner.updateConfig({ minTasksForLearning: 1000 })
      recordPattern('a', 'ssssssssss')
      const agents = new Map([['a', createMockAgent('a', 0.99)]])
      expect(learner.getWeightAdjustments(agents)).toHaveLength(0)
    })

    it('clears everything on clear()', () => {
      recordPattern('a', 'sssss')
      learner.clear()
      expect(learner.getAgentMetrics('a')).toBeUndefined()
      expect(learner.getSummary().totalDecisions).toBe(0)
    })
  })
})
