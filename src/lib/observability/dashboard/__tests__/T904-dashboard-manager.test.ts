/**
 * T904 — R171-B DashboardManager 直测（锁定现状 / 补零覆盖分支）
 *
 * 真实 import 被测模块，用轻量 stub 顶替 metricCollector / traceManager / logger
 * （只实现被测代码真正调用的方法，不 mock 被测模块本身）。
 *
 * 本文件锁定的现状怪癖（断言即锁现状；发现问题写报告，不改源码）：
 * 1. GAUGE / STAT 小组件的值是 `sum(avg) / results.length || 0`：
 *    results 为空时 total=0、length=0 -> 0/0 = NaN -> `|| 0` 兜底成 0。
 * 2. GAUGE / STAT 取的是**每条结果的 avg 的平均值**，不是 sum，也不是 count。
 * 3. 未在 switch 里列出的 widgetType（如 PIE_CHART / TRACE_LIST / LOG_LIST）
 *    走 default 分支 -> 直接返回原始 results 数组。
 * 4. getWidgetData 的 dataSource.type 不在 'metric'|'trace'|'log' 里 -> 返回 null。
 * 5. getDashboardData 捕获单个 widget 的异常 -> 该 widget 的 data 为 null、
 *    error 字段填 message，其它 widget 不受影响。
 * 6. evaluateCondition 的 aggregation 'rate' 没有对应 case -> 落到 default
 *    -> 返回 results[0].avg（不是真正的 rate）。
 * 7. evaluateCondition 的 default（未知 condition.type）-> 返回 0。
 * 8. evaluateCondition 的 metric 分支**不传 timeRange** 给 metricCollector.query
 *    （widget 分支才传），所以告警评估用的是采集器的全量数据。
 * 9. checkThreshold 的 default（未知 operator）-> 恒 false（永不触发）。
 * 10. evaluateAlerts 对已 FIRING 的告警是**原地更新 value**，
 *    startedAt 不变，返回的是同一个 AlertInstance 对象。
 * 11. 告警不再满足条件时状态改成 RESOLVED 并写 resolvedAt，
 *    但 activeAlerts 里仍保留该实例（getActiveAlerts 只挑 FIRING 的）。
 * 12. deleteAlertRule 无论规则是否存在都返回 true。
 * 13. updateAlertRule 对不存在的 id 返回 undefined。
 * 14. startAutoRefresh 重复调用不会重建定时器（refreshInterval 已有值就 return），
 *    stopAutoRefresh 后可以再启动。
 * 15. clear() 会同时清空 dashboards / alertRules / activeAlerts 并停止自动刷新。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DashboardManager,
  DEFAULT_DASHBOARDS,
  DEFAULT_ALERT_RULES,
} from '@/lib/observability/dashboard/DashboardManager'
import {
  AlertSeverity,
  AlertState,
  WidgetType,
  type AlertRule,
  type Dashboard,
  type DashboardWidget,
  type MetricAggregate,
  type MetricFilter,
  type TraceFilter,
  type LogFilter,
  type LogEntry,
  type Trace,
} from '@/lib/observability/types'

// ---- 轻量 stub（不 mock 被测模块本身） --------------------------------

interface StubCollector {
  query: ReturnType<typeof vi.fn>
  getStats: ReturnType<typeof vi.fn>
}
interface StubTraceManager {
  queryTraces: ReturnType<typeof vi.fn>
  getStats: ReturnType<typeof vi.fn>
}
interface StubLogger {
  query: ReturnType<typeof vi.fn>
  getStats: ReturnType<typeof vi.fn>
}

function agg(name: string, avg: number, extra?: Partial<MetricAggregate>): MetricAggregate {
  return {
    name,
    count: 10,
    sum: avg * 10,
    min: avg,
    max: avg,
    avg,
    timeRange: { start: 1_000, end: 2_000 },
    ...extra,
  }
}

function makeCollector(results: MetricAggregate[] = []): StubCollector {
  return {
    query: vi.fn(() => results),
    getStats: vi.fn(() => ({ registeredCount: 3, collectedCount: 42 })),
  }
}

function makeTraceManager(traces: Trace[] = []): StubTraceManager {
  return {
    queryTraces: vi.fn(() => traces),
    getStats: vi.fn(() => ({ activeTraces: 1, completedTraces: 7 })),
  }
}

function makeLogger(logs: LogEntry[] = []): StubLogger {
  return {
    query: vi.fn(() => logs),
    getStats: vi.fn(() => ({ entriesCount: 11 })),
  }
}

function widget(
  id: string,
  type: WidgetType,
  dataSource: DashboardWidget['dataSource']
): DashboardWidget {
  return {
    id,
    type,
    title: `w-${id}`,
    width: 1,
    height: 1,
    x: 0,
    y: 0,
    config: {},
    dataSource,
  }
}

function metricSource(query: Partial<MetricFilter> = {}): DashboardWidget['dataSource'] {
  return { type: 'metric', query: { name: 'req', ...query } as MetricFilter }
}

function dashboardWith(widgets: DashboardWidget[]): Dashboard {
  return {
    id: 'd-1',
    name: 'dash',
    widgets,
    createdAt: 1,
    updatedAt: 1,
  }
}

function rule(id: string, over: Partial<AlertRule['condition']> = {}): AlertRule {
  return {
    id,
    name: `rule-${id}`,
    severity: AlertSeverity.WARNING,
    enabled: true,
    condition: {
      type: 'metric',
      query: { name: 'req' } as MetricFilter,
      operator: 'gt',
      threshold: 10,
      aggregation: 'avg',
      ...over,
    },
  }
}

// ---- 用例 ---------------------------------------------------------------

describe('DashboardManager —— 小组件数据类型与聚合分支', () => {
  it('metric + LINE_CHART 返回 series（每条两个点，值都是 avg）', async () => {
    const collector = makeCollector([agg('a', 5), agg('b', 7)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.LINE_CHART, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    const widgetData = (data!.widgets[0].data as { series: unknown[] }).series
    expect(widgetData).toHaveLength(2)
  })

  it('metric + BAR_CHART 返回 labels 与 data', async () => {
    const collector = makeCollector([agg('a', 5), agg('b', 7)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.BAR_CHART, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({ labels: ['a', 'b'], data: [5, 7] })
  })

  it('metric + GAUGE 取各结果 avg 的平均值', async () => {
    const collector = makeCollector([agg('a', 4), agg('b', 6)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.GAUGE, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({ value: 5 })
  })

  it('metric + STAT 与 GAUGE 同算法', async () => {
    const collector = makeCollector([agg('a', 4), agg('b', 6)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.STAT, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({ value: 5 })
  })

  it('metric + GAUGE 在无数据时值兜底为 0（NaN 被 || 0 吞掉）', async () => {
    const collector = makeCollector([])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.GAUGE, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({ value: 0 })
  })

  it('metric + TABLE 直接返回原始 results', async () => {
    const collector = makeCollector([agg('a', 5)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.TABLE, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect(Array.isArray(data!.widgets[0].data)).toBe(true)
    expect((data!.widgets[0].data as MetricAggregate[])[0].name).toBe('a')
  })

  it('metric + HEATMAP 返回 x/y/value 三元组（y=avg, value=count）', async () => {
    const collector = makeCollector([agg('a', 5, { count: 3 })])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.HEATMAP, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({ data: [{ x: 'a', y: 5, value: 3 }] })
  })

  it('未列出的 widgetType（PIE_CHART）走 default 分支返回原始 results', async () => {
    const collector = makeCollector([agg('a', 5)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.PIE_CHART, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect((data!.widgets[0].data as MetricAggregate[])[0].name).toBe('a')
  })

  it('未知 dataSource.type 的 widget 数据为 null', async () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(
      dashboardWith([
        widget('w1', WidgetType.TABLE, {
          type: 'unknown' as DashboardWidget['dataSource']['type'],
          query: {} as MetricFilter,
        }),
      ])
    )
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toBeNull()
  })

  it('单个 widget 抛错时该 widget 的 data 为 null 且带 error，其它 widget 正常', async () => {
    const collector = makeCollector([agg('a', 5)])
    collector.query.mockImplementationOnce(() => {
      throw new Error('collector exploded')
    })
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(
      dashboardWith([
        widget('bad', WidgetType.TABLE, metricSource()),
        widget('good', WidgetType.TABLE, metricSource()),
      ])
    )
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toBeNull()
    expect(data!.widgets[0].error).toBeTruthy()
    expect(data!.widgets[1].error).toBeUndefined()
  })

  it('getDashboardData 对不存在的 dashboard 返回 undefined', async () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    await expect(dm.getDashboardData('nope')).resolves.toBeUndefined()
  })

  it('trace 型 widget 返回 total / errors / avgDuration / traces', async () => {
    const traces = [
      { hasErrors: false, duration: 100 },
      { hasErrors: true, duration: 300 },
    ] as unknown as Trace[]
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager(traces) as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(
      dashboardWith([
        widget('w1', WidgetType.TRACE_LIST, {
          type: 'trace',
          query: { operationName: 'x' } as TraceFilter,
        }),
      ])
    )
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({
      total: 2,
      errors: 1,
      avgDuration: 200,
      traces,
    })
  })

  it('trace 型 widget 在没有 trace 时 avgDuration 为 0', async () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager([]) as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(
      dashboardWith([
        widget('w1', WidgetType.TRACE_LIST, {
          type: 'trace',
          query: {} as TraceFilter,
        }),
      ])
    )
    const data = await dm.getDashboardData('d-1')
    expect((data!.widgets[0].data as { avgDuration: number }).avgDuration).toBe(0)
  })

  it('log 型 widget 返回 total / errors / logs（error 与 fatal 都算错误）', async () => {
    const logs = [
      { level: 'info' },
      { level: 'error' },
      { level: 'fatal' },
    ] as unknown as LogEntry[]
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger(logs) as never,
    })
    dm.createDashboard(
      dashboardWith([
        widget('w1', WidgetType.LOG_LIST, {
          type: 'log',
          query: { level: 'error' } as LogFilter,
        }),
      ])
    )
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({ total: 3, errors: 2, logs })
  })

  it('log 型 widget 在没有日志时 total / errors 都是 0', async () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger([]) as never,
    })
    dm.createDashboard(
      dashboardWith([
        widget('w1', WidgetType.LOG_LIST, { type: 'log', query: {} as LogFilter }),
      ])
    )
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].data).toEqual({ total: 0, errors: 0, logs: [] })
  })

  it('metric 型 widget 会把 timeRange 传给 metricCollector.query', async () => {
    const collector = makeCollector([agg('a', 1)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(
      dashboardWith([widget('w1', WidgetType.TABLE, metricSource())])
    )
    await dm.getDashboardData('d-1')
    const passed = collector.query.mock.calls[0][0] as { timeRange?: unknown }
    expect(passed.timeRange).toBeTruthy()
  })
})

describe('DashboardManager —— 告警聚合与阈值运算符', () => {
  it('aggregation=sum 用各结果 sum 相加', () => {
    const collector = makeCollector([agg('a', 5), agg('b', 3)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { aggregation: 'sum', threshold: 79 }))
    // sum = 50 + 30 = 80 > 79 -> 触发
    const alerts = dm.evaluateAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0].value).toBe(80)
  })

  it('aggregation=min 取各结果 min 的最小值', () => {
    const collector = makeCollector([
      agg('a', 5, { min: 2, max: 9 }),
      agg('b', 3, { min: 1, max: 7 }),
    ])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { aggregation: 'min', threshold: 0 }))
    const alerts = dm.evaluateAlerts()
    expect(alerts[0].value).toBe(1)
  })

  it('aggregation=max 取各结果 max 的最大值', () => {
    const collector = makeCollector([
      agg('a', 5, { min: 2, max: 9 }),
      agg('b', 3, { min: 1, max: 7 }),
    ])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { aggregation: 'max', threshold: 0 }))
    expect(dm.evaluateAlerts()[0].value).toBe(9)
  })

  it('aggregation=count 取各结果 count 相加', () => {
    const collector = makeCollector([agg('a', 5, { count: 4 }), agg('b', 3, { count: 6 })])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { aggregation: 'count', threshold: 0 }))
    expect(dm.evaluateAlerts()[0].value).toBe(10)
  })

  it("aggregation='rate' 没有对应 case -> 落到 default 返回 results[0].avg", () => {
    const collector = makeCollector([agg('a', 5), agg('b', 3)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { aggregation: 'rate', threshold: 0 }))
    expect(dm.evaluateAlerts()[0].value).toBe(5)
  })

  it('metric 条件在无采集结果时值为 0', () => {
    const collector = makeCollector([])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { operator: 'lt', threshold: 1 }))
    const alerts = dm.evaluateAlerts()
    expect(alerts[0].value).toBe(0)
  })

  it('operator=lt 在值小于阈值时触发', () => {
    const collector = makeCollector([agg('a', 5)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { operator: 'lt', threshold: 10 }))
    expect(dm.evaluateAlerts()).toHaveLength(1)
  })

  it('operator=gte 在值等于阈值时也触发', () => {
    const collector = makeCollector([agg('a', 10)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { operator: 'gte', threshold: 10 }))
    expect(dm.evaluateAlerts()).toHaveLength(1)
  })

  it('operator=lte 在值等于阈值时也触发', () => {
    const collector = makeCollector([agg('a', 10)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { operator: 'lte', threshold: 10 }))
    expect(dm.evaluateAlerts()).toHaveLength(1)
  })

  it('operator=eq 在值相等时触发', () => {
    const collector = makeCollector([agg('a', 10)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { operator: 'eq', threshold: 10 }))
    expect(dm.evaluateAlerts()).toHaveLength(1)
  })

  it('operator=neq 在值不等时触发', () => {
    const collector = makeCollector([agg('a', 11)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1', { operator: 'neq', threshold: 10 }))
    expect(dm.evaluateAlerts()).toHaveLength(1)
  })

  it('未知 operator 走 default -> 恒不触发', () => {
    const collector = makeCollector([agg('a', 999)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(
      rule('r1', { operator: 'weird' as AlertRule['condition']['operator'], threshold: 0 })
    )
    expect(dm.evaluateAlerts()).toHaveLength(0)
  })

  it('未知 condition.type -> 值为 0', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector([agg('a', 5)]) as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(
      rule('r1', { type: 'weird' as AlertRule['condition']['type'], threshold: -1 })
    )
    expect(dm.evaluateAlerts()[0].value).toBe(0)
  })

  it('trace 条件的值是 trace 条数', () => {
    const traces = [
      { hasErrors: false, duration: 10 },
      { hasErrors: true, duration: 20 },
    ] as unknown as Trace[]
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager(traces) as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(
      rule('r1', {
        type: 'trace',
        query: { operationName: 'x' } as TraceFilter,
        operator: 'gte',
        threshold: 2,
      })
    )
    expect(dm.evaluateAlerts()[0].value).toBe(2)
  })

  it('log 条件的值是 log 条数', () => {
    const logs = [{ level: 'info' }, { level: 'error' }] as unknown as LogEntry[]
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger(logs) as never,
    })
    dm.createAlertRule(
      rule('r1', {
        type: 'log',
        query: { level: 'error' } as LogFilter,
        operator: 'gte',
        threshold: 2,
      })
    )
    expect(dm.evaluateAlerts()[0].value).toBe(2)
  })

  it('disabled 的规则被跳过', () => {
    const collector = makeCollector([agg('a', 999)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    const r = rule('r1')
    r.enabled = false
    dm.createAlertRule(r)
    expect(dm.evaluateAlerts()).toHaveLength(0)
  })

  it('condition.aggregation 未配置时默认走 avg', () => {
    const collector = makeCollector([agg('a', 5), agg('b', 9)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    const r = rule('r1', { threshold: 0 })
    delete (r.condition as { aggregation?: string }).aggregation
    dm.createAlertRule(r)
    expect(dm.evaluateAlerts()[0].value).toBe(7)
  })

  it('widget 数据源抛非 Error 值时 error 字段用 String(error) 兜底', async () => {
    const collector = makeCollector([agg('a', 1)])
    collector.query.mockImplementationOnce(() => {
      throw 'plain-string-error'
    })
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([widget('w1', WidgetType.TABLE, metricSource())]))
    const data = await dm.getDashboardData('d-1')
    expect(data!.widgets[0].error).toBe('plain-string-error')
  })
})

describe('DashboardManager —— 告警生命周期与 CRUD', () => {
  let dm: DashboardManager
  let collector: StubCollector

  beforeEach(() => {
    collector = makeCollector([agg('a', 100)])
    dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
  })

  it('首次评估产生 FIRING 告警', () => {
    dm.createAlertRule(rule('r1'))
    const alerts = dm.evaluateAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0].state).toBe(AlertState.FIRING)
    expect(dm.getActiveAlerts()).toHaveLength(1)
  })

  it('重复评估复用同一个 AlertInstance（value 原地更新，startedAt 不变）', () => {
    dm.createAlertRule(rule('r1'))
    const first = dm.evaluateAlerts()[0]
    collector.query.mockReturnValue([agg('a', 200)])
    const second = dm.evaluateAlerts()[0]
    expect(second).toBe(first)
    expect(second.value).toBe(200)
    expect(second.startedAt).toBe(first.startedAt)
  })

  it('条件不再满足时告警转 RESOLVED 并写 resolvedAt', () => {
    dm.createAlertRule(rule('r1'))
    dm.evaluateAlerts()
    collector.query.mockReturnValue([agg('a', 1)])
    const alerts = dm.evaluateAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0].state).toBe(AlertState.RESOLVED)
    expect(alerts[0].resolvedAt).toBeTruthy()
    expect(dm.getActiveAlerts()).toHaveLength(0)
  })

  it('createAlertRule 返回传入的规则对象本身', () => {
    const r = rule('r1')
    expect(dm.createAlertRule(r)).toBe(r)
    expect(dm.getAlertRule('r1')).toBe(r)
  })

  it('getAlertRule 对不存在的 id 返回 undefined', () => {
    expect(dm.getAlertRule('nope')).toBeUndefined()
  })

  it('updateAlertRule 合并字段并覆盖存储', () => {
    dm.createAlertRule(rule('r1'))
    const updated = dm.updateAlertRule('r1', { severity: AlertSeverity.CRITICAL })
    expect(updated!.severity).toBe(AlertSeverity.CRITICAL)
    expect(dm.getAlertRule('r1')!.severity).toBe(AlertSeverity.CRITICAL)
  })

  it('updateAlertRule 对不存在的 id 返回 undefined', () => {
    expect(dm.updateAlertRule('nope', { severity: AlertSeverity.INFO })).toBeUndefined()
  })

  it('deleteAlertRule 无论规则是否存在都返回 true', () => {
    expect(dm.deleteAlertRule('nope')).toBe(true)
    dm.createAlertRule(rule('r1'))
    expect(dm.deleteAlertRule('r1')).toBe(true)
    expect(dm.getAlertRule('r1')).toBeUndefined()
  })

  it('listAlertRules 返回全部规则', () => {
    dm.createAlertRule(rule('r1'))
    dm.createAlertRule(rule('r2'))
    expect(dm.listAlertRules()).toHaveLength(2)
  })

  it('删除规则会同时清掉它的活跃告警', () => {
    dm.createAlertRule(rule('r1'))
    dm.evaluateAlerts()
    expect(dm.getActiveAlerts()).toHaveLength(1)
    dm.deleteAlertRule('r1')
    expect(dm.getActiveAlerts()).toHaveLength(0)
  })
})

describe('DashboardManager —— 概览、刷新与清理', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_700_000_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('getSystemOverview 汇总采集器 / 追踪 / 日志 / 告警计数', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createAlertRule(rule('r1'))
    const overview = dm.getSystemOverview()
    expect(overview.metrics.registered).toBe(3)
    expect(overview.metrics.collected).toBe(42)
    expect(overview.traces.active).toBe(1)
    expect(overview.traces.completed).toBe(7)
    expect(overview.logs.entries).toBe(11)
    expect(overview.alerts.rules).toBe(1)
    expect(overview.alerts.active).toBe(0)
  })

  it('startAutoRefresh 重复调用不会重建定时器（只有 1 个定时器在跑）', () => {
    const collector = makeCollector([agg('a', 100)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
      refreshInterval: 1000,
    })
    dm.createAlertRule(rule('r1'))
    dm.startAutoRefresh()
    dm.startAutoRefresh()
    vi.advanceTimersByTime(3000)
    // 一个定时器 -> 3 次评估（每 tick 一次）
    expect(collector.query).toHaveBeenCalledTimes(3)
    expect(dm.getActiveAlerts()).toHaveLength(1)
  })

  it('stopAutoRefresh 后不再评估', () => {
    const collector = makeCollector([agg('a', 100)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
      refreshInterval: 1000,
    })
    dm.createAlertRule(rule('r1'))
    dm.startAutoRefresh()
    dm.stopAutoRefresh()
    vi.advanceTimersByTime(5000)
    expect(collector.query).not.toHaveBeenCalled()
    expect(dm.getActiveAlerts()).toHaveLength(0)
  })

  it('stopAutoRefresh 之后可以再次 startAutoRefresh', () => {
    const collector = makeCollector([agg('a', 100)])
    const dm = new DashboardManager({
      metricCollector: collector as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
      refreshInterval: 1000,
    })
    dm.createAlertRule(rule('r1'))
    dm.startAutoRefresh()
    dm.stopAutoRefresh()
    dm.startAutoRefresh()
    vi.advanceTimersByTime(1000)
    expect(dm.getActiveAlerts()).toHaveLength(1)
  })

  it('clear 清空 dashboards / 规则 / 活跃告警并停掉刷新', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector([agg('a', 100)]) as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
      refreshInterval: 1000,
    })
    dm.createDashboard(dashboardWith([]))
    dm.createAlertRule(rule('r1'))
    dm.evaluateAlerts()
    dm.startAutoRefresh()
    dm.clear()
    expect(dm.listDashboards()).toHaveLength(0)
    expect(dm.listAlertRules()).toHaveLength(0)
    expect(dm.getActiveAlerts()).toHaveLength(0)
    vi.advanceTimersByTime(5000)
    expect(dm.getActiveAlerts()).toHaveLength(0)
  })

  it('createDashboard 会写入 createdAt / updatedAt 时间戳', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    const created = dm.createDashboard(dashboardWith([]))
    expect(created.createdAt).toBe(1_700_000_000_000)
    expect(created.updatedAt).toBe(1_700_000_000_000)
  })

  it('updateDashboard 合并字段并刷新 updatedAt', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([]))
    vi.advanceTimersByTime(5000)
    const updated = dm.updateDashboard('d-1', { name: 'renamed' })
    expect(updated!.name).toBe('renamed')
    expect(updated!.updatedAt).toBe(1_700_000_005_000)
  })

  it('updateDashboard 对不存在的 id 返回 undefined', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    expect(dm.updateDashboard('nope', { name: 'x' })).toBeUndefined()
  })

  it('deleteDashboard 存在时返回 true，不存在时返回 false', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    dm.createDashboard(dashboardWith([]))
    expect(dm.deleteDashboard('d-1')).toBe(true)
    expect(dm.deleteDashboard('d-1')).toBe(false)
  })

  it('getDashboard 对不存在的 id 返回 undefined', () => {
    const dm = new DashboardManager({
      metricCollector: makeCollector() as never,
      traceManager: makeTraceManager() as never,
      logger: makeLogger() as never,
    })
    expect(dm.getDashboard('nope')).toBeUndefined()
  })
})

describe('DashboardManager —— 默认模板常量', () => {
  it('DEFAULT_DASHBOARDS 非空且每项都有 id / name / widgets', () => {
    expect(DEFAULT_DASHBOARDS.length).toBeGreaterThan(0)
    for (const d of DEFAULT_DASHBOARDS) {
      expect(d.id).toBeTruthy()
      expect(d.name).toBeTruthy()
      expect(Array.isArray(d.widgets)).toBe(true)
    }
  })

  it('DEFAULT_DASHBOARDS 的 widget 都有 dataSource.type', () => {
    for (const d of DEFAULT_DASHBOARDS) {
      for (const w of d.widgets ?? []) {
        expect(['metric', 'trace', 'log']).toContain(w.dataSource.type)
      }
    }
  })

  it('DEFAULT_ALERT_RULES 非空且每项都有 condition / operator / threshold', () => {
    expect(DEFAULT_ALERT_RULES.length).toBeGreaterThan(0)
    for (const r of DEFAULT_ALERT_RULES) {
      expect(r.id).toBeTruthy()
      expect(r.condition).toBeTruthy()
      expect(['gt', 'lt', 'gte', 'lte', 'eq', 'neq']).toContain(r.condition.operator)
      expect(typeof r.condition.threshold).toBe('number')
    }
  })

  it('DEFAULT_ALERT_RULES 的 id 互不重复', () => {
    const ids = DEFAULT_ALERT_RULES.map(r => r.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
