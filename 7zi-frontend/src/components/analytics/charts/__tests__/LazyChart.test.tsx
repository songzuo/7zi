/**
 * LazyChart 组件单元测试
 *
 * 覆盖：next/dynamic 包装器导出契约、加载骨架占位、动态组件最终挂载真实内容。
 *
 * 注意：recharts 在 jsdom 下 ResponsiveContainer 宽度为 0，内部 SVG 不渲染，
 *      因此断言「骨架 → 真实标题」的过渡，而不是图形元素。
 */

import { describe, it, expect } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import {
  LazyMetricChart,
  LazyExecutionTrendChart,
  LazyResourceUsageChart,
  LazyNodePerformanceChart,
} from '../LazyChart'
import type {
  AggregatedMetricDataPoint,
  MetricDefinition,
} from '@/features/dashboard/types/dashboard'

const metricDefinition: MetricDefinition = {
  name: 'system.cpu_usage',
  displayName: 'CPU 使用率',
  type: 'gauge',
  unit: '%',
  category: 'system',
  description: 'CPU 使用率指标',
  aggregation: 'avg',
}

const chartConfig = {
  metricName: 'system.cpu_usage',
  chartType: 'line' as const,
  aggregation: 'avg',
  height: 300,
  width: 6,
}

const metricData: AggregatedMetricDataPoint[] = [
  { timestamp: 1767261600000, count: 10, sum: 100, min: 5, max: 20, avg: 10 },
]

// next/dynamic 触发的是真实的动态 import，转换 + 加载在并行跑测时可能耗时较长，
// 这里放宽等待窗口，避免因 CI 机器负载导致假失败。
const LOAD_TIMEOUT = 30000
// 单测自身的执行上限需大于等待窗口（vitest.config.ts 全局 testTimeout 为 12s）
const TEST_TIMEOUT = 45000

describe('LazyChart', () => {
  it('导出四个懒加载图表组件', () => {
    expect(LazyMetricChart).toBeTruthy()
    expect(LazyExecutionTrendChart).toBeTruthy()
    expect(LazyResourceUsageChart).toBeTruthy()
    expect(LazyNodePerformanceChart).toBeTruthy()
  })

  it(
    'LazyExecutionTrendChart 先渲染骨架，随后挂载真实图表标题',
    async () => {
      const { container } = render(
        <LazyExecutionTrendChart data={[{ timestamp: '2026-01-01', value: 5 }]} />
      )

      // 加载态：骨架 + spinner
      expect(container.querySelector('.animate-pulse')).not.toBeNull()
      expect(container.querySelector('.animate-spin')).not.toBeNull()

      await waitFor(
        () => {
          expect(screen.getByText('执行趋势')).toBeInTheDocument()
        },
        { timeout: LOAD_TIMEOUT }
      )
    },
    TEST_TIMEOUT
  )

  it(
    'LazyResourceUsageChart 加载后渲染标题',
    async () => {
      render(
        <LazyResourceUsageChart
          data={[
            {
              timestamp: '2026-01-01T10:00:00.000Z',
              cpuUsage: 10,
              memoryUsage: 20,
              diskUsage: 30,
              networkUsage: 40,
            },
          ]}
        />
      )

      await waitFor(
        () => {
          expect(screen.getByText('资源使用情况')).toBeInTheDocument()
        },
        { timeout: LOAD_TIMEOUT }
      )
    },
    TEST_TIMEOUT
  )

  it(
    'LazyNodePerformanceChart 加载后渲染标题',
    async () => {
      render(
        <LazyNodePerformanceChart
          data={[
            {
              nodeType: 'http',
              avgExecutionTime: 100,
              successRate: 99,
              p50: 90,
              p95: 120,
              p99: 150,
              errorTypes: {},
            },
          ]}
        />
      )

      await waitFor(
        () => {
          expect(screen.getByText('节点性能分析')).toBeInTheDocument()
        },
        { timeout: LOAD_TIMEOUT }
      )
    },
    TEST_TIMEOUT
  )

  it(
    'LazyMetricChart 加载后渲染指标标题',
    async () => {
      render(
        <LazyMetricChart
          data={metricData}
          metricDefinition={metricDefinition}
          config={chartConfig}
        />
      )

      await waitFor(
        () => {
          expect(screen.getByText('CPU 使用率')).toBeInTheDocument()
        },
        { timeout: LOAD_TIMEOUT }
      )
    },
    TEST_TIMEOUT
  )
})
