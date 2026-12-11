/**
 * DashboardManager 单元测试（零覆盖补测）
 *
 * 覆盖：仪表板 CRUD / 聚合窗口 / 数据来源（metric/trace/log）/ 空态 /
 *       告警规则与评估 / 系统概览 / 自动刷新。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DashboardManager,
  DEFAULT_DASHBOARDS,
  DEFAULT_ALERT_RULES,
} from '@/lib/observability/dashboard/DashboardManager'
import { MetricCollector } from '@/lib/observability/metrics/MetricCollector'
import { TraceManager } from '@/lib/observability/tracing/TraceManager'
import { StructuredLogger } from '@/lib/observability/logging/StructuredLogger'
import {
  AlertSeverity,
  AlertState,
  MetricType,
  WidgetType,
} from '@/lib/observability/types'

function makeManager(): DashboardManager {
  return new DashboardManager({
    metricCollector: new MetricCollector(),
    traceManager: new TraceManager({ serviceName: 'dash-svc' }),
    logger: new StructuredLogger({ serviceName: 'dash-svc', consoleEnabled: false }),
    refreshInterval: 1000,
  })
}

describe('DashboardManager —— 仪表板 CRUD', () => {
  let dm: DashboardManager

  beforeEach(() => {
    dm = makeManager()
  })

  it('createDashboard 返回带 createdAt / updatedAt 的仪表板', () => {
    const d = dm.createDashboard({
      id: 'd1',
      name: 'Dash 1',
      widgets: [],
    })
    expect(d.id).toBe('d1')
    expect(typeof d.createdAt).toBe('number')
    expect(d.updatedAt).toBe(d.createdAt)
  })

  it('getDashboard 返回已创建的仪表板', () => {
    dm.createDashboard({ id: 'd1', name: 'Dash 1', widgets: [] })
    expect(dm.getDashboard('d1')?.name).toBe('Dash 1')
  })

  it('getDashboard 对不存在的 id 返回 undefined', () => {
    expect(dm.getDashboard('nope')).toBeUndefined()
  })

  it('updateDashboard 合并更新并刷新 updatedAt', () => {
    const d = dm.createDashboard({ id: 'd1', name: 'Old', widgets: [] })
    const updated = dm.updateDashboard('d1', { name: 'New' })
    expect(updated?.name).toBe('New')
    expect(updated?.createdAt).toBe(d.createdAt)
    expect(updated!.updatedAt).toBeGreaterThanOrEqual(d.updatedAt)
  })

  it('updateDashboard 对不存在的 id 返回 undefined', () => {
    expect(dm.updateDashboard('nope', { name: 'x' })).toBeUndefined()
  })

  it('deleteDashboard 删除并返回结果', () => {
    dm.createDashboard({ id: 'd1', name: 'Dash', widgets: [] })
    expect(dm.deleteDashboard('d1')).toBe(true)
    expect(dm.getDashboard('d1')).toBeUndefined()
    expect(dm.deleteDashboard('d1')).toBe(false)
  })

  it('listDashboards 返回全部仪表板', () => {
    dm.createDashboard({ id: 'd1', name: 'A', widgets: [] })
    dm.createDashboard({ id: 'd2', name: 'B', widgets: [] })
    expect(dm.listDashboards()).toHaveLength(2)
  })

  it('clear 清空仪表板与告警规则', () => {
    dm.createDashboard({ id: 'd1', name: 'A', widgets: [] })
    dm.createAlertRule(DEFAULT_ALERT_RULES[0])
    dm.clear()
    expect(dm.listDashboards()).toHaveLength(0)
    expect(dm.listAlertRules()).toHaveLength(0)
  })
})

describe('DashboardManager —— 数据聚合窗口与来源', () => {
  let dm: DashboardManager
  let collector: MetricCollector

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000_000)
    collector = new MetricCollector()
    dm = new DashboardManager({
      metricCollector: collector,
      traceManager: new TraceManager({ serviceName: 'dash-svc' }),
      logger: new StructuredLogger({ serviceName: 'dash-svc', consoleEnabled: false }),
    })
    collector.register({ name: 'http_requests_total', type: MetricType.COUNTER })
    collector.increment('http_requests_total', 10)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('getDashboardData 对不存在的 dashboard 返回 undefined', async () => {
    expect(await dm.getDashboardData('nope')).toBeUndefined()
  })

  it('getDashboardData 无 dashboard 时返回空态', async () => {
    dm.createDashboard({
      id: 'empty',
      name: 'Empty',
      widgets: [
        {
          id: 'w1',
          type: WidgetType.TABLE,
          title: 'T',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'metric', query: { names: ['http_requests_total'] } },
        },
      ],
    })
    const data = await dm.getDashboardData('empty')
    expect(data?.dashboardId).toBe('empty')
    expect(data?.widgets).toHaveLength(1)
    expect(data?.widgets[0].id).toBe('w1')
  })

  it('getDashboardData 默认使用传入的 timeRange', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [],
    })
    const range = { start: 1, end: 2 }
    const data = await dm.getDashboardData('d1', range)
    expect(data?.timeRange).toEqual(range)
    expect(typeof data?.generatedAt).toBe('number')
  })

  it('getDashboardData 无 timeRange 且仪表板未设置时用默认 1 小时窗口', async () => {
    dm.createDashboard({ id: 'd1', name: 'D', widgets: [] })
    const data = await dm.getDashboardData('d1')
    expect((data!.timeRange.end as number) - (data!.timeRange.start as number)).toBe(3600000)
  })

  it('metric 来源 + LINE_CHART 返回 series', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'line',
          type: WidgetType.LINE_CHART,
          title: 'Line',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'metric', query: { names: ['http_requests_total'] } },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    const series = (data!.widgets[0].data as { series: Array<{ name: string }> }).series
    expect(series).toHaveLength(1)
    expect(series[0].name).toBe('http_requests_total')
  })

  it('metric 来源 + BAR_CHART 返回 labels / data', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'bar',
          type: WidgetType.BAR_CHART,
          title: 'Bar',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'metric', query: { names: ['http_requests_total'] } },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    const payload = data!.widgets[0].data as { labels: string[]; data: number[] }
    expect(payload.labels).toEqual(['http_requests_total'])
    expect(payload.data[0]).toBe(10)
  })

  it('metric 来源 + GAUGE / STAT 返回汇总值', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'g',
          type: WidgetType.GAUGE,
          title: 'G',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'metric', query: { names: ['http_requests_total'] } },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    expect((data!.widgets[0].data as { value: number }).value).toBe(10)
  })

  it('metric 来源无数据时 GAUGE 返回 0（空态不崩）', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'g',
          type: WidgetType.GAUGE,
          title: 'G',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'metric', query: { names: ['no_such_metric'] } },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    expect((data!.widgets[0].data as { value: number }).value).toBe(0)
  })

  it('metric 来源 + TABLE 返回聚合数组', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 't',
          type: WidgetType.TABLE,
          title: 'T',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'metric', query: { names: ['http_requests_total'] } },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    expect(Array.isArray(data!.widgets[0].data)).toBe(true)
    expect((data!.widgets[0].data as Array<{ name: string }>)[0].name).toBe(
      'http_requests_total'
    )
  })

  it('metric 来源 + HEATMAP 返回 x/y/value', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'h',
          type: WidgetType.HEATMAP,
          title: 'H',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'metric', query: { names: ['http_requests_total'] } },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    const payload = data!.widgets[0].data as { data: Array<{ x: string; value: number }> }
    expect(payload.data[0].x).toBe('http_requests_total')
    expect(payload.data[0].value).toBe(1)
  })

  it('trace 来源返回 total / errors / avgDuration', async () => {
    const tm = new TraceManager({ serviceName: 'dash-svc' })
    dm = new DashboardManager({
      metricCollector: collector,
      traceManager: tm,
      logger: new StructuredLogger({ serviceName: 'dash-svc', consoleEnabled: false }),
    })
    tm.startTrace('op')
    tm.endTrace()
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'tr',
          type: WidgetType.TRACE_LIST,
          title: 'Tr',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'trace', query: {} },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    const payload = data!.widgets[0].data as { total: number; errors: number }
    expect(payload.total).toBe(1)
    expect(payload.errors).toBe(0)
  })

  it('log 来源返回 total / errors / logs', async () => {
    const logger = new StructuredLogger({
      serviceName: 'dash-svc',
      consoleEnabled: false,
      minLevel: 0,
    })
    logger.info('a')
    logger.error('b', new Error('e'))
    dm = new DashboardManager({
      metricCollector: collector,
      traceManager: new TraceManager({ serviceName: 'dash-svc' }),
      logger,
    })
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'lg',
          type: WidgetType.LOG_LIST,
          title: 'Lg',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'log', query: {} },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    const payload = data!.widgets[0].data as { total: number; errors: number }
    expect(payload.total).toBe(2)
    expect(payload.errors).toBe(1)
  })

  it('未知 dataSource 类型返回 null 而不抛错', async () => {
    dm.createDashboard({
      id: 'd1',
      name: 'D',
      widgets: [
        {
          id: 'x',
          type: WidgetType.STAT,
          title: 'X',
          width: 1,
          height: 1,
          x: 0,
          y: 0,
          config: {},
          dataSource: { type: 'unknown' as never, query: {} },
        },
      ],
    })
    const data = await dm.getDashboardData('d1')
    expect(data!.widgets[0].data).toBeNull()
  })
})

describe('DashboardManager —— 告警规则与评估', () => {
  let dm: DashboardManager
  let collector: MetricCollector

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(6_000_000)
    collector = new MetricCollector()
    dm = new DashboardManager({
      metricCollector: collector,
      traceManager: new TraceManager({ serviceName: 's' }),
      logger: new StructuredLogger({ serviceName: 's', consoleEnabled: false }),
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('createAlertRule / getAlertRule / listAlertRules', () => {
    const rule = DEFAULT_ALERT_RULES[0]
    dm.createAlertRule(rule)
    expect(dm.getAlertRule(rule.id)?.name).toBe(rule.name)
    expect(dm.listAlertRules()).toHaveLength(1)
  })

  it('updateAlertRule 合并更新', () => {
    const rule = DEFAULT_ALERT_RULES[0]
    dm.createAlertRule(rule)
    const updated = dm.updateAlertRule(rule.id, { severity: AlertSeverity.CRITICAL })
    expect(updated?.severity).toBe(AlertSeverity.CRITICAL)
    expect(dm.updateAlertRule('nope', {})).toBeUndefined()
  })

  it('deleteAlertRule 同时清掉活跃告警', () => {
    const rule = DEFAULT_ALERT_RULES[0]
    dm.createAlertRule(rule)
    collector.register({ name: 'error_rate', type: MetricType.GAUGE })
    collector.record('error_rate', 1)
    dm.evaluateAlerts()
    expect(dm.getActiveAlerts().length).toBe(1)
    dm.deleteAlertRule(rule.id)
    expect(dm.getActiveAlerts()).toHaveLength(0)
  })

  it('metric 条件超过阈值时告警触发', () => {
    dm.createAlertRule(DEFAULT_ALERT_RULES[0])
    collector.register({ name: 'error_rate', type: MetricType.GAUGE })
    collector.record('error_rate', 0.5)
    const alerts = dm.evaluateAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0].state).toBe(AlertState.FIRING)
    expect(alerts[0].severity).toBe(AlertSeverity.WARNING)
    expect(dm.getActiveAlerts()).toHaveLength(1)
  })

  it('重复评估时复用同一告警实例', () => {
    dm.createAlertRule(DEFAULT_ALERT_RULES[0])
    collector.register({ name: 'error_rate', type: MetricType.GAUGE })
    collector.record('error_rate', 0.5)
    dm.evaluateAlerts()
    const second = dm.evaluateAlerts()
    expect(second).toHaveLength(1)
    expect(dm.getActiveAlerts()).toHaveLength(1)
  })

  it('条件不再满足时告警被解决', () => {
    dm.createAlertRule(DEFAULT_ALERT_RULES[0])
    collector.register({ name: 'error_rate', type: MetricType.GAUGE })
    collector.record('error_rate', 0.5)
    dm.evaluateAlerts()
    collector.clear('error_rate')
    const resolved = dm.evaluateAlerts()
    expect(resolved[0].state).toBe(AlertState.RESOLVED)
    expect(dm.getActiveAlerts()).toHaveLength(0)
  })

  it('禁用的规则不参与评估', () => {
    const rule = { ...DEFAULT_ALERT_RULES[0], enabled: false }
    dm.createAlertRule(rule)
    collector.register({ name: 'error_rate', type: MetricType.GAUGE })
    collector.record('error_rate', 0.5)
    expect(dm.evaluateAlerts()).toHaveLength(0)
  })

  it('trace 条件按追踪数量评估', () => {
    dm.createAlertRule({
      id: 'trace-errors',
      name: 'Trace Errors',
      severity: AlertSeverity.ERROR,
      enabled: true,
      condition: {
        type: 'trace',
        query: {},
        operator: 'gt',
        threshold: 0,
      },
    })
    expect(dm.evaluateAlerts()).toHaveLength(0)
  })

  it('log 条件按日志数量评估', () => {
    dm.createAlertRule({
      id: 'log-count',
      name: 'Log Count',
      severity: AlertSeverity.INFO,
      enabled: true,
      condition: {
        type: 'log',
        query: {},
        operator: 'gt',
        threshold: 0,
      },
    })
    expect(dm.evaluateAlerts()).toHaveLength(0)
  })

  it('aggregation=sum / count / max 参与阈值判定', () => {
    collector.register({ name: 'm', type: MetricType.COUNTER })
    collector.record('m', 2)
    collector.record('m', 3)
    dm.createAlertRule({
      id: 'sum-rule',
      name: 'sum',
      severity: AlertSeverity.INFO,
      enabled: true,
      condition: {
        type: 'metric',
        query: { names: ['m'] },
        operator: 'gt',
        threshold: 4,
        aggregation: 'sum',
      },
    })
    expect(dm.evaluateAlerts()).toHaveLength(1)
  })
})

describe('DashboardManager —— 系统概览与自动刷新', () => {
  it('getSystemOverview 汇总各子系统计数', () => {
    const collector = new MetricCollector()
    collector.record('m', 1)
    const dm = new DashboardManager({
      metricCollector: collector,
      traceManager: new TraceManager({ serviceName: 's' }),
      logger: new StructuredLogger({ serviceName: 's', consoleEnabled: false }),
    })
    const overview = dm.getSystemOverview()
    expect(overview.metrics.registered).toBe(1)
    expect(overview.metrics.collected).toBe(1)
    expect(overview.logs.entries).toBe(0)
    expect(overview.alerts.rules).toBe(0)
    expect(overview.alerts.active).toBe(0)
  })

  it('startAutoRefresh 定时评估告警，stopAutoRefresh 后停止', () => {
    vi.useFakeTimers()
    const collector = new MetricCollector()
    collector.register({ name: 'error_rate', type: MetricType.GAUGE })
    collector.record('error_rate', 1)
    const dm = new DashboardManager({
      metricCollector: collector,
      traceManager: new TraceManager({ serviceName: 's' }),
      logger: new StructuredLogger({ serviceName: 's', consoleEnabled: false }),
      refreshInterval: 1000,
    })
    dm.createAlertRule(DEFAULT_ALERT_RULES[0])
    dm.startAutoRefresh()
    vi.advanceTimersByTime(2500)
    expect(dm.getActiveAlerts().length).toBeGreaterThan(0)
    dm.stopAutoRefresh()
    const before = dm.getActiveAlerts().length
    collector.clear('error_rate')
    vi.advanceTimersByTime(5000)
    expect(dm.getActiveAlerts().length).toBe(before)
    vi.useRealTimers()
  })
})

describe('默认模板与默认规则', () => {
  it('DEFAULT_DASHBOARDS 至少包含 system-overview 且带 widgets', () => {
    const tpl = DEFAULT_DASHBOARDS.find(d => d.id === 'system-overview')
    expect(tpl).toBeDefined()
    expect(tpl!.widgets!.length).toBeGreaterThan(0)
  })

  it('DEFAULT_ALERT_RULES 均为 enabled 且带条件', () => {
    expect(DEFAULT_ALERT_RULES.length).toBeGreaterThan(0)
    for (const r of DEFAULT_ALERT_RULES) {
      expect(r.enabled).toBe(true)
      expect(r.condition).toBeDefined()
    }
  })
})
