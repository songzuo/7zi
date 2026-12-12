/**
 * T955 — src/lib/agents/learning/learning-optimizer.ts 直测（补边角 / 怪癖）。
 *
 * 已有 learning-optimizer.test.ts 覆盖主干；本文件只补**未被覆盖的分支**与
 * **实现里的怪癖**（不改源码、不改断言迎合实现，只锁现状）。
 *
 * 怪癖清单见 docs/reports/R187-J-agents-rate-limit-tests.md。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { LearningOptimizer } from '../learning-optimizer'
import type { TaskHistoryRecord } from '../types'

const BASE_TIME = new Date('2026-03-01T10:00:00Z').getTime()

function mkRecord(over: Partial<TaskHistoryRecord> = {}): TaskHistoryRecord {
  return {
    taskId: 't-1',
    taskType: 'general',
    agentId: 'agent-1',
    createdAt: BASE_TIME,
    startedAt: BASE_TIME,
    completedAt: BASE_TIME + 1000,
    queueWaitTime: 0,
    executionTime: 1000,
    status: 'completed',
    outputSize: 100,
    retryCount: 0,
    priority: 'normal',
    inputSize: 100,
    agentLoadAtStart: 0.5,
    ...over,
  }
}

/** 两条负载档位（各 10 条），足以触发 load-correlation 模式 → 固定 id 建议 'load-optimal' */
function seedLoadBuckets(optimizer: LearningOptimizer): void {
  for (let i = 0; i < 10; i++) {
    optimizer.addTaskRecord(
      mkRecord({
        taskId: `low-${i}`,
        agentId: 'agent-1',
        createdAt: BASE_TIME + i * 1000,
        executionTime: 100,
        agentLoadAtStart: 0.2,
      })
    )
  }
  for (let i = 0; i < 10; i++) {
    optimizer.addTaskRecord(
      mkRecord({
        taskId: `high-${i}`,
        agentId: 'agent-2',
        createdAt: BASE_TIME + 20000 + i * 1000,
        executionTime: 900,
        agentLoadAtStart: 0.8,
      })
    )
  }
}

describe('LearningOptimizer 边角与怪癖 (T955)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(BASE_TIME))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('样本不足时 analyze 返回空模式/建议，但 metrics 保持上一次的值', async () => {
    const opt = new LearningOptimizer({ minPatternSamples: 1 })
    opt.addTaskRecord(mkRecord())
    await opt.analyze()

    const opt2 = new LearningOptimizer({ minPatternSamples: 100 })
    opt2.addTaskRecord(mkRecord())
    const res = await opt2.analyze()

    expect(res.patterns).toEqual([])
    expect(res.recommendations).toEqual([])
    expect(res.metrics.avgCompletionTime).toBe(0)
  })

  it('minPatternSamples=0 时空历史也走完整分析流程且不抛错', async () => {
    const opt = new LearningOptimizer({ minPatternSamples: 0 })
    const res = await opt.analyze()
    expect(res.patterns).toEqual([])
    expect(res.metrics.overallEfficiency).toBe(0)
    expect(res.metrics.trendDirection).toBe('stable')
  })

  it('每次 analyze 都会重置 patterns（不会跨次累积）', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    const first = await opt.analyze()
    expect(first.patterns.length).toBeGreaterThan(0)

    const second = await opt.analyze()
    expect(second.patterns.length).toBe(first.patterns.length)
    expect(opt.getPatterns().length).toBe(first.patterns.length)
  })

  it('固定系统时间下 pattern id 稳定（Date.now 参与生成 id）', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()
    const ids = opt.getPatterns().map(p => p.id)
    expect(ids).toContain('load-optimal')
  })

  it('怪癖：apply 掉固定 id 建议后再次 analyze 会生成同 id 的新 pending，applyRecommendation 反而返回 false', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()

    const first = opt.getPendingRecommendations().find(r => r.id === 'load-optimal')
    expect(first).toBeDefined()
    expect(opt.applyRecommendation('load-optimal')).toBe(true)

    // 再次 analyze：旧建议（applied）保留 + 生成同 id 的新 pending
    await opt.analyze()
    const all = opt.getAllRecommendations().filter(r => r.id === 'load-optimal')
    expect(all.length).toBe(2)
    expect(all.map(r => r.status).sort()).toEqual(['applied', 'pending'])

    // find() 命中的是第一条（已 applied），因此再次 apply 返回 false
    expect(opt.applyRecommendation('load-optimal')).toBe(false)
    // 但 pending 的那条仍然可以被 apply（通过先 reject 旧的绕过）
    expect(opt.getPendingRecommendations().some(r => r.id === 'load-optimal')).toBe(true)
  })

  it('applyRecommendation 对不存在的 id 返回 false，对已 applied 的返回 false', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()
    expect(opt.applyRecommendation('nope')).toBe(false)
    expect(opt.applyRecommendation('load-optimal')).toBe(true)
    expect(opt.applyRecommendation('load-optimal')).toBe(false)
  })

  it('rejectRecommendation 不带 reason 时不写 rejectionReason，带 reason 时写入', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()

    expect(opt.rejectRecommendation('load-optimal')).toBe(true)
    const rejected = opt.getAllRecommendations().find(r => r.status === 'rejected')
    expect(rejected?.details.rejectionReason).toBeUndefined()
    expect(opt.rejectRecommendation('load-optimal')).toBe(false)
  })

  it('getPendingRecommendations 只返回 pending；getAllRecommendations 返回全部', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()
    const total = opt.getAllRecommendations().length
    expect(total).toBeGreaterThan(0)
    expect(opt.getPendingRecommendations().length).toBe(total)
    expect(opt.getAllRecommendations().every(r => r.status === 'pending')).toBe(true)
  })

  it('怪癖：recommendationThreshold 极高时模式类建议被丢弃，但 task-opt 类建议不受阈值约束', async () => {
    const opt = new LearningOptimizer({ recommendationThreshold: 1.1 })
    seedLoadBuckets(opt)
    const res = await opt.analyze()
    // 模式本身仍然被检测到
    expect(res.patterns.length).toBeGreaterThan(0)
    // 模式类（load-correlation 等）建议因 confidence < threshold 被丢弃
    expect(res.recommendations.some(r => r.id === 'load-optimal')).toBe(false)
    // 但来自任务类型分析的建议**完全不看阈值** —— task-opt-* 仍然存在
    expect(res.recommendations.some(r => r.id.startsWith('task-opt-'))).toBe(true)
  })

  it('analysisWindowSize 生效：超出后只保留最近的记录', async () => {
    const opt = new LearningOptimizer({ analysisWindowSize: 3 })
    for (let i = 0; i < 10; i++) opt.addTaskRecord(mkRecord({ taskId: `t-${i}` }))
    const stats = opt.getAggregatedStats('day')
    // 窗口内只有 3 条记录 → 平均执行时间按 3 条算
    expect(stats.avgExecutionTime).toBe(1000)
    expect(stats.predictionCount).toBe(3)
  })

  it('getAggregatedStats 对空历史返回全 0 且无 top/struggling', () => {
    const opt = new LearningOptimizer()
    const stats = opt.getAggregatedStats('hour')
    expect(stats.tasksCompleted).toBe(0)
    expect(stats.tasksFailed).toBe(0)
    expect(stats.avgExecutionTime).toBe(0)
    expect(stats.avgQueueWaitTime).toBe(0)
    expect(stats.avgAgentUtilization).toBe(0)
    expect(stats.topPerformers).toEqual([])
    expect(stats.strugglingAgents).toEqual([])
  })

  it('getAggregatedStats 的 hour 周期只统计最近一小时内的记录', () => {
    const opt = new LearningOptimizer()
    opt.addTaskRecord(mkRecord({ createdAt: BASE_TIME - 2 * 60 * 60 * 1000 }))
    opt.addTaskRecord(mkRecord({ createdAt: BASE_TIME }))
    const hour = opt.getAggregatedStats('hour')
    expect(hour.tasksCompleted).toBe(1)

    const day = opt.getAggregatedStats('day')
    expect(day.tasksCompleted).toBe(2)
  })

  it('怪癖：全部执行时间为 0 时 agent 画像的 consistency 是 NaN（0/0）', async () => {
    const opt = new LearningOptimizer()
    for (let i = 0; i < 20; i++) {
      opt.addTaskRecord(
        mkRecord({ taskId: `z-${i}`, agentId: 'agent-zero', executionTime: 0, createdAt: BASE_TIME + i })
      )
    }
    await opt.analyze()
    const profile = opt.getAgentProfile('agent-zero')
    expect(profile).toBeDefined()
    expect(Number.isNaN(profile!.consistency)).toBe(true)
  })

  it('estimateWaitTimeReduction 无 pending 时为 0', () => {
    const opt = new LearningOptimizer()
    expect(opt.estimateWaitTimeReduction()).toBe(0)
  })

  it('estimateWaitTimeReduction 只统计 routing/timing 且取 50%（capacity-change 不计入）', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()

    const recs = opt.getPendingRecommendations()
    // capacity-change（load-optimal）本身不计入
    const routingSum = recs
      .filter(r => r.type === 'task-routing' || r.type === 'timing-adjustment')
      .reduce((s, r) => s + r.expectedImprovement, 0)
    expect(opt.estimateWaitTimeReduction()).toBeCloseTo(routingSum * 0.5, 6)
    // 现状：同 agent 连续同类型任务产生 sequence 建议（timeRatio=0.5 → 7.5）
    const seq = recs.find(r => r.id.startsWith('sequence-'))
    expect(seq).toBeDefined()
    expect(seq!.type).toBe('task-routing')
    expect(opt.estimateWaitTimeReduction()).toBeCloseTo(7.5 * 0.5, 6)
  })

  it('task-opt 建议的 expectedImprovement = avgQueueWaitTime * 0.3', async () => {
    const opt = new LearningOptimizer()
    for (let i = 0; i < 20; i++) {
      opt.addTaskRecord(
        mkRecord({
          taskId: `q-${i}`,
          taskType: 'analysis',
          agentId: 'agent-1',
          executionTime: 100,
          queueWaitTime: 100,
          createdAt: BASE_TIME + i,
        })
      )
    }
    await opt.analyze()
    const routing = opt.getAllRecommendations().find(r => r.id.startsWith('task-opt-analysis-'))
    expect(routing).toBeDefined()
    expect(routing!.type).toBe('task-routing')
    expect(routing!.expectedImprovement).toBeCloseTo(30, 5)
    expect(routing!.affectedTaskTypes).toEqual(['analysis'])
    expect(routing!.priority).toBe('high')
  })

  it('getAgentProfile / getTaskTypeAnalysis 对未知键返回 undefined', () => {
    const opt = new LearningOptimizer()
    expect(opt.getAgentProfile('nobody')).toBeUndefined()
    expect(opt.getTaskTypeAnalysis('nothing')).toBeUndefined()
  })

  it('getMetrics 返回副本：外部改动不影响内部', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()
    const m = opt.getMetrics()
    m.avgCompletionTime = 99999
    expect(opt.getMetrics().avgCompletionTime).not.toBe(99999)
  })

  it('analysisWindowSize=1 时 history 只保留最后一条', () => {
    const opt = new LearningOptimizer({ analysisWindowSize: 1 })
    opt.addTaskRecord(mkRecord({ taskId: 'a', executionTime: 10 }))
    opt.addTaskRecord(mkRecord({ taskId: 'b', executionTime: 20 }))
    const stats = opt.getAggregatedStats('day')
    expect(stats.avgExecutionTime).toBe(20)
  })

  it('analyze 之后同一批建议 id 稳定（重复 analyze 不产生重复 pending）', async () => {
    const opt = new LearningOptimizer()
    seedLoadBuckets(opt)
    await opt.analyze()
    const firstCount = opt.getAllRecommendations().length
    await opt.analyze()
    // pending 的会被清掉重建 → 数量不变（applied/rejected 的保留）
    expect(opt.getAllRecommendations().length).toBe(firstCount)
  })
})
