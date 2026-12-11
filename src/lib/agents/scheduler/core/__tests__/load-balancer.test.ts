/**
 * Tests for load balancer
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { LoadBalancer } from '../load-balancer'
import type { AgentCapability } from '../../models/agent-capability'
import type { Task } from '../../models/task-model'

const makeAgent = (overrides: Partial<AgentCapability> = {}): AgentCapability => ({
  agentId: 'a1',
  name: 'Agent One',
  provider: 'self-claude',
  role: 'dev',
  capabilities: {
    techStack: ['typescript'],
    taskTypes: ['implementation'],
    concurrency: 3,
    avgResponseTime: 6,
    successRate: 0.95,
  },
  currentLoad: 0,
  availability: true,
  lastActiveTime: 0,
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

describe('load-balancer / configuration', () => {
  it('exposes the default configuration', () => {
    const lb = new LoadBalancer()
    const config = lb.getConfig()
    expect(config.maxLoadThreshold).toBe(90)
    expect(config.busyThreshold).toBe(70)
    expect(config.preferLowLoad).toBe(true)
    expect(config.considerSpecialization).toBe(true)
  })

  it('accepts partial overrides in the constructor', () => {
    const lb = new LoadBalancer({ maxLoadThreshold: 50 })
    expect(lb.getConfig().maxLoadThreshold).toBe(50)
    expect(lb.getConfig().busyThreshold).toBe(70)
  })

  it('updateConfig merges into the existing configuration', () => {
    const lb = new LoadBalancer()
    lb.updateConfig({ busyThreshold: 40 })
    expect(lb.getConfig().busyThreshold).toBe(40)
    expect(lb.getConfig().maxLoadThreshold).toBe(90)
  })

  it('getConfig returns a copy that does not mutate the internal state', () => {
    const lb = new LoadBalancer()
    const config = lb.getConfig()
    config.maxLoadThreshold = 1
    expect(lb.getConfig().maxLoadThreshold).toBe(90)
  })
})

describe('load-balancer / load arithmetic', () => {
  it('calculateNewLoad adds the task duration as a percentage', () => {
    const lb = new LoadBalancer()
    expect(lb.calculateNewLoad(makeAgent({ currentLoad: 10 }), makeTask({ estimatedDuration: 30 }))).toBe(
      60
    )
  })

  it('isAgentAtCapacity respects the max load threshold', () => {
    const lb = new LoadBalancer()
    expect(lb.isAgentAtCapacity(makeAgent({ currentLoad: 50 }), makeTask({ estimatedDuration: 60 }))).toBe(
      true
    )
    expect(lb.isAgentAtCapacity(makeAgent({ currentLoad: 50 }), makeTask({ estimatedDuration: 15 }))).toBe(
      false
    )
  })

  it('isAgentBusy respects the busy threshold', () => {
    const lb = new LoadBalancer()
    expect(lb.isAgentBusy(makeAgent({ currentLoad: 70 }))).toBe(true)
    expect(lb.isAgentBusy(makeAgent({ currentLoad: 69 }))).toBe(false)
  })

  it('updateAgentLoad clamps the load to 0..100', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(makeAgent({ currentLoad: 95 }))
    lb.updateAgentLoad(agents, 'a1', 50)
    expect(agents.get('a1')!.currentLoad).toBe(100)

    lb.updateAgentLoad(agents, 'a1', -500)
    expect(agents.get('a1')!.currentLoad).toBe(0)
  })

  it('updateAgentLoad ignores unknown agent ids', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(makeAgent())
    expect(() => lb.updateAgentLoad(agents, 'ghost', 10)).not.toThrow()
  })
})

describe('load-balancer / agent selection', () => {
  let lb: LoadBalancer

  beforeEach(() => {
    lb = new LoadBalancer()
  })

  it('getAvailableAgents filters out agents at capacity or unavailable', () => {
    const agents = agentsMap(
      makeAgent({ agentId: 'ok', currentLoad: 0 }),
      makeAgent({ agentId: 'busy', currentLoad: 95 }),
      makeAgent({ agentId: 'off', availability: false })
    )
    expect(lb.getAvailableAgents(agents, makeTask()).map(a => a.agentId)).toEqual(['ok'])
  })

  it('getLeastLoadedAgent returns null for an empty list', () => {
    expect(lb.getLeastLoadedAgent([])).toBeNull()
  })

  it('getLeastLoadedAgent returns the agent with the smallest load', () => {
    const agents = [makeAgent({ agentId: 'x', currentLoad: 50 }), makeAgent({ agentId: 'y', currentLoad: 10 })]
    expect(lb.getLeastLoadedAgent(agents)!.agentId).toBe('y')
  })

  it('getLeastLoadedAgents returns the N lightest agents in ascending order', () => {
    const agents = [
      makeAgent({ agentId: 'x', currentLoad: 50 }),
      makeAgent({ agentId: 'y', currentLoad: 10 }),
      makeAgent({ agentId: 'z', currentLoad: 30 }),
    ]
    expect(lb.getLeastLoadedAgents(agents, 2).map(a => a.agentId)).toEqual(['y', 'z'])
  })

  it('getAgentsByAvailability puts available agents first, then by load', () => {
    const agents = agentsMap(
      makeAgent({ agentId: 'busy', currentLoad: 80 }),
      makeAgent({ agentId: 'idle', currentLoad: 5 }),
      makeAgent({ agentId: 'off', availability: false, currentLoad: 0 })
    )
    expect(lb.getAgentsByAvailability(agents).map(a => a.agentId)).toEqual(['idle', 'busy', 'off'])
  })
})

describe('load-balancer / balanceLoad', () => {
  let lb: LoadBalancer

  beforeEach(() => {
    lb = new LoadBalancer()
  })

  it('returns an empty result when no agent has capacity', () => {
    const agents = agentsMap(makeAgent({ currentLoad: 95 }))
    const result = lb.balanceLoad(agents, makeTask())
    expect(result.recommendedAgents).toEqual([])
    expect(result.agentLoads.size).toBe(0)
    expect(result.reasoning).toMatch(/No agents available/)
  })

  it('recommends candidates ordered by ascending current load', () => {
    const agents = agentsMap(
      makeAgent({ agentId: 'heavy', currentLoad: 60 }),
      makeAgent({ agentId: 'light', currentLoad: 10 })
    )
    const result = lb.balanceLoad(agents, makeTask({ estimatedDuration: 15 }))
    expect(result.recommendedAgents[0]).toBe('light')
    expect(result.recommendedAgents).toHaveLength(2)
  })

  it('reports the projected load for every recommended agent', () => {
    const agents = agentsMap(makeAgent({ agentId: 'a', currentLoad: 10 }))
    const result = lb.balanceLoad(agents, makeTask({ estimatedDuration: 30 }))
    expect(result.agentLoads.get('a')).toBe(60)
  })

  it('restricts the candidate set when candidate ids are supplied', () => {
    const agents = agentsMap(
      makeAgent({ agentId: 'a', currentLoad: 10 }),
      makeAgent({ agentId: 'b', currentLoad: 20 })
    )
    const result = lb.balanceLoad(agents, makeTask(), ['b'])
    expect(result.recommendedAgents).toEqual(['b'])
  })

  it('ignores candidate ids that are not registered', () => {
    const agents = agentsMap(makeAgent({ agentId: 'a' }))
    const result = lb.balanceLoad(agents, makeTask(), ['ghost'])
    expect(result.recommendedAgents).toEqual([])
  })

  it('produces a reasoning string mentioning the selected agent', () => {
    const agents = agentsMap(makeAgent({ agentId: 'a', name: 'Alpha', currentLoad: 10 }))
    const result = lb.balanceLoad(agents, makeTask())
    expect(result.reasoning).toContain('Alpha')
    expect(result.reasoning).toContain('%')
  })

  it('omits the low-load preference note when preferLowLoad is disabled', () => {
    const noPref = new LoadBalancer({ preferLowLoad: false })
    const agents = agentsMap(makeAgent({ agentId: 'a', name: 'Alpha' }))
    const result = noPref.balanceLoad(agents, makeTask())
    expect(result.reasoning).not.toContain('Preferencing low-load agent')
  })
})

describe('load-balancer / redistributeTasks', () => {
  it('returns candidates that are not the overloaded agent and have capacity', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(
      makeAgent({ agentId: 'over', currentLoad: 95 }),
      makeAgent({ agentId: 'free', currentLoad: 0 }),
      makeAgent({ agentId: 'full', currentLoad: 95 })
    )
    expect(lb.redistributeTasks('over', agents, makeTask())).toEqual(['free'])
  })

  it('returns an empty list for an unknown overloaded agent', () => {
    const lb = new LoadBalancer()
    expect(lb.redistributeTasks('ghost', agentsMap(makeAgent()), makeTask())).toEqual([])
  })
})

describe('load-balancer / performance history', () => {
  it('returns null for an agent with no recorded history', () => {
    const lb = new LoadBalancer()
    expect(lb.getAgentPerformance('a1')).toBeNull()
  })

  it('tracks completed and failed counts with a success rate', () => {
    const lb = new LoadBalancer()
    lb.recordTaskCompletion('a1', true)
    lb.recordTaskCompletion('a1', true)
    lb.recordTaskCompletion('a1', false)
    const perf = lb.getAgentPerformance('a1')!
    expect(perf.completed).toBe(2)
    expect(perf.failed).toBe(1)
    expect(perf.total).toBe(3)
    expect(perf.successRate).toBeCloseTo(2 / 3, 5)
  })

  it('reset clears the recorded history', () => {
    const lb = new LoadBalancer()
    lb.recordTaskCompletion('a1', true)
    lb.reset()
    expect(lb.getAgentPerformance('a1')).toBeNull()
  })
})

describe('load-balancer / statistics and scaling', () => {
  it('getLoadStats aggregates total, average, min and max load', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(
      makeAgent({ agentId: 'a', currentLoad: 10 }),
      makeAgent({ agentId: 'b', currentLoad: 30 })
    )
    const stats = lb.getLoadStats(agents)
    expect(stats.totalLoad).toBe(40)
    expect(stats.averageLoad).toBe(20)
    expect(stats.maxLoad).toBe(30)
    expect(stats.minLoad).toBe(10)
  })

  it('classifies overloaded, busy and idle agents', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(
      makeAgent({ agentId: 'over', currentLoad: 95 }),
      makeAgent({ agentId: 'busy', currentLoad: 75 }),
      makeAgent({ agentId: 'idle', currentLoad: 5 })
    )
    const stats = lb.getLoadStats(agents)
    expect(stats.overloadedAgents).toEqual(['over'])
    expect(stats.busyAgents).toEqual(['over', 'busy'])
    expect(stats.idleAgents).toEqual(['idle'])
  })

  it('detects an overloaded system by average load', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(
      makeAgent({ agentId: 'a', currentLoad: 95 }),
      makeAgent({ agentId: 'b', currentLoad: 95 })
    )
    expect(lb.isSystemOverloaded(agents)).toBe(true)
  })

  it('does not consider a lightly loaded system overloaded', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(makeAgent({ currentLoad: 10 }))
    expect(lb.isSystemOverloaded(agents)).toBe(false)
  })

  it('suggests scale-up when the system is overloaded', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(
      makeAgent({ agentId: 'a', currentLoad: 95 }),
      makeAgent({ agentId: 'b', currentLoad: 95 })
    )
    const suggestion = lb.suggestScaling(agents)
    expect(suggestion.action).toBe('scale-up')
    expect(suggestion.targetAgentCount).toBeGreaterThan(agents.size)
  })

  it('suggests scale-down when the system is underutilized', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(
      makeAgent({ agentId: 'a', currentLoad: 5 }),
      makeAgent({ agentId: 'b', currentLoad: 5 }),
      makeAgent({ agentId: 'c', currentLoad: 5 }),
      makeAgent({ agentId: 'd', currentLoad: 5 })
    )
    const suggestion = lb.suggestScaling(agents)
    expect(suggestion.action).toBe('scale-down')
    expect(suggestion.targetAgentCount).toBeLessThan(agents.size)
  })

  it('suggests no change for a balanced system', () => {
    const lb = new LoadBalancer()
    const agents = agentsMap(
      makeAgent({ agentId: 'a', currentLoad: 50 }),
      makeAgent({ agentId: 'b', currentLoad: 55 })
    )
    const suggestion = lb.suggestScaling(agents)
    expect(suggestion.action).toBe('none')
    expect(suggestion.reason).toMatch(/balanced/)
  })
})
