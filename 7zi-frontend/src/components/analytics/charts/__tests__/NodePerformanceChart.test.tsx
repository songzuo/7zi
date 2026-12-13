/**
 * NodePerformanceChart 组件单元测试
 *
 * 覆盖：渲染契约（标题 / 图表容器）、空数据不崩、NodeSuccessRateChart 变体。
 */

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NodePerformanceChart, NodeSuccessRateChart } from '../NodePerformanceChart'
import type { NodePerformanceData } from '@/lib/analytics/types'

const nodeData: NodePerformanceData[] = [
  {
    nodeType: 'http',
    avgExecutionTime: 120,
    successRate: 99.5,
    p50: 100,
    p95: 200,
    p99: 300,
    errorTypes: { timeout: 2 },
  },
  {
    nodeType: 'llm',
    avgExecutionTime: 3200,
    successRate: 85,
    p50: 3000,
    p95: 4000,
    p99: 5000,
    errorTypes: {},
  },
]

function hasChartContainer(container: HTMLElement): boolean {
  return container.querySelector('.recharts-responsive-container') !== null
}

describe('NodePerformanceChart', () => {
  it('渲染默认标题与图表容器', () => {
    const { container } = render(<NodePerformanceChart data={nodeData} />)

    expect(screen.getByText('节点性能分析')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })

  it('支持自定义标题', () => {
    render(<NodePerformanceChart data={nodeData} title="节点耗时" />)
    expect(screen.getByText('节点耗时')).toBeInTheDocument()
  })

  it('空数据时仍渲染标题与图表容器', () => {
    const { container } = render(<NodePerformanceChart data={[]} />)

    expect(screen.getByText('节点性能分析')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })

  it('className 透传到根节点', () => {
    const { container } = render(
      <NodePerformanceChart data={nodeData} className="node-chart" />
    )
    expect(container.querySelector('.node-chart')).not.toBeNull()
  })
})

describe('NodeSuccessRateChart', () => {
  it('渲染默认标题与图表容器', () => {
    const { container } = render(<NodeSuccessRateChart data={nodeData} />)

    expect(screen.getByText('节点成功率')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })

  it('支持自定义标题且空数据不崩', () => {
    const { container } = render(
      <NodeSuccessRateChart data={[]} title="成功率（空）" />
    )

    expect(screen.getByText('成功率（空）')).toBeInTheDocument()
    expect(hasChartContainer(container)).toBe(true)
  })
})
