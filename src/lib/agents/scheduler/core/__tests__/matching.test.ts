/**
 * Tests for task matching algorithm (TaskMatcher)
 * @vitest-environment node
 */

import { describe, it, expect } from 'vitest'
import { TaskMatcher } from '../matching'
import type { AgentCapability } from '../../models/agent-capability'
import type { Task } from '../../models/task-model'

const makeAgent = (overrides: Partial<AgentCapability> = {}): AgentCapability => ({
  agentId: 'a1',
  name: 'Agent One',
  provider: 'self-claude',
  role: 'dev',
  capabilities: {
    techStack: ['typescript', 'jest'],
    taskTypes: ['implementation', 'testing'],
    concurrency: 3,
    avgResponseTime: 6,
    successRate: 0.95,
    specializations: ['unit-testing'],
  },
  currentLoad: 0,
  availability: true,
  lastActiveTime: 0,
  metrics: {
    totalTasksCompleted: 120,
    averageCompletionTime: 8,
    errorRate: 0.05,
  },
  ...overrides,
})

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 't1',
  type: 'implementation',
  priority: 'medium',
  requiredCapabilities: [],
  estimatedDuration: 30,
  dependencies: [],
  status: 'pending',
  createdAt: 0,
  title: 'task',
  ...overrides,
})

const agentsMap = (...agents: AgentCapability[]) =>
  new Map(agents.map(a => [a.agentId, a]))

describe('matching / findCandidates', () => {
  const matcher = new TaskMatcher()

  it('returns agents matching task type and requirements', () => {
    const agents = agentsMap(
      makeAgent({ agentId: 'yes' }),
      makeAgent({ agentId: 'no-type', capabilities: { ...makeAgent().capabilities, taskTypes: ['design'] } })
    )
    const candidates = matcher.findCandidates(makeTask(), agents)
    expect(candidates.map(c => c.agentId)).toEqual(['yes'])
  })

  it('excludes agents that are not available', () => {
    const agents = agentsMap(makeAgent({ availability: false }))
    expect(matcher.findCandidates(makeTask(), agents)).toHaveLength(0)
  })

  it('excludes agents missing required capabilities', () => {
    const agents = agentsMap(makeAgent())
    const task = makeTask({ requiredCapabilities: ['kubernetes'] })
    expect(matcher.findCandidates(task, agents)).toHaveLength(0)
  })

  it('matches required capabilities case-insensitively', () => {
    const agents = agentsMap(makeAgent())
    const task = makeTask({ requiredCapabilities: ['TypeScript'] })
    expect(matcher.findCandidates(task, agents)).toHaveLength(1)
  })

  it('matches a requirement covered only by a specialization', () => {
    const agents = agentsMap(makeAgent())
    const task = makeTask({ requiredCapabilities: ['unit-testing'] })
    expect(matcher.findCandidates(task, agents)).toHaveLength(1)
  })

  it('excludes agents whose load would exceed 90%', () => {
    const agents = agentsMap(makeAgent({ currentLoad: 50 }))
    const task = makeTask({ estimatedDuration: 30 }) // +50% load => 100%
    expect(matcher.findCandidates(task, agents)).toHaveLength(0)
  })
})

describe('matching / canHandleTask', () => {
  const matcher = new TaskMatcher()

  it('accepts an agent with capacity and matching type', () => {
    expect(matcher.canHandleTask(makeAgent(), makeTask())).toBe(true)
  })

  it('rejects an unavailable agent', () => {
    expect(matcher.canHandleTask(makeAgent({ availability: false }), makeTask())).toBe(false)
  })

  it('rejects when task type is not supported', () => {
    const agent = makeAgent()
    expect(matcher.canHandleTask(agent, makeTask({ type: 'marketing' }))).toBe(false)
  })

  it('accepts an agent with no specializations when requirement is in tech stack', () => {
    const agent = makeAgent({
      capabilities: { ...makeAgent().capabilities, specializations: undefined },
    })
    expect(matcher.canHandleTask(agent, makeTask({ requiredCapabilities: ['jest'] }))).toBe(true)
  })
})

describe('matching / calculateCapabilityScore', () => {
  const matcher = new TaskMatcher()

  it('awards 40 points for a task-type match and 40 for no requirements', () => {
    expect(matcher.calculateCapabilityScore(makeAgent(), makeTask())).toBe(80)
  })

  it('awards proportional points for partially matched requirements', () => {
    const task = makeTask({ requiredCapabilities: ['typescript', 'kubernetes'] })
    // 40 (type) + 20 (1/2 of 40) + 0 specialization bonus
    expect(matcher.calculateCapabilityScore(makeAgent(), task)).toBe(60)
  })

  it('adds the 20 point specialization bonus', () => {
    const task = makeTask({ requiredCapabilities: ['unit-testing'] })
    expect(matcher.calculateCapabilityScore(makeAgent(), task)).toBe(100)
  })

  it('gives no type points when the type does not match', () => {
    const task = makeTask({ type: 'marketing' })
    expect(matcher.calculateCapabilityScore(makeAgent(), task)).toBe(40)
  })
})

describe('matching / calculateLoadScore', () => {
  const matcher = new TaskMatcher()

  it('subtracts the task load from the remaining capacity', () => {
    // 100 - 0 - 50 = 50
    expect(matcher.calculateLoadScore(makeAgent(), makeTask({ estimatedDuration: 30 }))).toBe(50)
  })

  it('clamps at zero when the task exceeds the remaining capacity', () => {
    const agent = makeAgent({ currentLoad: 80 })
    expect(matcher.calculateLoadScore(agent, makeTask({ estimatedDuration: 60 }))).toBe(0)
  })

  it('clamps at 100 for a free agent and a zero-duration task', () => {
    expect(matcher.calculateLoadScore(makeAgent(), makeTask({ estimatedDuration: 0 }))).toBe(100)
  })
})

describe('matching / calculatePerformanceScore', () => {
  const matcher = new TaskMatcher()

  it('combines success rate with the experience bonus', () => {
    // 0.95*60 + 40 (>100 completed) = 97
    expect(matcher.calculatePerformanceScore(makeAgent())).toBeCloseTo(97, 5)
  })

  it('applies the moderate experience tier', () => {
    const agent = makeAgent({
      metrics: { totalTasksCompleted: 60, averageCompletionTime: 8, errorRate: 0.1 },
    })
    // 0.95*60 + 30 = 87
    expect(matcher.calculatePerformanceScore(agent)).toBeCloseTo(87, 5)
  })

  it('applies the minimal experience tier', () => {
    const agent = makeAgent({
      metrics: { totalTasksCompleted: 5, averageCompletionTime: 8, errorRate: 0.1 },
    })
    // 0.95*60 + 10 = 67
    expect(matcher.calculatePerformanceScore(agent)).toBeCloseTo(67, 5)
  })

  it('omits the experience bonus when metrics are absent', () => {
    const agent = makeAgent()
    delete agent.metrics
    expect(matcher.calculatePerformanceScore(agent)).toBeCloseTo(57, 5)
  })
})

describe('matching / calculateResponseScore', () => {
  const matcher = new TaskMatcher()

  it('scores 50 for a 6 second average response time', () => {
    expect(matcher.calculateResponseScore(makeAgent())).toBe(50)
  })

  it('scores 100 for a 2 second average response time', () => {
    const agent = makeAgent()
    agent.capabilities.avgResponseTime = 2
    expect(matcher.calculateResponseScore(agent)).toBe(100)
  })

  it('scores 0 for responses slower than 10 seconds', () => {
    const agent = makeAgent()
    agent.capabilities.avgResponseTime = 25
    expect(matcher.calculateResponseScore(agent)).toBe(0)
  })
})

describe('matching / calculateMatchScore', () => {
  const matcher = new TaskMatcher()

  it('applies the default weights 0.4/0.3/0.2/0.1', () => {
    const agent = makeAgent()
    const task = makeTask()
    const scores = matcher.calculateMatchScore(agent, task)
    // capability 80, load 50, performance 97, response 50
    // 80*0.4 + 50*0.3 + 97*0.2 + 50*0.1 = 32 + 15 + 19.4 + 5 = 71.4
    expect(scores.capability).toBe(80)
    expect(scores.load).toBe(50)
    expect(scores.performance).toBeCloseTo(97, 5)
    expect(scores.response).toBe(50)
    expect(scores.total).toBeCloseTo(71.4, 5)
  })

  it('honours custom weights', () => {
    const scores = matcher.calculateMatchScore(makeAgent(), makeTask(), {
      capability: 1,
      load: 0,
      performance: 0,
      response: 0,
    })
    expect(scores.total).toBeCloseTo(80, 5)
  })
})

describe('matching / rankCandidates', () => {
  const matcher = new TaskMatcher()

  it('sorts candidates by descending confidence and normalises to 0-1', () => {
    const task = makeTask()
    const fast = makeAgent({ agentId: 'fast' })
    fast.capabilities.avgResponseTime = 2
    const slow = makeAgent({ agentId: 'slow' })
    slow.capabilities.avgResponseTime = 9

    const ranked = matcher.rankCandidates(task, [slow, fast])
    expect(ranked[0].agentId).toBe('fast')
    expect(ranked[1].agentId).toBe('slow')
    for (const r of ranked) {
      expect(r.confidence).toBeGreaterThanOrEqual(0)
      expect(r.confidence).toBeLessThanOrEqual(1)
    }
  })

  it('produces human readable reasoning strings', () => {
    const ranked = matcher.rankCandidates(makeTask(), [makeAgent()])
    expect(ranked[0].reasons.length).toBeGreaterThan(0)
    expect(ranked[0].reasons.join(' ')).toMatch(/capability match/)
  })
})

describe('matching / candidate selection helpers', () => {
  const matcher = new TaskMatcher()

  it('getTopCandidates returns the first N entries', () => {
    const agents = [makeAgent({ agentId: 'x' }), makeAgent({ agentId: 'y' }), makeAgent({ agentId: 'z' })]
    const ranked = matcher.rankCandidates(makeTask(), agents)
    expect(matcher.getTopCandidates(ranked, 2)).toHaveLength(2)
  })

  it('getAlternativeCandidates skips the top choice', () => {
    const agents = [makeAgent({ agentId: 'x' }), makeAgent({ agentId: 'y' }), makeAgent({ agentId: 'z' })]
    const ranked = matcher.rankCandidates(makeTask(), agents)
    const alternatives = matcher.getAlternativeCandidates(ranked, 2)
    expect(alternatives).not.toContain(ranked[0].agentId)
    expect(alternatives).toHaveLength(2)
  })

  it('findBestCandidate returns null when nobody qualifies', () => {
    const agents = agentsMap(makeAgent({ availability: false }))
    expect(matcher.findBestCandidate(makeTask(), agents)).toBeNull()
  })

  it('findBestCandidate returns the highest ranked candidate', () => {
    const agents = agentsMap(makeAgent({ agentId: 'only' }))
    const best = matcher.findBestCandidate(makeTask(), agents)
    expect(best!.agentId).toBe('only')
    expect(best!.agentName).toBe('Agent One')
  })

  it('isNoAgentAvailable reflects the candidate search', () => {
    expect(matcher.isNoAgentAvailable(makeTask(), agentsMap(makeAgent()))).toBe(false)
    expect(
      matcher.isNoAgentAvailable(makeTask(), agentsMap(makeAgent({ availability: false })))
    ).toBe(true)
  })
})
