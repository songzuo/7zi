/**
 * Regression tests for the AdaptiveLearner scoring / weight-adjustment domain.
 *
 * These lock in the behaviour fixed in T365:
 *  - weight suggestions are expressed *relative to a reference success rate*
 *    so over-performing agents actually get suggestedWeight > 1.0;
 *  - the confidence score is strictly monotonic in the amount of evidence;
 *  - the trend classifier separates real change from small fluctuations;
 *  - combined scores distinguish agents that previously tied.
 *
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { AdaptiveLearner } from '../adaptive-learner'
import { ScheduleDecision } from '../../models/schedule-decision'
import { AgentCapability, TaskType } from '../../models/agent-capability'

describe('AdaptiveLearner regression (T365)', () => {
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
    reasoning: 'Regression decision',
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

  /**
   * Record a deterministic sequence of outcomes.
   * `pattern` is a string of 's' (success) and 'f' (failure) characters.
   */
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

  // ---------------------------------------------------------------------
  // 1. getWeightAdjustments(): over-performing agents must be suggested
  // ---------------------------------------------------------------------
  describe('getWeightAdjustments — over-performing agent', () => {
    it('suggests a weight above 1.0 for a consistently excellent agent', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 0.98)]])

      recordPattern('agent1', 'ssssssssss') // 10/10 success

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments.length).toBeGreaterThan(0)

      const adj = adjustments[0]
      expect(adj.agentId).toBe('agent1')
      expect(adj.taskType).toBe('implementation')
      expect(adj.suggestedWeight).toBeGreaterThan(adj.currentWeight)
      expect(adj.suggestedWeight).toBeGreaterThan(1.0)
    })

    it('suggests a weight below 1.0 for a consistently poor agent', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 0.4)]])

      recordPattern('agent1', 'ffffffffff') // 0/10 success

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments.length).toBeGreaterThan(0)
      expect(adjustments[0].suggestedWeight).toBeLessThan(adjustments[0].currentWeight)
      expect(adjustments[0].suggestedWeight).toBeLessThan(1.0)
    })

    it('produces no adjustment for an agent sitting exactly at the reference rate', () => {
      // REFERENCE_SUCCESS_RATE is 0.75 — the deadzone must swallow it.
      const agents = new Map([['agent1', createMockAgent('agent1', 0.75)]])

      recordPattern('agent1', 'sssssssfff') // 70% observed

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments).toHaveLength(0)
    })

    it('returns adjustments sorted by descending confidence', () => {
      const agents = new Map([
        ['strong', createMockAgent('strong', 0.98)],
        ['weak', createMockAgent('weak', 0.2)],
      ])

      // strong: 12/12 success → high volume + high success → high confidence
      recordPattern('strong', 'ssssssssssss')
      // weak: 4/12 success → lower confidence
      recordPattern('weak', 'ssffsffsffsff')

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments.length).toBe(2)

      for (let i = 1; i < adjustments.length; i++) {
        expect(adjustments[i - 1].confidence).toBeGreaterThanOrEqual(
          adjustments[i].confidence
        )
      }
      expect(adjustments[0].agentId).toBe('strong')
    })

    it('emits no adjustment when the agent has too few assignments', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 0.98)]])
      recordPattern('agent1', 'ss') // < minTasksForLearning (3)

      expect(learner.getWeightAdjustments(agents)).toHaveLength(0)
    })

    it('emits no adjustment when the task type has fewer than 3 samples', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 0.98)]])
      // 3 assignments overall but only 1 for 'implementation'
      // (the other two are inferred as a different task type)
      recordPattern('agent1', 's', 'impl-task')
      recordPattern('agent1', 'ss', 'other-task')

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments).toHaveLength(0)
    })

    it('never returns a weight outside the 0.1 .. 2.0 clamp range', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 1.0)]])
      recordPattern('agent1', 'ssssssssssssssssssss') // perfect

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments.length).toBeGreaterThan(0)
      for (const adj of adjustments) {
        expect(adj.suggestedWeight).toBeGreaterThanOrEqual(0.1)
        expect(adj.suggestedWeight).toBeLessThanOrEqual(2.0)
      }
    })

    it('returns an empty array for an agent with no metrics at all', () => {
      const agents = new Map([['ghost', createMockAgent('ghost', 0.99)]])
      expect(learner.getWeightAdjustments(agents)).toHaveLength(0)
    })

    it('ignores task types the agent does not declare', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 0.98, ['testing'])]])

      recordPattern('agent1', 'ssssssssss', 'impl-task')

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments).toHaveLength(0)
    })

    it('produces a non-empty human-readable reason', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 0.98)]])

      recordPattern('agent1', 'ssssssssss')

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments[0].reason.length).toBeGreaterThan(0)
      expect(adjustments[0].reason).toMatch(/priority/i)
    })
  })

  // ---------------------------------------------------------------------
  // 2. Confidence: must be computed and must actually differentiate
  // ---------------------------------------------------------------------
  describe('confidence calculation', () => {
    it('increases strictly with the number of successful tasks', () => {
      const confidences: number[] = []
      for (let n = 1; n <= 10; n++) {
        const local = new AdaptiveLearner({
          minTasksForLearning: 3,
          enablePersistence: false,
        })
        const decision = createDecision('impl-task', 'a')
        for (let i = 0; i < n; i++) local.recordDecision(decision, true, 10)
        confidences.push(local.getAgentMetrics('a')!.confidence)
      }

      for (let i = 1; i < confidences.length; i++) {
        expect(confidences[i]).toBeGreaterThan(confidences[i - 1])
      }
    })

    it('stays within the 0 .. 1 range', () => {
      recordPattern('agent1', 'ssssssssss')
      const c = learner.getAgentMetrics('agent1')!.confidence
      expect(c).toBeGreaterThanOrEqual(0)
      expect(c).toBeLessThanOrEqual(1)
    })

    it('is near-zero for an agent that only ever failed', () => {
      recordPattern('agent1', 'ffffffff')
      const c = learner.getAgentMetrics('agent1')!.confidence
      expect(c).toBeLessThan(0.2)
    })

    it('is higher for a perfect agent than a mediocre one', () => {
      const perfect = new AdaptiveLearner({ minTasksForLearning: 3, enablePersistence: false })
      const mediocre = new AdaptiveLearner({ minTasksForLearning: 3, enablePersistence: false })
      const d = createDecision('impl-task', 'a')

      for (let i = 0; i < 10; i++) perfect.recordDecision(d, true, 10)
      for (let i = 0; i < 10; i++) mediocre.recordDecision(d, i < 5, 10)

      expect(perfect.getAgentMetrics('a')!.confidence).toBeGreaterThan(
        mediocre.getAgentMetrics('a')!.confidence
      )
    })

    it('penalises a declining agent relative to a stable one', () => {
      const declining = new AdaptiveLearner({ minTasksForLearning: 3, enablePersistence: false })
      const stable = new AdaptiveLearner({ minTasksForLearning: 3, enablePersistence: false })
      const d = createDecision('impl-task', 'a')

      // Same overall success rate (50%), but one degrades over time.
      for (let i = 0; i < 5; i++) declining.recordDecision(d, true, 10)
      for (let i = 0; i < 5; i++) declining.recordDecision(d, false, 10)

      // Same 50% overall but alternating → no trend (stable).
      for (let i = 0; i < 10; i++) stable.recordDecision(d, i % 2 === 0, 10)

      expect(declining.getAgentMetrics('a')!.trend).toBe('declining')
      expect(stable.getAgentMetrics('a')!.trend).toBe('stable')
      expect(declining.getAgentMetrics('a')!.confidence).toBeLessThan(
        stable.getAgentMetrics('a')!.confidence
      )
    })

    it('rewards an improving agent relative to a stable one', () => {
      const improving = new AdaptiveLearner({ minTasksForLearning: 3, enablePersistence: false })
      const stable = new AdaptiveLearner({ minTasksForLearning: 3, enablePersistence: false })
      const d = createDecision('impl-task', 'a')

      for (let i = 0; i < 5; i++) improving.recordDecision(d, false, 10)
      for (let i = 0; i < 5; i++) improving.recordDecision(d, true, 10)

      for (let i = 0; i < 10; i++) stable.recordDecision(d, i % 2 === 0, 10)

      expect(improving.getAgentMetrics('a')!.trend).toBe('improving')
      expect(stable.getAgentMetrics('a')!.trend).toBe('stable')
      expect(improving.getAgentMetrics('a')!.confidence).toBeGreaterThan(
        stable.getAgentMetrics('a')!.confidence
      )
    })
  })

  // ---------------------------------------------------------------------
  // 3. Trend classification: real change vs. small fluctuation
  // ---------------------------------------------------------------------
  describe('trend classification', () => {
    it('classifies a clear improvement as improving', () => {
      recordPattern('a', 'fffffsssss')
      expect(learner.getAgentMetrics('a')!.trend).toBe('improving')
    })

    it('classifies a clear decline as declining', () => {
      recordPattern('a', 'sssssfffff')
      expect(learner.getAgentMetrics('a')!.trend).toBe('declining')
    })

    it('treats a small fluctuation as stable, not declining', () => {
      // 3/4 vs 2/2 → raw diff is -0.25 but statistically meaningless.
      recordPattern('a', 'ssff')
      expect(learner.getAgentMetrics('a')!.trend).toBe('stable')
    })

    it('treats an alternating pattern as stable', () => {
      recordPattern('a', 'sfsfsfsfsf')
      expect(learner.getAgentMetrics('a')!.trend).toBe('stable')
    })

    it('treats a perfectly constant success stream as stable', () => {
      recordPattern('a', 'ssssssssss')
      expect(learner.getAgentMetrics('a')!.trend).toBe('stable')
    })

    it('treats a perfectly constant failure stream as stable', () => {
      recordPattern('a', 'ffffffffff')
      expect(learner.getAgentMetrics('a')!.trend).toBe('stable')
    })

    it('is stable with fewer than 3 observations', () => {
      recordPattern('a', 'sf')
      expect(learner.getAgentMetrics('a')!.trend).toBe('stable')
    })

    it('is stable with no observations', () => {
      expect(learner.getAgentMetrics('a')).toBeUndefined()
    })

    it('only considers the configured trend window', () => {
      const local = new AdaptiveLearner({
        minTasksForLearning: 3,
        trendWindow: 4,
        enablePersistence: false,
      })
      const d = createDecision('impl-task', 'a')
      // 10 failures (old) then 4 successes (inside window)
      for (let i = 0; i < 10; i++) local.recordDecision(d, false, 10)
      for (let i = 0; i < 4; i++) local.recordDecision(d, true, 10)

      expect(local.getAgentMetrics('a')!.trend).toBe('stable')
    })

    it('tracks each agent independently', () => {
      recordPattern('up', 'fffffsssss')
      recordPattern('down', 'sssssfffff')

      expect(learner.getAgentMetrics('up')!.trend).toBe('improving')
      expect(learner.getAgentMetrics('down')!.trend).toBe('declining')
    })
  })

  // ---------------------------------------------------------------------
  // 4. Combined score / summary: agents must not tie
  // ---------------------------------------------------------------------
  describe('getSummary combined score', () => {
    it('breaks ties between agents with identical success rates', () => {
      // Same success rate (50%) but different sample sizes → different precision
      // → different confidence → different combined score.
      recordPattern('a', 'sssssfffff') // 10 samples
      recordPattern('b', 'sfsf') // 4 samples, same 50%

      const summary = learner.getSummary()
      expect(summary.topPerformers).toHaveLength(2)
      expect(summary.topPerformers[0].score).not.toBe(summary.topPerformers[1].score)
      // The agent with more evidence must win.
      expect(summary.topPerformers[0].agentId).toBe('a')
    })

    it('ranks a higher success rate first', () => {
      recordPattern('a', 'sssssfffff') // 50%
      recordPattern('b', 'ssssssssss') // 100%

      const summary = learner.getSummary()
      expect(summary.topPerformers[0].agentId).toBe('b')
    })

    it('ranks by descending score', () => {
      recordPattern('a', 'sssssssfff') // 70%
      recordPattern('b', 'ssssssssss') // 100%
      recordPattern('c', 'ffffffffff') // 0%

      const summary = learner.getSummary()
      const ids = summary.topPerformers.map(t => t.agentId)
      expect(ids[0]).toBe('b')
      expect(ids[ids.length - 1]).toBe('c')
    })

    it('excludes agents below the learning threshold', () => {
      recordPattern('a', 'sssssfffff')
      recordPattern('b', 's') // below minTasksForLearning

      const summary = learner.getSummary()
      expect(summary.agentsWithLearningData).toBe(1)
      expect(summary.topPerformers.map(t => t.agentId)).not.toContain('b')
    })

    it('caps topPerformers at 5 entries', () => {
      for (let i = 0; i < 8; i++) {
        recordPattern(`agent${i}`, 'sssssssfff')
      }

      const summary = learner.getSummary()
      expect(summary.topPerformers).toHaveLength(5)
    })

    it('averages the success rate across agents with data', () => {
      recordPattern('a', 'ssssssssss') // 100%
      recordPattern('b', 'ffffffffff') // 0%

      const summary = learner.getSummary()
      expect(summary.averageSuccessRate).toBeCloseTo(0.5)
    })

    it('reports zero average when no agent has learning data', () => {
      recordPattern('a', 's')
      const summary = learner.getSummary()
      expect(summary.averageSuccessRate).toBe(0)
      expect(summary.agentsWithLearningData).toBe(0)
    })

    it('counts total decisions across all agents', () => {
      recordPattern('a', 'sssss')
      recordPattern('b', 'fffff')
      expect(learner.getSummary().totalDecisions).toBe(10)
    })
  })

  // ---------------------------------------------------------------------
  // 5. getOptimizedWeights
  // ---------------------------------------------------------------------
  describe('getOptimizedWeights', () => {
    const twoAgents = () =>
      new Map([
        ['good', createMockAgent('good', 0.97)],
        ['bad', createMockAgent('bad', 0.3)],
      ])

    it('returns null when no agent has enough data', () => {
      expect(learner.getOptimizedWeights('implementation', twoAgents())).toBeNull()
    })

    it('returns null when no agent handles the task type', () => {
      const agents = new Map([['a', createMockAgent('a', 0.9, ['testing'])]])
      recordPattern('a', 'sssss', 'impl-task')

      expect(learner.getOptimizedWeights('implementation', agents)).toBeNull()
    })

    it('shifts weight towards performance when the average success rate is low', () => {
      const agents = twoAgents()
      recordPattern('good', 'sssssfffff')
      recordPattern('bad', 'fffffffff')

      const weights = learner.getOptimizedWeights('implementation', agents)!
      expect(weights.performance).toBeGreaterThan(weights.capability)
    })

    it('shifts weight towards capability when performance is excellent', () => {
      const agents = twoAgents()
      recordPattern('good', 'ssssssssssssssss')
      recordPattern('bad', 'ssssssssssssssss')

      const weights = learner.getOptimizedWeights('implementation', agents)!
      expect(weights.capability).toBeGreaterThan(weights.performance)
    })

    it('always returns weights that sum to 1', () => {
      const agents = twoAgents()
      recordPattern('good', 'sssssssfff')
      recordPattern('bad', 'fffssfffff')

      const weights = learner.getOptimizedWeights('implementation', agents)!
      const sum =
        weights.capability + weights.load + weights.performance + weights.response
      expect(sum).toBeCloseTo(1)
    })

    it('returns non-negative weights in every scenario', () => {
      const agents = twoAgents()
      recordPattern('good', 'ssssssssss')
      recordPattern('bad', 'ffffffffff')

      const weights = learner.getOptimizedWeights('implementation', agents)!
      for (const value of Object.values(weights)) {
        expect(value).toBeGreaterThanOrEqual(0)
      }
    })
  })

  // ---------------------------------------------------------------------
  // 6. Weight cache round-trip
  // ---------------------------------------------------------------------
  describe('weight cache', () => {
    it('stores and returns an applied weight', () => {
      learner.applyWeightAdjustments([
        {
          agentId: 'agent1',
          taskType: 'implementation',
          currentWeight: 1.0,
          suggestedWeight: 1.4,
          reason: 'test',
          confidence: 0.8,
        },
      ])

      expect(learner.getCachedWeight('agent1', 'implementation')).toBeCloseTo(1.4)
    })

    it('returns undefined for an unknown agent', () => {
      expect(learner.getCachedWeight('nobody', 'implementation')).toBeUndefined()
    })

    it('returns undefined for an unknown task type', () => {
      learner.applyWeightAdjustments([
        {
          agentId: 'agent1',
          taskType: 'implementation',
          currentWeight: 1.0,
          suggestedWeight: 1.4,
          reason: 'test',
          confidence: 0.8,
        },
      ])

      expect(learner.getCachedWeight('agent1', 'testing')).toBeUndefined()
    })

    it('overwrites a previously cached weight', () => {
      learner.applyWeightAdjustments([
        {
          agentId: 'agent1',
          taskType: 'implementation',
          currentWeight: 1.0,
          suggestedWeight: 1.4,
          reason: 'test',
          confidence: 0.8,
        },
      ])
      learner.applyWeightAdjustments([
        {
          agentId: 'agent1',
          taskType: 'implementation',
          currentWeight: 1.4,
          suggestedWeight: 0.8,
          reason: 'test',
          confidence: 0.8,
        },
      ])

      expect(learner.getCachedWeight('agent1', 'implementation')).toBeCloseTo(0.8)
    })

    it('clears the cache when clear() is called', () => {
      learner.applyWeightAdjustments([
        {
          agentId: 'agent1',
          taskType: 'implementation',
          currentWeight: 1.0,
          suggestedWeight: 1.4,
          reason: 'test',
          confidence: 0.8,
        },
      ])
      learner.clear()

      expect(learner.getCachedWeight('agent1', 'implementation')).toBeUndefined()
    })

    it('applies the real suggestions produced by getWeightAdjustments', () => {
      const agents = new Map([['agent1', createMockAgent('agent1', 0.98)]])
      recordPattern('agent1', 'ssssssssss')

      const adjustments = learner.getWeightAdjustments(agents)
      expect(adjustments.length).toBeGreaterThan(0)

      learner.applyWeightAdjustments(adjustments)
      expect(learner.getCachedWeight('agent1', 'implementation')).toBeCloseTo(
        adjustments[0].suggestedWeight
      )
    })
  })

  // ---------------------------------------------------------------------
  // 7. Metrics bookkeeping
  // ---------------------------------------------------------------------
  describe('metrics bookkeeping', () => {
    it('tracks assigned/completed/failed counts', () => {
      recordPattern('a', 'ssfsf')

      const m = learner.getAgentMetrics('a')!
      expect(m.totalAssigned).toBe(5)
      expect(m.totalCompleted).toBe(3)
      expect(m.totalFailed).toBe(2)
      expect(m.successRate).toBeCloseTo(0.6)
    })

    it('averages the completion time across recorded tasks', () => {
      const decision = createDecision('impl-task', 'a')
      learner.recordDecision(decision, true, 10)
      learner.recordDecision(decision, true, 20)

      expect(learner.getAgentMetrics('a')!.avgCompletionTime).toBeCloseTo(15)
    })

    it('attributes outcomes to the inferred task type', () => {
      recordPattern('a', 'sss', 'impl-task')

      const m = learner.getAgentMetrics('a')!
      expect(m.byTaskType.implementation.assigned).toBe(3)
      expect(m.byTaskType.implementation.completed).toBe(3)
      expect(m.byTaskType.implementation.successRate).toBeCloseTo(1)
    })

    it('falls back to the general task type for unrecognised ids', () => {
      recordPattern('a', 'sss', 'zzz-unknown')

      const m = learner.getAgentMetrics('a')!
      expect(m.byTaskType.general.assigned).toBe(3)
    })

    it('keeps a per-task-type success rate', () => {
      recordPattern('a', 'sss', 'impl-task')
      recordPattern('a', 'fff', 'test-task')

      const m = learner.getAgentMetrics('a')!
      expect(m.byTaskType.implementation.successRate).toBeCloseTo(1)
      expect(m.byTaskType.testing.successRate).toBeCloseTo(0)
    })

    it('updates the lastUpdated timestamp', () => {
      const before = Date.now()
      recordPattern('a', 'sss')
      expect(learner.getAgentMetrics('a')!.lastUpdated).toBeGreaterThanOrEqual(before)
    })

    it('resets every counter on clear()', () => {
      recordPattern('a', 'ssss')
      learner.clear()

      expect(learner.getAgentMetrics('a')).toBeUndefined()
      expect(learner.getAllMetrics().size).toBe(0)
      expect(learner.getSummary().totalDecisions).toBe(0)
    })
  })

  // ---------------------------------------------------------------------
  // 8. Export / config
  // ---------------------------------------------------------------------
  describe('export and configuration', () => {
    it('exports metrics, history and export time', () => {
      recordPattern('a', 'sss')
      const parsed = JSON.parse(learner.exportData())

      expect(parsed).toHaveProperty('metrics')
      expect(parsed).toHaveProperty('decisionHistory')
      expect(parsed).toHaveProperty('weightCache')
      expect(parsed).toHaveProperty('exportTime')
      expect(parsed.metrics).toHaveLength(1)
      expect(parsed.decisionHistory).toHaveLength(3)
    })

    it('honours a raised minTasksForLearning threshold', () => {
      learner.updateConfig({ minTasksForLearning: 10 })
      recordPattern('a', 'sssss')

      const agents = new Map([['a', createMockAgent('a', 0.98)]])
      expect(learner.getWeightAdjustments(agents)).toHaveLength(0)
    })

    it('honours a lowered minTasksForLearning threshold', () => {
      learner.updateConfig({ minTasksForLearning: 1 })
      recordPattern('a', 's')

      const agents = new Map([['a', createMockAgent('a', 0.98)]])
      // Still needs 3 samples for the task type itself.
      expect(learner.getWeightAdjustments(agents)).toHaveLength(0)
    })

    it('returns a copy of the config so callers cannot mutate it', () => {
      const config = learner.getConfig()
      config.minTasksForLearning = 999

      expect(learner.getConfig().minTasksForLearning).toBe(3)
    })

    it('applies a larger adjustmentFactor for a stronger suggested change', () => {
      const gentle = new AdaptiveLearner({
        minTasksForLearning: 3,
        adjustmentFactor: 0.1,
        enablePersistence: false,
      })
      const aggressive = new AdaptiveLearner({
        minTasksForLearning: 3,
        adjustmentFactor: 1.0,
        enablePersistence: false,
      })

      const pattern = 'ssssssssss'
      for (const ch of pattern) {
        const decision = createDecision('impl-task', 'a')
        gentle.recordDecision(decision, ch === 's', 10)
        aggressive.recordDecision(decision, ch === 's', 10)
      }

      const agents = new Map([['a', createMockAgent('a', 0.98)]])

      const gentleAdj = gentle.getWeightAdjustments(agents)[0]
      const aggressiveAdj = aggressive.getWeightAdjustments(agents)[0]

      expect(aggressiveAdj.suggestedWeight).toBeGreaterThan(gentleAdj.suggestedWeight)
    })
  })
})
