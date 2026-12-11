/**
 * T508 — LearningOptimizer 单元测试
 *
 * 目标文件：src/lib/agents/learning/learning-optimizer.ts（此前零覆盖）
 * 原则：真实引用生产实现，只 mock 外部边界（Date）。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { LearningOptimizer } from '../learning-optimizer'
import type { TaskHistoryRecord } from '../types'

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

let seq = 0

/** 构造一条历史记录（只覆盖必要字段，其余给合理默认） */
function rec(overrides: Partial<TaskHistoryRecord> = {}): TaskHistoryRecord {
  seq += 1
  const createdAt = overrides.createdAt ?? new Date(2026, 0, 15, 12, 0, 0).getTime()
  return {
    taskId: overrides.taskId ?? `task-${seq}`,
    taskType: overrides.taskType ?? 'generic',
    agentId: overrides.agentId ?? 'agent-1',
    createdAt,
    startedAt: overrides.startedAt ?? createdAt + 1000,
    completedAt: overrides.completedAt ?? createdAt + 60000,
    queueWaitTime: overrides.queueWaitTime ?? 5,
    executionTime: overrides.executionTime ?? 1000,
    status: overrides.status ?? 'completed',
    outputSize: overrides.outputSize ?? 100,
    retryCount: overrides.retryCount ?? 0,
    priority: overrides.priority ?? 'normal',
    inputSize: overrides.inputSize ?? 1000,
    agentLoadAtStart: overrides.agentLoadAtStart ?? 0.1,
    ...overrides,
  }
}

/** 某个本地小时的时间戳（保证 getHours() 稳定，不受时区影响） */
function atHour(hour: number, minute = 0): number {
  return new Date(2026, 0, 15, hour, minute, 0, 0).getTime()
}

/**
 * 数据集 A：4 个不同小时，2 个快且成功、2 个慢且失败
 * → 触发 time-of-day 的 peak / low 模式
 */
function timeOfDayDataset(): TaskHistoryRecord[] {
  const out: TaskHistoryRecord[] = []
  for (let i = 0; i < 3; i++) {
    out.push(
      rec({ createdAt: atHour(0, i), executionTime: 100, status: 'completed', agentId: 'tod-agent' })
    )
    out.push(
      rec({ createdAt: atHour(1, i), executionTime: 100, status: 'completed', agentId: 'tod-agent' })
    )
    out.push(
      rec({ createdAt: atHour(2, i), executionTime: 5000, status: 'failed', agentId: 'tod-agent' })
    )
    out.push(
      rec({ createdAt: atHour(3, i), executionTime: 5000, status: 'failed', agentId: 'tod-agent' })
    )
  }
  return out
}

/** 数据集 B：单个 agent 上 x→y 反复切换（x 慢 y 快）→ 触发 task-sequence */
function sequenceDataset(): TaskHistoryRecord[] {
  const out: TaskHistoryRecord[] = []
  for (let i = 0; i < 5; i++) {
    out.push(rec({ taskType: 'x', executionTime: 1000, agentId: 'seq-agent' }))
    out.push(rec({ taskType: 'y', executionTime: 50, agentId: 'seq-agent' }))
  }
  return out
}

/** 数据集 C：同一 agent 两种任务类型，一快一慢 → 触发 agent-preference */
function preferenceDataset(): TaskHistoryRecord[] {
  const out: TaskHistoryRecord[] = []
  for (let i = 0; i < 3; i++) {
    out.push(
      rec({ taskType: 'fast', executionTime: 100, status: 'completed', agentId: 'pref-agent' })
    )
    out.push(
      rec({ taskType: 'slow', executionTime: 5000, status: 'failed', agentId: 'pref-agent' })
    )
  }
  return out
}

/** 数据集 D：两个负载档位 → 触发 load-correlation */
function loadDataset(): TaskHistoryRecord[] {
  const out: TaskHistoryRecord[] = []
  for (let i = 0; i < 10; i++) {
    out.push(
      rec({
        agentId: 'low-load',
        agentLoadAtStart: 0.1,
        executionTime: 100,
        status: 'completed',
      })
    )
    out.push(
      rec({
        agentId: 'high-load',
        agentLoadAtStart: 0.7,
        executionTime: 9000,
        status: 'failed',
      })
    )
  }
  return out
}

/** 数据集 E：同一任务类型，快 agent 与慢 agent + 高排队 → 触发 task-type 分析 */
function taskTypeDataset(): TaskHistoryRecord[] {
  const out: TaskHistoryRecord[] = []
  for (let i = 0; i < 2; i++) {
    out.push(
      rec({
        taskType: 'svc',
        agentId: 'fast-agent',
        executionTime: 100,
        queueWaitTime: 600,
        status: 'completed',
      })
    )
    out.push(
      rec({
        taskType: 'svc',
        agentId: 'slow-agent',
        executionTime: 2000,
        queueWaitTime: 600,
        status: 'completed',
      })
    )
  }
  return out
}

// ---------------------------------------------------------------------------

describe('LearningOptimizer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 0, 15, 12, 0, 0))
    seq = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('初始化与默认值', () => {
    it('初始 metrics 全为 0 且 trend 为 stable', () => {
      const opt = new LearningOptimizer()
      const m = opt.getMetrics()
      expect(m.avgQueueWaitTime).toBe(0)
      expect(m.avgCompletionTime).toBe(0)
      expect(m.throughputPerHour).toBe(0)
      expect(m.agentUtilizationVariance).toBe(0)
      expect(m.predictionAccuracy).toBe(0)
      expect(m.loadBalanceScore).toBe(0)
      expect(m.overallEfficiency).toBe(0)
      expect(m.trendDirection).toBe('stable')
    })

    it('getMetrics 返回副本，外部修改不影响内部状态', () => {
      const opt = new LearningOptimizer()
      const m = opt.getMetrics()
      m.avgCompletionTime = 999
      expect(opt.getMetrics().avgCompletionTime).toBe(0)
    })

    it('初始 patterns / recommendations 为空数组', () => {
      const opt = new LearningOptimizer()
      expect(opt.getPatterns()).toEqual([])
      expect(opt.getAllRecommendations()).toEqual([])
      expect(opt.getPendingRecommendations()).toEqual([])
    })

    it('getPatterns / getAllRecommendations 返回副本数组', () => {
      const opt = new LearningOptimizer()
      const p = opt.getPatterns()
      p.push({} as never)
      expect(opt.getPatterns()).toHaveLength(0)
      const r = opt.getAllRecommendations()
      r.push({} as never)
      expect(opt.getAllRecommendations()).toHaveLength(0)
    })

    it('未知 agentId / taskType 的查询返回 undefined', () => {
      const opt = new LearningOptimizer()
      expect(opt.getAgentProfile('nope')).toBeUndefined()
      expect(opt.getTaskTypeAnalysis('nope')).toBeUndefined()
    })
  })

  describe('analyze 门槛与零样本边界', () => {
    it('样本不足 minPatternSamples 时不产生模式和建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 20 })
      opt.addTaskRecord(rec())
      const res = await opt.analyze()
      expect(res.patterns).toEqual([])
      expect(res.recommendations).toEqual([])
      expect(res.metrics.avgCompletionTime).toBe(0)
    })

    it('恰好达到 minPatternSamples 时开始分析', async () => {
      const data = timeOfDayDataset()
      const opt = new LearningOptimizer({ minPatternSamples: data.length })
      data.forEach(r => opt.addTaskRecord(r))
      const res = await opt.analyze()
      expect(res.patterns.length).toBeGreaterThan(0)
    })

    it('history 没有任何 completed 记录时 metrics 回落为初始值', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ status: 'failed', executionTime: 9999 }))
      }
      const res = await opt.analyze()
      expect(res.metrics.avgCompletionTime).toBe(0)
      expect(res.metrics.throughputPerHour).toBe(0)
    })
  })

  describe('窗口裁剪', () => {
    it('超过 analysisWindowSize 时只保留最近的记录', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1, analysisWindowSize: 2 })
      opt.addTaskRecord(rec({ executionTime: 100 }))
      opt.addTaskRecord(rec({ executionTime: 200 }))
      opt.addTaskRecord(rec({ executionTime: 300 }))
      const stats = opt.getAggregatedStats('day')
      expect(stats.tasksCompleted).toBe(2)
      expect(stats.avgExecutionTime).toBe(250)
    })
  })

  describe('模式检测', () => {
    it('检测到 time-of-day 的 peak / low 模式', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      timeOfDayDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const types = opt.getPatterns().map(p => p.type)
      expect(types).toContain('time-of-day')
      const peak = opt.getPatterns().find(p => p.id.startsWith('time-peak'))
      expect(peak).toBeDefined()
      expect(peak!.data.peakHours).toEqual([0, 1])
      const low = opt.getPatterns().find(p => p.id.startsWith('time-low'))
      expect(low).toBeDefined()
      expect(low!.data.lowHours).toEqual([2, 3])
    })

    it('time-of-day 模式在样本不足 4 个小时时不产生', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ createdAt: atHour(0, i), executionTime: 100 }))
      }
      await opt.analyze()
      expect(opt.getPatterns().filter(p => p.type === 'time-of-day')).toHaveLength(0)
    })

    it('检测到 task-sequence 模式并记录转换与时间比', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      sequenceDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const seqPattern = opt.getPatterns().find(p => p.type === 'task-sequence')
      expect(seqPattern).toBeDefined()
      expect(seqPattern!.data.transition).toBe('x->y')
      expect(seqPattern!.data.timeRatio).toBeLessThan(0.8)
      expect(seqPattern!.sampleCount).toBe(5)
    })

    it('转换次数不足 5 次时不产生 task-sequence 模式', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      sequenceDataset()
        .slice(0, 6)
        .forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      expect(opt.getPatterns().filter(p => p.type === 'task-sequence')).toHaveLength(0)
    })

    it('检测到 agent-preference 模式并区分强项/弱项', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      preferenceDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const pref = opt.getPatterns().find(p => p.type === 'agent-preference')
      expect(pref).toBeDefined()
      expect(pref!.data.agentId).toBe('pref-agent')
      expect(pref!.data.strengths).toEqual(['fast'])
      expect(pref!.data.weaknesses).toEqual(['slow'])
    })

    it('agent 只有一种任务类型时不产生 agent-preference 模式', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 6; i++) {
        opt.addTaskRecord(rec({ taskType: 'only', executionTime: 100 }))
      }
      await opt.analyze()
      expect(opt.getPatterns().filter(p => p.type === 'agent-preference')).toHaveLength(0)
    })

    it('检测到 load-correlation 模式并给出最优负载区间', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const load = opt.getPatterns().find(p => p.type === 'load-correlation')
      expect(load).toBeDefined()
      expect(load!.data.optimalLoadRange).toEqual([0, 0.2])
      expect(load!.sampleCount).toBe(10)
    })

    it('负载档位少于 2 个时不产生 load-correlation 模式', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 6; i++) {
        opt.addTaskRecord(rec({ agentLoadAtStart: 0.1, executionTime: 100 }))
      }
      await opt.analyze()
      expect(opt.getPatterns().filter(p => p.type === 'load-correlation')).toHaveLength(0)
    })
  })

  describe('任务类型分析', () => {
    it('completed 不足 3 条的任务类型不进入分析', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(rec({ taskType: 'thin', executionTime: 100 }))
      opt.addTaskRecord(rec({ taskType: 'thin', executionTime: 100 }))
      await opt.analyze()
      expect(opt.getTaskTypeAnalysis('thin')).toBeUndefined()
    })

    it('生成任务类型分析：均值 / 成功率 / 最佳与最差 agent', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      taskTypeDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const a = opt.getTaskTypeAnalysis('svc')
      expect(a).toBeDefined()
      expect(a!.totalCount).toBe(4)
      expect(a!.avgCompletionTime).toBe(1050)
      expect(a!.avgQueueWaitTime).toBe(600)
      expect(a!.successRate).toBe(1)
      expect(a!.bestAgents[0].agentId).toBe('fast-agent')
      expect(a!.worstAgents[0].agentId).toBe('slow-agent')
      expect(a!.peakHours.length).toBeGreaterThan(0)
    })

    it('排队时间超过完成时间一半时瓶颈概率为 0.7', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      taskTypeDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      expect(opt.getTaskTypeAnalysis('svc')!.bottleneckProbability).toBe(0.7)
    })

    it('高排队 / 低成功率 / 性能差距触发优化建议文案', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      taskTypeDataset().forEach(r => opt.addTaskRecord(r))
      opt.addTaskRecord(rec({ taskType: 'svc', agentId: 'slow-agent', status: 'failed' }))
      await opt.analyze()
      const a = opt.getTaskTypeAnalysis('svc')!
      expect(a.recommendedOptimizations).toContain('Increase agent capacity for this task type')
      expect(a.recommendedOptimizations).toContain(
        'Review task requirements and agent capabilities'
      )
      expect(a.recommendedOptimizations).toContain('Route more tasks to best-performing agents')
    })
  })

  describe('Agent 画像', () => {
    it('记录不足 5 条的 agent 不生成画像', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 4; i++) opt.addTaskRecord(rec({ agentId: 'thin-agent' }))
      await opt.analyze()
      expect(opt.getAgentProfile('thin-agent')).toBeUndefined()
    })

    it('生成画像：强弱项 / 一致性 / 趋势', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      // 前 5 条慢、后 5 条快 → 趋势 improving
      for (let i = 0; i < 10; i++) {
        opt.addTaskRecord(rec({ agentId: 'prof-agent', taskType: 'slow', executionTime: 4000 }))
      }
      for (let i = 0; i < 10; i++) {
        opt.addTaskRecord(rec({ agentId: 'prof-agent', taskType: 'fast', executionTime: 100 }))
      }
      await opt.analyze()
      const p = opt.getAgentProfile('prof-agent')!
      expect(p.agentId).toBe('prof-agent')
      expect(p.strengths).toContain('fast')
      expect(p.weaknesses).toContain('slow')
      expect(p.consistency).toBeGreaterThanOrEqual(0)
      expect(p.consistency).toBeLessThanOrEqual(1)
      expect(p.trend).toBe('improving')
      expect(p.optimalLoad).toBeGreaterThanOrEqual(0)
      expect(p.optimalLoad).toBeLessThanOrEqual(1)
    })

    it('样本少于 10 条时 optimalLoad 保持默认 0.5', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 6; i++) {
        opt.addTaskRecord(rec({ agentId: 'small-agent', executionTime: 100 }))
      }
      await opt.analyze()
      expect(opt.getAgentProfile('small-agent')!.optimalLoad).toBe(0.5)
    })
  })

  describe('建议生成 / 审批流转', () => {
    it('agent-preference 生成 weight-adjustment 建议（强项与弱项各一条）', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      preferenceDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const weights = opt.getAllRecommendations().filter(r => r.type === 'weight-adjustment')
      expect(weights).toHaveLength(2)
      const up = weights.find(r => (r.details.adjustment as number) > 0)!
      const down = weights.find(r => (r.details.adjustment as number) < 0)!
      expect(up.affectedTaskTypes).toEqual(['fast'])
      expect(down.affectedTaskTypes).toEqual(['slow'])
      expect(up.priority).toBe('medium')
      expect(down.priority).toBe('low')
    })

    it('time-of-day peak 生成 timing-adjustment 建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      timeOfDayDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const timing = opt.getAllRecommendations().filter(r => r.type === 'timing-adjustment')
      expect(timing).toHaveLength(1)
      expect(timing[0].id).toBe('timing-peak')
      expect(timing[0].details.peakHours).toEqual([0, 1])
    })

    it('load-correlation 生成 capacity-change 建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const cap = opt.getAllRecommendations().filter(r => r.type === 'capacity-change')
      expect(cap).toHaveLength(1)
      expect(cap[0].id).toBe('load-optimal')
      expect(cap[0].expectedImprovement).toBe(12)
    })

    it('task-sequence 慢于预测时不生成 routing 建议（timeRatio<1 才生成）', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      sequenceDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const routing = opt.getAllRecommendations().filter(r => r.id.startsWith('sequence-'))
      expect(routing).toHaveLength(1)
      expect(routing[0].type).toBe('task-routing')
      expect(routing[0].expectedImprovement).toBeGreaterThan(0)
    })

    it('任务类型分析额外生成 task-routing 建议，优先级按瓶颈概率', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      taskTypeDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const routing = opt.getAllRecommendations().filter(r => r.id.startsWith('task-opt-svc'))
      expect(routing).toHaveLength(1)
      expect(routing[0].priority).toBe('high')
      expect(routing[0].affectedTaskTypes).toEqual(['svc'])
    })

    it('recommendationThreshold 提高后不再生成建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1, recommendationThreshold: 0.85 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      // pattern 派生的 capacity-change 建议置信度 0.8 < 0.85 → 不生成
      expect(opt.getAllRecommendations().filter(r => r.type === 'capacity-change')).toHaveLength(0)
    })

    it('applyRecommendation 把 pending 置为 applied 并记录时间', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const id = opt.getPendingRecommendations()[0].id
      expect(opt.applyRecommendation(id)).toBe(true)
      expect(opt.getAllRecommendations().find(r => r.id === id)!.status).toBe('applied')
      expect(opt.getAllRecommendations().find(r => r.id === id)!.appliedAt).toBe(
        new Date(2026, 0, 15, 12, 0, 0).getTime()
      )
      expect(opt.getPendingRecommendations().find(r => r.id === id)).toBeUndefined()
    })

    it('applyRecommendation 对未知 id / 非 pending 返回 false', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      expect(opt.applyRecommendation('does-not-exist')).toBe(false)
      const id = opt.getPendingRecommendations()[0].id
      expect(opt.applyRecommendation(id)).toBe(true)
      expect(opt.applyRecommendation(id)).toBe(false)
    })

    it('rejectRecommendation 记录原因且拒绝后不可再 apply', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const id = opt.getPendingRecommendations()[0].id
      expect(opt.rejectRecommendation(id, '不适用')).toBe(true)
      const rejected = opt.getAllRecommendations().find(r => r.id === id)!
      expect(rejected.status).toBe('rejected')
      expect(rejected.details.rejectionReason).toBe('不适用')
      expect(opt.applyRecommendation(id)).toBe(false)
      expect(opt.rejectRecommendation(id)).toBe(false)
    })

    it('再次 analyze 时保留已 applied / rejected 的建议并重生成 pending', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const appliedId = opt.getPendingRecommendations()[0].id
      opt.applyRecommendation(appliedId)
      await opt.analyze()
      const all = opt.getAllRecommendations()
      expect(all.find(r => r.id === appliedId)!.status).toBe('applied')
      expect(all.filter(r => r.status === 'pending').length).toBeGreaterThan(0)
    })
  })

  describe('聚合统计', () => {
    it('按周期统计完成/失败数量与平均执行时间', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(rec({ status: 'completed', executionTime: 100, queueWaitTime: 10 }))
      opt.addTaskRecord(rec({ status: 'completed', executionTime: 300, queueWaitTime: 20 }))
      opt.addTaskRecord(rec({ status: 'failed', executionTime: 999 }))
      const stats = opt.getAggregatedStats('day')
      expect(stats.period).toBe('day')
      expect(stats.tasksCompleted).toBe(2)
      expect(stats.tasksFailed).toBe(1)
      expect(stats.avgExecutionTime).toBe(200)
      expect(stats.avgQueueWaitTime).toBe(15)
      expect(stats.predictionCount).toBe(2)
    })

    it('hour 周期之外的历史不计入统计', () => {
      const opt = new LearningOptimizer()
      const old = new Date(2026, 0, 15, 12, 0, 0).getTime() - 3 * 60 * 60 * 1000
      opt.addTaskRecord(rec({ createdAt: old, status: 'completed', executionTime: 100 }))
      const stats = opt.getAggregatedStats('hour')
      expect(stats.tasksCompleted).toBe(0)
      expect(stats.avgExecutionTime).toBe(0)
    })

    it('week / month 周期包含当天记录', () => {
      const opt = new LearningOptimizer()
      opt.addTaskRecord(rec({ status: 'completed', executionTime: 100 }))
      expect(opt.getAggregatedStats('week').tasksCompleted).toBe(1)
      expect(opt.getAggregatedStats('month').tasksCompleted).toBe(1)
    })

    it('无记录时聚合统计全部为 0 且无 top/struggling 列表', () => {
      const opt = new LearningOptimizer()
      const stats = opt.getAggregatedStats('day')
      expect(stats.tasksCompleted).toBe(0)
      expect(stats.tasksFailed).toBe(0)
      expect(stats.avgAgentUtilization).toBe(0)
      expect(stats.topPerformers).toEqual([])
      expect(stats.strugglingAgents).toEqual([])
    })

    it('成功率 ≥70% 的 agent 进 topPerformers，<70% 进 strugglingAgents', () => {
      const opt = new LearningOptimizer()
      for (let i = 0; i < 4; i++) {
        opt.addTaskRecord(rec({ agentId: 'star', status: 'completed', executionTime: 100 }))
      }
      for (let i = 0; i < 4; i++) {
        opt.addTaskRecord(rec({ agentId: 'bad', status: 'failed', executionTime: 100 }))
      }
      const stats = opt.getAggregatedStats('day')
      expect(stats.topPerformers).toContain('star')
      expect(stats.strugglingAgents).toContain('bad')
      expect(stats.strugglingAgents).not.toContain('star')
    })

    it('样本少于 3 条的 agent 不参与 top/struggling 统计', () => {
      const opt = new LearningOptimizer()
      opt.addTaskRecord(rec({ agentId: 'solo', status: 'failed' }))
      const stats = opt.getAggregatedStats('day')
      expect(stats.topPerformers).not.toContain('solo')
      expect(stats.strugglingAgents).not.toContain('solo')
    })
  })

  describe('等待时间削减估算', () => {
    it('无 pending 建议时返回 0', () => {
      expect(new LearningOptimizer().estimateWaitTimeReduction()).toBe(0)
    })

    it('只统计 task-routing / timing-adjustment 且取 50% 保守值', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      taskTypeDataset().forEach(r => opt.addTaskRecord(r))
      timeOfDayDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const pending = opt.getPendingRecommendations()
      const routing = pending.filter(r => r.type === 'task-routing')
      const timing = pending.filter(r => r.type === 'timing-adjustment')
      const expected =
        (routing.reduce((s, r) => s + r.expectedImprovement, 0) +
          timing.reduce((s, r) => s + r.expectedImprovement, 0)) *
        0.5
      expect(opt.estimateWaitTimeReduction()).toBeCloseTo(expected, 6)
      expect(opt.estimateWaitTimeReduction()).toBeGreaterThan(0)
    })

    it('weight-adjustment 类型不计入削减估算', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      preferenceDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      expect(opt.getAllRecommendations().some(r => r.type === 'weight-adjustment')).toBe(true)
      expect(opt.estimateWaitTimeReduction()).toBe(0)
    })
  })

  describe('补充分支覆盖', () => {
    it('agent 画像：只有 1 条样本的任务类型被跳过', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 4; i++) {
        opt.addTaskRecord(rec({ agentId: 'mix-agent', taskType: 'main', executionTime: 100 }))
      }
      opt.addTaskRecord(rec({ agentId: 'mix-agent', taskType: 'rare', executionTime: 100 }))
      await opt.analyze()
      const p = opt.getAgentProfile('mix-agent')!
      expect(p.strengths).toEqual([])
      expect(p.weaknesses).toEqual([])
    })

    it('agent 画像：识别出高峰时段（peakHours）', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 5; i++) {
        opt.addTaskRecord(
          rec({
            agentId: 'peak-agent',
            executionTime: 100,
            createdAt: atHour(2, i),
            status: 'completed',
          })
        )
        opt.addTaskRecord(
          rec({
            agentId: 'peak-agent',
            executionTime: 1000,
            createdAt: atHour(3, i),
            status: 'completed',
          })
        )
      }
      await opt.analyze()
      expect(opt.getAgentProfile('peak-agent')!.peakHours).toContain(2)
    })

    it('agent 画像：近期变慢时趋势为 declining', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 10; i++) {
        opt.addTaskRecord(rec({ agentId: 'decl-agent', executionTime: 100, status: 'completed' }))
      }
      for (let i = 0; i < 10; i++) {
        opt.addTaskRecord(rec({ agentId: 'decl-agent', executionTime: 5000, status: 'completed' }))
      }
      await opt.analyze()
      expect(opt.getAgentProfile('decl-agent')!.trend).toBe('declining')
    })

    it('低效小时占比够高时生成 timing-low 建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      // 24 个小时中 20 个小时失败 → 低效小时 confidence 达阈值
      for (let hour = 0; hour < 24; hour++) {
        const failed = hour < 20
        opt.addTaskRecord(
          rec({
            createdAt: atHour(hour),
            status: failed ? 'failed' : 'completed',
            executionTime: 1000,
            agentId: 'hour-agent',
            taskType: `t${hour}`,
          })
        )
      }
      await opt.analyze()
      const low = opt.getAllRecommendations().find(r => r.id === 'timing-low')
      expect(low).toBeDefined()
      expect(low!.type).toBe('timing-adjustment')
      expect(low!.expectedImprovement).toBe(10)
      expect((low!.details.lowHours as number[]).length).toBe(20)
    })
  })

  describe('剩余分支覆盖', () => {
    it('rejectRecommendation 不带原因时只改状态不写原因', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      loadDataset().forEach(r => opt.addTaskRecord(r))
      await opt.analyze()
      const id = opt.getPendingRecommendations()[0].id
      expect(opt.rejectRecommendation(id)).toBe(true)
      const rec = opt.getAllRecommendations().find(r => r.id === id)!
      expect(rec.status).toBe('rejected')
      expect(rec.details.rejectionReason).toBeUndefined()
    })

    it('各小时表现完全一致时不产生任何 time-of-day 模式', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let hour = 0; hour < 4; hour++) {
        opt.addTaskRecord(
          rec({ createdAt: atHour(hour), executionTime: 100, status: 'completed' })
        )
      }
      await opt.analyze()
      expect(opt.getPatterns().filter(p => p.type === 'time-of-day')).toHaveLength(0)
    })

    it('负载档位都不足 5 条样本时不产生 load-correlation 模式', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(rec({ agentLoadAtStart: 0.1, executionTime: 100 }))
      opt.addTaskRecord(rec({ agentLoadAtStart: 0.1, executionTime: 100 }))
      opt.addTaskRecord(rec({ agentLoadAtStart: 0.5, executionTime: 100 }))
      opt.addTaskRecord(rec({ agentLoadAtStart: 0.5, executionTime: 100 }))
      await opt.analyze()
      expect(opt.getPatterns().filter(p => p.type === 'load-correlation')).toHaveLength(0)
    })

    it('任务类型下每个 agent 都不足 2 条记录时没有最佳/最差 agent', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(rec({ taskType: 'spread', agentId: 's1', executionTime: 100 }))
      opt.addTaskRecord(rec({ taskType: 'spread', agentId: 's2', executionTime: 100 }))
      opt.addTaskRecord(rec({ taskType: 'spread', agentId: 's3', executionTime: 100 }))
      await opt.analyze()
      const a = opt.getTaskTypeAnalysis('spread')!
      expect(a.bestAgents).toEqual([])
      expect(a.worstAgents).toEqual([])
    })

    it('最佳与最差 agent 差距不大时不给出路由优化建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(rec({ taskType: 'svc', agentId: 'near-a', executionTime: 100 }))
      opt.addTaskRecord(rec({ taskType: 'svc', agentId: 'near-a', executionTime: 100 }))
      opt.addTaskRecord(rec({ taskType: 'svc', agentId: 'near-b', executionTime: 110 }))
      opt.addTaskRecord(rec({ taskType: 'svc', agentId: 'near-b', executionTime: 110 }))
      await opt.analyze()
      const a = opt.getTaskTypeAnalysis('svc')!
      expect(a.bestAgents[0].agentId).toBe('near-a')
      expect(a.worstAgents[0].agentId).toBe('near-b')
      expect(a.recommendedOptimizations).not.toContain(
        'Route more tasks to best-performing agents'
      )
    })

    it('近期与历史表现接近时 agent 趋势为 stable', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 20; i++) {
        opt.addTaskRecord(rec({ agentId: 'flat-agent', executionTime: 100, status: 'completed' }))
      }
      await opt.analyze()
      expect(opt.getAgentProfile('flat-agent')!.trend).toBe('stable')
    })

    it('只有弱项没有强项的 agent 只生成降权建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ agentId: 'weak-only', taskType: 'heavy', executionTime: 10000, status: 'failed' }))
      }
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ agentId: 'weak-only', taskType: 'mid', executionTime: 6000, status: 'completed' }))
      }
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ agentId: 'weak-only', taskType: 'light', executionTime: 5000, status: 'failed' }))
      }
      await opt.analyze()
      const pref = opt.getPatterns().find(p => p.type === 'agent-preference')!
      expect(pref.data.strengths).toEqual([])
      expect(pref.data.weaknesses).toEqual(['heavy'])
      const weights = opt.getAllRecommendations().filter(r => r.type === 'weight-adjustment')
      expect(weights).toHaveLength(1)
      expect(weights[0].id).toBe('weight-weak-only-weaknesses')
    })

    it('只有强项没有弱项的 agent 只生成升权建议', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ agentId: 'strong-only', taskType: 'quick', executionTime: 100, status: 'completed' }))
      }
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ agentId: 'strong-only', taskType: 'mid', executionTime: 5000, status: 'failed' }))
      }
      for (let i = 0; i < 3; i++) {
        opt.addTaskRecord(rec({ agentId: 'strong-only', taskType: 'slow', executionTime: 9000, status: 'completed' }))
      }
      await opt.analyze()
      const pref = opt.getPatterns().find(p => p.type === 'agent-preference')!
      expect(pref.data.strengths).toEqual(['quick'])
      expect(pref.data.weaknesses).toEqual([])
      const weights = opt.getAllRecommendations().filter(r => r.type === 'weight-adjustment')
      expect(weights).toHaveLength(1)
      expect(weights[0].id).toBe('weight-strong-only-strengths')
    })

    it('转换耗时比落在 0.8~1.2 区间时不产生 task-sequence 模式', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      // timeRatio = curr / (curr + prev)；耗时逐次 ×4 → 每次比值恰为 0.8
      // 0.8 不满足 < 0.8，也不满足 > 1.2 → 视为"无显著差异"，不产出模式
      const times = [1, 4, 16, 64, 256, 1024]
      times.forEach((executionTime, i) => {
        opt.addTaskRecord(
          rec({ taskType: 'chain', executionTime, agentId: 'ratio-agent', createdAt: i })
        )
      })
      await opt.analyze()
      expect(opt.getPatterns().filter(p => p.type === 'task-sequence')).toHaveLength(0)
    })
  })

  describe('整体指标', () => {
    it('计算平均排队 / 完成时间与吞吐', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(
        rec({
          createdAt: new Date(2026, 0, 15, 0, 0, 0).getTime(),
          status: 'completed',
          executionTime: 600,
          queueWaitTime: 60,
        })
      )
      opt.addTaskRecord(
        rec({
          createdAt: new Date(2026, 0, 15, 1, 0, 0).getTime(),
          status: 'completed',
          executionTime: 900,
          queueWaitTime: 120,
        })
      )
      const res = await opt.analyze()
      expect(res.metrics.avgCompletionTime).toBe(750)
      expect(res.metrics.avgQueueWaitTime).toBe(90)
      expect(res.metrics.throughputPerHour).toBeCloseTo(2, 5)
    })

    it('负载越不均衡 loadBalanceScore 越低', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 9; i++) {
        opt.addTaskRecord(rec({ agentId: 'a', status: 'completed', executionTime: 100 }))
      }
      opt.addTaskRecord(rec({ agentId: 'b', status: 'completed', executionTime: 100 }))
      const res = await opt.analyze()
      expect(res.metrics.agentUtilizationVariance).toBeGreaterThan(0)
      expect(res.metrics.loadBalanceScore).toBeLessThan(1)
    })

    it('完全均衡时 loadBalanceScore 为 1', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(rec({ agentId: 'a', status: 'completed', executionTime: 100 }))
      opt.addTaskRecord(rec({ agentId: 'b', status: 'completed', executionTime: 100 }))
      const res = await opt.analyze()
      expect(res.metrics.loadBalanceScore).toBe(1)
    })

    it('predictionAccuracy 恒为 0（当前实现无预测数据接入）', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      opt.addTaskRecord(rec({ status: 'completed', executionTime: 100 }))
      const res = await opt.analyze()
      expect(res.metrics.predictionAccuracy).toBe(0)
    })

    it('trendDirection 始终为 stable（实现未回填该字段）', async () => {
      const opt = new LearningOptimizer({ minPatternSamples: 1 })
      for (let i = 0; i < 5; i++) {
        opt.addTaskRecord(rec({ executionTime: 1000 - i * 100, status: 'completed' }))
      }
      const res = await opt.analyze()
      expect(res.metrics.trendDirection).toBe('stable')
    })
  })
})
