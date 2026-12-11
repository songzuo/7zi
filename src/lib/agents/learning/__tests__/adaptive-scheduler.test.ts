/**
 * T508 — AdaptiveScheduler 单元测试
 *
 * 目标文件：src/lib/agents/learning/adaptive-scheduler.ts（此前零覆盖）
 * 原则：真实引用生产实现；只 mock 外部边界（Date）。被测的评分/权重/负载逻辑
 * 一律走生产代码；私有状态仅用于断言可观测结果（白盒读取，不改逻辑）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  AdaptiveScheduler,
  createAdaptiveScheduler,
  type AgentState,
  type SchedulableTask,
} from '../adaptive-scheduler'
import { TimePredictionEngine } from '../time-prediction-engine'

const NOW = new Date(2026, 0, 15, 12, 0, 0).getTime()

/** 读内部 agent 状态（白盒断言用，不修改任何逻辑） */
function agentState(scheduler: AdaptiveScheduler, id: string): AgentState {
  const map = (scheduler as unknown as { agentStates: Map<string, AgentState> }).agentStates
  const state = map.get(id)
  if (!state) throw new Error(`agent ${id} not registered`)
  return state
}

/** 读内部 schedulingHistory（白盒断言用） */
function historyLength(scheduler: AdaptiveScheduler): number {
  return (
    scheduler as unknown as {
      schedulingHistory: unknown[]
    }
  ).schedulingHistory.length
}

/** 读预测器内部历史里记录的复杂度（白盒断言用） */
function readComplexity(scheduler: AdaptiveScheduler, agentId: string): string | undefined {
  const predictor = scheduler.getTimePredictor() as unknown as {
    agentHistories: Map<
      string,
      { tasks: Array<{ taskId: string; complexity: string }> }
    >
  }
  const history = predictor.agentHistories.get(agentId)
  return history?.tasks[0]?.complexity
}

function makeAgent(overrides: Partial<AgentState> = {}): AgentState {
  return {
    id: 'agent-a',
    name: 'Agent A',
    currentLoad: 0,
    maxCapacity: 10,
    activeTasks: [],
    capabilities: ['general'],
    weight: 1,
    reliability: 0.8,
    avgResponseTime: 15,
    ...overrides,
  }
}

function makeTask(overrides: Partial<SchedulableTask> = {}): SchedulableTask {
  return {
    id: 'task-1',
    type: 'general',
    priority: 'normal',
    complexity: 'low',
    createdAt: NOW,
    ...overrides,
  }
}

describe('AdaptiveScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // -------------------------------------------------------------------------
  describe('工厂与配置', () => {
    it('createAdaptiveScheduler 返回 AdaptiveScheduler 实例', () => {
      const s = createAdaptiveScheduler()
      expect(s).toBeInstanceOf(AdaptiveScheduler)
    })

    it('默认配置下 getStats 全为初始值', () => {
      const s = createAdaptiveScheduler()
      const stats = s.getStats()
      expect(stats.totalScheduled).toBe(0)
      expect(stats.successRate).toBe(0)
      expect(stats.avgPredictedTime).toBe(0)
      expect(stats.avgActualTime).toBe(0)
      expect(stats.predictionAccuracy).toBe(0)
      expect(stats.loadBalanceScore).toBe(1)
      expect(stats.topAgents).toEqual([])
    })

    it('getTimePredictor 返回 TimePredictionEngine 实例', () => {
      const s = createAdaptiveScheduler()
      expect(s.getTimePredictor()).toBeInstanceOf(TimePredictionEngine)
    })

    it('无 agent 时 getLoadBalance 返回全 0 且判定为均衡', () => {
      const s = createAdaptiveScheduler()
      const lb = s.getLoadBalance()
      expect(lb.agents).toEqual([])
      expect(lb.average).toBe(0)
      expect(lb.max).toBe(0)
      expect(lb.min).toBe(0)
      expect(lb.imbalance).toBe(0)
      expect(lb.isBalanced).toBe(true)
    })

    it('preferFasterAgent=false 时能力分权重提升到 0.4', async () => {
      const fast = createAdaptiveScheduler({ scheduling: { preferFasterAgent: false } as never })
      const normal = createAdaptiveScheduler()
      const task = makeTask()
      const agent = makeAgent({ weight: 0.5 })
      const scoreFast = await (
        fast as unknown as {
          scoreAgent(a: AgentState, t: SchedulableTask): Promise<{ capability: number }>
        }
      ).scoreAgent(agent, task)
      const scoreNormal = await (
        normal as unknown as {
          scoreAgent(a: AgentState, t: SchedulableTask): Promise<{ capability: number }>
        }
      ).scoreAgent(agent, task)
      expect(scoreNormal.capability).toBeCloseTo(0.5 * 0.3, 6)
      expect(scoreFast.capability).toBeCloseTo(0.5 * 0.4, 6)
    })

    it('considerLoad / considerReliability / usePredictedTime 关闭时对应分项为 0', async () => {
      const s = createAdaptiveScheduler({
        scheduling: {
          considerLoad: false,
          considerReliability: false,
          usePredictedTime: false,
        } as never,
      })
      const score = await (
        s as unknown as {
          scoreAgent(a: AgentState, t: SchedulableTask): Promise<{
            load: number
            reliability: number
            total: number
            capability: number
          }>
        }
      ).scoreAgent(makeAgent(), makeTask())
      expect(score.load).toBe(0)
      expect(score.reliability).toBe(0)
      expect(score.total).toBeCloseTo(score.capability, 6)
    })
  })

  // -------------------------------------------------------------------------
  describe('Agent 注册', () => {
    it('注册新 agent 时套用默认 weight / reliability / avgResponseTime', () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(
        makeAgent({
          id: 'new-agent',
          weight: undefined as unknown as number,
          reliability: undefined as unknown as number,
          avgResponseTime: undefined as unknown as number,
        })
      )
      const st = agentState(s, 'new-agent')
      expect(st.weight).toBe(1.0)
      expect(st.reliability).toBe(0.8)
      expect(st.avgResponseTime).toBe(15)
    })

    it('重复注册同一 agent 保留已学习的 weight / reliability / avgResponseTime', () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'keep-agent' }))
      const st = agentState(s, 'keep-agent')
      st.weight = 1.7
      st.reliability = 0.42
      st.avgResponseTime = 3
      s.registerAgent(makeAgent({ id: 'keep-agent', weight: 0.1, reliability: 0.01, avgResponseTime: 99 }))
      const after = agentState(s, 'keep-agent')
      expect(after.weight).toBe(1.7)
      expect(after.reliability).toBe(0.42)
      expect(after.avgResponseTime).toBe(3)
    })

    it('removeAgent 后该 agent 不再参与调度', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'gone' }))
      s.removeAgent('gone')
      await expect(s.schedule(makeTask())).rejects.toThrow(/No agents available for task type: general/)
    })

    it('removeAgent 对未注册 id 不抛错', () => {
      const s = createAdaptiveScheduler()
      expect(() => s.removeAgent('never-registered')).not.toThrow()
    })
  })

  // -------------------------------------------------------------------------
  describe('schedule 决策', () => {
    it('没有匹配能力的 agent 时抛出错误', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', capabilities: ['other'] }))
      await expect(s.schedule(makeTask({ type: 'general' }))).rejects.toThrow(
        'No agents available for task type: general'
      )
    })

    it('容量已满的 agent 不被选中', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'full', maxCapacity: 1, activeTasks: ['t0'] }))
      s.registerAgent(makeAgent({ id: 'free', maxCapacity: 5 }))
      const decision = await s.schedule(makeTask())
      expect(decision.assignedAgent).toBe('free')
    })

    it('所有 agent 都满载时抛出错误', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'full', maxCapacity: 1, activeTasks: ['t0'] }))
      await expect(s.schedule(makeTask())).rejects.toThrow(/No agents available/)
    })

    it('maxCapacity 为 0 的 agent 永远不会被选中', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'zero', maxCapacity: 0 }))
      await expect(s.schedule(makeTask())).rejects.toThrow(/No agents available/)
    })

    it('选择综合得分最高的 agent（权重更高者胜出）', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'weak', weight: 0.4 }))
      s.registerAgent(makeAgent({ id: 'strong', weight: 1.0 }))
      const decision = await s.schedule(makeTask())
      expect(decision.assignedAgent).toBe('strong')
      expect(decision.taskId).toBe('task-1')
      expect(decision.confidence).toBeGreaterThan(0)
      expect(decision.predictedTime.estimatedMinutes).toBeGreaterThan(0)
      expect(decision.decisionTime).toBe(NOW)
    })

    it('alternatives 最多返回 3 个候选', async () => {
      const s = createAdaptiveScheduler()
      for (let i = 0; i < 5; i++) {
        s.registerAgent(makeAgent({ id: `a${i}`, weight: 0.5 + i * 0.1 }))
      }
      const decision = await s.schedule(makeTask())
      expect(decision.alternatives).toHaveLength(3)
      expect(decision.alternatives[0].agentId).not.toBe(decision.assignedAgent)
    })

    it('只有 1 个候选时 alternatives 为空', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'solo' }))
      const decision = await s.schedule(makeTask())
      expect(decision.alternatives).toEqual([])
    })

    it('调度后被选 agent 的负载上升并记录 activeTasks', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', maxCapacity: 4 }))
      await s.schedule(makeTask())
      const st = agentState(s, 'a')
      expect(st.activeTasks).toHaveLength(1)
      expect(st.currentLoad).toBeCloseTo(0.25, 6)
    })

    it('决策会写入调度历史', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      expect(historyLength(s)).toBe(0)
      await s.schedule(makeTask())
      expect(historyLength(s)).toBe(1)
    })

    it('reasoning 在常规情况下给出可读结论', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      const decision = await s.schedule(makeTask())
      expect(decision.reasoning.length).toBeGreaterThan(0)
      expect(decision.reasoning).toContain('best available option')
    })

    it('决策标记 loadBalanced（负载差在阈值内）', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', currentLoad: 0.1 }))
      s.registerAgent(makeAgent({ id: 'b', currentLoad: 0.2 }))
      const decision = await s.schedule(makeTask())
      expect(decision.loadBalanced).toBe(true)
    })
  })

  // -------------------------------------------------------------------------
  describe('recordOutcome 与统计', () => {
    it('recordOutcome 未知 taskId 时不写历史但仍回退负载', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', maxCapacity: 4 }))
      await s.schedule(makeTask())
      expect(agentState(s, 'a').currentLoad).toBeCloseTo(0.25, 6)
      s.recordOutcome('unknown-task', 'a', 5, true)
      expect(historyLength(s)).toBe(1)
      expect(agentState(s, 'a').currentLoad).toBeCloseTo(0, 6)
    })

    it('recordOutcome 未知 agentId 时不抛错', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      await s.schedule(makeTask())
      expect(() => s.recordOutcome('task-1', 'ghost', 5, true)).not.toThrow()
    })

    it('成功率与平均实际时间被正确统计', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      const d = await s.schedule(makeTask())
      s.recordOutcome('task-1', 'a', d.predictedTime.estimatedMinutes, true)
      const stats = s.getStats()
      expect(stats.totalScheduled).toBe(1)
      expect(stats.successRate).toBe(1)
      expect(stats.avgActualTime).toBe(d.predictedTime.estimatedMinutes)
      expect(stats.avgPredictedTime).toBe(d.predictedTime.estimatedMinutes)
      expect(stats.predictionAccuracy).toBe(1)
    })

    it('失败的任务把成功率拉到 0', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      await s.schedule(makeTask())
      s.recordOutcome('task-1', 'a', 10, false)
      expect(s.getStats().successRate).toBe(0)
    })

    it('actualTime 为 0 时不计为预测准确', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      await s.schedule(makeTask())
      s.recordOutcome('task-1', 'a', 0, true)
      expect(s.getStats().predictionAccuracy).toBe(0)
    })

    it('topAgents 按任务数排序并给出成功率', async () => {
      const s = createAdaptiveScheduler()
      // busy 权重更高，先拿到 2 个任务；第 3 个时 busy 负载已满，idle 接手
      s.registerAgent(makeAgent({ id: 'busy', weight: 1.0, maxCapacity: 2 }))
      s.registerAgent(makeAgent({ id: 'idle', weight: 0.4, maxCapacity: 2 }))
      const d1 = await s.schedule(makeTask({ id: 't-1' }))
      const d2 = await s.schedule(makeTask({ id: 't-2' }))
      const d3 = await s.schedule(makeTask({ id: 't-3' }))
      expect(d1.assignedAgent).toBe('busy')
      expect(d2.assignedAgent).toBe('busy')
      expect(d3.assignedAgent).toBe('idle')
      s.recordOutcome('t-1', 'busy', d1.predictedTime.estimatedMinutes, true)
      s.recordOutcome('t-2', 'busy', d2.predictedTime.estimatedMinutes, true)
      s.recordOutcome('t-3', 'idle', d3.predictedTime.estimatedMinutes, true)
      const top = s.getStats().topAgents
      expect(top[0].agentId).toBe('busy')
      expect(top[0].tasks).toBe(2)
      expect(top[0].successRate).toBe(1)
      expect(top.find(a => a.agentId === 'idle')!.tasks).toBe(1)
    })

    it('recordOutcome 通过指数移动平均更新 agent 可靠性', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', reliability: 0.8 }))
      await s.schedule(makeTask())
      s.recordOutcome('task-1', 'a', 5, true)
      expect(agentState(s, 'a').reliability).toBeCloseTo(0.8 * 0.9 + 0.1, 6)
    })

    it('recordOutcome 把结果写入时间预测引擎的历史', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      await s.schedule(makeTask())
      s.recordOutcome('task-1', 'a', 7, true)
      const predictorStats = s.getTimePredictor().getStats()
      expect(predictorStats.totalHistories).toBe(1)
      expect(predictorStats.taskTypesTracked).toBe(1)
    })
  })

  // -------------------------------------------------------------------------
  describe('权重自适应调整', () => {
    it('样本不足 minSamples 时不调整权重', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      await s.schedule(makeTask())
      s.recordOutcome('task-1', 'a', 5, true)
      expect(s.getWeightAdjustments()).toHaveLength(0)
      expect(agentState(s, 'a').weight).toBe(1)
    })

    it('持续成功且准点时权重上调并记录原因', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      for (let i = 0; i < 5; i++) {
        const d = await s.schedule(makeTask({ id: `t-${i}` }))
        s.recordOutcome(`t-${i}`, 'a', d.predictedTime.estimatedMinutes, true)
      }
      const adjustments = s.getWeightAdjustments()
      expect(adjustments.length).toBeGreaterThan(0)
      expect(adjustments[0].agentId).toBe('a')
      expect(adjustments[0].reason).toContain('Excellent performance')
      expect(adjustments[0].newWeight).toBeGreaterThan(adjustments[0].oldWeight)
      expect(agentState(s, 'a').weight).toBeGreaterThan(1)
      expect(adjustments[0].adjustmentTime).toBe(NOW)
    })

    it('成功率偏低时权重下调', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      for (let i = 0; i < 5; i++) {
        await s.schedule(makeTask({ id: `t-${i}` }))
        s.recordOutcome(`t-${i}`, 'a', 5, false)
      }
      const adjustments = s.getWeightAdjustments()
      expect(adjustments.length).toBeGreaterThan(0)
      expect(adjustments[0].reason).toContain('Low success rate')
      expect(agentState(s, 'a').weight).toBeLessThan(1)
    })

    it('持续慢于预测时按比例小幅下调权重', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'slow', capabilities: ['general'], avgResponseTime: 15 }))
      for (let i = 0; i < 5; i++) {
        await s.schedule(makeTask({ id: `t-${i}`, complexity: 'critical' }))
        s.recordOutcome(`t-${i}`, 'slow', 400, true)
      }
      const adjustments = s.getWeightAdjustments()
      expect(adjustments.length).toBeGreaterThan(0)
      expect(adjustments[0].reason).toContain('Slower than predicted')
      expect(agentState(s, 'slow').weight).toBeLessThan(1)
    })

    it('关闭 weightAdjustment 后不做任何权重调整', async () => {
      const s = createAdaptiveScheduler({ weightAdjustment: { enabled: false } as never })
      s.registerAgent(makeAgent({ id: 'a' }))
      for (let i = 0; i < 5; i++) {
        const d = await s.schedule(makeTask({ id: `t-${i}` }))
        s.recordOutcome(`t-${i}`, 'a', d.predictedTime.estimatedMinutes, true)
      }
      expect(s.getWeightAdjustments()).toHaveLength(0)
      expect(agentState(s, 'a').weight).toBe(1)
    })

    it('权重调整历史被限制在 100 条以内', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      for (let i = 0; i < 12; i++) {
        const d = await s.schedule(makeTask({ id: `t-${i}` }))
        s.recordOutcome(`t-${i}`, 'a', d.predictedTime.estimatedMinutes, true)
      }
      expect(s.getWeightAdjustments().length).toBeLessThanOrEqual(100)
      expect(s.getWeightAdjustments().length).toBeGreaterThan(0)
    })

    it('负载严重不均时过载 agent 降权、低载 agent 升权', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'hot', currentLoad: 1.0, weight: 1.0 }))
      s.registerAgent(makeAgent({ id: 'cold', currentLoad: 0.0, weight: 1.0 }))
      await s.schedule(makeTask())
      expect(agentState(s, 'hot').weight).toBeCloseTo(0.95, 6)
      expect(agentState(s, 'cold').weight).toBeCloseTo(1.05, 6)
    })

    it('负载均衡时不做再平衡权重调整', async () => {
      const s = createAdaptiveScheduler()
      // 两个 agent 的 activeTasks 都为 5 / maxCapacity 10 → 负载 0.5，偏差在阈值内
      const half = Array.from({ length: 5 }, (_, i) => `x-${i}`)
      s.registerAgent(
        makeAgent({ id: 'a', currentLoad: 0.5, activeTasks: half, maxCapacity: 10, weight: 1.0 })
      )
      s.registerAgent(
        makeAgent({ id: 'b', currentLoad: 0.5, activeTasks: half, maxCapacity: 10, weight: 1.0 })
      )
      await s.schedule(makeTask())
      expect(agentState(s, 'a').weight).toBe(1)
      expect(agentState(s, 'b').weight).toBe(1)
    })

    it('调度后 currentLoad 按 activeTasks/maxCapacity 重算（覆盖注册时的值）', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', currentLoad: 0.9, maxCapacity: 10 }))
      await s.schedule(makeTask())
      expect(agentState(s, 'a').currentLoad).toBeCloseTo(0.1, 6)
    })
  })

  // -------------------------------------------------------------------------
  describe('补充分支覆盖', () => {
    it('reasoning 在显著快于备选时给出分钟差', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'fast-rel', weight: 1, reliability: 0.9 }))
      s.registerAgent(makeAgent({ id: 'slow-rel', weight: 1, reliability: 0.8 }))
      const decision = await s.schedule(makeTask({ complexity: 'critical' }))
      expect(decision.assignedAgent).toBe('fast-rel')
      expect(decision.reasoning).toMatch(/min faster than alternatives/)
    })

    it('权重调整历史超过 100 条时按上限裁剪', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'busy-agent', maxCapacity: 500 }))
      for (let i = 0; i < 110; i++) {
        const d = await s.schedule(makeTask({ id: `t-${i}` }))
        s.recordOutcome(`t-${i}`, 'busy-agent', d.predictedTime.estimatedMinutes, true)
      }
      expect(s.getWeightAdjustments()).toHaveLength(100)
    })

    it('按预测时长推断复杂度并写入预测器历史', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'cplx', reliability: 0.8 }))
      await s.schedule(makeTask({ id: 'c-medium', complexity: 'medium' }))
      s.recordOutcome('c-medium', 'cplx', 18, true)

      const s2 = createAdaptiveScheduler()
      s2.registerAgent(makeAgent({ id: 'cplx', reliability: 0 }))
      await s2.schedule(makeTask({ id: 'c-high', complexity: 'medium' }))
      s2.recordOutcome('c-high', 'cplx', 30, true)

      const s3 = createAdaptiveScheduler()
      s3.registerAgent(makeAgent({ id: 'cplx' }))
      await s3.schedule(makeTask({ id: 'c-critical', complexity: 'critical' }))
      s3.recordOutcome('c-critical', 'cplx', 90, true)

      expect(readComplexity(s, 'cplx')).toBe('medium')
      expect(readComplexity(s2, 'cplx')).toBe('high')
      expect(readComplexity(s3, 'cplx')).toBe('critical')
    })
  })

  // -------------------------------------------------------------------------
  describe('负载均衡视图与清理', () => {
    it('getLoadBalance 反映每个 agent 的负载与任务数', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', maxCapacity: 2 }))
      await s.schedule(makeTask())
      const lb = s.getLoadBalance()
      expect(lb.agents).toHaveLength(1)
      expect(lb.agents[0].tasks).toBe(1)
      expect(lb.max).toBeCloseTo(0.5, 6)
      expect(lb.min).toBeCloseTo(0.5, 6)
      expect(lb.imbalance).toBe(0)
      expect(lb.isBalanced).toBe(true)
    })

    it('负载差超过 maxImbalance 时判定为不均衡', () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a', currentLoad: 1.0 }))
      s.registerAgent(makeAgent({ id: 'b', currentLoad: 0.0 }))
      const lb = s.getLoadBalance()
      expect(lb.average).toBeCloseTo(0.5, 6)
      expect(lb.imbalance).toBeCloseTo(2, 6)
      expect(lb.isBalanced).toBe(false)
    })

    it('clearHistory 清空调度历史、权重调整与预测器历史', async () => {
      const s = createAdaptiveScheduler()
      s.registerAgent(makeAgent({ id: 'a' }))
      const d = await s.schedule(makeTask())
      s.recordOutcome('task-1', 'a', d.predictedTime.estimatedMinutes, true)
      expect(s.getStats().totalScheduled).toBe(1)
      s.clearHistory()
      expect(s.getStats().totalScheduled).toBe(0)
      expect(s.getWeightAdjustments()).toHaveLength(0)
      expect(s.getTimePredictor().getStats().totalHistories).toBe(0)
    })
  })
})
