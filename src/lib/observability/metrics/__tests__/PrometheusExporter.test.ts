/**
 * PrometheusExporter 单元测试（零覆盖补测）
 *
 * 覆盖：文本格式输出 / prefix / HELP-TYPE 行 / 标签转义 /
 *       histogram & summary 样本 / 无数据时的输出 / HTTP handler。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { MetricCollector } from '@/lib/observability/metrics/MetricCollector'
import {
  PrometheusExporter,
  createPrometheusHandler,
} from '@/lib/observability/metrics/PrometheusExporter'
import { MetricType } from '@/lib/observability/types'

describe('PrometheusExporter —— 文本格式输出', () => {
  let collector: MetricCollector
  let exporter: PrometheusExporter

  beforeEach(() => {
    collector = new MetricCollector()
    exporter = new PrometheusExporter(collector)
  })

  it('无任何指标时 export() 返回空字符串', () => {
    expect(exporter.export()).toBe('')
  })

  it('exportMetric 对没有值的指标返回 undefined', () => {
    collector.register({ name: 'empty', type: MetricType.COUNTER })
    expect(
      exporter.exportMetric({ name: 'empty', type: MetricType.COUNTER })
    ).toBeUndefined()
  })

  it('counter 输出 HELP / TYPE / sample 三行', () => {
    collector.increment('http_requests_total', 3)
    const text = exporter.export()
    const lines = text.split('\n')
    expect(lines[0]).toBe('# HELP http_requests_total Metric http_requests_total')
    expect(lines[1]).toBe('# TYPE http_requests_total counter')
    expect(lines[2]).toMatch(/^http_requests_total \d+ \d+$/)
  })

  it('counter 存在 description 时 HELP 使用 description', () => {
    collector.register({
      name: 'reqs',
      type: MetricType.COUNTER,
      description: 'Total requests',
    })
    collector.increment('reqs')
    expect(exporter.export()).toContain('# HELP reqs Total requests')
  })

  it('gauge 的 TYPE 行是 gauge，counter 的是 counter', () => {
    collector.gauge('mem_used', 42)
    collector.increment('hits')
    const text = exporter.export()
    expect(text).toContain('# TYPE mem_used gauge')
    expect(text).toContain('# TYPE hits counter')
  })

  it('summary 的 TYPE 行是 summary', () => {
    collector.register({ name: 'lat', type: MetricType.SUMMARY })
    collector.observe('lat', 1)
    expect(exporter.export()).toContain('# TYPE lat summary')
  })

  it('counter/gauge 只输出最新值', () => {
    collector.register({ name: 'g', type: MetricType.GAUGE })
    collector.record('g', 1)
    collector.record('g', 9)
    const lines = exporter.export().split('\n')
    const sampleLines = lines.filter(l => l.startsWith('g '))
    expect(sampleLines).toHaveLength(1)
    expect(sampleLines[0]).toMatch(/^g 9 \d+$/)
  })

  it('指标名按 Prometheus 规范转成 snake_case', () => {
    collector.increment('httpRequestsTotal')
    expect(exporter.export()).toContain('# TYPE http_requests_total counter')
  })

  it('带 prefix 时指标名前缀拼接并用下划线连接', () => {
    const prefixed = new PrometheusExporter(collector, { prefix: 'svc' })
    collector.increment('requests')
    const text = prefixed.export()
    expect(text).toContain('# TYPE svc_requests counter')
  })

  it('无 prefix 时不加前缀', () => {
    collector.increment('requests')
    expect(exporter.export()).not.toContain('undefined_requests')
  })
})

describe('PrometheusExporter —— 标签与转义', () => {
  let collector: MetricCollector
  let exporter: PrometheusExporter

  beforeEach(() => {
    collector = new MetricCollector()
    exporter = new PrometheusExporter(collector)
  })

  it('标签以 key="value" 形式输出', () => {
    collector.increment('reqs', 1, { method: 'GET', code: 200 })
    const text = exporter.export()
    expect(text).toContain('reqs{method="GET",code="200"}')
  })

  it('标签值中的双引号被转义', () => {
    collector.increment('reqs', 1, { path: '/a"b' })
    expect(exporter.export()).toContain('path="/a\\"b"')
  })

  it('标签值中的反斜杠被转义', () => {
    collector.increment('reqs', 1, { path: 'C:\\tmp' })
    expect(exporter.export()).toContain('path="C:\\\\tmp"')
  })

  it('标签值中的换行被转义为 \\n 字面量', () => {
    collector.increment('reqs', 1, { note: 'a\nb' })
    const text = exporter.export()
    expect(text).toContain('note="a\\nb"')
    expect(text.split('\n').filter(l => l.startsWith('reqs{')).length).toBe(1)
  })

  it('HELP 文本中的换行被转义，不顶掉后续行', () => {
    collector.register({
      name: 'multi',
      type: MetricType.COUNTER,
      description: 'line1\nline2',
    })
    collector.increment('multi')
    const lines = exporter.export().split('\n')
    expect(lines[0]).toBe('# HELP multi line1\\nline2')
    expect(lines[1]).toBe('# TYPE multi counter')
  })

  it('HELP 文本中的反斜杠被转义', () => {
    collector.register({
      name: 'bs',
      type: MetricType.COUNTER,
      description: 'a\\b',
    })
    collector.increment('bs')
    expect(exporter.export().split('\n')[0]).toBe('# HELP bs a\\\\b')
  })

  it('数值标签转成字符串', () => {
    collector.increment('reqs', 1, { code: 500, ok: false })
    const text = exporter.export()
    expect(text).toContain('code="500"')
    expect(text).toContain('ok="false"')
  })
})

describe('PrometheusExporter —— histogram / summary 样本', () => {
  let collector: MetricCollector
  let exporter: PrometheusExporter

  beforeEach(() => {
    collector = new MetricCollector()
    exporter = new PrometheusExporter(collector)
  })

  it('histogram 输出 bucket / sum / count 三组独立指标名', () => {
    collector.register({ name: 'lat', type: MetricType.HISTOGRAM })
    for (const v of [0.05, 0.2, 1.5, 3.2]) {
      collector.observe('lat', v)
    }
    const text = exporter.export()
    expect(text).toContain('# TYPE lat histogram')
    expect(text).toMatch(/^lat_bucket\{le="0.1"\} 1$/m)
    expect(text).toMatch(/^lat_bucket\{le="\+Inf"\} 4$/m)
    expect(text).toMatch(/^lat_sum 4\.95$/m)
    expect(text).toMatch(/^lat_count 4$/m)
  })

  it('histogram 的 bucket 标签集在各 bucket 间保持一致', () => {
    collector.register({ name: 'lat', type: MetricType.HISTOGRAM })
    collector.observe('lat', 1)
    const text = exporter.export()
    const bucketLines = text.split('\n').filter(l => l.startsWith('lat_bucket'))
    expect(bucketLines.length).toBeGreaterThan(1)
    for (const line of bucketLines) {
      expect(line).toMatch(/^lat_bucket\{le="[^"]+"\} \d+$/)
    }
  })

  it('summary 输出 quantile 样本与 sum / count 独立指标', () => {
    collector.register({ name: 's', type: MetricType.SUMMARY })
    for (const v of [1, 2, 3, 4]) {
      collector.observe('s', v)
    }
    const text = exporter.export()
    expect(text).toMatch(/^s\{quantile="0.5"\} 2$/m)
    expect(text).toMatch(/^s\{quantile="0.99"\} 4$/m)
    expect(text).toMatch(/^s_sum 10$/m)
    expect(text).toMatch(/^s_count 4$/m)
  })

  it('summary 空数据时 quantile 值为 0', () => {
    collector.register({ name: 's', type: MetricType.SUMMARY })
    collector.observe('s', 0)
    const text = exporter.export()
    expect(text).toMatch(/^s\{quantile="0.5"\} 0$/m)
  })
})

describe('createPrometheusHandler', () => {
  it('设置 Content-Type 并 send 指标文本', async () => {
    const collector = new MetricCollector()
    collector.increment('hits')
    const handler = createPrometheusHandler(collector)
    const setHeader = vi.fn()
    const send = vi.fn()
    await handler({} as unknown, { setHeader, send })
    expect(setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'text/plain; version=0.0.4; charset=utf-8'
    )
    expect(send).toHaveBeenCalled()
    expect(String(send.mock.calls[0][0])).toContain('hits')
  })

  it('没有 send 时回退到 end', async () => {
    const collector = new MetricCollector()
    const handler = createPrometheusHandler(collector)
    const end = vi.fn()
    await handler({} as unknown, { setHeader: vi.fn(), end })
    expect(end).toHaveBeenCalled()
  })

  it('既没有 send 也没有 end 时不抛错', async () => {
    const collector = new MetricCollector()
    const handler = createPrometheusHandler(collector)
    await expect(
      handler({} as unknown, { setHeader: vi.fn() })
    ).resolves.toBeUndefined()
  })
})
