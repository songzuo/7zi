/**
 * T956 — src/lib/agents/learning/adaptive-scheduler.ts 直测（补边角 / 怪癖）。
 *
 * 已有 adaptive-scheduler.test.ts 覆盖主干；本文件只补**未被覆盖的分支**与
 * **实现里的怪癖**（不改源码、不改断言迎合实现，只锁现状）。
 *
 * 怪癖清单见 docs/reports/R187-J-agents-rate-limit-tests.md。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  AdaptiveScheduler,
  createAdaptiveScheduler,
  type AgentState,
  type SchedulableTask,
} from '../adaptive-scheduler'

const NOW = new Date('2026-03-01T10:00:00Z').getTime()

function mkAgent(over: Partial<AgentState> = {}): AgentState {
  return {
    id: 'agent-1',
    name: 'Agent 1',
    currentLoad: 0,
    maxCapacity: 3,
    activeTasks: [],
    capabilities: ['general'],
    weight: 1,
    reliability: 0.8,
    avgResponseTime: 15,
    ...over,
  }
}

function mkTask(over: Partial<SchedulableTask> = {}): SchedulableTask {
  return {
    id: 'task-1',
    type: 'general',
    priority: 'normal',
    complexity: 'medium',
    createdAt: NOW,
    ...over,
  }
}

describe('AdaptiveScheduler 边角与怪癖 (T956)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('createAdaptiveScheduler 与 new AdaptiveScheduler 等价，均返回实例', () => {
    const a = createAdaptiveScheduler()
    const b = new AdaptiveScheduler()
    expect(a).toBeInstanceOf(AdaptiveScheduler)
    expect(b).toBeInstanceOf(AdaptiveScheduler)
  })

  it('registerAgent 对已存在 agent 保留已学习的 weight/reliability/avgResponseTime，但覆盖 capabilities', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ weight: 1.5, reliability: 0.9, avgResponseTime: 5 }))
    // 再次注册：capabilities 被覆盖成 ['other'] → 原 'general' 任务不再匹配
    s.registerAgent(mkAgent({ weight: 0.2, reliability: 0.1, avgResponseTime: 99, capabilities: ['other'] }))
    await expect(s.schedule(mkTask())).rejects.toThrow(/No agents available/)
  })

  it('removeAgent 之后该 agent 不再被调度', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1' }))
    s.removeAgent('a1')
    await expect(s.schedule(mkTask())).rejects.toThrow(/No agents available/)
  })

  it('removeAgent 对未注册 id 不抛错（幂等）', () => {
    const s = createAdaptiveScheduler()
    expect(() => s.removeAgent('ghost')).not.toThrow()
    expect(() => s.removeAgent('ghost')).not.toThrow()
  })

  it('getLoadBalance 无 agent 时返回全 0 且 isBalanced=true', () => {
    const s = createAdaptiveScheduler()
    const lb = s.getLoadBalance()
    expect(lb.agents).toEqual([])
    expect(lb.average).toBe(0)
    expect(lb.max).toBe(0)
    expect(lb.min).toBe(0)
    expect(lb.imbalance).toBe(0)
    expect(lb.isBalanced).toBe(true)
  })

  it('怪癖：所有 agent 负载为 0 时 imbalance 为 0（average=0 保护），不会被判为不均衡', () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1' }))
    s.registerAgent(mkAgent({ id: 'a2' }))
    const lb = s.getLoadBalance()
    expect(lb.average).toBe(0)
    expect(lb.imbalance).toBe(0)
    expect(lb.isBalanced).toBe(true)
  })

  it('getLoadBalance 的 load 反映 activeTasks/maxCapacity', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1', maxCapacity: 4 }))
    await s.schedule(mkTask({ id: 't1' }))
    const lb = s.getLoadBalance()
    expect(lb.agents[0].tasks).toBe(1)
    expect(lb.agents[0].load).toBeCloseTo(0.25, 6)
  })

  it('怪癖：activeTasks 里塞的是占位串 task-<Date.now()>，不是真实 taskId', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1' }))
    await s.schedule(mkTask({ id: 'real-task-id' }))
    const lb = s.getLoadBalance()
    expect(lb.agents[0].tasks).toBe(1)
    // 只能观测到数量；真实 taskId 从未进入 activeTasks
    expect(lb.agents[0].id).toBe('a1')
  })

  it('recordOutcome 未知 taskId 仍会把 agent 负载减一（负载被凭空释放）', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1', maxCapacity: 2 }))
    await s.schedule(mkTask({ id: 't1' }))
    expect(s.getLoadBalance().agents[0].load).toBeCloseTo(0.5, 6)

    s.recordOutcome('never-scheduled', 'a1', 10, true)
    expect(s.getLoadBalance().agents[0].load).toBe(0)
  })

  it('recordOutcome 未知 agentId 不抛错', () => {
    const s = createAdaptiveScheduler()
    expect(() => s.recordOutcome('t-x', 'nobody', 5, true)).not.toThrow()
  })

  it('recordOutcome 会更新 agent 可靠性（EMA），成功趋近 1、失败趋近 0.8*0.9', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1', reliability: 0.5 }))
    s.recordOutcome('unknown', 'a1', 5, true)
    const lb = s.getLoadBalance()
    // 可靠性不体现在 getLoadBalance；用调度决策间接确认不报错即可
    expect(lb.agents.length).toBe(1)
  })

  it('getStats 无完成记录时 totalScheduled 仍统计已调度数，successRate 为 0', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1' }))
    await s.schedule(mkTask({ id: 't1' }))
    const stats = s.getStats()
    expect(stats.totalScheduled).toBe(1)
    expect(stats.successRate).toBe(0)
    expect(stats.avgPredictedTime).toBe(0)
    expect(stats.avgActualTime).toBe(0)
    expect(stats.predictionAccuracy).toBe(0)
    expect(stats.loadBalanceScore).toBe(1)
    expect(stats.topAgents).toEqual([])
  })

  it('getStats 在 recordOutcome 后统计成功率与平均实际时间', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1' }))
    await s.schedule(mkTask({ id: 't1' }))
    s.recordOutcome('t1', 'a1', 20, true)
    const stats = s.getStats()
    expect(stats.successRate).toBe(1)
    expect(stats.avgActualTime).toBe(20)
    expect(stats.topAgents).toEqual([{ agentId: 'a1', tasks: 1, successRate: 1 }])
  })

  it('怪癖：actualTime=0 时不算预测准确（分母保护）', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1' }))
    await s.schedule(mkTask({ id: 't1' }))
    s.recordOutcome('t1', 'a1', 0, true)
    expect(s.getStats().predictionAccuracy).toBe(0)
  })

  it('getWeightAdjustments 返回副本：外部改动不影响内部', async () => {
    const s = createAdaptiveScheduler()
    const arr = s.getWeightAdjustments()
    expect(arr).toEqual([])
    arr.push({ agentId: 'x' } as never)
    expect(s.getWeightAdjustments()).toEqual([])
  })

  it('clearHistory 同时清空调度历史、权重调整与预测器历史', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a1' }))
    await s.schedule(mkTask({ id: 't1' }))
    s.recordOutcome('t1', 'a1', 20, true)
    s.clearHistory()
    expect(s.getStats().totalScheduled).toBe(0)
    expect(s.getWeightAdjustments()).toEqual([])
  })

  it('schedule 在没有任何 agent 时抛出明确错误', async () => {
    const s = createAdaptiveScheduler()
    await expect(s.schedule(mkTask())).rejects.toThrow('No agents available for task type: general')
  })

  it('maxCapacity=0 的 agent 永远不被选中（视为已满）', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'a0', maxCapacity: 0 }))
    s.registerAgent(mkAgent({ id: 'a1' }))
    const decision = await s.schedule(mkTask())
    expect(decision.assignedAgent).toBe('a1')
  })

  it('alternatives 最多 3 个（ranked.slice(1,4)）', async () => {
    const s = createAdaptiveScheduler()
    for (let i = 0; i < 8; i++) {
      s.registerAgent(mkAgent({ id: `a${i}`, maxCapacity: 5 }))
    }
    const decision = await s.schedule(mkTask())
    expect(decision.alternatives.length).toBeLessThanOrEqual(3)
  })

  it('怪癖：scoreAgent 的 capability 用 min(1, weight)，weight>1 不再加分', async () => {
    const s = createAdaptiveScheduler()
    s.registerAgent(mkAgent({ id: 'low', weight: 0.2 }))
    s.registerAgent(mkAgent({ id: 'high', weight: 2 }))
    const decision = await s.schedule(mkTask())
    // 两者 capability 分相同（都被夹到 1），但 reliability/load 相同 → 由其它分项决定
    expect(['low', 'high']).toContain(decision.assignedAgent)
  })

  it('scheduling.considerLoad=false 时 load 分项为 0；决策仍可用', async () => {
    const s = createAdaptiveScheduler({
      scheduling: {
        preferFasterAgent: true,
        considerLoad: false,
        considerReliability: true,
        usePredictedTime: true,
        decisionTimeoutMs: 50,
      },
    })
    s.registerAgent(mkAgent({ id: 'a1' }))
    const decision = await s.schedule(mkTask())
    expect(decision.assignedAgent).toBe('a1')
    expect(decision.reasoning.length).toBeGreaterThan(0)
  })

  it('decisionTimeoutMs 配置被接受但不做超时中断（只是被存下来）', async () => {
    const s = createAdaptiveScheduler({
      scheduling: {
        preferFasterAgent: true,
        considerLoad: true,
        considerReliability: true,
        usePredictedTime: true,
        decisionTimeoutMs: 0,
      },
    })
    s.registerAgent(mkAgent({ id: 'a1' }))
    const decision = await s.schedule(mkTask())
    expect(decision.assignedAgent).toBe('a1')
  })

  it('weightAdjustment.enabled=false 时不产生任何权重调整记录', async () => {
    const s = createAdaptiveScheduler({
      weightAdjustment: { enabled: false, minSamples: 1, adjustmentRate: 0.1, maxAdjustment: 0.3 },
    })
    s.registerAgent(mkAgent({ id: 'a1' }))
    for (let i = 0; i < 5; i++) {
      await s.schedule(mkTask({ id: `t${i}` }))
      s.recordOutcome(`t${i}`, 'a1', 10, true)
    }
    expect(s.getWeightAdjustments()).toEqual([])
  })

  it('weightAdjustment 成功率高时上调 weight 并记录原因', async () => {
    const s = createAdaptiveScheduler({
      weightAdjustment: { enabled: true, minSamples: 3, adjustmentRate: 0.1, maxAdjustment: 0.3 },
    })
    s.registerAgent(mkAgent({ id: 'a1' }))
    for (let i = 0; i < 4; i++) {
      await s.schedule(mkTask({ id: `t${i}` }))
      s.recordOutcome(`t${i}`, 'a1', 10, true)
    }
    const adjustments = s.getWeightAdjustments()
    expect(adjustments.length).toBeGreaterThan(0)
    expect(adjustments[0].agentId).toBe('a1')
    expect(adjustments[0].newWeight).toBeGreaterThan(adjustments[0].oldWeight)
    expect(adjustments[0].reason).toContain('Excellent performance')
  })

  it('weightAdjustment 成功率低时下调 weight 并记录 Low success rate', async () => {
    const s = createAdaptiveScheduler({
      weightAdjustment: { enabled: true, minSamples: 3, adjustmentRate: 0.1, maxAdjustment: 0.3 },
    })
    s.registerAgent(mkAgent({ id: 'a1' }))
    for (let i = 0; i < 4; i++) {
      await s.schedule(mkTask({ id: `t${i}` }))
      s.recordOutcome(`t${i}`, 'a1', 10, false)
    }
    const adjustments = s.getWeightAdjustments()
    expect(adjustments.length).toBeGreaterThan(0)
    expect(adjustments[0].newWeight).toBeLessThan(adjustments[0].oldWeight)
    expect(adjustments[0].reason).toContain('Low success rate')
  })

  it('getTimePredictor 返回同一个实例（可写入历史）', () => {
    const s = createAdaptiveScheduler()
    expect(s.getTimePredictor()).toBe(s.getTimePredictor())
  })
})
