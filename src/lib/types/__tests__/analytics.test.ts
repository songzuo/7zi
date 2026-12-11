/**
 * src/lib/types/analytics 域测试
 *
 * 说明：src/lib/types/analytics.ts（220 行）、src/lib/types/analytics/realtime.ts（134 行）、
 * src/lib/types/analytics/index.ts（42 行）均为**纯类型声明**，编译后运行时被完全擦除，
 * 不存在任何运行时导出，无法直接产出可执行断言。因此本文件测试同域
 * **有运行时导出**的模块 src/lib/types/analytics/guards.ts —— 它把类型契约中
 * 可运行时判定的部分（联合类型白名单守卫、结构守卫、默认工厂、趋势计算）显式化。
 *
 * 同时用 expectTypeOf 对纯类型模块做**编译期**契约校验（编译不过 = 测试不过）。
 */

import { describe, it, expect } from 'vitest'
import {
  TIME_RANGES,
  CHART_TYPES,
  EXPORT_FORMATS,
  WEB_SOCKET_STATUSES,
  REALTIME_MESSAGE_TYPES,
  isTimeRange,
  isChartType,
  isExportFormat,
  isWebSocketStatus,
  isRealtimeMessageType,
  isAnalyticsFilters,
  createDefaultAnalyticsFilters,
  createEmptyAgentMetrics,
  createEmptyUserMetrics,
  createEmptyTaskMetrics,
  createEmptyRevenueMetrics,
  createEmptyPerformanceMetrics,
  createEmptyAnalyticsMetrics,
  createStatistic,
  analyzeTrend,
  isImproving,
} from '../analytics/guards'
import type {
  AnalyticsFilters,
  AnalyticsMetrics,
  ChartType,
  ExportFormat,
  TimeRange,
} from '../analytics'
import type {
  RealtimeUpdateMessage,
  WebSocketStatus,
} from '../analytics/realtime'

describe('types/analytics - 联合类型常量表', () => {
  it('TIME_RANGES 覆盖全部 6 个合法取值且无重复', () => {
    expect(TIME_RANGES).toEqual(['today', 'week', 'month', 'quarter', 'year', 'custom'])
    expect(new Set(TIME_RANGES).size).toBe(TIME_RANGES.length)
  })

  it('CHART_TYPES 覆盖全部 8 种图表类型', () => {
    expect(CHART_TYPES).toHaveLength(8)
    expect(CHART_TYPES).toContain('heatmap')
    expect(new Set(CHART_TYPES).size).toBe(CHART_TYPES.length)
  })

  it('EXPORT_FORMATS 只含 csv/xlsx/json，不含 pdf', () => {
    expect(EXPORT_FORMATS).toEqual(['csv', 'xlsx', 'json'])
    expect(EXPORT_FORMATS).not.toContain('pdf')
  })

  it('WEB_SOCKET_STATUSES 覆盖全部 5 个状态', () => {
    expect(WEB_SOCKET_STATUSES).toHaveLength(5)
    expect(WEB_SOCKET_STATUSES).toContain('reconnecting')
  })

  it('REALTIME_MESSAGE_TYPES 覆盖全部 4 种实时消息类型', () => {
    expect(REALTIME_MESSAGE_TYPES).toEqual([
      'metrics_update',
      'task_status_update',
      'performance_update',
      'efficiency_update',
    ])
  })
})

describe('types/analytics - 类型守卫', () => {
  it('isTimeRange 接受合法值、拒绝非法值与非字符串', () => {
    expect(isTimeRange('today')).toBe(true)
    expect(isTimeRange('custom')).toBe(true)
    expect(isTimeRange('decade')).toBe(false)
    expect(isTimeRange(42)).toBe(false)
    expect(isTimeRange(null)).toBe(false)
    expect(isTimeRange(undefined)).toBe(false)
    expect(isTimeRange(['today'])).toBe(false)
  })

  it('isChartType 接受合法值并拒绝非法值', () => {
    expect(isChartType('radar')).toBe(true)
    expect(isChartType('pie')).toBe(true)
    expect(isChartType('donut')).toBe(true)
    expect(isChartType('bubble')).toBe(false)
    expect(isChartType({})).toBe(false)
  })

  it('isExportFormat 拒绝 pdf（服务端未实现 PDF 导出）', () => {
    expect(isExportFormat('csv')).toBe(true)
    expect(isExportFormat('xlsx')).toBe(true)
    expect(isExportFormat('json')).toBe(true)
    expect(isExportFormat('pdf')).toBe(false)
  })

  it('isWebSocketStatus 覆盖连接状态判定', () => {
    expect(isWebSocketStatus('connected')).toBe(true)
    expect(isWebSocketStatus('error')).toBe(true)
    expect(isWebSocketStatus('closed')).toBe(false)
    expect(isWebSocketStatus(7)).toBe(false)
  })

  it('isRealtimeMessageType 判定实时消息类型', () => {
    expect(isRealtimeMessageType('metrics_update')).toBe(true)
    expect(isRealtimeMessageType('efficiency_update')).toBe(true)
    expect(isRealtimeMessageType('unknown_update')).toBe(false)
  })

  it('isAnalyticsFilters 校验 timeRange 必填且拒绝非对象', () => {
    expect(isAnalyticsFilters({ timeRange: 'month' })).toBe(true)
    expect(isAnalyticsFilters({ timeRange: 'month', metrics: ['cpu'] })).toBe(true)
    expect(isAnalyticsFilters({})).toBe(false)
    expect(isAnalyticsFilters({ timeRange: 'decade' })).toBe(false)
    expect(isAnalyticsFilters(null)).toBe(false)
    expect(isAnalyticsFilters([])).toBe(false)
    expect(isAnalyticsFilters('today')).toBe(false)
  })
})

describe('types/analytics - 工厂函数与默认值', () => {
  it('createDefaultAnalyticsFilters 默认 week 且可被 overrides 覆盖', () => {
    expect(createDefaultAnalyticsFilters()).toEqual({ timeRange: 'week' })
    expect(createDefaultAnalyticsFilters({ timeRange: 'today' }).timeRange).toBe('today')
    expect(
      createDefaultAnalyticsFilters({ timeRange: 'custom', customRange: { start: 'a', end: 'b' } })
    ).toEqual({ timeRange: 'custom', customRange: { start: 'a', end: 'b' } })
  })

  it('各 createEmpty* 工厂返回全零结构', () => {
    expect(createEmptyAgentMetrics()).toEqual({
      total: 0,
      active: 0,
      idle: 0,
      offline: 0,
      workingHours: 0,
      tasksCompleted: 0,
      tokensUsed: 0,
      byProvider: {},
    })
    expect(createEmptyUserMetrics().retentionRate).toBe(0)
    expect(createEmptyTaskMetrics().byPriority).toEqual({})
    expect(createEmptyRevenueMetrics().conversionRate).toBe(0)
    expect(createEmptyPerformanceMetrics().cacheHitRate).toBe(0)
  })

  it('createEmptyAnalyticsMetrics 的子对象互相独立（无共享引用）', () => {
    const a = createEmptyAnalyticsMetrics()
    const b = createEmptyAnalyticsMetrics()
    expect(a).toEqual(b)
    expect(a.agents).not.toBe(b.agents)
    expect(a.performance).not.toBe(b.performance)

    a.agents.total = 5
    a.performance.cpuUsage = 0.9
    expect(b.agents.total).toBe(0)
    expect(b.performance.cpuUsage).toBe(0)
  })

  it('createStatistic 无 change 时不下发 change 字段', () => {
    const s = createStatistic('DAU', 100)
    expect(s).toEqual({ label: 'DAU', value: 100 })
    expect('change' in s).toBe(false)
  })

  it('createStatistic 传 change 时保留 change 结构', () => {
    const s = createStatistic('收入', '¥2000', { value: 10, period: 'week', type: 'increase' })
    expect(s.change).toEqual({ value: 10, period: 'week', type: 'increase' })
    expect(s.value).toBe('¥2000')
  })
})

describe('types/analytics - 趋势计算', () => {
  it('上升趋势：change 与 changePercentage 正确', () => {
    const t = analyzeTrend('week', 120, 100)
    expect(t.trend).toBe('up')
    expect(t.change).toBe(20)
    expect(t.changePercentage).toBe(20)
    expect(isImproving(t)).toBe(true)
  })

  it('下降趋势：change 为负且 isImproving 为 false', () => {
    const t = analyzeTrend('week', 80, 100)
    expect(t.trend).toBe('down')
    expect(t.change).toBe(-20)
    expect(t.changePercentage).toBe(-20)
    expect(isImproving(t)).toBe(false)
  })

  it('持平趋势：stable 且 change = 0', () => {
    const t = analyzeTrend('day', 50, 50)
    expect(t.trend).toBe('stable')
    expect(t.change).toBe(0)
    expect(t.changePercentage).toBe(0)
  })

  it('previousValue 为 0 时变化率按 0 处理（不产生 Infinity/NaN）', () => {
    const t = analyzeTrend('day', 10, 0)
    expect(t.changePercentage).toBe(0)
    expect(Number.isFinite(t.changePercentage)).toBe(true)
    expect(t.trend).toBe('up')
  })
})

describe('types/analytics - 编译期契约（expectTypeOf）', () => {
  it('纯类型模块的导出与运行时守卫保持一致', () => {
    expectTypeOf<(typeof TIME_RANGES)[number]>().toEqualTypeOf<TimeRange>()
    expectTypeOf<(typeof CHART_TYPES)[number]>().toEqualTypeOf<ChartType>()
    expectTypeOf<(typeof EXPORT_FORMATS)[number]>().toEqualTypeOf<ExportFormat>()
    expectTypeOf<(typeof WEB_SOCKET_STATUSES)[number]>().toEqualTypeOf<WebSocketStatus>()
    expectTypeOf<(typeof REALTIME_MESSAGE_TYPES)[number]>().toEqualTypeOf<
      RealtimeUpdateMessage['type']
    >()
  })

  it('工厂函数返回类型与类型定义一致', () => {
    expectTypeOf(createDefaultAnalyticsFilters()).toEqualTypeOf<AnalyticsFilters>()
    expectTypeOf(createEmptyAnalyticsMetrics()).toEqualTypeOf<AnalyticsMetrics>()
    expectTypeOf(analyzeTrend('day', 1, 0)).toHaveProperty('trend')
  })
})
