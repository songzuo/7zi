/**
 * Tests for agent capability model (config / createAgentCapability / initializeAgents)
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  AGENT_CAPABILITIES_CONFIG,
  createAgentCapability,
  initializeAgents,
  type AgentCapability,
  type AgentProvider,
  type TaskType,
} from '../agent-capability'

describe('agent-capability / AGENT_CAPABILITIES_CONFIG', () => {
  it('configures all eleven team members', () => {
    expect(Object.keys(AGENT_CAPABILITIES_CONFIG)).toHaveLength(11)
    expect(Object.keys(AGENT_CAPABILITIES_CONFIG)).toContain('architect')
    expect(Object.keys(AGENT_CAPABILITIES_CONFIG)).toContain('tester')
  })

  it('keeps agentId in sync with the config key', () => {
    for (const [key, config] of Object.entries(AGENT_CAPABILITIES_CONFIG)) {
      expect(config.agentId).toBe(key)
    }
  })

  it('uses only known providers', () => {
    const providers: AgentProvider[] = ['minimax', 'bailian', 'volcengine', 'self-claude']
    for (const config of Object.values(AGENT_CAPABILITIES_CONFIG)) {
      expect(providers).toContain(config.provider)
    }
  })

  it('every agent declares at least one task type and a positive concurrency', () => {
    for (const config of Object.values(AGENT_CAPABILITIES_CONFIG)) {
      expect(config.capabilities.taskTypes.length).toBeGreaterThan(0)
      expect(config.capabilities.concurrency).toBeGreaterThan(0)
      expect(config.capabilities.successRate).toBeGreaterThan(0)
      expect(config.capabilities.successRate).toBeLessThanOrEqual(1)
    }
  })

  it('every agent exposes optional performance metrics', () => {
    for (const config of Object.values(AGENT_CAPABILITIES_CONFIG)) {
      expect(config.metrics).toBeDefined()
      expect(config.metrics!.totalTasksCompleted).toBeGreaterThanOrEqual(0)
      expect(config.metrics!.errorRate).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('agent-capability / createAgentCapability', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('applies runtime defaults on top of the given config', () => {
    const agent = createAgentCapability(AGENT_CAPABILITIES_CONFIG.architect)
    expect(agent.currentLoad).toBe(0)
    expect(agent.availability).toBe(true)
    expect(agent.lastActiveTime).toBe(1_700_000_000_000)
  })

  it('preserves the supplied capabilities and metrics', () => {
    const agent = createAgentCapability(AGENT_CAPABILITIES_CONFIG.executor)
    expect(agent.name).toBe('Executor')
    expect(agent.capabilities.techStack).toContain('typescript')
    expect(agent.metrics!.totalTasksCompleted).toBe(120)
  })

  it('does not mutate the source config object', () => {
    const source = AGENT_CAPABILITIES_CONFIG.tester
    createAgentCapability(source)
    expect((source as Partial<AgentCapability>).currentLoad).toBeUndefined()
    expect((source as Partial<AgentCapability>).availability).toBeUndefined()
  })
})

describe('agent-capability / initializeAgents', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns a map keyed by agent id containing every configured agent', () => {
    const agents = initializeAgents()
    expect(agents.size).toBe(11)
    for (const [id, agent] of agents.entries()) {
      expect(agent.agentId).toBe(id)
    }
  })

  it('gives every agent zero load and available status', () => {
    const agents = initializeAgents()
    for (const agent of agents.values()) {
      expect(agent.currentLoad).toBe(0)
      expect(agent.availability).toBe(true)
      expect(agent.lastActiveTime).toBe(1_700_000_000_000)
    }
  })

  it('returns a fresh map on each call so instances are independent', () => {
    const a = initializeAgents()
    const b = initializeAgents()
    expect(a).not.toBe(b)
    a.get('architect')!.currentLoad = 50
    expect(b.get('architect')!.currentLoad).toBe(0)
  })

  it('maps task types to at least one capable agent', () => {
    const agents = initializeAgents()
    const allTypes: TaskType[] = [
      'architecture',
      'research',
      'implementation',
      'testing',
      'devops',
      'design',
      'marketing',
      'sales',
      'finance',
      'media',
      'general',
    ]
    for (const type of allTypes) {
      const capable = Array.from(agents.values()).filter(a =>
        a.capabilities.taskTypes.includes(type)
      )
      expect(capable.length).toBeGreaterThan(0)
    }
  })
})
