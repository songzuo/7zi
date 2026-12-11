/**
 * T508 — types.ts 类型契约测试
 *
 * types.ts 是纯类型模块（只有 `export type` / `export interface`，编译后无运行时代码，
 * 因此 v8 覆盖率天然为 0 —— 登记为遗留项）。
 * 这里用「构造真实对象 + 运行时断言」的方式锁定类型契约：
 * 字段名、字面量联合的可取值、以及由这些类型组装出的数据结构在运行时行为正确。
 */

import { describe, it, expect } from 'vitest'
import type {
  TaskFeatures,
  PredictionResult,
  CapabilityScore,
  AgentLearningStats,
  TaskHistoryRecord,
  WeightAdjustment,
  LearningSystemStats,
  AggregatedStats,
  TimePrediction,
} from '../types'

describe('learning/types 类型契约', () => {
  it('TaskFeatures 覆盖全部必填字段', () => {
    const f: TaskFeatures = {
      taskType: 'code-review',
      inputSize: 2048,
      priority: 'high',
      agentId: 'agent-1',
      timeOfDay: 13,
      dayOfWeek: 3,
      historicalAvgTime: 42,
      queueDepth: 5,
      agentLoad: 0.4,
    }
    expect(f.priority).toBe('high')
    expect(f.agentId).toBe('agent-1')
    expect(Object.keys(f).sort()).toEqual(
      [
        'agentId',
        'agentLoad',
        'dayOfWeek',
        'historicalAvgTime',
        'inputSize',
        'priority',
        'queueDepth',
        'taskType',
        'timeOfDay',
      ].sort()
    )
  })

  it('TaskFeatures.agentId 为可选字段', () => {
    const f: TaskFeatures = {
      taskType: 'summary',
      inputSize: 10,
      priority: 'low',
      timeOfDay: 0,
      dayOfWeek: 0,
      historicalAvgTime: 0,
      queueDepth: 0,
      agentLoad: 0,
    }
    expect(f.agentId).toBeUndefined()
  })

  it('PredictionResult 携带估算值 / 置信度 / 因子列表', () => {
    const r: PredictionResult = {
      estimatedTime: 12,
      confidence: 0.8,
      factors: ['queue-depth'],
    }
    expect(r.factors).toHaveLength(1)
    expect(r.confidence).toBeGreaterThan(0)
  })

  it('CapabilityScore 的 trend 为三值字面量联合', () => {
    const trends: CapabilityScore['trend'][] = ['improving', 'stable', 'declining']
    const c: CapabilityScore = {
      taskType: 'code-review',
      avgCompletionTime: 30,
      successRate: 0.9,
      sampleCount: 12,
      lastTaskTime: 1700000000000,
      trend: trends[0],
    }
    expect(trends).toEqual(['improving', 'stable', 'declining'])
    expect(c.trend).toBe('improving')
  })

  it('AgentLearningStats 用 Map 组织能力分并携带计数', () => {
    const scores = new Map<string, CapabilityScore>()
    scores.set('code-review', {
      taskType: 'code-review',
      avgCompletionTime: 30,
      successRate: 0.9,
      sampleCount: 12,
      lastTaskTime: 1,
      trend: 'stable',
    })
    const stats: AgentLearningStats = {
      agentId: 'agent-1',
      agentName: 'Agent One',
      capabilityScores: scores,
      overallScore: 0.8,
      reliabilityScore: 0.9,
      speedScore: 0.7,
      qualityScore: 0.85,
      currentLoad: 0.3,
      avgResponseTime: 12,
      successRate: 0.9,
      lastUpdated: 1700000000000,
      totalTasksCompleted: 50,
      totalTasksFailed: 5,
    }
    expect(stats.capabilityScores.get('code-review')!.sampleCount).toBe(12)
    expect(stats.totalTasksCompleted).toBeGreaterThan(stats.totalTasksFailed)
  })

  it('TaskHistoryRecord 区分完成 / 失败 / 取消三种状态', () => {
    const statuses: TaskHistoryRecord['status'][] = ['completed', 'failed', 'cancelled']
    const base: TaskHistoryRecord = {
      taskId: 't-1',
      taskType: 'code-review',
      agentId: 'agent-1',
      createdAt: 1000,
      startedAt: 1100,
      completedAt: 5000,
      queueWaitTime: 100,
      executionTime: 3900,
      status: 'completed',
      outputSize: 200,
      retryCount: 0,
      priority: 'normal',
      inputSize: 1024,
      agentLoadAtStart: 0.2,
    }
    const failed: TaskHistoryRecord = { ...base, status: 'failed', errorType: 'timeout' }
    expect(statuses).toHaveLength(3)
    expect(base.status).toBe('completed')
    expect(failed.errorType).toBe('timeout')
  })

  it('WeightAdjustment 记录调整量与原因', () => {
    const w: WeightAdjustment = {
      agentId: 'agent-1',
      taskType: 'code-review',
      adjustment: 0.2,
      reason: 'strength-based',
    }
    expect(w.adjustment).toBeCloseTo(0.2, 6)
    expect(w.reason).toContain('strength')
  })

  it('LearningSystemStats 汇总全局指标', () => {
    const s: LearningSystemStats = {
      totalAgents: 10,
      activeAgents: 8,
      totalTasksProcessed: 1000,
      avgCompletionTime: 25,
      overallSuccessRate: 0.92,
      predictionsAccuracy: 0.88,
      lastUpdated: 1700000000000,
    }
    expect(s.activeAgents).toBeLessThanOrEqual(s.totalAgents)
    expect(s.overallSuccessRate).toBeGreaterThan(0.9)
  })

  it('AggregatedStats 的 period 为四值字面量联合', () => {
    const periods: AggregatedStats['period'][] = ['hour', 'day', 'week', 'month']
    const agg: AggregatedStats = {
      period: 'week',
      startTime: 1,
      endTime: 2,
      tasksCompleted: 100,
      tasksFailed: 5,
      avgExecutionTime: 20,
      avgQueueWaitTime: 4,
      avgAgentUtilization: 12,
      topPerformers: ['agent-1'],
      strugglingAgents: ['agent-9'],
      predictionAccuracy: 0.9,
      predictionCount: 80,
    }
    expect(periods).toEqual(['hour', 'day', 'week', 'month'])
    expect(agg.topPerformers).toEqual(['agent-1'])
    expect(agg.strugglingAgents).toEqual(['agent-9'])
  })

  it('TimePrediction 的 confidenceInterval 是二元组', () => {
    const p: TimePrediction = {
      estimatedMinutes: 15,
      confidence: 0.7,
      confidenceInterval: [10, 20],
      factors: ['history'],
      basedOn: '10 historical tasks',
      strategy: 'statistical',
      basedOnTasks: ['t-1', 't-2'],
    }
    expect(p.confidenceInterval).toHaveLength(2)
    expect(p.confidenceInterval[0]).toBeLessThan(p.confidenceInterval[1])
    expect(['rule-based', 'statistical', 'adaptive']).toContain(p.strategy)
  })
})
