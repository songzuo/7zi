/**
 * Tests for AgentScheduler core orchestration
 * @vitest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { AgentScheduler } from '../scheduler'
import { createTask } from '../../models/task-model'

const NOW = 1_700_000_000_000

describe('scheduler / construction', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('initializes with the eleven configured agents', () => {
    const scheduler = new AgentScheduler()
    expect(scheduler.getAgents().size).toBe(11)
  })

  it('starts with an empty task queue', () => {
    const scheduler = new AgentScheduler()
    expect(scheduler.getAllTasks()).toHaveLength(0)
    expect(scheduler.getPendingTasks()).toHaveLength(0)
  })

  it('exposes agents by id', () => {
    const scheduler = new AgentScheduler()
    expect(scheduler.getAgent('architect')).toBeDefined()
    expect(scheduler.getAgent('nope')).toBeUndefined()
  })

  it('returns a copy of the agent map', () => {
    const scheduler = new AgentScheduler()
    const agents = scheduler.getAgents()
    agents.clear()
    expect(scheduler.getAgents().size).toBe(11)
  })
})

describe('scheduler / task management', () => {
  let scheduler: AgentScheduler

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    scheduler = new AgentScheduler({ autoSchedule: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('adds a task and reads it back', () => {
    const task = createTask({ id: 't1', type: 'testing', title: 'Write tests' })
    scheduler.addTask(task)
    expect(scheduler.getTask('t1')!.title).toBe('Write tests')
  })

  it('adds multiple tasks at once', () => {
    scheduler.addTasks([
      createTask({ id: 'a', type: 'testing', title: 'a' }),
      createTask({ id: 'b', type: 'testing', title: 'b' }),
    ])
    expect(scheduler.getAllTasks()).toHaveLength(2)
  })

  it('filters tasks by status', () => {
    scheduler.addTask(createTask({ id: 'a', type: 'testing', title: 'a' }))
    expect(scheduler.getTasksByStatus('pending')).toHaveLength(1)
    expect(scheduler.getTasksByStatus('completed')).toHaveLength(0)
  })

  it('reports task statistics', () => {
    scheduler.addTask(createTask({ id: 'a', type: 'testing', title: 'a' }))
    expect(scheduler.getTaskStats().total).toBe(1)
  })

  it('clearTasks removes every task but keeps the agents', () => {
    scheduler.addTask(createTask({ id: 'a', type: 'testing', title: 'a' }))
    scheduler.clearTasks()
    expect(scheduler.getAllTasks()).toHaveLength(0)
    expect(scheduler.getAgents().size).toBe(11)
  })
})

describe('scheduler / scheduleTask', () => {
  let scheduler: AgentScheduler

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    scheduler = new AgentScheduler({ autoSchedule: false, enableLearning: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns null for an unknown task id', async () => {
    expect(await scheduler.scheduleTask('ghost')).toBeNull()
  })

  it('schedules a task onto a capable agent and records the decision', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    const decision = await scheduler.scheduleTask('t1')
    expect(decision).not.toBeNull()
    expect(decision!.assignedAgent).toBeTruthy()
    expect(decision!.confidence).toBeGreaterThan(0)
    expect(decision!.scores.total).toBeGreaterThan(0)
  })

  it('marks the task as assigned and charges the agent load', async () => {
    scheduler.addTask(
      createTask({ id: 't1', type: 'testing', title: 'test', estimatedDuration: 30 })
    )
    const decision = await scheduler.scheduleTask('t1')
    expect(scheduler.getTask('t1')!.status).toBe('assigned')
    expect(scheduler.getTask('t1')!.assignedAgent).toBe(decision!.assignedAgent)
    expect(scheduler.getAgent(decision!.assignedAgent)!.currentLoad).toBeCloseTo(50, 5)
  })

  it('returns null when dependencies are not satisfied', async () => {
    scheduler.addTask(
      createTask({ id: 't1', type: 'testing', title: 'test', dependencies: ['missing'] })
    )
    expect(await scheduler.scheduleTask('t1')).toBeNull()
  })

  it('returns null when no agent can handle the task type', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'media', title: 'm' }))
    // media is handled by the media agent, but with an impossible capability requirement
    scheduler.addTask(
      createTask({ id: 't2', type: 'media', title: 'm2', requiredCapabilities: ['quantum'] })
    )
    expect(await scheduler.scheduleTask('t2')).toBeNull()
  })

  it('estimates the completion timestamp from the task duration', async () => {
    scheduler.addTask(
      createTask({ id: 't1', type: 'testing', title: 'test', estimatedDuration: 15 })
    )
    const decision = await scheduler.scheduleTask('t1')
    expect(decision!.estimatedCompletion).toBe(NOW + 15 * 60 * 1000)
  })

  it('lists alternative agents excluding the chosen one', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    const decision = await scheduler.scheduleTask('t1')
    expect(decision!.alternativeAgents).not.toContain(decision!.assignedAgent)
  })

  it('records the decision in the schedule history', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    await scheduler.scheduleTask('t1')
    expect(scheduler.getScheduleHistory().getAllDecisions()).toHaveLength(1)
    expect(scheduler.getMetrics().totalDecisions).toBe(1)
  })
})

describe('scheduler / scheduleNextBatch', () => {
  let scheduler: AgentScheduler

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    scheduler = new AgentScheduler({ autoSchedule: false, enableLearning: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns an empty successful result when nothing is pending', async () => {
    const result = await scheduler.scheduleNextBatch()
    expect(result.success).toBe(true)
    expect(result.scheduled).toHaveLength(0)
    expect(result.stats.totalPending).toBe(0)
  })

  it('schedules pending tasks and reports the statistics', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    scheduler.addTask(createTask({ id: 't2', type: 'testing', title: 'test2' }))
    const result = await scheduler.scheduleNextBatch()
    expect(result.scheduled).toHaveLength(2)
    expect(result.failed).toHaveLength(0)
    expect(result.stats.totalPending).toBe(2)
    expect(result.stats.totalScheduled).toBe(2)
  })

  it('reports a failure when no agent can serve a task', async () => {
    scheduler.addTask(
      createTask({ id: 't1', type: 'media', title: 'm', requiredCapabilities: ['quantum'] })
    )
    const result = await scheduler.scheduleNextBatch()
    expect(result.success).toBe(false)
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0].reason).toMatch(/No suitable agent/)
  })

  it('respects the configured max batch size', async () => {
    const small = new AgentScheduler({ autoSchedule: false, enableLearning: false, maxBatchSize: 1 })
    small.addTask(createTask({ id: 't1', type: 'testing', title: 'a' }))
    small.addTask(createTask({ id: 't2', type: 'testing', title: 'b' }))
    const result = await small.scheduleNextBatch()
    expect(result.scheduled).toHaveLength(1)
    expect(result.stats.totalPending).toBe(2)
  })
})

describe('scheduler / manual assignment', () => {
  let scheduler: AgentScheduler

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    scheduler = new AgentScheduler({ autoSchedule: false, enableLearning: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('assigns a task manually with full confidence', () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    const decision = scheduler.manualAssign('t1', 'tester', 'user-1')
    expect(decision!.assignedAgent).toBe('tester')
    expect(decision!.confidence).toBe(1)
    expect(decision!.manualOverride).toBe(true)
    expect(decision!.overrideBy).toBe('user-1')
    expect(scheduler.getTask('t1')!.assignedAgent).toBe('tester')
  })

  it('throws when manual override is disabled', () => {
    const strict = new AgentScheduler({ autoSchedule: false, allowManualOverride: false })
    strict.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    expect(() => strict.manualAssign('t1', 'tester', 'u')).toThrow(/not allowed/)
  })

  it('throws for an unknown task', () => {
    expect(() => scheduler.manualAssign('ghost', 'tester', 'u')).toThrow(/not found/)
  })

  it('throws for an unknown agent', () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    expect(() => scheduler.manualAssign('t1', 'nobody', 'u')).toThrow(/Agent nobody not found/)
  })

  it('throws when the agent is unavailable', () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    scheduler.setAgentAvailability('tester', false)
    expect(() => scheduler.manualAssign('t1', 'tester', 'u')).toThrow(/not available/)
  })

  it('throws when the agent lacks capacity', () => {
    scheduler.addTask(
      createTask({ id: 't1', type: 'testing', title: 'test', estimatedDuration: 120 })
    )
    expect(() => scheduler.manualAssign('t1', 'tester', 'u')).toThrow(/sufficient capacity/)
  })
})

describe('scheduler / task lifecycle', () => {
  let scheduler: AgentScheduler

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    scheduler = new AgentScheduler({ autoSchedule: false, enableLearning: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('startTask moves the task to in_progress', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    await scheduler.scheduleTask('t1')
    scheduler.startTask('t1')
    expect(scheduler.getTask('t1')!.status).toBe('in_progress')
  })

  it('completeTask marks the task completed and releases the agent load', async () => {
    scheduler.addTask(
      createTask({ id: 't1', type: 'testing', title: 'test', estimatedDuration: 30 })
    )
    const decision = await scheduler.scheduleTask('t1')
    scheduler.completeTask('t1')
    expect(scheduler.getTask('t1')!.status).toBe('completed')
    expect(scheduler.getAgent(decision!.assignedAgent)!.currentLoad).toBe(0)
    expect(scheduler.getMetrics().agentUtilization[decision!.assignedAgent].completed).toBe(1)
  })

  it('failTask records the error and the failed metric', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    const decision = await scheduler.scheduleTask('t1')
    scheduler.failTask('t1', 'boom')
    expect(scheduler.getTask('t1')!.status).toBe('failed')
    expect(scheduler.getTask('t1')!.error).toBe('boom')
    expect(scheduler.getMetrics().agentUtilization[decision!.assignedAgent].failed).toBe(1)
  })

  it('completeTask and failTask ignore unassigned tasks', () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    expect(() => scheduler.completeTask('t1')).not.toThrow()
    expect(() => scheduler.failTask('t1', 'x')).not.toThrow()
    expect(scheduler.getTask('t1')!.status).toBe('pending')
  })

  it('reassignTask reschedules a failed task', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    await scheduler.scheduleTask('t1')
    scheduler.failTask('t1', 'boom')
    const decision = await scheduler.reassignTask('t1')
    expect(decision).not.toBeNull()
    expect(scheduler.getTask('t1')!.status).toBe('assigned')
    expect(scheduler.getTask('t1')!.error).toBeUndefined()
  })

  it('reassignTask returns null for an unknown task', async () => {
    expect(await scheduler.reassignTask('ghost')).toBeNull()
  })
})

describe('scheduler / agents and state', () => {
  let scheduler: AgentScheduler

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    scheduler = new AgentScheduler({ autoSchedule: false, enableLearning: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('setAgentAvailability toggles the agent flag', () => {
    scheduler.setAgentAvailability('architect', false)
    expect(scheduler.getAgent('architect')!.availability).toBe(false)
    scheduler.setAgentAvailability('architect', true)
    expect(scheduler.getAgent('architect')!.availability).toBe(true)
  })

  it('setAgentAvailability ignores unknown agents', () => {
    expect(() => scheduler.setAgentAvailability('ghost', false)).not.toThrow()
  })

  it('reports load statistics and scaling suggestions', () => {
    expect(scheduler.getLoadStats().totalLoad).toBe(0)
    // 11 idle agents => underutilised, so the balancer proposes scaling down
    expect(scheduler.getScalingSuggestion().action).toBe('scale-down')
  })

  it('reset clears tasks, decisions and agent loads', async () => {
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    await scheduler.scheduleTask('t1')
    scheduler.reset()
    expect(scheduler.getAllTasks()).toHaveLength(0)
    expect(scheduler.getScheduleHistory().getAllDecisions()).toHaveLength(0)
    expect(scheduler.getAgents().get('tester')!.currentLoad).toBe(0)
  })

  it('exports the scheduler state as JSON', () => {
    const parsed = JSON.parse(scheduler.export())
    expect(parsed.config).toBeDefined()
    expect(parsed.agents).toHaveLength(11)
    expect(Array.isArray(parsed.tasks)).toBe(true)
  })
})

describe('scheduler / auto scheduling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs the scheduler on the configured interval', async () => {
    const scheduler = new AgentScheduler({
      autoSchedule: true,
      schedulingInterval: 1000,
      enableLearning: false,
    })
    scheduler.initialize()
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))

    await vi.advanceTimersByTimeAsync(1000)
    expect(scheduler.getTask('t1')!.status).toBe('assigned')

    scheduler.shutdown()
  })

  it('shutdown stops the interval', async () => {
    const scheduler = new AgentScheduler({
      autoSchedule: true,
      schedulingInterval: 1000,
      enableLearning: false,
    })
    scheduler.shutdown()
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    await vi.advanceTimersByTimeAsync(3000)
    expect(scheduler.getTask('t1')!.status).toBe('pending')
  })

  it('updateConfig can disable auto scheduling', async () => {
    const scheduler = new AgentScheduler({
      autoSchedule: true,
      schedulingInterval: 1000,
      enableLearning: false,
    })
    scheduler.updateConfig({ autoSchedule: false })
    scheduler.addTask(createTask({ id: 't1', type: 'testing', title: 'test' }))
    await vi.advanceTimersByTimeAsync(3000)
    expect(scheduler.getTask('t1')!.status).toBe('pending')
    scheduler.shutdown()
  })
})

describe('scheduler / learning integration', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('exposes the learner and its summary', () => {
    const scheduler = new AgentScheduler({ autoSchedule: false })
    expect(scheduler.getLearner()).toBeDefined()
    expect(scheduler.getLearningSummary()).toBeDefined()
  })

  it('applies weight adjustments without throwing', () => {
    const scheduler = new AgentScheduler({ autoSchedule: false })
    expect(() => scheduler.applyWeightAdjustments()).not.toThrow()
    expect(Array.isArray(scheduler.getWeightAdjustments())).toBe(true)
  })
})
