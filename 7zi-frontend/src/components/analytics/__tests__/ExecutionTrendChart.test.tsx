/**
 * ExecutionTrendChart 组件单元测试
 *
 * 覆盖：渲染契约（标题 / 图表容器占位）、三种 chartType、loading 占位、空数据空态、
 *       MiniTrendChart / ComparisonTrendChart 变体。
 *
 * 注意：recharts 在 jsdom 下 ResponsiveContainer 宽度为 0，不会渲染内部 SVG，
 *      因此断言「图表容器存在 + 关键文本」而非像素级图形。
 */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  ExecutionTrendChart,
  MiniTrendChart,
  ComparisonTrendChart,
} from '../ExecutionTrendChart'
import type { TrendData } from '@/lib/analytics/service'

const trendData: TrendData[] = [
  { timestamp: '2026-01-01', value: 10 },
  { timestamp: '2026-01-02', value: 20 },
  { timestamp: '2026-01-03', value: 30 },
]

/** recharts 响应式容器是否挂载 */
function hasChartContainer(container: HTMLElement): boolean {
  return container.querySelector('.recharts-responsive-container') !== null
}

describe('ExecutionTrendChart', () => {
  it('渲染默认标题与图表容器', () => {
    const { container } = render(<ExecutionTrendChart data={trendData} />)

    expect(screen.getByText('执行趋势')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
    // 有数据时不应出现空态文案
    expect(screen.queryByText('暂无数据')).not.toBeInTheDocument()
  })

  it('支持自定义标题', () => {
    render(<ExecutionTrendChart data={trendData} title="工作流执行趋势" />)
    expect(screen.getByText('工作流执行趋势')).toBeInTheDocument()
  })

  it('chartType 分别为 line / area / bar 时都渲染图表容器', () => {
    const { container: lineContainer } = render(
      <ExecutionTrendChart data={trendData} chartType="line" />
    )
    const { container: areaContainer } = render(
      <ExecutionTrendChart data={trendData} chartType="area" />
    )
    const { container: barContainer } = render(
      <ExecutionTrendChart data={trendData} chartType="bar" />
    )

    expect(hasChartContainer(lineContainer)).toBe(true)
    expect(hasChartContainer(areaContainer)).toBe(true)
    expect(hasChartContainer(barContainer)).toBe(true)
  })

  it('loading 为 true 时显示加载占位且不渲染图表', () => {
    const { container } = render(<ExecutionTrendChart data={trendData} loading />)

    expect(screen.getByText('加载中...')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(false)
  })

  it('数据为空时显示「暂无数据」空态', () => {
    const { container } = render(<ExecutionTrendChart data={[]} />)

    expect(screen.getByText('暂无数据')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(false)
  })

  it('showGrid / showLegend / height / className 不破坏渲染契约', () => {
    const { container } = render(
      <ExecutionTrendChart
        data={trendData}
        showGrid={false}
        showLegend
        height={420}
        className="custom-chart"
      />
    )

    expect(screen.getByText('执行趋势')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
    expect(container.querySelector('.custom-chart')).not.toBeNull()
  })
})

describe('MiniTrendChart', () => {
  it('有数据时渲染图表容器', () => {
    const { container } = render(<MiniTrendChart data={trendData} />)
    expect(hasChartContainer(container)).toBe(true)
  })

  it('数据为空时回落到内置模拟数据并仍渲染图表容器', () => {
    const { container } = render(<MiniTrendChart data={[]} />)
    expect(hasChartContainer(container)).toBe(true)
  })

  it('chartType="bar" 也能渲染', () => {
    const { container } = render(<MiniTrendChart data={trendData} chartType="bar" />)
    expect(hasChartContainer(container)).toBe(true)
  })
})

describe('ComparisonTrendChart', () => {
  it('渲染默认标题「趋势对比」与图表容器', () => {
    const { container } = render(
      <ComparisonTrendChart
        data={[
          { name: '工作流A', data: trendData, color: '#f00' },
          { name: '工作流B', data: trendData, color: '#0f0' },
        ]}
      />
    )

    expect(screen.getByText('趋势对比')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })

  it('支持自定义标题且空数据不抛错', () => {
    const { container } = render(<ComparisonTrendChart data={[]} title="对比" />)
    expect(screen.getByText('对比')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })
})
