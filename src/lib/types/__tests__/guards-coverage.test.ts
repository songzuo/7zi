/**
 * T658: analytics guards 弱覆盖补齐（新文件，既有 analytics.test.ts 只读）
 * - isAnalyticsFilters: customRange 不改变守卫结果、数组输入、tests 假值过滤
 * - analyzeTrend: 负数、previousValue 负数、极大值、period 透传
 * - isImproving: 仅 up 为 true（down/stable/自定义对象）
 * - createStatistic: change=null/undefined 不下发、value=0/'' 仍下发
 * - 工厂独立性: byProvider/byPriority/byType/bySource 对象不共享
 */
import { describe, it, expect } from 'vitest'
import {
  isAnalyticsFilters,
  analyzeTrend,
  isImproving,
  createStatistic,
  createEmptyAnalyticsMetrics,
  createEmptyAgentMetrics,
  createEmptyTaskMetrics,
  createEmptyRevenueMetrics,
  createDefaultAnalyticsFilters,
} from '../analytics/guards'
import type { TrendAnalysis } from '../analytics'

describe('T658 guards isAnalyticsFilters 边界', () => {
  it('合法 timeRange + 额外字段仍为 true', () => {
    expect(isAnalyticsFilters({ timeRange: 'custom', customRange: { start: '2026-01-01', end: '2026-01-31' } })).toBe(true)
    expect(isAnalyticsFilters({ timeRange: 'year', compareWith: 'quarter', agentIds: ['a1'] })).toBe(true)
  })

  it('数组、函数、数字、布尔均非合法 filters', () => {
    expect(isAnalyticsFilters([{ timeRange: 'week' }])).toBe(false)
    expect(isAnalyticsFilters(42)).toBe(false)
    expect(isAnalyticsFilters(true)).toBe(false)
    expect(isAnalyticsFilters(undefined)).toBe(false)
    expect(isAnalyticsFilters(() => 'week')).toBe(false)
  })

  it('timeRange 为合法字符串但前后空格 → false（不做 trim）', () => {
    expect(isAnalyticsFilters({ timeRange: ' week' })).toBe(false)
    expect(isAnalyticsFilters({ timeRange: 'WEEK' })).toBe(false)
  })
})

describe('T658 guards analyzeTrend 边界', () => {
  it('增幅 100% 与小数变化率计算正确', () => {
    expect(analyzeTrend('month', 200, 100).changePercentage).toBe(100)
    const t = analyzeTrend('day', 1, 3)
    expect(t.change).toBe(-2)
    expect(t.changePercentage).toBeCloseTo(-66.6667, 3)
    expect(t.trend).toBe('down')
  })

  it('previousValue 为负数时变化率分母按负数计算（不被特殊归零）', () => {
    const t = analyzeTrend('day', 5, -5)
    expect(t.change).toBe(10)
    expect(t.changePercentage).toBe(-200)
    expect(t.trend).toBe('up')
  })

  it('value 与 previousValue 均 0 → stable 且变化率 0', () => {
    const t = analyzeTrend('week', 0, 0)
    expect(t.trend).toBe('stable')
    expect(t.changePercentage).toBe(0)
  })

  it('period 原样透传（含中文与空字符串）', () => {
    expect(analyzeTrend('本周', 1, 1).period).toBe('本周')
    expect(analyzeTrend('', 1, 2).period).toBe('')
  })

  it('isImproving 仅 up 为 true', () => {
    const mk = (trend: TrendAnalysis['trend']): TrendAnalysis => ({
      period: 'd', value: 1, previousValue: 1, change: 0, changePercentage: 0, trend,
    })
    expect(isImproving(mk('up'))).toBe(true)
    expect(isImproving(mk('down'))).toBe(false)
    expect(isImproving(mk('stable'))).toBe(false)
    expect(isImproving(analyzeTrend('d', 2, 1))).toBe(true)
  })
})

describe('T658 guards createStatistic 边界', () => {
  it('value 为 0 / 空字符串时仍产生 statistic 且不下发 change', () => {
    expect(createStatistic('零', 0)).toEqual({ label: '零', value: 0 })
    expect(createStatistic('空', '')).toEqual({ label: '空', value: '' })
  })

  it('change 为 undefined 时不下发；change 三种 type 均原样保留', () => {
    expect('change' in createStatistic('x', 1, undefined)).toBe(false)
    for (const type of ['increase', 'decrease', 'stable'] as const) {
      const s = createStatistic('x', 1, { value: 2, period: 'week', type })
      expect(s.change?.type).toBe(type)
    }
  })
})

describe('T658 guards 工厂对象独立性', () => {
  it('createEmptyAgentMetrics 两次调用 byProvider 不共享引用', () => {
    const a = createEmptyAgentMetrics()
    const b = createEmptyAgentMetrics()
    a.byProvider['gpt'] = { count: 1, tasksCompleted: 0, tokensUsed: 0, averageResponseTime: 0 }
    expect(b.byProvider).toEqual({})
  })

  it('createEmptyTaskMetrics 的 byPriority/byType 互不共享、与 produced 实例隔离', () => {
    const a = createEmptyTaskMetrics()
    const b = createEmptyTaskMetrics()
    a.byPriority['high'] = 3
    a.byType['bug'] = 1
    expect(b.byPriority).toEqual({})
    expect(b.byType).toEqual({})
  })

  it('createEmptyRevenueMetrics bySource 不共享', () => {
    const a = createEmptyRevenueMetrics()
    const b = createEmptyRevenueMetrics()
    a.bySource['ads'] = 100
    expect(b.bySource).toEqual({})
    expect(a.total + a.monthly).toBe(0)
  })

  it('createEmptyAnalyticsMetrics 五个子结构两两不引用同一对象', () => {
    const m = createEmptyAnalyticsMetrics()
    const subs = [m.agents, m.users, m.tasks, m.revenue, m.performance]
    for (let i = 0; i < subs.length; i++) {
      for (let j = i + 1; j < subs.length; j++) {
        expect(subs[i]).not.toBe(subs[j])
      }
    }
  })

  it('createDefaultAnalyticsFilters overrides 不修改默认工厂的后续返回值', () => {
    createDefaultAnalyticsFilters({ timeRange: 'today', agentIds: ['x'] })
    expect(createDefaultAnalyticsFilters()).toEqual({ timeRange: 'week' })
    expect(createDefaultAnalyticsFilters({ agentIds: ['a'] })).toEqual({ timeRange: 'week', agentIds: ['a'] })
  })
})
