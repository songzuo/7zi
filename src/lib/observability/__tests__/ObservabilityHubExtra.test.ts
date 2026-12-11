/**
 * Observability Hub (src/lib/observability/index.ts) 补充测试（零覆盖补测）
 *
 * 覆盖：Hub 初始化与默认对象 / 关闭开关的行为 / 单例存取 /
 *       createTraceContext / traceFunction / getStatus / Prometheus 导出 /
 *       快捷函数。
 *
 * 注意：已有的 src/lib/observability/__tests__/ObservabilityHub.test.ts 与
 *       hardening.test.ts 只读禁改，本文件只补它们没覆盖到的面。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ObservabilityHub,
  initObservabilityHub,
  getObservabilityHub,
  recordMetric as quickRecordMetric,
  startSpan as quickStartSpan,
  queryTraces as quickQueryTraces,
  getDashboardMetrics as quickGetDashboardMetrics,
} from '@/lib/observability/index'
import { SpanStatusCode } from '@/lib/observability/types'

describe('ObservabilityHub —— 初始化与状态', () => {
  let hub: ObservabilityHub

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(7_000_000)
    hub = new ObservabilityHub({
      serviceName: 'hub-svc',
      serviceVersion: '3.0.0',
      environment: 'test',
      logging: { consoleEnabled: false },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('构造后创建默认仪表板与默认告警规则', () => {
    expect(hub.listDashboards().length).toBeGreaterThan(0)
    expect(hub.getActiveAlerts()).toEqual([])
  })

  it('getStatus 反映各子系统启用状态与计数', () => {
    const status = hub.getStatus()
    expect(status.metrics.enabled).toBe(true)
    expect(status.tracing.enabled).toBe(true)
    expect(status.logging.enabled).toBe(true)
    expect(status.dashboard.dashboardsCount).toBeGreaterThan(0)
    expect(status.alerts.rulesCount).toBeGreaterThan(0)
  })

  it('recordMetric / incrementCounter / setGauge / observeHistogram 记录到 collector', () => {
    hub.recordMetric('m1', 1)
    hub.incrementCounter('m2')
    hub.setGauge('m3', 5)
    hub.observeHistogram('m4', 0.5)
    const names = hub.queryMetrics({}).map(r => r.name)
    expect(names).toContain('m1')
    expect(names).toContain('m2')
    expect(names).toContain('m3')
    expect(names).toContain('m4')
  })

  it('startTimer 返回结束函数并记录耗时', () => {
    const stop = hub.startTimer('latency')
    vi.setSystemTime(7_000_500)
    expect(stop()).toBe(500)
  })

  it('exportPrometheus 输出指标文本', () => {
    hub.incrementCounter('hub_requests_total')
    const text = hub.exportPrometheus()
    expect(text).toContain('# TYPE hub_svc_hub_requests_total counter')
  })

  it('metrics.prometheusEnabled=false 时 exportPrometheus 返回空串', () => {
    const h2 = new ObservabilityHub({
      serviceName: 'noprom',
      logging: { consoleEnabled: false },
      metrics: { prometheusEnabled: false },
    })
    h2.incrementCounter('x')
    expect(h2.exportPrometheus()).toBe('')
  })

  it('getPrometheusHandler 返回可调用 handler', async () => {
    const handler = hub.getPrometheusHandler()
    const send = vi.fn()
    await handler({} as unknown, { setHeader: vi.fn(), send })
    expect(send).toHaveBeenCalled()
  })

  it('startSpan / endSpan / endTrace 走通完整追踪', () => {
    const traceId = hub.startTrace('op')
    const span = hub.startSpan('child')
    hub.endSpan(span!)
    hub.endTrace(traceId)
    const traces = hub.queryTraces({})
    expect(traces.length).toBeGreaterThanOrEqual(1)
    expect(traces[traces.length - 1].traceId).toBe(traceId)
  })

  it('endSpan 传入 ERROR 状态时 trace 标记为错误', () => {
    hub.startTrace('op')
    const span = hub.startSpan('child')
    hub.endSpan(span!, { code: SpanStatusCode.ERROR, message: 'bad' })
    hub.endTrace()
    const traces = hub.queryTraces({ hasErrors: true })
    expect(traces.length).toBeGreaterThanOrEqual(1)
  })

  it('withSpan 包装异步函数', async () => {
    const r = await hub.withSpan('async', async () => 'ok')
    expect(r).toBe('ok')
  })

  it('injectTraceContext / extractTraceContext 往返一致', () => {
    hub.startTrace('op')
    const headers = hub.injectTraceContext({}, 'w3c')
    const ctx = hub.extractTraceContext(headers)
    expect(ctx?.traceId).toBe(hub.getSpanContext()?.traceId)
  })

  it('logDebug / logInfo / logWarn / logError 写入日志', () => {
    hub.logDebug('d')
    hub.logInfo('i')
    hub.logWarn('w')
    hub.logError('e', new Error('x'))
    const logs = hub.queryLogs({})
    expect(logs.length).toBeGreaterThanOrEqual(4)
  })

  it('setLogTraceContext / clearLogTraceContext 生效', () => {
    hub.setLogTraceContext('t-1', 's-1')
    hub.logInfo('with trace')
    expect(hub.queryLogs({ traceId: 't-1' }).length).toBe(1)
    hub.clearLogTraceContext()
    hub.logInfo('without trace')
    expect(hub.queryLogs({ traceId: 't-1' }).length).toBe(1)
  })

  it('clear 清空所有子系统的数据', () => {
    hub.recordMetric('m', 1)
    hub.logInfo('x')
    hub.clear()
    const status = hub.getStatus()
    expect(status.metrics.collectedCount).toBe(0)
    expect(status.logging.entriesCount).toBe(0)
  })

  it('start / stop 控制自动刷新且不抛错', () => {
    expect(() => {
      hub.start()
      hub.stop()
    }).not.toThrow()
  })
})

describe('ObservabilityHub —— 功能开关关闭时的行为', () => {
  it('metrics.enabled=false 时不记录指标', () => {
    const hub = new ObservabilityHub({
      serviceName: 'nometrics',
      logging: { consoleEnabled: false },
      metrics: { enabled: false },
    })
    hub.recordMetric('m', 1)
    hub.incrementCounter('c', 1)
    expect(hub.queryMetrics({})).toHaveLength(0)
  })

  it('tracing.enabled=false 时 startSpan 返回 undefined', () => {
    const hub = new ObservabilityHub({
      serviceName: 'notracing',
      logging: { consoleEnabled: false },
      tracing: { enabled: false },
    })
    expect(hub.startSpan('x')).toBeUndefined()
  })

  it('logging.enabled=false 时不写日志', () => {
    const hub = new ObservabilityHub({
      serviceName: 'nolog',
      logging: { enabled: false },
    })
    hub.logInfo('x')
    expect(hub.queryLogs({})).toHaveLength(0)
  })
})

describe('ObservabilityHub —— 便捷方法', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(8_000_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('createTraceContext 返回可用的追踪上下文助手', () => {
    const hub = new ObservabilityHub({
      serviceName: 'ctx-svc',
      logging: { consoleEnabled: false },
    })
    const ctx = hub.createTraceContext('op', { route: '/a' })
    expect(ctx.traceId).toBeTruthy()
    const span = ctx.startSpan('child', { k: 'v' })
    expect(span).toBeDefined()
    ctx.endSpan(span!)
    ctx.setLoggerContext()
    ctx.clearLoggerContext()
    ctx.endTrace()
    expect(hub.queryTraces({}).length).toBeGreaterThanOrEqual(1)
  })

  it('traceFunction 成功时记录开始与结束日志并结束追踪', async () => {
    const hub = new ObservabilityHub({
      serviceName: 'tf-svc',
      logging: { consoleEnabled: false, minLevel: 0 },
    })
    const r = await hub.traceFunction('job', async () => 'done')
    expect(r).toBe('done')
    const logs = hub.queryLogs({})
    expect(logs.some(l => l.message.includes('started'))).toBe(true)
    expect(logs.some(l => l.message.includes('completed'))).toBe(true)
    expect(hub.queryTraces({}).length).toBe(1)
  })

  it('traceFunction 抛错时记录错误日志并重新抛出', async () => {
    const hub = new ObservabilityHub({
      serviceName: 'tf-svc',
      logging: { consoleEnabled: false, minLevel: 0 },
    })
    await expect(
      hub.traceFunction('job', async () => {
        throw new Error('nope')
      })
    ).rejects.toThrow('nope')
    const logs = hub.queryLogs({})
    expect(logs.some(l => l.message.includes('failed'))).toBe(true)
  })

  it('getDashboardMetrics 返回默认仪表板数据', async () => {
    const hub = new ObservabilityHub({
      serviceName: 'dm-svc',
      logging: { consoleEnabled: false },
    })
    const data = await hub.getDashboardMetrics({ start: 1, end: Date.now() })
    expect(data.dashboardId).toBeTruthy()
    expect(Array.isArray(data.widgets)).toBe(true)
  })

  it('createDashboard / getDashboard 走通', () => {
    const hub = new ObservabilityHub({
      serviceName: 'dm-svc',
      logging: { consoleEnabled: false },
    })
    const d = hub.createDashboard({
      id: 'custom',
      name: 'Custom',
      widgets: [],
    })
    expect(d.id).toBe('custom')
    expect(hub.getDashboard('custom')?.name).toBe('Custom')
  })
})

describe('ObservabilityHub —— 单例与快捷函数', () => {
  it('getObservabilityHub 未初始化时抛错', () => {
    expect(() => getObservabilityHub()).toThrow(/not initialized/i)
  })

  it('initObservabilityHub 后 getObservabilityHub 返回同一实例', () => {
    const hub = initObservabilityHub({
      serviceName: 'single-svc',
      logging: { consoleEnabled: false },
    })
    expect(getObservabilityHub()).toBe(hub)
  })

  it('快捷函数 recordMetric 走 hub', () => {
    const hub = initObservabilityHub({
      serviceName: 'quick-svc',
      logging: { consoleEnabled: false },
    })
    quickRecordMetric('quick_metric', 3)
    expect(hub.queryMetrics({ names: ['quick_metric'] })).toHaveLength(1)
  })

  it('快捷函数 startSpan 需要活跃追踪', () => {
    initObservabilityHub({
      serviceName: 'quick-svc',
      logging: { consoleEnabled: false },
    })
    expect(quickStartSpan('x')).toBeUndefined()
  })

  it('快捷函数 queryTraces 返回数组', async () => {
    initObservabilityHub({
      serviceName: 'quick-svc',
      logging: { consoleEnabled: false },
    })
    expect(Array.isArray(await quickQueryTraces({}))).toBe(true)
  })

  it('快捷函数 getDashboardMetrics 返回数据', async () => {
    initObservabilityHub({
      serviceName: 'quick-svc',
      logging: { consoleEnabled: false },
    })
    const data = await quickGetDashboardMetrics({ start: 1, end: Date.now() })
    expect(data).toBeDefined()
  })
})
